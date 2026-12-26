"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { computeSnapshotDiff } from "@/services/diffEngine";
import { localMicroClusters, clusterSnapshotTabs } from "@/services/tabClusterEngine";
import { checkAICallLimits } from "@/services/aiService";
import {
  evaluateClusterTagProfile,
  extractRefinePriors,
  inspectTailCluster,
  isHighPurityClusterForTagInheritance,
  refineCandidates,
  refineMapping,
  refineMicroClustersWithAI,
  RefinePlan,
  selectRefineTabs,
} from "@/services/aiClusterRefineService";
import { buildArchitectTagSignals } from "@/services/aiArchitectTagAdapter";
import {
  buildClassificationFromTabTags,
  countUntaggedEligibleTabs,
} from "@/services/aiTaggingService";
import { toast } from "@/store/useFeedbackStore";
import { PanelDiffResult, SideberySnapshot } from "@/types/sidebery";
import {
  CLUSTER_POLICY_PRESETS,
  ClusterGranularity,
  ClusterCompressionReport,
  ClusterPolicy,
  applyGranularityPreset,
  matchClusterPolicyPreset,
  normalizeClusterPolicy,
} from "@/types/ai";
import { DiffHopupModal } from "./DiffHopupModal";
import { DiffSettingsModal } from "./DiffSettingsModal";
import { ClusterSettingsModal } from "./ClusterSettingsModal";
import { MicroClusterInspectorModal } from "./MicroClusterInspectorModal";
import { flattenTabTree } from "@/services/snapshotParser";
import { getDuplicateUrlSet } from "@/services/treeOperations";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentGroup } from "@/components/ui/segment-group";
import { ProcessBentoView } from "./ProcessBentoView";
import {
  applyClusterOverrides,
  buildLocalClusterOverrides,
  reconcileClusterOverrides,
  type ClusterOverrides,
} from "@/services/clusterOverrides";
import {
  buildProcessScopeKey,
  getSnapshotPanelIds,
  resolveProcessScope,
} from "@/services/processScope";
import {
  buildRefineFingerprint,
  buildTagGroupingPhase1Report,
  buildTagGroupingRefineOptions,
  isInspectorRefineResultCurrent,
  isRefineSessionValid,
  planSyncAndTagRemaining,
  type RefineSessionFingerprint,
} from "@/services/processRefineSession";
import { resolvePipelineRunAction, type ClusterMode } from "@/services/processPipelinePlan";
import {
  Trash2,
  FolderPlus,
  Bot,
  AlertCircle,
  Sparkles,
  Globe,
  Settings,
  Layers,
  CheckCircle2,
  ArrowRight,
  Workflow,
  X,
  Play,
  Check,
  Undo2,
  Tag,
} from "lucide-react";

type PipelinePresetId = "cleanup" | "full" | "quick";

interface PipelineStepState {
  enableDedup: boolean;
  enableRules: boolean;
  enableDomainMerge: boolean;
  enableLocalCluster: boolean;
  enableAI: boolean;
}

const GRANULARITY_LABELS: Record<ClusterGranularity, string> = {
  coarse: "粗略",
  balanced: "均衡",
  fine: "细致",
};

interface RefineSession {
  steps?: PipelineStepState;
  cachedAssignments?: Map<string, string>;
  base: SideberySnapshot;
  scopeKey: string;
  fingerprint: RefineSessionFingerprint;
  report: ClusterCompressionReport;
  plan: RefinePlan;
}

function readLiveScopeKey() {
  const { processScope, selectedProcessPanelIds } = useConfigStore.getState();
  const { rawSnapshot, activePanelId } = useSnapshotStore.getState();
  const resolved = resolveProcessScope({
    processScope,
    selectedPanelIds: selectedProcessPanelIds,
    activePanelId,
    availablePanelIds: getSnapshotPanelIds(rawSnapshot),
  });
  return buildProcessScopeKey(resolved);
}

