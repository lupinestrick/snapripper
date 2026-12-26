import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { createSnapshotPersistStorage } from "./snapshotPersistStorage";
import {
  createPolicySnapshotStorage,
  normalizeDataPersistenceSettings,
} from "./snapshotPersistencePolicy";
import { SNAPSHOT_STORAGE_KEY } from "@/constants/storageKeys";
import { useRuleChatSessionsStore } from "./useRuleChatSessionsStore";
import { toast } from "./useFeedbackStore";
import { SideberySnapshot, SideberyTab, TabTreeNode, CategorizationRule } from "@/types/sidebery";
import {
  ProportionReport,
  AIProcessedCache,
  CategoryProportion,
  AIChatMessage,
  AIChatSession,
  AIMergeReport,
  ThinkingTrace,
  ClusterCompressionReport,
  AIConfig,
  AITaggingConfig,
  AIUsageStats,
} from "@/types/ai";
import {
  runBatchTabTagging,
  pruneTabTagsMap,
  type TabTaggingResult,
} from "@/services/aiTaggingService";
import { clusterSnapshotTabs } from "@/services/tabClusterEngine";
import { buildArchitectTagSignals } from "@/services/aiArchitectTagAdapter";

const MAX_PERSISTED_AI_SESSIONS = 12;
const MAX_ARCHIVED_REASONING_CHARS = 12000;
/** COR(48): single limit shared by the in-memory and persisted undo/redo stacks. */
export const MAX_SNAPSHOT_HISTORY_STEPS = 5;

function compactClusterReportForStorage(report?: ClusterCompressionReport): ClusterCompressionReport | undefined {
  if (!report) return undefined;
  return {
    ...report,
    clusters: report.clusters.map((c) => {
      if (!c.members || c.members.length === 0) return c;
      const { members: _dropped, ...rest } = c;
      return rest;
    }),
  };
}

function compactMessagesForStorage(messages: AIChatMessage[]): AIChatMessage[] {
  return messages.slice(-20).map((m) => {
    const hasHeavyReport = Boolean(m.clusterReport || m.schemeReports);
    const longReasoning = m.thinkingTrace?.reasoning && m.thinkingTrace.reasoning.length > MAX_ARCHIVED_REASONING_CHARS;
    if (!hasHeavyReport && !longReasoning) return m;
    return {
      ...m,
      ...(m.clusterReport ? { clusterReport: compactClusterReportForStorage(m.clusterReport) } : {}),
      ...(m.schemeReports
        ? {
            schemeReports: Object.fromEntries(
              Object.entries(m.schemeReports).map(([k, r]) => [k, compactClusterReportForStorage(r)!])
            ),
          }
        : {}),
      ...(longReasoning && m.thinkingTrace
        ? {
            thinkingTrace: {
              ...m.thinkingTrace,
              reasoning: `${m.thinkingTrace.reasoning!.slice(0, MAX_ARCHIVED_REASONING_CHARS)}\n\n…（历史推理已截断以节省内存）`,
            },
          }
        : {}),
    };
  });
}

export interface ActiveAIGenerationState {
  liveTrace: ThinkingTrace | null;
  statusText: string;
}

export type AITaggingTaskSource = "workbench" | "batch" | "process" | "ai" | "settings";

export interface AITaggingTaskState {
  isRunning: boolean;
  source: AITaggingTaskSource | null;
  mode: "full" | "incremental" | "selected";
  currentBatch: number;
  totalBatches: number;
  completedTabs: number;
  totalTabs: number;
  phase?: "tagging" | "verify";
  verifyCandidatesCount?: number;
}

const DEFAULT_AI_TAGGING_TASK: AITaggingTaskState = {
  isRunning: false,
  source: null,
  mode: "full",
  currentBatch: 0,
  totalBatches: 0,
  completedTabs: 0,
  totalTabs: 0,
  phase: "tagging",
  verifyCandidatesCount: 0,
};

/**
 * Undo/redo restores the snapshot together with the AI tag state that
 * belonged to it, so pruning tags on delete/diff never loses them permanently.
 */
export interface SnapshotHistoryEntry {
  snapshot: SideberySnapshot;
  aiTabTags: Record<string, string[]>;
  aiTagFilter: string | null;
}
import { parseSnapshot, buildTabTree, flattenTabTree } from "@/services/snapshotParser";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { useConfigStore } from "./useConfigStore";
import { isBoardWorkbenchStyle } from "@/services/boardStyle";
import { syncSnapshotCookie, clearSnapshotCookies } from "@/utils/cookieHelper";
import {
  batchDeleteNodes,
  batchUpdatePanel,
  batchUpdatePinned,
  getDuplicateUrlSet,
  buildTreeFilterPredicate,
  reorganizeTreeIntoCategories,
  reorganizeTabsIntoPanels,
} from "@/services/treeOperations";

function findNodeAndDescendants(nodes: TabTreeNode[], targetId: string): string[] {
  for (const n of nodes) {
    if (n.id === targetId) {
      const descendants: string[] = [n.id];
      function collect(childList?: TabTreeNode[]) {
        if (!childList) return;
        for (const c of childList) {
          descendants.push(c.id);
          collect(c.children);
        }
      }
      collect(n.children);
      return descendants;
    }
    if (n.children && n.children.length > 0) {
      const res = findNodeAndDescendants(n.children, targetId);
      if (res.length > 0) return res;
    }
  }
  return [];
}

export function buildProcessedSnapshot(
  originalSnapshot: SideberySnapshot,
  classificationMap: Map<string, string>,
  categories: { id: string; name: string }[],
  targetMode: "tree" | "panel",
  targetPanelId?: string,
  options?: {
    crossPanelMerge?: boolean;
    createGroupTab?: boolean;
    createGroupTabs?: boolean;
    preserveTabIds?: ReadonlySet<string>;
    categoryMeta?: ReadonlyMap<
      string,
      { targetPanelId?: string; color?: string; createGroup?: boolean }
    >;
  }
): { processedSnapshot: SideberySnapshot; processedTree: TabTreeNode[] } {
  const primaryWinId = Object.keys(originalSnapshot.windows)[0] || "1";
  const tabs = originalSnapshot.windows[primaryWinId]?.tabs || [];
  const categoryNames = categories.map((c) => c.name);
  const extensionBaseUrl = originalSnapshot.extensionBaseUrl || "moz-extension://sidebery-placeholder";

  const crossPanelMerge = options?.crossPanelMerge ?? true;
  const createGroupTab = options?.createGroupTabs ?? options?.createGroupTab ?? true;

  // Preserved tabs must not be moved in either target mode. In panel mode
  // removing them from the classification map is enough; in tree mode they are
  // also passed to reorganizeTreeIntoCategories as preserveTabIds.
  const effectiveClassification = new Map(classificationMap);
  for (const id of options?.preserveTabIds ?? []) {
    effectiveClassification.delete(String(id));
  }

  if (targetMode === "panel") {
    const { tabs: updatedTabs, panels: updatedPanels } = reorganizeTabsIntoPanels(
      tabs,
      effectiveClassification,
      categories,
      originalSnapshot.panels || {}
    );
    const processedTree = buildTabTree(updatedTabs);
    const processedSnapshot: SideberySnapshot = {
      ...originalSnapshot,
      panels: updatedPanels,
      windows: {
        ...originalSnapshot.windows,
        [primaryWinId]: { tabs: updatedTabs },
      },
    };
    return { processedSnapshot, processedTree };
  } else {
    const originalTree = buildTabTree(tabs);
    const processedTree = reorganizeTreeIntoCategories(
      originalTree,
      effectiveClassification,
      categoryNames,
      {
        crossPanelMerge,
        createGroupTab,
        extensionBaseUrl,
        targetPanelId,
        preserveTabIds: options?.preserveTabIds,
        categoryMeta: options?.categoryMeta,
      }
    );
    const updatedTabs = flattenTabTree(processedTree);
    const processedSnapshot: SideberySnapshot = {
      ...originalSnapshot,
      windows: {
        ...originalSnapshot.windows,
        [primaryWinId]: { tabs: updatedTabs },
      },
    };
    return { processedSnapshot, processedTree };
  }
}

