"use client";

/**
 * Workbench style "分栏看板" (board).
 *
 * Every column is evaluated live from its own conditions: Panel Columns come
 * from the snapshot, Filter Columns from the saved definitions. The board never
 * reads or writes the global workbench filters.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  ExternalLink,
  GripVertical,
  ListChecks,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  Redo2,
  Search,
  Settings,
  Undo2,
  X,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { extractDomain } from "@/utils/urlHelper";
import { compileTabSearchMatcher } from "@/utils/tabSearch";
import { boardStaleMessage, searchBoardTabs } from "@/services/boardColumns";
import {
  openBoardColumn,
  saveBoardColumn,
  setBoardColumnClosed,
  setBoardPanelClosed,
} from "@/services/boardNavigation";
import { useBoardRequestStore } from "@/store/useBoardRequestStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { toast } from "@/store/useFeedbackStore";
import { filterTreeWithMatchCount } from "@/services/treeOperations";
import { flattenVisibleTree } from "./treeViewLogic";
import {
  EmptyPane,
  GroupNamePopover,
  MoveToPanelMenu,
  NodeIcon,
  SnapshotActions,
  containerColor,
  copyTabUrl,
  isGroupNode,
  openTabUrl,
} from "./workbenchParts";
import { BoardSearchOverlay } from "./BoardSearchOverlay";
import { BoardColumnDialog, type BoardColumnDraft } from "./BoardColumnDialog";
import { useRowWindow, useWorkbenchShortcuts } from "./useWorkbenchData";
import { useTreeKeyboard } from "./useTreeKeyboard";
import type { BoardColumnView, BoardData } from "./useBoardData";
import type { TabTreeNode } from "@/types/sidebery";

const ROW_COMPACT = 66;
const ROW_COMFORTABLE = 78;
const SEARCH_LIST_ID = "wb-c-search-results";
const DND_TABS_MIME = "application/x-snapripper-tabs";
const DND_COL_MIME = "application/x-snapripper-col";
const BOARD_LAYOUT_STORAGE_KEY = "sr_board_layout_v1";

type BoardColWidthMode = "compact" | "normal" | "wide";

function collectGroupIds(nodes: TabTreeNode[], out: string[]): void {
  for (const n of nodes) {
    if (n.children?.length) {
      out.push(n.id);
      collectGroupIds(n.children, out);
    }
  }
}

function countTreeMeta(
  nodes: TabTreeNode[],
  isDuplicateTab: (tab: TabTreeNode["tab"]) => boolean
): { dupCount: number; pinnedCount: number } {
  let dupCount = 0;
  let pinnedCount = 0;
  const walk = (list: TabTreeNode[]) => {
    for (const n of list) {
      const grp = isGroupNode(n);
      if (n.tab.pinned) pinnedCount++;
      if (!grp && isDuplicateTab(n.tab)) dupCount++;
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return { dupCount, pinnedCount };
}

function collectDescendantIds(node: TabTreeNode, out: string[]): void {
  for (const child of node.children || []) {
    out.push(child.id);
    collectDescendantIds(child, out);
  }
}

export function BoardWorkbenchView({
  data,
  isActive,
  openSettings,
}: {
  data: BoardData;
  isActive: boolean;
  openSettings: () => void;
}) {
  const {
    hasSnapshot,
    columns,
    columnCount,
    itemCount,
    panels,
    allTabs,
    uiSettings,
    selectedIds,
    selectedCount,
    selectAllVisible,
    clearSelection,
    expandAll,
    collapseAll,
    canUndo,
    canRedo,
    undo,
    redo,
    actions,
    cascadeSelectChildren,
    setCascadeSelectChildren,
    loadMock,
    importFile,
    toggleRow,
  } = data;

  const rowHeight = uiSettings.workbenchDensity === "comfortable" ? ROW_COMFORTABLE : ROW_COMPACT;
  const urlDisplay = uiSettings.workbenchUrlDisplay || "domain";
  const rowActions = uiSettings.workbenchRowActionsMode || "dynamic";
  const dimExempt = uiSettings.workbenchDimExempt ?? false;
  const showIndentGuides = uiSettings.workbenchShowIndentGuides ?? true;
  const flash = uiSettings.showChangedRowHighlight ?? true;

  // ---- search: local to the board, never written to the global filters ----
  const searchRef = useRef<HTMLInputElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [boardFilterQuery, setBoardFilterQuery] = useState("");
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchOverride, setSearchOverride] = useState(false);
  const showActionsCapsule = selectedCount > 0 && !searchOverride;

  useEffect(() => {
    if (selectedCount === 0) setSearchOverride(false);
  }, [selectedCount]);

  useEffect(() => {
    if (showActionsCapsule) {
      setOverlayOpen(false);
      setActiveIndex(-1);
    }
  }, [showActionsCapsule]);
  const [colWidth, setColWidth] = useState<BoardColWidthMode>("normal");
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [columnOrder, setColumnOrder] = useState<string[]>([]);
  const layoutHydratedRef = useRef(false);
  const [draggingTabIds, setDraggingTabIds] = useState<string[] | null>(null);
  const [draggingColKey, setDraggingColKey] = useState<string | null>(null);

  useEffect(() => {
    if (!draggingTabIds && !draggingColKey) return;
    const clearDrag = () => {
      setDraggingTabIds(null);
      setDraggingColKey(null);
    };
    window.addEventListener("dragend", clearDrag);
    window.addEventListener("drop", clearDrag);
    return () => {
      window.removeEventListener("dragend", clearDrag);
      window.removeEventListener("drop", clearDrag);
    };
  }, [draggingTabIds, draggingColKey]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BOARD_LAYOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          colWidth?: unknown;
          collapsedKeys?: unknown;
          columnOrder?: unknown;
        };
        if (parsed.colWidth === "compact" || parsed.colWidth === "normal" || parsed.colWidth === "wide") {
          setColWidth(parsed.colWidth);
        }
        if (Array.isArray(parsed.collapsedKeys)) {
          setCollapsedKeys(new Set(parsed.collapsedKeys.map(String)));
        }
        if (Array.isArray(parsed.columnOrder)) {
          setColumnOrder(parsed.columnOrder.map(String));
        }
      }
    } catch {
      // ignore corrupted storage
    } finally {
      layoutHydratedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!layoutHydratedRef.current) return;
    try {
      window.localStorage.setItem(
        BOARD_LAYOUT_STORAGE_KEY,
        JSON.stringify({
          colWidth,
          collapsedKeys: Array.from(collapsedKeys),
          columnOrder,
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [colWidth, collapsedKeys, columnOrder]);
  const colsRef = useRef<HTMLDivElement | null>(null);
  const [colsFade, setColsFade] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });

  const updateColsFade = useCallback(() => {
    const el = colsRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setColsFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    updateColsFade();
    const el = colsRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateColsFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateColsFade, columns.length, colWidth, collapsedKeys]);

  const handleColsWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = colsRef.current;
    if (!el || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    if (el.scrollWidth <= el.clientWidth + 1) return;
    // Allow normal vertical scrolling inside an overflowing column body.
    const target = e.target as HTMLElement | null;
    const colBody = target?.closest?.(".wb-c-col-body") as HTMLElement | null;
    if (colBody && colBody.scrollHeight > colBody.clientHeight + 1) return;
    el.scrollLeft += e.deltaY;
  }, []);

  const orderedColumns = useMemo(() => {
    if (columnOrder.length === 0) return columns;
    const rank = new Map(columnOrder.map((k, i) => [k, i]));
    return [...columns].sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.key) ? rank.get(b.key)! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [columns, columnOrder]);

  const toggleCollapseColumn = useCallback((key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleReorderColumn = useCallback(
    (sourceKey: string, targetKey: string, side: "before" | "after" = "before") => {
      if (!sourceKey || !targetKey || sourceKey === targetKey) return;
      const currentKeys = orderedColumns.map((c) => c.key);
      const fromIdx = currentKeys.indexOf(sourceKey);
      const toIdx = currentKeys.indexOf(targetKey);
      if (fromIdx === -1 || toIdx === -1) return;
      const next = [...currentKeys];
      const [moved] = next.splice(fromIdx, 1);
      let insertIdx = next.indexOf(targetKey);
      if (insertIdx === -1) return;
      if (side === "after") insertIdx += 1;
      next.splice(insertIdx, 0, moved);
      setColumnOrder(next);
    },
    [orderedColumns]
  );

  const tabPanelMap = useMemo(
    () => new Map(allTabs.map((t) => [String(t.id), t.panelId])),
    [allTabs]
  );

  const autoScrollRafRef = useRef<number | null>(null);
  const autoScrollSpeedRef = useRef(0);

  const stopAutoScroll = useCallback(() => {
    autoScrollSpeedRef.current = 0;
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const handleColsDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!draggingTabIds && !draggingColKey) return;
      const el = colsRef.current;
      if (!el || el.scrollWidth <= el.clientWidth + 1) {
        stopAutoScroll();
        return;
      }
      const rect = el.getBoundingClientRect();
      const EDGE = 64;
      const MAX_SPEED = 18;
      let speed = 0;
      if (e.clientX < rect.left + EDGE) {
        const ratio = Math.min(1, (rect.left + EDGE - e.clientX) / EDGE);
        speed = -Math.ceil(ratio * MAX_SPEED);
      } else if (e.clientX > rect.right - EDGE) {
        const ratio = Math.min(1, (e.clientX - (rect.right - EDGE)) / EDGE);
        speed = Math.ceil(ratio * MAX_SPEED);
      }
      autoScrollSpeedRef.current = speed;
      if (speed === 0) {
        stopAutoScroll();
        return;
      }
      if (autoScrollRafRef.current === null) {
        const tick = () => {
          const cur = colsRef.current;
          const s = autoScrollSpeedRef.current;
          if (!cur || s === 0) {
            autoScrollRafRef.current = null;
            return;
          }
          cur.scrollLeft += s;
          autoScrollRafRef.current = requestAnimationFrame(tick);
        };
        autoScrollRafRef.current = requestAnimationFrame(tick);
      }
    },
    [draggingTabIds, draggingColKey, stopAutoScroll]
  );

  useEffect(() => {
    if (!draggingTabIds && !draggingColKey) stopAutoScroll();
  }, [draggingTabIds, draggingColKey, stopAutoScroll]);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

  const handleDropTabsToPanel = useCallback(
    (tabIds: string[], targetPanelId: string) => {
      setDraggingTabIds(null);
      stopAutoScroll();
      if (tabIds.length === 0 || !targetPanelId) return;
      const movedIds = tabIds.filter((id) => tabPanelMap.get(String(id)) !== targetPanelId);
      if (movedIds.length === 0) return;
      data.selectIds(tabIds);
      data.actions.moveToPanel(targetPanelId);
      const targetPanelName = panels.find((p) => p.id === targetPanelId)?.name || targetPanelId;
      toast.success(`已移入「${targetPanelName}」（${movedIds.length} 项）`);
    },
    [tabPanelMap, panels, data, stopAutoScroll]
  );
  const trimmed = query.trim();
  const { results, total, error: searchError } = useMemo(
    () => searchBoardTabs(allTabs, query, panels),
    [allTabs, query, panels]
  );

  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
    setActiveIndex(-1);
  }, []);

  const focusSearch = useCallback(() => {
    if (showActionsCapsule) {
      setSearchOverride(true);
      requestAnimationFrame(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      });
    } else {
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  }, [showActionsCapsule]);

  useWorkbenchShortcuts(
    isActive,
    searchRef,
    true,
    () => {
      if (!overlayOpen) return false;
      closeOverlay();
      return true;
    },
    focusSearch
  );

  // A click outside closes the list, and that same click must not act on what is underneath.
  useEffect(() => {
    if (!overlayOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const wrap = searchWrapRef.current;
      if (wrap && e.target instanceof Node && wrap.contains(e.target)) return;
      closeOverlay();
      const swallow = (clickEvent: Event) => {
        clickEvent.stopPropagation();
        clickEvent.preventDefault();
        window.removeEventListener("click", swallow, true);
      };
      window.addEventListener("click", swallow, true);
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 400);
    };
    window.addEventListener("mousedown", onMouseDown, true);
    return () => window.removeEventListener("mousedown", onMouseDown, true);
  }, [overlayOpen, closeOverlay]);

  useEffect(() => {
    if (!overlayOpen || activeIndex < 0) return;
    document
      .getElementById(`${SEARCH_LIST_ID}-row-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [overlayOpen, activeIndex]);

  const onQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim()) {
      setOverlayOpen(true);
      setActiveIndex(-1);
    } else {
      setBoardFilterQuery("");
      closeOverlay();
    }
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const count = results.length;
    if (e.key === "Escape") {
      if (overlayOpen) {
        e.preventDefault();
        closeOverlay();
      } else if (boardFilterQuery) {
        e.preventDefault();
        setBoardFilterQuery("");
      }
      return;
    }
    if (e.key === "Enter" && activeIndex < 0) {
      e.preventDefault();
      if (searchError) return;
      setBoardFilterQuery(trimmed);
      closeOverlay();
      return;
    }
    if (!overlayOpen || count === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((current) => (current + 1) % count);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((current) => (current <= 0 ? count - 1 : current - 1));
      return;
    }
    if (e.key === "Enter") {
      if (activeIndex < 0 || activeIndex >= count) return;
      e.preventDefault();
      openTabUrl(results[activeIndex].url);
    }
  };

  const makeColumnFromSearch = () => {
    const q = trimmed || boardFilterQuery.trim();
    if (!q || compileTabSearchMatcher(q).error) return;
    saveBoardColumn({ conditions: { query: q } });
    setQuery("");
    setBoardFilterQuery("");
    closeOverlay();
  };
  const canSaveColumn = Boolean(
    (trimmed || boardFilterQuery.trim()) &&
      !(trimmed ? searchError : compileTabSearchMatcher(boardFilterQuery).error)
  );

  // ---- column dialog ----
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BoardColumnDraft | null>(null);
  const openAdd = useCallback(() => {
    setEditing(null);
    setDialogOpen(true);
  }, []);
  const openEdit = useCallback((column: BoardColumnView) => {
    setEditing({
      id: column.id || "",
      conditions: column.conditions || {},
      name: column.customName,
    });
    setDialogOpen(true);
  }, []);
  const closeColumn = useCallback((column: BoardColumnView) => {
    if (column.kind === "panel" && column.panelId) {
      setBoardPanelClosed(column.panelId, column.name, true);
    } else if (column.id) {
      setBoardColumnClosed(column.id, true);
    }
  }, []);

  // ---- bring a column into view on request ----
  const columnEls = useRef(new Map<string, HTMLElement>());
  const registerColumn = useCallback((key: string, el: HTMLElement | null) => {
    if (el) columnEls.current.set(key, el);
    else columnEls.current.delete(key);
  }, []);
  const requestedKey = useBoardRequestStore((s) => s.columnKey);
  const requestNonce = useBoardRequestStore((s) => s.nonce);
  const clearColumnRequest = useBoardRequestStore((s) => s.clearColumnRequest);
  const dismissNonce = useBoardRequestStore((s) => s.dismissNonce);

  useEffect(() => {
    if (!requestedKey) return;
    const el = columnEls.current.get(requestedKey);
    if (!el) return;
    clearColumnRequest(requestNonce);
    el.scrollIntoView({ block: "nearest", inline: "center" });
  }, [requestedKey, requestNonce, clearColumnRequest, columns]);

  useEffect(() => {
    if (dismissNonce > 0) closeOverlay();
  }, [dismissNonce, closeOverlay]);

  return (
    <div
      className="wb-proto wb-board"
      data-actions={rowActions}
      data-guides={showIndentGuides}
      style={{ "--wb-row": `${rowHeight}px` } as React.CSSProperties}
    >
      <div className="wb-c-top" data-has-selection={selectedCount > 0}>
        {!showActionsCapsule ? (
          <div className="wb-c-search-wrap" ref={searchWrapRef}>
            <div className="wb-c-capsule">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                className="wb-c-search"
                type="text"
                role="combobox"
                aria-expanded={overlayOpen}
                aria-controls={SEARCH_LIST_ID}
                aria-autocomplete="list"
                aria-label="搜索标签标题或网址"
                placeholder="搜索标题或网址…"
                title="聚焦搜索 (Ctrl/Cmd + F)"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onFocus={() => {
                  if (trimmed) setOverlayOpen(true);
                }}
                onClick={() => {
                  if (trimmed) setOverlayOpen(true);
                }}
                onKeyDown={onSearchKeyDown}
              />
              {(query || boardFilterQuery) && (
                <button
                  type="button"
                  className="wb-c-clear"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setQuery("");
                    setBoardFilterQuery("");
                    closeOverlay();
                  }}
                  aria-label="清空搜索"
                  title="清空搜索与筛选"
                >
                  <X size={13} />
                </button>
              )}
              {selectedCount > 0 && (
                <button
                  type="button"
                  className="wb-c-back-to-actions"
                  onClick={() => {
                    closeOverlay();
                    setSearchOverride(false);
                  }}
                  title="返回批量操作"
                >
                  已选 {selectedCount}
                </button>
              )}
            </div>

            {overlayOpen && (
              <BoardSearchOverlay
                id={SEARCH_LIST_ID}
                results={results}
                total={total}
                error={searchError}
                selectedIds={selectedIds}
                activeIndex={activeIndex}
                onToggleSelect={toggleRow}
                onMakeColumn={makeColumnFromSearch}
                onHighlight={setActiveIndex}
              />
            )}
          </div>
        ) : (
          <>
            <div className="wb-c-capsule" data-mode="actions" role="toolbar" aria-label="批量操作">
              <b>{selectedCount}</b>
              <button type="button" className="wb-c-act" onClick={actions.remove}>
                删除
              </button>
              <button type="button" className="wb-c-act" onClick={() => actions.pin(true)}>
                固定
              </button>
              <button type="button" className="wb-c-act" onClick={() => actions.pin(false)}>
                解固
              </button>
              {panels.length > 0 && (
                <MoveToPanelMenu panels={panels} onSelect={actions.moveToPanel}>
                  <button type="button" className="wb-c-act">
                    移至
                  </button>
                </MoveToPanelMenu>
              )}
              <GroupNamePopover onConfirm={actions.group}>
                <button type="button" className="wb-c-act">
                  建组
                </button>
              </GroupNamePopover>
              {actions.aiTaggingEnabled && (
                <button type="button" className="wb-c-act" disabled={actions.isTagging} onClick={actions.aiTag}>
                  {actions.isTagging ? "打标中…" : "打标"}
                </button>
              )}
              <button
                type="button"
                className="wb-c-act"
                onClick={actions.saveAsRule}
                title="从当前选中标签页提炼并创建规则"
              >
                存为规则
              </button>
              <button type="button" className="wb-c-act" onClick={clearSelection} aria-label="取消选择" title="取消选择">
                <X size={15} />
              </button>
            </div>
            <button
              type="button"
              className="wb-c-round"
              onClick={() => {
                setSearchOverride(true);
                requestAnimationFrame(() => searchRef.current?.focus());
              }}
              aria-label="切换回搜索"
              title="切换回搜索（保留已选）"
            >
              <Search size={15} />
            </button>
          </>
        )}

        <button type="button" className="wb-c-add" onClick={openAdd} title="添加列">
          <Plus size={15} />
          <span>添加列</span>
        </button>
        <button type="button" className="wb-c-round" disabled={!canUndo} onClick={undo} aria-label="撤销" title="撤销上一步修改">
          <Undo2 size={16} />
        </button>
        <button type="button" className="wb-c-round" disabled={!canRedo} onClick={redo} aria-label="重做" title="重做上一步撤销">
          <Redo2 size={16} />
        </button>
        <button type="button" className="wb-c-round" onClick={openSettings} aria-label="工作台设置" title="工作台设置">
          <Settings size={16} />
        </button>
      </div>

      <div className="wb-c-sub">
        <SidebarDrawerTrigger />
        {hasSnapshot && (
          <>
            <span>
              {columnCount} 列 · {itemCount} 项
            </span>
            {boardFilterQuery && (
              <>
                <button
                  type="button"
                  className="wb-c-pill"
                  data-on="true"
                  title="点击清除当前看板筛选"
                  onClick={() => {
                    setBoardFilterQuery("");
                    setQuery("");
                  }}
                >
                  <span>筛选：「{boardFilterQuery}」</span>
                  <X size={11} className="ml-1" />
                </button>
                <button
                  type="button"
                  className="wb-c-pill"
                  disabled={!canSaveColumn}
                  title="将当前筛选条件保存为一个新的独立筛选列"
                  onClick={makeColumnFromSearch}
                >
                  存为新列
                </button>
              </>
            )}
            <span className="wb-l-spacer" />
            <div className="wb-c-col-width-switch" role="group" aria-label="列宽预设">
              {(
                [
                  { id: "compact", label: "紧凑" },
                  { id: "normal", label: "标准" },
                  { id: "wide", label: "宽" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="wb-c-col-width-btn"
                  data-active={colWidth === opt.id ? "true" : "false"}
                  aria-pressed={colWidth === opt.id}
                  onClick={() => setColWidth(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {columnOrder.length > 0 && (
              <button
                type="button"
                className="wb-c-pill"
                title="恢复默认列顺序"
                onClick={() => setColumnOrder([])}
              >
                重置列序
              </button>
            )}
            <button type="button" className="wb-c-pill" onClick={expandAll}>
              展开
            </button>
            <button type="button" className="wb-c-pill" onClick={collapseAll}>
              折叠
            </button>
            <button
              type="button"
              className="wb-c-pill"
              onClick={selectedCount > 0 ? clearSelection : selectAllVisible}
            >
              {selectedCount > 0 ? `取消 (${selectedCount})` : "全选"}
            </button>
            <Checkbox
              size="sm"
              checked={cascadeSelectChildren}
              onChange={setCascadeSelectChildren}
              label="含子项"
            />
          </>
        )}
      </div>

      {!hasSnapshot ? (
        <EmptyPane title="暂无快照" action={<SnapshotActions onFile={importFile} onMock={loadMock} />} />
      ) : columns.length === 0 ? (
        <EmptyPane
          title="没有可见的列"
          action={
            <button type="button" className="wb-proto-btn" onClick={openAdd}>
              添加列
            </button>
          }
        />
      ) : (
        <div
          className="wb-c-cols-wrap"
          data-fade-left={colsFade.left ? "true" : undefined}
          data-fade-right={colsFade.right ? "true" : undefined}
        >
          <div
            ref={colsRef}
            className="wb-c-cols"
            data-col-width={colWidth}
            onScroll={updateColsFade}
            onWheel={handleColsWheel}
            onDragOver={handleColsDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) stopAutoScroll();
            }}
            onDrop={stopAutoScroll}
          >
            {orderedColumns.map((column) => (
              <BoardColumn
                key={column.key}
                column={column}
                data={data}
                tabPanelMap={tabPanelMap}
                rowHeight={rowHeight}
                urlDisplay={urlDisplay}
                dimExempt={dimExempt}
                flash={flash}
                collapsed={collapsedKeys.has(column.key)}
                boardFilterQuery={boardFilterQuery}
                onToggleCollapse={() => toggleCollapseColumn(column.key)}
                onEdit={openEdit}
                onClose={closeColumn}
                register={registerColumn}
                draggingTabIds={draggingTabIds}
                draggingColKey={draggingColKey}
                onTabDragStart={setDraggingTabIds}
                onTabDragEnd={() => setDraggingTabIds(null)}
                onColDragStart={setDraggingColKey}
                onColDragEnd={() => setDraggingColKey(null)}
                onDropTabs={handleDropTabsToPanel}
                onReorderCol={handleReorderColumn}
              />
            ))}
          </div>
        </div>
      )}

      <BoardColumnDialog
        isOpen={dialogOpen}
        onClose={() => setDialogOpen(false)}
        editing={editing}
        initialQuery={query}
      />
    </div>
  );
}

function BoardColumn({
  column,
  data,
  tabPanelMap,
  rowHeight,
  urlDisplay,
  dimExempt,
  flash,
  collapsed,
  boardFilterQuery,
  onToggleCollapse,
  onEdit,
  onClose,
  register,
  draggingTabIds,
  draggingColKey,
  onTabDragStart,
  onTabDragEnd,
  onColDragStart,
  onColDragEnd,
  onDropTabs,
  onReorderCol,
}: {
  column: BoardColumnView;
  data: BoardData;
  tabPanelMap: Map<string, string | undefined>;
  rowHeight: number;
  urlDisplay: "domain" | "full" | "hidden";
  dimExempt: boolean;
  flash: boolean;
  collapsed: boolean;
  boardFilterQuery: string;
  onToggleCollapse: () => void;
  onEdit: (column: BoardColumnView) => void;
  onClose: (column: BoardColumnView) => void;
  register: (key: string, el: HTMLElement | null) => void;
  draggingTabIds: string[] | null;
  draggingColKey: string | null;
  onTabDragStart: (ids: string[]) => void;
  onTabDragEnd: () => void;
  onColDragStart: (key: string) => void;
  onColDragEnd: () => void;
  onDropTabs: (ids: string[], targetPanelId: string) => void;
  onReorderCol: (sourceKey: string, targetKey: string, side: "before" | "after") => void;
}) {
  const [dropHover, setDropHover] = useState<"none" | "valid" | "invalid" | "col-before" | "col-after">("none");
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const skipBlurCommitRef = useRef(false);

  const startRename = useCallback(() => {
    skipBlurCommitRef.current = false;
    setRenameDraft(column.kind === "filter" ? column.customName ?? column.name : column.name);
    setIsRenaming(true);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  }, [column.kind, column.customName, column.name]);

  const cancelRename = useCallback(() => {
    skipBlurCommitRef.current = true;
    setIsRenaming(false);
  }, []);

  const commitRename = useCallback(() => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    setIsRenaming(false);
    const trimmed = renameDraft.trim();
    if (column.kind === "filter" && column.id) {
      const prevCustom = (column.customName || "").trim();
      if (trimmed === prevCustom) return;
      saveBoardColumn({
        id: column.id,
        conditions: column.conditions || {},
        name: trimmed,
      });
      toast.success(trimmed ? `已重命名为「${trimmed}」` : "已恢复自动命名");
      return;
    }
    if (column.kind === "panel" && column.panelId) {
      if (!trimmed) {
        toast.warning("面板名称不能为空");
        return;
      }
      if (trimmed === column.name) return;
      const ok = useSnapshotStore.getState().renamePanel(column.panelId, trimmed);
      if (ok) toast.success(`已重命名面板「${trimmed}」`);
    }
  }, [renameDraft, column.kind, column.id, column.customName, column.conditions, column.panelId, column.name]);
  useEffect(() => {
    if (!draggingTabIds && !draggingColKey) {
      setDropHover("none");
    }
  }, [draggingTabIds, draggingColKey]);
  const activeDropTarget =
    draggingTabIds && (dropHover === "valid" || dropHover === "invalid") ? dropHover : undefined;
  const activeColDrop =
    draggingColKey && (dropHover === "col-before" || dropHover === "col-after")
      ? dropHover === "col-after"
        ? "after"
        : "before"
      : undefined;
  const isBoardFiltering = boardFilterQuery.trim().length > 0;
  const filteredResult = useMemo(() => {
    if (!isBoardFiltering) {
      return {
        tree: column.tree,
        matchCount: column.count,
        forcedExpandedIds: column.forcedExpandedIds,
      };
    }
    const res = filterTreeWithMatchCount(column.tree, boardFilterQuery);
    const mergedExpanded = new Set<string>(column.forcedExpandedIds || []);
    for (const id of res.forcedExpandedIds) mergedExpanded.add(id);
    return {
      tree: res.tree,
      matchCount: res.matchCount,
      forcedExpandedIds: mergedExpanded,
    };
  }, [column.tree, column.count, column.forcedExpandedIds, isBoardFiltering, boardFilterQuery]);
  const isFilterEmpty = isBoardFiltering && filteredResult.matchCount === 0;
  const { pinnedCount } = useMemo(
    () => countTreeMeta(filteredResult.tree, data.isDuplicateTab),
    [filteredResult.tree, data.isDuplicateTab]
  );
  const columnGroupIds = useMemo(() => {
    const ids: string[] = [];
    collectGroupIds(filteredResult.tree, ids);
    return ids;
  }, [filteredResult.tree]);
  const allColGroupsExpanded = useMemo(
    () => columnGroupIds.length > 0 && columnGroupIds.every((id) => data.expandedIds.has(id)),
    [columnGroupIds, data.expandedIds]
  );
  const toggleColGroups = useCallback(() => {
    if (columnGroupIds.length === 0) return;
    useSnapshotStore.setState((state) => {
      const next = new Set(state.expandedIds);
      if (allColGroupsExpanded) {
        for (const id of columnGroupIds) next.delete(id);
      } else {
        for (const id of columnGroupIds) next.add(id);
      }
      return { expandedIds: next };
    });
  }, [columnGroupIds, allColGroupsExpanded]);
  const items = useMemo(
    () => flattenVisibleTree(filteredResult.tree, data.expandedIds, filteredResult.forcedExpandedIds),
    [filteredResult.tree, data.expandedIds, filteredResult.forcedExpandedIds]
  );
  const virtual = useRowWindow(items.length, rowHeight);
  const kb = useTreeKeyboard(items, virtual.reveal, data.toggleExpand, data.toggleRow);
  const visible = items.slice(virtual.start, virtual.end);
  const activeRendered = visible.some((row) => row.node.id === kb.activeId);

  // Shift ranges stay inside this column's visible rows and replace the selection;
  // the anchor belongs to this column and only a row-body click moves it.
  const anchorRef = useRef<string | null>(null);
  const selectRow = useCallback(
    (id: string, multi: boolean, range: boolean) => {
      if (range && anchorRef.current) {
        const from = items.findIndex((row) => row.node.id === anchorRef.current);
        const to = items.findIndex((row) => row.node.id === id);
        if (from !== -1 && to !== -1) {
          const [lo, hi] = from <= to ? [from, to] : [to, from];
          const ids: string[] = [];
          for (const row of items.slice(lo, hi + 1)) {
            ids.push(row.node.id);
            if (data.cascadeSelectChildren && row.hasChildren) collectDescendantIds(row.node, ids);
          }
          data.selectIds(ids);
          return;
        }
      }
      anchorRef.current = id;
      data.selectTab(id, multi, range);
    },
    [items, data]
  );

  // A clicked card becomes the keyboard's starting point.
  const activate = useCallback(
    (id: string) => {
      kb.setActiveId(id);
      virtual.containerRef.current?.focus({ preventScroll: true });
    },
    [kb.setActiveId, virtual.containerRef]
  );

  const handleDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types || []);
    if (draggingColKey || types.includes(DND_COL_MIME)) {
      if (draggingColKey && draggingColKey !== column.key) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const side = e.clientX >= rect.left + rect.width / 2 ? "col-after" : "col-before";
        setDropHover((prev) => (prev === side ? prev : side));
      }
      return;
    }
    if (draggingTabIds || types.includes(DND_TABS_MIME)) {
      if (column.kind === "panel" && column.panelId) {
        const ids = draggingTabIds || [];
        const hasMovable =
          ids.length === 0 || ids.some((id) => tabPanelMap.get(String(id)) !== column.panelId);
        if (!hasMovable) {
          setDropHover((prev) => (prev === "none" ? prev : "none"));
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropHover((prev) => (prev === "valid" ? prev : "valid"));
      } else {
        e.preventDefault();
        e.dataTransfer.dropEffect = "none";
        setDropHover((prev) => (prev === "invalid" ? prev : "invalid"));
      }
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setDropHover("none");
  };

  const handleDrop = (e: React.DragEvent) => {
    const prevSide: "before" | "after" = dropHover === "col-after" ? "after" : "before";
    setDropHover("none");
    const colKey = e.dataTransfer.getData(DND_COL_MIME) || draggingColKey;
    if (colKey) {
      e.preventDefault();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const side: "before" | "after" =
        e.clientX >= rect.left + rect.width / 2 ? "after" : prevSide;
      onReorderCol(colKey, column.key, side);
      onColDragEnd();
      return;
    }
    const rawTabs = e.dataTransfer.getData(DND_TABS_MIME);
    const ids: string[] = rawTabs
      ? (() => {
          try {
            const parsed = JSON.parse(rawTabs);
            return Array.isArray(parsed) ? parsed.map(String) : [];
          } catch {
            return [];
          }
        })()
      : draggingTabIds || [];
    if (ids.length > 0 && column.kind === "panel" && column.panelId) {
      e.preventDefault();
      onDropTabs(ids, column.panelId);
    } else if (draggingTabIds) {
      onTabDragEnd();
    }
  };

  if (collapsed) {
    return (
      <section
        className="wb-c-col"
        data-collapsed="true"
        data-dragging={draggingColKey === column.key ? "true" : undefined}
        data-filter-empty={isFilterEmpty ? "true" : undefined}
        data-drop-target={activeDropTarget}
        data-col-drop={activeColDrop}
        aria-label={`${column.name}（已折叠）`}
        ref={(el) => register(column.key, el)}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <button
          type="button"
          className="wb-c-col-collapsed-btn"
          title={`展开「${column.name}」`}
          onClick={onToggleCollapse}
        >
          <span className="wb-c-col-count">
          {isBoardFiltering ? `${filteredResult.matchCount} / ${column.count}` : column.count}
        </span>
          <span className="wb-c-col-collapsed-name">{column.name}</span>
        </button>
      </section>
    );
  }

  return (
    <section
      className="wb-c-col"
      data-dragging={draggingColKey === column.key ? "true" : undefined}
      data-filter-empty={isFilterEmpty ? "true" : undefined}
      data-drop-target={activeDropTarget}
      data-col-drop={activeColDrop}
      aria-label={column.name}
      ref={(el) => register(column.key, el)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header
        className="wb-c-col-head"
        draggable={!isRenaming}
        onDragStart={(e) => {
          if (isRenaming) {
            e.preventDefault();
            return;
          }
          const target = e.target as HTMLElement | null;
          if (target?.closest("button, input")) {
            e.preventDefault();
            return;
          }
          e.dataTransfer.setData(DND_COL_MIME, column.key);
          e.dataTransfer.effectAllowed = "move";
          const headerEl = e.currentTarget as HTMLElement;
          const rect = headerEl.getBoundingClientRect();
          e.dataTransfer.setDragImage(headerEl, Math.min(48, rect.width / 2), rect.height / 2);
          onColDragStart(column.key);
        }}
        onDragEnd={() => {
          setDropHover("none");
          onColDragEnd();
        }}
      >
        <span
          className="wb-c-col-grip"
          title="拖动列头可调整列顺序"
          aria-label={`拖动调整「${column.name}」顺序`}
        >
          <GripVertical size={13} />
        </span>
        {isRenaming ? (
          <input
            ref={renameInputRef}
            className="wb-c-col-name-input"
            type="text"
            aria-label={`重命名「${column.name}」`}
            placeholder={column.kind === "filter" ? "留空恢复自动命名" : "输入面板名称"}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                e.preventDefault();
                commitRename();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelRename();
              }
            }}
          />
        ) : (
          <span
            className="wb-c-col-name"
            title={`${column.name}（双击重命名）`}
            onDoubleClick={(e) => {
              e.stopPropagation();
              startRename();
            }}
          >
            {column.name}
          </span>
        )}
        <span className="wb-c-col-count">
          {isBoardFiltering ? `${filteredResult.matchCount} / ${column.count}` : column.count}
        </span>
        {pinnedCount > 0 && (
          <span className="wb-c-col-meta-badge" data-tone="warning" title={`${pinnedCount} 个置顶标签`}>
            <Pin size={9} />
            {pinnedCount}
          </span>
        )}
        {columnGroupIds.length > 0 && (
          <button
            type="button"
            className="wb-c-col-btn"
            title={allColGroupsExpanded ? "折叠本列分组" : "展开本列分组"}
            aria-label={`${allColGroupsExpanded ? "折叠" : "展开"}「${column.name}」分组`}
            onClick={toggleColGroups}
          >
            {allColGroupsExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
          </button>
        )}
        <button
          type="button"
          className="wb-c-col-btn"
          title="全选本列"
          aria-label={`全选「${column.name}」`}
          disabled={column.tabIds.length === 0}
          onClick={() => data.selectIds(column.tabIds)}
        >
          <ListChecks size={13} />
        </button>
        <button
          type="button"
          className="wb-c-col-btn"
          title="折叠本列"
          aria-label={`折叠「${column.name}」`}
          onClick={onToggleCollapse}
        >
          <PanelLeftClose size={13} />
        </button>
        {column.kind === "filter" && (
          <button
            type="button"
            className="wb-c-col-btn"
            title="编辑列"
            aria-label={`编辑「${column.name}」`}
            onClick={() => onEdit(column)}
          >
            <Pencil size={13} />
          </button>
        )}
        <button
          type="button"
          className="wb-c-col-btn"
          title="关闭列"
          aria-label={`关闭「${column.name}」`}
          onClick={() => onClose(column)}
        >
          <X size={13} />
        </button>
      </header>

      {column.staleReasons.length > 0 && (
        <div className="wb-c-col-stale">{boardStaleMessage(column.staleReasons)}</div>
      )}

      <div className="wb-c-col-content">
        {activeDropTarget === "valid" && draggingTabIds && (
          <div className="wb-c-drop-hint">
            移入「{column.name}」（{draggingTabIds.length} 项）
          </div>
        )}
        {activeDropTarget === "invalid" && (
          <div className="wb-c-drop-hint" data-tone="invalid">
            筛选列不可直接拖入写入
          </div>
        )}

        {items.length === 0 ? (
          <div className="wb-c-col-empty">
            {column.kind === "panel" ? "此面板没有标签页" : "无匹配标签"}
          </div>
        ) : (
          <div
            ref={virtual.setContainer}
            className="wb-c-col-body"
            role="tree"
            aria-label={`${column.name} 标签树`}
            aria-activedescendant={activeRendered && kb.activeId ? `wb-c-card-${kb.activeId}` : undefined}
            tabIndex={0}
            onScroll={virtual.onScroll}
            onKeyDown={kb.onKeyDown}
            onFocus={kb.onFocus}
            onBlur={kb.onBlur}
          >
            <div className="relative" style={{ height: virtual.totalHeight }}>
              <div className="absolute inset-x-0" style={{ top: virtual.offsetTop }}>
                {visible.map(({ node, depth, hasChildren, isExpanded }) => (
                  <BoardCard
                    key={node.id}
                    node={node}
                    depth={depth}
                    hasChildren={hasChildren}
                    isExpanded={isExpanded}
                    data={data}
                    selected={data.selectedIds.has(node.id)}
                    active={kb.isActiveRow(node.id)}
                    onActivate={activate}
                    onSelectRow={selectRow}
                    urlDisplay={urlDisplay}
                    dimExempt={dimExempt}
                    flash={flash}
                    isDragging={Boolean(draggingTabIds?.includes(node.id))}
                    onTabDragStart={onTabDragStart}
                    onTabDragEnd={onTabDragEnd}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

interface BoardCardProps {
  node: TabTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  data: BoardData;
  selected: boolean;
  active: boolean;
  onActivate: (id: string) => void;
  onSelectRow: (id: string, multi: boolean, range: boolean) => void;
  urlDisplay: "domain" | "full" | "hidden";
  dimExempt: boolean;
  flash: boolean;
  isDragging: boolean;
  onTabDragStart: (ids: string[]) => void;
  onTabDragEnd: () => void;
}

function BoardCard({
  node,
  depth,
  hasChildren,
  isExpanded,
  data,
  selected,
  active,
  onActivate,
  onSelectRow,
  urlDisplay,
  dimExempt,
  flash,
  isDragging,
  onTabDragStart,
  onTabDragEnd,
}: BoardCardProps) {
  const group = isGroupNode(node);
  const domain = extractDomain(node.tab.url);
  const container = node.tab.containerId ? data.containers[node.tab.containerId] : null;
  const tags = data.showTags && !group ? data.tagsFor(node.tab.id) : undefined;
  const dim = dimExempt && (node.isExempt || node.tab.pinned) && !group;
  const duplicate = !group && data.isDuplicateTab(node.tab);
  const title = node.tab.title || "无标题";
  const visualDepth = Math.min(depth, 5);

  return (
    <div
      className="wb-c-slot"
      data-depth={depth}
      style={{ "--wb-indent": `${visualDepth * 16}px` } as React.CSSProperties}
    >
      <div
        id={`wb-c-card-${node.id}`}
        role="treeitem"
        aria-selected={selected}
        aria-expanded={hasChildren ? isExpanded : undefined}
        aria-level={depth + 1}
        data-row-id={node.id}
        className={`wb-c-card${flash && data.lastChangedIds.has(node.id) ? " sr-row-flash" : ""}`}
        data-selected={selected}
        data-active={active}
        data-group={group}
        data-dim={dim}
        data-dragging={isDragging ? "true" : undefined}
        draggable
        onDragStart={(e) => {
          const ids = selected && data.selectedIds.size > 0
            ? Array.from(data.selectedIds)
            : [node.id];
          e.dataTransfer.setData(DND_TABS_MIME, JSON.stringify(ids));
          e.dataTransfer.effectAllowed = "move";
          if (ids.length >= 2 && typeof document !== "undefined") {
            const ghost = document.createElement("div");
            ghost.className = "wb-c-drag-ghost";
            ghost.textContent = `移动 ${ids.length} 项`;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, 28, 16);
            requestAnimationFrame(() => ghost.remove());
          }
          onTabDragStart(ids);
        }}
        onDragEnd={onTabDragEnd}
        onClick={(e) => {
          onActivate(node.id);
          onSelectRow(node.id, e.ctrlKey || e.metaKey, e.shiftKey);
        }}
      >
        <div className="wb-c-card-title">
          <Checkbox
            size="sm"
            ariaLabel={`选择 ${title}`}
            checked={selected}
            onChange={() => data.toggleRow(node.id)}
            onClick={(e) => e.stopPropagation()}
          />
          {hasChildren ? (
            <button
              type="button"
              className="wb-c-caret"
              tabIndex={-1}
              aria-label={`${isExpanded ? "折叠" : "展开"}${title}`}
              aria-expanded={isExpanded}
              onClick={(e) => {
                e.stopPropagation();
                data.toggleExpand(node.id);
              }}
            >
              <ChevronRight size={13} style={{ transform: isExpanded ? "rotate(90deg)" : "none" }} />
            </button>
          ) : (
            <span className="wb-c-caret" aria-hidden="true" />
          )}
          <NodeIcon node={node} size={16} />
          <span className="wb-c-t" title={`${title}\n${node.tab.url}`}>
            {title}
            {group && hasChildren && <em> ({node.children.length})</em>}
          </span>
          {node.tab.pinned && (
            <Pin size={11} className="shrink-0 text-[var(--warning)]" aria-label="置顶" />
          )}
          {duplicate && <span className="wb-c-dup">重复</span>}
        </div>

        <div className="wb-c-card-meta">
          {container && (
            <span className="wb-c-container">
              <i style={{ background: containerColor(container.color) }} />
              {container.name}
            </span>
          )}
          {urlDisplay !== "hidden" && !group && (
            <span className="wb-c-domain" title={urlDisplay === "full" ? node.tab.url : domain}>
              {urlDisplay === "full" ? node.tab.url : domain}
            </span>
          )}
          {tags?.slice(0, 2).map((tag) => (
            <button
              key={tag}
              type="button"
              className="wb-c-tag"
              tabIndex={-1}
              title={`点击定位或新建 #${tag} 筛选列`}
              onClick={(e) => {
                e.stopPropagation();
                openBoardColumn({ aiTag: tag });
              }}
            >
              #{tag}
            </button>
          ))}
        </div>

        <div className="wb-c-card-actions">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              copyTabUrl(node.tab.url);
            }}
            title="复制 URL"
            aria-label={`复制网址：${title}`}
          >
            <Copy size={12} />
          </button>
          {!group && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                openTabUrl(node.tab.url);
              }}
              title="新窗口打开"
              aria-label={`打开：${title}`}
            >
              <ExternalLink size={12} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
