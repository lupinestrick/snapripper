"use client";

import type { TabMicroCluster } from "@/types/ai";
import type { SideberySnapshot } from "@/types/sidebery";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import {
  useConfigStore,
  resolveEffectiveAIChatHistoryLayout,
} from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useGlobalAiTaggingRunner } from "@/hooks/useGlobalAiTaggingRunner";
import { useShallow } from "zustand/react/shallow";
import { toast } from "@/store/useFeedbackStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { getDuplicateUrlSet } from "@/services/treeOperations";
import { clusterSnapshotTabs, localClusterReport, scopeClusterReport } from "@/services/tabClusterEngine";
import { computeSnapshotComposition } from "@/services/snapshotDataService";
import { buildArchitectTagSignals, getTopicTagsForTab } from "@/services/aiArchitectTagAdapter";
import { buildArchitectRuleSignals } from "@/services/aiArchitectRuleAdapter";
import {
  formatSkeletonDraftText,
  parseSkeletonDraftText,
  resolveSkeletonDraftText,
  recordCorrectionExample,
} from "@/services/aiArchitectIntentAdapter";
import { getProviderMeta, checkAICallLimits } from "@/services/aiService";
import {
  sendArchitectChatRequest,
  sendArchitectOutlineRequest,
  MAX_ARCHITECT_GRILL_ROUNDS,
  formatGrillHistoryContent,
  splitClusterWithAI,
  sendArchitectDiagnosisRequest,
  DEFAULT_ARCHITECT_DIRECTION_CHIPS,
  applySchemeToSnapshot,
  getFallbackSchemes,
  computeSchemeCoverage,
} from "@/services/aiArchitectEngine";
import { applyClusterSplit, expandLocalSummary, reportForScheme } from "@/services/schemeClusterSplit";
import { repairSchemesIfNeeded } from "@/services/schemeRepairService";
import { shouldSubmitOnEnter } from "@/utils/imeSubmit";
import { confirmAndDeleteAiChatSession } from "@/services/aiChatSessionActions";
import {
  resolveActiveSchemeTarget,
  resolveMessageSelectedSchemeId,
  resolveRecommendedSchemeId,
  resolveSchemeForMessage,
} from "@/services/aiArchitectSchemeSelection";
import { buildSnapshotFingerprint, isSchemeSnapshotCompatible } from "@/services/snapshotFingerprint";
import { selectGeneratingSessionIds, selectSessionGenerationState } from "@/services/aiArchitectStreaming";
import {
  SCHEME_GRADE_LABELS,
  type SchemeGrade,
  pickRecommendedSchemeIndex,
  scoreScheme,
  validateScheme,
} from "@/services/schemeQuality";
import {
  ReorganizationScheme,
  AIChatMessage,
  CLUSTER_POLICY_PRESETS,
  ClusterGranularity,
  ClusterCompressionReport,
  ClusterPolicy,
  ThinkingTrace,
  CategorySkeletonItem,
  SchemeOutline,
  applyGranularityPreset,
  matchClusterPolicyPreset,
  normalizeClusterPolicy,
} from "@/types/ai";
import { THINKING_EFFORT_OPTIONS } from "@/constants/thinkingEffort";
import {
  ARCHITECT_FLOW_MODE_OPTIONS,
  architectFlowModePatch,
  resolveArchitectFlowMode,
  type ArchitectFlowMode,
} from "@/constants/architectFlow";
import {
  refineCandidates,
  refineMicroClustersWithAI,
} from "@/services/aiClusterRefineService";
import { ClusterSettingsModal } from "@/components/process/ClusterSettingsModal";
import { MicroClusterInspectorModal } from "@/components/process/MicroClusterInspectorModal";
import { reconcileClusterOverrides, applyClusterOverrides } from "@/services/clusterOverrides";
import {
  getChatScrollTrigger,
  isBatchSplitResultStale,
  resolveTailInspectionReport,
} from "@/services/aiArchitectPageLogic";
import { AddProviderModal } from "./AddProviderModal";
import { SchemeCard } from "./SchemeCard";
import { MarkdownView } from "./MarkdownView";
import { ThinkingTraceView } from "./ThinkingTraceView";
import { AIModelDropdown } from "./AIModelDropdown";
import { AIModelSettingsHopup, AIModelSettingsTab } from "./AIModelSettingsHopup";
import { BlueprintCanvasModal } from "./BlueprintCanvasModal";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { HorizontalStrip } from "@/components/ui/horizontal-strip";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/ui/empty-state";
import { UnifiedTabs } from "@/components/ui/tabs";
import { SegmentGroup } from "@/components/ui/segment-group";
import { INITIAL_ARCHITECT_ANALYSIS_PROMPT } from "@/constants/aiPrompts";
import {
  Bot,
  User,
  Sparkles,
  ArrowUp,
  Loader2,
  Settings,
  Plus,
  Check,
  ChevronDown,
  Layers,
  Zap,
  X,
  Tag,
  Pin,
  SlidersHorizontal,
  Undo2,
  History,
  Edit3,
  Trash2,
  Lock,
  Unlock,
  Compass,
  Square,
  Copy,
  ShieldCheck,
  Network,
  ListFilter,
  FileText,
  EyeOff,
  RotateCcw,
  Search,
  type LucideIcon,
} from "lucide-react";

const ARCHITECT_DIRECTION_ICONS: Partial<Record<string, LucideIcon>> = {
  cleanup: ShieldCheck,
  reorg: Network,
  incremental: Layers,
  rules: ListFilter,
};

function schemeGradeColor(grade: SchemeGrade): string {
  if (grade === "excellent") return "var(--success)";
  if (grade === "good") return "var(--accent-text)";
  if (grade === "fair") return "var(--warning)";
  return "var(--danger)";
}

const EMPTY_SCHEMES: ReorganizationScheme[] = [];

const LiveTracePanel = React.memo(function LiveTracePanel({ sessionId }: { sessionId: string }) {
  const genState = useSnapshotStore((s) => selectSessionGenerationState(s, sessionId));
  const liveTrace = genState?.liveTrace ?? null;
  const statusText = genState?.statusText ?? "";
  return (
    <>
      {liveTrace ? (
        <ThinkingTraceView trace={liveTrace} isLive />
      ) : (
        <div
          style={{
            padding: "0.45rem 0.85rem",
            borderRadius: "1rem",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            fontSize: "0.78rem",
            color: "var(--text-muted)",
            display: "inline-flex",
            alignItems: "center",
            gap: "0.4rem",
          }}
        >
          <Loader2 size={13} className="animate-spin" />
          <span>{statusText || "思考中..."}</span>
        </div>
      )}
    </>
  );
});

interface SchemeTabsGroupProps {
  message: AIChatMessage;
  fallbackReport?: ClusterCompressionReport;
  selectedSchemeId: string | null;
  applyingSchemeId: string | null;
  onSelectScheme: (messageId: string, schemeId: string) => void;
  onApply: (message: AIChatMessage, scheme: ReorganizationScheme, report?: ClusterCompressionReport) => void;
  onTweak: (messageId: string, scheme: ReorganizationScheme) => void;
  onChangeScheme: (message: AIChatMessage, updated: ReorganizationScheme) => void;
  onOpenBlueprint: (message: AIChatMessage, scheme: ReorganizationScheme) => void;
  onQuickRefine?: (message: AIChatMessage, scheme: ReorganizationScheme, prompt: string, fillOnly?: boolean) => void;
  onSplitCluster?: (
    messageId: string,
    scheme: ReorganizationScheme,
    cluster: TabMicroCluster,
    report?: ClusterCompressionReport
  ) => Promise<void>;
  splittingClusterId?: string | null;
  onBatchSplitLargeClusters?: (
    messageId: string,
    scheme: ReorganizationScheme,
    report?: ClusterCompressionReport
  ) => Promise<void>;
  batchSplittingSchemeId?: string | null;
  topicTagsByTab?: Record<string, string[]>;
}

const SchemeTabsGroup = React.memo(function SchemeTabsGroup({
  message,
  fallbackReport,
  selectedSchemeId,
  applyingSchemeId,
  onSelectScheme,
  onApply,
  onTweak,
  onChangeScheme,
  onOpenBlueprint,
  onQuickRefine,
  onSplitCluster,
  splittingClusterId,
  onBatchSplitLargeClusters,
  batchSplittingSchemeId,
  topicTagsByTab,
}: SchemeTabsGroupProps) {
  const schemes = message.schemes || EMPTY_SCHEMES;
  const recommendedId = useMemo(
    () => resolveRecommendedSchemeId(message, fallbackReport),
    [message, fallbackReport]
  );
  const recommendedIdx = useMemo(
    () => schemes.findIndex((s) => s.id === recommendedId),
    [schemes, recommendedId]
  );
  // Score each scheme once per schemes/report/topic-tag change instead of on every page render.
  const entries = useMemo(
    () =>
      schemes.map((scheme) => {
        const clusterReport = reportForScheme(message, scheme.id, fallbackReport);
        return {
          scheme,
          clusterReport,
          quality: clusterReport ? scoreScheme(scheme, clusterReport, { topicTagsByTab }) : null,
        };
      }),
    [message, schemes, fallbackReport, topicTagsByTab]
  );
  const activeIdx = useMemo(() => {
    if (selectedSchemeId) {
      const idx = schemes.findIndex((s) => s.id === selectedSchemeId);
      if (idx >= 0) return idx;
    }
    return recommendedIdx >= 0 ? recommendedIdx : 0;
  }, [schemes, selectedSchemeId, recommendedIdx]);

  const handleApply = useCallback(
    (scheme: ReorganizationScheme) => {
      onApply(message, scheme, reportForScheme(message, scheme.id, fallbackReport));
    },
    [message, fallbackReport, onApply]
  );
  const handleTweak = useCallback(
    (scheme: ReorganizationScheme) => onTweak(message.id, scheme),
    [message.id, onTweak]
  );
  const handleChangeScheme = useCallback(
    (updated: ReorganizationScheme) => onChangeScheme(message, updated),
    [message, onChangeScheme]
  );
  const handleOpenBlueprint = useCallback(
    (scheme: ReorganizationScheme) => onOpenBlueprint(message, scheme),
    [message, onOpenBlueprint]
  );
  const handleQuickRefine = useCallback(
    (scheme: ReorganizationScheme, prompt: string, fillOnly?: boolean) =>
      onQuickRefine?.(message, scheme, prompt, fillOnly),
    [message, onQuickRefine]
  );
  const handleSplitCluster = useCallback(
    (scheme: ReorganizationScheme, cluster: TabMicroCluster) =>
      onSplitCluster
        ? onSplitCluster(message.id, scheme, cluster, reportForScheme(message, scheme.id, fallbackReport))
        : Promise.resolve(),
    [message, fallbackReport, onSplitCluster]
  );
  const handleBatchSplit = useCallback(
    (scheme: ReorganizationScheme) =>
      onBatchSplitLargeClusters
        ? onBatchSplitLargeClusters(message.id, scheme, reportForScheme(message, scheme.id, fallbackReport))
        : Promise.resolve(),
    [message, fallbackReport, onBatchSplitLargeClusters]
  );

  const activeEntry = entries[activeIdx];
  const activeScheme = activeEntry?.scheme;
  if (!activeScheme) return null;

  return (
    <div style={{ marginTop: "0.75rem" }}>
      {schemes.length > 1 && (
        <div
          style={{
            marginBottom: "0.65rem",
            borderRadius: "var(--radius-card, 8px) var(--radius-card, 8px) 0 0",
            overflow: "hidden",
          }}
        >
          <UnifiedTabs
            size="sm"
            value={String(activeIdx)}
            onChange={(val) => {
              const idx = Number(val);
              const picked = schemes[idx];
              if (picked) onSelectScheme(message.id, picked.id);
            }}
            listStyle={{ backgroundColor: "transparent", paddingInline: "0.2rem" }}
            items={entries.map((entry, idx) => {
              const s = entry.scheme;
              const quality = entry.quality;
              const tabErrorCount =
                quality?.issues.filter((issue) => issue.severity === "error").length ?? 0;
              return {
                value: String(idx),
                label: s.name,
                badge: (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                    {quality && (
                      <Badge
                        variant="subtle"
                        size="sm"
                        style={{
                          fontSize: "0.66rem",
                          color: quality.localEvaluable
                            ? schemeGradeColor(quality.grade)
                            : "var(--text-muted)",
                        }}
                      >
                        {quality.localEvaluable ? `${quality.healthScore}` : "规则"}
                      </Badge>
                    )}
                    {idx === recommendedIdx && schemes.length > 1 && (
                      <span
                        style={{
                          fontSize: "0.62rem",
                          fontWeight: 600,
                          color: "var(--accent-text)",
                        }}
                      >
                        推荐
                      </span>
                    )}
                    {tabErrorCount > 0 && (
                      <span
                        title={`${tabErrorCount} 项结构错误，需修正后才能预览`}
                        style={{
                          fontSize: "0.66rem",
                          fontWeight: 700,
                          color: "var(--danger)",
                        }}
                      >
                        ⚠{tabErrorCount}
                      </span>
                    )}
                  </span>
                ),
              };
            })}
          />
        </div>
      )}

      <div key={activeScheme.id} className="sr-tab-panel-in">
        <SchemeCard
          scheme={activeScheme}
          clusterReport={activeEntry.clusterReport}
          topicTagsByTab={topicTagsByTab}
          isApplying={applyingSchemeId === activeScheme.id}
          onApply={handleApply}
          onTweak={handleTweak}
          onChangeScheme={handleChangeScheme}
          onOpenBlueprint={handleOpenBlueprint}
          onQuickRefine={onQuickRefine ? handleQuickRefine : undefined}
          onSplitCluster={onSplitCluster ? handleSplitCluster : undefined}
          splittingClusterId={splittingClusterId}
          onBatchSplitLargeClusters={onBatchSplitLargeClusters ? handleBatchSplit : undefined}
          isBatchSplitting={batchSplittingSchemeId === activeScheme.id}
        />
      </div>
    </div>
  );
});

