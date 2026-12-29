"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyClusterOverrides,
  reconcileClusterOverrides,
  type ClusterOverrides,
} from "@/services/clusterOverrides";
import {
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

  return {
    refineNames,
    manualNames,
    excludedClusterIds,
    overrides,
    effectiveClusterReport,
    isRefining,
    refineProgress,
    renameCluster,
    toggleExcludeCluster,
    resetOverrides,
    cancelRefine,
    runRefine,
  };
}
