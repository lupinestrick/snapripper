"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyClusterOverrides,
  reconcileClusterOverrides,
  type ClusterOverrides,
} from "@/services/clusterOverrides";
import {
  extractClusterTagPatch,
  refineCandidates,
  refineMicroClustersWithAI,
  type RefinePlan,
  type RefineProgress,
} from "@/services/aiClusterRefineService";
import { checkAICallLimits } from "@/services/aiService";
import {
  buildRefineFingerprint,
  isInspectorRefineResultCurrent,
  type RefineSessionFingerprint,
} from "@/services/processRefineSession";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { toast } from "@/store/useFeedbackStore";
import type { ClusterCompressionReport, ClusterGranularity } from "@/types/ai";
import type { SideberySnapshot } from "@/types/sidebery";

interface UseClusterRefineControllerOptions {
  rawSnapshot: SideberySnapshot | null;
  scopeKey: string;
  getLiveScopeKey: () => string;
  granularity: ClusterGranularity;
  tabIds: Array<string | number>;
  clusterReport: ClusterCompressionReport | null;
  topicTagsByTab?: Record<string, string[]>;
  includeTailClusters: boolean;
  onReportChange?: () => void;
  defaultSuccessMessage?: (count: number) => string;
}

/**
 * Shared guard + merge + feedback helper for writing high-purity micro-cluster
 * tags to `aiTabTags` without modifying the snapshot tree structure.
 */
export function applyClusterTagPatchWithFeedback(
  directTagPatch: Record<string, string[]>,
  directTaggedTabCount: number
): boolean {
  if (useSnapshotStore.getState().aiTaggingTask.isRunning) {
    toast.warning("AI 批量打标正在运行，请稍后再写入微簇标签");
    return false;
  }
  if (directTaggedTabCount <= 0) {
    toast.info("当前没有可新增写入的高纯度微簇标签（请先运行 AI 精炼或重命名微簇）");
    return false;
  }
  useSnapshotStore.getState().mergeAiTabTags(directTagPatch);
  toast.success(`已写入 ${directTaggedTabCount} 页微簇标签（树结构未改动）`);
  return true;
}

/**
 * Shared micro-cluster override state and streaming AI refine runner used by
 * both ProcessPage and AIPage so progress, abort, and staleness checks stay identical.
 */
