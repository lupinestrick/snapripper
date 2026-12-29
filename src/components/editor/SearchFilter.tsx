"use client";

import React, { useState, useRef, useEffect } from "react";
import { Search, X, ChevronsUpDown, ChevronsDownUp, Settings, Undo2, Redo2, Filter } from "lucide-react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { filterTreeWithMatchCount } from "@/services/treeOperations";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { compileTabSearchMatcher, getTabSearchErrorMessage } from "@/utils/tabSearch";
import { Button } from "@/components/ui/button";
import { UnifiedSelect } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip } from "@/components/ui/tooltip";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { WorkbenchSettingsModal } from "./WorkbenchSettingsModal";
import { WorkbenchFilterModal } from "./WorkbenchFilterModal";
import { cn } from "@/lib/utils";

import type { SideberyTab } from "@/types/sidebery";

/** PFM(9): keep keystrokes local and commit the search after a short quiet period. */
const SEARCH_DEBOUNCE_MS = 140;

export interface SearchFilterProps {
  isActive?: boolean;
  allTabs?: SideberyTab[];
  matchCount?: number;
  /** When given, the parent owns the settings dialog and opens it through this callback. */
  onOpenSettings?: () => void;
}

export function SearchFilter({
  isActive = true,
  allTabs: providedAllTabs,
  matchCount: providedMatchCount,
  onOpenSettings,
}: SearchFilterProps = {}) {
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
    redoStack,
    redo,
  } = useSnapshotStore();

  const {
    cascadeSelectChildren,
    setCascadeSelectChildren,
    uiSettings,
    rulesSettings,
    exemptPinned,
    exemptInternalPages,
  } = useConfigStore();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftSearchQuery, setDraftSearchQuery] = useState(searchQuery);
  const committedSearchRef = useRef(searchQuery);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchQuery !== committedSearchRef.current) {
      committedSearchRef.current = searchQuery;
      setDraftSearchQuery(searchQuery);
    }
  }, [searchQuery]);

  useEffect(() => {
    if (draftSearchQuery === searchQuery) return;
    const timer = setTimeout(() => {
      committedSearchRef.current = draftSearchQuery;
      setSearchQuery(draftSearchQuery);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draftSearchQuery, searchQuery, setSearchQuery]);

  useEffect(() => {
    if (!isActive) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Check open Radix dialogs and ignore any hidden or closed popup nodes that remain mounted.
      const hasOpenDialog = Boolean(
        document.querySelector('[role="dialog"][data-state="open"], [role="dialog"]:not([hidden]):not([data-state="closed"])')
      );
      const mod = e.ctrlKey || e.metaKey;

      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (hasOpenDialog) return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (!hasOpenDialog && selectedIds.size > 0) {
          clearSelection();
        }
        return;
      }

      if (mod && !e.altKey && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
        if (hasOpenDialog) return;
        const active = document.activeElement as HTMLElement | null;
        const tag = active?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || active?.isContentEditable) {
          return;
        }
        const isRedoKey = e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey);
        if (isRedoKey) {
          if (redoStack.length > 0) {
            e.preventDefault();
            redo();
          }
        } else if (undoStack.length > 0) {
          e.preventDefault();
          undo();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isActive, selectedIds.size, clearSelection, undoStack.length, undo, redoStack.length, redo]);

  const panelLayout = uiSettings?.workbenchPanelLayout || "sidebar";
  const allTabs = React.useMemo(
    () => providedAllTabs ?? flattenTabTree(rootNodes),
    [providedAllTabs, rootNodes]
  );
  const totalTabs = allTabs.length;
  const pinnedCount = React.useMemo(() => allTabs.filter((t) => t.pinned).length, [allTabs]);
  const duplicateCount = duplicateUrls.size;
  const activeRuleName = React.useMemo(
    () => (ruleFilter ? rulesSettings.rules.find((r) => r.id === ruleFilter)?.name || ruleFilter : null),
    [ruleFilter, rulesSettings.rules]
  );
  const activeContainerName = React.useMemo(
    () => (containerFilter ? (rawSnapshot?.containers as any)?.[containerFilter]?.name || containerFilter : null),
    [containerFilter, rawSnapshot?.containers]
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

  const activeFilterCount = [
    Boolean(containerFilter),
    onlyDuplicates,
    onlyPinned,
    Boolean(ruleFilter),
    onlyUnmatchedByRules,
    Boolean(aiTagFilter),
  ].filter(Boolean).length;
  const hasFilterBadges = activeFilterCount > 0;
  const rulePredicate = React.useMemo(
    () =>
      buildWorkbenchRulePredicate(rulesSettings.rules, {
        ruleId: ruleFilter,
        onlyUnmatched: onlyUnmatchedByRules,
        eligibility: { exemptPinned, exemptInternalPages },
      }),
    [rulesSettings.rules, ruleFilter, onlyUnmatchedByRules, exemptPinned, exemptInternalPages]
  );
  const combinedPredicate = React.useMemo(() => {
    if (!rulePredicate && !aiTagFilter) return undefined;
    return (t: import("@/types/sidebery").SideberyTab) =>
      (!rulePredicate || rulePredicate(t)) &&
      (!aiTagFilter || (aiTabTags[String(t.id)] || []).includes(aiTagFilter));
  }, [rulePredicate, aiTagFilter, aiTabTags]);

  const computedMatchCount = React.useMemo(() => {
    if (providedMatchCount !== undefined) return providedMatchCount;
    return filterTreeWithMatchCount(rootNodes, searchQuery, {
      panelId: panelFilter || undefined,
      containerId: containerFilter || undefined,
      showOnlyDuplicates: onlyDuplicates,
      showOnlyPinned: onlyPinned,
      duplicateUrls,
      tabPredicate: combinedPredicate,
    }).matchCount;
  }, [providedMatchCount, rootNodes, searchQuery, panelFilter, containerFilter, onlyDuplicates, onlyPinned, duplicateUrls, combinedPredicate]);
  const matchCount = computedMatchCount;
  const searchErrorMessage = React.useMemo(
    () => getTabSearchErrorMessage(compileTabSearchMatcher(searchQuery).error),
    [searchQuery]
  );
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
      <div className="sr-page-toolbar flex min-h-[50px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.55rem]">
        {/* Left: Drawer Trigger (Mobile) + Search + Optional Dropdown Panel Selector + Compact Counters */}
        <div className="flex min-w-[200px] flex-1 flex-wrap items-center gap-[0.45rem]">
          <SidebarDrawerTrigger />

          <div className="sr-classic-search-wrap flex min-w-[130px] max-w-[260px] flex-1 items-center gap-[0.35rem] rounded-full bg-secondary px-3 py-[0.28rem]">
            <Search size={13} className="shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              className="sr-classic-search-input w-full border-0 bg-transparent text-[0.78rem] text-foreground outline-none"
              type="text"
              aria-label="搜索标签标题或网址"
              placeholder="搜索标题或网址…"
              title="聚焦搜索 (Ctrl/Cmd + F)"
              value={draftSearchQuery}
              onChange={(e) => setDraftSearchQuery(e.target.value)}
            />
            {draftSearchQuery && (
              <button
                type="button"
                onClick={() => {
                  committedSearchRef.current = "";
                  setDraftSearchQuery("");
                  setSearchQuery("");
                }}
                className="flex cursor-pointer items-center border-0 bg-transparent p-0 text-muted-foreground"
                title="清空"
                aria-label="清空搜索"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Panel Dropdown Mode (placed next to search bar) */}
          {panelLayout === "dropdown" && panelOptions.length > 0 && (
            <UnifiedSelect
              value={panelFilter || "__all__"}
              onChange={(val) => setActivePanelId(val === "__all__" ? null : val)}
              controlWidth="170px"
              options={[
                { value: "__all__", label: `全部面板 (${totalTabs})` },
                ...panelOptions.map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.count})`,
                })),
              ]}
            />
          )}

          <Tooltip content="筛选（规则 / AI 标签 / 容器 / 状态）">
            <Button
              size="xs"
              pill
              variant={hasFilterBadges ? "subtle" : "outline"}
              onClick={() => setFilterOpen(true)}
              className="text-[0.72rem]"
            >
              <Filter size={11} />
              <span>筛选</span>
              {activeFilterCount > 0 && (
                <span className="inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-primary px-1 text-[0.65rem] font-semibold leading-none text-primary-foreground">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          </Tooltip>

          {activeContainerName && (
            <Tooltip content="点击清除容器筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setContainerFilter(null)}
                className="max-w-[130px] border-[var(--accent-border)] bg-accent text-[0.72rem] text-accent-foreground"
              >
                <span className="truncate">
                  容器: {activeContainerName}
                </span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {onlyPinned && (
            <Tooltip content="点击清除置顶筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setOnlyPinned(false)}
                className="border-[var(--accent-border)] bg-accent text-[0.72rem] text-accent-foreground"
              >
                <span>仅置顶</span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {onlyUnmatchedByRules && (
            <Tooltip content="点击清除规则未命中筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setOnlyUnmatchedByRules(false)}
                className="border-[var(--accent-border)] bg-accent text-[0.72rem] text-accent-foreground"
              >
                <span>规则未命中</span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {aiTagFilter && (
            <Tooltip content="点击清除 AI 标签筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setAiTagFilter(null)}
                className="border-[var(--accent-border)] bg-accent text-[0.72rem] text-accent-foreground"
              >
                <span>#{aiTagFilter}</span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {activeRuleName && (
            <Tooltip content="点击清除规则筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setRuleFilter(null)}
                className="max-w-[150px] border-[var(--accent-border)] bg-accent text-[0.72rem] text-accent-foreground"
              >
                <span className="truncate">
                  规则: {activeRuleName}
                </span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {onlyDuplicates && (
            <Tooltip content="点击清除重复 URL 筛选">
              <Button
                size="xs"
                pill
                variant="subtle"
                onClick={() => setOnlyDuplicates(false)}
                className="border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[0.72rem] text-destructive"
              >
                <span>重复 {duplicateCount}</span>
                <X size={11} aria-hidden="true" />
              </Button>
            </Tooltip>
          )}

          {activeFilterCount >= 2 && (
            <Button
              size="xs"
              pill
              variant="ghost"
              onClick={() => {
                setContainerFilter(null);
                setOnlyDuplicates(false);
                setOnlyPinned(false);
                setRuleFilter(null);
                setOnlyUnmatchedByRules(false);
                setAiTagFilter(null);
              }}
              className="px-[0.45rem] py-[0.2rem] text-[0.7rem] text-muted-foreground"
            >
              清空筛选
            </Button>
          )}

          <span
            className={cn(
              "whitespace-nowrap pl-[0.2rem] text-[0.72rem]",
              searchErrorMessage ? "text-[var(--danger)]" : "text-muted-foreground"
            )}
          >
            {searchErrorMessage
              ? searchErrorMessage
              : hasFilterBadges || searchQuery.trim()
                ? `${matchCount} / ${totalTabs} 项`
                : `${totalTabs} 项`}
            {!searchErrorMessage && pinnedCount > 0 ? ` · ${pinnedCount} 置顶` : ""}
          </span>
        </div>

        {/* Right: Controls + Settings Hop-up Trigger at Far Right */}
        <div className="flex min-w-0 flex-wrap items-center gap-[0.3rem]">
          <Tooltip content="勾选父项时联动子项">
            <div
              className={cn(
                "inline-flex items-center rounded-full border px-[0.6rem] py-[0.24rem] text-[0.72rem]",
                cascadeSelectChildren
                  ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                  : "border-[var(--border-subtle)] bg-transparent text-muted-foreground"
              )}
            >
              <Checkbox
                size="sm"
                checked={cascadeSelectChildren}
                onChange={setCascadeSelectChildren}
                label="含子项"
                className="gap-[0.3rem] text-[0.72rem]"
              />
            </div>
          </Tooltip>

          <Tooltip content="全部展开">
            <Button size="xs" pill variant="ghost" onClick={expandAll} className="px-2 py-1">
              <ChevronsUpDown size={13} />
              <span className="text-[0.72rem]">展开</span>
            </Button>
          </Tooltip>

          <Tooltip content="全部折叠">
            <Button size="xs" pill variant="ghost" onClick={collapseAll} className="px-2 py-1">
              <ChevronsDownUp size={13} />
              <span className="text-[0.72rem]">折叠</span>
            </Button>
          </Tooltip>

          {selectedIds.size > 0 ? (
            <Button
              size="xs"
              pill
              variant="subtle"
              onClick={clearSelection}
              className="border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[0.72rem] text-destructive"
            >
              取消 ({selectedIds.size})
            </Button>
          ) : (
            <Button size="xs" pill variant="outline" onClick={selectAll} className="text-[0.72rem]">
              全选
            </Button>
          )}

          {undoStack.length > 0 && (
            <Tooltip content={`撤销上一步修改 (${undoStack.length})`}>
              <Button
                size="xs"
                pill
                variant="outline"
                onClick={undo}
                className="text-[0.72rem]"
              >
                <Undo2 size={12} />
                <span>撤销</span>
              </Button>
            </Tooltip>
          )}

          {redoStack.length > 0 && (
            <Tooltip content={`重做上一步撤销 (${redoStack.length})`}>
              <Button
                size="xs"
                pill
                variant="outline"
                onClick={redo}
                className="text-[0.72rem]"
              >
                <Redo2 size={12} />
                <span>重做</span>
              </Button>
            </Tooltip>
          )}

          <Tooltip content="工作台设置">
            <Button
              size="xs"
              pill
              variant="ghost"
              onClick={() => (onOpenSettings ? onOpenSettings() : setSettingsOpen(true))}
              aria-label="工作台设置"
              title="工作台设置"
              className="p-[0.35rem] text-muted-foreground"
            >
              <Settings size={15} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>
      <WorkbenchFilterModal isOpen={filterOpen} onClose={() => setFilterOpen(false)} />
      {!onOpenSettings && (
        <WorkbenchSettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
      )}
    </>
  );
}