interface SnapshotStoreState {
  rawSnapshot: SideberySnapshot | null;
  initialSnapshot: SideberySnapshot | null;
  initialLoadedAt: number | null;
  fileName: string;
  rawFileSize: number;
  activeWindowId: string;
  activePanelId: string | null; // null = all panels
  rootNodes: TabTreeNode[];
  selectedIds: Set<string>;
  expandedIds: Set<string>;
  searchQuery: string;
  panelFilter: string | null;
  containerFilter: string | null;
  onlyDuplicates: boolean;
  onlyPinned: boolean;
  ruleFilter: string | null;
  onlyUnmatchedByRules: boolean;
  aiTabTags: Record<string, string[]>;
  aiTagFilter: string | null;
  aiTaggingTask: AITaggingTaskState;
  duplicateUrls: Set<string>;
  lastChangedIds: Set<string>;

  proportionReport: ProportionReport | null;
  isAnalyzing: boolean;
  isClassifying: boolean;
  progressStatus: string;
  classificationProgress: { current: number; total: number };

  aiProcessedCache: AIProcessedCache | null;
  aiChatMessages: AIChatMessage[];
  aiChatSessions: AIChatSession[];
  activeChatSessionId: string | null;
  generatingAiSessions: Record<string, ActiveAIGenerationState>;
  isAIDiffModalOpen: boolean;
  activeMergeReport: AIMergeReport | null;
  isOverviewHopupOpen: boolean;
  pendingDraftRule: Omit<CategorizationRule, "id"> | null;
  ruleDraft: CategorizationRule | null;

  undoStack: SnapshotHistoryEntry[];
  redoStack: SnapshotHistoryEntry[];

  loadSnapshot: (jsonString: string, fileName: string) => void;
  setActivePanelId: (panelId: string | null) => void;
  selectTab: (id: string, isMulti?: boolean, isRange?: boolean) => void;
  selectAll: () => void;
  clearSelection: () => void;
  /** Prune the selection against the active global filters now; returns how many ids were dropped. */
  pruneSelectionToFilters: () => number;
  toggleExpand: (id: string) => void;
  expandAll: () => void;
  collapseAll: () => void;
  setSearchQuery: (query: string) => void;
  setPanelFilter: (panelId: string | null) => void;
  setContainerFilter: (containerId: string | null) => void;
  setOnlyDuplicates: (val: boolean) => void;
  setOnlyPinned: (val: boolean) => void;
  setRuleFilter: (ruleId: string | null) => void;
  setOnlyUnmatchedByRules: (val: boolean) => void;
  setAiTabTags: (tags: Record<string, string[]>) => void;
  mergeAiTabTags: (tags: Record<string, string[]>) => void;
  clearAiTabTags: () => void;
  setAiTagFilter: (tag: string | null) => void;
  pruneAiTabTags: (validTabIds?: Set<string>) => void;
  startGlobalAiTagging: (options: {
    tabs?: SideberyTab[];
    aiConfig: AIConfig;
    taggingConfig: AITaggingConfig;
    incremental?: boolean;
    mode?: "full" | "incremental" | "selected";
    source: AITaggingTaskSource;
    clusterReport?: ClusterCompressionReport | null;
    anchorVocabulary?: string[];
    clusterHintsByTabId?: Record<string, string>;
    onUsage?: (usage: { promptTokens?: number; completionTokens?: number }) => void;
    getUsageStats?: () => AIUsageStats | undefined;
  }) => Promise<TabTaggingResult | null>;
  abortGlobalAiTagging: () => void;

  deleteSelected: () => void;
  markSelectedPinned: (pinned: boolean) => void;
  moveSelectedToPanel: (targetPanelId: string) => void;
  groupSelectedTabs: (groupTitle?: string) => number;
  renamePanel: (panelId: string, newName: string) => boolean;
  applySnapshotUpdate: (
    newSnapshot: SideberySnapshot,
    actionLabel?: string,
    tagPatch?: Record<string, string[]> | null
  ) => void;
  resetToInitialSnapshot: () => boolean;
  undo: () => void;
  redo: () => void;

  setProportionReport: (report: ProportionReport | null) => void;
  updateCategoryName: (categoryId: string, newName: string) => void;
  updateCategoryRatio: (categoryId: string, newRatio: number) => void;
  removeCategory: (categoryId: string) => void;
  updateCategory: (categoryId: string, updates: Partial<CategoryProportion>) => void;
  addCategory: (
    name: string,
    options?: {
      color?: string;
      description?: string;
      keywords?: string[];
      associatedRuleId?: string;
    }
  ) => void;
  setIsAnalyzing: (val: boolean, status?: string) => void;
  setIsClassifying: (val: boolean, progress?: { current: number; total: number }) => void;

  applyTreeCategorization: (classificationMap: Map<string, string>, categoryNames: string[]) => void;
  applyPanelCategorization: (classificationMap: Map<string, string>, categories: { id: string; name: string }[]) => void;
  getExportSnapshot: (mode: "tree" | "panel" | "container") => SideberySnapshot;

  setAiProcessedCache: (cache: AIProcessedCache | null) => void;
  setAiChatMessages: (messages: AIChatMessage[]) => void;
  addAiChatMessage: (message: AIChatMessage, targetSessionId?: string) => void;
  updateSchemeInChat: (
    messageId: string,
    updatedScheme: import("@/types/ai").ReorganizationScheme,
    report?: import("@/types/ai").ClusterCompressionReport,
    targetSessionId?: string
  ) => void;
  updateOutlineInChat: (
    messageId: string,
    updatedOutline: import("@/types/ai").SchemeOutline,
    targetSessionId?: string
  ) => void;
  clearAiChatMessages: () => void;
  startNewAiChat: () => void;
  selectAiChatSession: (sessionId: string) => void;
  renameAiChatSession: (sessionId: string, newTitle: string) => void;
  deleteAiChatSession: (sessionId: string) => void;
  beginAiGeneration: (sessionId: string, controller: AbortController, initialStatus?: string) => void;
  updateAiGeneration: (
    sessionId: string,
    updater: {
      liveTrace?: ThinkingTrace | null | ((prev: ThinkingTrace | null) => ThinkingTrace | null);
      statusText?: string;
    },
    controller?: AbortController
  ) => void;
  endAiGeneration: (sessionId: string, controller?: AbortController) => void;
  abortAiGeneration: (sessionId: string) => void;
  setIsAIDiffModalOpen: (open: boolean) => void;
  setActiveMergeReport: (report: AIMergeReport | null) => void;
  setIsOverviewHopupOpen: (open: boolean) => void;
  setPendingDraftRule: (rule: Omit<CategorizationRule, "id"> | null) => void;
  setRuleDraft: (draft: CategorizationRule | null) => void;
  updateProcessedTreeTarget: (
    targetMode: "tree" | "panel",
    targetPanelId?: string,
    options?: { crossPanelMerge?: boolean }
  ) => void;
  clearAllCache: () => void;
}

let rowFlashTimer: ReturnType<typeof setTimeout> | null = null;
const activeAiAbortControllers = new Map<string, AbortController>();
let activeAiTaggingController: AbortController | null = null;
let aiTaggingSnapshotEpoch = 0;

function abortAiTaggingTaskController() {
  aiTaggingSnapshotEpoch += 1;
  if (activeAiTaggingController) {
    try {
      activeAiTaggingController.abort();
    } catch {}
    activeAiTaggingController = null;
  }
}

/**
 * Merge a tag patch where an explicit empty array means "clear this tab's
 * tags" (used by full re-tagging and verification).
 */
function applyTabTagPatch(
  current: Record<string, string[]>,
  patch: Record<string, string[]>
): Record<string, string[]> {
  let changed = false;
  const next = { ...current };
  for (const [tabId, tags] of Object.entries(patch)) {
    if (!Array.isArray(tags) || tags.length === 0) {
      if (tabId in next) {
        delete next[tabId];
        changed = true;
      }
    } else {
      next[tabId] = tags;
      changed = true;
    }
  }
  return changed ? next : current;
}

interface SelectionFilterInput {
  searchQuery: string;
  panelFilter: string | null;
  containerFilter: string | null;
  onlyDuplicates: boolean;
  onlyPinned: boolean;
  ruleFilter: string | null;
  onlyUnmatchedByRules: boolean;
  aiTabTags: Record<string, string[]>;
  aiTagFilter: string | null;
  duplicateUrls: Set<string>;
}

