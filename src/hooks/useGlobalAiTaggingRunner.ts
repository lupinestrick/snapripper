"use client";

import { useMemo } from "react";
import { useConfigStore, DEFAULT_AI_TAGGING_CONFIG } from "@/store/useConfigStore";
import { useSnapshotStore, AITaggingTaskSource } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { countUntaggedEligibleTabs } from "@/services/aiTaggingService";
import { checkAICallLimits } from "@/services/aiService";
import { toast } from "@/store/useFeedbackStore";

/**
 * Shared runner hook for triggering, aborting, and tracking global batch AI tab tagging.
 */
export function useGlobalAiTaggingRunner(source: AITaggingTaskSource, active = true) {
  const {
    aiTaggingConfig,
    setAITaggingConfig,
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
  } = useConfigStore();

  const {
    rawSnapshot,
    rootNodes,
    aiTabTags,
    aiTaggingTask,
    startGlobalAiTagging,
    abortGlobalAiTagging,
    clearAiTabTags,
  } = useSnapshotStore();

  const taggingConfig = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;
  const allTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes]);
  const taggedCount = Object.keys(aiTabTags || {}).length;
  const untaggedCount = useMemo(
    () => (active ? countUntaggedEligibleTabs(allTabs, taggingConfig, aiTabTags) : 0),
    [active, allTabs, taggingConfig, aiTabTags]
  );

  const isTagging = aiTaggingTask.isRunning;
  const progressText =
    aiTaggingTask.totalBatches > 0
      ? `${aiTaggingTask.currentBatch}/${aiTaggingTask.totalBatches}`
      : "准备中…";
  const progressPct =
    aiTaggingTask.totalBatches > 0
      ? Math.round((aiTaggingTask.currentBatch / aiTaggingTask.totalBatches) * 100)
      : null;

  const runBatchTagging = async (incremental = false) => {
    if (isTagging) {
      abortGlobalAiTagging();
      return;
    }
    if (!rawSnapshot || allTabs.length === 0) {
      toast.warning("请先导入 Sidebery 快照");
      return;
    }

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    try {
      const result = await startGlobalAiTagging({
        tabs: allTabs,
        aiConfig: { ...aiConfig, callSettings: aiCallSettings },
        taggingConfig,
        incremental,
        mode: incremental ? "incremental" : "full",
        source,
        onUsage: (u) => recordAIUsage(u),
        getUsageStats: () => useConfigStore.getState().aiUsageStats,
      });
      if (!result) return;
      const verifyNote =
        result.correctedTabsCount && result.correctedTabsCount > 0
          ? `（自检修正 ${result.correctedTabsCount} 页）`
          : "";
      if (result.totalEligible === 0) {
        toast.info("所有符合条件的标签页均已打标");
      } else if (result.failedBatches > 0 || result.uncoveredTabs > 0) {
        toast.warning(
          `已完成 ${result.taggedCount}/${result.totalEligible} 个标签页打标（${result.failedBatches} 批失败 / ${result.uncoveredTabs} 页未覆盖）${verifyNote}`
        );
      } else {
        toast.success(`已完成 ${result.taggedCount} 个标签页的 AI 打标${verifyNote}`);
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        toast.info("已中止 AI 打标");
      } else if (err?.name === "AILimitError") {
        toast.warning(err?.message || "已达到今日 AI 调用限额，已中止打标");
      } else {
        toast.error(`AI 打标失败: ${err?.message || "请求异常"}`);
      }
    }
  };

  return {
    taggingConfig,
    setAITaggingConfig,
    rawSnapshot,
    allTabs,
    taggedCount,
    untaggedCount,
    aiTaggingTask,
    isTagging,
    progressText,
    progressPct,
    runBatchTagging,
    clearAiTabTags,
  };
}