export function ProcessPage() {
  const {
    rawSnapshot,
    rootNodes,
    activePanelId,
    applySnapshotUpdate,
    aiProcessedCache,
    setAiProcessedCache,
    aiTabTags,
    mergeAiTabTags,
    aiTaggingTask,
    startGlobalAiTagging,
    undoStack,
    undo,
  } = useSnapshotStore();
  const {
    rulesSettings,
    domainMergeConfig,
    processScope,
    selectedProcessPanelIds,
    setSelectedProcessPanelIds,
    exemptPinned,
    exemptInternalPages,
    preserveSubtrees,
    setCrossPanelMerge,
    setCreateGroupTabs,
    setActivePage,
    uiSettings, setUISettings,
    aiTaggingConfig,
    setAITaggingConfig,
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
  } = useConfigStore();
  const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;
  const createGroupTabs = rulesSettings.createGroupTabs ?? true;
  const isRunningTagGroup = aiTaggingTask.isRunning;

  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [pageSettingsOpen, setPageSettingsOpen] = useState(false);
  const [pipelineModalOpen, setPipelineModalOpen] = useState(false);
  const [clusterMode, setClusterMode] = useState<ClusterMode>("local");
  const [isRefiningClusters, setIsRefiningClusters] = useState(false);
  const [refineSession, setRefineSession] = useState<RefineSession | null>(null);
  const [acceptedMerges, setAcceptedMerges] = useState<number[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [clusterSettings, setClusterSettings] = useState<"local" | "ai" | null>(null);
  const [clusterInspectorOpen, setClusterInspectorOpen] = useState(false);
  const [processRefineNames, setProcessRefineNames] = useState<Map<string, string>>(() => new Map());
  const [processManualNames, setProcessManualNames] = useState<Map<string, string>>(() => new Map());
  const [processExcludedClusterIds, setProcessExcludedClusterIds] = useState<string[]>([]);
  const [nameEdits, setNameEdits] = useState(new Map<string, string>());
  const [syncTagsOnRefineApply, setSyncTagsOnRefineApply] = useState(true);
  const [tailSelection, setTailSelection] = useState<{ parent: ClusterCompressionReport; id: string } | null>(null);
  const [appliedNotification, setAppliedNotification] = useState<string | null>(null);
  const inspectorRefineControllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      inspectorRefineControllerRef.current?.abort();
      inspectorRefineControllerRef.current = null;
    };
  }, []);
  const clusterPolicy = useMemo(
    () => normalizeClusterPolicy(uiSettings.clusterPolicy),
    [uiSettings.clusterPolicy]
  );
  const matchedClusterPreset = matchClusterPolicyPreset(clusterPolicy);
  const clusterGranularity: ClusterGranularity =
    matchedClusterPreset === "custom" ? "balanced" : matchedClusterPreset;
  const isCustomClusterPolicy = matchedClusterPreset === "custom";
  const setClusterGranularity = (g: ClusterGranularity) => {
    setUISettings({ clusterPolicy: applyGranularityPreset(clusterPolicy, g) });
  };
  const setClusterPolicy = (next: ClusterPolicy) => {
    setUISettings({ clusterPolicy: normalizeClusterPolicy(next) });
  };
  const includeTailInRefine = Boolean(uiSettings.refineIncludeTailClusters);
  const protectHubDomains = uiSettings.refineProtectHubDomains ?? true;
  const defaultSyncTagsOnRefine = uiSettings.refineDefaultSyncTags ?? true;
  const [activePresetId, setActivePresetId] = useState<PipelinePresetId | null>("cleanup");

  const [pipeline, setPipeline] = useState<PipelineStepState>({
    enableDedup: true,
    enableRules: true,
    enableDomainMerge: false,
    enableLocalCluster: true,
    enableAI: false,
  });

  const [lastExecutedOptions, setLastExecutedOptions] =
    useState<PipelineStepState>(pipeline);

  const [diffResults, setDiffResults] = useState<{
    panelDiffs: PanelDiffResult[];
    newSnapshot: SideberySnapshot | null;
    totalDeduped: number;
    totalGroupsCreated: number;
  }>({
    panelDiffs: [],
    newSnapshot: null,
    totalDeduped: 0,
    totalGroupsCreated: 0,
  });

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );

  const duplicateUrlSet = useMemo(() => getDuplicateUrlSet(allTabs), [allTabs]);
  const totalDuplicateTabs = useMemo(
    () =>
      allTabs.filter(
        (t) => duplicateUrlSet.has((t.url || "").replace(/#.*$/, "").trim()) && !t.pinned
      ).length,
    [allTabs, duplicateUrlSet]
  );

  const availablePanelIds = useMemo(() => getSnapshotPanelIds(rawSnapshot), [rawSnapshot]);
  const resolvedScope = useMemo(
    () =>
      resolveProcessScope({
        processScope,
        selectedPanelIds: selectedProcessPanelIds,
        activePanelId,
        availablePanelIds,
      }),
    [processScope, selectedProcessPanelIds, activePanelId, availablePanelIds]
  );
  const scopeKey = useMemo(() => buildProcessScopeKey(resolvedScope), [resolvedScope]);
  const scopedTabs = useMemo(
    () =>
      selectRefineTabs(
        allTabs,
        resolvedScope.processScope,
        resolvedScope.currentActivePanelId,
        resolvedScope.selectedPanelIds
      ),
    [allTabs, resolvedScope]
  );
  const tabById = useMemo(
    () => new Map(allTabs.map((t) => [String(t.id), t])),
    [allTabs]
  );
  // Drop stale selected panel ids left over from a previous snapshot.
  useEffect(() => {
    if (!rawSnapshot) return;
    const next = resolvedScope.selectedPanelIds;
    const unchanged =
      next.length === selectedProcessPanelIds.length &&
      next.every((id, index) => id === selectedProcessPanelIds[index]);
    if (!unchanged) setSelectedProcessPanelIds(next);
  }, [rawSnapshot, resolvedScope.selectedPanelIds, selectedProcessPanelIds, setSelectedProcessPanelIds]);

  const couplingEnabled = aiTaggingConfig?.clusterCoupling ?? true;
  const architectTagSignals = useMemo(
    () => buildArchitectTagSignals(scopedTabs, aiTabTags, aiTaggingConfig, { enabled: true }),
    [scopedTabs, aiTabTags, aiTaggingConfig]
  );
  const effectiveTopicTags = couplingEnabled ? architectTagSignals.topicTagsByTab : undefined;
  const clusterReport = useMemo(() => rawSnapshot && scopedTabs.length
    ? clusterSnapshotTabs(scopedTabs, rawSnapshot.panels, clusterGranularity, effectiveTopicTags, clusterPolicy) : null,
    [rawSnapshot, scopedTabs, clusterGranularity, effectiveTopicTags, clusterPolicy]);
  const clusterOverrides = useMemo<ClusterOverrides>(
    () => ({
      refineNames: processRefineNames,
      manualNames: processManualNames,
      excludedClusterIds: processExcludedClusterIds,
    }),
    [processRefineNames, processManualNames, processExcludedClusterIds]
  );
  const overrideContextRef = useRef<{
    snapshot: SideberySnapshot | null;
    scopeKey: string;
    report: ClusterCompressionReport | null;
  } | null>(null);
  useEffect(() => {
    const previous = overrideContextRef.current;
    const next = { snapshot: rawSnapshot, scopeKey, report: clusterReport };
    if (!previous) {
      overrideContextRef.current = next;
      return;
    }
    const reconciled = reconcileClusterOverrides({
      previous,
      next,
      overrides: {
        refineNames: processRefineNames,
        manualNames: processManualNames,
        excludedClusterIds: processExcludedClusterIds,
      },
    });
    setProcessRefineNames(reconciled.refineNames);
    setProcessManualNames(reconciled.manualNames);
    setProcessExcludedClusterIds(reconciled.excludedClusterIds);
    if (
      previous.snapshot !== rawSnapshot ||
      previous.scopeKey !== scopeKey ||
      previous.report !== clusterReport
    ) {
      setTailSelection(null);
    }
    overrideContextRef.current = next;
    // Reconcile only when the derived report/base changes, not on override edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterReport, rawSnapshot, scopeKey]);
  const effectiveClusterReport = useMemo<ClusterCompressionReport | null>(
    () => applyClusterOverrides(clusterReport, clusterOverrides),
    [clusterReport, clusterOverrides]
  );
  const tailReport = useMemo(() => {
    if (!tailSelection || !effectiveClusterReport) return null;
    const stillPresent = effectiveClusterReport.clusters.some(
      (c) => c.id === tailSelection.id && c.cohesionReason === "tail_misc"
    );
    return stillPresent
      ? inspectTailCluster(effectiveClusterReport, tailSelection.id, scopedTabs, rawSnapshot?.panels, effectiveTopicTags)
      : null;
  }, [effectiveClusterReport, tailSelection, scopedTabs, rawSnapshot, effectiveTopicTags]);
  const refinePriors = useMemo(() => {
    if (!refineSession) return null;
    return extractRefinePriors(
      refineSession.report,
      refineSession.plan,
      acceptedMerges,
      nameEdits,
      {
        topicTagsByTab: effectiveTopicTags,
        existingTabTags: aiTabTags,
        taggingConfig: aiTaggingConfig,
        tabs: scopedTabs,
        protectHubDomains,
      }
    );
  }, [refineSession, acceptedMerges, nameEdits, effectiveTopicTags, aiTabTags, aiTaggingConfig, scopedTabs, protectHubDomains]);

  if (!rawSnapshot) {
    return (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          color: "var(--text-main)",
        }}
      >
        <div className="sr-page-toolbar"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0.55rem 1.25rem",
            minHeight: "50px",
            backgroundColor: "var(--bg-surface)",
            borderBottom: "1px solid var(--border-subtle)",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
            <SidebarDrawerTrigger />
            <h1 style={{ fontSize: "1.05rem", fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>
              处理中心
            </h1>
          </div>
        </div>

        <EmptyState
          icon={<AlertCircle size={36} color="var(--text-muted)" />}
          title="暂无快照数据"
          style={{ flex: 1 }}
          action={
            <Button variant="solid" size="sm" pill onClick={() => setActivePage("workbench")}>
              前往工作台导入
            </Button>
          }
        />
      </div>
    );
  }

  const totalTabs = allTabs.length;
  const activeRulesCount = rulesSettings.rules.filter((r) => r.enabled).length;
  const multiTabClustersCount =
    (effectiveClusterReport && localMicroClusters(effectiveClusterReport))?.filter(
      (c) => c.tabCount >= clusterPolicy.minClusterSize && c.cohesionReason !== "tail_misc"
    ).length || 0;
  const tailTabCount =
    effectiveClusterReport?.clusters
      .filter((c) => c.cohesionReason === "tail_misc")
      .reduce((sum, c) => sum + c.tabCount, 0) || 0;

  const panelsList = rawSnapshot.panels
    ? Object.entries(rawSnapshot.panels).map(([id, p]) => ({ id, name: p.name || id }))
    : [];

  const scopeLabel =
    processScope === "current"
      ? `当前面板${resolvedScope.currentActivePanelId && rawSnapshot.panels?.[resolvedScope.currentActivePanelId]?.name ? ` (${rawSnapshot.panels[resolvedScope.currentActivePanelId].name})` : ""}`
      : processScope === "selected"
        ? `已选 ${resolvedScope.selectedPanelIds.length} 面板`
        : "全部面板";
  const scopedTabCount = scopedTabs.length;
  const scopeEmpty = resolvedScope.isEmpty || scopedTabCount === 0;
  const refineCount = effectiveClusterReport
    ? refineCandidates(effectiveClusterReport, { includeTailClusters: includeTailInRefine }).length
    : 0;

  const runDiffComputation = (
    options: PipelineStepState,
    granularityOverride?: ClusterGranularity
  ) => {
    if (scopeEmpty) return;
    setRefineSession(null);
    setLastExecutedOptions(options);
    const currentConfig = useConfigStore.getState();
    const currentAiCache = useSnapshotStore.getState().aiProcessedCache;

    const aiMap =
      options.enableAI && currentAiCache?.classificationMap
        ? new Map(Object.entries(currentAiCache.classificationMap))
        : undefined;
    const aiCats = options.enableAI ? currentAiCache?.categoryNames : undefined;
    const localOverrides = buildLocalClusterOverrides(clusterReport, clusterOverrides);

    const result = computeSnapshotDiff(
      rawSnapshot,
      {
        enableDedup: options.enableDedup,
        enableRules: options.enableRules,
        enableDomainMerge: options.enableDomainMerge,
        domainMergeConfig: currentConfig.domainMergeConfig,
        enableLocalCluster: options.enableLocalCluster,
        clusterGranularity: granularityOverride ?? clusterGranularity,
        clusterPolicy: granularityOverride
          ? applyGranularityPreset(clusterPolicy, granularityOverride)
          : clusterPolicy,
        ...localOverrides,
        enableAICategorize: options.enableAI,
        aiClassificationMap: aiMap,
        aiCategoryNames: aiCats,
        scope: resolvedScope.processScope,
        targetPanelIds: resolvedScope.selectedPanelIds,
        currentActivePanelId: resolvedScope.currentActivePanelId ?? undefined,
        exemptPinned: currentConfig.exemptPinned,
        exemptInternalPages: currentConfig.exemptInternalPages,
        preserveSubtrees: currentConfig.preserveSubtrees,
        crossPanelMerge: currentConfig.rulesSettings.crossPanelMerge ?? true,
        createGroupTabs: currentConfig.rulesSettings.createGroupTabs ?? true,
        dedupKeepStrategy: currentConfig.uiSettings?.dedupKeepStrategy ?? "first",
        autoCleanEmptyGroups: currentConfig.uiSettings?.autoCleanEmptyGroups ?? false,
      },
      currentConfig.rulesSettings
    );

    setDiffResults(result);
    setDiffModalOpen(true);
  };

  const handleRunAIClusterRefine = async (report: ClusterCompressionReport | null, steps?: PipelineStepState) => {
    if (!rawSnapshot || isRefiningClusters || !effectiveClusterReport || !report || !refineCandidates(report, { includeTailClusters: includeTailInRefine }).length) return;
    const scopeKey = readLiveScopeKey();
    const currentConfig = useConfigStore.getState();
    const limitCheck = checkAICallLimits(currentConfig.aiCallSettings, currentConfig.aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "已触发 AI 调用限制");
      return;
    }

    setIsRefiningClusters(true);
    try {

      let usageRecorded = false;
      const plan = await refineMicroClustersWithAI(
        { ...currentConfig.aiConfig, callSettings: currentConfig.aiCallSettings },
        report,
        currentConfig.uiSettings,
        {
          topicTagsByTab: effectiveTopicTags,
          includeTailClusters: includeTailInRefine,
          customSystemPrompt: currentConfig.aiPrompts?.clusterRefinePrompt,
          onUsage: (u) => {
            usageRecorded = true;
            currentConfig.recordAIUsage(u);
          },
        }
      );
      if (!usageRecorded) {
        currentConfig.recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }

      if (useSnapshotStore.getState().rawSnapshot !== rawSnapshot || readLiveScopeKey() !== scopeKey) {
        toast.warning("快照或处理范围已变化，请重新精炼");
        return;
      }
      const cachedAssignments = steps?.enableAI && aiProcessedCache
        ? new Map(Object.entries(aiProcessedCache.classificationMap || {}).filter(([, name]) => aiProcessedCache.categoryNames.includes(name))) : undefined;
      const fingerprint = buildRefineFingerprint({
        baseSnapshot: rawSnapshot,
        scopeKey,
        granularity: clusterGranularity,
        tabIds: scopedTabs.map((t) => t.id),
      });
      setRefineSession({ base: rawSnapshot, scopeKey, fingerprint, report, plan, steps, cachedAssignments });
      setAcceptedMerges([]);
      setNameEdits(new Map());
      setSyncTagsOnRefineApply(
        Boolean(currentConfig.aiTaggingConfig?.clusterCoupling ?? true) &&
          (currentConfig.uiSettings.refineDefaultSyncTags ?? true)
      );
      setDiffModalOpen(false);
      setClusterSettings(null);
      setReviewOpen(true);
    } catch (err: any) {
      toast.error(`AI 微簇精炼失败: ${err?.message || "请求异常"}`);
    } finally {
      setIsRefiningClusters(false);
    }
  };

  const validSession = (session: RefineSession) => {
    const liveSnapshot = useSnapshotStore.getState().rawSnapshot;
    const currentFingerprint = liveSnapshot
      ? buildRefineFingerprint({
          baseSnapshot: liveSnapshot,
          scopeKey: readLiveScopeKey(),
          granularity: clusterGranularity,
          tabIds: scopedTabs.map((t) => t.id),
        })
      : null;
    if (currentFingerprint && isRefineSessionValid(session.fingerprint, currentFingerprint)) return true;
    toast.warning("快照、范围或粒度已变化，请重新精炼");
    setReviewOpen(false);
    setDiffModalOpen(false);
    setRefineSession(null);
    return false;
  };

  const cancelInspectorAIRefine = () => {
    inspectorRefineControllerRef.current?.abort();
  };

  const previewRefinement = () => {
      if (!refineSession || !validSession(refineSession)) return;
      const { classificationMap, labels } = refineMapping(refineSession.report, refineSession.plan, acceptedMerges, nameEdits);
      const movableCategories = new Set(acceptedMerges.map(index => `merge:${index}`));
      // The final architect step fills only tabs not claimed by the reviewed micro-clusters.
      for (const [id, name] of refineSession.cachedAssignments || []) {
        if (classificationMap.has(id)) continue;
        const key = `architect:${name}`;
        labels.set(key, name);
        classificationMap.set(id, key);
        movableCategories.add(key);
      }
      const currentConfig = useConfigStore.getState();

      const result = computeSnapshotDiff(
        rawSnapshot,
        {
          enableDedup: !!refineSession.steps?.enableDedup,
          enableRules: !!refineSession.steps?.enableRules,
          enableDomainMerge: !!refineSession.steps?.enableDomainMerge,
          domainMergeConfig: currentConfig.domainMergeConfig,
          enableLocalCluster: false,
          clusterGranularity,
          enableAICategorize: true,
          aiClassificationMap: classificationMap,
          aiCategoryNames: [...labels.keys()],
          aiCategoryLabels: labels,
          aiCrossPanelCategories: movableCategories,
          scope: resolvedScope.processScope,
          targetPanelIds: resolvedScope.selectedPanelIds,
          currentActivePanelId: resolvedScope.currentActivePanelId ?? undefined,
          exemptPinned: currentConfig.exemptPinned,
          exemptInternalPages: currentConfig.exemptInternalPages,
          preserveSubtrees: currentConfig.preserveSubtrees,
          crossPanelMerge: currentConfig.rulesSettings.crossPanelMerge ?? true,
          createGroupTabs: currentConfig.rulesSettings.createGroupTabs ?? true,
          dedupKeepStrategy: currentConfig.uiSettings?.dedupKeepStrategy ?? "first",
          autoCleanEmptyGroups: currentConfig.uiSettings?.autoCleanEmptyGroups ?? false,
        },
        currentConfig.rulesSettings
      );

      setLastExecutedOptions({
        enableDedup: false,
        enableRules: false,
        enableDomainMerge: false,
        enableLocalCluster: false,
        enableAI: true,
      });
      setDiffResults(result);
      setReviewOpen(false);
      setDiffModalOpen(true);
  };

  const handleConfirmApply = () => {
    if (scopeEmpty) return;
    if (refineSession && !validSession(refineSession)) return;
    if (diffResults.newSnapshot) {
      const tagPatch =
        refineSession &&
        syncTagsOnRefineApply &&
        couplingEnabled &&
        refinePriors &&
        refinePriors.directTaggedTabCount > 0
          ? refinePriors.directTagPatch
          : null;
      applySnapshotUpdate(diffResults.newSnapshot, "执行处理中心变更", tagPatch);
      // COR(70): once applied, the cached AI scheme must not be re-applied to
      // the already reorganized snapshot.
      if (refineSession || lastExecutedOptions?.enableAI) {
        setAiProcessedCache(null);
      }
      setRefineSession(null);
      setDiffModalOpen(false);
      setAppliedNotification(
        tagPatch
          ? `已应用处理变更，并同步 ${Object.keys(tagPatch).length} 页微簇标签`
          : "已应用处理变更至快照"
      );
    }
  };

  const handleSyncAndTagRemaining = async () => {
    if (!refineSession || !validSession(refineSession) || !refinePriors || isRunningTagGroup) return;

    const directTagPatch =
      refinePriors.directTaggedTabCount > 0 ? refinePriors.directTagPatch : null;
    const workingTags = {
      ...(useSnapshotStore.getState().aiTabTags || {}),
      ...(directTagPatch || {}),
    };
    const remainingCount = countUntaggedEligibleTabs(scopedTabs, aiTaggingConfig, workingTags);
    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    const decision = planSyncAndTagRemaining({
      directTagPatch,
      directTaggedTabCount: refinePriors.directTaggedTabCount,
      remainingCount,
      limitOk: limitCheck.ok,
      limitReason: limitCheck.reason,
    });

    if (decision.kind === "noop") {
      toast.success(
        refinePriors.directTaggedTabCount > 0
          ? `当前范围无剩余未标页面；${refinePriors.directTaggedTabCount} 页高纯度簇标签将在应用变更时同步`
          : "当前范围所有符合条件的标签页均已打标"
      );
      return;
    }
    if (decision.kind === "blocked") {
      toast.warning(decision.message);
      return;
    }
    if (useSnapshotStore.getState().aiTaggingTask.isRunning) return;

    // Only write the direct cluster tags after all early-cancel checks pass.
    if (decision.directTagPatch) {
      mergeAiTabTags(decision.directTagPatch);
    }
    if (refinePriors.directTaggedTabCount > 0) {
      toast.info(
        `已直写 ${refinePriors.directTaggedTabCount} 页高纯度簇标签，开始补标剩余 ${decision.remainingCount} 页…`
      );
    }

    try {
      const res = await startGlobalAiTagging({
        tabs: scopedTabs,
        aiConfig: { ...aiConfig, callSettings: aiCallSettings },
        taggingConfig: aiTaggingConfig,
        incremental: true,
        mode: "incremental",
        source: "process",
        clusterReport: refineSession.report,
        anchorVocabulary: refinePriors.anchorVocabulary,
        clusterHintsByTabId: refinePriors.clusterHintsByTabId,
        onUsage: (u) => recordAIUsage(u),
      });
      if (!res) return;
      const verifyNote =
        res.correctedTabsCount && res.correctedTabsCount > 0
          ? `（自检修正 ${res.correctedTabsCount} 页）`
          : "";
      if (res.failedBatches > 0 || res.uncoveredTabs > 0) {
        toast.warning(
          `长尾补标完成（新增 ${res.taggedCount} 页，${res.failedBatches} 批失败 / ${res.uncoveredTabs} 页未覆盖）${verifyNote}`
        );
      } else {
        toast.success(
          refinePriors.directTaggedTabCount > 0
            ? `双相协同完成：簇直写 ${refinePriors.directTaggedTabCount} 页 + AI 补标 ${res.taggedCount} 页${verifyNote}`
            : `已完成剩余 ${res.taggedCount} 页定向打标${verifyNote}`
        );
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        toast.info("已中止 AI 补标");
      } else {
        toast.error(`AI 补标失败: ${err?.message || "请求异常"}`);
      }
    }
  };

  const handleRunAITagGrouping = async () => {
    if (!rawSnapshot || scopeEmpty || isRunningTagGroup || isRefiningClusters) return;
    const originSnapshot = rawSnapshot;
    const originScopeKey = readLiveScopeKey();
    const isStaleRun = () =>
      useSnapshotStore.getState().rawSnapshot !== originSnapshot ||
      readLiveScopeKey() !== originScopeKey;
    const targetTabs = scopedTabs;
    let tagsMap = aiTabTags || {};
    if (Object.keys(tagsMap).length === 0) {
      const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
      if (!limitCheck.ok) {
        toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
        return;
      }
      try {
        let phase1Report: ClusterCompressionReport | null = null;
        let anchorVocabulary: string[] | undefined;
        let clusterHintsByTabId: Record<string, string> | undefined;
        let directWriteCount = 0;

        const fullClusterReport = buildTagGroupingPhase1Report({
          tabs: targetTabs,
          panels: originSnapshot.panels,
          granularity: clusterGranularity,
          couplingEnabled,
          topicTagsByTab: effectiveTopicTags,
          clusterPolicy,
        });
        const refineOptions = buildTagGroupingRefineOptions({
          topicTagsByTab: effectiveTopicTags,
          includeTailClusters: includeTailInRefine,
          protectHubDomains,
        });
        if (fullClusterReport && refineCandidates(fullClusterReport).length > 0) {
          setIsRefiningClusters(true);
          try {
            let usageRecorded = false;
            const plan = await refineMicroClustersWithAI(
              { ...aiConfig, callSettings: aiCallSettings },
              fullClusterReport,
              uiSettings,
              {
                ...refineOptions,
                customSystemPrompt: useConfigStore.getState().aiPrompts?.clusterRefinePrompt,
                onUsage: (u) => {
                  usageRecorded = true;
                  recordAIUsage(u);
                },
              }
            );
            if (!usageRecorded) {
              recordAIUsage({ promptTokens: 0, completionTokens: 0 });
            }
            if (isStaleRun()) {
              toast.warning("快照或处理范围已变化，已放弃本次 AI 打标建组结果");
              return;
            }
            const priors = extractRefinePriors(fullClusterReport, plan, [], undefined, {
              ...refineOptions,
              existingTabTags: tagsMap,
              taggingConfig: aiTaggingConfig,
              tabs: targetTabs,
            });
            phase1Report = fullClusterReport;
            anchorVocabulary = priors.anchorVocabulary;
            clusterHintsByTabId = priors.clusterHintsByTabId;
            if (priors.directTaggedTabCount > 0) {
              mergeAiTabTags(priors.directTagPatch);
              tagsMap = { ...tagsMap, ...priors.directTagPatch };
              directWriteCount = priors.directTaggedTabCount;
            }
          } catch (phase1Err: any) {
            if (phase1Err?.name === "AbortError") throw phase1Err;
            // Fallback gracefully to direct per-tab batch tagging if cluster refine fails
          } finally {
            setIsRefiningClusters(false);
          }
        }

        if (isStaleRun()) {
          toast.warning("快照或处理范围已变化，已放弃本次 AI 打标建组结果");
          return;
        }

        const remainingEligible = countUntaggedEligibleTabs(targetTabs, aiTaggingConfig, tagsMap);
        if (remainingEligible > 0 || Object.keys(tagsMap).length === 0) {
          const res = await startGlobalAiTagging({
            tabs: targetTabs,
            aiConfig: { ...aiConfig, callSettings: aiCallSettings },
            taggingConfig: aiTaggingConfig,
            incremental: directWriteCount > 0,
            mode: directWriteCount > 0 ? "incremental" : "full",
            source: "process",
            clusterReport: phase1Report,
            anchorVocabulary,
            clusterHintsByTabId,
            onUsage: (u) => recordAIUsage(u),
          });
          if (isStaleRun()) {
            toast.warning("快照或处理范围已变化，已放弃本次 AI 打标建组结果");
            return;
          }
          if (!res && directWriteCount === 0) return;
          tagsMap = useSnapshotStore.getState().aiTabTags || res?.tabTags || tagsMap;
          if (res && (res.failedBatches > 0 || res.uncoveredTabs > 0)) {
            toast.warning(
              `部分页面未打标（${res.failedBatches} 批失败 / ${res.uncoveredTabs} 页未覆盖）`
            );
          }
        } else if (directWriteCount > 0) {
          toast.success(`高纯度微簇已直写 ${directWriteCount} 页标签，跳过逐页打标`);
        }

        if (Object.keys(tagsMap).length === 0) {
          toast.warning("AI 未返回有效标签结果");
          return;
        }
      } catch (err: any) {
        if (err?.name === "AbortError") {
          toast.info("已中止 AI 打标");
        } else {
          toast.error(`AI 打标失败: ${err?.message || "请求异常"}`);
        }
        return;
      }
    }

    const { classificationMap, categoryNames } = buildClassificationFromTabTags(
      targetTabs,
      tagsMap,
      aiTaggingConfig
    );
    if (categoryNames.length === 0) {
      toast.warning("当前没有可用于建组的标签");
      return;
    }

    const currentConfig = useConfigStore.getState();
    const resolvedPanelId = resolvedScope.currentActivePanelId ?? undefined;

    if (isStaleRun()) {
      toast.warning("快照或处理范围已变化，已放弃本次 AI 打标建组结果");
      return;
    }

    setRefineSession(null);
    const result = computeSnapshotDiff(
      originSnapshot,
      {
        enableDedup: false,
        enableRules: false,
        enableDomainMerge: false,
        domainMergeConfig: currentConfig.domainMergeConfig,
        enableLocalCluster: false,
        enableAICategorize: true,
        aiClassificationMap: classificationMap,
        aiCategoryNames: categoryNames,
        scope: resolvedScope.processScope,
        targetPanelIds: resolvedScope.selectedPanelIds,
        currentActivePanelId: resolvedPanelId,
        exemptPinned: currentConfig.exemptPinned,
        exemptInternalPages: currentConfig.exemptInternalPages,
        preserveSubtrees: currentConfig.preserveSubtrees,
        crossPanelMerge: currentConfig.rulesSettings.crossPanelMerge ?? true,
        createGroupTabs: currentConfig.rulesSettings.createGroupTabs ?? true,
        dedupKeepStrategy: currentConfig.uiSettings?.dedupKeepStrategy ?? "first",
        autoCleanEmptyGroups: currentConfig.uiSettings?.autoCleanEmptyGroups ?? false,
      },
      currentConfig.rulesSettings
    );
    setDiffResults(result);
    setDiffModalOpen(true);
  };

  const toggleStep = (key: keyof PipelineStepState) => {
    setActivePresetId(null);
    setPipeline((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const pipelinePresets: Array<{
    id: PipelinePresetId;
    title: string;
    subtitle: string;
    steps: PipelineStepState;
  }> = [
    {
      id: "cleanup",
      title: "一键大扫除",
      subtitle: "去重 + 规则分组 + 本地微簇",
      steps: {
        enableDedup: true,
        enableRules: true,
        enableDomainMerge: false,
        enableLocalCluster: true,
        enableAI: false,
      },
    },
    {
      id: "full",
      title: "全量整理",
      subtitle: "去重 + 规则 + 同域名 + 微簇",
      steps: {
        enableDedup: true,
        enableRules: true,
        enableDomainMerge: true,
        enableLocalCluster: true,
        enableAI: false,
      },
    },
    {
      id: "quick",
      title: "快速清理",
      subtitle: "仅执行 URL 去重 + 微簇聚拢",
      steps: {
        enableDedup: true,
        enableRules: false,
        enableDomainMerge: false,
        enableLocalCluster: true,
        enableAI: false,
      },
    },
  ];

  const selectPipelinePreset = (presetId: PipelinePresetId) => {
    const found = pipelinePresets.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(presetId);
    setClusterMode("local");
    setPipeline(found.steps);
  };

  const activeStepsCount = Object.values(pipeline).filter(Boolean).length;
  const refineUnavailable = isRefiningClusters || !refineCount || scopeEmpty;
  const handleClusterModeChange = (mode: ClusterMode) => {
    setClusterMode(mode);
    setActivePresetId(null);
  };
  const runPipeline = (steps: PipelineStepState) => {
    if (scopeEmpty) return;
    if (resolvePipelineRunAction(steps, clusterMode) === "ai-refine") {
      if (refineUnavailable) return;
      void handleRunAIClusterRefine(effectiveClusterReport, steps);
    } else {
      runDiffComputation(steps);
    }
    setPipelineModalOpen(false);
  };

  const pipelineRows: Array<{
    key: keyof PipelineStepState;
    order: number;
    title: string;
    description: string;
    icon: React.ReactNode;
    badge: React.ReactNode;
    disabled?: boolean;
    extraControl?: React.ReactNode;
  }> = [
    {
      key: "enableDedup",
      order: 1,
      title: "URL 去重",
      description: "保持原有树形结构不变，安全清理重复打开的相同页面。",
      icon: <Trash2 size={16} />,
      badge:
        totalDuplicateTabs > 0 ? (
          <Badge
            variant="subtle"
            size="sm"
            style={{ backgroundColor: "var(--danger-subtle)", color: "var(--danger)" }}
          >
            {totalDuplicateTabs} 重复
          </Badge>
        ) : (
          <Badge variant="subtle" size="sm" style={{ color: "var(--success)" }}>
            无重复
          </Badge>
        ),
    },
    {
      key: "enableRules",
      order: 2,
      title: "规则分组",
      description: "按照已启用的分类规则，将匹配的标签自动归组或移入目标面板。",
      icon: <FolderPlus size={16} />,
      badge: (
        <Badge variant="subtle" size="sm">
          {activeRulesCount} 条启用
        </Badge>
      ),
    },
    {
      key: "enableDomainMerge",
      order: 3,
      title: "同域名合并",
      description: "把同一主域名下的散落标签页聚合成折叠组，减少根目录杂乱。",
      icon: <Globe size={16} />,
      badge: (
        <Badge variant="subtle" size="sm">
          阈值 ≥{domainMergeConfig.minThreshold || 2}
        </Badge>
      ),
    },
    {
      key: "enableLocalCluster",
      order: 4,
      title: "本地微簇聚拢",
      description: "无需消耗 AI Token，按域名与标题相似度在本地智能聚类。",
      icon: <Layers size={16} />,
      badge: (
        <Badge
          variant="subtle"
          size="sm"
          style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" }}
        >
          {multiTabClustersCount} 组 · 0 Token
        </Badge>
      ),
      extraControl: (
        <div onClick={(e) => e.stopPropagation()}>
          <SegmentGroup
            value={clusterGranularity}
            onChange={setClusterGranularity}
            options={(["coarse", "balanced", "fine"] as ClusterGranularity[]).map(
              (g) => ({ value: g, label: GRANULARITY_LABELS[g] })
            )}
            size="sm"
            ariaLabel="本地微簇粒度"
          />
        </div>
      ),
    },
    {
      key: "enableAI",
      order: 5,
      title: "AI 方案映射",
      description: aiProcessedCache
        ? "将 AI 架构师生成的分类方案预览并合并至当前工作台。"
        : "尚无 AI 分类缓存，前往 AI 架构师生成方案后可在此一键落地。",
      icon: <Bot size={16} />,
      disabled: !aiProcessedCache,
      badge: aiProcessedCache ? (
        <Badge
          variant="subtle"
          size="sm"
          style={{ backgroundColor: "var(--success-subtle)", color: "var(--success)" }}
        >
          {aiProcessedCache.categoryNames?.length || 0} 分类缓存
        </Badge>
      ) : (
        <Badge variant="subtle" size="sm" style={{ color: "var(--text-muted)" }}>
          无缓存
        </Badge>
      ),
      extraControl: !aiProcessedCache ? (
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={(e) => {
            e.stopPropagation();
            setActivePage("ai");
          }}
          style={{ fontSize: "var(--font-caption)", color: "var(--accent-text)" }}
        >
          <span>AI 架构师</span>
          <ArrowRight size={11} />
        </Button>
      ) : undefined,
    },
  ];

  return (
    <div
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: "var(--text-main)",
      }}
    >
      {/* Unified Top Navbar for Process Center */}
      <div className="sr-page-toolbar"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.55rem 1.25rem",
          minHeight: "50px",
          backgroundColor: "var(--bg-surface)",
          borderBottom: "1px solid var(--border-subtle)",
          flexShrink: 0,
          flexWrap: "wrap",
          gap: "0.6rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
          <SidebarDrawerTrigger />
          <h1 style={{ fontSize: "1.05rem", fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>
            处理中心
          </h1>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <Button
            variant="outline"
            size="xs"
            pill
            onClick={() => setPipelineModalOpen(true)}
            title="打开组合流水线与预设方案"
          >
            <Workflow size={13} />
            <span>流水线</span>
          </Button>

          <Button
            variant="outline"
            size="xs"
            pill
            onClick={() => setPageSettingsOpen(true)}
            title="点击更改作用范围与处理策略"
          >
            <span>范围：{scopeLabel} · {scopedTabCount.toLocaleString()} 项</span>
          </Button>

          {undoStack.length > 0 && (
            <Button
              variant="outline"
              size="xs"
              pill
              onClick={undo}
              title={`撤销上一步修改 (${undoStack.length})`}
            >
              <Undo2 size={12} />
              <span>撤销</span>
            </Button>
          )}

          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => setPageSettingsOpen(true)}
            title="处理范围与策略设置"
            style={{ color: "var(--text-muted)", padding: "0.35rem" }}
          >
            <Settings size={15} />
          </Button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        <div
          style={{
            padding: "1.25rem 2rem 3rem",
            maxWidth: "1060px",
            margin: "0 auto",
          }}
        >
          {appliedNotification && (
            <div
              className="sr-popover-in"
              style={{
                padding: "0.6rem 1rem",
                borderRadius: "0.75rem",
                backgroundColor: "var(--success-subtle)",
                border: "1px solid var(--success-border)",
                marginBottom: "1rem",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.82rem" }}>
                <CheckCircle2 size={15} style={{ color: "var(--success)" }} />
                <span>{appliedNotification}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                <Button variant="solid" size="xs" pill onClick={() => setActivePage("workbench")}>
                  查看工作台
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => setAppliedNotification(null)}
                  aria-label="关闭提示"
                  title="关闭提示"
                  style={{ padding: "4px" }}
                >
                  <X size={13} aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          <ProcessBentoView
            totalTabs={totalTabs}
            totalDuplicateTabs={totalDuplicateTabs}
            activeRulesCount={activeRulesCount}
            multiTabClustersCount={multiTabClustersCount}
            domainMinThreshold={domainMergeConfig.minThreshold || 2}
            scopeLabel={scopeLabel}
            crossPanelMerge={crossPanelMerge}
            onToggleCrossPanelMerge={() => setCrossPanelMerge(!crossPanelMerge)}
            createGroupTabs={createGroupTabs}
            onToggleCreateGroupTabs={() => setCreateGroupTabs(!createGroupTabs)}
            clusterMode={clusterMode}
            onChangeClusterMode={handleClusterModeChange}
            clusterGranularity={clusterGranularity}
            isCustomClusterPolicy={isCustomClusterPolicy}
            onChangeClusterGranularity={setClusterGranularity}
            refineCount={refineCount}
            refineUnavailable={refineUnavailable}
            scopeEmpty={scopeEmpty}
            isRefiningClusters={isRefiningClusters}
            onOpenClusterSettings={(tab) => setClusterSettings(tab)}
            onOpenClusterInspector={() => setClusterInspectorOpen(true)}
            onRunClusterAction={() => {
              if (scopeEmpty) return;
              if (clusterMode === "ai") {
                void handleRunAIClusterRefine(effectiveClusterReport);
              } else {
                runDiffComputation({
                  enableDedup: false,
                  enableRules: false,
                  enableDomainMerge: false,
                  enableLocalCluster: true,
                  enableAI: false,
                });
              }
            }}
            onRunDedup={() =>
              runDiffComputation({
                enableDedup: true,
                enableRules: false,
                enableDomainMerge: false,
                enableLocalCluster: false,
                enableAI: false,
              })
            }
            onRunRules={() =>
              runDiffComputation({
                enableDedup: false,
                enableRules: true,
                enableDomainMerge: false,
                enableLocalCluster: false,
                enableAI: false,
              })
            }
            onRunDomainMerge={() =>
              runDiffComputation({
                enableDedup: false,
                enableRules: false,
                enableDomainMerge: true,
                enableLocalCluster: false,
                enableAI: false,
              })
            }
            onRunAIMap={() =>
              runDiffComputation({
                enableDedup: false,
                enableRules: false,
                enableDomainMerge: false,
                enableLocalCluster: false,
                enableAI: true,
              })
            }
            onGoToArchitect={() => setActivePage("ai")}
            onGoToWorkbench={() => setActivePage("workbench")}
            onGoToRules={() => setActivePage("rules")}
            undoCount={undoStack.length}
            hasAICache={!!aiProcessedCache}
            aiCacheCategoryCount={aiProcessedCache?.categoryNames?.length || 0}
            aiTaggingEnabled={!!aiTaggingConfig?.enabled}
            aiTaggingCoupled={couplingEnabled}
            aiTaggingVerify={!!aiTaggingConfig?.verifyLowConfidenceTags}
            aiTaggedPageCount={Object.keys(aiTabTags || {}).length}
            isRunningTagGroup={isRunningTagGroup}
            aiTaggingPhase={aiTaggingTask.phase || ""}
            onRunTagGroup={() => void handleRunAITagGrouping()}
            hasSnapshot={!!rawSnapshot}
            presets={pipelinePresets}
            onRunPreset={(preset) => runPipeline(preset.steps)}
            onOpenPipelineModal={() => setPipelineModalOpen(true)}
          />

      {/* Pipeline Hop-up Modal (Top Presets + 5-Step Checklist) */}
      <Dialog.Root open={pipelineModalOpen} onOpenChange={(open) => !open && setPipelineModalOpen(false)}>
        <Dialog.Backdrop style={{ zIndex: 110 }} />
        <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
          <Dialog.Content
            style={{
              maxWidth: "700px",
              width: "94vw",
              maxHeight: "88vh",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: "0.85rem 1.2rem",
                borderBottom: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.75rem",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Workflow size={16} style={{ color: "var(--accent)" }} />
                <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                  自定义整理流水线
                </Dialog.Title>
                <Badge variant="subtle" size="sm" style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" }}>
                  已选 {activeStepsCount} 步
                </Badge>
              </div>

              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => setPipelineModalOpen(false)}
                  style={{ color: "var(--text-muted)", padding: "4px" }}
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            {/* Modal Body */}
            <div style={{ flex: 1, overflowY: "auto", padding: "1rem 1.2rem", display: "flex", flexDirection: "column", gap: "0.9rem" }}>
              {/* Top Preset Pipeline Cards */}
              <div className="sr-cq">
                <div className="sr-grid-3" style={{ gap: "0.6rem" }}>
                  {pipelinePresets.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectPipelinePreset(preset.id)}
                      style={{
                        padding: "0.65rem 0.8rem",
                        borderRadius: "0.75rem",
                        border: "1.5px solid",
                        borderColor: selected ? "var(--accent-solid)" : "var(--border-subtle)",
                        backgroundColor: selected ? "var(--accent-subtle)" : "var(--bg-surface)",
                        textAlign: "left",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                        transition: "all 0.12s ease",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                        <span style={{ fontSize: "0.82rem", fontWeight: 600, color: selected ? "var(--accent-text)" : "var(--text-main)" }}>
                          {preset.title}
                        </span>
                        {selected && <Check size={12} style={{ color: "var(--accent)" }} />}
                      </div>
                      <span style={{ fontSize: "var(--font-caption)", color: "var(--text-muted)" }}>
                        {preset.subtitle}
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>

              {/* 5-Step Checklist (Same layout as screenshot) */}
              <div
                style={{
                  borderRadius: "0.85rem",
                  border: "1px solid var(--border-card)",
                  backgroundColor: "var(--bg-surface)",
                  overflow: "hidden",
                }}
              >
                {pipelineRows.map((row, idx) => {
                  const isChecked = pipeline[row.key] && !row.disabled;
                  return (
                    <div
                      key={row.key}
                      onClick={() => !row.disabled && toggleStep(row.key)}
                      style={{
                        padding: "0.8rem 1.05rem",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: "0.75rem",
                        borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                        backgroundColor: isChecked ? "var(--bg-card)" : "transparent",
                        opacity: row.disabled ? 0.55 : 1,
                        cursor: row.disabled ? "default" : "pointer",
                        transition: "background-color 0.12s ease",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", minWidth: 0, flexWrap: "wrap" }}>
                        <Checkbox
                          checked={isChecked}
                          disabled={row.disabled}
                          onChange={() => toggleStep(row.key)}
                          ariaLabel={`${row.key === "enableLocalCluster" ? "微簇处理" : row.title}已${isChecked ? "选中" : "取消"}`}
                          size="md"
                          onClick={(e) => e.stopPropagation()}
                          style={{ flexShrink: 0 }}
                        />

                        <span
                          style={{
                            fontSize: "var(--font-caption)",
                            fontFamily: "monospace",
                            color: "var(--text-muted)",
                            width: "14px",
                          }}
                        >
                          0{row.order}
                        </span>

                        <span
                          style={{
                            width: "28px",
                            height: "28px",
                            borderRadius: "9999px",
                            backgroundColor: isChecked ? "var(--accent-subtle)" : "var(--bg-subtle)",
                            color: isChecked ? "var(--accent)" : "var(--text-muted)",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                            transition: "background-color 0.15s ease, color 0.15s ease",
                          }}
                        >
                          {row.icon}
                        </span>

                        <span style={{ fontWeight: 600, fontSize: "0.88rem", color: "var(--text-main)" }}>
                          {row.key === "enableLocalCluster" ? "微簇处理" : row.title}
                        </span>

                        {row.key === "enableLocalCluster" && clusterMode === "ai" ? <Badge variant="subtle" size="sm">发送 {refineCount} 个摘要</Badge> : row.badge}
                      </div>

                      <div
                        style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {row.key === "enableLocalCluster" && (
                          <SwitchRow
                            variant="inline"
                            fontSize="0.78rem"
                            label="启用AI"
                            checked={clusterMode === "ai"}
                            onChange={(checked) => {
                              const nextMode = checked ? "ai" : "local";
                              handleClusterModeChange(nextMode);
                              setPipeline((prev) => ({ ...prev, enableLocalCluster: true }));
                            }}
                          />
                        )}
                        {row.extraControl}

                        {row.key === "enableLocalCluster" && (
                          <Button
                            title={clusterMode === "ai" ? "微簇精炼设置" : "本地微簇设置"}
                            aria-haspopup="dialog"
                            variant="ghost"
                            style={{ width: 32, height: 32, padding: 0 }}
                            onClick={() => setClusterSettings(clusterMode === "ai" ? "ai" : "local")}
                          >
                            <Settings size={15} />
                          </Button>
                        )}

                        {!row.disabled && (
                          <Button
                            variant="ghost"
                            size="xs"
                            pill
                            onClick={() => {
                              runPipeline({
                                enableDedup: row.key === "enableDedup",
                                enableRules: row.key === "enableRules",
                                enableDomainMerge: row.key === "enableDomainMerge",
                                enableLocalCluster: row.key === "enableLocalCluster",
                                enableAI: row.key === "enableAI",
                              });
                            }}
                            disabled={scopeEmpty || (row.key === "enableLocalCluster" && clusterMode === "ai" && refineUnavailable)}
                            style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}
                          >
                            单独预览
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Footer */}
            <div
              style={{
                padding: "0.8rem 1.2rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "0.75rem",
              }}
            >
              <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                已选 {activeStepsCount} 步 · {crossPanelMerge ? "跨面板聚合" : "单面板内"} ·{" "}
                {createGroupTabs ? "原生折叠组" : "虚拟标题组"}
              </span>

              <Button
                variant="solid"
                size="sm"
                pill
                disabled={scopeEmpty || activeStepsCount === 0 || (pipeline.enableLocalCluster && clusterMode === "ai" && refineUnavailable)}
                onClick={() => runPipeline(pipeline)}
                style={{
                  backgroundColor: "var(--accent-solid)",
                  color: "var(--accent-fg)",
                  fontWeight: 600,
                }}
              >
                <Play size={13} />
                <span>预览自定义流水线 (DIFF)</span>
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>

      {/* Micro-Cluster Inspector Modal (shared with AI Architect) */}
      {clusterReport && (
        <MicroClusterInspectorModal
          open={clusterInspectorOpen}
          onClose={() => setClusterInspectorOpen(false)}
          clusterReport={clusterReport}
          effectiveClusterReport={effectiveClusterReport}
          tabById={tabById}
          granularity={clusterGranularity}
          onChangeGranularity={setClusterGranularity}
          isCustomClusterPolicy={isCustomClusterPolicy}
          onOpenClusterSettings={() => setClusterSettings("local")}
          refineNames={processRefineNames}
          manualNames={processManualNames}
          excludedClusterIds={processExcludedClusterIds}
          onRenameCluster={(clusterId, name) =>
            setProcessManualNames((prev) => new Map(prev).set(clusterId, name))
          }
          onToggleExcludeCluster={(clusterId) =>
            setProcessExcludedClusterIds((prev) =>
              prev.includes(clusterId)
                ? prev.filter((id) => id !== clusterId)
                : [...prev, clusterId]
            )
          }
          onResetOverrides={() => {
            setProcessRefineNames(new Map());
            setProcessManualNames(new Map());
            setProcessExcludedClusterIds([]);
            toast.info("已还原为本地微簇默认状态");
          }}
          isRefining={isRefiningClusters}
          refineDisabled={refineUnavailable}
          onRunAIRefine={() => {
            if (!effectiveClusterReport || isRefiningClusters || refineUnavailable) return;
            const currentConfig = useConfigStore.getState();
            const limitCheck = checkAICallLimits(currentConfig.aiCallSettings, currentConfig.aiUsageStats);
            if (!limitCheck.ok) {
              toast.warning(limitCheck.reason || "已触发 AI 调用限制");
              return;
            }
            const originSnapshot = useSnapshotStore.getState().rawSnapshot;
            if (!originSnapshot) return;
            const originScopeKey = readLiveScopeKey();
            const originGranularity = clusterGranularity;
            const originTabIds = scopedTabs.map((t) => t.id);
            const fingerprint = buildRefineFingerprint({
              baseSnapshot: originSnapshot,
              scopeKey: originScopeKey,
              granularity: originGranularity,
              tabIds: originTabIds,
            });
            const controller = new AbortController();
            inspectorRefineControllerRef.current?.abort();
            inspectorRefineControllerRef.current = controller;
            setIsRefiningClusters(true);
            void (async () => {
              try {
                let usageRecorded = false;
                const plan = await refineMicroClustersWithAI(
                  { ...currentConfig.aiConfig, callSettings: currentConfig.aiCallSettings },
                  effectiveClusterReport,
                  currentConfig.uiSettings,
                  {
                    topicTagsByTab: effectiveTopicTags,
                    includeTailClusters: includeTailInRefine,
                    customSystemPrompt: currentConfig.aiPrompts?.clusterRefinePrompt,
                    signal: controller.signal,
                    onUsage: (u) => {
                      usageRecorded = true;
                      currentConfig.recordAIUsage(u);
                    },
                  }
                );
                if (!usageRecorded) {
                  currentConfig.recordAIUsage({ promptTokens: 0, completionTokens: 0 });
                }
                if (controller.signal.aborted) return;
                const liveSnapshot = useSnapshotStore.getState().rawSnapshot;
                const stillCurrent = isInspectorRefineResultCurrent(fingerprint, {
                  baseSnapshot: liveSnapshot,
                  scopeKey: readLiveScopeKey(),
                  granularity: clusterGranularity,
                  tabIds: scopedTabs.map((t) => t.id),
                });
                if (!stillCurrent) {
                  toast.warning("快照、范围或粒度已变化，已放弃本次 AI 精炼结果");
                  return;
                }
                if (plan.names.size > 0) {
                  setProcessRefineNames((prev) => {
                    const next = new Map(prev);
                    for (const [id, name] of plan.names) {
                      next.set(id, name);
                    }
                    return next;
                  });
                  toast.success(`已完成 ${plan.names.size} 个微簇 AI 语义命名`);
                } else {
                  toast.info("AI 未返回可采纳的新命名建议");
                }
              } catch (err: any) {
                if (err?.name === "AbortError") {
                  toast.info("已中止 AI 精炼");
                } else {
                  toast.error(`AI 微簇精炼失败: ${err?.message || "请求异常"}`);
                }
              } finally {
                if (inspectorRefineControllerRef.current === controller) {
                  inspectorRefineControllerRef.current = null;
                  setIsRefiningClusters(false);
                }
              }
            })();
          }}
          onCancelAIRefine={cancelInspectorAIRefine}
        />
      )}

      {/* Unified Micro-Cluster Settings Modal */}
      <ClusterSettingsModal
        open={clusterSettings !== null}
        onClose={() => setClusterSettings(null)}
        policy={clusterPolicy}
        onChangePolicy={setClusterPolicy}
        refineGoal={uiSettings.refineGoal}
        onChangeRefineGoal={(goal) => setUISettings({ refineGoal: goal })}
        refineIncludeTitles={uiSettings.refineIncludeTitles}
        onChangeRefineIncludeTitles={(checked) => setUISettings({ refineIncludeTitles: checked })}
        refineIncludeTailClusters={includeTailInRefine}
        onChangeRefineIncludeTailClusters={(checked) => setUISettings({ refineIncludeTailClusters: checked })}
        refineProtectHubDomains={protectHubDomains}
        onChangeRefineProtectHubDomains={(checked) => setUISettings({ refineProtectHubDomains: checked })}
        refineDefaultSyncTags={defaultSyncTagsOnRefine}
        onChangeRefineDefaultSyncTags={(checked) => setUISettings({ refineDefaultSyncTags: checked })}
        clusterCoupling={couplingEnabled}
        onChangeClusterCoupling={(checked) => setAITaggingConfig({ clusterCoupling: checked })}
        clusterReport={effectiveClusterReport}
        multiTabClustersCount={multiTabClustersCount}
        refineCount={refineCount}
        tailTabCount={tailTabCount}
        tailReport={tailReport}
        tailSelectionId={tailSelection?.id ?? null}
        onToggleTailSelection={(id) =>
          setTailSelection(
            tailReport && tailSelection?.id === id
              ? null
              : effectiveClusterReport
                ? { parent: effectiveClusterReport, id }
                : null
          )
        }
        isRefiningClusters={isRefiningClusters}
        onRefineTailCluster={(report) => void handleRunAIClusterRefine(report)}
      />
      {refineSession && reviewOpen && (
        <Dialog.Root open onOpenChange={(open) => !open && setReviewOpen(false)}>
          <Dialog.Backdrop style={{ zIndex: 110 }} />
          <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
            <Dialog.Content
              style={{
                width: "min(540px, 92vw)",
                maxHeight: "84vh",
                borderRadius: "1rem",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                border: "1px solid var(--border-card)",
                backgroundColor: "var(--bg-card)",
                boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
              }}
            >
              <header
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.65rem",
                  padding: "0.9rem 1.25rem",
                  background: "var(--bg-surface)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: "0.6rem",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                    color: "var(--accent)",
                    flexShrink: 0,
                  }}
                >
                  <Sparkles size={15} />
                </div>
                <Dialog.Title style={{ flex: 1, fontSize: "0.95rem", fontWeight: 700, color: "var(--text-main)", margin: 0 }}>
                  微簇命名与合并建议
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" title="关闭" style={{ width: 28, height: 28, padding: 0 }}>
                    <X size={16} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </header>

              <div style={{ padding: "1.15rem 1.25rem", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1rem" }}>
                <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
                  默认在原面板内按簇建组，同名不会自动合并。
                  {crossPanelMerge ? "勾选的合并可跨面板移动标签。" : "勾选的合并仅在各自面板内生效。"}
                </p>

                <details open style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <summary style={{ cursor: "pointer", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)" }}>
                    {refineSession.plan.names.size} 个命名建议
                  </summary>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", marginTop: "0.55rem" }}>
                    {refineSession.report.clusters
                      .filter((c) => refineSession.plan.names.has(c.id))
                      .map((c) => {
                        const tagProfile = couplingEnabled
                          ? evaluateClusterTagProfile(c, effectiveTopicTags)
                          : null;
                        const isPureCluster =
                          couplingEnabled && isHighPurityClusterForTagInheritance(c, effectiveTopicTags);
                        return (
                          <div
                            key={c.id}
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: "0.4rem",
                              padding: "0.6rem 0.75rem",
                              borderRadius: "0.65rem",
                              backgroundColor: "var(--bg-surface)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                flexWrap: "wrap",
                                gap: "0.5rem",
                              }}
                            >
                              <label style={{ flex: 1, minWidth: "220px", maxWidth: "100%", display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.78rem", color: "var(--text-muted)" }}>
                                <span
                                  style={{
                                    maxWidth: "48%",
                                    minWidth: 0,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                  title={`${c.labelHint} · ${c.tabCount} 项`}
                                >
                                  {c.labelHint} · {c.tabCount} 项 →
                                </span>
                                <Input
                                  size="sm"
                                  aria-label={`${c.labelHint} 的建议名称`}
                                  value={nameEdits.get(c.id) ?? refineSession.plan.names.get(c.id)}
                                  onChange={(e) => {
                                    const value = e.target.value;
                                    setNameEdits((prev) => new Map(prev).set(c.id, value));
                                  }}
                                  style={{
                                    flex: 1,
                                    minWidth: "120px",
                                    padding: "0.3rem 0.55rem",
                                    backgroundColor: "var(--bg-card)",
                                    fontSize: "0.8rem",
                                  }}
                                />
                              </label>
                              <Button
                                size="xs"
                                variant="ghost"
                                disabled={!nameEdits.has(c.id)}
                                onClick={() =>
                                  setNameEdits((prev) => {
                                    const next = new Map(prev);
                                    next.delete(c.id);
                                    return next;
                                  })
                                }
                              >
                                还原 AI 建议
                              </Button>
                            </div>

                            {couplingEnabled && ((tagProfile?.tagsSummary?.length || 0) > 0 || aiTaggingConfig?.enabled) && (
                              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.35rem", fontSize: "0.7rem" }}>
                                {tagProfile?.tagsSummary?.map((entry) => (
                                  <Badge
                                    key={entry}
                                    variant="outline"
                                    size="sm"
                                    style={{ fontSize: "0.68rem", backgroundColor: "var(--bg-card)" }}
                                  >
                                    #{entry}
                                  </Badge>
                                ))}
                                {tagProfile?.tagMixed ? (
                                  <Badge
                                    variant="subtle"
                                    size="sm"
                                    style={{
                                      fontSize: "0.68rem",
                                      backgroundColor: "var(--warning-subtle)",
                                      color: "var(--warning)",
                                    }}
                                  >
                                    多主题混杂 · 建议逐页细标
                                  </Badge>
                                ) : aiTaggingConfig?.enabled ? (
                                  <span style={{ color: "var(--text-muted)" }}>
                                    {isPureCluster ? "高纯度簇 · 可直写主标签" : "多域/门户站 · 宜逐页细标"}
                                  </span>
                                ) : null}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </details>

                {refineSession.plan.merges.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                    <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)" }}>合并建议</span>
                    {refineSession.plan.merges.map((m, i) => (
                      <Checkbox
                        key={i}
                        size="sm"
                        checked={acceptedMerges.includes(i)}
                        onChange={(checked) =>
                          setAcceptedMerges(
                            checked ? [...acceptedMerges, i] : acceptedMerges.filter((n) => n !== i)
                          )
                        }
                        style={{
                          alignItems: "flex-start",
                          gap: "0.6rem",
                          padding: "0.65rem 0.85rem",
                          borderRadius: "var(--radius-control, 8px)",
                          backgroundColor: "var(--bg-surface)",
                          border: "1px solid var(--border-subtle)",
                          fontSize: "0.78rem",
                          width: "100%",
                        }}
                        label={
                          <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                            <span style={{ fontWeight: 600, color: "var(--text-main)" }}>
                              {m.ids.map((id) => `${id} ${nameEdits.get(id) ?? refineSession.plan.names.get(id)}`).join(" + ")} → {m.name}
                            </span>
                            <span style={{ fontSize: "0.73rem", color: "var(--text-muted)" }}>{m.reason}</span>
                          </div>
                        }
                      />
                    ))}
                  </div>
                )}
                {couplingEnabled && refinePriors && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "0.5rem",
                      padding: "0.65rem 0.85rem",
                      borderRadius: "0.65rem",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <Checkbox
                      size="sm"
                      checked={syncTagsOnRefineApply}
                      onChange={setSyncTagsOnRefineApply}
                      label={
                        <span style={{ fontSize: "0.76rem", color: "var(--text-main)" }}>
                          应用变更时同步写入高纯度簇标签（增量不覆盖已有标签）
                        </span>
                      }
                    />
                    <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                      可直写 {refinePriors.directTaggedTabCount} 页 · 待补标 {refinePriors.phase2CandidateCount} 页
                    </span>
                  </div>
                )}
              </div>

              <footer
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  flexWrap: "wrap",
                  gap: "0.55rem",
                  padding: "0.85rem 1.25rem",
                  background: "var(--bg-surface)",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                <Button variant="ghost" size="sm" onClick={() => setReviewOpen(false)}>
                  取消
                </Button>
                {aiTaggingConfig?.enabled && couplingEnabled && refinePriors && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={scopeEmpty || isRunningTagGroup}
                    onClick={() => void handleSyncAndTagRemaining()}
                    title="写入高纯度微簇标签，并增量补标长尾及多主题页面"
                  >
                    {isRunningTagGroup ? "补标中…" : "同步标签并补标长尾"}
                  </Button>
                )}
                <Button
                  variant="solid"
                  size="sm"
                  disabled={scopeEmpty || [...nameEdits.values()].some((name) => !name.trim())}
                  onClick={previewRefinement}
                >
                  预览变更
                </Button>
              </footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Dialog.Root>
      )}
      <DiffHopupModal
        isOpen={diffModalOpen}
        onClose={() => { setDiffModalOpen(false); if (refineSession) setReviewOpen(true); }}
        onConfirm={handleConfirmApply}
        confirmDisabled={scopeEmpty}
        panelDiffs={diffResults.panelDiffs}
        totalDeduped={diffResults.totalDeduped}
        totalGroupsCreated={diffResults.totalGroupsCreated}
        onRecomputeDiff={refineSession ? previewRefinement : () => runDiffComputation(lastExecutedOptions)}
        clusterGranularity={lastExecutedOptions.enableLocalCluster ? clusterGranularity : undefined}
        onChangeClusterGranularity={
          lastExecutedOptions.enableLocalCluster
            ? (g) => {
                setClusterGranularity(g);
                runDiffComputation(lastExecutedOptions, g);
              }
            : undefined
        }
      />

      {/* Settings Modal: mount fresh on every open so drafts never go stale. */}
      {pageSettingsOpen && (
        <DiffSettingsModal
          isOpen
          onClose={() => setPageSettingsOpen(false)}
          activePanelId={activePanelId || undefined}
          panels={panelsList}
        />
      )}
        </div>
      </div>
    </div>
  );
}

export default ProcessPage;
