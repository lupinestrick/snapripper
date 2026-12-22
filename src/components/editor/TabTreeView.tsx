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
import { flattenVisibleTree, isRowLevelKeyTarget } from "./treeViewLogic";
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
}

export function TabTreeView({ filteredTree: providedFilteredTree }: TabTreeViewProps = {}) {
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

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      panelFilter ||
      containerFilter ||
      onlyDuplicates ||
      onlyPinned ||
      ruleFilter ||
      onlyUnmatchedByRules ||
      aiTagFilter
  );

  const forcedExpandedIds = useMemo(() => {
    if (!hasActiveFilters) return EMPTY_ID_SET;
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
    hasActiveFilters,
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

  const maxScrollTop = Math.max(0, flatItems.length * rowHeight - viewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / rowHeight) - VIRTUAL_OVERSCAN);
  const endIndex = Math.min(
    flatItems.length,
    Math.ceil((clampedScrollTop + viewportHeight) / rowHeight) + VIRTUAL_OVERSCAN
  );
  const visibleSlice = flatItems.slice(startIndex, endIndex);
  const totalHeight = flatItems.length * rowHeight;
  const containers = rawSnapshot?.containers || {};
  const activeTagsMap =
    showAiTags && (aiTaggingEnabled || Object.keys(aiTabTags || {}).length > 0) ? aiTabTags : undefined;

  return (
    <div
      ref={scrollContainerRef}
      role="tree"
      aria-label="标签树"
      data-row-actions={rowActionsMode}
      onScroll={handleScroll}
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
              isRecentlyChanged={lastChangedIds.has(node.id)}
              isDuplicate={duplicateUrls.has(node.tab.url)}
              toggleExpand={toggleExpand}
              selectTab={selectTab}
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
  isRecentlyChanged: boolean;
  isDuplicate: boolean;
  toggleExpand: (id: string) => void;
  selectTab: (id: string, isMulti?: boolean) => void;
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
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={hasChildren ? isExpanded : undefined}
      aria-level={depth + 1}
      tabIndex={0}
      className={`sr-tree-row${isRecentlyChanged && showChangedRowHighlight ? " sr-row-flash" : ""}`}
      onClick={(e) => {
        selectTab(node.id, e.ctrlKey || e.metaKey || e.shiftKey);
      }}
      onKeyDown={(e) => {
        if (!isRowLevelKeyTarget(e.target, e.currentTarget)) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectTab(node.id, e.ctrlKey || e.metaKey || e.shiftKey);
        } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && hasChildren) {
          e.preventDefault();
          const next = e.key === "ArrowRight";
          if (next !== isExpanded) toggleExpand(node.id);
        }
      }}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: "0.45rem",
        height: "var(--tree-row-height)",
        boxSizing: "border-box",
        padding: density === "comfortable" ? "0.42rem 0.5rem" : "0.26rem 0.5rem",
        paddingLeft: `${depth * 1.2 + 0.45}rem`,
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
        depth > 0 &&
        Array.from({ length: depth }).map((_, level) => (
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

      <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexShrink: 0 }}>
        {isDuplicate && (
          <span
            style={{
              fontSize: "var(--font-caption)",
              padding: "0.08rem 0.35rem",
              borderRadius: "9999px",
              backgroundColor: "var(--danger-subtle)",
              color: "var(--danger)",
              fontWeight: 600,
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
            }}
            title="置顶"
          >
            <Pin size={10} />
          </span>
        )}

        {tags &&
          !isGroupNode &&
          tags.map((tag) => {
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
                  whiteSpace: "nowrap",
                }}
              >
                #{tag}
              </button>
            );
          })}

        {container && (
          <span
            style={{
              fontSize: "var(--font-caption)",
              padding: "0.08rem 0.38rem",
              borderRadius: "4px",
              backgroundColor: "var(--bg-subtle)",
              color: "var(--text-muted)",
              borderLeft: `2px solid ${container.color || "var(--accent)"}`,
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
            }}
          >
            {urlDisplay === "full" ? node.tab.url : domain}
          </span>
        )}

        {/* Row Actions */}
        <div
          className="sr-row-actions"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.1rem",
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
    </div>
  );
});