export function AIPage() {
  const {
    aiConfig,
    setAIConfig,
    aiPrompts,
    aiCallSettings,
    setAICallSettings,
    aiUsageStats,
    recordAIUsage,
    aiTaggingConfig,
    setAITaggingConfig,
    rulesSettings,
    uiSettings,
    setUISettings,
    setActivePage,
    sidebarCollapsed,
    exemptPinned,
    exemptInternalPages,
  } = useConfigStore(
    useShallow((s) => ({
      aiConfig: s.aiConfig,
      setAIConfig: s.setAIConfig,
      aiPrompts: s.aiPrompts,
      aiCallSettings: s.aiCallSettings,
      setAICallSettings: s.setAICallSettings,
      aiUsageStats: s.aiUsageStats,
      recordAIUsage: s.recordAIUsage,
      aiTaggingConfig: s.aiTaggingConfig,
      setAITaggingConfig: s.setAITaggingConfig,
      rulesSettings: s.rulesSettings,
      uiSettings: s.uiSettings,
      setUISettings: s.setUISettings,
      setActivePage: s.setActivePage,
      sidebarCollapsed: s.sidebarCollapsed,
      exemptPinned: s.exemptPinned,
      exemptInternalPages: s.exemptInternalPages,
    }))
  );
  const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;
  const createGroupTabs = rulesSettings.createGroupTabs ?? true;

  const {
    rawSnapshot,
    rootNodes,
    undoStack,
    undo,
    aiChatMessages,
    aiChatSessions,
    activeChatSessionId,
    fileName,
    initialLoadedAt,
    addAiChatMessage,
    updateSchemeInChat,
    updateOutlineInChat,
    startNewAiChat,
    selectAiChatSession,
    renameAiChatSession,
    beginAiGeneration,
    updateAiGeneration,
    endAiGeneration,
    abortAiGeneration,
    setAiProcessedCache,
    setIsAIDiffModalOpen,
    setActiveMergeReport,
    aiTabTags,
  } = useSnapshotStore(
    useShallow((s) => ({
      rawSnapshot: s.rawSnapshot,
      rootNodes: s.rootNodes,
      undoStack: s.undoStack,
      undo: s.undo,
      aiChatMessages: s.aiChatMessages,
      aiChatSessions: s.aiChatSessions,
      activeChatSessionId: s.activeChatSessionId,
      fileName: s.fileName,
      initialLoadedAt: s.initialLoadedAt,
      addAiChatMessage: s.addAiChatMessage,
      updateSchemeInChat: s.updateSchemeInChat,
      updateOutlineInChat: s.updateOutlineInChat,
      startNewAiChat: s.startNewAiChat,
      selectAiChatSession: s.selectAiChatSession,
      renameAiChatSession: s.renameAiChatSession,
      beginAiGeneration: s.beginAiGeneration,
      updateAiGeneration: s.updateAiGeneration,
      endAiGeneration: s.endAiGeneration,
      abortAiGeneration: s.abortAiGeneration,
      setAiProcessedCache: s.setAiProcessedCache,
      setIsAIDiffModalOpen: s.setIsAIDiffModalOpen,
      setActiveMergeReport: s.setActiveMergeReport,
      aiTabTags: s.aiTabTags,
    }))
  );

  // Only session ids are subscribed here; live trace ticks stay inside LiveTracePanel.
  const generatingSessionIds = useSnapshotStore(
    useShallow((s) => selectGeneratingSessionIds(s))
  );
  const aiTaggingRunning = useSnapshotStore((s) => s.aiTaggingTask.isRunning);
  const taggingPhase = useSnapshotStore((s) =>
    s.aiTaggingTask.isRunning ? s.aiTaggingTask.phase : null
  );

  // Defer re-clustering until background tagging finishes a run (or stops)
  const [settledAiTabTags, setSettledAiTabTags] = useState<Record<string, string[]>>(() => aiTabTags);
  useEffect(() => {
    if (!aiTaggingRunning) {
      setSettledAiTabTags(aiTabTags);
    }
  }, [aiTabTags, aiTaggingRunning]);

  const [inputPrompt, setInputPrompt] = useState("");
  const isGenerating = Boolean(activeChatSessionId && generatingSessionIds.includes(activeChatSessionId));
  const [applyingSchemeId, setApplyingSchemeId] = useState<string | null>(null);
  const clusterPolicy = useMemo(
    () => normalizeClusterPolicy(uiSettings.clusterPolicy),
    [uiSettings.clusterPolicy]
  );
  const matchedClusterPreset = matchClusterPolicyPreset(clusterPolicy);
  const granularity: ClusterGranularity =
    matchedClusterPreset === "custom" ? "balanced" : matchedClusterPreset;
  const isCustomClusterPolicy = matchedClusterPreset === "custom";
  const setGranularity = (g: ClusterGranularity) => {
    setUISettings({ clusterPolicy: applyGranularityPreset(clusterPolicy, g) });
  };
  const setClusterPolicy = (next: ClusterPolicy) => {
    setUISettings({ clusterPolicy: normalizeClusterPolicy(next) });
  };
  const [clusterInspectorOpen, setClusterInspectorOpen] = useState(false);
  const [clusterSettingsModalOpen, setClusterSettingsModalOpen] = useState(false);
  const [addProviderModalOpen, setAddProviderModalOpen] = useState(false);
  const [isRefiningArchitectClusters, setIsRefiningArchitectClusters] = useState(false);
  const [architectRefineNames, setArchitectRefineNames] = useState<Map<string, string>>(() => new Map());
  const [architectManualNames, setArchitectManualNames] = useState<Map<string, string>>(() => new Map());
  const [architectExcludedClusterIds, setArchitectExcludedClusterIds] = useState<string[]>([]);
  const [tailSelection, setTailSelection] = useState<{ parent: ClusterCompressionReport; id: string } | null>(null);
  const [modelSettingsHopupOpen, setModelSettingsHopupOpen] = useState(false);
  const [settingsHopupTab, setSettingsHopupTab] = useState<AIModelSettingsTab>("dropdown");
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState("");
  const [excludedPanelIds, setExcludedPanelIds] = useState<string[]>([]);
  const [selectedDirectionId, setSelectedDirectionId] = useState<string | null>(null);
  // A direction belongs to one chat: starting a new chat or switching sessions clears it.
  useEffect(() => {
    setSelectedDirectionId(null);
  }, [activeChatSessionId]);
  const handleStartNewChat = () => {
    setSelectedDirectionId(null);
    startNewAiChat();
  };
  const [composerControlsOpen, setComposerControlsOpen] = useState(false);
  const [selectedGrillOptions, setSelectedGrillOptions] = useState<Record<string, string>>({});
  const [editingOutlineMsgId, setEditingOutlineMsgId] = useState<string | null>(null);
  const [editingOutlineDraft, setEditingOutlineDraft] = useState<SchemeOutline | null>(null);
  const [dismissedGrillMsgId, setDismissedGrillMsgId] = useState<string | null>(null);
  const [blueprintTarget, setBlueprintTarget] = useState<{
    messageId: string;
    scheme: ReorganizationScheme;
    report?: ClusterCompressionReport;
    snapshotFingerprint?: string;
    sessionId?: string;
  } | null>(null);

  const tweakTarget = useRef<{ messageId: string; schemeId: string } | null>(null);
  const [selectedTweakTarget, setSelectedTweakTarget] = useState<{ messageId: string; schemeId: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const currentSnapshotFingerprint = useMemo(
    () => buildSnapshotFingerprint(fileName, initialLoadedAt, rawSnapshot),
    [fileName, initialLoadedAt, rawSnapshot]
  );

  // A new scheme message resets the selected scheme to its own recommended scheme.
  const latestSchemeMessageId = useMemo(() => {
    for (let i = aiChatMessages.length - 1; i >= 0; i--) {
      if (aiChatMessages[i].schemes?.length) return aiChatMessages[i].id;
    }
    return null;
  }, [aiChatMessages]);
  useEffect(() => {
    tweakTarget.current = null;
    setSelectedTweakTarget(null);
  }, [latestSchemeMessageId]);

  // Leaving or closing the AI page cancels any in-flight architect requests.
  useEffect(() => {
    return () => {
      const state = useSnapshotStore.getState();
      for (const sessionId of Object.keys(state.generatingAiSessions || {})) {
        state.abortAiGeneration(sessionId);
      }
    };
  }, []);

  const currentProviderDef = getProviderMeta(aiConfig, aiConfig.provider);

  const chatScrollTrigger = getChatScrollTrigger(aiChatMessages, isGenerating);
  const lastChatScrollTriggerRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastChatScrollTriggerRef.current === chatScrollTrigger) return;
    lastChatScrollTriggerRef.current = chatScrollTrigger;
    if (aiChatMessages.length === 0 && !isGenerating) {
      streamRef.current?.scrollTo({ top: 0 });
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatScrollTrigger, aiChatMessages.length, isGenerating]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
    }
  }, [inputPrompt]);

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );
  const tabById = useMemo(
    () => new Map(allTabs.map((t) => [String(t.id), t])),
    [allTabs]
  );

  const architectUseAiTags = uiSettings?.aiArchitectUseAiTags ?? true;
  const architectUseRulePriors = uiSettings?.aiArchitectUseRulePriors ?? false;
  const architectFlowMode = resolveArchitectFlowMode(uiSettings);
  const setArchitectFlowMode = (mode: ArchitectFlowMode) => {
    setUISettings(architectFlowModePatch(mode));
  };
  const correctionExamples = uiSettings?.aiArchitectCorrections || [];
  const architectCategoryBudget = uiSettings?.aiArchitectCategoryBudget || "auto";

  const activeSkeletonPreset = useMemo(
    () =>
      (uiSettings?.aiArchitectSkeletonPresets || []).find(
        (p) => p.id === (uiSettings?.aiArchitectActiveSkeletonId || "")
      ) || null,
    [uiSettings?.aiArchitectSkeletonPresets, uiSettings?.aiArchitectActiveSkeletonId]
  );
  // Draft text is persisted in uiSettings; an unset draft falls back to the active preset.
  const skeletonDraftText = resolveSkeletonDraftText(
    uiSettings?.aiArchitectSkeletonDraft,
    activeSkeletonPreset
  );
  const activeSkeletonCategories = useMemo<CategorySkeletonItem[]>(
    () => parseSkeletonDraftText(skeletonDraftText),
    [skeletonDraftText]
  );

  const {
    taggedCount: quickTaggedCount,
    untaggedCount: quickUntaggedCount,
    isTagging: quickIsTagging,
    progressText: quickTagProgressText,
    runBatchTagging: handleQuickStartTagging,
  } = useGlobalAiTaggingRunner("ai", aiChatMessages.length === 0 && !isGenerating && Boolean(rawSnapshot));

  const architectTagSignals = useMemo(
    () =>
      buildArchitectTagSignals(allTabs, settledAiTabTags, aiTaggingConfig, {
        enabled: architectUseAiTags,
      }),
    [allTabs, settledAiTabTags, aiTaggingConfig, architectUseAiTags]
  );

  const clusterReport = useMemo<ClusterCompressionReport | undefined>(() => {
    if (!rawSnapshot || allTabs.length === 0) return undefined;
    return clusterSnapshotTabs(
      allTabs,
      rawSnapshot.panels,
      granularity,
      architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined,
      clusterPolicy,
      { exemptPinned, exemptInternalPages }
    );
  }, [rawSnapshot, allTabs, granularity, architectTagSignals, clusterPolicy, exemptPinned, exemptInternalPages]);

  // Preserve session-only rename/exclude overrides for clusters whose tab set
  // survives tag batches, coupling or granularity changes; reset on snapshot change.
  const architectOverrideContextRef = useRef<{
    snapshot: SideberySnapshot | null;
    report: ClusterCompressionReport | null;
  } | null>(null);
  useEffect(() => {
    const previous = architectOverrideContextRef.current;
    const next = { snapshot: rawSnapshot, report: clusterReport ?? null };
    if (!previous) {
      architectOverrideContextRef.current = next;
      return;
    }
    const reconciled = reconcileClusterOverrides({
      previous: { ...previous, scopeKey: "all" },
      next: { ...next, scopeKey: "all" },
      overrides: {
        refineNames: architectRefineNames,
        manualNames: architectManualNames,
        excludedClusterIds: architectExcludedClusterIds,
      },
    });
    setArchitectRefineNames(reconciled.refineNames);
    setArchitectManualNames(reconciled.manualNames);
    setArchitectExcludedClusterIds(reconciled.excludedClusterIds);
    if (previous.report !== next.report) setTailSelection(null);
    architectOverrideContextRef.current = next;
    // Reconcile only when the derived report/base changes, not on override edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterReport, rawSnapshot]);

  const effectiveClusterReport = useMemo<ClusterCompressionReport | undefined>(() => {
    return (
      applyClusterOverrides(clusterReport ?? null, {
        refineNames: architectRefineNames,
        manualNames: architectManualNames,
        excludedClusterIds: architectExcludedClusterIds,
      }) ?? undefined
    );
  }, [clusterReport, architectRefineNames, architectManualNames, architectExcludedClusterIds]);

  const handleRunArchitectClusterRefine = async (targetReport?: ClusterCompressionReport | null) => {
    const report = targetReport ?? effectiveClusterReport ?? clusterReport;
    const includeTail = Boolean(uiSettings.refineIncludeTailClusters);
    if (!report || isRefiningArchitectClusters || !refineCandidates(report, { includeTailClusters: includeTail }).length) {
      return;
    }
    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "已触发 AI 调用限制");
      return;
    }
    setIsRefiningArchitectClusters(true);
    try {
      let usageRecorded = false;
      const plan = await refineMicroClustersWithAI(
        { ...aiConfig, callSettings: aiCallSettings },
        report,
        uiSettings,
        {
          topicTagsByTab: architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined,
          includeTailClusters: includeTail,
          onUsage: (u) => {
            usageRecorded = true;
            recordAIUsage(u);
          },
        }
      );
      if (!usageRecorded) {
        recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }
      if (plan.names.size > 0) {
        setArchitectRefineNames((prev) => {
          const next = new Map(prev);
          for (const [id, name] of plan.names) {
            next.set(id, name);
          }
          return next;
        });
        toast.success(`已完成 ${plan.names.size} 个微簇 AI 语义命名，生成方案时将自动采用`);
      } else {
        toast.info("AI 未返回可采纳的新命名建议");
      }
    } catch (err: any) {
      toast.error(`AI 微簇精炼失败: ${err?.message || "请求异常"}`);
    } finally {
      setIsRefiningArchitectClusters(false);
    }
  };

  const inspectorTailReport = useMemo(
    () =>
      resolveTailInspectionReport({
        report: clusterReport,
        tailSelection,
        overrides: {
          refineNames: architectRefineNames,
          manualNames: architectManualNames,
          excludedClusterIds: architectExcludedClusterIds,
        },
        allTabs,
        panels: rawSnapshot?.panels,
        topicTagsByTab: architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined,
      }),
    [
      clusterReport,
      tailSelection,
      architectRefineNames,
      architectManualNames,
      architectExcludedClusterIds,
      allTabs,
      rawSnapshot?.panels,
      architectTagSignals,
    ]
  );

  const scopedClusterReport = useMemo(() => {
    const base = effectiveClusterReport || clusterReport;
    return base ? scopeClusterReport(base, excludedPanelIds, tabById) : undefined;
  }, [effectiveClusterReport, clusterReport, excludedPanelIds, tabById]);

  const architectRuleSignals = useMemo(
    () =>
      buildArchitectRuleSignals(
        allTabs,
        rulesSettings?.rules,
        scopedClusterReport?.clusters || [],
        { enabled: architectUseRulePriors }
      ),
    [allTabs, rulesSettings?.rules, scopedClusterReport, architectUseRulePriors]
  );

  const selectedDirection = useMemo(
    () => DEFAULT_ARCHITECT_DIRECTION_CHIPS.find((c) => c.id === selectedDirectionId),
    [selectedDirectionId]
  );

  // Launchpad facts: scoped to the panels the user has not locked out in the composer.
  const launchpadScope = useMemo(() => {
    const baseReport = effectiveClusterReport || clusterReport;
    const report = baseReport ? scopeClusterReport(baseReport, excludedPanelIds, tabById) : undefined;
    const excludedSet = new Set(excludedPanelIds);
    // Only pages the report still covers count: locked panels and inspector-excluded clusters are both out.
    const coveredIds = new Set<string>();
    for (const cluster of report?.clusters || []) {
      for (const id of cluster.tabIds) coveredIds.add(String(id));
    }
    const scopedTabs = allTabs.filter(
      (t) => !t.isGroup && !excludedSet.has(t.panelId || "main") && coveredIds.has(String(t.id))
    );
    const composition = computeSnapshotComposition(scopedTabs, getDuplicateUrlSet(scopedTabs));
    const scopedIds = new Set(scopedTabs.map((t) => String(t.id)));
    const pageCount = report?.nonExemptCount ?? 0;
    return {
      pageCount,
      rawTaggedCount: Object.entries(settledAiTabTags || {}).filter(
        ([id, tags]) => scopedIds.has(id) && Array.isArray(tags) && tags.length > 0
      ).length,
      taggedCount: Object.keys(architectTagSignals.topicTagsByTab).filter((id) => scopedIds.has(id)).length,
      facts: [
        { label: "微簇", value: report?.clusters.length ?? 0 },
        { label: "有效页", value: pageCount },
        { label: "散页", value: composition.looseCount },
        { label: "重复页", value: composition.duplicateTabCount },
      ],
    };
  }, [effectiveClusterReport, clusterReport, allTabs, excludedPanelIds, tabById, settledAiTabTags, architectTagSignals.topicTagsByTab]);

  const hasNoProvider = (aiConfig.customProviders || []).length === 0;

  const launchLabel = useMemo(() => {
    if (architectFlowMode === "grill") {
      return selectedDirection ? `按「${selectedDirection.label}」反问` : "开始反问";
    }
    const action = architectFlowMode === "outline" ? "生成大纲" : "直出方案";
    return selectedDirection ? `按「${selectedDirection.label}」${action}` : action;
  }, [architectFlowMode, selectedDirection]);

  const toggleExcludedPanel = (panelId: string) => {
    setExcludedPanelIds((prev) =>
      prev.includes(panelId) ? prev.filter((id) => id !== panelId) : [...prev, panelId]
    );
  };

  const buildScopedReport = (report: ClusterCompressionReport) => scopeClusterReport(report, excludedPanelIds, tabById);

  const activeGrillMsg = useMemo(() => {
    for (let i = aiChatMessages.length - 1; i >= 0; i--) {
      const m = aiChatMessages[i];
      if (m.schemes?.length || m.outline) return null;
      if (m.sender === "assistant" && m.grillRound) {
        return m.id === dismissedGrillMsgId ? null : m;
      }
    }
    return null;
  }, [aiChatMessages, dismissedGrillMsgId]);

  const activeOutlineMsg = useMemo(() => {
    for (let i = aiChatMessages.length - 1; i >= 0; i--) {
      const m = aiChatMessages[i];
      if (m.schemes?.length) return null;
      if (m.sender === "assistant" && m.outline && m.outline.categories.length > 0) {
        return m;
      }
    }
    return null;
  }, [aiChatMessages]);

  const activeRefineScheme = useMemo(() => {
    if (activeGrillMsg?.grillRound && !activeGrillMsg.grillRound.done) return null;
    if (activeOutlineMsg?.outline) return null;
    const target = resolveActiveSchemeTarget(
      aiChatMessages,
      selectedTweakTarget,
      effectiveClusterReport || clusterReport
    );
    if (!target) return null;
    return { messageId: target.messageId, scheme: target.scheme };
  }, [aiChatMessages, selectedTweakTarget, activeGrillMsg, activeOutlineMsg, effectiveClusterReport, clusterReport]);

  const composerPlaceholder = activeGrillMsg?.grillRound && !activeGrillMsg.grillRound.done
    ? "回复反问或补充边界要求…"
    : activeOutlineMsg?.outline
      ? "输入要求修订当前分类大纲（例如：合并 A 与 B）…"
      : activeRefineScheme
        ? `正在微调「${activeRefineScheme.scheme.name}」，输入调整要求（如：精简大类 / 合并 c1 与 c3）…`
        : "输入你的整理目标或调整要求…";

  useEffect(() => {
    setSelectedGrillOptions({});
    if (activeGrillMsg?.id) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [activeGrillMsg?.id]);

  const appendAnswerToInput = (answerText: string) => {
    setInputPrompt((prev) => {
      const trimmed = prev.trim();
      return trimmed ? `${trimmed}\n${answerText}` : answerText;
    });
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 0);
  };

  const handleRunDiagnosis = async (answerOverride?: string, ignoreRoundCap = false) => {
    if (isGenerating) return;
    if (!rawSnapshot || allTabs.length === 0 || !clusterReport) {
      toast.warning("请先在工作台导入或加载 Sidebery 快照");
      return;
    }

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      addAiChatMessage({
        id: `ai_limit_${Date.now()}`,
        sender: "assistant",
        timestamp: Date.now(),
        text: `⏳ **已触发调用限制**：${limitCheck.reason}`,
      });
      return;
    }

    const scopedReport = buildScopedReport(effectiveClusterReport || clusterReport);
    const prevRound = activeGrillMsg?.grillRound?.round || 0;
    const nextRound = answerOverride ? prevRound + 1 : 1;
    const userText =
      answerOverride ||
      (selectedDirection
        ? `围绕「${selectedDirection.label}」开始多轮诊断与反问`
        : "开始多轮诊断与反问，对齐我的分类预期");

    const historyTurns = [
      ...aiChatMessages
        .filter((m) => m.sender === "user" || m.sender === "assistant")
        .map((m) => ({
          role: m.sender as "user" | "assistant",
          content: m.sender === "assistant" ? formatGrillHistoryContent(m.text, m.grillRound) : m.text,
        })),
      { role: "user" as const, content: userText },
    ];

    setDismissedGrillMsgId(null);
    addAiChatMessage({
      id: `user_diag_${Date.now()}`,
      sender: "user",
      timestamp: Date.now(),
      text: userText,
    });

    const originSessionId = useSnapshotStore.getState().activeChatSessionId;
    const diagController = new AbortController();
    if (originSessionId) {
      beginAiGeneration(
        originSessionId,
        diagController,
        `正在由 ${aiConfig.model || currentProviderDef.model} 进行第 ${nextRound} 轮诊断与反问...`
      );
    }

    let usageRecorded = false;
    try {
      const { text, chips, grillRound } = await sendArchitectDiagnosisRequest(
        { ...aiConfig, callSettings: aiCallSettings },
        scopedReport,
        {
          customSystemPrompt: aiPrompts?.architectDiagnosisPrompt,
          preferredDirection: selectedDirection,
          ruleSignals: architectRuleSignals,
          categorySkeleton: activeSkeletonCategories,
          history: answerOverride ? historyTurns : undefined,
          round: nextRound,
          signal: diagController.signal,
          onUsage: (u) => {
            usageRecorded = true;
            recordAIUsage(u);
          },
        }
      );
      if (diagController.signal.aborted) return;
      if (!usageRecorded) {
        recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }

      const effectiveGrillRound =
        !ignoreRoundCap && nextRound >= MAX_ARCHITECT_GRILL_ROUNDS && !grillRound.done
          ? {
              ...grillRound,
              round: nextRound,
              done: true,
              questions: [],
              summary:
                grillRound.summary ||
                `已完成 ${nextRound} 轮对齐，信息已足够生成方案。你可以先生成大纲继续微调，或直出完整方案（若还想继续细问，可点「再追问一轮」）。`,
            }
          : grillRound;

      addAiChatMessage(
        {
          id: `ai_diag_${Date.now()}`,
          sender: "assistant",
          timestamp: Date.now(),
          text,
          directionChips: chips,
          grillRound: effectiveGrillRound,
          clusterReport: scopedReport,
        },
        originSessionId || undefined
      );
    } catch (err: any) {
      if (diagController.signal.aborted) return;
      addAiChatMessage(
        {
          id: `ai_diag_err_${Date.now()}`,
          sender: "assistant",
          timestamp: Date.now(),
          text: `⚠️ **诊断请求失败** (${err.message || "连接异常"})\n\n你仍可直接选择下方预设整理方向或使用离线方案：`,
          directionChips: DEFAULT_ARCHITECT_DIRECTION_CHIPS,
          clusterReport: scopedReport,
        },
        originSessionId || undefined
      );
    } finally {
      if (originSessionId) {
        endAiGeneration(originSessionId, diagController);
      }
    }
  };

  const handleInstantLocalSchemes = () => {
    if (!rawSnapshot || allTabs.length === 0 || !clusterReport) {
      toast.warning("请先在工作台导入或加载 Sidebery 快照");
      return;
    }
    const localReport = localClusterReport(buildScopedReport(effectiveClusterReport || clusterReport));
    const localSchemes = getFallbackSchemes(allTabs, localReport, granularity, { exemptPinned, exemptInternalPages });
    addAiChatMessage({
      id: `ai_local_${Date.now()}`,
      sender: "assistant",
      timestamp: Date.now(),
      text: `已完成本地预聚类（**${localReport.nonExemptCount}** 标签 → **${localReport.clusters.length}** 微簇，压缩 **${localReport.compressionRatio}%**）。点击下方选项卡切换方案，或点选微簇芯片即时调整：`,
      schemes: localSchemes,
      clusterReport: localReport,
      snapshotFingerprint: currentSnapshotFingerprint,
    });
  };

  const handleSendMessage = async (
    rawPromptOverride?: string,
    displayLabel?: string,
    overrideScheme?: ReorganizationScheme,
    confirmedOutline?: SchemeOutline,
    forceOutlineOverride?: boolean
  ) => {
    const promptForAI = (rawPromptOverride || inputPrompt).trim();
    if (!promptForAI && !rawPromptOverride) return;
    if (isGenerating) return;

    if (!rawSnapshot || allTabs.length === 0 || !clusterReport) {
      toast.warning("请先在工作台导入或加载 Sidebery 快照");
      return;
    }

    if (!rawPromptOverride && activeGrillMsg?.grillRound && !activeGrillMsg.grillRound.done) {
      setInputPrompt("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
      await handleRunDiagnosis(promptForAI);
      return;
    }

    if (!rawPromptOverride && aiChatMessages.length === 0 && architectFlowMode === "grill") {
      setInputPrompt("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
      await handleRunDiagnosis(promptForAI);
      return;
    }

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      addAiChatMessage({
        id: `ai_limit_${Date.now()}`,
        sender: "assistant",
        timestamp: Date.now(),
        text: `⏳ **已触发调用限制**：${limitCheck.reason}`,
      });
      return;
    }

    const userMsg: AIChatMessage = {
      id: `user_${Date.now()}`,
      sender: "user",
      timestamp: Date.now(),
      text: displayLabel || promptForAI,
    };

    addAiChatMessage(userMsg);
    const originSessionId = useSnapshotStore.getState().activeChatSessionId || undefined;
    setInputPrompt("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }

    const latestSchemesMsg = [...aiChatMessages].reverse().find(m => m.schemes?.length);
    const isFreshGeneration =
        !latestSchemesMsg ||
        rawPromptOverride === INITIAL_ARCHITECT_ANALYSIS_PROMPT ||
        Boolean(displayLabel?.startsWith("按「")) ||
        /重(新)?生成|全部方案|3\s*套|三套/.test(promptForAI);

    const target = tweakTarget.current;
    tweakTarget.current = null;
    setSelectedTweakTarget(null);
    const source = (!isFreshGeneration && target && aiChatMessages.find(m => m.id === target.messageId)) || latestSchemesMsg;
    const selected =
      overrideScheme || resolveSchemeForMessage(source, target, effectiveClusterReport || clusterReport);
    const sourceReport = !isFreshGeneration && source && selected
      ? reportForScheme(source, selected.id, effectiveClusterReport || clusterReport)
      : (effectiveClusterReport || clusterReport);
    const scopedReport = buildScopedReport(sourceReport);
    const lockedNames = (scopedReport.activePanels || [])
      .filter((p) => excludedPanelIds.includes(p.id))
      .map((p) => p.name);
    const lockNote =
      lockedNames.length > 0 ? `\n\n（注意：用户已锁定排除以下面板，请勿包含它们：${lockedNames.join("、")}）` : "";

    let usageRecorded = false;
    const controller = new AbortController();
    const sessionKey = originSessionId || `chat_${Date.now()}`;
    beginAiGeneration(
      sessionKey,
      controller,
      `已压缩 ${scopedReport.clusters.length} 微簇 · 请求 ${aiConfig.model || currentProviderDef.model}...`
    );
    const turnStartedAt = Date.now();
    const modelCallStartedAt = Date.now();
    let turnPromptTokens = 0;
    let turnCompletionTokens = 0;
    let streamReasoning = "";
    const activeModelName = aiConfig.model || currentProviderDef.model;
    const modeLabel = isFreshGeneration ? "架构生成" : "增量微调";
    const clusterStepSummary = `共 ${scopedReport.nonExemptCount} 个有效标签 → 压缩为 ${scopedReport.clusters.length} 个微簇（压缩率 ${scopedReport.compressionRatio}%）`;
    const policyLabel = isCustomClusterPolicy
      ? `自定义 · 最小 ${clusterPolicy.minClusterSize} 页 · 阈值 ${clusterPolicy.simThreshold.toFixed(2)}`
      : scopedReport.granularity === "coarse"
        ? "粗略"
        : scopedReport.granularity === "fine"
          ? "精细"
          : "均衡";
    const clusterStepDetail = [
      `策略：${policyLabel}`,
      architectRefineNames.size > 0 ? `AI 已精炼 ${architectRefineNames.size} 簇` : "",
      architectManualNames.size > 0 ? `手动重命名 ${architectManualNames.size} 簇` : "",
      architectExcludedClusterIds.length > 0 ? `已排除 ${architectExcludedClusterIds.length} 簇` : "",
      architectTagSignals.enabled && architectTagSignals.taggedTabCount > 0
        ? `已注入 ${architectTagSignals.taggedTabCount} 页主题标签${architectTagSignals.filteredStatusTagCount > 0 ? "（已过滤状态词）" : ""}`
        : !architectTagSignals.enabled && architectTagSignals.rawTaggedTabCount > 0
          ? "已关闭 AI 标签联动 · 纯本地特征"
          : "纯本地域名/结构特征",
      lockedNames.length > 0 ? `已排除面板：${lockedNames.join("、")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    updateAiGeneration(
      sessionKey,
      {
        liveTrace: {
          modelName: activeModelName,
          providerName: currentProviderDef.name,
          durationMs: 0,
          steps: [
            {
              stage: "cluster",
              title: "本地微簇预聚类",
              summary: clusterStepSummary,
              detail: clusterStepDetail,
              status: "done",
            },
            {
              stage: "model",
              title: `${currentProviderDef.name} (${activeModelName})`,
              summary: `模式：${modeLabel} · 正在连接并等待模型输出…`,
              status: "running",
            },
            {
              stage: "verify",
              title: "质量评估与结构校验",
              summary: "等待模型输出后进行本地校验与修复",
              status: "pending",
            },
          ],
        },
      },
      controller
    );

    let streamFlushTimer: number | null = null;
    let latestContentLen = 0;

    const flushStreamTrace = () => {
      streamFlushTimer = null;
      if (controller.signal.aborted) return;
      const reasoningSnapshot = streamReasoning;
      const contentLenSnapshot = latestContentLen;
      updateAiGeneration(
        sessionKey,
        {
          liveTrace: (prev) =>
            prev
              ? {
                  ...prev,
                  ...(reasoningSnapshot ? { reasoning: reasoningSnapshot } : {}),
                  steps: prev.steps.map((st) =>
                    st.stage === "model"
                      ? {
                          ...st,
                          summary: reasoningSnapshot
                            ? `模式：${modeLabel} · 实时推理中（已输出 ${reasoningSnapshot.length} 字）`
                            : `模式：${modeLabel} · 正在接收方案输出（${contentLenSnapshot} 字）`,
                        }
                      : st
                  ),
                }
              : prev,
        },
        controller
      );
    };

    const scheduleStreamFlush = () => {
      if (streamFlushTimer !== null) return;
      streamFlushTimer = window.setTimeout(flushStreamTrace, 160);
    };

    try {
      const isRevisingOutline =
        Boolean(activeOutlineMsg?.outline) &&
        !rawPromptOverride &&
        !confirmedOutline &&
        forceOutlineOverride === undefined;
      const shouldGenerateOutline =
        isRevisingOutline ||
        (forceOutlineOverride !== undefined
          ? forceOutlineOverride
          : architectFlowMode !== "direct");
      if ((isRevisingOutline || isFreshGeneration) && shouldGenerateOutline && !confirmedOutline) {
        const outlineHistory = [
          ...aiChatMessages
            .filter((m) => m.sender === "user" || m.sender === "assistant")
            .map((m) => ({
              role: m.sender as "user" | "assistant",
              content:
                m.sender === "assistant" && m.outline
                  ? `${m.text}\n[当前大纲] ${m.outline.categories.map((c) => c.name).join("、")}`
                  : m.text,
            })),
          { role: "user" as const, content: `${promptForAI}${lockNote}` },
        ];
        const { text: outlineText, outline } = await sendArchitectOutlineRequest(
          { ...aiConfig, callSettings: aiCallSettings },
          scopedReport,
          `${promptForAI}${lockNote}`,
          {
            categorySkeleton: activeSkeletonCategories,
            correctionExamples,
            ruleSignals: architectRuleSignals,
            categoryBudget: architectCategoryBudget,
            previousOutline: isRevisingOutline ? activeOutlineMsg?.outline : undefined,
            history: isRevisingOutline ? outlineHistory : undefined,
            signal: controller.signal,
            onUsage: (u) => {
              usageRecorded = true;
              recordAIUsage(u);
            },
          }
        );
        if (controller.signal.aborted) return;
        if (!usageRecorded) {
          recordAIUsage({ promptTokens: 0, completionTokens: 0 });
        }
        addAiChatMessage(
          {
            id: `ai_outline_${Date.now()}`,
            sender: "assistant",
            timestamp: Date.now(),
            text: outlineText,
            outline,
            clusterReport: scopedReport,
          },
          originSessionId
        );
        return;
      }

      const historyForAI = [
        ...aiChatMessages.map((m) => ({
          role: m.sender as "user" | "assistant" | "system",
          content: m.text,
        })),
        { role: "user" as const, content: `${promptForAI}${lockNote}` },
      ];

      const { text, schemes, reasoning } = await sendArchitectChatRequest(
        { ...aiConfig, callSettings: aiCallSettings },
        historyForAI,
        scopedReport,
        aiPrompts?.architectPrompt,
        {
          mode: isFreshGeneration ? "architect" : "refine",
          activeSchemes: selected ? [selected] : undefined,
          customRefinementPrompt: aiPrompts?.architectRefinementPrompt,
          categoryBudget: architectCategoryBudget,
          topicTagsByTab: architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined,
          ruleSignals: architectRuleSignals,
          categorySkeleton: activeSkeletonCategories,
          correctionExamples,
          confirmedOutline,
          stream: true,
          signal: controller.signal,
          onReasoningChunk: (_chunk, fullReasoning) => {
            streamReasoning = fullReasoning;
            scheduleStreamFlush();
          },
          onContentChunk: (_chunk, fullContent) => {
            if (!streamReasoning) {
              latestContentLen = fullContent.length;
              scheduleStreamFlush();
            }
          },
          onUsage: (u) => {
            usageRecorded = true;
            turnPromptTokens += u.promptTokens || 0;
            turnCompletionTokens += u.completionTokens || 0;
            recordAIUsage(u);
          },
        }
      );
      const modelDurationMs = Date.now() - modelCallStartedAt;
      const finalReasoning = reasoning || streamReasoning || undefined;
      if (!usageRecorded) {
        recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }

      updateAiGeneration(
        sessionKey,
        {
          liveTrace: (prev) =>
            prev
              ? {
                  ...prev,
                  durationMs: Date.now() - turnStartedAt,
                  promptTokens: turnPromptTokens,
                  completionTokens: turnCompletionTokens,
                  reasoning: finalReasoning,
                  steps: prev.steps.map((st) => {
                    if (st.stage === "model") {
                      return {
                        ...st,
                        status: "done",
                        durationMs: modelDurationMs,
                        summary: finalReasoning
                          ? `模式：${modeLabel} · 返回 ${finalReasoning.length} 字原生推理`
                          : `模式：${modeLabel} · 模型响应已完成`,
                      };
                    }
                    if (st.stage === "verify") {
                      return {
                        ...st,
                        status: "running",
                        summary: "正在校验方案结构与微簇引用…",
                      };
                    }
                    return st;
                  }),
                }
              : prev,
        },
        controller
      );

      const resultReport = schemes?.length ? scopedReport : localClusterReport(scopedReport);
      let resolvedSchemes =
        schemes && schemes.length > 0
          ? schemes.map((s) => ({ ...s, granularity: scopedReport.granularity }))
          : getFallbackSchemes(allTabs, resultReport, resultReport.granularity, { exemptPinned, exemptInternalPages });

      let repairNote = "";
      let verifySummary = schemes?.length
        ? `已生成 ${resolvedSchemes.length} 套结构化方案（跳过自动修复：已达调用上限）`
        : `未解析到有效 JSON，已降级为 ${resolvedSchemes.length} 套本地微簇兜底方案`;

      if (schemes && schemes.length > 0) {
        // 仅在存在结构性错误时追加一次最小化 AI 修复；受调用上限约束
        const limitAfterGeneration = checkAICallLimits(
          aiCallSettings,
          useConfigStore.getState().aiUsageStats
        );
        if (limitAfterGeneration.ok) {
          updateAiGeneration(sessionKey, { statusText: "正在校验方案结构…" }, controller);
          const repair = await repairSchemesIfNeeded(
            { ...aiConfig, callSettings: aiCallSettings },
            scopedReport,
            resolvedSchemes,
            {
              signal: controller.signal,
              onUsage: (usage) => {
                usageRecorded = true;
                turnPromptTokens += usage.promptTokens || 0;
                turnCompletionTokens += usage.completionTokens || 0;
                recordAIUsage(usage);
              },
            }
          );

          if (repair.repaired) {
            resolvedSchemes = repair.schemes.map((s) => ({ ...s, granularity: scopedReport.granularity }));
            repairNote = `\n\n> 🛠 已自动修复方案中的 ${
              repair.errorsBefore - repair.errorsAfter
            } 处结构引用问题，剩余 ${repair.errorsAfter} 处。`;
            verifySummary = `校验完成：自动修复 ${repair.errorsBefore - repair.errorsAfter} 处引用问题（剩余 ${repair.errorsAfter} 处）`;
          } else if (repair.errorsAfter > 0) {
            repairNote = `\n\n> ⚠️ 方案仍有 ${repair.errorsAfter} 处结构问题（如引用不存在的微簇），已在方案卡片中标出，修正后才能预览。`;
            verifySummary = `校验完成：发现 ${repair.errorsAfter} 处结构问题待微调`;
          } else {
            verifySummary = `校验通过：${resolvedSchemes.length} 套方案结构完整，无冲突或未知微簇`;
          }
        }
      }

      const activeTopicTags = architectTagSignals.enabled
        ? architectTagSignals.topicTagsByTab
        : undefined;
      const bestIdx = pickRecommendedSchemeIndex(resolvedSchemes, () => resultReport);
      const bestScheme = resolvedSchemes[bestIdx];
      const topScore = bestScheme
        ? scoreScheme(bestScheme, resultReport, { topicTagsByTab: activeTopicTags })
        : null;
      const thinkingTrace: ThinkingTrace = {
        modelName: activeModelName,
        providerName: currentProviderDef.name,
        durationMs: Date.now() - turnStartedAt,
        promptTokens: turnPromptTokens,
        completionTokens: turnCompletionTokens,
        reasoning,
        steps: [
          {
            stage: "cluster",
            title: "本地微簇预聚类",
            summary: clusterStepSummary,
            detail: clusterStepDetail,
          },
          {
            stage: "model",
            title: `${currentProviderDef.name} (${activeModelName})`,
            summary: reasoning
              ? `模式：${isFreshGeneration ? "架构生成" : "增量微调"} · 返回 ${reasoning.length} 字原生推理`
              : `模式：${isFreshGeneration ? "架构生成" : "增量微调"} · 模型未输出独立推理块`,
            durationMs: modelDurationMs,
          },
          {
            stage: "verify",
            title: "质量评估与结构校验",
            summary: verifySummary,
            detail: topScore
              ? `推荐「${bestScheme.name}」评分：${topScore.healthScore}/100（${SCHEME_GRADE_LABELS[topScore.grade]}）`
              : undefined,
          },
        ],
      };

      const aiMsg: AIChatMessage = {
        id: `ai_${Date.now()}`,
        sender: "assistant",
        timestamp: Date.now(),
        text: `${text}${repairNote}`,
        schemes: resolvedSchemes,
        clusterReport: resultReport,
        thinkingTrace,
        snapshotFingerprint: currentSnapshotFingerprint,
      };

      if (schemes?.some((s) => s.name.includes("高频微簇主题聚合架构"))) {
        toast.warning("AI 未输出有效 JSON 方案（可能因思考过程过长被截断），已自动切换为本地兜底方案");
      }

      if (controller.signal.aborted) return;
      addAiChatMessage(aiMsg, originSessionId);
    } catch (err: any) {
      if (controller.signal.aborted) {
        toast.info("已停止当前 AI 生成");
        return;
      }
      console.warn("AI generation failed, fallback to local cluster schemes:", err);
      const localReport = localClusterReport(scopedReport);
      const fallbackSchemes = getFallbackSchemes(allTabs, localReport, localReport.granularity, { exemptPinned, exemptInternalPages });
      const errorReply: AIChatMessage = {
        id: `ai_${Date.now()}`,
        sender: "assistant",
        timestamp: Date.now(),
        text: `⚠️ **AI 响应异常** (${err.message || "连接失败"})\n\n已通过本地微簇引擎生成 3 套离线方案，可直接微调并预览 DIFF：`,
        schemes: fallbackSchemes,
        clusterReport: localReport,
        snapshotFingerprint: currentSnapshotFingerprint,
        thinkingTrace: {
          modelName: activeModelName,
          providerName: currentProviderDef.name,
          durationMs: Date.now() - turnStartedAt,
          promptTokens: turnPromptTokens,
          completionTokens: turnCompletionTokens,
          reasoning: streamReasoning || undefined,
          steps: [
            {
              stage: "cluster",
              title: "本地微簇预聚类",
              summary: clusterStepSummary,
              detail: clusterStepDetail,
              status: "done",
            },
            {
              stage: "model",
              title: `${currentProviderDef.name} (${activeModelName})`,
              summary: `请求异常：${err.message || "连接失败"}`,
              status: "error",
            },
            {
              stage: "verify",
              title: "本地离线兜底",
              summary: `已由本地微簇引擎生成 ${fallbackSchemes.length} 套离线方案`,
              status: "done",
            },
          ],
        },
      };
      addAiChatMessage(errorReply, originSessionId);
    } finally {
      if (streamFlushTimer !== null) {
        window.clearTimeout(streamFlushTimer);
        streamFlushTimer = null;
      }
      endAiGeneration(sessionKey, controller);
    }
  };

  const [splittingClusterId, setSplittingClusterId] = useState<string | null>(null);
  const [batchSplittingSchemeId, setBatchSplittingSchemeId] = useState<string | null>(null);

  const handleSplitCluster = async (
    msgId: string,
    scheme: ReorganizationScheme,
    cluster: TabMicroCluster,
    msgReport?: ClusterCompressionReport
  ) => {
    const activeReport = msgReport || clusterReport;
    if (!rawSnapshot || !activeReport) return;
    // COR(46): remember the session that started this async operation.
    const originSessionId = useSnapshotStore.getState().activeChatSessionId ?? undefined;

    if (cluster.members?.length) {
      try {
        const expanded = expandLocalSummary(scheme, activeReport, cluster.id);
        updateSchemeInChat(msgId, expanded.scheme, expanded.report, originSessionId);
        toast.success('已在当前方案展开原始微簇，未调用 AI');
      } catch (error) { toast.error(String(error)); }
      return;
    }
    const tabIdSet = new Set(cluster.tabIds);
    const targetTabs = flattenTabTree(rootNodes).filter((t) => tabIdSet.has(String(t.id)));
    if (targetTabs.length < 2) {
      toast.info("该微簇标签页不足 2 个，无需拆分");
      return;
    }

    const limitCheck = checkAICallLimits(aiCallSettings, useConfigStore.getState().aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    setSplittingClusterId(cluster.id);
    try {
      const splitItems = await splitClusterWithAI(
        { ...aiConfig, callSettings: aiCallSettings },
        cluster,
        targetTabs.map((t) => ({
          id: String(t.id),
          title: t.title,
          url: t.url,
          panelId: t.panelId || "main",
          aiTags: getTopicTagsForTab(architectTagSignals, t.id),
        })),
        scheme.categories.map((c) => c.name),
        {
          targetCategoryNames: activeSkeletonCategories.map((c) => c.name),
          onUsage: (u) => recordAIUsage(u),
        }
      );

      if (splitItems.length === 0) {
        toast.warning("AI 未返回有效的子簇拆分结果");
        return;
      }

      const current = useSnapshotStore.getState();
      const currentMessages =
        originSessionId && originSessionId !== current.activeChatSessionId
          ? current.aiChatSessions.find((s) => s.id === originSessionId)?.messages || []
          : current.aiChatMessages;
      if (current.rawSnapshot !== rawSnapshot || currentMessages.find(m => m.id === msgId)?.schemes?.find(s => s.id === scheme.id) !== scheme) {
        toast.warning("方案已切换或编辑，未应用过期的拆分结果");
        return;
      }
      const split = applyClusterSplit(scheme, activeReport, cluster.id, splitItems);
      updateSchemeInChat(msgId, split.scheme, split.report, originSessionId);
      toast.success(`已将「${cluster.labelHint}」拆分为 ${splitItems.length} 个语义子簇`);
    } catch (err: any) {
      toast.error(`AI 拆簇失败: ${err?.message || "请求异常"}`);
    } finally {
      setSplittingClusterId(null);
    }
  };

  const handleBatchSplitLargeClusters = async (
    msgId: string,
    scheme: ReorganizationScheme,
    msgReport?: ClusterCompressionReport
  ) => {
    const initialReport = msgReport || clusterReport;
    if (!rawSnapshot || !initialReport || batchSplittingSchemeId) return;
    const originSessionId = useSnapshotStore.getState().activeChatSessionId ?? undefined;

    setBatchSplittingSchemeId(scheme.id);
    try {
      let workingScheme = scheme;
      let workingReport = initialReport;
      let localExpandedCount = 0;

      // 1. 先在本地 0 Token 展开所有长尾折叠簇
      const summaryIds = workingReport.clusters
        .filter((c) => c.members && c.members.length > 0)
        .map((c) => c.id);
      for (const sid of summaryIds) {
        const res = expandLocalSummary(workingScheme, workingReport, sid);
        workingScheme = res.scheme;
        workingReport = res.report;
        localExpandedCount++;
      }
      if (localExpandedCount > 0) {
        updateSchemeInChat(msgId, workingScheme, workingReport, originSessionId);
      }

      // 2. 选取最多 3 个非锁定超大微簇（>= 10 页）进行上下文增强型 AI 拆分
      const largeCandidates = workingReport.clusters
        .filter(
          (c) =>
            (!c.members || c.members.length === 0) &&
            c.cohesionReason !== "group_subtree" &&
            c.cohesionReason !== "tree_subtree" &&
            c.tabCount >= 10
        )
        .sort((a, b) => b.tabCount - a.tabCount)
        .slice(0, 3);

      let aiSplitCount = 0;

      for (const clu of largeCandidates) {
        const limitCheck = checkAICallLimits(aiCallSettings, useConfigStore.getState().aiUsageStats);
        if (!limitCheck.ok) {
          toast.warning(limitCheck.reason || "触发 AI 调用限流，已停止剩余大簇拆分");
          break;
        }
        const targetTabs = clu.tabIds
          .map((id) => tabById.get(String(id)))
          .filter((t): t is NonNullable<typeof t> => Boolean(t));
        if (targetTabs.length < 2) continue;

        const splitItems = await splitClusterWithAI(
          { ...aiConfig, callSettings: aiCallSettings },
          clu,
          targetTabs.map((t) => ({
            id: String(t.id),
            title: t.title,
            url: t.url,
            panelId: t.panelId || "main",
            aiTags: getTopicTagsForTab(architectTagSignals, t.id),
          })),
          workingScheme.categories.map((c) => c.name),
          {
            targetCategoryNames: activeSkeletonCategories.map((c) => c.name),
            onUsage: (u) => recordAIUsage(u),
          }
        );

        const current = useSnapshotStore.getState();
        const currentMessages =
          originSessionId && originSessionId !== current.activeChatSessionId
            ? current.aiChatSessions.find((s) => s.id === originSessionId)?.messages || []
            : current.aiChatMessages;
        if (
          isBatchSplitResultStale({
            initialSnapshot: rawSnapshot,
            currentSnapshot: current.rawSnapshot,
            originSessionId,
            currentActiveSessionId: current.activeChatSessionId,
            currentMessages,
            msgId,
            schemeId: workingScheme.id,
            expectedScheme: workingScheme,
          })
        ) {
          toast.warning("方案或会话已切换，已中止剩余大簇拆分");
          return;
        }

        if (splitItems.length > 0) {
          const applied = applyClusterSplit(workingScheme, workingReport, clu.id, splitItems);
          workingScheme = applied.scheme;
          workingReport = applied.report;
          updateSchemeInChat(msgId, workingScheme, workingReport, originSessionId);
          aiSplitCount++;
        }
      }

      if (localExpandedCount === 0 && aiSplitCount === 0) {
        toast.info("当前方案暂无需进一步细分的大簇或长尾簇");
      } else {
        toast.success(`已完成细分：本地展开 ${localExpandedCount} 个长尾簇，AI 拆分 ${aiSplitCount} 个大簇`);
      }
    } catch (err: any) {
      toast.error(`批量细分大簇失败: ${err?.message || "请求异常"}`);
    } finally {
      setBatchSplittingSchemeId(null);
    }
  };

  const handleApplyScheme = (
    scheme: ReorganizationScheme,
    messageClusterReport?: ClusterCompressionReport,
    messageSnapshotFingerprint?: string
  ) => {
    if (!rawSnapshot) return;

    if (!isSchemeSnapshotCompatible(messageSnapshotFingerprint, currentSnapshotFingerprint)) {
      toast.error("该方案基于其他快照生成，与当前快照不一致，无法应用。请基于当前快照重新生成方案。");
      return;
    }

    const qualityReport = messageClusterReport || clusterReport;
    if (qualityReport) {
      const validation = validateScheme(scheme, qualityReport);
      if (!validation.ok) {
        toast.error(
          `方案存在 ${validation.errors.length} 项结构错误，请先修正后再预览（${validation.errors[0]?.message || "结构无效"}）`
        );
        return;
      }
    }

    setApplyingSchemeId(scheme.id);
    try {
      const processedCache = applySchemeToSnapshot(rawSnapshot, scheme, {
        crossPanelMerge,
        createGroupTabs,
        exemptPinned,
        exemptInternalPages,
        targetMode: scheme.targetMode || "tree",
        clusterReport: messageClusterReport || clusterReport,
        tabTags: architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined,
        autoCleanEmptyGroups: uiSettings?.autoCleanEmptyGroups ?? false,
      });

      setAiProcessedCache(processedCache);
      setIsAIDiffModalOpen(true);

      addAiChatMessage({
        id: `sys_${Date.now()}`,
        sender: "system",
        timestamp: Date.now(),
        text: `已生成【${scheme.name}】差分（覆盖 ${processedCache.summary.categorizedCount} 标签）`,
        appliedSchemeId: scheme.id,
      });
    } catch (err: any) {
      toast.error(`生成差分失败: ${err.message || "处理异常"}`);
    } finally {
      setApplyingSchemeId(null);
    }
  };

  const handleLaunch = (mode: ArchitectFlowMode) => {
    if (mode === "grill") {
      void handleRunDiagnosis();
      return;
    }
    const isOutline = mode === "outline";
    void handleSendMessage(
      selectedDirection?.prompt ?? INITIAL_ARCHITECT_ANALYSIS_PROMPT,
      selectedDirection
        ? `按「${selectedDirection.label}」${isOutline ? "生成大纲" : "直出方案"}`
        : isOutline
          ? "分析当前快照结构并生成分类大纲"
          : "分析当前快照结构并直接生成方案",
      undefined,
      undefined,
      isOutline
    );
  };

  const handleTweakScheme = useCallback((scheme: ReorganizationScheme, messageId: string) => {
    tweakTarget.current = { messageId, schemeId: scheme.id };
    setSelectedTweakTarget({ messageId, schemeId: scheme.id });
    setInputPrompt(`基于【${scheme.name}】调整：`);
    textareaRef.current?.focus();
  }, []);

  const handleChangeSchemeInMessage = (
    message: AIChatMessage,
    updated: ReorganizationScheme
  ) => {
    const prevScheme = message.schemes?.find((item) => item.id === updated.id);
    const rep = reportForScheme(message, updated.id, clusterReport);
    if (prevScheme && rep) {
      const prevCatByCluster = new Map<string, string>();
      for (const c of prevScheme.categories) {
        for (const cid of c.clusterIds || []) prevCatByCluster.set(cid, c.name);
      }
      let nextCorrections = correctionExamples;
      for (const c of updated.categories) {
        for (const cid of c.clusterIds || []) {
          const oldCat = prevCatByCluster.get(cid);
          if (oldCat && oldCat !== c.name) {
            const clu = rep.clusters.find((x) => x.id === cid);
            if (clu) {
              nextCorrections = recordCorrectionExample(nextCorrections, {
                clusterLabel: clu.labelHint,
                domains: clu.domains,
                targetCategory: c.name,
                timestamp: Date.now(),
              });
            }
          }
        }
      }
      if (nextCorrections !== correctionExamples) {
        setUISettings({ aiArchitectCorrections: nextCorrections });
      }
    }
    updateSchemeInChat(message.id, updated, undefined, activeChatSessionId ?? undefined);
  };

  // Stable callbacks passed to memoized SchemeTabsGroup/SchemeCard. They delegate to the
  // latest handlers via a ref so prop identity stays stable across page re-renders.
  const schemeHandlersRef = useRef({
    apply: handleApplyScheme,
    change: handleChangeSchemeInMessage,
    openBlueprint: (message: AIChatMessage, scheme: ReorganizationScheme) =>
      setBlueprintTarget({
        messageId: message.id,
        scheme,
        report: reportForScheme(message, scheme.id, clusterReport),
        snapshotFingerprint: message.snapshotFingerprint,
        sessionId: activeChatSessionId ?? undefined,
      }),
    split: handleSplitCluster,
    batchSplit: handleBatchSplitLargeClusters,
    send: handleSendMessage,
  });
  schemeHandlersRef.current = {
    apply: handleApplyScheme,
    change: handleChangeSchemeInMessage,
    openBlueprint: (message: AIChatMessage, scheme: ReorganizationScheme) =>
      setBlueprintTarget({
        messageId: message.id,
        scheme,
        report: reportForScheme(message, scheme.id, clusterReport),
        snapshotFingerprint: message.snapshotFingerprint,
        sessionId: activeChatSessionId ?? undefined,
      }),
    split: handleSplitCluster,
    batchSplit: handleBatchSplitLargeClusters,
    send: handleSendMessage,
  };

  const stableSelectScheme = useCallback((messageId: string, schemeId: string) => {
    tweakTarget.current = { messageId, schemeId };
    setSelectedTweakTarget({ messageId, schemeId });
  }, []);
  const stableApplyScheme = useCallback(
    (message: AIChatMessage, scheme: ReorganizationScheme, report?: ClusterCompressionReport) => {
      schemeHandlersRef.current.apply(scheme, report, message.snapshotFingerprint);
    },
    []
  );
  const stableTweakScheme = useCallback(
    (messageId: string, scheme: ReorganizationScheme) => handleTweakScheme(scheme, messageId),
    [handleTweakScheme]
  );
  const stableChangeScheme = useCallback((message: AIChatMessage, updated: ReorganizationScheme) => {
    schemeHandlersRef.current.change(message, updated);
  }, []);
  const stableOpenBlueprint = useCallback((message: AIChatMessage, scheme: ReorganizationScheme) => {
    schemeHandlersRef.current.openBlueprint(message, scheme);
  }, []);
  const stableQuickRefine = useCallback(
    (message: AIChatMessage, scheme: ReorganizationScheme, prompt: string, fillOnly?: boolean) => {
      handleTweakScheme(scheme, message.id);
      if (fillOnly) {
        setInputPrompt(prompt);
        textareaRef.current?.focus();
      } else {
        void schemeHandlersRef.current.send(prompt, undefined, scheme);
      }
    },
    [handleTweakScheme]
  );
  const stableSplitCluster = useCallback(
    (messageId: string, scheme: ReorganizationScheme, cluster: TabMicroCluster, report?: ClusterCompressionReport) =>
      schemeHandlersRef.current.split(messageId, scheme, cluster, report),
    []
  );
  const stableBatchSplit = useCallback(
    (messageId: string, scheme: ReorganizationScheme, report?: ClusterCompressionReport) =>
      schemeHandlersRef.current.batchSplit(messageId, scheme, report),
    []
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        overflow: "hidden",
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-main)",
        position: "relative",
      }}
    >
      {/* Minimal Top Bar */}
      <header
        className="sr-page-toolbar"
        style={{
          minHeight: "52px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.55rem 1.25rem",
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-surface)",
          flexShrink: 0,
          zIndex: 10,
          gap: "0.5rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
          <SidebarDrawerTrigger />

          {/* Provider & Model Dropdown Trigger */}
          <AIModelDropdown
            onOpenSettings={() => {
              setSettingsHopupTab("dropdown");
              setModelSettingsHopupOpen(true);
            }}
          />

          {clusterReport && (
            <Button
              variant="subtle"
              size="xs"
              pill
              onClick={() => setClusterInspectorOpen(true)}
              style={{
                gap: "0.3rem",
                fontSize: "0.7rem",
                padding: "2px 9px",
                minHeight: "auto",
                fontWeight: 500,
                whiteSpace: "nowrap",
              }}
              title="点击查看与调整预聚类微簇"
            >
              <Layers size={11} />
              <span>
                {(effectiveClusterReport || clusterReport).clusters.length} 簇
                {architectRefineNames.size > 0 ? " · AI" : ""}
              </span>
            </Button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}>
          {rawSnapshot && (
            <Tooltip content="撤销 (Undo)">
              <Button
                variant="outline"
                size="xs"
                pill
                onClick={undo}
                disabled={undoStack.length === 0}
                aria-label="撤销"
                title="撤销"
                style={{
                  width: "30px",
                  height: "30px",
                  padding: 0,
                  color: undoStack.length > 0 ? "var(--text-main)" : "var(--text-muted)",
                }}
              >
                <Undo2 size={14} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={handleStartNewChat}
            title="新对话"
            style={{ color: "var(--text-muted)", padding: "0.3rem 0.6rem" }}
          >
            <Plus size={14} />
            <span style={{ fontSize: "0.74rem" }}>新对话</span>
          </Button>

          {/* Chat History Dropdown (when layout === "dropdown", or sidebar is collapsed in "sidebar" mode) */}
          {resolveEffectiveAIChatHistoryLayout(uiSettings?.aiChatHistoryLayout, sidebarCollapsed) ===
            "dropdown" && (
            <Popover.Root
              open={historyMenuOpen}
              onOpenChange={(d) => {
                setHistoryMenuOpen(d.open);
                if (!d.open) setEditingSessionId(null);
              }}
              positioning={{ placement: "bottom-end", gutter: 6 }}
              lazyMount
              unmountOnExit
            >
              <Popover.Trigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  title="对话历史"
                  aria-label="对话历史"
                  style={{
                    color: historyMenuOpen ? "var(--accent)" : "var(--text-muted)",
                    padding: "0.3rem 0.4rem",
                  }}
                >
                  <History size={14} />
                  <ChevronDown size={11} />
                </Button>
              </Popover.Trigger>

              <Popover.Positioner>
                <Popover.Content
                  style={{
                    width: "290px",
                    maxWidth: "88vw",
                    overflow: "hidden",
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                <div
                  style={{
                    padding: "0.55rem 0.75rem",
                    borderBottom: "1px solid var(--border-subtle)",
                    fontSize: "0.72rem",
                    fontWeight: 600,
                    color: "var(--text-muted)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span>对话历史 ({(aiChatSessions || []).length})</span>
                </div>

                <div
                  style={{
                    maxHeight: "280px",
                    overflowY: "auto",
                    padding: "0.35rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.2rem",
                  }}
                >
                  {!aiChatSessions || aiChatSessions.length === 0 ? (
                    <div
                      style={{
                        padding: "1rem 0.5rem",
                        textAlign: "center",
                        fontSize: "0.75rem",
                        color: "var(--text-muted)",
                      }}
                    >
                      暂无历史对话
                    </div>
                  ) : (
                    aiChatSessions.map((session) => {
                      const isActive = session.id === activeChatSessionId;
                      const isSessionGenerating = generatingSessionIds.includes(session.id);
                      const isEditing = editingSessionId === session.id;
                      return (
                        <div
                          key={session.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.35rem",
                            padding: "0.4rem 0.5rem",
                            borderRadius: "0.5rem",
                            backgroundColor: isActive ? "var(--accent-subtle)" : "transparent",
                            color: isActive ? "var(--accent-text)" : "var(--text-main)",
                            fontSize: "0.76rem",
                          }}
                        >
                          {isEditing ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingTitleValue}
                              aria-label="对话名称"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setEditingTitleValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (shouldSubmitOnEnter(e)) {
                                  renameAiChatSession(session.id, editingTitleValue);
                                  setEditingSessionId(null);
                                } else if (e.key === "Escape") {
                                  setEditingSessionId(null);
                                }
                              }}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                padding: "2px 6px",
                                borderRadius: "4px",
                                border: "1px solid var(--accent-border)",
                                backgroundColor: "var(--bg-card)",
                                color: "var(--text-main)",
                                fontSize: "0.74rem",
                                outline: "none",
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              aria-pressed={isActive}
                              aria-label={session.title}
                              onClick={() => {
                                selectAiChatSession(session.id);
                                setHistoryMenuOpen(false);
                              }}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                display: "flex",
                                alignItems: "center",
                                gap: "0.3rem",
                                background: "transparent",
                                border: "none",
                                color: "inherit",
                                cursor: "pointer",
                                padding: 0,
                                textAlign: "left",
                                font: "inherit",
                              }}
                              title={session.title}
                            >
                              {isSessionGenerating && (
                                <Loader2 size={11} className="animate-spin" aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
                              )}
                              <span
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                  fontWeight: isActive ? 600 : 400,
                                }}
                              >
                                {session.title}
                              </span>
                            </button>
                          )}

                          <div
                            style={{ display: "flex", alignItems: "center", gap: "0.15rem", flexShrink: 0 }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isEditing ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  renameAiChatSession(session.id, editingTitleValue);
                                  setEditingSessionId(null);
                                }}
                                title="保存名称"
                                aria-label="保存名称"
                                style={{ padding: "2px", minHeight: "auto", color: "var(--success)" }}
                              >
                                <Check size={13} aria-hidden="true" />
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => {
                                  setEditingSessionId(session.id);
                                  setEditingTitleValue(session.title);
                                }}
                                title="编辑名称"
                                aria-label="编辑名称"
                                style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)" }}
                              >
                                <Edit3 size={12} aria-hidden="true" />
                              </Button>
                            )}

                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                void confirmAndDeleteAiChatSession(session.id, isSessionGenerating);
                              }}
                              title={isSessionGenerating ? "停止生成并删除对话" : "删除对话"}
                              aria-label={isSessionGenerating ? "停止生成并删除对话" : "删除对话"}
                              style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)" }}
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </Popover.Content>
            </Popover.Positioner>
          </Popover.Root>
          )}

          <Tooltip content="AI 架构师设置">
            <Button
              variant="ghost"
              size="xs"
              pill
              onClick={() => {
                setSettingsHopupTab("architect");
                setModelSettingsHopupOpen(true);
              }}
              aria-label="AI 架构师设置"
              style={{ color: "var(--text-muted)", padding: "0.35rem" }}
            >
              <Settings size={15} />
            </Button>
          </Tooltip>
        </div>
      </header>

      {/* Horizontal Chat History Strip (when layout === "horizontal") */}
      {resolveEffectiveAIChatHistoryLayout(uiSettings?.aiChatHistoryLayout, sidebarCollapsed) ===
        "horizontal" && (
        <HorizontalStrip
          ariaLabel="对话历史横向栏"
          activeKey={activeChatSessionId || null}
          itemCount={(aiChatSessions || []).length}
          style={{ paddingInline: "1.25rem" }}
          leading={
            <button
              type="button"
              className="sr-hstrip-item"
              onClick={handleStartNewChat}
              title="新建对话"
            >
              <Plus size={13} />
              <span>新对话</span>
            </button>
          }
        >
          {(!aiChatSessions || aiChatSessions.length === 0) ? (
            <span style={{ fontSize: "0.72rem", color: "var(--text-muted)", paddingInline: "0.25rem" }}>
              暂无历史对话
            </span>
          ) : (
            aiChatSessions.map((session) => {
              const isActive = session.id === activeChatSessionId;
              const isSessionGenerating = generatingSessionIds.includes(session.id);
              return (
                <div
                  key={session.id}
                  className="sr-hstrip-item"
                  data-active={isActive ? "true" : "false"}
                >
                  <button
                    type="button"
                    onClick={() => selectAiChatSession(session.id)}
                    aria-pressed={isActive}
                    title={session.title}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "inherit",
                      font: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.3rem",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      maxWidth: "160px",
                    }}
                  >
                    {isSessionGenerating && (
                      <Loader2 size={11} className="animate-spin" aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />
                    )}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {session.title}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="sr-hstrip-close"
                    onClick={() => {
                      void confirmAndDeleteAiChatSession(session.id, isSessionGenerating);
                    }}
                    title={isSessionGenerating ? "停止生成并删除对话" : "删除对话"}
                    aria-label={`删除对话 ${session.title}`}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </HorizontalStrip>
      )}

      {/* Scrollable Chat Stream */}
      <div
        ref={streamRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          padding: "1.25rem 1rem 1.25rem",
        }}
      >
        <div
          style={{
            maxWidth: "820px",
            width: "100%",
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: "1.15rem",
          }}
        >
          {/* Phase 1: Launchpad (Scope -> Direction -> Flow -> Launch) */}
          {aiChatMessages.length === 0 && !isGenerating && (
            <div className="sr-msg-in" style={{ paddingTop: "0.75rem" }}>
              {rawSnapshot && clusterReport ? (
                <div className="sr-cq">
                  <div className="sr-launchpad">
                    <div className="sr-launchpad-meta">
                      <div className="sr-launchpad-facts">
                        {launchpadScope.facts.map((fact) => (
                          <div key={fact.label} style={{ display: "flex", alignItems: "baseline", gap: "0.3rem", minWidth: 0 }}>
                            <span style={{ fontSize: "0.86rem", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--text-main)" }}>
                              {fact.value}
                            </span>
                            <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                              {fact.label}
                            </span>
                          </div>
                        ))}
                        {activeSkeletonCategories.length > 0 && (
                          <button
                            type="button"
                            className="sr-skeleton-chip"
                            title="在设置中编辑目标分类骨架"
                            onClick={() => {
                              setSettingsHopupTab("architect");
                              setModelSettingsHopupOpen(true);
                            }}
                          >
                            骨架：{activeSkeletonCategories.length} 类
                          </button>
                        )}
                      </div>

                      <div className="sr-launchpad-meta-actions">
                        {hasNoProvider ? (
                          <>
                            <span id="sr-no-provider-note" style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                              尚未配置 AI 供应商
                            </span>
                            <Button
                              variant="ghost"
                              size="xs"
                              pill
                              onClick={() => setAddProviderModalOpen(true)}
                              aria-label="添加 AI 供应商"
                              style={{ fontSize: "0.68rem", minHeight: "24px", padding: "0.12rem 0.4rem" }}
                            >
                              <Plus size={10} />
                              <span>添加</span>
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant={quickIsTagging ? "subtle" : "outline"}
                              size="xs"
                              pill
                              disabled={!rawSnapshot || allTabs.length === 0}
                              onClick={() =>
                                void handleQuickStartTagging(
                                  !quickIsTagging && quickTaggedCount > 0 && quickUntaggedCount > 0
                                )
                              }
                              style={{ fontSize: "0.68rem", minHeight: "24px", padding: "0.18rem 0.55rem" }}
                            >
                              {quickIsTagging ? <Loader2 size={10} className="animate-spin" /> : <Tag size={10} />}
                              <span>
                                {quickIsTagging
                                  ? `中止${taggingPhase === "verify" ? "复核" : "打标"} ${quickTagProgressText}`
                                  : quickTaggedCount > 0 && quickUntaggedCount > 0
                                    ? `补标 (${quickUntaggedCount})`
                                    : quickTaggedCount > 0
                                      ? "重新打标"
                                      : "快捷打标"}
                              </span>
                            </Button>
                            {launchpadScope.rawTaggedCount > 0 && (
                              <Button
                                variant={architectUseAiTags ? "subtle" : "outline"}
                                size="xs"
                                pill
                                onClick={() => setUISettings({ aiArchitectUseAiTags: !architectUseAiTags })}
                                style={{ fontSize: "0.68rem", minHeight: "24px", padding: "0.18rem 0.5rem" }}
                              >
                                {architectUseAiTags ? "标签联动：开" : "标签联动：关"}
                              </Button>
                            )}
                            {!quickIsTagging && launchpadScope.rawTaggedCount > 0 && (
                              <span className="sr-launchpad-coverage">
                                {architectUseAiTags
                                  ? launchpadScope.taggedCount > 0
                                    ? `标签覆盖 ${Math.round((launchpadScope.taggedCount / Math.max(1, launchpadScope.pageCount)) * 100)}%（${launchpadScope.taggedCount}/${launchpadScope.pageCount}）`
                                    : `仅状态标签（${launchpadScope.rawTaggedCount} 页）`
                                  : `标签联动已关闭（${launchpadScope.rawTaggedCount} 页）`}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <div className="sr-grid-2" style={{ gap: "0.5rem" }}>
                      {DEFAULT_ARCHITECT_DIRECTION_CHIPS.map((chip) => {
                        const selected = selectedDirectionId === chip.id;
                        const Icon = ARCHITECT_DIRECTION_ICONS[chip.id] ?? FileText;
                        return (
                          <button
                            key={chip.id}
                            type="button"
                            className="sr-direction-card"
                            aria-pressed={selected}
                            onClick={() => setSelectedDirectionId((prev) => (prev === chip.id ? null : chip.id))}
                          >
                            <span className="sr-direction-icon">
                              <Icon size={15} />
                            </span>
                            <span style={{ display: "flex", flexDirection: "column", gap: "0.12rem", minWidth: 0 }}>
                              <span className="sr-direction-title">{chip.label}</span>
                              {chip.description && (
                                <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", lineHeight: 1.4 }}>
                                  {chip.description}
                                </span>
                              )}
                            </span>
                            {selected && <Check size={14} className="sr-direction-check" />}
                          </button>
                        );
                      })}
                    </div>

                    <div className="sr-launchpad-actions">
                      <SegmentGroup
                        size="sm"
                        ariaLabel="生成流程"
                        value={architectFlowMode}
                        onChange={(val) => setArchitectFlowMode(val)}
                        options={ARCHITECT_FLOW_MODE_OPTIONS}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap", marginLeft: "auto" }}>
                        {hasNoProvider && (
                          <Button variant="outline" size="xs" pill onClick={handleInstantLocalSchemes}>
                            <Zap size={12} />
                            <span>离线快速方案 (0 Token)</span>
                          </Button>
                        )}
                        <Button
                          variant="solid"
                          size="xs"
                          pill
                          disabled={hasNoProvider}
                          title={hasNoProvider ? "请先添加 AI 供应商，或改用离线快速方案" : undefined}
                          aria-label={launchLabel}
                          aria-describedby={hasNoProvider ? "sr-no-provider-note" : undefined}
                          onClick={() => handleLaunch(architectFlowMode)}
                          style={{ minWidth: "12rem", justifyContent: "center" }}
                        >
                          <Sparkles size={12} />
                          <span>{launchLabel}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="请先在工作台导入 Sidebery 快照"
                  style={{ paddingBlock: "1rem" }}
                />
              )}
            </div>
          )}

          {/* Messages Stream */}
          <div
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={isGenerating}
            style={{ display: "flex", flexDirection: "column", gap: "1.15rem" }}
          >
          {aiChatMessages.map((msg) => {
            const isUser = msg.sender === "user";
            const isSystem = msg.sender === "system";

            if (isSystem) {
              return (
                <div key={msg.id} className="sr-msg-in" style={{ display: "flex", justifyContent: "center" }}>
                  <div
                    style={{
                      padding: "0.3rem 0.8rem",
                      borderRadius: "9999px",
                      backgroundColor: "var(--accent-subtle)",
                      color: "var(--accent-text)",
                      fontSize: "0.72rem",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.35rem",
                    }}
                  >
                    <Sparkles size={12} />
                    <span>{msg.text}</span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className="sr-msg-in"
                role={!isUser && msg.text.startsWith("⚠️") ? "alert" : undefined}
                style={{
                  display: "flex",
                  flexDirection: isUser ? "row-reverse" : "row",
                  gap: "0.7rem",
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    width: "28px",
                    height: "28px",
                    borderRadius: "50%",
                    backgroundColor: isUser ? "var(--accent-solid)" : "var(--bg-card)",
                    color: isUser ? "var(--accent-fg, #ffffff)" : "var(--accent)",
                    border: isUser ? "none" : "1px solid var(--border-card)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    marginTop: "2px",
                  }}
                >
                  {isUser ? <User size={14} /> : <Bot size={15} />}
                </div>

                <div
                  style={{
                    maxWidth: isUser ? "78%" : "100%",
                    flex: isUser ? "none" : 1,
                    backgroundColor: isUser ? "var(--bg-surface)" : "transparent",
                    border: isUser ? "1px solid var(--border-card)" : "none",
                    borderRadius: isUser ? "1.15rem 1.15rem 0.3rem 1.15rem" : "0",
                    padding: isUser ? "0.6rem 0.95rem" : "0",
                    minWidth: 0,
                    overflowWrap: "anywhere",
                  }}
                >
                  {msg.thinkingTrace && <ThinkingTraceView trace={msg.thinkingTrace} />}
                  <MarkdownView content={msg.text} />

                  {msg.directionChips && msg.directionChips.length > 0 && (
                    <div className="sr-cq" style={{ marginTop: "0.7rem" }}>
                      <div
                        className={
                          msg.directionChips.length === 3
                            ? "sr-grid-3"
                            : msg.directionChips.length >= 5
                              ? "sr-grid-balanced"
                              : "sr-grid-2"
                        }
                        style={{ gap: "0.5rem" }}
                      >
                        {msg.directionChips.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          disabled={isGenerating}
                          onClick={() => handleSendMessage(chip.prompt, `按「${chip.label}」方向生成重构方案`)}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-start",
                            gap: "0.2rem",
                            padding: "0.6rem 0.75rem",
                            borderRadius: "0.7rem",
                            border: "1px solid var(--border-card)",
                            backgroundColor: "var(--bg-surface)",
                            color: "var(--text-main)",
                            cursor: isGenerating ? "not-allowed" : "pointer",
                            textAlign: "left",
                            transition: "border-color 0.12s ease",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", fontWeight: 600, color: "var(--accent-text)" }}>
                            <Compass size={13} />
                            <span>{chip.label}</span>
                          </div>
                          {chip.description && (
                            <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", lineHeight: 1.35 }}>
                              {chip.description}
                            </span>
                          )}
                        </button>
                      ))}
                      </div>
                    </div>
                  )}

                  {msg.outline && msg.outline.categories.length > 0 && (() => {
                    const isEditingThisOutline = editingOutlineMsgId === msg.id && editingOutlineDraft;
                    const isCurrentActiveOutline = activeOutlineMsg?.id === msg.id;
                    return (
                    <div
                      style={{
                        marginTop: "0.65rem",
                        padding: "0.75rem 0.85rem",
                        borderRadius: "0.75rem",
                        border: `1px solid ${isCurrentActiveOutline ? "var(--accent-border)" : "var(--border-card)"}`,
                        backgroundColor: "var(--bg-subtle)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.5rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                          <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>
                            分类大纲预览（{(isEditingThisOutline ? editingOutlineDraft : msg.outline).categories.length} 个大类）
                          </span>
                          {isCurrentActiveOutline && !isEditingThisOutline && (
                            <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                              可直接编辑，或在下方输入框提要求修订此大纲
                            </span>
                          )}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                          {isEditingThisOutline ? (
                            <>
                              <Button
                                variant="ghost"
                                size="xs"
                                pill
                                onClick={() => {
                                  setEditingOutlineMsgId(null);
                                  setEditingOutlineDraft(null);
                                }}
                                style={{ fontSize: "0.7rem" }}
                              >
                                取消
                              </Button>
                              <Button
                                variant="solid"
                                size="xs"
                                pill
                                onClick={() => {
                                  const cleaned = editingOutlineDraft.categories
                                    .map((c) => ({
                                      ...c,
                                      name: c.name.trim(),
                                      description: c.description?.trim() || undefined,
                                    }))
                                    .filter((c) => c.name.length > 0);
                                  if (cleaned.length === 0) {
                                    toast.warning("大纲至少保留 1 个有效分类");
                                    return;
                                  }
                                  updateOutlineInChat(
                                    msg.id,
                                    {
                                      ...editingOutlineDraft,
                                      categories: cleaned,
                                    },
                                    activeChatSessionId ?? undefined
                                  );
                                  setEditingOutlineMsgId(null);
                                  setEditingOutlineDraft(null);
                                  toast.success("已更新分类大纲");
                                }}
                                style={{ fontSize: "0.72rem" }}
                              >
                                保存大纲
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                variant="outline"
                                size="xs"
                                pill
                                disabled={isGenerating}
                                onClick={() => {
                                  setEditingOutlineMsgId(msg.id);
                                  setEditingOutlineDraft({
                                    ...msg.outline!,
                                    categories: msg.outline!.categories.map((c) => ({
                                      ...c,
                                      expectedThemes: [...(c.expectedThemes || [])],
                                    })),
                                  });
                                }}
                                style={{ fontSize: "0.7rem" }}
                              >
                                <Edit3 size={11} />
                                <span>编辑大纲</span>
                              </Button>
                              <Button
                                variant="solid"
                                size="xs"
                                pill
                                disabled={isGenerating}
                                onClick={() =>
                                  handleSendMessage(
                                    "请严格按以上确认的分类大纲生成 3 套互补的完整微簇分配方案。",
                                    "确认大纲并映射全量微簇",
                                    undefined,
                                    msg.outline
                                  )
                                }
                                style={{ fontSize: "0.72rem" }}
                              >
                                按此大纲映射全量微簇
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      {isEditingThisOutline ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                          {editingOutlineDraft.categories.map((cat, idx) => (
                            <div
                              key={idx}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "0.35rem",
                                flexWrap: "wrap",
                              }}
                            >
                              <input
                                type="text"
                                value={cat.name}
                                placeholder="大类名称"
                                onChange={(e) => {
                                  const next = [...editingOutlineDraft.categories];
                                  next[idx] = { ...next[idx], name: e.target.value };
                                  setEditingOutlineDraft({ ...editingOutlineDraft, categories: next });
                                }}
                                style={{
                                  flex: "0 1 150px",
                                  minWidth: "110px",
                                  padding: "0.28rem 0.5rem",
                                  borderRadius: "0.45rem",
                                  border: "1px solid var(--border-subtle)",
                                  backgroundColor: "var(--bg-surface)",
                                  color: "var(--text-main)",
                                  fontSize: "0.73rem",
                                  outline: "none",
                                }}
                              />
                              <input
                                type="text"
                                value={cat.description || ""}
                                placeholder="边界说明（可选）"
                                onChange={(e) => {
                                  const next = [...editingOutlineDraft.categories];
                                  next[idx] = { ...next[idx], description: e.target.value };
                                  setEditingOutlineDraft({ ...editingOutlineDraft, categories: next });
                                }}
                                style={{
                                  flex: "1 1 180px",
                                  minWidth: "140px",
                                  padding: "0.28rem 0.5rem",
                                  borderRadius: "0.45rem",
                                  border: "1px solid var(--border-subtle)",
                                  backgroundColor: "var(--bg-surface)",
                                  color: "var(--text-main)",
                                  fontSize: "0.72rem",
                                  outline: "none",
                                }}
                              />
                              <Button
                                variant="ghost"
                                size="xs"
                                title="删除此分类"
                                onClick={() => {
                                  const next = editingOutlineDraft.categories.filter((_, i) => i !== idx);
                                  setEditingOutlineDraft({ ...editingOutlineDraft, categories: next });
                                }}
                                style={{ width: 24, height: 24, padding: 0, color: "var(--text-muted)" }}
                              >
                                <X size={12} aria-hidden="true" />
                              </Button>
                            </div>
                          ))}
                          <div>
                            <Button
                              variant="ghost"
                              size="xs"
                              pill
                              onClick={() =>
                                setEditingOutlineDraft({
                                  ...editingOutlineDraft,
                                  categories: [
                                    ...editingOutlineDraft.categories,
                                    { name: "", description: "", expectedThemes: [] },
                                  ],
                                })
                              }
                              style={{ fontSize: "0.7rem" }}
                            >
                              <Plus size={12} />
                              <span>新增分类</span>
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                          {msg.outline.categories.map((cat, idx) => (
                            <div
                              key={`${cat.name}_${idx}`}
                              style={{
                                fontSize: "0.72rem",
                                padding: "0.28rem 0.55rem",
                                borderRadius: "0.5rem",
                                border: "1px solid var(--border-subtle)",
                                backgroundColor: "var(--bg-surface)",
                              }}
                            >
                              <strong>{cat.name}</strong>
                              {cat.description ? <span style={{ color: "var(--text-muted)" }}> · {cat.description}</span> : null}
                              {cat.expectedThemes.length > 0 ? (
                                <span style={{ color: "var(--text-muted)" }}>（{cat.expectedThemes.slice(0, 3).join("、")}）</span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    );
                  })()}

                  {msg.schemes && msg.schemes.length > 0 && (
                    <SchemeTabsGroup
                      message={msg}
                      fallbackReport={clusterReport}
                      selectedSchemeId={resolveMessageSelectedSchemeId(msg, selectedTweakTarget, clusterReport)}
                      onSelectScheme={stableSelectScheme}
                      applyingSchemeId={applyingSchemeId}
                      onApply={stableApplyScheme}
                      onTweak={stableTweakScheme}
                      onChangeScheme={stableChangeScheme}
                      onOpenBlueprint={stableOpenBlueprint}
                      splittingClusterId={splittingClusterId}
                      onSplitCluster={stableSplitCluster}
                      onBatchSplitLargeClusters={stableBatchSplit}
                      batchSplittingSchemeId={batchSplittingSchemeId}
                      topicTagsByTab={architectTagSignals.enabled ? architectTagSignals.topicTagsByTab : undefined}
                      onQuickRefine={stableQuickRefine}
                    />
                  )}

                  {msg.mergeReport && (
                    <div style={{ marginTop: "0.6rem" }}>
                      <Button
                        variant="outline"
                        size="xs"
                        pill
                        onClick={() => setActiveMergeReport(msg.mergeReport!)}
                      >
                        <Compass size={12} />
                        <span>
                          查看合并变更报告 ({msg.mergeReport.categorizedCount}/{msg.mergeReport.totalTabs})
                        </span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isGenerating && activeChatSessionId && (
            <div
              role="status"
              aria-live="polite"
              style={{ display: "flex", gap: "0.7rem", alignItems: "flex-start" }}
            >
              <div
                style={{
                  width: "28px",
                  height: "28px",
                  borderRadius: "50%",
                  backgroundColor: "var(--bg-card)",
                  color: "var(--accent)",
                  border: "1px solid var(--border-card)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Loader2 size={14} className="animate-spin" />
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <LiveTracePanel sessionId={activeChatSessionId} />
              </div>
            </div>
          )}
          </div>

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Docked composer below the scrollable message stream so option cards never cover chat text. */}
      <div
        style={{
          flexShrink: 0,
          zIndex: 10,
          padding: "0.65rem 1rem 0.75rem",
          backgroundColor: "var(--bg-canvas)",
          borderTop: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          style={{
            maxWidth: "820px",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
          }}
        >
          {activeGrillMsg?.grillRound && (
            <div
              style={{
                backgroundColor: "var(--bg-card)",
                border: "1px solid var(--border-card)",
                borderRadius: "0.75rem",
                padding: "0.65rem 0.85rem",
                boxShadow: "var(--shadow-sm)",
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
                maxHeight: "260px",
                overflowY: "auto",
              }}
            >
              {activeGrillMsg.grillRound.done ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem", minWidth: 0, flex: 1 }}>
                    <span style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--accent-text)" }}>
                      已达成共识 · 可开始生成
                    </span>
                    {activeGrillMsg.grillRound.summary && (
                      <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                        {activeGrillMsg.grillRound.summary}
                      </span>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      disabled={isGenerating}
                      onClick={() => handleRunDiagnosis("我想补充更多边界细节，请再追问 1~2 个尚未确认的关键问题。", true)}
                      style={{ fontSize: "0.7rem" }}
                    >
                      再追问一轮
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setDismissedGrillMsgId(activeGrillMsg.id)}
                      style={{ fontSize: "0.7rem" }}
                    >
                      暂不生成
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      pill
                      disabled={isGenerating}
                      onClick={() => {
                        const suggested = activeGrillMsg.grillRound?.suggestedSkeleton;
                        if (suggested && suggested.length > 0 && activeSkeletonCategories.length === 0) {
                          setUISettings({
                            aiArchitectSkeletonDraft: formatSkeletonDraftText(suggested),
                            aiArchitectActiveSkeletonId: "",
                          });
                        }
                        setDismissedGrillMsgId(activeGrillMsg.id);
                        handleSendMessage(
                          activeGrillMsg.grillRound?.summary
                            ? `已确认以下共识，请跳过大纲直接生成方案：${activeGrillMsg.grillRound.summary}`
                            : "已确认以上多轮对齐结论，请跳过大纲直接生成方案。",
                          "跳过大纲，直出完整方案",
                          undefined,
                          undefined,
                          false
                        );
                      }}
                      style={{ fontSize: "0.72rem" }}
                    >
                      直出完整方案
                    </Button>
                    <Button
                      variant="solid"
                      size="xs"
                      pill
                      disabled={isGenerating}
                      onClick={() => {
                        const suggested = activeGrillMsg.grillRound?.suggestedSkeleton;
                        if (suggested && suggested.length > 0 && activeSkeletonCategories.length === 0) {
                          setUISettings({
                            aiArchitectSkeletonDraft: formatSkeletonDraftText(suggested),
                            aiArchitectActiveSkeletonId: "",
                          });
                        }
                        setDismissedGrillMsgId(activeGrillMsg.id);
                        handleSendMessage(
                          activeGrillMsg.grillRound?.summary
                            ? `已确认以下共识，请先生成分类大纲：${activeGrillMsg.grillRound.summary}`
                            : "已确认以上多轮对齐结论，请先生成分类大纲。",
                          "按共识先生成大纲",
                          undefined,
                          undefined,
                          true
                        );
                      }}
                      style={{ fontSize: "0.72rem" }}
                    >
                      先生成大纲
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.45rem", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.76rem", fontWeight: 600 }}>
                      第 {activeGrillMsg.grillRound.round} / {MAX_ARCHITECT_GRILL_ROUNDS} 轮诊断反问
                      {activeGrillMsg.grillRound.round >= 2 ? " · 信息已基本对齐，可随时生成" : "（点击选项快选，或点复制图标填入输入框微调）"}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                      {activeGrillMsg.grillRound.round >= 2 && (
                        <Button
                          variant="solid"
                          size="xs"
                          pill
                          disabled={isGenerating}
                          onClick={() => {
                            setDismissedGrillMsgId(activeGrillMsg.id);
                            handleSendMessage(
                              "按目前已对齐的信息先生成分类大纲。",
                              "按当前共识先生成大纲",
                              undefined,
                              undefined,
                              true
                            );
                          }}
                          style={{ fontSize: "0.7rem", minHeight: "auto", padding: "0.18rem 0.6rem" }}
                        >
                          按当前共识先出大纲
                        </Button>
                      )}
                      <Button
                        variant="subtle"
                        size="xs"
                        pill
                        disabled={isGenerating}
                        onClick={() => {
                          const recLines = (activeGrillMsg.grillRound?.questions || []).map((q) => {
                            const rec = q.options.find((o) => o.isRecommended) || q.options[0];
                            return rec?.answerText || `${q.id}: 是`;
                          });
                          handleRunDiagnosis(recLines.join("\n"));
                        }}
                        style={{ fontSize: "0.7rem", minHeight: "auto", padding: "0.18rem 0.55rem" }}
                      >
                        全部采纳推荐
                      </Button>
                      {Object.values(selectedGrillOptions).some(Boolean) && (
                        <Button
                          variant="solid"
                          size="xs"
                          pill
                          disabled={isGenerating}
                          onClick={() => {
                            const lines = (activeGrillMsg.grillRound?.questions || [])
                              .map((q) => {
                                const pickedId = selectedGrillOptions[q.id];
                                const opt = q.options.find((o) => o.id === pickedId);
                                return opt?.answerText || "";
                              })
                              .filter(Boolean);
                            if (lines.length > 0) {
                              handleRunDiagnosis(lines.join("\n"));
                            }
                          }}
                          style={{ fontSize: "0.7rem", minHeight: "auto", padding: "0.18rem 0.55rem" }}
                        >
                          提交已选 ({Object.values(selectedGrillOptions).filter(Boolean).length})
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="xs"
                        pill
                        disabled={isGenerating}
                        onClick={() => {
                          setDismissedGrillMsgId(activeGrillMsg.id);
                          handleSendMessage(
                            "结束继续反问，请直接按目前对齐的上下文开始生成。",
                            "结束反问，直接生成"
                          );
                        }}
                        style={{ fontSize: "0.7rem", minHeight: "auto", padding: "0.18rem 0.5rem", color: "var(--text-muted)" }}
                      >
                        结束反问，直接生成
                      </Button>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                    {activeGrillMsg.grillRound.questions.map((q) => (
                      <div
                        key={q.id}
                        style={{
                          padding: "0.45rem 0.6rem",
                          borderRadius: "0.65rem",
                          backgroundColor: "var(--bg-subtle)",
                          border: "1px solid var(--border-subtle)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.35rem",
                        }}
                      >
                        <div style={{ fontSize: "0.74rem", fontWeight: 600, color: "var(--text-main)" }}>
                          {q.id} · {q.title}
                          <span style={{ fontWeight: 400, color: "var(--text-muted)", marginLeft: "0.35rem" }}>
                            {q.question}
                          </span>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                          {q.options.map((opt) => {
                            const isSelected = selectedGrillOptions[q.id] === opt.id;
                            return (
                              <div
                                key={opt.id}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.25rem",
                                  borderRadius: "9999px",
                                  border: isSelected ? "1px solid var(--accent)" : "1px solid var(--border-card)",
                                  backgroundColor: isSelected ? "var(--accent-subtle)" : "var(--bg-surface)",
                                  padding: "0.18rem 0.35rem 0.18rem 0.55rem",
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedGrillOptions((prev) => ({
                                      ...prev,
                                      [q.id]: prev[q.id] === opt.id ? "" : opt.id,
                                    }))
                                  }
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    padding: 0,
                                    cursor: "pointer",
                                    fontSize: "0.72rem",
                                    color: isSelected ? "var(--accent-text)" : "var(--text-main)",
                                    fontWeight: isSelected ? 600 : 400,
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.25rem",
                                  }}
                                >
                                  <span>{opt.label}</span>
                                  {opt.isRecommended && (
                                    <span style={{ fontSize: "0.64rem", color: "var(--accent-text)", opacity: 0.9 }}>
                                      推荐
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  title="复制到下方输入框以便编辑微调"
                                  aria-label={`复制 ${opt.label} 到输入框`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    appendAnswerToInput(opt.answerText);
                                  }}
                                  style={{
                                    border: "none",
                                    background: "transparent",
                                    padding: "0.12rem",
                                    cursor: "pointer",
                                    color: "var(--text-muted)",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    borderRadius: "9999px",
                                  }}
                                >
                                  <Copy size={11} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeRefineScheme && !isGenerating && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.4rem",
                flexWrap: "wrap",
                padding: "0 0.35rem",
              }}
            >
              <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", marginRight: "0.15rem" }}>
                微调目标：{activeRefineScheme.scheme.name}
              </span>
              {[
                {
                  label: "精简大类",
                  prompt: "请精简当前方案：合并相近的小分类，把顶层分类数量压到更简洁清晰（优先合并 ≤2 个微簇的分类），只输出 1 句改动说明 + 修订后的方案 JSON。",
                },
                {
                  label: "收敛杂项",
                  prompt: "请收敛当前方案中的过碎杂项分类，将主题不够明确的散页归入相近大类或单一「待确认」分组，保持整体结构整洁。",
                },
                {
                  label: "原地整理",
                  prompt: "请按更保守的原地整理方式微调当前方案：尽量保留原有面板边界，减少跨面板迁移。",
                },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => {
                    tweakTarget.current = {
                      messageId: activeRefineScheme.messageId,
                      schemeId: activeRefineScheme.scheme.id,
                    };
                    setSelectedTweakTarget({
                      messageId: activeRefineScheme.messageId,
                      schemeId: activeRefineScheme.scheme.id,
                    });
                    handleSendMessage(chip.prompt, `微调：${chip.label}`, activeRefineScheme.scheme);
                  }}
                  style={{
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-card)",
                    color: "var(--text-muted)",
                    fontSize: "0.69rem",
                    padding: "2px 9px",
                    borderRadius: "9999px",
                    cursor: "pointer",
                    transition: "all 0.12s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = "var(--accent-border)";
                    e.currentTarget.style.color = "var(--accent-text)";
                    e.currentTarget.style.backgroundColor = "var(--accent-subtle)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = "var(--border-subtle)";
                    e.currentTarget.style.color = "var(--text-muted)";
                    e.currentTarget.style.backgroundColor = "var(--bg-card)";
                  }}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}

          <div
            className="sr-ai-composer-shell"
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: "0.5rem",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1.5rem",
              padding: "0.5rem 0.65rem 0.5rem 0.7rem",
              boxShadow: "var(--shadow-sm)",
            }}
          >
            <Popover.Root
              open={composerControlsOpen}
              onOpenChange={(d) => setComposerControlsOpen(d.open)}
              positioning={{ placement: "top-start", gutter: 8 }}
              lazyMount
              unmountOnExit
            >
              <Popover.Trigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  disabled={!rawSnapshot}
                  title="本次会话范围与快捷工具"
                  aria-label="本次会话范围与快捷工具"
                  style={{
                    width: "30px",
                    height: "30px",
                    padding: 0,
                    position: "relative",
                    color: excludedPanelIds.length > 0 ? "var(--accent-text)" : "var(--text-muted)",
                    flexShrink: 0,
                  }}
                >
                  <SlidersHorizontal size={15} />
                  {excludedPanelIds.length > 0 && (
                    <span
                      style={{
                        position: "absolute",
                        top: 4,
                        right: 4,
                        width: 6,
                        height: 6,
                        borderRadius: "9999px",
                        backgroundColor: "var(--accent-solid)",
                      }}
                    />
                  )}
                </Button>
              </Popover.Trigger>
              <Popover.Positioner>
                <Popover.Content
                  style={{
                    width: "320px",
                    maxWidth: "88vw",
                    padding: "0.75rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.6rem",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                      <span style={{ fontSize: "0.71rem", color: "var(--text-muted)" }}>思考强度</span>
                      <SegmentGroup
                        size="sm"
                        ariaLabel="思考强度"
                        value={aiCallSettings.reasoningEffort || "auto"}
                        onChange={(val) => setAICallSettings({ reasoningEffort: val })}
                        options={THINKING_EFFORT_OPTIONS}
                      />
                    </div>
                    <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", lineHeight: 1.4 }}>
                      与设置 → 调用参数与限制同步，影响全部 AI 调用
                    </span>
                  </div>

                  {clusterReport && clusterReport.activePanels.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                      <span style={{ fontSize: "0.71rem", color: "var(--text-muted)" }}>
                        作用范围（点击锁定排除面板）
                      </span>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                        {clusterReport.activePanels.map((p) => {
                          const isLocked = excludedPanelIds.includes(p.id);
                          return (
                            <Button
                              key={p.id}
                              variant={isLocked ? "outline" : "subtle"}
                              size="xs"
                              pill
                              aria-pressed={isLocked}
                              onClick={() => toggleExcludedPanel(p.id)}
                              style={{
                                gap: "0.25rem",
                                padding: "0.18rem 0.5rem",
                                minHeight: "auto",
                                fontSize: "0.7rem",
                                textDecoration: isLocked ? "line-through" : "none",
                                opacity: isLocked ? 0.72 : 1,
                              }}
                            >
                              {isLocked ? <Lock size={10} /> : <Unlock size={10} />}
                              <span>{p.name}</span>
                              <span style={{ opacity: 0.75 }}>{p.count}</span>
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem", flexWrap: "wrap", borderTop: "1px solid var(--border-subtle)", paddingTop: "0.5rem" }}>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      disabled={isGenerating}
                      onClick={() => {
                        setComposerControlsOpen(false);
                        handleInstantLocalSchemes();
                      }}
                      style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}
                    >
                      <Zap size={12} style={{ color: "var(--accent)" }} />
                      <span>离线快速方案 (0 Token)</span>
                    </Button>
                  </div>
                </Popover.Content>
              </Popover.Positioner>
            </Popover.Root>

            <textarea
              className="sr-ai-composer-input"
              ref={textareaRef}
              rows={1}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (shouldSubmitOnEnter(e)) {
                  e.preventDefault();
                  handleSendMessage();
                }
              }}
              placeholder={composerPlaceholder}
              disabled={isGenerating || !rawSnapshot}
              style={{
                flex: 1,
                backgroundColor: "transparent",
                border: "none",
                outline: "none",
                resize: "none",
                overflowY: "auto",
                fontSize: "0.875rem",
                color: "var(--text-main)",
                lineHeight: 1.45,
                maxHeight: "150px",
                fontFamily: "inherit",
                padding: "4px 0",
              }}
            />

            <Button
              type="button"
              variant={isGenerating ? "outline" : inputPrompt.trim() ? "solid" : "ghost"}
              size="sm"
              pill
              onClick={() => {
                if (isGenerating) {
                  if (activeChatSessionId) {
                    abortAiGeneration(activeChatSessionId);
                  }
                } else {
                  handleSendMessage();
                }
              }}
              disabled={!isGenerating && (!rawSnapshot || !inputPrompt.trim())}
              title={isGenerating ? "停止生成" : "发送"}
              aria-label={isGenerating ? "停止生成" : "发送"}
              style={{
                width: "32px",
                height: "32px",
                minWidth: "32px",
                padding: 0,
                borderRadius: "50%",
                backgroundColor: isGenerating
                  ? "var(--danger-subtle)"
                  : inputPrompt.trim()
                    ? "var(--accent-solid)"
                    : "var(--bg-subtle)",
                color: isGenerating
                  ? "var(--danger)"
                  : inputPrompt.trim()
                    ? "var(--accent-fg, #ffffff)"
                    : "var(--text-muted)",
                border: isGenerating ? "1px solid var(--danger-border)" : "none",
                flexShrink: 0,
              }}
            >
              {isGenerating ? <Square size={12} fill="currentColor" /> : <ArrowUp size={16} />}
            </Button>
          </div>
        </div>
      </div>

      {/* Micro-Cluster Inspector Hop-up */}
      {clusterReport && (
        <MicroClusterInspectorModal
          open={clusterInspectorOpen}
          onClose={() => setClusterInspectorOpen(false)}
          clusterReport={clusterReport}
          effectiveClusterReport={effectiveClusterReport}
          tabById={tabById}
          granularity={granularity}
          onChangeGranularity={setGranularity}
          isCustomClusterPolicy={isCustomClusterPolicy}
          onOpenClusterSettings={() => setClusterSettingsModalOpen(true)}
          refineNames={architectRefineNames}
          manualNames={architectManualNames}
          excludedClusterIds={architectExcludedClusterIds}
          onRenameCluster={(clusterId, name) =>
            setArchitectManualNames((prev) => new Map(prev).set(clusterId, name))
          }
          onToggleExcludeCluster={(clusterId) =>
            setArchitectExcludedClusterIds((prev) =>
              prev.includes(clusterId)
                ? prev.filter((id) => id !== clusterId)
                : [...prev, clusterId]
            )
          }
          onResetOverrides={() => {
            setArchitectRefineNames(new Map());
            setArchitectManualNames(new Map());
            setArchitectExcludedClusterIds([]);
            toast.info("已还原为本地微簇默认状态");
          }}
          isRefining={isRefiningArchitectClusters}
          refineDisabled={
            !refineCandidates(effectiveClusterReport || clusterReport, {
              includeTailClusters: Boolean(uiSettings.refineIncludeTailClusters),
            }).length
          }
          onRunAIRefine={() => void handleRunArchitectClusterRefine(effectiveClusterReport || clusterReport)}
        />
      )}

      {/* Model & Architect Settings Hop-up */}
      <AIModelSettingsHopup
        isOpen={modelSettingsHopupOpen}
        onClose={() => setModelSettingsHopupOpen(false)}
        initialTab={settingsHopupTab}
        granularity={granularity}
        isCustomClusterPolicy={isCustomClusterPolicy}
        onGranularityChange={setGranularity}
        onOpenClusterSettings={() => setClusterSettingsModalOpen(true)}
        clusterReport={effectiveClusterReport || clusterReport}
        allTabs={allTabs}
      />

      <AddProviderModal
        isOpen={addProviderModalOpen}
        onClose={() => setAddProviderModalOpen(false)}
      />

      {/* Unified Micro-Cluster Settings Modal (shared with Process Center) */}
      <ClusterSettingsModal
        open={clusterSettingsModalOpen}
        onClose={() => setClusterSettingsModalOpen(false)}
        policy={clusterPolicy}
        onChangePolicy={setClusterPolicy}
        refineGoal={uiSettings.refineGoal}
        onChangeRefineGoal={(goal) => setUISettings({ refineGoal: goal })}
        refineIncludeTitles={uiSettings.refineIncludeTitles}
        onChangeRefineIncludeTitles={(checked) => setUISettings({ refineIncludeTitles: checked })}
        refineIncludeTailClusters={Boolean(uiSettings.refineIncludeTailClusters)}
        onChangeRefineIncludeTailClusters={(checked) => setUISettings({ refineIncludeTailClusters: checked })}
        refineProtectHubDomains={uiSettings.refineProtectHubDomains ?? true}
        onChangeRefineProtectHubDomains={(checked) => setUISettings({ refineProtectHubDomains: checked })}
        refineDefaultSyncTags={uiSettings.refineDefaultSyncTags ?? true}
        onChangeRefineDefaultSyncTags={(checked) => setUISettings({ refineDefaultSyncTags: checked })}
        clusterCoupling={aiTaggingConfig?.clusterCoupling ?? true}
        onChangeClusterCoupling={(checked) => setAITaggingConfig({ clusterCoupling: checked })}
        clusterReport={clusterReport ?? null}
        multiTabClustersCount={
          clusterReport?.clusters.filter(
            (c) => c.tabCount >= clusterPolicy.minClusterSize && c.cohesionReason !== "tail_misc"
          ).length || 0
        }
        refineCount={
          clusterReport
            ? refineCandidates(clusterReport, {
                includeTailClusters: Boolean(uiSettings.refineIncludeTailClusters),
              }).length
            : 0
        }
        tailTabCount={
          clusterReport?.clusters
            .filter((c) => c.cohesionReason === "tail_misc")
            .reduce((sum, c) => sum + c.tabCount, 0) || 0
        }
        tailReport={inspectorTailReport}
        tailSelectionId={tailSelection?.id ?? null}
        onToggleTailSelection={(id) =>
          setTailSelection(
            inspectorTailReport && tailSelection?.id === id
              ? null
              : clusterReport
                ? { parent: clusterReport, id }
                : null
          )
        }
        isRefiningClusters={isRefiningArchitectClusters}
        onRefineTailCluster={(report) => void handleRunArchitectClusterRefine(report)}
      />

      {/* Optional Drag-and-Drop Blueprint Canvas Modal */}
      <BlueprintCanvasModal
        isOpen={Boolean(blueprintTarget)}
        scheme={blueprintTarget?.scheme || null}
        clusterReport={blueprintTarget?.report}
        onClose={() => setBlueprintTarget(null)}
        onSave={(updated) => {
          if (blueprintTarget) {
            updateSchemeInChat(blueprintTarget.messageId, updated, undefined, blueprintTarget.sessionId);
          }
        }}
        onApply={(updated) => {
          if (blueprintTarget) {
            updateSchemeInChat(blueprintTarget.messageId, updated, undefined, blueprintTarget.sessionId);
          }
          handleApplyScheme(updated, blueprintTarget?.report, blueprintTarget?.snapshotFingerprint);
        }}
      />
    </div>
  );
}
