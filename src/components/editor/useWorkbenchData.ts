"use client";

/**
 * The data the ledger workbench style needs: the globally filtered tree, the
 * filter badges, and selection over the visible rows. Batch actions, snapshot
 * input and small lookups are shared with the board through useWorkbenchActions.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject, type UIEvent } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { filterTreeWithMatchCount } from "@/services/treeOperations";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { flattenVisibleTree, getRowScrollTopToReveal } from "./treeViewLogic";
import { useWorkbenchActions } from "./useWorkbenchActions";

const SEARCH_DEBOUNCE_MS = 140;
const ROW_OVERSCAN = 8;

/** Filter badges that the pinned / duplicate / unmatched toggles already show on their own. */
const TOGGLE_BADGE_KEYS = new Set(["pinned", "duplicates", "unmatched"]);

export interface VariantProps {
  data: WorkbenchData;
  openFilter: () => void;
  openSettings: () => void;
}

export interface PanelEntry {
  id: string;
  name: string;
  count: number;
}

export interface FilterBadge {
  key: string;
  label: string;
  tone?: "danger";
  onClear: () => void;
}

export function useWorkbenchData() {
  const {
    rawSnapshot,
    rootNodes,
    fileName,
    expandedIds,
    toggleExpand,
    expandAll,
    collapseAll,
    selectedIds,
    selectTab,
    selectAll,
    clearSelection,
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
    undoStack,
    undo,
    redoStack,
    redo,
  } = useSnapshotStore();
  const {
    uiSettings,
    rulesSettings,
    exemptPinned,
    exemptInternalPages,
    cascadeSelectChildren,
    setCascadeSelectChildren,
  } = useConfigStore();

  // ---- search: keystrokes stay local, the query commits after a short quiet period ----
  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const committedRef = useRef(searchQuery);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchQuery === committedRef.current) return;
    committedRef.current = searchQuery;
    setDraftQuery(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    if (draftQuery === searchQuery) return;
    const timer = setTimeout(() => {
      committedRef.current = draftQuery;
      setSearchQuery(draftQuery);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draftQuery, searchQuery, setSearchQuery]);

  // ---- derived tree ----
  const allTabs = useMemo(() => (rawSnapshot ? flattenTabTree(rootNodes) : []), [rawSnapshot, rootNodes]);

  const rulePredicate = useMemo(
    () =>
      buildWorkbenchRulePredicate(rulesSettings.rules, {
        ruleId: ruleFilter,
        onlyUnmatched: onlyUnmatchedByRules,
        eligibility: { exemptPinned, exemptInternalPages },
      }),
    [rulesSettings.rules, ruleFilter, onlyUnmatchedByRules, exemptPinned, exemptInternalPages]
  );

  const tabPredicate = useMemo(() => {
    if (!rulePredicate && !aiTagFilter) return undefined;
    return (tab: import("@/types/sidebery").SideberyTab) =>
      (!rulePredicate || rulePredicate(tab)) &&
      (!aiTagFilter || (aiTabTags[String(tab.id)] || []).includes(aiTagFilter));
  }, [rulePredicate, aiTagFilter, aiTabTags]);

  const filtered = useMemo(
    () =>
      rawSnapshot
        ? filterTreeWithMatchCount(rootNodes, searchQuery, {
            panelId: panelFilter || undefined,
            containerId: containerFilter || undefined,
            showOnlyDuplicates: onlyDuplicates,
            duplicateUrls,
            showOnlyPinned: onlyPinned,
            tabPredicate,
          })
        : { tree: [], matchCount: 0, forcedExpandedIds: new Set<string>() },
    [rawSnapshot, rootNodes, searchQuery, panelFilter, containerFilter, onlyDuplicates, onlyPinned, duplicateUrls, tabPredicate]
  );

  // Panel switching alone is normal browsing; only content filters force ancestors open.
  const hasContentFilters = Boolean(
    searchQuery.trim() ||
      containerFilter ||
      onlyDuplicates ||
      onlyPinned ||
      ruleFilter ||
      onlyUnmatchedByRules ||
      aiTagFilter
  );
  const forcedExpandedIds = hasContentFilters ? filtered.forcedExpandedIds : undefined;

  const items = useMemo(
    () => flattenVisibleTree(filtered.tree, expandedIds, forcedExpandedIds),
    [filtered.tree, expandedIds, forcedExpandedIds]
  );

  const panels = useMemo<PanelEntry[]>(() => {
    if (!rawSnapshot?.panels) return [];
    const counts = new Map<string, number>();
    for (const tab of allTabs) {
      const id = tab.panelId || "main";
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    const list = Object.values(rawSnapshot.panels).map((panel: any) => ({
      id: panel.id,
      name: panel.name || panel.id,
      count: counts.get(panel.id) || 0,
    }));
    return uiSettings?.hideEmptyPanels ? list.filter((panel) => panel.count > 0) : list;
  }, [rawSnapshot?.panels, allTabs, uiSettings?.hideEmptyPanels]);

  const pinnedCount = useMemo(() => allTabs.filter((tab) => tab.pinned).length, [allTabs]);

  const unmatchedCount = useMemo(() => {
    const predicate = buildWorkbenchRulePredicate(rulesSettings.rules, {
      onlyUnmatched: true,
      eligibility: { exemptPinned, exemptInternalPages },
    });
    return predicate ? allTabs.filter(predicate).length : 0;
  }, [allTabs, rulesSettings.rules, exemptPinned, exemptInternalPages]);

  // ---- selection ----
  const shared = useWorkbenchActions(allTabs, selectedIds);

  const anchorRef = useRef<string | null>(null);
  const selectRow = useCallback(
    (id: string, multi = false, range = false) => {
      if (range && anchorRef.current) {
        const from = items.findIndex((row) => row.node.id === anchorRef.current);
        const to = items.findIndex((row) => row.node.id === id);
        if (from !== -1 && to !== -1) {
          const [lo, hi] = from <= to ? [from, to] : [to, from];
          useSnapshotStore.setState({ selectedIds: new Set(items.slice(lo, hi + 1).map((row) => row.node.id)) });
          return;
        }
      }
      anchorRef.current = id;
      selectTab(id, multi, range);
    },
    [items, selectTab]
  );

  const toggleRow = useCallback((id: string) => selectTab(id, true), [selectTab]);

  // ---- filters ----
  const clearFilters = useCallback(() => {
    setContainerFilter(null);
    setOnlyDuplicates(false);
    setOnlyPinned(false);
    setRuleFilter(null);
    setOnlyUnmatchedByRules(false);
    setAiTagFilter(null);
  }, [setContainerFilter, setOnlyDuplicates, setOnlyPinned, setRuleFilter, setOnlyUnmatchedByRules, setAiTagFilter]);

  const resetAll = useCallback(() => {
    setSearchQuery("");
    setActivePanelId(null);
    clearFilters();
  }, [setSearchQuery, setActivePanelId, clearFilters]);

  const toggleTag = useCallback(
    (tag: string) => setAiTagFilter(aiTagFilter === tag ? null : tag),
    [aiTagFilter, setAiTagFilter]
  );

  const badges = useMemo<FilterBadge[]>(() => {
    const list: FilterBadge[] = [];
    if (containerFilter) {
      list.push({
        key: "container",
        label: `容器: ${shared.containers[containerFilter]?.name || containerFilter}`,
        onClear: () => setContainerFilter(null),
      });
    }
    if (onlyPinned) list.push({ key: "pinned", label: "仅置顶", onClear: () => setOnlyPinned(false) });
    if (onlyDuplicates) {
      list.push({
        key: "duplicates",
        label: `重复 ${duplicateUrls.size} 组`,
        tone: "danger",
        onClear: () => setOnlyDuplicates(false),
      });
    }
    if (ruleFilter) {
      const rule = rulesSettings.rules.find((r) => r.id === ruleFilter);
      list.push({ key: "rule", label: `规则: ${rule?.name || ruleFilter}`, onClear: () => setRuleFilter(null) });
    }
    if (onlyUnmatchedByRules) {
      list.push({ key: "unmatched", label: "规则未命中", onClear: () => setOnlyUnmatchedByRules(false) });
    }
    if (aiTagFilter) list.push({ key: "tag", label: `#${aiTagFilter}`, onClear: () => setAiTagFilter(null) });
    return list;
  }, [
    containerFilter,
    shared.containers,
    onlyPinned,
    onlyDuplicates,
    duplicateUrls.size,
    ruleFilter,
    rulesSettings.rules,
    onlyUnmatchedByRules,
    aiTagFilter,
    setContainerFilter,
    setOnlyPinned,
    setOnlyDuplicates,
    setRuleFilter,
    setOnlyUnmatchedByRules,
    setAiTagFilter,
  ]);

  return {
    hasSnapshot: Boolean(rawSnapshot),
    fileName,
    tree: filtered.tree,
    items,
    matchCount: filtered.matchCount,
    totalCount: allTabs.length,
    pinnedCount,
    duplicateGroupCount: duplicateUrls.size,
    unmatchedCount,
    panels,
    panelFilter,
    setPanel: setActivePanelId,
    searchRef,
    draftQuery,
    setDraftQuery,
    onlyPinned,
    setOnlyPinned,
    onlyDuplicates,
    setOnlyDuplicates,
    onlyUnmatchedByRules,
    setOnlyUnmatchedByRules,
    aiTagFilter,
    toggleTag,
    valueBadges: badges.filter((badge) => !TOGGLE_BADGE_KEYS.has(badge.key)),
    activeFilterCount: badges.length,
    isFiltered: badges.length > 0 || Boolean(searchQuery.trim()) || Boolean(panelFilter),
    clearFilters,
    resetAll,
    uiSettings,
    selectedIds,
    selectedCount: shared.validSelectedIds.size,
    selectRow,
    toggleRow,
    selectAll,
    clearSelection,
    expandedIds,
    toggleExpand,
    expandAll,
    collapseAll,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo,
    redo,
    cascadeSelectChildren,
    setCascadeSelectChildren,
    ...shared,
  };
}

export type WorkbenchData = ReturnType<typeof useWorkbenchData>;

/**
 * Whether a dialog is really on screen. Ark UI keeps a closed popover mounted
 * (`role="dialog"` plus `hidden`), so a bare `[role="dialog"]` test stays true
 * for the rest of the session once any popup has been opened.
 */
export function hasOpenDialog(): boolean {
  return Boolean(document.querySelector('[role="dialog"]:not([hidden]):not([data-state="closed"])'));
}

/** Ctrl/Cmd+F, undo/redo and Escape, shared by the ledger and board styles. */
export function useWorkbenchShortcuts(
  isActive: boolean,
  searchRef: RefObject<HTMLInputElement | null>,
  handleEscape = true,
  /** Escape first; return true when it was used up (e.g. closing the board's result list). */
  onEscape?: () => boolean,
  /** Optional custom search focus handler (e.g. when the board swaps the search input out). */
  onFocusSearch?: () => void
): void {
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasOpenDialog()) return;
      const target = e.target as HTMLElement | null;
      const inField = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
      );
      const mod = e.ctrlKey || e.metaKey;
      const store = useSnapshotStore.getState();

      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (onFocusSearch) {
          onFocusSearch();
        } else {
          searchRef.current?.focus();
          searchRef.current?.select();
        }
        return;
      }
      if (e.key === "Escape") {
        if (onEscape?.()) return;
        if (handleEscape && !inField && store.selectedIds.size > 0) store.clearSelection();
        return;
      }
      if (mod && !e.altKey && !inField && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
        const isRedo = e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey);
        if (isRedo) {
          if (store.redoStack.length > 0) {
            e.preventDefault();
            store.redo();
          }
        } else if (store.undoStack.length > 0) {
          e.preventDefault();
          store.undo();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, searchRef, handleEscape, onEscape, onFocusSearch]);
}

