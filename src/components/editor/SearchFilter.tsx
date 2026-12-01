"use client";

import React, { useState } from "react";
import { Search, X, ChevronsUpDown, ChevronsDownUp, Settings, Undo2, Filter } from "lucide-react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { filterTree } from "@/services/treeOperations";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { Button } from "@/components/ui/button";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { WorkbenchSettingsModal } from "./WorkbenchSettingsModal";
import { WorkbenchFilterModal } from "./WorkbenchFilterModal";

export function SearchFilter() {
  const {
    rootNodes,
    searchQuery,
    setSearchQuery,
    panelFilter,
    setActivePanelId,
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
    duplicateUrls,
    rawSnapshot,
    expandAll,
    collapseAll,
    selectAll,
    clearSelection,
    selectedIds,
    undoStack,
    undo,
  } = useSnapshotStore();

  const {
    cascadeSelectChildren,
    setCascadeSelectChildren,
    uiSettings,
    rulesSettings,
  } = useConfigStore();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  const panelLayout = uiSettings?.workbenchPanelLayout || "sidebar";
  const allTabs = React.useMemo(() => flattenTabTree(rootNodes), [rootNodes]);
  const totalTabs = allTabs.length;
  const pinnedCount = React.useMemo(() => allTabs.filter((t) => t.pinned).length, [allTabs]);
  const duplicateCount = duplicateUrls.size;
  const activeRuleName = React.useMemo(
    () => (ruleFilter ? rulesSettings.rules.find((r) => r.id === ruleFilter)?.name || ruleFilter : null),
    [ruleFilter, rulesSettings.rules]
  );

  const panelOptions = React.useMemo(() => {
    if (!rawSnapshot?.panels) return [];
    const counts = new Map<string, number>();
    for (const t of allTabs) {
      const pId = t.panelId || "main";
      counts.set(pId, (counts.get(pId) || 0) + 1);
    }
    const list = Object.values(rawSnapshot.panels).map((p: any) => ({
      id: p.id,
      name: p.name || p.id,
      count: counts.get(p.id) || 0,
    }));
    return uiSettings?.hideEmptyPanels ? list.filter((p) => p.count > 0) : list;
  }, [rawSnapshot?.panels, allTabs, uiSettings?.hideEmptyPanels]);

  const hasFilterBadges = Boolean(
    containerFilter || onlyDuplicates || onlyPinned || ruleFilter || onlyUnmatchedByRules || aiTagFilter
  );
  const rulePredicate = React.useMemo(
    () =>
      buildWorkbenchRulePredicate(rulesSettings.rules, {
        ruleId: ruleFilter,
        onlyUnmatched: onlyUnmatchedByRules,
      }),
    [rulesSettings.rules, ruleFilter, onlyUnmatchedByRules]
  );
  const combinedPredicate = React.useMemo(() => {
    if (!rulePredicate && !aiTagFilter) return undefined;
    return (t: import("@/types/sidebery").SideberyTab) =>
      (!rulePredicate || rulePredicate(t)) &&
      (!aiTagFilter || (aiTabTags[String(t.id)] || []).includes(aiTagFilter));
  }, [rulePredicate, aiTagFilter, aiTabTags]);

  const matchCount = React.useMemo(() => {
    const tree = filterTree(rootNodes, searchQuery, {
      panelId: panelFilter || undefined,
      containerId: containerFilter || undefined,
      showOnlyDuplicates: onlyDuplicates,
      showOnlyPinned: onlyPinned,
      duplicateUrls,
      tabPredicate: combinedPredicate,
    });
    // Ancestors retained only for context are not counted as matching results.
    return flattenTabTree(tree).filter(
      (t) =>
        (!panelFilter || t.panelId === panelFilter) &&
        (!containerFilter || t.containerId === containerFilter) &&
        (!onlyPinned || t.pinned) &&
        (!onlyDuplicates || duplicateUrls.has(t.url)) &&
        (!combinedPredicate || combinedPredicate(t)) &&
        (!searchQuery.trim() || `${t.title} ${t.url}`.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    ).length;
  }, [rootNodes, searchQuery, panelFilter, containerFilter, onlyDuplicates, onlyPinned, duplicateUrls, combinedPredicate]);
  const clearFilters = () => {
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
    <>
      <div
        className="sr-page-toolbar"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "0.5rem",
          padding: "0.55rem 1.25rem",
          minHeight: "50px",
          backgroundColor: "var(--bg-surface)",
          borderBottom: "1px solid var(--border-subtle)",
          flexShrink: 0,
        }}
      >
        {/* Left: Drawer Trigger (Mobile) + Search + Optional Dropdown Panel Selector + Compact Counters */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.45rem",
            flex: 1,
            minWidth: "200px",
            flexWrap: "wrap",
          }}
        >
          <SidebarDrawerTrigger />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.35rem",
              padding: "0.28rem 0.75rem",
              backgroundColor: "var(--bg-subtle)",
              borderRadius: "9999px",
              border: "1px solid var(--border-subtle)",
              flex: 1,
              minWidth: "130px",
              maxWidth: "260px",
            }}
          >
            <Search size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
            <input
              type="text"
              aria-label="搜索标签标题或网址"
              placeholder="搜索标题或网址…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                background: "transparent",
                border: "none",
                outline: "none",
                color: "var(--text-main)",
                fontSize: "0.78rem",
                width: "100%",
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: 0,
                  display: "flex",
                  alignItems: "center",
                }}
                title="清空"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Panel Dropdown Mode (placed next to search bar) */}
          {panelLayout === "dropdown" && panelOptions.length > 0 && (
            <select
              value={panelFilter || ""}
              onChange={(e) => setActivePanelId(e.target.value ? e.target.value : null)}
              style={{
                padding: "0.26rem 0.7rem",
                borderRadius: "9999px",
                backgroundColor: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-main)",
                fontSize: "0.72rem",
                cursor: "pointer",
                outline: "none",
                maxWidth: "180px",
              }}
            >
              <option value="">全部面板 ({totalTabs})</option>
              {panelOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.count})
                </option>
              ))}
            </select>
          )}

          <Button
            size="xs"
            pill
            variant={hasFilterBadges ? "subtle" : "outline"}
            onClick={() => setFilterOpen(true)}
            title="工作台筛选（规则 / AI 标签 / 容器 / 状态）"
            style={{
              borderColor: hasFilterBadges ? "var(--accent-border)" : undefined,
              backgroundColor: hasFilterBadges ? "var(--accent-subtle)" : undefined,
              color: hasFilterBadges ? "var(--accent-text)" : "var(--text-muted)",
              fontSize: "0.72rem",
            }}
          >
            <Filter size={11} />
            <span>筛选</span>
          </Button>

          {onlyUnmatchedByRules && (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={() => setOnlyUnmatchedByRules(false)}
              title="点击清除规则未命中筛选"
              style={{
                borderColor: "var(--accent-border)",
                backgroundColor: "var(--accent-subtle)",
                color: "var(--accent-text)",
                fontSize: "0.72rem",
              }}
            >
              <span>规则未命中</span>
              <X size={11} />
            </Button>
          )}

          {aiTagFilter && (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={() => setAiTagFilter(null)}
              title="点击清除 AI 标签筛选"
              style={{
                borderColor: "var(--accent-border)",
                backgroundColor: "var(--accent-subtle)",
                color: "var(--accent-text)",
                fontSize: "0.72rem",
              }}
            >
              <span>#{aiTagFilter}</span>
              <X size={11} />
            </Button>
          )}

          {activeRuleName && (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={() => setRuleFilter(null)}
              title="点击清除规则筛选"
              style={{
                borderColor: "var(--accent-border)",
                backgroundColor: "var(--accent-subtle)",
                color: "var(--accent-text)",
                fontSize: "0.72rem",
                maxWidth: "150px",
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                规则: {activeRuleName}
              </span>
              <X size={11} />
            </Button>
          )}

          {onlyDuplicates && (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={() => setOnlyDuplicates(false)}
              title="点击清除重复 URL 筛选"
              style={{
                borderColor: "var(--danger-border)",
                backgroundColor: "var(--danger-subtle)",
                color: "var(--danger)",
                fontSize: "0.72rem",
              }}
            >
              <span>重复 {duplicateCount}</span>
              <X size={11} />
            </Button>
          )}

          <span
            style={{
              fontSize: "0.72rem",
              color: "var(--text-muted)",
              paddingLeft: "0.2rem",
              whiteSpace: "nowrap",
            }}
          >
            {hasFilterBadges || searchQuery.trim() ? `${matchCount} / ${totalTabs} 项` : `${totalTabs} 项`}
            {pinnedCount > 0 ? ` · ${pinnedCount} 置顶` : ""}
          </span>
        </div>

        {/* Right: Controls + Settings Hop-up Trigger at Far Right */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
              padding: "0.24rem 0.6rem",
              borderRadius: "9999px",
              border: "1px solid",
              borderColor: cascadeSelectChildren ? "var(--accent-border)" : "var(--border-subtle)",
              backgroundColor: cascadeSelectChildren ? "var(--accent-subtle)" : "transparent",
              color: cascadeSelectChildren ? "var(--accent-text)" : "var(--text-muted)",
              fontSize: "0.72rem",
              cursor: "pointer",
              userSelect: "none",
            }}
            title="勾选父项时联动子项"
          >
            <input
              type="checkbox"
              checked={cascadeSelectChildren}
              onChange={(e) => setCascadeSelectChildren(e.target.checked)}
              style={{ accentColor: "var(--accent-solid)", cursor: "pointer", width: 12, height: 12 }}
            />
            <span>含子项</span>
          </label>

          <Button size="xs" pill variant="ghost" onClick={expandAll} title="全部展开" style={{ padding: "0.25rem 0.5rem" }}>
            <ChevronsUpDown size={13} />
            <span style={{ fontSize: "0.72rem" }}>展开</span>
          </Button>

          <Button size="xs" pill variant="ghost" onClick={collapseAll} title="全部折叠" style={{ padding: "0.25rem 0.5rem" }}>
            <ChevronsDownUp size={13} />
            <span style={{ fontSize: "0.72rem" }}>折叠</span>
          </Button>

          {selectedIds.size > 0 ? (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={clearSelection}
              style={{
                backgroundColor: "var(--danger-subtle)",
                borderColor: "var(--danger-border)",
                color: "var(--danger)",
                fontSize: "0.72rem",
              }}
            >
              取消 ({selectedIds.size})
            </Button>
          ) : (
            <Button size="xs" pill variant="outline" onClick={selectAll} style={{ fontSize: "0.72rem" }}>
              全选
            </Button>
          )}

          {undoStack.length > 0 && (
            <Button
              size="xs"
              pill
              variant="outline"
              onClick={undo}
              title={`撤销上一步修改 (${undoStack.length})`}
              style={{ fontSize: "0.72rem" }}
            >
              <Undo2 size={12} />
              <span>撤销</span>
            </Button>
          )}

          <Button
            size="xs"
            pill
            variant="ghost"
            onClick={() => setSettingsOpen(true)}
            title="工作台设置"
            style={{
              color: "var(--text-muted)",
              padding: "0.35rem",
            }}
          >
            <Settings size={15} />
          </Button>
        </div>
      </div>
      <WorkbenchFilterModal isOpen={filterOpen} onClose={() => setFilterOpen(false)} />
      <WorkbenchSettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