export function useClusterRefineController({
  rawSnapshot,
  scopeKey,
  getLiveScopeKey,
  granularity,
  tabIds,
  clusterReport,
  topicTagsByTab,
  includeTailClusters,
  onReportChange,
  defaultSuccessMessage,
}: UseClusterRefineControllerOptions) {
  const [refineNames, setRefineNames] = useState<Map<string, string>>(() => new Map());
  const [manualNames, setManualNames] = useState<Map<string, string>>(() => new Map());
  const [excludedClusterIds, setExcludedClusterIds] = useState<string[]>([]);
  const [isRefining, setIsRefining] = useState(false);
  const [refineProgress, setRefineProgress] = useState<RefineProgress | null>(null);

  const refineControllerRef = useRef<AbortController | null>(null);
  const liveContextRef = useRef({ granularity, tabIds, getLiveScopeKey });
  liveContextRef.current = { granularity, tabIds, getLiveScopeKey };
  const overrideContextRef = useRef<{
    snapshot: SideberySnapshot | null;
    scopeKey: string;
    report: ClusterCompressionReport | null;
  } | null>(null);
  const onReportChangeRef = useRef(onReportChange);
  onReportChangeRef.current = onReportChange;

  useEffect(() => {
    return () => {
      refineControllerRef.current?.abort();
      refineControllerRef.current = null;
    };
  }, []);

  // Reconcile session-only overrides when base snapshot, scope, or derived report changes.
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
      overrides: { refineNames, manualNames, excludedClusterIds },
    });
    setRefineNames(reconciled.refineNames);
    setManualNames(reconciled.manualNames);
    setExcludedClusterIds(reconciled.excludedClusterIds);
    if (
      previous.snapshot !== rawSnapshot ||
      previous.scopeKey !== scopeKey ||
      previous.report !== clusterReport
    ) {
      onReportChangeRef.current?.();
    }
    overrideContextRef.current = next;
    // Reconcile only when the derived report/base changes, not on override edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterReport, rawSnapshot, scopeKey]);

  const overrides = useMemo<ClusterOverrides>(
    () => ({ refineNames, manualNames, excludedClusterIds }),
    [refineNames, manualNames, excludedClusterIds]
  );

  const effectiveClusterReport = useMemo<ClusterCompressionReport | null>(
    () => applyClusterOverrides(clusterReport, overrides),
    [clusterReport, overrides]
  );

  const renameCluster = (clusterId: string, name: string) => {
    setManualNames((prev) => new Map(prev).set(clusterId, name));
  };

  const toggleExcludeCluster = (clusterId: string) => {
    setExcludedClusterIds((prev) =>
      prev.includes(clusterId)
        ? prev.filter((id) => id !== clusterId)
        : [...prev, clusterId]
    );
  };

  const resetOverrides = () => {
    setRefineNames(new Map());
    setManualNames(new Map());
    setExcludedClusterIds([]);
    toast.info("已还原为本地微簇默认状态");
  };

  const cancelRefine = () => {
    refineControllerRef.current?.abort();
  };

  const runRefine = async (
    targetReport: ClusterCompressionReport | null | undefined,
    options?: {
      onPlan?: (
        plan: RefinePlan,
        report: ClusterCompressionReport,
        context: { baseSnapshot: SideberySnapshot; scopeKey: string; fingerprint: RefineSessionFingerprint }
      ) => void;
      abortMessage?: string;
      staleMessage?: string;
    }
  ) => {
    const originSnapshot = useSnapshotStore.getState().rawSnapshot;
    const candidateCount = targetReport
      ? refineCandidates(targetReport, { includeTailClusters }).length
      : 0;
    if (!originSnapshot || !targetReport || isRefining || refineControllerRef.current || !candidateCount) {
      return;
    }

    const currentConfig = useConfigStore.getState();
    const limitCheck = checkAICallLimits(currentConfig.aiCallSettings, currentConfig.aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "已触发 AI 调用限制");
      return;
    }

    const originScopeKey = liveContextRef.current.getLiveScopeKey();
    const fingerprint = buildRefineFingerprint({
      baseSnapshot: originSnapshot,
      scopeKey: originScopeKey,
      granularity: liveContextRef.current.granularity,
      tabIds: liveContextRef.current.tabIds,
    });

    const controller = new AbortController();
    refineControllerRef.current = controller;
    setIsRefining(true);
    setRefineProgress({
      phase: "preparing",
      startedAt: Date.now(),
      reasoningChars: 0,
      contentChars: 0,
      clusterCount: candidateCount,
    });

    try {
      let usageRecorded = false;
      const plan = await refineMicroClustersWithAI(
        { ...currentConfig.aiConfig, callSettings: currentConfig.aiCallSettings },
        targetReport,
        currentConfig.uiSettings,
        {
          topicTagsByTab,
          includeTailClusters,
          customSystemPrompt: currentConfig.aiPrompts?.clusterRefinePrompt,
          signal: controller.signal,
          onProgress: (p) => {
            if (!controller.signal.aborted && refineControllerRef.current === controller) {
              setRefineProgress(p);
            }
          },
          onUsage: (u) => {
            usageRecorded = true;
            currentConfig.recordAIUsage(u);
          },
        }
      );
      if (!usageRecorded) {
        currentConfig.recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }
      if (controller.signal.aborted || refineControllerRef.current !== controller) return;

      const stillCurrent = isInspectorRefineResultCurrent(fingerprint, {
        baseSnapshot: useSnapshotStore.getState().rawSnapshot,
        scopeKey: liveContextRef.current.getLiveScopeKey(),
        granularity: liveContextRef.current.granularity,
        tabIds: liveContextRef.current.tabIds,
      });
      if (!stillCurrent) {
        toast.warning(options?.staleMessage || "快照、范围或粒度已变化，已放弃本次 AI 精炼结果");
        return;
      }

      if (options?.onPlan) {
        options.onPlan(plan, targetReport, {
          baseSnapshot: originSnapshot,
          scopeKey: originScopeKey,
          fingerprint,
        });
        return;
      }

      if (plan.names.size > 0) {
        setRefineNames((prev) => {
          const next = new Map(prev);
          for (const [id, name] of plan.names) {
            next.set(id, name);
          }
          return next;
        });
        const msg =
          defaultSuccessMessage?.(plan.names.size) ||
          `已完成 ${plan.names.size} 个微簇 AI 语义命名`;
        toast.success(msg);
      } else {
        toast.info("AI 未返回可采纳的新命名建议");
      }
    } catch (err: any) {
      if (refineControllerRef.current !== controller) return;
      if (err?.name === "AbortError" || controller.signal.aborted) {
        toast.info(options?.abortMessage || "已取消 AI 聚拢");
      } else {
        toast.error(`AI 微簇精炼失败: ${err?.message || "请求异常"}`);
      }
    } finally {
      if (refineControllerRef.current === controller) {
        refineControllerRef.current = null;
        setIsRefining(false);
        setRefineProgress(null);
      }
    }
  };

  const aiTaggingConfig = useConfigStore((s) => s.aiTaggingConfig);
  const protectHubDomains = useConfigStore((s) => s.uiSettings?.refineProtectHubDomains ?? true);
  const aiTabTags = useSnapshotStore((s) => s.aiTabTags);
  const rootNodes = useSnapshotStore((s) => s.rootNodes);
  const isTaggingRunning = useSnapshotStore((s) => s.aiTaggingTask.isRunning);

  const tagPatchResult = useMemo(() => {
    if (!clusterReport || (refineNames.size === 0 && manualNames.size === 0)) {
      return { directTagPatch: {} as Record<string, string[]>, directTaggedTabCount: 0 };
    }
    const nameByClusterId = new Map<string, string>();
    for (const [id, name] of refineNames) {
      if (name.trim()) nameByClusterId.set(id, name);
    }
    for (const [id, name] of manualNames) {
      if (name.trim()) nameByClusterId.set(id, name);
    }
    const result = extractClusterTagPatch(clusterReport, nameByClusterId, {
      topicTagsByTab,
      existingTabTags: aiTabTags,
      taggingConfig: aiTaggingConfig,
      tabs: flattenTabTree(rootNodes),
      protectHubDomains,
      excludedClusterIds,
    });
    return {
      directTagPatch: result.directTagPatch,
      directTaggedTabCount: result.directTaggedTabCount,
    };
  }, [
    clusterReport,
    refineNames,
    manualNames,
    topicTagsByTab,
    aiTabTags,
    aiTaggingConfig,
    rootNodes,
    protectHubDomains,
    excludedClusterIds,
  ]);

  const applyClusterTagsOnly = (): boolean =>
    applyClusterTagPatchWithFeedback(
      tagPatchResult.directTagPatch,
      tagPatchResult.directTaggedTabCount
    );

  return {
    refineNames,
    manualNames,
    excludedClusterIds,
    overrides,
    effectiveClusterReport,
    isRefining,
    isTaggingRunning,
    refineProgress,
    writeTagCount: tagPatchResult.directTaggedTabCount,
    applyClusterTagsOnly,
    renameCluster,
    toggleExcludeCluster,
    resetOverrides,
    cancelRefine,
    runRefine,
  };
}