/** Fixed-height row windowing: which slice of `count` rows the scroll container shows. */
export function useRowWindow(count: number, rowHeight: number) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(640);

  useEffect(() => {
    if (!scrollEl) return;
    const sync = () => {
      if (scrollEl.clientHeight > 0) setViewport(scrollEl.clientHeight);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(scrollEl);
    return () => observer.disconnect();
  }, [scrollEl]);

  const setContainer = useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setScrollEl(el);
  }, []);

  const onScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  /** Scroll just enough to bring row `index` into view. */
  const reveal = useCallback(
    (index: number) => {
      const el = containerRef.current;
      if (!el) return;
      const next = getRowScrollTopToReveal(index, rowHeight, el.scrollTop, el.clientHeight);
      if (next === null) return;
      el.scrollTop = next;
      setScrollTop(next);
    },
    [rowHeight]
  );

  const maxScroll = Math.max(0, count * rowHeight - viewport);
  const top = Math.min(scrollTop, maxScroll);
  const start = Math.max(0, Math.floor(top / rowHeight) - ROW_OVERSCAN);
  const end = Math.min(count, Math.ceil((top + viewport) / rowHeight) + ROW_OVERSCAN);

  return {
    containerRef,
    setContainer,
    onScroll,
    reveal,
    start,
    end,
    offsetTop: start * rowHeight,
    totalHeight: count * rowHeight,
  };
}
