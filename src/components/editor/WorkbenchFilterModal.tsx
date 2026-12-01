"use client";

import React, { useMemo } from "react";
import { createListCollection, Select as ArkSelect } from "@ark-ui/react/select";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { isTabUnmatchedByRules } from "@/services/ruleEngine";
import { summarizeTabTags } from "@/services/aiTaggingService";
import { X, Filter, ChevronDown, Check, RotateCcw } from "lucide-react";

interface WorkbenchFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function WorkbenchFilterModal({ isOpen, onClose }: WorkbenchFilterModalProps) {
  const { rulesSettings, aiTaggingConfig } = useConfigStore();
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
    duplicateUrls,
    searchQuery,
    setSearchQuery,
    setActivePanelId,
    panelFilter,
  } = useSnapshotStore();

  const allTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes]);

  const unmatchedCount = useMemo(
    () => allTabs.filter((t) => isTabUnmatchedByRules(t, rulesSettings.rules)).length,
    [allTabs, rulesSettings.rules]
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

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        {isOpen && (
          <Dialog.Content
            style={{
              maxWidth: "440px",
              width: "92vw",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "visible",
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
                    <X size={15} />
                  </Button>
                </Dialog.CloseTrigger>
              </div>
            </div>

            {/* Body */}
            <div style={{ padding: "1.1rem", display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              {/* Rule Filter */}
              <ArkSelect.Root
                className="sr-container-select"
                collection={ruleOptions}
                value={[ruleFilter ? `rule:${ruleFilter}` : "all"]}
                onValueChange={({ value: [selection] }) =>
                  setRuleFilter(selection?.startsWith("rule:") ? selection.slice("rule:".length) : null)
                }
                positioning={{ placement: "bottom-end", sameWidth: true, gutter: 6, strategy: "fixed" }}
                lazyMount
                unmountOnExit
              >
                <ArkSelect.Label>按规则筛选</ArkSelect.Label>
                <ArkSelect.Control>
                  <ArkSelect.Trigger type="button">
                    <ArkSelect.ValueText placeholder="全部规则（不限）" />
                    <ArkSelect.Indicator>
                      <ChevronDown size={14} aria-hidden="true" />
                    </ArkSelect.Indicator>
                  </ArkSelect.Trigger>
                </ArkSelect.Control>
                <ArkSelect.Positioner>
                  <ArkSelect.Content style={{ maxHeight: "220px", overflowY: "auto" }}>
                    {ruleOptions.items.map((item) => (
                      <ArkSelect.Item key={item.value} item={item}>
                        <ArkSelect.ItemText>{item.label}</ArkSelect.ItemText>
                        <ArkSelect.ItemIndicator>
                          <Check size={14} aria-hidden="true" />
                        </ArkSelect.ItemIndicator>
                      </ArkSelect.Item>
                    ))}
                  </ArkSelect.Content>
                </ArkSelect.Positioner>
              </ArkSelect.Root>

              {/* AI Tag Filter (Option A) */}
              {(aiTaggingConfig?.enabled || aiTagSummaries.length > 0) && (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  <ArkSelect.Root
                    className="sr-container-select"
                    collection={aiTagOptions}
                    value={[aiTagFilter ? `tag:${aiTagFilter}` : "all"]}
                    onValueChange={({ value: [selection] }) =>
                      setAiTagFilter(selection?.startsWith("tag:") ? selection.slice("tag:".length) : null)
                    }
                    positioning={{ placement: "bottom-end", sameWidth: true, gutter: 6, strategy: "fixed" }}
                    lazyMount
                    unmountOnExit
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <ArkSelect.Label>按 AI 标签筛选</ArkSelect.Label>
                      {aiTagSummaries.length > 0 && (
                        <button
                          type="button"
                          onClick={clearAiTabTags}
                          style={{
                            background: "transparent",
                            border: "none",
                            color: "var(--text-muted)",
                            fontSize: "0.7rem",
                            cursor: "pointer",
                            padding: 0,
                          }}
                        >
                          清空打标 ({Object.keys(aiTabTags || {}).length})
                        </button>
                      )}
                    </div>
                    <ArkSelect.Control>
                      <ArkSelect.Trigger type="button" disabled={aiTagSummaries.length === 0}>
                        <ArkSelect.ValueText placeholder={aiTagSummaries.length > 0 ? "全部 AI 标签" : "尚未执行 AI 打标"} />
                        <ArkSelect.Indicator>
                          <ChevronDown size={14} aria-hidden="true" />
                        </ArkSelect.Indicator>
                      </ArkSelect.Trigger>
                    </ArkSelect.Control>
                    <ArkSelect.Positioner>
                      <ArkSelect.Content style={{ maxHeight: "220px", overflowY: "auto" }}>
                        {aiTagOptions.items.map((item) => (
                          <ArkSelect.Item key={item.value} item={item}>
                            <ArkSelect.ItemText>{item.label}</ArkSelect.ItemText>
                            <ArkSelect.ItemIndicator>
                              <Check size={14} aria-hidden="true" />
                            </ArkSelect.ItemIndicator>
                          </ArkSelect.Item>
                        ))}
                      </ArkSelect.Content>
                    </ArkSelect.Positioner>
                  </ArkSelect.Root>
                </div>
              )}

              {/* Container Filter */}
              {containerOptions.items.length > 1 && (
                <ArkSelect.Root
                  className="sr-container-select"
                  collection={containerOptions}
                  value={[containerFilter ? `container:${containerFilter}` : "all"]}
                  onValueChange={({ value: [selection] }) =>
                    setContainerFilter(
                      selection?.startsWith("container:") ? selection.slice("container:".length) : null
                    )
                  }
                  positioning={{ placement: "bottom-end", sameWidth: true, gutter: 6, strategy: "fixed" }}
                  lazyMount
                  unmountOnExit
                >
                  <ArkSelect.Label>容器筛选</ArkSelect.Label>
                  <ArkSelect.Control>
                    <ArkSelect.Trigger type="button">
                      <ArkSelect.ValueText placeholder="全部容器" />
                      <ArkSelect.Indicator>
                        <ChevronDown size={14} aria-hidden="true" />
                      </ArkSelect.Indicator>
                    </ArkSelect.Trigger>
                  </ArkSelect.Control>
                  <ArkSelect.Positioner>
                    <ArkSelect.Content>
                      {containerOptions.items.map((item) => (
                        <ArkSelect.Item key={item.value} item={item}>
                          <ArkSelect.ItemText>{item.label}</ArkSelect.ItemText>
                          <ArkSelect.ItemIndicator>
                            <Check size={14} aria-hidden="true" />
                          </ArkSelect.ItemIndicator>
                        </ArkSelect.Item>
                      ))}
                    </ArkSelect.Content>
                  </ArkSelect.Positioner>
                </ArkSelect.Root>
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
                {/* Only Unmatched by Rules */}
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "0.78rem",
                    color: onlyUnmatchedByRules ? "var(--accent-text)" : "var(--text-muted)",
                    fontWeight: onlyUnmatchedByRules ? 600 : 400,
                    cursor: "pointer",
                  }}
                >
                  <span>仅显示规则未命中 ({unmatchedCount})</span>
                  <input
                    type="checkbox"
                    checked={onlyUnmatchedByRules}
                    onChange={(e) => setOnlyUnmatchedByRules(e.target.checked)}
                    style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                  />
                </label>

                {/* Only Pinned */}
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "0.78rem",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <span>仅显示置顶标签</span>
                  <input
                    type="checkbox"
                    checked={onlyPinned}
                    onChange={(e) => setOnlyPinned(e.target.checked)}
                    style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                  />
                </label>

                {/* Only Duplicates (retained in modal for OverviewHopup jumps) */}
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "0.78rem",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <span>仅显示重复 URL ({duplicateUrls.size})</span>
                  <input
                    type="checkbox"
                    checked={onlyDuplicates}
                    onChange={(e) => setOnlyDuplicates(e.target.checked)}
                    style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                  />
                </label>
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
