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
  Copy,
  ExternalLink,
  ListChecks,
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
import { boardStaleMessage, searchBoardTabs } from "@/services/boardColumns";
import {
  openBoardColumn,
  saveBoardColumn,
  setBoardColumnClosed,
  setBoardPanelClosed,
} from "@/services/boardNavigation";
import { useBoardRequestStore } from "@/store/useBoardRequestStore";
import { flattenVisibleTree } from "../treeViewLogic";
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
} from "./parts";
import { BoardSearchOverlay } from "./BoardSearchOverlay";
import { BoardColumnDialog, type BoardColumnDraft } from "./BoardColumnDialog";
import { useRowWindow, useWorkbenchShortcuts } from "./useWorkbenchData";
import { useTreeKeyboard } from "./useTreeKeyboard";
import type { BoardColumnView, BoardData } from "./useBoardData";
import type { TabTreeNode } from "@/types/sidebery";

const ROW_COMPACT = 66;
const ROW_COMFORTABLE = 78;
const SEARCH_LIST_ID = "wb-c-search-results";

function collectDescendantIds(node: TabTreeNode, out: string[]): void {
  for (const child of node.children || []) {
    out.push(child.id);
    collectDescendantIds(child, out);
  }
}

export function VariantC({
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
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const trimmed = query.trim();
  const { results, total } = useMemo(
    () => searchBoardTabs(allTabs, query, panels),
    [allTabs, query, panels]
  );

  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
    setActiveIndex(-1);
  }, []);

  useWorkbenchShortcuts(isActive, searchRef, true, () => {
    if (!overlayOpen) return false;
    closeOverlay();
    return true;
  });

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
      closeOverlay();
    }
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const count = results.length;
    if (e.key === "Escape") {
      if (overlayOpen) {
        e.preventDefault();
        closeOverlay();
      }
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
    if (!trimmed) return;
    saveBoardColumn({ conditions: { query: trimmed } });
    setQuery("");
    closeOverlay();
  };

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
  const dismissNonce = useBoardRequestStore((s) => s.dismissNonce);
  const handledNonce = useRef(0);

  useEffect(() => {
    if (!requestedKey || requestNonce === handledNonce.current) return;
    const el = columnEls.current.get(requestedKey);
    if (!el) return;
    handledNonce.current = requestNonce;
    el.scrollIntoView({ block: "nearest", inline: "center" });
  }, [requestedKey, requestNonce, columns]);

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
            {query && (
              <button
                type="button"
                className="wb-c-clear"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQuery("");
                  closeOverlay();
                }}
                aria-label="清空搜索"
                title="清空"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {overlayOpen && (
            <BoardSearchOverlay
              id={SEARCH_LIST_ID}
              results={results}
              total={total}
              selectedIds={selectedIds}
              activeIndex={activeIndex}
              onToggleSelect={toggleRow}
              onMakeColumn={makeColumnFromSearch}
              onHighlight={setActiveIndex}
            />
          )}
        </div>

        {selectedCount > 0 && (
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
            <span className="wb-l-spacer" />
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
        <div className="wb-c-cols">
          {columns.map((column) => (
            <BoardColumn
              key={column.key}
              column={column}
              data={data}
              rowHeight={rowHeight}
              urlDisplay={urlDisplay}
              dimExempt={dimExempt}
              flash={flash}
              onEdit={openEdit}
              onClose={closeColumn}
              register={registerColumn}
            />
          ))}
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
  rowHeight,
  urlDisplay,
  dimExempt,
  flash,
  onEdit,
  onClose,
  register,
}: {
  column: BoardColumnView;
  data: BoardData;
  rowHeight: number;
  urlDisplay: "domain" | "full" | "hidden";
  dimExempt: boolean;
  flash: boolean;
  onEdit: (column: BoardColumnView) => void;
  onClose: (column: BoardColumnView) => void;
  register: (key: string, el: HTMLElement | null) => void;
}) {
  const items = useMemo(
    () => flattenVisibleTree(column.tree, data.expandedIds, column.forcedExpandedIds),
    [column.tree, data.expandedIds, column.forcedExpandedIds]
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

  return (
    <section className="wb-c-col" aria-label={column.name} ref={(el) => register(column.key, el)}>
      <header className="wb-c-col-head">
        <span className="wb-c-col-name" title={column.name}>
          {column.name}
        </span>
        <span className="wb-c-col-count">{column.count}</span>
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
          <div style={{ height: virtual.totalHeight, position: "relative" }}>
            <div style={{ position: "absolute", top: virtual.offsetTop, left: 0, right: 0 }}>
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
                />
              ))}
            </div>
          </div>
        </div>
      )}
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
}: BoardCardProps) {
  const group = isGroupNode(node);
  const domain = extractDomain(node.tab.url);
  const container = node.tab.containerId ? data.containers[node.tab.containerId] : null;
  const tags = data.showTags && !group ? data.tagsFor(node.tab.id) : undefined;
  const dim = dimExempt && (node.isExempt || node.tab.pinned) && !group;
  const duplicate = !group && data.isDuplicateTab(node.tab.url);
  const title = node.tab.title || "无标题";

  return (
    <div
      className="wb-c-slot"
      data-depth={depth}
      style={{ "--wb-indent": `${depth * 16}px` } as React.CSSProperties}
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
            <Pin size={11} style={{ color: "var(--warning)", flexShrink: 0 }} aria-label="置顶" />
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
              title={`点击定位 #${tag} 列`}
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
