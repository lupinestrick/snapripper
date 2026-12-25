"use client";

/**
 * Workbench style "表格清单" (ledger).
 *
 * Structure: title strip → panel tabs → command line → column header → table
 * of rows → batch bar → status foot. Monochrome, hairline rules, square corners.
 */

import React from "react";
import {
  BookmarkPlus,
  ChevronRight,
  Copy,
  ExternalLink,
  Filter,
  FolderInput,
  FolderPlus,
  Loader2,
  Pin,
  PinOff,
  Redo2,
  Settings,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { extractDomain } from "@/utils/urlHelper";
import type { TabTreeNode } from "@/types/sidebery";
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
import { useRowWindow, type VariantProps, type WorkbenchData } from "./useWorkbenchData";
import { useTreeKeyboard } from "./useTreeKeyboard";

const ROW_COMPACT = 28;
const ROW_COMFORTABLE = 36;

export function LedgerWorkbenchView({ data, openFilter, openSettings }: VariantProps) {
  const {
    hasSnapshot,
    fileName,
    items,
    matchCount,
    totalCount,
    pinnedCount,
    duplicateGroupCount,
    unmatchedCount,
    panels,
    panelFilter,
    setPanel,
    searchRef,
    draftQuery,
    setDraftQuery,
    onlyPinned,
    setOnlyPinned,
    onlyDuplicates,
    setOnlyDuplicates,
    onlyUnmatchedByRules,
    setOnlyUnmatchedByRules,
    valueBadges,
    activeFilterCount,
    clearFilters,
    isFiltered,
    resetAll,
    uiSettings,
    selectedIds,
    selectedCount,
    toggleExpand,
    selectAll,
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
  } = data;

  const rowHeight = uiSettings.workbenchDensity === "comfortable" ? ROW_COMFORTABLE : ROW_COMPACT;
  const urlDisplay = uiSettings.workbenchUrlDisplay || "domain";
  const rowActions = uiSettings.workbenchRowActionsMode || "dynamic";
  const dimExempt = uiSettings.workbenchDimExempt ?? false;
  const showIndentGuides = uiSettings.workbenchShowIndentGuides ?? true;
  const flash = uiSettings.showChangedRowHighlight ?? true;

  const tabsRef = React.useRef<HTMLDivElement | null>(null);
  const [tabIndicator, setTabIndicator] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const updateTabIndicator = React.useCallback(() => {
    const container = tabsRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('.wb-l-tab[data-active="true"]');
    if (!activeEl) {
      setTabIndicator((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    setTabIndicator((prev) =>
      prev.ready && prev.left === left && prev.width === width ? prev : { left, width, ready: true }
    );
  }, []);

  React.useLayoutEffect(() => {
    updateTabIndicator();
  }, [updateTabIndicator, panelFilter, panels, totalCount]);

  React.useEffect(() => {
    const container = tabsRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateTabIndicator);
    ro.observe(container);
    return () => ro.disconnect();
  }, [updateTabIndicator]);

  const { allVisibleSelected, someVisibleSelected } = React.useMemo(() => {
    if (items.length === 0) return { allVisibleSelected: false, someVisibleSelected: false };
    let count = 0;
    for (const row of items) {
      if (selectedIds.has(row.node.id)) count++;
    }
    return {
      allVisibleSelected: count === items.length,
      someVisibleSelected: count > 0 && count < items.length,
    };
  }, [items, selectedIds]);

  const virtual = useRowWindow(items.length, rowHeight);
  const kb = useTreeKeyboard(items, virtual.reveal, toggleExpand, data.toggleRow);
  const visible = items.slice(virtual.start, virtual.end);
  const activeRendered = visible.some((row) => row.node.id === kb.activeId);

  // A clicked row becomes the keyboard's starting point.
  const activate = React.useCallback(
    (id: string) => {
      kb.setActiveId(id);
      virtual.containerRef.current?.focus({ preventScroll: true });
    },
    [kb.setActiveId, virtual.containerRef]
  );

  return (
    <div
      className="wb-proto wb-ledger"
      data-actions={rowActions}
      data-url={urlDisplay}
      data-guides={showIndentGuides}
      style={{ "--wb-row": `${rowHeight}px` } as React.CSSProperties}
    >
      <div className="wb-l-strip">
        <SidebarDrawerTrigger />
        <span className="wb-l-title">工作台</span>
        {fileName && (
          <span className="wb-l-file" title={fileName}>
            {fileName}
          </span>
        )}
        <span className="wb-l-spacer" />
        <button type="button" className="wb-l-link" onClick={openFilter}>
          <Filter size={12} />
          筛选{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
        </button>
        <button type="button" className="wb-l-link" disabled={!canUndo} onClick={undo} title="撤销上一步修改">
          <Undo2 size={12} />
          撤销
        </button>
        <button type="button" className="wb-l-link" disabled={!canRedo} onClick={redo} title="重做上一步撤销">
          <Redo2 size={12} />
          重做
        </button>
        <button type="button" className="wb-l-link" onClick={openSettings} aria-label="工作台设置" title="工作台设置">
          <Settings size={13} />
        </button>
      </div>

      {panels.length > 0 && (
        <div ref={tabsRef} className="wb-l-tabs" role="group" aria-label="面板">
          <button
            type="button"
            className="wb-l-tab"
            data-active={!panelFilter}
            aria-pressed={!panelFilter}
            onClick={() => setPanel(null)}
          >
            全部 <span className="wb-l-tab-count">{totalCount}</span>
          </button>
          {panels.map((panel) => (
            <button
              key={panel.id}
              type="button"
              className="wb-l-tab"
              data-active={panelFilter === panel.id}
              aria-pressed={panelFilter === panel.id}
              onClick={() => setPanel(panel.id)}
              title={panel.name}
            >
              {panel.name} <span className="wb-l-tab-count">{panel.count}</span>
            </button>
          ))}
          {tabIndicator.ready && (
            <span
              className="wb-l-tab-indicator"
              aria-hidden="true"
              style={{
                width: `${tabIndicator.width}px`,
                transform: `translateX(${tabIndicator.left}px)`,
              }}
            />
          )}
        </div>
      )}

      <div className="wb-l-cmd">
        <span className="wb-l-prompt" aria-hidden="true">
          ›
        </span>
        <input
          ref={searchRef}
          className="wb-l-search"
          type="text"
          aria-label="搜索标签标题或网址"
          placeholder="搜索标题或网址…"
          title="聚焦搜索 (Ctrl/Cmd + F)"
          value={draftQuery}
          onChange={(e) => setDraftQuery(e.target.value)}
        />
        {hasSnapshot && (
          <>
            <button
              type="button"
              className="wb-l-chip"
              data-on={onlyPinned}
              aria-pressed={onlyPinned}
              onClick={() => setOnlyPinned(!onlyPinned)}
            >
              置顶 <b>{pinnedCount}</b>
            </button>
            <button
              type="button"
              className="wb-l-chip"
              data-danger
              data-on={onlyDuplicates}
              aria-pressed={onlyDuplicates}
              onClick={() => setOnlyDuplicates(!onlyDuplicates)}
            >
              重复 <b>{duplicateGroupCount}</b>
            </button>
            <button
              type="button"
              className="wb-l-chip"
              data-on={onlyUnmatchedByRules}
              aria-pressed={onlyUnmatchedByRules}
              onClick={() => setOnlyUnmatchedByRules(!onlyUnmatchedByRules)}
            >
              未命中 <b>{unmatchedCount}</b>
            </button>
            {valueBadges.map((badge) => (
              <button
                key={badge.key}
                type="button"
                className="wb-l-chip"
                data-on
                data-danger={badge.tone === "danger"}
                onClick={badge.onClear}
                title="点击清除"
              >
                {badge.label} <X size={10} />
              </button>
            ))}
            {activeFilterCount >= 2 && (
              <button type="button" className="wb-l-link" onClick={clearFilters}>
                清空筛选
              </button>
            )}
            <span className="wb-l-spacer" />
            <button type="button" className="wb-l-link" onClick={expandAll}>
              展开
            </button>
            <button type="button" className="wb-l-link" onClick={collapseAll}>
              折叠
            </button>
            <button type="button" className="wb-l-link" onClick={selectedCount > 0 ? clearSelection : selectAll}>
              {selectedCount > 0 ? `取消 (${selectedCount})` : "全选"}
            </button>
          </>
        )}
      </div>

      {hasSnapshot && items.length > 0 && (
        <div className="wb-l-colhead wb-l-grid">
          <Checkbox
            size="sm"
            ariaLabel={allVisibleSelected ? "取消全选当前列表" : "全选当前列表"}
            checked={allVisibleSelected}
            indeterminate={someVisibleSelected}
            onChange={() => (allVisibleSelected ? clearSelection() : selectAll())}
          />
          <span>标题</span>
          <span data-col="domain">域名</span>
          <span data-col="container">容器</span>
          <span data-col="tags">AI 标签</span>
          <span />
        </div>
      )}

      {!hasSnapshot ? (
        <EmptyPane title="暂无快照" action={<SnapshotActions onFile={importFile} onMock={loadMock} />} />
      ) : items.length === 0 ? (
        <EmptyPane
          title="无匹配标签"
          action={
            <button type="button" className="wb-proto-btn" onClick={resetAll}>
              重置筛选
            </button>
          }
        />
      ) : (
        <div
          ref={virtual.setContainer}
          className="wb-l-body"
          role="tree"
          aria-label="标签树"
          aria-activedescendant={activeRendered && kb.activeId ? `wb-l-row-${kb.activeId}` : undefined}
          tabIndex={0}
          onScroll={virtual.onScroll}
          onKeyDown={kb.onKeyDown}
          onFocus={kb.onFocus}
          onBlur={kb.onBlur}
        >
          <div style={{ height: virtual.totalHeight, position: "relative" }}>
            <div style={{ position: "absolute", top: virtual.offsetTop, left: 0, right: 0 }}>
              {visible.map(({ node, depth, hasChildren, isExpanded }) => (
                <LedgerRow
                  key={node.id}
                  node={node}
                  depth={depth}
                  hasChildren={hasChildren}
                  isExpanded={isExpanded}
                  data={data}
                  selected={selectedIds.has(node.id)}
                  active={kb.isActiveRow(node.id)}
                  onActivate={activate}
                  urlDisplay={urlDisplay}
                  dimExempt={dimExempt}
                  showIndentGuides={showIndentGuides}
                  flash={flash}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {selectedCount > 0 && (
        <div className="wb-l-batch" role="toolbar" aria-label="批量操作">
          <span className="wb-l-batch-count">{selectedCount}</span>
          <button type="button" className="wb-l-link" data-danger onClick={actions.remove}>
            <Trash2 size={12} />
            删除
          </button>
          <button type="button" className="wb-l-link" onClick={() => actions.pin(true)}>
            <Pin size={12} />
            固定
          </button>
          <button type="button" className="wb-l-link" onClick={() => actions.pin(false)}>
            <PinOff size={12} />
            解固
          </button>
          {panels.length > 0 && (
            <MoveToPanelMenu panels={panels} onSelect={actions.moveToPanel} placement="top-start">
              <button type="button" className="wb-l-link">
                <FolderInput size={12} />
                移至
              </button>
            </MoveToPanelMenu>
          )}
          <GroupNamePopover onConfirm={actions.group} placement="top-start">
            <button type="button" className="wb-l-link">
              <FolderPlus size={12} />
              建为分组
            </button>
          </GroupNamePopover>
          {actions.aiTaggingEnabled && (
            <button type="button" className="wb-l-link" disabled={actions.isTagging} onClick={actions.aiTag}>
              {actions.isTagging ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
              {actions.isTagging ? "打标中…" : "AI 打标"}
            </button>
          )}
          <button
            type="button"
            className="wb-l-link"
            onClick={actions.saveAsRule}
            title="从当前选中标签页提炼并创建规则"
          >
            <BookmarkPlus size={12} />
            存为规则
          </button>
          <span className="wb-l-spacer" />
          <button type="button" className="wb-l-link" onClick={clearSelection}>
            <X size={12} />
            取消
          </button>
        </div>
      )}

      <div className="wb-l-foot">
        <span>{isFiltered ? `${matchCount} / ${totalCount} 项` : `${totalCount} 项`}</span>
        <span>{pinnedCount} 置顶</span>
        <span>{duplicateGroupCount} 组重复</span>
        <span className="wb-l-spacer" />
        <Checkbox
          size="sm"
          checked={cascadeSelectChildren}
          onChange={setCascadeSelectChildren}
          label="含子项"
        />
      </div>
    </div>
  );
}

interface LedgerRowProps {
  node: TabTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  data: WorkbenchData;
  selected: boolean;
  active: boolean;
  onActivate: (id: string) => void;
  urlDisplay: "domain" | "full" | "hidden";
  dimExempt: boolean;
  showIndentGuides: boolean;
  flash: boolean;
}

function LedgerRow({
  node,
  depth,
  hasChildren,
  isExpanded,
  data,
  selected,
  active,
  onActivate,
  urlDisplay,
  dimExempt,
  showIndentGuides,
  flash,
}: LedgerRowProps) {
  const group = isGroupNode(node);
  const domain = extractDomain(node.tab.url);
  const container = node.tab.containerId ? data.containers[node.tab.containerId] : null;
  const tags = data.showTags && !group ? data.tagsFor(node.tab.id) : undefined;
  const dim = dimExempt && (node.isExempt || node.tab.pinned) && !group;
  const duplicate = !group && data.isDuplicateTab(node.tab.url);
  const title = node.tab.title || "无标题";
  const visualDepth = Math.min(depth, 6);

  return (
    <div
      id={`wb-l-row-${node.id}`}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-level={depth + 1}
      data-row-id={node.id}
      className={`wb-l-row wb-l-grid${flash && data.lastChangedIds.has(node.id) ? " sr-row-flash" : ""}`}
      data-selected={selected}
      data-active={active}
      data-dim={dim}
      onClick={(e) => {
        onActivate(node.id);
        data.selectRow(node.id, e.ctrlKey || e.metaKey, e.shiftKey);
      }}
    >
      <Checkbox
        size="sm"
        ariaLabel={`选择 ${title}`}
        checked={selected}
        onChange={() => data.toggleRow(node.id)}
        onClick={(e) => e.stopPropagation()}
      />

      <div className="wb-l-title-cell" style={{ paddingLeft: visualDepth * 16 }}>
        {showIndentGuides &&
          visualDepth > 0 &&
          Array.from({ length: visualDepth }, (_, i) => (
            <span
              key={i}
              className="wb-l-guide"
              aria-hidden="true"
              style={{ left: i * 16 + 7 }}
            />
          ))}
        {hasChildren ? (
          <button
            type="button"
            className="wb-l-caret"
            tabIndex={-1}
            aria-label={`${isExpanded ? "折叠" : "展开"}${title}`}
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              data.toggleExpand(node.id);
            }}
          >
            <ChevronRight size={12} style={{ transform: isExpanded ? "rotate(90deg)" : "none" }} />
          </button>
        ) : (
          <span className="wb-l-caret" aria-hidden="true" />
        )}
        <NodeIcon node={node} size={14} />
        <span className="wb-l-text" data-group={group} title={`${title}\n${node.tab.url}`}>
          {title}
          {group && hasChildren && <em> ({node.children.length})</em>}
        </span>
        {duplicate && <span className="wb-l-flag">重复</span>}
        {node.tab.pinned && (
          <Pin size={11} style={{ color: "var(--warning)", flexShrink: 0 }} aria-label="置顶" />
        )}
      </div>

      <span
        className="wb-l-cell wb-l-muted"
        data-col="domain"
        title={urlDisplay === "full" ? node.tab.url : domain}
      >
        {urlDisplay === "hidden" || group ? "" : urlDisplay === "full" ? node.tab.url : domain}
      </span>

      <span className="wb-l-cell" data-col="container">
        {container && (
          <span className="wb-l-container" style={{ borderLeftColor: containerColor(container.color) }}>
            {container.name}
          </span>
        )}
      </span>

      <span className="wb-l-cell" data-col="tags">
        <span className="wb-l-tags">
          {tags?.slice(0, 2).map((tag) => (
            <button
              key={tag}
              type="button"
              className="wb-l-tag"
              tabIndex={-1}
              data-on={data.aiTagFilter === tag}
              title={data.aiTagFilter === tag ? `点击取消筛选 #${tag}` : `点击按 #${tag} 筛选`}
              onClick={(e) => {
                e.stopPropagation();
                data.toggleTag(tag);
              }}
            >
              #{tag}
            </button>
          ))}
          {tags && tags.length > 2 && (
            <span className="wb-l-muted" title={tags.slice(2).map((tag) => `#${tag}`).join(" · ")}>
              +{tags.length - 2}
            </span>
          )}
        </span>
      </span>

      <span className="wb-l-row-actions">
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
      </span>
    </div>
  );
}
