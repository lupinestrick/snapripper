"use client";

import React, { useMemo } from "react";
import { createListCollection } from "@ark-ui/react/select";
import { Dialog } from "@/components/ui/dialog";
import { UnifiedSelect } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { SwitchRow } from "@/components/ui/switch";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { summarizeTabTags } from "@/services/aiTaggingService";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { X, Filter, RotateCcw } from "lucide-react";

interface WorkbenchFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function WorkbenchFilterModal({ isOpen, onClose }: WorkbenchFilterModalProps) {
  const { rulesSettings, aiTaggingConfig, exemptPinned, exemptInternalPages } = useConfigStore();
  const {
    rawSnapshot,
    rootNodes,
    containerFilter,
    setContainerFilter,
    onlyDuplicates,
    setOnlyDuplicates,
    onlyPinned,
    setOnlyPinned,
    ruleFilter,
    setRuleFilter,
    onlyUnmatchedByRules,
    setOnlyUnmatchedByRules,
    aiTabTags,
    aiTagFilter,
    setAiTagFilter,
    clearAiTabTags,
    aiTaggingTask,
    duplicateUrls,
    searchQuery,
    setSearchQuery,
    setActivePanelId,
    panelFilter,
  } = useSnapshotStore();

  const allTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes]);

  const scopedTabs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTabs.filter((tab) => {
      if (panelFilter && tab.panelId !== panelFilter) return false;
      if (containerFilter && tab.containerId !== containerFilter) return false;
      if (q) {
        const hay = `${tab.title || ""} ${tab.url || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTabs, panelFilter, containerFilter, searchQuery]);

  const unmatchedCount = useMemo(() => {
    const predicate = buildWorkbenchRulePredicate(rulesSettings.rules, {
      onlyUnmatched: true,
      eligibility: { exemptPinned, exemptInternalPages },
    });
    return predicate ? scopedTabs.filter(predicate).length : 0;
  }, [scopedTabs, rulesSettings.rules, exemptPinned, exemptInternalPages]);

  const duplicateTabCount = useMemo(
    () =>
      scopedTabs.filter((t) => {
        if (t.pinned) return false;
        const norm = (t.url || "").replace(/#.*$/, "").trim();
        return duplicateUrls.has(norm) || duplicateUrls.has(t.url);
      }).length,
    [scopedTabs, duplicateUrls]
  );

  const containerOptions = useMemo(
    () =>
      createListCollection({
        items: [
          { label: "全部容器", value: "all" },
          ...Object.values(rawSnapshot?.containers || {}).map((container) => ({
            label: container.name || container.id,
            value: `container:${container.id}`,
          })),
        ],
      }),
    [rawSnapshot?.containers]
  );

  const ruleOptions = useMemo(
    () =>
      createListCollection({
        items: [
          { label: "全部规则（不限）", value: "all" },
          ...rulesSettings.rules.map((rule) => ({
            label: rule.enabled ? rule.name : `${rule.name}（已停用）`,
            value: `rule:${rule.id}`,
          })),
        ],
      }),
    [rulesSettings.rules]
  );

  const aiTagSummaries = useMemo(() => summarizeTabTags(aiTabTags || {}), [aiTabTags]);
  const aiTagOptions = useMemo(
    () =>
      createListCollection({
        items: [
          { label: "全部 AI 标签", value: "all" },
          ...aiTagSummaries.map((item) => ({
            label: `#${item.tag} (${item.count})`,
            value: `tag:${item.tag}`,
          })),
        ],
      }),
    [aiTagSummaries]
  );

  const hasActiveFilters = Boolean(
    searchQuery ||
      panelFilter ||
      containerFilter ||
      onlyDuplicates ||
      onlyPinned ||
      ruleFilter ||
      onlyUnmatchedByRules ||
      aiTagFilter
  );

  const handleResetFilters = () => {
    setSearchQuery("");
    setActivePanelId(null);
    setContainerFilter(null);
    setOnlyDuplicates(false);
    setOnlyPinned(false);
    setRuleFilter(null);
    setOnlyUnmatchedByRules(false);
    setAiTagFilter(null);
  };

  const handleClearAiTags = async () => {
    if (aiTaggingTask.isRunning) return;
    const count = Object.keys(aiTabTags || {}).length;
    const confirmed = await confirmAction({
      title: "清空 AI 标签",
      message: `确定要清空全部 ${count} 个标签页的 AI 标签吗？此操作不可撤销。`,
      confirmLabel: "清空",
      destructive: true,
    });
    if (!confirmed) return;
    clearAiTabTags();
    toast.info("已清空 AI 标签");
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        {isOpen && (
          <Dialog.Content
            style={{
              maxWidth: "440px",
              width: "92vw",
              maxHeight: "85vh",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 20px 40px rgba(0,0,0,0.45)",
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: "0.8rem 1.15rem",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: "var(--bg-surface)",
                borderRadius: "calc(1rem - 1px) calc(1rem - 1px) 0 0",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <Filter size={15} style={{ color: "var(--accent)" }} />
                <Dialog.Title style={{ fontSize: "0.9rem", fontWeight: 600 }}>工作台筛选</Dialog.Title>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                {hasActiveFilters && (
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={handleResetFilters}
                    style={{ fontSize: "0.7rem", color: "var(--accent-text)", padding: "2px 6px" }}
                  >
                    <RotateCcw size={11} />
                    <span>重置筛选</span>
                  </Button>
                )}
                <Dialog.CloseTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={onClose}
                    style={{ color: "var(--text-muted)", padding: "4px" }}
                  >
                    <X size={15} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </div>
            </div>

            {/* Body */}
            <div style={{ padding: "1.1rem", display: "flex", flexDirection: "column", gap: "0.85rem", overflowY: "auto", flex: 1, minHeight: 0 }}>
              {/* Rule Filter */}
              <UnifiedSelect
                label="按规则筛选"
                value={ruleFilter ? `rule:${ruleFilter}` : "all"}
                options={ruleOptions.items}
                onChange={(selection) =>
                  setRuleFilter(
                    selection.startsWith("rule:")
                      ? selection.slice("rule:".length)
                      : null
                  )
                }
                placeholder="全部规则（不限）"
                contentMaxHeight="220px"
              />

              {/* AI Tag Filter (Option A) */}
              {(aiTaggingConfig?.enabled || aiTagSummaries.length > 0) && (
                <UnifiedSelect
                  label="按 AI 标签筛选"
                  labelAction={
                    aiTagSummaries.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={aiTaggingTask.isRunning}
                        onClick={handleClearAiTags}
                        style={{
                          fontSize: "0.68rem",
                          color: "var(--accent-text)",
                          padding: 0,
                          minHeight: "auto",
                        }}
                      >
                        清空打标 ({Object.keys(aiTabTags || {}).length})
                      </Button>
                    ) : undefined
                  }
                  value={aiTagFilter ? `tag:${aiTagFilter}` : "all"}
                  options={aiTagOptions.items}
                  onChange={(selection) =>
                    setAiTagFilter(
                      selection.startsWith("tag:")
                        ? selection.slice("tag:".length)
                        : null
                    )
                  }
                  placeholder={
                    aiTagSummaries.length > 0
                      ? "全部 AI 标签"
                      : "尚未执行 AI 打标"
                  }
                  disabled={aiTagSummaries.length === 0}
                  contentMaxHeight="220px"
                />
              )}

              {/* Container Filter */}
              {containerOptions.items.length > 1 && (
                <UnifiedSelect
                  label="容器筛选"
                  value={containerFilter ? `container:${containerFilter}` : "all"}
                  options={containerOptions.items}
                  onChange={(selection) =>
                    setContainerFilter(
                      selection.startsWith("container:")
                        ? selection.slice("container:".length)
                        : null
                    )
                  }
                  placeholder="全部容器"
                />
              )}

              <div
                style={{
                  borderTop: "1px solid var(--border-subtle)",
                  paddingTop: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.65rem",
                }}
              >
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label={`仅显示规则未命中 (${unmatchedCount})`}
                  checked={onlyUnmatchedByRules}
                  onChange={setOnlyUnmatchedByRules}
                />

                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="仅显示置顶标签"
                  checked={onlyPinned}
                  onChange={setOnlyPinned}
                />

                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label={`仅显示重复 URL (${duplicateTabCount} 页 / ${duplicateUrls.size} 组)`}
                  checked={onlyDuplicates}
                  onChange={setOnlyDuplicates}
                />
              </div>
            </div>

            {/* Footer */}
            <div
              style={{
                padding: "0.75rem 1.15rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                borderRadius: "0 0 calc(1rem - 1px) calc(1rem - 1px)",
                display: "flex",
                justifyContent: "flex-end",
              }}
            >
              <Button variant="solid" size="xs" pill onClick={onClose}>
                完成
              </Button>
            </div>
          </Dialog.Content>
        )}
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
