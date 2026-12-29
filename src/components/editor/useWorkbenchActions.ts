"use client";

/**
 * Batch actions, snapshot input and small lookups shared by the ledger and
 * board workbench styles. Neither style owns these; they only decide layout.
 */

import { useCallback, useMemo } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore, DEFAULT_AI_TAGGING_CONFIG } from "@/store/useConfigStore";
import { buildDraftRuleFromTabs } from "@/services/ruleEngine";
import { checkAICallLimits } from "@/services/aiService";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { MOCK_SIDEBERY_SNAPSHOT } from "@/utils/mockSnapshot";
import { isTabInDuplicateSet } from "@/services/treeOperations";
import type { SideberyTab } from "@/types/sidebery";

export function useWorkbenchActions(allTabs: SideberyTab[], selectedIds: Set<string>) {
  const {
    rawSnapshot,
    aiTabTags,
    duplicateUrls,
    lastChangedIds,
    aiTaggingTask,
    startGlobalAiTagging,
    deleteSelected,
    markSelectedPinned,
    moveSelectedToPanel,
    groupSelectedTabs,
    setPendingDraftRule,
    loadSnapshot,
  } = useSnapshotStore();
  const {
    uiSettings,
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
    aiTaggingConfig,
    setActivePage,
  } = useConfigStore();

  const taggingCfg = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;

  // Only tabs still in the tree are actionable, so stale or hidden ids never drive batch actions.
  const validSelectedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const tab of allTabs) {
      const id = String(tab.id);
      if (selectedIds.has(id)) ids.add(id);
    }
    return ids;
  }, [allTabs, selectedIds]);

  // ---- batch actions ----
  const remove = useCallback(async () => {
    const count = validSelectedIds.size;
    if (count === 0) return;
    const confirmed = await confirmAction({
      title: "删除选中标签页",
      message: `确定要删除选中的 ${count} 个标签页吗？`,
      confirmLabel: "删除",
      destructive: true,
    });
    if (!confirmed) return;
    deleteSelected();
    toast.success(`已删除 ${count} 个标签页`);
  }, [validSelectedIds, deleteSelected]);

  const pin = useCallback(
    (pinned: boolean) => {
      const count = validSelectedIds.size;
      if (count === 0) return;
      markSelectedPinned(pinned);
      toast.success(pinned ? `已固定 ${count} 个标签页` : `已取消固定 ${count} 个标签页`);
    },
    [validSelectedIds, markSelectedPinned]
  );

  const moveToPanel = useCallback(
    (targetPanelId: string) => {
      const count = validSelectedIds.size;
      if (count === 0) return;
      moveSelectedToPanel(targetPanelId);
      toast.success(`已移动 ${count} 个标签页`);
    },
    [validSelectedIds, moveSelectedToPanel]
  );

  const group = useCallback(
    (title: string) => {
      const grouped = groupSelectedTabs(title);
      if (grouped <= 0) {
        toast.warning("没有可创建分组的标签页（置顶标签不可分组）");
        return;
      }
      toast.success("已创建分组");
    },
    [groupSelectedTabs]
  );

  const aiTag = useCallback(async () => {
    if (aiTaggingTask.isRunning || !rawSnapshot) return;
    const targetTabs = allTabs.filter((tab) => validSelectedIds.has(String(tab.id)));
    if (targetTabs.length === 0) return;

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    try {
      const result = await startGlobalAiTagging({
        tabs: targetTabs,
        aiConfig: { ...aiConfig, callSettings: aiCallSettings },
        taggingConfig: taggingCfg,
        incremental: false,
        mode: "selected",
        source: "batch",
        onUsage: (usage) => recordAIUsage(usage),
      });
      if (!result) return;
      if (result.failedBatches > 0) {
        toast.warning(`已为 ${result.taggedCount}/${result.totalEligible} 个选中标签页打标（部分失败）`);
      } else {
        toast.success(`已为 ${result.taggedCount} 个选中标签页打标`);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        toast.error(`AI 打标失败: ${err?.message || "请求异常"}`);
      }
    }
  }, [
    aiTaggingTask.isRunning,
    rawSnapshot,
    allTabs,
    validSelectedIds,
    aiCallSettings,
    aiUsageStats,
    startGlobalAiTagging,
    aiConfig,
    taggingCfg,
    recordAIUsage,
  ]);

  const saveAsRule = useCallback(() => {
    const picked = allTabs.filter((tab) => validSelectedIds.has(String(tab.id)));
    if (picked.length === 0) return;
    setPendingDraftRule(buildDraftRuleFromTabs(picked));
    setActivePage("rules");
  }, [allTabs, validSelectedIds, setPendingDraftRule, setActivePage]);

  // ---- snapshot input ----
  const loadMock = useCallback(() => {
    loadSnapshot(JSON.stringify(MOCK_SIDEBERY_SNAPSHOT), "mock-snapshot.json");
    toast.info("已载入示例快照");
  }, [loadSnapshot]);

  const importFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onerror = () => toast.error("读取文件失败，请重试");
      reader.onload = () => {
        try {
          loadSnapshot(String(reader.result || ""), file.name);
          toast.success(`已载入快照「${file.name}」`);
        } catch (err: any) {
          toast.error(err?.message || "解析快照失败");
        }
      };
      reader.readAsText(file);
    },
    [loadSnapshot]
  );

  // ---- small lookups ----
  const tagsFor = useCallback((tabId: string | number) => aiTabTags[String(tabId)], [aiTabTags]);
  const isDuplicateTab = useCallback(
    (
      tab: Pick<SideberyTab, "url" | "containerId"> &
        Partial<Pick<SideberyTab, "pinned" | "isGroup">>
    ) => isTabInDuplicateSet(tab, duplicateUrls),
    [duplicateUrls]
  );
  const showTags =
    (uiSettings.workbenchShowAiTags ?? true) && (taggingCfg.enabled || Object.keys(aiTabTags || {}).length > 0);

  return {
    validSelectedIds,
    containers: rawSnapshot?.containers || {},
    actions: {
      remove,
      pin,
      moveToPanel,
      group,
      aiTag,
      saveAsRule,
      isTagging: aiTaggingTask.isRunning,
      aiTaggingEnabled: taggingCfg.enabled,
    },
    tagsFor,
    showTags,
    isDuplicateTab,
    lastChangedIds,
    loadMock,
    importFile,
  };
}