function buildVisibleTabMatcher(filters: SelectionFilterInput): (tab: SideberyTab) => boolean {
  const cfg = useConfigStore.getState();
  const rulePredicate = buildWorkbenchRulePredicate(cfg.rulesSettings.rules, {
    ruleId: filters.ruleFilter,
    onlyUnmatched: filters.onlyUnmatchedByRules,
    eligibility: { exemptPinned: cfg.exemptPinned, exemptInternalPages: cfg.exemptInternalPages },
  });
  const combinedPredicate =
    rulePredicate || filters.aiTagFilter
      ? (tab: SideberyTab) =>
          (!rulePredicate || rulePredicate(tab)) &&
          (!filters.aiTagFilter || (filters.aiTabTags[String(tab.id)] || []).includes(filters.aiTagFilter))
      : undefined;
  return buildTreeFilterPredicate(filters.searchQuery, {
    panelId: filters.panelFilter || undefined,
    containerId: filters.containerFilter || undefined,
    showOnlyDuplicates: filters.onlyDuplicates,
    duplicateUrls: filters.duplicateUrls,
    showOnlyPinned: filters.onlyPinned,
    tabPredicate: combinedPredicate,
  });
}

/**
 * Keep only selected ids that are self-matching tabs under the active
 * workbench filters, so batch actions never touch hidden tabs.
 */
function pruneSelectionAgainstFilters(
  selectedIds: Set<string>,
  rootNodes: TabTreeNode[],
  filters: SelectionFilterInput
): Set<string> {
  // The board never reads the global filters, so a tab those filters hide is
  // still on screen there; pruning would drop selections the user can still see.
  if (isBoardWorkbenchStyle()) return selectedIds;
  return applySelectionFilters(selectedIds, rootNodes, filters);
}

function applySelectionFilters(
  selectedIds: Set<string>,
  rootNodes: TabTreeNode[],
  filters: SelectionFilterInput
): Set<string> {
  if (selectedIds.size === 0) return selectedIds;
  const matches = buildVisibleTabMatcher(filters);
  const next = new Set<string>();
  const walk = (nodes: TabTreeNode[]) => {
    for (const node of nodes) {
      if (matches(node.tab) && selectedIds.has(node.id)) next.add(node.id);
      if (node.children && node.children.length > 0) walk(node.children);
    }
  };
  walk(rootNodes);
  if (next.size === selectedIds.size) return selectedIds;
  return next;
}

function selectionFiltersOf(
  state: SelectionFilterInput,
  overrides: Partial<SelectionFilterInput> = {}
): SelectionFilterInput {
  return {
    searchQuery: state.searchQuery,
    panelFilter: state.panelFilter,
    containerFilter: state.containerFilter,
    onlyDuplicates: state.onlyDuplicates,
    onlyPinned: state.onlyPinned,
    ruleFilter: state.ruleFilter,
    onlyUnmatchedByRules: state.onlyUnmatchedByRules,
    aiTabTags: state.aiTabTags,
    aiTagFilter: state.aiTagFilter,
    duplicateUrls: state.duplicateUrls,
    ...overrides,
  };
}

function pushHistoryEntry(
  stack: SnapshotHistoryEntry[],
  entry: SnapshotHistoryEntry
): SnapshotHistoryEntry[] {
  return [...stack, entry].slice(-MAX_SNAPSHOT_HISTORY_STEPS);
}

function normalizeHistoryStack(raw: unknown): SnapshotHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: SnapshotHistoryEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    if ("snapshot" in item) {
      const entry = item as SnapshotHistoryEntry;
      if (entry.snapshot) {
        entries.push({
          snapshot: entry.snapshot,
          aiTabTags: entry.aiTabTags && typeof entry.aiTabTags === "object" ? entry.aiTabTags : {},
          aiTagFilter: entry.aiTagFilter ?? null,
        });
      }
    } else if ("windows" in item) {
      entries.push({
        snapshot: item as SideberySnapshot,
        aiTabTags: {},
        aiTagFilter: null,
      });
    }
  }
  return entries.slice(-MAX_SNAPSHOT_HISTORY_STEPS);
}

function pruneTagsState(
  aiTabTags: Record<string, string[]>,
  aiTagFilter: string | null,
  tabs: SideberyTab[]
): { aiTabTags: Record<string, string[]>; aiTagFilter: string | null } {
  const validTabIds = new Set(tabs.filter((t) => !t.isGroup).map((t) => String(t.id)));
  const pruned = pruneTabTagsMap(aiTabTags, validTabIds);
  const nextFilter =
    aiTagFilter && Object.values(pruned).some((tags) => tags.includes(aiTagFilter))
      ? aiTagFilter
      : null;
  return { aiTabTags: pruned, aiTagFilter: nextFilter };
}

function abortSessionAiController(sessionId: string) {
  const ctrl = activeAiAbortControllers.get(sessionId);
  if (ctrl) {
    try {
      ctrl.abort();
    } catch {}
    activeAiAbortControllers.delete(sessionId);
  }
}

function abortAllAiControllers() {
  for (const ctrl of activeAiAbortControllers.values()) {
    try {
      ctrl.abort();
    } catch {}
  }
  activeAiAbortControllers.clear();
  abortAiTaggingTaskController();
}

function scheduleRowFlashClear(setFn: (partial: Partial<SnapshotStoreState>) => void) {
  if (rowFlashTimer) clearTimeout(rowFlashTimer);
  rowFlashTimer = setTimeout(() => {
    setFn({ lastChangedIds: new Set<string>() });
    rowFlashTimer = null;
  }, 1300);
}

let lastSnapshotPersistErrorAt = 0;
const durableSnapshotStorage = createSnapshotPersistStorage({
  onError: (message, error) => {
    console.error(`[useSnapshotStore] ${message}`, error);
    const now = Date.now();
    // Avoid flooding the user when IndexedDB stays unavailable.
    if (now - lastSnapshotPersistErrorAt > 5000) {
      lastSnapshotPersistErrorAt = now;
      toast.error(message);
    }
  },
});

// COR(82): route snapshot / AI-chat persistence through the user's retention
// policy (durable IndexedDB, session-only, or auto-expiry).
const snapshotStorage = createPolicySnapshotStorage({
  inner: durableSnapshotStorage,
  getPolicy: () => {
    const uiSettings = useConfigStore.getState().uiSettings;
    return normalizeDataPersistenceSettings({
      mode: uiSettings?.dataPersistenceMode,
      retentionDays: uiSettings?.dataRetentionDays,
    });
  },
});

/** Remove any persisted snapshot/AI chat copy (both durable and session storage). */
export async function clearPersistedSnapshotStorage(): Promise<void> {
  await snapshotStorage.removeItem?.(SNAPSHOT_STORAGE_KEY);
}

