"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Pin,
  ExternalLink,
  Copy,
  Layers,
  Globe,
  Folder,
  Upload,
} from "lucide-react";
import { TabTreeNode } from "@/types/sidebery";
import { toast } from "@/store/useFeedbackStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { filterTree, buildTreeFilterPredicate, collectAncestorIdsWithMatchingDescendants } from "@/services/treeOperations";
import {
  flattenVisibleTree,
  getRowScrollTopToReveal,
  getTreeKeyNavigation,
  isRowLevelKeyTarget,
  resolveActiveRowId,
} from "./treeViewLogic";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { extractDomain, getFaviconUrl } from "@/utils/urlHelper";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";

const ROW_HEIGHT_COMPACT = 32;
const ROW_HEIGHT_COMFORTABLE = 40;
const VIRTUAL_OVERSCAN = 10;
const FALLBACK_VIEWPORT_HEIGHT = 640;

const EMPTY_ID_SET: ReadonlySet<string> = new Set<string>();

export interface TabTreeViewProps {
  filteredTree?: TabTreeNode[];
  forcedExpandedIds?: ReadonlySet<string>;
}

export function TabTreeView({
  filteredTree: providedFilteredTree,
  forcedExpandedIds: providedForcedExpandedIds,
}: TabTreeViewProps = {}) {
  const density = useConfigStore((state) => state.uiSettings.workbenchDensity || "compact");
  const urlDisplay = useConfigStore((state) => state.uiSettings.workbenchUrlDisplay || "domain");
  const showIndentGuides = useConfigStore((state) => state.uiSettings.workbenchShowIndentGuides ?? true);
  const dimExempt = useConfigStore((state) => state.uiSettings.workbenchDimExempt ?? false);
  const showAiTags = useConfigStore((state) => state.uiSettings.workbenchShowAiTags ?? true);
  const rowActionsMode = useConfigStore((state) => state.uiSettings.workbenchRowActionsMode || "dynamic");
  const showChangedRowHighlight = useConfigStore((state) => state.uiSettings.showChangedRowHighlight ?? true);
  const rules = useConfigStore((state) => state.rulesSettings.rules);
  const exemptPinned = useConfigStore((state) => state.exemptPinned);
  const exemptInternalPages = useConfigStore((state) => state.exemptInternalPages);
  const aiTaggingEnabled = useConfigStore((state) => state.aiTaggingConfig?.enabled);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pendingFocusIdRef = useRef<string | null>(null);
  const treeFocusedRef = useRef(false);

  const {
    rootNodes,
    expandedIds,
    toggleExpand, 
    selectedIds,
    selectTab,
    searchQuery,
    setSearchQuery,
    panelFilter,
    setPanelFilter,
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
    lastChangedIds,
    rawSnapshot,
    loadSnapshot,
  } = useSnapshotStore();

  const rulePredicate = useMemo(
    () =>
      buildWorkbenchRulePredicate(rules, {
        ruleId: ruleFilter,
        onlyUnmatched: onlyUnmatchedByRules,
        eligibility: { exemptPinned, exemptInternalPages },
      }),
    [rules, ruleFilter, onlyUnmatchedByRules, exemptPinned, exemptInternalPages]
  );

  const combinedPredicate = useMemo(() => {
    if (!rulePredicate && !aiTagFilter) return undefined;
    return (tab: import("@/types/sidebery").SideberyTab) =>
      (!rulePredicate || rulePredicate(tab)) &&
      (!aiTagFilter || (aiTabTags[String(tab.id)] || []).includes(aiTagFilter));
  }, [rulePredicate, aiTagFilter, aiTabTags]);

  const filteredTree = useMemo(() => {
    if (providedFilteredTree) return providedFilteredTree;
    return filterTree(rootNodes, searchQuery, {
      panelId: panelFilter || undefined,
      containerId: containerFilter || undefined,
      showOnlyDuplicates: onlyDuplicates,
      duplicateUrls,
      showOnlyPinned: onlyPinned,
      tabPredicate: combinedPredicate,
    });
  }, [
    providedFilteredTree,
    rootNodes,
    searchQuery,
    panelFilter,
    containerFilter,
    onlyDuplicates,
    onlyPinned,
    duplicateUrls,
    combinedPredicate,
  ]);

  // Panel switching alone is normal browsing and should keep manual collapse/expand working.
  const hasAutoExpandFilters = Boolean(
    searchQuery.trim() ||
      containerFilter ||
      onlyDuplicates ||
      onlyPinned ||
      ruleFilter ||
      onlyUnmatchedByRules ||
      aiTagFilter
  );

  const forcedExpandedIds = useMemo(() => {
    if (providedForcedExpandedIds) return providedForcedExpandedIds;
    if (!hasAutoExpandFilters) return EMPTY_ID_SET;
    const matches = buildTreeFilterPredicate(searchQuery, {
      panelId: panelFilter || undefined,
      containerId: containerFilter || undefined,
      showOnlyDuplicates: onlyDuplicates,
      duplicateUrls,
      showOnlyPinned: onlyPinned,
      tabPredicate: combinedPredicate,
    });
    return collectAncestorIdsWithMatchingDescendants(filteredTree, matches);
  }, [
    providedForcedExpandedIds,
    hasAutoExpandFilters,
    filteredTree,
    searchQuery,
    panelFilter,
    containerFilter,
    onlyDuplicates,
    onlyPinned,
    duplicateUrls,
    combinedPredicate,
  ]);

  const flatItems = useMemo(
    () => flattenVisibleTree(filteredTree, expandedIds, forcedExpandedIds),
    [filteredTree, expandedIds, forcedExpandedIds]
  );

  const rowHeight = density === "comfortable" ? ROW_HEIGHT_COMFORTABLE : ROW_HEIGHT_COMPACT;
  const resolvedActiveId = useMemo(
    () => resolveActiveRowId(flatItems, activeId),
    [flatItems, activeId]
  );

  const maxScrollTop = Math.max(0, flatItems.length * rowHeight - viewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / rowHeight) - VIRTUAL_OVERSCAN);
  const endIndex = Math.min(
    flatItems.length,
    Math.ceil((clampedScrollTop + viewportHeight) / rowHeight) + VIRTUAL_OVERSCAN
  );
  const visibleSlice = flatItems.slice(startIndex, endIndex);
  const totalHeight = flatItems.length * rowHeight;
  const activeRowRendered = visibleSlice.some(({ node }) => node.id === resolvedActiveId);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const syncHeight = () => {
      if (el.clientHeight > 0) {
        setViewportHeight(el.clientHeight);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [filteredTree.length, rootNodes.length]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(nextTop);
    });
  }, []);

  const revealRowById = useCallback(
    (id: string) => {
      const index = flatItems.findIndex((item) => item.node.id === id);
      if (index === -1) return;
      const nextTop = getRowScrollTopToReveal(index, rowHeight, clampedScrollTop, viewportHeight);
      if (nextTop === null) return;
      setScrollTop(nextTop);
      const container = scrollContainerRef.current;
      if (container && typeof container.scrollTo === "function") {
        container.scrollTo({ top: nextTop });
      }
    },
    [flatItems, rowHeight, clampedScrollTop, viewportHeight]
  );

  const handleActivateRow = useCallback((id: string) => {
    setActiveId(id);
  }, []);

  const lastSelectedAnchorRef = useRef<string | null>(null);
  const handleSelectRow = useCallback(
    (id: string, isMulti = false, isRange = false) => {
      if (isRange && lastSelectedAnchorRef.current) {
        const startIdx = flatItems.findIndex((r) => r.node.id === lastSelectedAnchorRef.current);
        const endIdx = flatItems.findIndex((r) => r.node.id === id);
        if (startIdx !== -1 && endIdx !== -1) {
          const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          const rangeIds = new Set<string>(flatItems.slice(lo, hi + 1).map((r) => r.node.id));
          useSnapshotStore.setState({ selectedIds: rangeIds });
          return;
        }
      }
      lastSelectedAnchorRef.current = id;
      selectTab(id, isMulti, isRange);
    },
    [flatItems, selectTab]
  );

  // A11Y(8): roving tabindex + virtualization focus preservation.
  // Re-focus the pending navigation target once its row is rendered, and move
  // focus to the container (aria-activedescendant) when the focused row is
  // scrolled out of the virtual window.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof document === "undefined") return;
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const pending = pendingFocusIdRef.current;
    if (pending) {
      const target = rows.find((row) => row.dataset.rowId === pending);
      if (target) {
        pendingFocusIdRef.current = null;
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (
      treeFocusedRef.current &&
      (document.activeElement === document.body || document.activeElement === null)
    ) {
      const activeRow = rows.find((row) => row.dataset.rowId === resolvedActiveId);
      if (activeRow) {
        activeRow.focus({ preventScroll: true });
      } else {
        container.focus({ preventScroll: true });
      }
    }
  }, [resolvedActiveId, startIndex, endIndex, rowHeight, visibleSlice.length]);

  const handleTreeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const rowEl = (target.closest?.('[role="treeitem"]') as HTMLElement | null) || null;
      if (target !== rowEl && target !== e.currentTarget) return;
      const currentId = rowEl?.dataset.rowId || resolvedActiveId;
      if (!currentId) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const action = getTreeKeyNavigation(flatItems, currentId, e.key);
      if (!action) return;
      e.preventDefault();
      if (action.expandId) toggleExpand(action.expandId);
      if (action.collapseId) toggleExpand(action.collapseId);
      if (action.nextActiveId) {
        setActiveId(action.nextActiveId);
        pendingFocusIdRef.current = action.nextActiveId;
        revealRowById(action.nextActiveId);
      }
    },
    [flatItems, resolvedActiveId, toggleExpand, revealRowById]
  );

  const handleToggleAiTag = useCallback(
    (tag: string) => {
      setAiTagFilter(aiTagFilter === tag ? null : tag);
    },
    [aiTagFilter, setAiTagFilter]
  );

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        loadSnapshot(event.target?.result as string, file.name);
      } catch (err: any) {
        toast.error(err.message || "读取失败");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  if (rootNodes.length === 0) {
    return (
      <div style={{ display: "flex", flex: 1, minHeight: "50vh", alignItems: "center", justifyContent: "center" }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileUpload}
          style={{ display: "none" }}
        />
        <EmptyState
          icon={<Layers size={40} strokeWidth={1.4} color="var(--border-card)" />}
          title="暂无快照"
          action={
            <Button
              variant="solid"
              size="sm"
              pill
              onClick={() => fileInputRef.current?.click()}
              style={{
                backgroundColor: "var(--accent-solid)",
                color: "var(--accent-fg)",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
              }}
            >
              <Upload size={14} />
              <span>导入 JSON</span>
            </Button>
          }
        />
      </div>
    );
  }

  if (filteredTree.length === 0) {
    return (
      <EmptyState
        title="无匹配标签"
        minHeight="40vh"
        style={{ flex: 1 }}
        action={
          <Button
            variant="outline"
            size="xs"
            pill
            onClick={() => {
              setSearchQuery("");
              setPanelFilter(null);
              setContainerFilter(null);
              setOnlyDuplicates(false);
              setOnlyPinned(false);
              setRuleFilter(null);
              setOnlyUnmatchedByRules(false);
              setAiTagFilter(null);
            }}
          >
            重置筛选
          </Button>
        }
      />
    );
  }

  const containers = rawSnapshot?.containers || {};
  const activeTagsMap =
    showAiTags && (aiTaggingEnabled || Object.keys(aiTabTags || {}).length > 0) ? aiTabTags : undefined;

  return (
    <div
      ref={scrollContainerRef}
      role="tree"
      aria-label="标签树"
      aria-activedescendant={
        activeRowRendered && resolvedActiveId ? `tree-row-${resolvedActiveId}` : undefined
      }
      tabIndex={activeRowRendered ? -1 : 0}
      data-row-actions={rowActionsMode}
      onScroll={handleScroll}
      onKeyDown={handleTreeKeyDown}
      onFocus={() => {
        treeFocusedRef.current = true;
      }}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) {
          treeFocusedRef.current = false;
        }
      }}
      style={
        {
          "--tree-row-height": `${rowHeight}px`,
          padding: "0.5rem 0.75rem 5rem 0.75rem",
          overflowY: "auto",
          flex: 1,
          minHeight: 0,
        } as React.CSSProperties
      }
    >
      <div style={{ height: totalHeight, position: "relative" }}>
        <div
          style={{
            position: "absolute",
            top: startIndex * rowHeight,
            left: 0,
            right: 0,
          }}
        >
          {visibleSlice.map(({ node, depth, hasChildren, isExpanded }) => (
            <TreeNodeRow
              key={node.id}
              node={node}
              depth={depth}
              hasChildren={hasChildren}
              isExpanded={isExpanded}
              isSelected={selectedIds.has(node.id)}
              isActive={node.id === resolvedActiveId}
              onActivate={handleActivateRow}
              isRecentlyChanged={lastChangedIds.has(node.id)}
              isDuplicate={duplicateUrls.has(node.tab.url)}
              toggleExpand={toggleExpand}
              selectTab={handleSelectRow}
              container={node.tab.containerId ? containers[node.tab.containerId] : null}
              tags={activeTagsMap ? activeTagsMap[String(node.tab.id)] : undefined}
              activeAiTag={aiTagFilter}
              onToggleAiTag={handleToggleAiTag}
              density={density}
              urlDisplay={urlDisplay}
              showIndentGuides={showIndentGuides}
              dimExempt={dimExempt}
              showChangedRowHighlight={showChangedRowHighlight}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface TreeNodeRowProps {
  node: TabTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  isSelected: boolean;
  isActive: boolean;
  onActivate: (id: string) => void;
  isRecentlyChanged: boolean;
  isDuplicate: boolean;
  toggleExpand: (id: string) => void;
  selectTab: (id: string, isMulti?: boolean, isRange?: boolean) => void;
  container: { name?: string; color?: string } | null;
  tags?: string[];
  activeAiTag?: string | null;
  onToggleAiTag: (tag: string) => void;
  density: "compact" | "comfortable";
  urlDisplay: "domain" | "full" | "hidden";
  showIndentGuides: boolean;
  dimExempt: boolean;
  showChangedRowHighlight: boolean;
}

const TreeNodeRow = React.memo(function TreeNodeRow({
  node,
  depth,
  hasChildren,
  isExpanded,
  isSelected,
  isActive,
  onActivate,
  isRecentlyChanged,
  isDuplicate,
  toggleExpand,
  selectTab,
  container,
  tags,
  activeAiTag,
  onToggleAiTag,
  density,
  urlDisplay,
  showIndentGuides,
  dimExempt,
  showChangedRowHighlight,
}: TreeNodeRowProps) {
  const isGroupNode = Boolean(node.isCategoryHeader || node.isGroup);
  const domain = extractDomain(node.tab.url);
  const favicon = getFaviconUrl(node.tab.url, node.tab.favIconUrl);
  const visualDepth = Math.min(depth, 6);

  const handleCopyUrl = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard
      .writeText(node.tab.url)
      .then(() => toast.success("已复制网址"))
      .catch(() => toast.error("复制失败，请检查剪贴板权限"));
  };

  const handleOpenUrl = (e: React.MouseEvent) => {
    e.stopPropagation();
    window.open(node.tab.url, "_blank", "noopener,noreferrer");
  };

  return (
    <div
      id={`tree-row-${node.id}`}
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-level={depth + 1}
      data-row-id={node.id}
      tabIndex={isActive ? 0 : -1}
      className={`sr-tree-row${isRecentlyChanged && showChangedRowHighlight ? " sr-row-flash" : ""}`}
      onFocus={() => onActivate(node.id)}
      onClick={(e) => {
        selectTab(node.id, e.ctrlKey || e.metaKey, e.shiftKey);
      }}
      onKeyDown={(e) => {
        if (!isRowLevelKeyTarget(e.target, e.currentTarget)) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectTab(node.id, e.ctrlKey || e.metaKey, e.shiftKey);
        }
      }}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: "0.45rem",
        height: "var(--tree-row-height)",
        boxSizing: "border-box",
        paddingTop: density === "comfortable" ? "0.42rem" : "0.26rem",
        paddingBottom: density === "comfortable" ? "0.42rem" : "0.26rem",
        paddingRight: "0.5rem",
        paddingLeft: `${visualDepth * 1.2 + 0.45}rem`,
        borderRadius: "0.375rem",
        backgroundColor: isSelected ? "var(--accent-subtle)" : undefined,
        border: isSelected ? "1px solid var(--accent-border)" : "1px solid transparent",
        cursor: "pointer",
        transition: "background-color 0.12s ease, border-color 0.12s ease, opacity 0.12s ease",
        fontSize: "0.82rem",
        userSelect: "none",
        opacity: dimExempt && (node.isExempt || node.tab.pinned) && !isGroupNode ? 0.62 : 1,
      }}
    >
      {showIndentGuides &&
        visualDepth > 0 &&
        Array.from({ length: visualDepth }).map((_, level) => (
          <span
            key={level}
            aria-hidden="true"
            style={{
              position: "absolute",
              left: `${level * 1.2 + 0.92}rem`,
              top: 0,
              bottom: 0,
              width: "1px",
              backgroundColor: "var(--border-subtle)",
              pointerEvents: "none",
            }}
          />
        ))}
      <div style={{ width: "1rem", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        {hasChildren ? (
          <button
            type="button"
            aria-label={`${isExpanded ? "折叠" : "展开"}${node.tab.title}`}
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              toggleExpand(node.id);
            }}
            style={{
              background: "transparent",
              border: "none",
              cursor: "pointer",
              color: "var(--text-muted)",
              display: "flex",
              alignItems: "center",
              padding: 0,
            }}
          >
            <ChevronRight
              size={14}
              style={{
                transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
                transition: "transform 160ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            />
          </button>
        ) : (
          <div style={{ width: "14px" }} />
        )}
      </div>

      <Checkbox
        size="sm"
        ariaLabel={`选择 ${node.tab.title || "无标题"}`}
        checked={isSelected}
        onChange={() => selectTab(node.id, true)}
        onClick={(e) => e.stopPropagation()}
        style={{ flexShrink: 0 }}
      />

      <div style={{ display: "flex", alignItems: "center", width: "1rem", flexShrink: 0 }}>
        {isGroupNode ? (
          <Folder size={15} style={{ color: "var(--accent)" }} />
        ) : favicon ? (
          <img
            src={favicon}
            alt=""
            loading="lazy"
            decoding="async"
            style={{ width: 15, height: 15, borderRadius: 2 }}
            onError={(e) => (e.currentTarget.style.display = "none")}
          />
        ) : (
          <Globe size={14} color="var(--text-muted)" />
        )}
      </div>

      <span
        style={{
          flex: 1,
          minWidth: "48px",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          fontWeight: isGroupNode ? 600 : 400,
          color: isGroupNode ? "var(--accent-text)" : "var(--text-main)",
        }}
        title={`${node.tab.title}\n${node.tab.url}`}
      >
        {node.tab.title || "无标题"}
        {isGroupNode && hasChildren && (
          <span
            style={{
              marginLeft: "0.4rem",
              fontSize: "var(--font-caption)",
              fontWeight: 400,
              color: "var(--text-muted)",
            }}
          >
            ({node.children.length})
          </span>
        )}
      </span>

      <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", minWidth: 0, flexShrink: 1, overflow: "hidden" }}>
        {isDuplicate && (
          <span
            style={{
              fontSize: "var(--font-caption)",
              padding: "0.08rem 0.35rem",
              borderRadius: "9999px",
              backgroundColor: "var(--danger-subtle)",
              color: "var(--danger)",
              fontWeight: 600,
              flexShrink: 0,
              whiteSpace: "nowrap",
            }}
          >
            重复
          </span>
        )}

        {node.tab.pinned && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              fontSize: "var(--font-caption)",
              padding: "0.12rem 0.3rem",
              borderRadius: "9999px",
              backgroundColor: "var(--warning-subtle)",
              color: "var(--warning)",
              flexShrink: 0,
            }}
            title="置顶"
          >
            <Pin size={10} />
          </span>
        )}

        {tags &&
          !isGroupNode &&
          (() => {
            const visibleTags = tags.slice(0, 2);
            const overflowTags = tags.slice(2);
            return (
              <>
                {visibleTags.map((tag) => {
                  const isTagActive = activeAiTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleAiTag(tag);
                      }}
                      title={isTagActive ? `点击取消筛选 #${tag}` : `点击按 #${tag} 筛选`}
                      style={{
                        fontSize: "var(--font-caption)",
                        padding: "0.08rem 0.4rem",
                        borderRadius: "9999px",
                        border: "1px solid",
                        borderColor: isTagActive ? "var(--accent-border)" : "var(--border-subtle)",
                        backgroundColor: isTagActive ? "var(--accent-subtle)" : "var(--bg-subtle)",
                        color: isTagActive ? "var(--accent-text)" : "var(--text-muted)",
                        fontWeight: isTagActive ? 600 : 400,
                        cursor: "pointer",
                        maxWidth: "110px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        minWidth: 0,
                      }}
                    >
                      #{tag}
                    </button>
                  );
                })}
                {overflowTags.length > 0 && (
                  <span
                    title={overflowTags.map((t) => `#${t}`).join(" · ")}
                    style={{
                      fontSize: "var(--font-caption)",
                      padding: "0.08rem 0.35rem",
                      borderRadius: "9999px",
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--text-muted)",
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                  >
                    +{overflowTags.length}
                  </span>
                )}
              </>
            );
          })()}

        {container && (
          <span
            title={container.name}
            style={{
              fontSize: "var(--font-caption)",
              padding: "0.08rem 0.38rem",
              borderRadius: "4px",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-muted)",
              borderLeft: `2px solid ${container.color || "var(--accent)"}`,
              maxWidth: "110px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {container.name}
          </span>
        )}

        {urlDisplay !== "hidden" && domain && !isGroupNode && (
          <span
            className="sr-row-domain"
            title={urlDisplay === "full" ? node.tab.url : domain}
            style={{
              fontSize: "var(--font-caption)",
              padding: "0.08rem 0.4rem",
              borderRadius: "4px",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-muted)",
              maxWidth: urlDisplay === "full" ? "240px" : "150px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {urlDisplay === "full" ? node.tab.url : domain}
          </span>
        )}
      </div>

      {/* Row Actions */}
      <div
        className="sr-row-actions"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.1rem",
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          onClick={handleCopyUrl}
          title="复制 URL"
          aria-label={`复制网址：${node.tab.title}`}
          style={{
            background: "transparent",
            border: "none",
            color: "var(--text-muted)",
            cursor: "pointer",
            padding: "0.18rem",
          }}
        >
          <Copy size={12} />
        </button>

        {!isGroupNode && (
          <button
            type="button"
            onClick={handleOpenUrl}
            title="新窗口打开"
            aria-label={`打开：${node.tab.title}`}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: "0.18rem",
            }}
          >
            <ExternalLink size={12} />
          </button>
        )}
      </div>
    </div>
  );
});