export const useSnapshotStore = create<SnapshotStoreState>()(
  persist(
    (set, get) => ({
  rawSnapshot: null,
  initialSnapshot: null,
  initialLoadedAt: null,
  fileName: "",
  rawFileSize: 0,
  activeWindowId: "1",
  activePanelId: null,
  rootNodes: [],
  selectedIds: new Set<string>(),
  expandedIds: new Set<string>(),
  searchQuery: "",
  panelFilter: null,
  containerFilter: null,
  onlyDuplicates: false,
  onlyPinned: false,
  ruleFilter: null,
  onlyUnmatchedByRules: false,
  aiTabTags: {},
  aiTagFilter: null,
  aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
  duplicateUrls: new Set<string>(),
  lastChangedIds: new Set<string>(),

  proportionReport: null,
  isAnalyzing: false,
  isClassifying: false,
  progressStatus: "",
  classificationProgress: { current: 0, total: 0 },

  aiProcessedCache: null,
  aiChatMessages: [],
  aiChatSessions: [],
  activeChatSessionId: null,
  generatingAiSessions: {},
  isAIDiffModalOpen: false,
  activeMergeReport: null,
  isOverviewHopupOpen: false,
  pendingDraftRule: null,
  ruleDraft: null,

  undoStack: [],
  redoStack: [],

  loadSnapshot: (jsonString, fileName) => {
    abortAllAiControllers();
    const parsed = parseSnapshot(jsonString);
    const winKeys = Object.keys(parsed.snapshot.windows);
    const primaryWinId = winKeys[0] || "1";
    const tabs = parsed.snapshot.windows[primaryWinId]?.tabs || [];
    const tree = buildTabTree(tabs);
    const duplicates = getDuplicateUrlSet(tabs);

    const initialExpanded = new Set<string>(tree.map((n) => n.id));
    syncSnapshotCookie(fileName, tabs.length);

    set({
      rawSnapshot: parsed.snapshot,
      initialSnapshot: parsed.snapshot,
      initialLoadedAt: Date.now(),
      fileName,
      rawFileSize: new Blob([jsonString]).size,
      activeWindowId: primaryWinId,
      activePanelId: null,
      panelFilter: null,
      containerFilter: null,
      rootNodes: tree,
      duplicateUrls: duplicates,
      lastChangedIds: new Set<string>(),
      expandedIds: initialExpanded,
      selectedIds: new Set<string>(),
      searchQuery: "",
      onlyDuplicates: false,
      onlyPinned: false,
      ruleFilter: null,
      onlyUnmatchedByRules: false,
      aiTabTags: {},
      aiTagFilter: null,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      undoStack: [],
      redoStack: [],
      proportionReport: null,
      aiProcessedCache: null,
      generatingAiSessions: {},
      isAIDiffModalOpen: false,
      activeMergeReport: null,
    });
  },

  resetToInitialSnapshot: () => {
    abortAllAiControllers();
    const {
      initialSnapshot,
      rawSnapshot,
      fileName,
      activeWindowId,
      undoStack,
      aiTabTags,
      aiTagFilter,
    } = get();
    if (!initialSnapshot || !rawSnapshot) return false;
    const winKeys = Object.keys(initialSnapshot.windows || {});
    const targetWinId = initialSnapshot.windows?.[activeWindowId] ? activeWindowId : winKeys[0] || "1";
    const tabs = initialSnapshot.windows?.[targetWinId]?.tabs || [];
    const tree = buildTabTree(tabs);
    const duplicates = getDuplicateUrlSet(tabs);
    const initialExpanded = new Set<string>(tree.map((n) => n.id));
    const tagState = pruneTagsState(aiTabTags, aiTagFilter, tabs);
    syncSnapshotCookie(fileName, tabs.length);

    set({
      rawSnapshot: initialSnapshot,
      activeWindowId: targetWinId,
      activePanelId: null,
      panelFilter: null,
      containerFilter: null,
      rootNodes: tree,
      duplicateUrls: duplicates,
      lastChangedIds: new Set<string>(),
      expandedIds: initialExpanded,
      selectedIds: new Set<string>(),
      searchQuery: "",
      onlyDuplicates: false,
      onlyPinned: false,
      ruleFilter: null,
      onlyUnmatchedByRules: false,
      ...tagState,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      proportionReport: null,
      aiProcessedCache: null,
      generatingAiSessions: {},
      activeMergeReport: null,
    });
    return true;
  },

  setActivePanelId: (panelId) => {
    set((s) => ({
      activePanelId: panelId,
      panelFilter: panelId,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { panelFilter: panelId })
      ),
    }));
  },

  selectTab: (id, isMulti, isRange) => {
    const { selectedIds, rootNodes } = get();
    const shouldCascade = useConfigStore.getState().cascadeSelectChildren;
    const targetIds = shouldCascade ? findNodeAndDescendants(rootNodes, id) : [id];
    if (targetIds.length === 0) targetIds.push(id);

    const next = new Set(isMulti ? selectedIds : []);

    if (isMulti) {
      const isCurrentlySelected = next.has(id);
      if (isCurrentlySelected) {
        for (const tid of targetIds) next.delete(tid);
      } else {
        for (const tid of targetIds) next.add(tid);
      }
    } else {
      next.clear();
      for (const tid of targetIds) next.add(tid);
    }

    set({ selectedIds: next });
  },

  selectAll: () => {
    const { rootNodes } = get();
    const all = new Set<string>();
    // Use the same predicate as filterTree, but only collect tabs that match
    // on their own merits. Ancestors kept solely for structure must not be
    // selected, otherwise batch actions can touch tabs outside the filter.
    const matchesFilters = buildVisibleTabMatcher(get());

    function collectMatching(nodes: TabTreeNode[]) {
      for (const n of nodes) {
        if (matchesFilters(n.tab)) {
          all.add(n.id);
        }
        if (n.children && n.children.length > 0) collectMatching(n.children);
      }
    }
    collectMatching(rootNodes);

    set({ selectedIds: all });
  },

  clearSelection: () => {
    set({ selectedIds: new Set<string>() });
  },

  pruneSelectionToFilters: () => {
    const state = get();
    const next = applySelectionFilters(state.selectedIds, state.rootNodes, selectionFiltersOf(state));
    if (next === state.selectedIds) return 0;
    set({ selectedIds: next });
    return state.selectedIds.size - next.size;
  },

  toggleExpand: (id) => {
    const { expandedIds } = get();
    const next = new Set(expandedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    set({ expandedIds: next });
  },

  expandAll: () => {
    const { rootNodes } = get();
    const all = new Set<string>();
    function collect(nodes: TabTreeNode[]) {
      for (const n of nodes) {
        if (n.children && n.children.length > 0) {
          all.add(n.id);
          collect(n.children);
        }
      }
    }
    collect(rootNodes);
    set({ expandedIds: all });
  },

  collapseAll: () => {
    set({ expandedIds: new Set<string>() });
  },

  setSearchQuery: (searchQuery) =>
    set((s) => ({
      searchQuery,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { searchQuery })
      ),
    })),
  setPanelFilter: (panelFilter) =>
    set((s) => ({
      panelFilter,
      activePanelId: panelFilter,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { panelFilter })
      ),
    })),
  setContainerFilter: (containerFilter) =>
    set((s) => ({
      containerFilter,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { containerFilter })
      ),
    })),
  setOnlyDuplicates: (onlyDuplicates) =>
    set((s) => ({
      onlyDuplicates,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { onlyDuplicates })
      ),
    })),
  setOnlyPinned: (onlyPinned) =>
    set((s) => ({
      onlyPinned,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { onlyPinned })
      ),
    })),
  setRuleFilter: (ruleFilter) =>
    set((s) => {
      const onlyUnmatchedByRules = ruleFilter ? false : s.onlyUnmatchedByRules;
      return {
        ruleFilter,
        onlyUnmatchedByRules,
        selectedIds: pruneSelectionAgainstFilters(
          s.selectedIds,
          s.rootNodes,
          selectionFiltersOf(s, { ruleFilter, onlyUnmatchedByRules })
        ),
      };
    }),
  setOnlyUnmatchedByRules: (onlyUnmatchedByRules) =>
    set((s) => {
      const ruleFilter = onlyUnmatchedByRules ? null : s.ruleFilter;
      return {
        onlyUnmatchedByRules,
        ruleFilter,
        selectedIds: pruneSelectionAgainstFilters(
          s.selectedIds,
          s.rootNodes,
          selectionFiltersOf(s, { onlyUnmatchedByRules, ruleFilter })
        ),
      };
    }),
  setAiTabTags: (aiTabTags) =>
    set((s) => ({
      aiTabTags,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { aiTabTags })
      ),
    })),
  mergeAiTabTags: (tags) =>
    set((state) => {
      const aiTabTags = applyTabTagPatch(state.aiTabTags, tags);
      return {
        aiTabTags,
        selectedIds: pruneSelectionAgainstFilters(
          state.selectedIds,
          state.rootNodes,
          selectionFiltersOf(state, { aiTabTags })
        ),
      };
    }),
  clearAiTabTags: () =>
    set((state) => ({
      aiTabTags: {},
      aiTagFilter: null,
      selectedIds: pruneSelectionAgainstFilters(
        state.selectedIds,
        state.rootNodes,
        selectionFiltersOf(state, { aiTabTags: {}, aiTagFilter: null })
      ),
    })),
  setAiTagFilter: (aiTagFilter) =>
    set((s) => ({
      aiTagFilter,
      selectedIds: pruneSelectionAgainstFilters(
        s.selectedIds,
        s.rootNodes,
        selectionFiltersOf(s, { aiTagFilter })
      ),
    })),
  pruneAiTabTags: (validTabIds) =>
    set((state) => {
      const ids =
        validTabIds ||
        new Set(
          flattenTabTree(state.rootNodes)
            .filter((t) => !t.isGroup)
            .map((t) => String(t.id))
        );
      const pruned = pruneTabTagsMap(state.aiTabTags, ids);
      const nextFilter =
        state.aiTagFilter && Object.values(pruned).some((tags) => tags.includes(state.aiTagFilter!))
          ? state.aiTagFilter
          : null;
      return {
        aiTabTags: pruned,
        aiTagFilter: nextFilter,
        selectedIds: pruneSelectionAgainstFilters(
          state.selectedIds,
          state.rootNodes,
          selectionFiltersOf(state, { aiTabTags: pruned, aiTagFilter: nextFilter })
        ),
      };
    }),
  abortGlobalAiTagging: () => {
    if (activeAiTaggingController) {
      try {
        activeAiTaggingController.abort();
      } catch {}
    }
  },
  startGlobalAiTagging: async ({
    tabs,
    aiConfig,
    taggingConfig,
    incremental = false,
    mode,
    source,
    clusterReport,
    anchorVocabulary,
    clusterHintsByTabId,
    onUsage,
    getUsageStats,
  }) => {
    const state = get();
    if (state.aiTaggingTask.isRunning || !state.rawSnapshot) {
      return null;
    }

    const targetTabs = tabs || flattenTabTree(state.rootNodes);
    const resolvedMode = mode || (incremental ? "incremental" : "full");
    const couplingEnabled = taggingConfig.clusterCoupling ?? true;
    const resolvedClusterReport = couplingEnabled
      ? clusterReport ??
        (targetTabs.length > 0
          ? clusterSnapshotTabs(
              targetTabs,
              state.rawSnapshot.panels,
              "balanced",
              buildArchitectTagSignals(targetTabs, state.aiTabTags, taggingConfig).topicTagsByTab
            )
          : null)
      : null;
    const controller = new AbortController();
    const runEpoch = aiTaggingSnapshotEpoch;
    activeAiTaggingController = controller;

    set({
      aiTaggingTask: {
        isRunning: true,
        source,
        mode: resolvedMode,
        currentBatch: 0,
        totalBatches: 0,
        completedTabs: 0,
        totalTabs: targetTabs.length,
        phase: "tagging",
        verifyCandidatesCount: 0,
      },
    });

    try {
      const result = await runBatchTabTagging(targetTabs, aiConfig, taggingConfig, {
        signal: controller.signal,
        incremental,
        existingTabTags: state.aiTabTags,
        clusterReport: resolvedClusterReport,
        anchorVocabulary: couplingEnabled ? anchorVocabulary : undefined,
        clusterHintsByTabId: couplingEnabled ? clusterHintsByTabId : undefined,
        verifyLowConfidenceTags: Boolean(taggingConfig.verifyLowConfidenceTags),
        customSystemPrompt: useConfigStore.getState().aiPrompts?.tabTaggingPrompt,
        onUsage,
        getUsageStats,
        onProgress: (p) => {
          if (controller.signal.aborted || aiTaggingSnapshotEpoch !== runEpoch) return;
          set((curr) => {
            const aiTabTags = applyTabTagPatch(curr.aiTabTags, p.tagsMap);
            return {
              aiTabTags,
              selectedIds: pruneSelectionAgainstFilters(
                curr.selectedIds,
                curr.rootNodes,
                selectionFiltersOf(curr, { aiTabTags })
              ),
              aiTaggingTask: {
                ...curr.aiTaggingTask,
                isRunning: true,
                currentBatch: p.currentBatch,
                totalBatches: p.totalBatches,
                completedTabs: p.completedTabs,
                totalTabs: p.totalTabs,
                phase: p.phase || "tagging",
                verifyCandidatesCount: p.verifyCandidatesCount || 0,
              },
            };
          });
        },
      });

      if (controller.signal.aborted || aiTaggingSnapshotEpoch !== runEpoch) {
        return null;
      }
      if (Object.keys(result.tabTags).length > 0) {
        set((curr) => {
          const aiTabTags = applyTabTagPatch(curr.aiTabTags, result.tabTags);
          return {
            aiTabTags,
            selectedIds: pruneSelectionAgainstFilters(
              curr.selectedIds,
              curr.rootNodes,
              selectionFiltersOf(curr, { aiTabTags })
            ),
          };
        });
      }
      return result;
    } finally {
      // COR(92): only the task that still owns the controller and snapshot
      // epoch may reset the shared tagging task state.
      if (
        activeAiTaggingController === controller &&
        aiTaggingSnapshotEpoch === runEpoch
      ) {
        activeAiTaggingController = null;
        set({
          aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
        });
      }
    }
  },

  renamePanel: (panelId, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return false;
    const { rawSnapshot, undoStack, aiTabTags, aiTagFilter } = get();
    if (!rawSnapshot) return false;
    const existingPanel = rawSnapshot.panels?.[panelId];
    const existingSidebarPanel = rawSnapshot.sidebar?.panels?.[panelId];
    if (!existingPanel && !existingSidebarPanel) return false;
    const prevName = existingPanel?.name ?? existingSidebarPanel?.name ?? "";
    if (prevName === trimmed) return false;

    const nextPanels = {
      ...(rawSnapshot.panels || {}),
      [panelId]: {
        ...(existingPanel || { id: panelId, name: prevName }),
        id: existingPanel?.id || panelId,
        name: trimmed,
      },
    };
    const nextSidebar = rawSnapshot.sidebar?.panels
      ? {
          ...rawSnapshot.sidebar,
          panels: {
            ...rawSnapshot.sidebar.panels,
            ...(existingSidebarPanel
              ? { [panelId]: { ...existingSidebarPanel, name: trimmed } }
              : {}),
          },
        }
      : rawSnapshot.sidebar;

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: {
        ...rawSnapshot,
        panels: nextPanels,
        ...(nextSidebar ? { sidebar: nextSidebar } : {}),
      },
    });
    return true;
  },

  applySnapshotUpdate: (newSnapshot, actionLabel, tagPatch) => {
    const { rawSnapshot, undoStack, aiTabTags, aiTagFilter, expandedIds, rootNodes } = get();
    if (!rawSnapshot) return;

    const winKeys = Object.keys(newSnapshot.windows);
    const primaryWinId = winKeys[0] || "1";
    const tabs = newSnapshot.windows[primaryWinId]?.tabs || [];
    const tree = buildTabTree(tabs);
    const duplicates = getDuplicateUrlSet(tabs);
    // COR(60): tags synced with the apply are merged before the single
    // history entry is captured, so undo/redo restores snapshot + tags together.
    const mergedTags = tagPatch ? applyTabTagPatch(aiTabTags, tagPatch) : aiTabTags;
    const tagState = pruneTagsState(mergedTags, aiTagFilter, tabs);
    const existingRootIds = new Set(rootNodes.map((n) => n.id));
    const nextExpanded = new Set(expandedIds);
    for (const n of tree) {
      if (n.children.length > 0 && !existingRootIds.has(n.id)) nextExpanded.add(n.id);
    }

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, tabs.length);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: newSnapshot,
      rootNodes: tree,
      duplicateUrls: duplicates,
      selectedIds: new Set<string>(),
      expandedIds: nextExpanded,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      ...tagState,
    });
  },

  deleteSelected: () => {
    const { rootNodes, selectedIds, rawSnapshot, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (selectedIds.size === 0 || !rawSnapshot) return;

    const updatedNodes = batchDeleteNodes(rootNodes, selectedIds);
    const updatedTabs = flattenTabTree(updatedNodes);
    const tagState = pruneTagsState(aiTabTags, aiTagFilter, updatedTabs);

    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: updatedNodes,
      selectedIds: new Set<string>(),
      duplicateUrls: getDuplicateUrlSet(updatedTabs),
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      ...tagState,
    });
  },

  markSelectedPinned: (pinned) => {
    const { rootNodes, selectedIds, rawSnapshot, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (selectedIds.size === 0 || !rawSnapshot) return;

    const updatedNodes = batchUpdatePinned(rootNodes, selectedIds, pinned);
    const updatedTabs = flattenTabTree(updatedNodes);

    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);

    const flashedIds = new Set(selectedIds);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: updatedNodes,
      lastChangedIds: flashedIds,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
    });
    scheduleRowFlashClear(set);
  },

  moveSelectedToPanel: (targetPanelId) => {
    const { rootNodes, selectedIds, rawSnapshot, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (selectedIds.size === 0 || !rawSnapshot) return;

    const updatedNodes = batchUpdatePanel(rootNodes, selectedIds, targetPanelId);
    const updatedTabs = flattenTabTree(updatedNodes, targetPanelId);

    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);
    const flashedIds = new Set(selectedIds);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: updatedNodes,
      selectedIds: new Set<string>(),
      lastChangedIds: flashedIds,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
    });
    scheduleRowFlashClear(set);
  },

  groupSelectedTabs: (groupTitle) => {
    const { rootNodes, selectedIds, rawSnapshot, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (selectedIds.size === 0 || !rawSnapshot) return 0;

    const currentTabs = flattenTabTree(rootNodes);
    const selectedSet = new Set<string>(selectedIds);
    const selectedTabs: SideberyTab[] = [];
    let firstSelectedIdx = -1;

    currentTabs.forEach((t, idx) => {
      if (selectedSet.has(String(t.id)) && !t.pinned) {
        if (firstSelectedIdx === -1) firstSelectedIdx = idx;
        selectedTabs.push(t);
      }
    });

    if (selectedTabs.length === 0) return 0;

    const panelCounts = new Map<string, number>();
    selectedTabs.forEach((t) => {
      const pid = t.panelId || "main";
      panelCounts.set(pid, (panelCounts.get(pid) || 0) + 1);
    });
    let targetPanelId = selectedTabs[0].panelId || "main";
    let maxCount = 0;
    panelCounts.forEach((count, pid) => {
      if (count > maxCount) {
        maxCount = count;
        targetPanelId = pid;
      }
    });

    const extMatch = currentTabs.find((t) => /^moz-extension:\/\/[^/]+/.test(t.url || ""))?.url.match(/^(moz-extension:\/\/[^/]+)/);
    const extensionBaseUrl = extMatch ? extMatch[1] : "moz-extension://sidebery-placeholder";
    const title = (groupTitle || "").trim() || "新建分组";
    const groupId = `group_manual_${Date.now()}`;
    const groupUrl = `${extensionBaseUrl}/sidebery/group.html#${encodeURIComponent(title)}`;

    const groupTab: SideberyTab = {
      id: groupId,
      panelId: targetPanelId,
      parentId: -1,
      lvl: 0,
      title,
      url: groupUrl,
      folded: false,
      isGroup: true,
      customTitle: null,
    };

    const selectedTabIds = new Set(selectedTabs.map((t) => String(t.id)));
    const groupedChildren: SideberyTab[] = selectedTabs.map((t) => ({
      ...t,
      panelId: targetPanelId,
      parentId: groupId,
      lvl: 1,
    }));

    const remainingTabs = currentTabs.filter((t) => !selectedTabIds.has(String(t.id)));
    let insertAt = 0;
    let seenCount = 0;
    for (let i = 0; i < currentTabs.length && i < firstSelectedIdx; i++) {
      if (!selectedTabIds.has(String(currentTabs[i].id))) seenCount++;
    }
    insertAt = Math.min(seenCount, remainingTabs.length);

    const updatedTabs = [
      ...remainingTabs.slice(0, insertAt),
      groupTab,
      ...groupedChildren,
      ...remainingTabs.slice(insertAt),
    ];

    const updatedNodes = buildTabTree(updatedTabs);
    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: updatedNodes,
      selectedIds: new Set<string>(),
      lastChangedIds: new Set<string>([groupId]),
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
    });
    scheduleRowFlashClear(set);
    return selectedTabs.length;
  },

  undo: () => {
    const { undoStack, redoStack, rawSnapshot, activeWindowId, aiTabTags, aiTagFilter } = get();
    if (undoStack.length === 0 || !rawSnapshot) return;

    const entry = undoStack[undoStack.length - 1];
    const prevSnapshot = entry.snapshot;
    const newUndo = undoStack.slice(0, -1);
    const tabs = prevSnapshot.windows[activeWindowId]?.tabs || [];
    const tree = buildTabTree(tabs);
    const tagState = pruneTagsState(entry.aiTabTags, entry.aiTagFilter, tabs);

    abortAiTaggingTaskController();
    set({
      rawSnapshot: prevSnapshot,
      rootNodes: tree,
      undoStack: newUndo,
      redoStack: pushHistoryEntry(redoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      duplicateUrls: getDuplicateUrlSet(tabs),
      selectedIds: new Set<string>(),
      isAIDiffModalOpen: false,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      ...tagState,
    });
  },

  redo: () => {
    const { redoStack, undoStack, rawSnapshot, activeWindowId, aiTabTags, aiTagFilter } = get();
    if (redoStack.length === 0 || !rawSnapshot) return;

    const entry = redoStack[redoStack.length - 1];
    const nextSnapshot = entry.snapshot;
    const newRedo = redoStack.slice(0, -1);
    const tabs = nextSnapshot.windows[activeWindowId]?.tabs || [];
    const tree = buildTabTree(tabs);
    const tagState = pruneTagsState(entry.aiTabTags, entry.aiTagFilter, tabs);

    abortAiTaggingTaskController();
    set({
      rawSnapshot: nextSnapshot,
      rootNodes: tree,
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: newRedo,
      duplicateUrls: getDuplicateUrlSet(tabs),
      selectedIds: new Set<string>(),
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      ...tagState,
    });
  },

  setProportionReport: (proportionReport) => set({ proportionReport }),

  updateCategoryName: (categoryId, newName) => {
    const { proportionReport } = get();
    if (!proportionReport) return;
    set({
      proportionReport: {
        ...proportionReport,
        categories: proportionReport.categories.map((c) =>
          c.id === categoryId ? { ...c, name: newName } : c
        ),
      },
    });
  },

  updateCategoryRatio: (categoryId, newRatio) => {
    const { proportionReport } = get();
    if (!proportionReport) return;
    set({
      proportionReport: {
        ...proportionReport,
        categories: proportionReport.categories.map((c) =>
          c.id === categoryId ? { ...c, targetRatio: newRatio } : c
        ),
      },
    });
  },

  removeCategory: (categoryId) => {
    const { proportionReport } = get();
    if (!proportionReport) return;
    set({
      proportionReport: {
        ...proportionReport,
        categories: proportionReport.categories.filter((c) => c.id !== categoryId),
      },
    });
  },

  updateCategory: (categoryId, updates) => {
    const { proportionReport } = get();
    if (!proportionReport) return;
    set({
      proportionReport: {
        ...proportionReport,
        categories: proportionReport.categories.map((c) =>
          c.id === categoryId ? { ...c, ...updates } : c
        ),
      },
    });
  },

  addCategory: (name, options) => {
    const { proportionReport } = get();
    if (!proportionReport) return;
    const newCat = {
      id: `cat_${Date.now()}`,
      name,
      color: options?.color || "#38bdf8",
      ratio: 0,
      targetRatio: 0,
      description: options?.description || "用户自定义分类",
      matchCount: 0,
      keywords: options?.keywords || [],
      associatedRuleId: options?.associatedRuleId,
    };
    set({
      proportionReport: {
        ...proportionReport,
        categories: [...proportionReport.categories, newCat],
      },
    });
  },

  setIsAnalyzing: (isAnalyzing, status = "") => set({ isAnalyzing, progressStatus: status }),
  setIsClassifying: (isClassifying, classificationProgress = { current: 0, total: 0 }) =>
    set({ isClassifying, classificationProgress }),

  applyTreeCategorization: (classificationMap, categoryNames) => {
    const { rootNodes, rawSnapshot, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (!rawSnapshot) return;

    const nextTree = reorganizeTreeIntoCategories(rootNodes, classificationMap, categoryNames);
    const updatedTabs = flattenTabTree(nextTree);

    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: nextTree,
      selectedIds: new Set<string>(),
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
    });
  },

  applyPanelCategorization: (classificationMap, categories) => {
    const { rawSnapshot, rootNodes, activeWindowId, undoStack, aiTabTags, aiTagFilter } = get();
    if (!rawSnapshot) return;

    const flatTabs = flattenTabTree(rootNodes);
    const { tabs: updatedTabs, panels: updatedPanels } = reorganizeTabsIntoPanels(
      flatTabs,
      classificationMap,
      categories,
      rawSnapshot.panels || {}
    );

    const nextTree = buildTabTree(updatedTabs);
    const updatedSnapshot: SideberySnapshot = {
      ...rawSnapshot,
      panels: updatedPanels,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs: updatedTabs },
      },
    };

    abortAiTaggingTaskController();
    syncSnapshotCookie(get().fileName, updatedTabs.length);

    set({
      undoStack: pushHistoryEntry(undoStack, { snapshot: rawSnapshot, aiTabTags, aiTagFilter }),
      redoStack: [],
      rawSnapshot: updatedSnapshot,
      rootNodes: nextTree,
      selectedIds: new Set<string>(),
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
    });
  },

  getExportSnapshot: (mode) => {
    const { rawSnapshot, rootNodes, activeWindowId } = get();
    if (!rawSnapshot) throw new Error("没有可导出的快照数据");
    const tabs = flattenTabTree(rootNodes);
    return {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [activeWindowId]: { tabs },
      },
    };
  },

  setAiProcessedCache: (cache) => set({ aiProcessedCache: cache }),
  setAiChatMessages: (messages) => set({ aiChatMessages: messages }),
  addAiChatMessage: (message, targetSessionId) =>
    set((state) => {
      // If the user switched to a different session while an async AI request was in flight,
      // append the message to the original targetSessionId without disturbing the active view.
      if (targetSessionId && targetSessionId !== state.activeChatSessionId) {
        const nextSessions = (state.aiChatSessions || []).map((s) => {
          if (s.id !== targetSessionId) return s;
          return {
            ...s,
            updatedAt: Date.now(),
            messages: [...(s.messages || []), message],
          };
        });
        return { aiChatSessions: nextSessions };
      }
      const isDiffNotice =
        message.sender === "system" &&
        (Boolean(message.appliedSchemeId) || /^已生成【.*】差分/.test(message.text || ""));
      const baseMessages = isDiffNotice
        ? state.aiChatMessages.filter(
            (m) =>
              !(
                m.sender === "system" &&
                (Boolean(m.appliedSchemeId) || /^已生成【.*】差分/.test(m.text || ""))
              )
          )
        : state.aiChatMessages;
      const nextMessages = [...baseMessages, message];
      const now = Date.now();
      let sessionId = state.activeChatSessionId;
      let nextSessions = [...(state.aiChatSessions || [])];

      if (!sessionId) {
        sessionId = `chat_${now}`;
        const firstUserText =
          nextMessages.find((m) => m.sender === "user")?.text ||
          message.text ||
          "新对话";
        const autoTitle = firstUserText.trim().slice(0, 24) || "新对话";
        nextSessions = [
          { id: sessionId, title: autoTitle, updatedAt: now, messages: nextMessages },
          ...nextSessions,
        ];
      } else {
        const exists = nextSessions.some((s) => s.id === sessionId);
        if (exists) {
          nextSessions = nextSessions.map((s) =>
            s.id === sessionId ? { ...s, updatedAt: now, messages: nextMessages } : s
          );
        } else {
          const firstUserText =
            nextMessages.find((m) => m.sender === "user")?.text || "新对话";
          nextSessions = [
            {
              id: sessionId,
              title: firstUserText.trim().slice(0, 24) || "新对话",
              updatedAt: now,
              messages: nextMessages,
            },
            ...nextSessions,
          ];
        }
      }

      return {
        aiChatMessages: nextMessages,
        activeChatSessionId: sessionId,
        aiChatSessions: nextSessions.slice(0, MAX_PERSISTED_AI_SESSIONS),
      };
    }),
  updateSchemeInChat: (messageId, updatedScheme, report, targetSessionId) =>
    set((state) => {
      const applyToMessages = (messages: AIChatMessage[]) =>
        messages.map((msg) => {
          if (msg.id !== messageId || !msg.schemes) return msg;
          return {
            ...msg,
            ...(report ? { schemeReports: { ...msg.schemeReports, [updatedScheme.id]: report } } : {}),
            schemes: msg.schemes.map((s) => (s.id === updatedScheme.id ? updatedScheme : s)),
          };
        });

      // COR(46): an async split/refine result belongs to the session that
      // started it. If the user switched sessions meanwhile, update that
      // session's messages without touching the active view.
      if (targetSessionId && targetSessionId !== state.activeChatSessionId) {
        const nextSessions = (state.aiChatSessions || []).map((s) =>
          s.id === targetSessionId
            ? { ...s, updatedAt: Date.now(), messages: applyToMessages(s.messages || []) }
            : s
        );
        return { aiChatSessions: nextSessions };
      }

      const nextMessages = applyToMessages(state.aiChatMessages);
      const nextSessions = state.activeChatSessionId
        ? (state.aiChatSessions || []).map((s) =>
            s.id === state.activeChatSessionId ? { ...s, messages: nextMessages } : s
          )
        : state.aiChatSessions || [];
      return {
        aiChatMessages: nextMessages,
        aiChatSessions: nextSessions,
      };
    }),
  updateOutlineInChat: (messageId, updatedOutline, targetSessionId) =>
    set((state) => {
      const applyToMessages = (messages: AIChatMessage[]) =>
        messages.map((msg) => (msg.id === messageId ? { ...msg, outline: updatedOutline } : msg));

      if (targetSessionId && targetSessionId !== state.activeChatSessionId) {
        const nextSessions = (state.aiChatSessions || []).map((s) =>
          s.id === targetSessionId
            ? { ...s, updatedAt: Date.now(), messages: applyToMessages(s.messages || []) }
            : s
        );
        return { aiChatSessions: nextSessions };
      }

      const nextMessages = applyToMessages(state.aiChatMessages);
      const nextSessions = state.activeChatSessionId
        ? (state.aiChatSessions || []).map((s) =>
            s.id === state.activeChatSessionId ? { ...s, messages: nextMessages } : s
          )
        : state.aiChatSessions || [];
      return {
        aiChatMessages: nextMessages,
        aiChatSessions: nextSessions,
      };
    }),
  clearAiChatMessages: () => set({ aiChatMessages: [], activeChatSessionId: null }),
  startNewAiChat: () => set({ aiChatMessages: [], activeChatSessionId: null }),
  selectAiChatSession: (sessionId) =>
    set((state) => {
      const target = (state.aiChatSessions || []).find((s) => s.id === sessionId);
      if (!target) return state;
      return {
        activeChatSessionId: target.id,
        aiChatMessages: target.messages || [],
      };
    }),
  renameAiChatSession: (sessionId, newTitle) =>
    set((state) => {
      const clean = newTitle.trim();
      if (!clean) return state;
      return {
        aiChatSessions: (state.aiChatSessions || []).map((s) =>
          s.id === sessionId ? { ...s, title: clean } : s
        ),
      };
    }),
  deleteAiChatSession: (sessionId) =>
    set((state) => {
      const remaining = (state.aiChatSessions || []).filter((s) => s.id !== sessionId);
      const deletingActive = state.activeChatSessionId === sessionId;
      abortSessionAiController(sessionId);
      const nextGenerating = { ...state.generatingAiSessions };
      delete nextGenerating[sessionId];
      return {
        aiChatSessions: remaining,
        activeChatSessionId: deletingActive ? null : state.activeChatSessionId,
        aiChatMessages: deletingActive ? [] : state.aiChatMessages,
        generatingAiSessions: nextGenerating,
      };
    }),
  beginAiGeneration: (sessionId, controller, initialStatus = "") => {
    const existing = activeAiAbortControllers.get(sessionId);
    if (existing && existing !== controller) {
      abortSessionAiController(sessionId);
    }
    activeAiAbortControllers.set(sessionId, controller);
    set((state) => ({
      generatingAiSessions: {
        ...state.generatingAiSessions,
        [sessionId]: { liveTrace: null, statusText: initialStatus },
      },
    }));
  },
  updateAiGeneration: (sessionId, updater, controller) => {
    if (controller && activeAiAbortControllers.get(sessionId) !== controller) return;
    set((state) => {
      const cur = state.generatingAiSessions[sessionId];
      if (!cur) return state;
      const nextTrace =
        typeof updater.liveTrace === "function"
          ? updater.liveTrace(cur.liveTrace)
          : updater.liveTrace !== undefined
            ? updater.liveTrace
            : cur.liveTrace;
      const nextStatus = updater.statusText !== undefined ? updater.statusText : cur.statusText;
      return {
        generatingAiSessions: {
          ...state.generatingAiSessions,
          [sessionId]: { liveTrace: nextTrace, statusText: nextStatus },
        },
      };
    });
  },
  endAiGeneration: (sessionId, controller) => {
    if (controller && activeAiAbortControllers.get(sessionId) !== controller) return;
    activeAiAbortControllers.delete(sessionId);
    set((state) => {
      if (!state.generatingAiSessions[sessionId]) return state;
      const next = { ...state.generatingAiSessions };
      delete next[sessionId];
      return { generatingAiSessions: next };
    });
  },
  abortAiGeneration: (sessionId) => {
    abortSessionAiController(sessionId);
    set((state) => {
      if (!state.generatingAiSessions[sessionId]) return state;
      const next = { ...state.generatingAiSessions };
      delete next[sessionId];
      return { generatingAiSessions: next };
    });
  },
  setIsAIDiffModalOpen: (open) => set({ isAIDiffModalOpen: open }),
  setActiveMergeReport: (report: AIMergeReport | null) => set({ activeMergeReport: report }),
  setIsOverviewHopupOpen: (open) => set({ isOverviewHopupOpen: open }),
  setPendingDraftRule: (rule) => set({ pendingDraftRule: rule }),
  setRuleDraft: (draft) => set({ ruleDraft: draft }),

  updateProcessedTreeTarget: (targetMode, targetPanelId, options) => {
    const { aiProcessedCache } = get();
    if (!aiProcessedCache) return;

    const classificationMap = new Map<string, string>(Object.entries(aiProcessedCache.classificationMap));
    const categories = aiProcessedCache.categoryNames.map((name, i) => ({ id: `cat_${i}`, name }));

    // COR(44): preview-only strategy. Never mutate the global crossPanelMerge
    // config here; the chosen strategy is written back only when applied.
    const { rulesSettings } = useConfigStore.getState();
    const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;
    const createGroupTabs = rulesSettings.createGroupTabs ?? true;
    const resolvedCrossPanelMerge =
      targetMode === "panel" ? true : (options?.crossPanelMerge ?? crossPanelMerge);

    // Rebuild the same protection set the original apply used: excluded tabs
    // plus every tab in a locked panel. Without this, switching target mode
    // would push protected tabs into the uncategorized group.
    const preserveTabIds = new Set<string>(aiProcessedCache.excludedTabIds || []);
    const lockedPanels = new Set<string>(aiProcessedCache.excludedPanelIds || []);
    const originalWinId =
      Object.keys(aiProcessedCache.originalSnapshot.windows || {})[0] || "1";
    const originalTabs =
      aiProcessedCache.originalSnapshot.windows?.[originalWinId]?.tabs || [];
    for (const t of originalTabs) {
      if (lockedPanels.has(t.panelId || "main")) {
        preserveTabIds.add(String(t.id));
      }
    }
    const categoryMeta = new Map(
      Object.entries(aiProcessedCache.categoryMeta || {})
    );

    const { processedSnapshot } = buildProcessedSnapshot(
      aiProcessedCache.originalSnapshot,
      classificationMap,
      categories,
      targetMode,
      targetMode === "tree" ? targetPanelId : undefined,
      {
        crossPanelMerge: resolvedCrossPanelMerge,
        createGroupTabs,
        preserveTabIds,
        categoryMeta,
      }
    );

    const updatedCache: AIProcessedCache = {
      ...aiProcessedCache,
      processedSnapshot,
      targetMode,
      targetPanelId: targetMode === "tree" ? targetPanelId : undefined,
    };

    set({
      aiProcessedCache: updatedCache,
    });
  },

  clearAllCache: () => {
    abortAllAiControllers();
    clearSnapshotCookies();
    void snapshotStorage.removeItem?.(SNAPSHOT_STORAGE_KEY);
    // COR(81): the rule-assistant chat keeps its own localStorage copy.
    useRuleChatSessionsStore.getState().clearSessions();
    set({
      rawSnapshot: null,
      initialSnapshot: null,
      initialLoadedAt: null,
      fileName: "",
      rawFileSize: 0,
      activeWindowId: "1",
      activePanelId: null,
      panelFilter: null,
      containerFilter: null,
      rootNodes: [],
      selectedIds: new Set<string>(),
      expandedIds: new Set<string>(),
      searchQuery: "",
      onlyDuplicates: false,
      onlyPinned: false,
      ruleFilter: null,
      onlyUnmatchedByRules: false,
      aiTabTags: {},
      aiTagFilter: null,
      aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
      duplicateUrls: new Set<string>(),
      lastChangedIds: new Set<string>(),
      proportionReport: null,
      isAnalyzing: false,
      isClassifying: false,
      progressStatus: "",
      classificationProgress: { current: 0, total: 0 },
      aiProcessedCache: null,
      aiChatMessages: [],
      aiChatSessions: [],
      activeChatSessionId: null,
      generatingAiSessions: {},
      isAIDiffModalOpen: false,
      activeMergeReport: null,
      isOverviewHopupOpen: false,
      undoStack: [],
      redoStack: [],
    });
  },
}),
    {
      name: SNAPSHOT_STORAGE_KEY,
      storage: createJSONStorage(() => snapshotStorage),
      partialize: (state) => ({
        rawSnapshot: state.rawSnapshot,
        initialSnapshot: state.initialSnapshot,
        // COR(82): timestamp used by the retention policy to auto-expire old data.
        persistedAt: Date.now(),
        initialLoadedAt: state.initialLoadedAt,
        fileName: state.fileName,
        rawFileSize: state.rawFileSize,
        activeWindowId: state.activeWindowId,
        activePanelId: state.activePanelId,
        panelFilter: state.panelFilter,
        proportionReport: state.proportionReport,
        aiTabTags: state.aiTabTags,
        aiChatMessages: compactMessagesForStorage(state.aiChatMessages),
        aiChatSessions: (state.aiChatSessions || [])
          .slice(0, MAX_PERSISTED_AI_SESSIONS)
          .map((s) => ({ ...s, messages: compactMessagesForStorage(s.messages || []) })),
        activeChatSessionId: state.activeChatSessionId,
        undoStack: state.undoStack.slice(-MAX_SNAPSHOT_HISTORY_STEPS),
        redoStack: state.redoStack.slice(-MAX_SNAPSHOT_HISTORY_STEPS),
      }),
      merge: (rawPersistedState: any, currentState: SnapshotStoreState) => {
        if (!rawPersistedState) return currentState;
        // Strip the retention metadata so it never leaks into live state.
        const { persistedAt: _persistedAt, ...persistedState } = rawPersistedState;
        const activeWinId = persistedState.activeWindowId || currentState.activeWindowId || "1";
        const tabs = persistedState.rawSnapshot?.windows?.[activeWinId]?.tabs || [];
        const rootNodes =
          Array.isArray(persistedState.rootNodes) && persistedState.rootNodes.length > 0
            ? persistedState.rootNodes
            : buildTabTree(tabs);
        const duplicates = getDuplicateUrlSet(tabs);
        const initialExpanded = new Set<string>(rootNodes.map((n: any) => n.id));
        // COR(49): keep panelFilter and activePanelId consistent after reload.
        // Persisted panel ids must still exist in the loaded snapshot.
        const isValidPanelId = (id: unknown): id is string => {
          if (typeof id !== "string" || !id) return false;
          const panels = persistedState.rawSnapshot?.panels;
          if (panels && typeof panels === "object" && id in panels) return true;
          return tabs.some((t: any) => (t.panelId || "main") === id);
        };
        const resolvedPanelFilter = isValidPanelId(persistedState.panelFilter)
          ? persistedState.panelFilter
          : isValidPanelId(persistedState.activePanelId)
            ? persistedState.activePanelId
            : null;
        return {
          ...currentState,
          ...persistedState,
          rootNodes,
          activePanelId: resolvedPanelFilter,
          panelFilter: resolvedPanelFilter,
          containerFilter: null,
          initialSnapshot: persistedState.initialSnapshot || persistedState.rawSnapshot || null,
          initialLoadedAt: persistedState.initialLoadedAt || null,
          duplicateUrls: duplicates,
          expandedIds: initialExpanded,
          selectedIds: new Set<string>(),
          isAIDiffModalOpen: false,
          activeMergeReport: null,
          isOverviewHopupOpen: false,
          aiChatMessages: Array.isArray(persistedState.aiChatMessages) ? persistedState.aiChatMessages : [],
          aiChatSessions: Array.isArray(persistedState.aiChatSessions) ? persistedState.aiChatSessions : [],
          activeChatSessionId: persistedState.activeChatSessionId || null,
          generatingAiSessions: {},
          aiTabTags:
            persistedState.aiTabTags && typeof persistedState.aiTabTags === "object"
              ? pruneTagsState(persistedState.aiTabTags, null, tabs).aiTabTags
              : {},
          undoStack: normalizeHistoryStack(persistedState.undoStack),
          redoStack: normalizeHistoryStack(persistedState.redoStack),
          aiTaggingTask: DEFAULT_AI_TAGGING_TASK,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state && state.rawSnapshot && typeof document !== "undefined") {
          const tabs = state.rawSnapshot.windows?.[state.activeWindowId || "1"]?.tabs || [];
          syncSnapshotCookie(state.fileName, tabs.length);
        }
      },
    }
  )
);
