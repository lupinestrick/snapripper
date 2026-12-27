"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useConfigStore } from "@/store/useConfigStore";
import { PanelDiffResult, TabTreeNode, SideberyTab } from "@/types/sidebery";
import { ClusterGranularity } from "@/types/ai";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { UnifiedSelect } from "@/components/ui/select";
import { MasonryColumns } from "@/components/ui/MasonryColumns";
import { cn } from "@/lib/utils";
import {
  X,
  Check,
  GitCommit,
  ListTree,
  Folder,
  SlidersHorizontal,
  Search,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
} from "lucide-react";
import { extractDomain } from "@/utils/urlHelper";
import { shouldHandleRowKeyActivation } from "@/utils/a11y";
import { DiffSettingsModal } from "./DiffSettingsModal";
import { summarizeDiff } from "@/services/diffSummary";
import { collectOriginalIds, isNewlyAddedGroupNode } from "@/services/diffTreeHighlight";
import {
  collectTreeSearchMatchIds,
  estimateChangesGroupHeight,
  filterTreeByMatchIds,
  getDiffTreeLayout,
} from "@/services/diffTreeSearch";

interface DiffHopupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  confirmDisabled?: boolean;
  panelDiffs: PanelDiffResult[];
  totalDeduped: number;
  totalGroupsCreated: number;
  onRecomputeDiff?: () => void;
  clusterGranularity?: ClusterGranularity;
  onChangeClusterGranularity?: (granularity: ClusterGranularity) => void;
}

interface ComputedPanelSummary {
  panelId: string;
  panelName: string;
  beforeCount: number;
  afterCount: number;
  removedTabs: SideberyTab[];
  movedInTabs: SideberyTab[];
  hierarchyTabs: SideberyTab[];
  newGroups: TabTreeNode[];
  removedIds: Set<string | number>;
  movedInIds: Set<string | number>;
  changeCount: number;
}

export function DiffHopupModal({
  isOpen,
  onClose,
  onConfirm,
  confirmDisabled = false,
  panelDiffs,
  totalDeduped,
  totalGroupsCreated,
  onRecomputeDiff,
  clusterGranularity,
  onChangeClusterGranularity,
}: DiffHopupModalProps) {
  const { uiSettings, rulesSettings, setRulesSettings } = useConfigStore();
  const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;
  const [activePanelId, setActivePanelId] = useState<string>("");
  const [isNarrowScreen, setIsNarrowScreen] = useState(false);
  const [viewMode, setViewMode] = useState<"changes" | "tree">("changes");
  const [onlyChangedPanels, setOnlyChangedPanels] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandAllTree, setExpandAllTree] = useState(false);
  const diffLayout = getDiffTreeLayout(isNarrowScreen);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const summary = useMemo(() => summarizeDiff(panelDiffs), [panelDiffs]);
  useEffect(() => { if (!isOpen) setIsSettingsOpen(false); }, [isOpen]);

  const originalIds = useMemo(() => collectOriginalIds(panelDiffs), [panelDiffs]);

  const panelSummaries = useMemo(() => {
    const map = new Map<string, ComputedPanelSummary>();
    for (const p of panelDiffs) {
      const afterIds = new Set(p.afterTabs.map((t) => String(t.id)));
      const beforeIds = new Set(p.beforeTabs.map((t) => String(t.id)));
      const removedTabs = p.beforeTabs.filter((t) => !afterIds.has(String(t.id)));
      const movedInTabs = p.afterTabs.filter(
        (t) => !beforeIds.has(String(t.id)) && originalIds.has(String(t.id))
      );
      const collectNewGroups = (nodes: TabTreeNode[]): TabTreeNode[] => nodes.flatMap(n => [
        ...(!originalIds.has(n.id) && (n.isGroup || n.isCategoryHeader || n.tab.url.includes("#category=")) ? [n] : []),
        ...collectNewGroups(n.children),
      ]);
      const newGroups = collectNewGroups(p.afterTree);
      const beforeById = new Map(p.beforeTabs.map(t => [String(t.id), t]));
      const hierarchyTabs = p.afterTabs.filter(t => {
        const old = beforeById.get(String(t.id));
        return old && (String(old.parentId) !== String(t.parentId) || (old.lvl ?? 0) !== (t.lvl ?? 0));
      });
      const changeCount = removedTabs.length + movedInTabs.length + newGroups.length + hierarchyTabs.length;
      map.set(p.panelId, {
        panelId: p.panelId,
        panelName: p.panelName,
        beforeCount: p.beforeTabs.length,
        afterCount: p.afterTabs.length,
        removedTabs,
        movedInTabs,
        hierarchyTabs,
        newGroups,
        removedIds: new Set(removedTabs.map((t) => t.id)),
        movedInIds: new Set(movedInTabs.map((t) => t.id)),
        changeCount,
      });
    }
    return map;
  }, [panelDiffs, originalIds]);

  const displayedPanelDiffs = useMemo(() => {
    let list = panelDiffs;
    if (uiSettings?.hideEmptyPanels) {
      const nonEmpty = list.filter((p) => p.beforeTabs.length > 0 || p.afterTabs.length > 0);
      if (nonEmpty.length > 0) list = nonEmpty;
    }
    if (onlyChangedPanels) {
      const changed = list.filter((p) => (panelSummaries.get(p.panelId)?.changeCount || 0) > 0);
      if (changed.length > 0) list = changed;
    }
    return list;
  }, [panelDiffs, uiSettings?.hideEmptyPanels, onlyChangedPanels, panelSummaries]);

  // Auto-select first panel that has changes when modal opens
  useEffect(() => {
    if (!isOpen || displayedPanelDiffs.length === 0) return;
    const currentStillValid = displayedPanelDiffs.some((p) => p.panelId === activePanelId);
    if (!currentStillValid) {
      const firstChanged = displayedPanelDiffs.find(
        (p) => (panelSummaries.get(p.panelId)?.changeCount || 0) > 0
      );
      setActivePanelId((firstChanged || displayedPanelDiffs[0]).panelId);
    }
  }, [isOpen, displayedPanelDiffs, activePanelId, panelSummaries]);

  useEffect(() => {
    const checkWidth = () => setIsNarrowScreen(window.innerWidth < 800);
    checkWidth();
    window.addEventListener("resize", checkWidth);
    return () => window.removeEventListener("resize", checkWidth);
  }, []);

  if (!isOpen || panelDiffs.length === 0) return null;

  // Replace the preview while settings are open: never stack two modal traps.
  if (isSettingsOpen) return <DiffSettingsModal isOpen onClose={() => setIsSettingsOpen(false)}
    panels={panelDiffs.map(p => ({ id: p.panelId, name: p.panelName }))}
    activePanelId={activePanelId} onSave={() => onRecomputeDiff?.()} />;

  const currentDiff =
    displayedPanelDiffs.find((p) => p.panelId === activePanelId) ||
    displayedPanelDiffs[0] ||
    panelDiffs[0];
  const currentSummary = panelSummaries.get(currentDiff.panelId);
  const changedPanelsCount = Array.from(panelSummaries.values()).filter((s) => s.changeCount > 0).length;

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        <Dialog.Content
          className="h-[88vh] w-[94vw] max-w-[1100px]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {/* Top Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.8rem]">
            <div className="flex flex-wrap items-center gap-[0.65rem]">
              <Dialog.Title className="text-[0.95rem] font-bold">变更确认</Dialog.Title>
              {totalDeduped > 0 && (
                <Badge
                  variant="subtle"
                  size="sm"
                  className="bg-[var(--danger-subtle)] text-[length:var(--font-caption)] text-[var(--danger)]"
                >
                  去重 -{totalDeduped}
                </Badge>
              )}
              {totalGroupsCreated > 0 && (
                <Badge
                  variant="subtle"
                  size="sm"
                  className="bg-[var(--success-subtle)] text-[length:var(--font-caption)] text-[var(--success)]"
                >
                  新建分组 +{totalGroupsCreated}
                </Badge>
              )}
              <span className="text-[0.72rem] text-muted-foreground">
                共 {changedPanelsCount} / {panelDiffs.length} 个面板有变更
              </span>
            </div>

            <div className="flex items-center gap-[0.45rem]">
              <Button
                variant="outline"
                size="xs"
                pill
                onClick={() => setIsSettingsOpen(true)}
                title="处理与整理设置"
              >
                <SlidersHorizontal size={13} />
                <span>规则设置</span>
              </Button>

              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={onClose}
                  className="p-1 text-muted-foreground"
                  title="关闭"
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>
          </div>

          {/* Toolbar: Panel Selector + Search + View Mode */}
          <div className="sr-result-strip" role="status">
            <span className="text-[var(--success)]">新增 {summary.added}</span>
            <span className="text-accent-foreground">跨面板移动 {summary.moved}</span>
            <span className="text-[var(--danger)]">移除 {summary.removed}</span>
            <span>层级调整 {summary.reparented}</span>
            <span className="ml-auto">先预览，再写入 · 支持撤销</span>
          </div>
          <div className="flex flex-col gap-[0.55rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.6rem]">
            {/* Row 1: Panels + Filter */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-[0.45rem] overflow-x-auto">
                {isNarrowScreen ? (
                  <UnifiedSelect
                    value={currentDiff.panelId}
                    onChange={(val) => setActivePanelId(val)}
                    controlWidth="240px"
                    options={displayedPanelDiffs.map((p) => {
                      const chg = panelSummaries.get(p.panelId)?.changeCount || 0;
                      return {
                        value: p.panelId,
                        label: `${p.panelName} (${p.beforeTabs.length} → ${p.afterTabs.length}${chg > 0 ? ` · ${chg} 变更` : ""})`,
                      };
                    })}
                  />
                ) : (
                  <div className="flex items-center gap-[0.35rem] overflow-x-auto">
                    {displayedPanelDiffs.map((p) => {
                      const isActive = p.panelId === currentDiff.panelId;
                      const chg = panelSummaries.get(p.panelId)?.changeCount || 0;
                      return (
                        <button
                          key={p.panelId}
                          type="button"
                          onClick={() => setActivePanelId(p.panelId)}
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-[0.35rem] whitespace-nowrap rounded-full border px-[0.68rem] py-[0.28rem] text-[0.74rem]",
                            isActive
                              ? "border-primary bg-accent font-semibold text-accent-foreground"
                              : chg > 0
                                ? "border-[var(--border-subtle)] bg-card font-semibold text-foreground"
                                : "border-[var(--border-subtle)] bg-card font-normal text-muted-foreground"
                          )}
                        >
                          <span>{p.panelName}</span>
                          {chg > 0 ? (
                            <span className="rounded-full bg-primary px-[5px] text-[length:var(--font-caption)] text-primary-foreground">
                              {chg}
                            </span>
                          ) : (
                            <span className="text-[length:var(--font-caption)] opacity-60">{p.afterTabs.length}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-[0.4rem]">
                <Button
                  variant={viewMode === "changes" ? "solid" : "outline"}
                  size="xs"
                  pill
                  aria-pressed={viewMode === "changes"}
                  onClick={() => setViewMode("changes")}
                >
                  <GitCommit size={13} />
                  <span>变更摘要</span>
                </Button>
                <Button
                  variant={viewMode === "tree" ? "solid" : "outline"}
                  size="xs"
                  pill
                  aria-pressed={viewMode === "tree"}
                  onClick={() => setViewMode("tree")}
                >
                  <ListTree size={13} />
                  <span>左右树对比</span>
                </Button>
              </div>
            </div>

            {/* Row 2: Search + Quick Toggles */}
            <div className="flex flex-wrap items-center gap-[0.6rem]">
              <div className="relative min-w-[200px] flex-1">
                <Search
                  size={13}
                  className="absolute left-[0.65rem] top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="搜索标签标题、域名或新建分组"
                  placeholder="搜索标签标题、域名或新建分组..."
                  className="py-[0.28rem] pl-[1.9rem] text-[0.76rem]"
                />
              </div>

              {changedPanelsCount > 0 && (
                <Checkbox
                  checked={onlyChangedPanels}
                  onChange={setOnlyChangedPanels}
                  label={<span>仅看有变更面板</span>}
                  ariaLabel="仅看有变更面板"
                  className="inline-flex items-center gap-[0.35rem] text-[0.73rem] text-muted-foreground"
                />
              )}

              {onRecomputeDiff && (
                <span title="开启后将跨面板检测并移除重复 URL；关闭则仅在各自面板内去重">
                  <Checkbox
                    checked={crossPanelMerge}
                    onChange={(checked) => {
                      setRulesSettings({ crossPanelMerge: checked });
                      setTimeout(() => onRecomputeDiff(), 0);
                    }}
                    label={<span>跨面板去重</span>}
                    ariaLabel="跨面板去重"
                    className="inline-flex items-center gap-[0.35rem] text-[0.73rem] text-muted-foreground"
                  />
                </span>
              )}

              {clusterGranularity && onChangeClusterGranularity && (
                <div className="ml-[0.2rem] inline-flex items-center gap-1">
                  <span className="text-[0.72rem] text-muted-foreground">微簇粒度：</span>
                  {(
                    [
                      { id: "coarse", label: "粗略" },
                      { id: "balanced", label: "均衡" },
                      { id: "fine", label: "细致" },
                    ] as const
                  ).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      aria-pressed={clusterGranularity === g.id}
                      onClick={() => onChangeClusterGranularity(g.id)}
                      className={cn(
                        "cursor-pointer rounded-full border px-2 py-0.5 text-[length:var(--font-caption)]",
                        clusterGranularity === g.id
                          ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                          : "border-[var(--border-subtle)] bg-card text-muted-foreground"
                      )}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              )}

              {viewMode === "tree" && (
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  aria-pressed={expandAllTree}
                  onClick={() => setExpandAllTree((prev) => !prev)}
                  className="text-[0.72rem] text-muted-foreground"
                >
                  <ChevronsUpDown size={12} />
                  <span>{expandAllTree ? "全部折叠" : "全部展开"}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Main Diff Content Area */}
          {viewMode === "changes" ? (
            <div className="flex-1 overflow-y-auto bg-background px-5 py-4">
              {currentSummary && (
                <ChangesSummaryView
                  summary={currentSummary}
                  searchQuery={searchQuery}
                />
              )}
            </div>
          ) : (
            <div
              className="grid flex-1 overflow-hidden"
              style={{
                gridTemplateColumns: diffLayout.gridTemplateColumns,
                gridTemplateRows: diffLayout.gridTemplateRows,
              }}
            >
              {/* Left: Before */}
              <div
                className={cn(
                  "flex flex-col overflow-hidden bg-background",
                  diffLayout.stacked
                    ? "border-b border-[var(--border-subtle)]"
                    : "border-r border-[var(--border-subtle)]"
                )}
              >
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.45rem] text-[0.78rem] font-semibold text-muted-foreground">
                  <span>处理前</span>
                  <Badge variant="outline" size="sm">{currentDiff.beforeTabs.length} 标签</Badge>
                </div>

                <div className="flex-1 overflow-y-auto p-3">
                  <DiffTreeColumn
                    nodes={currentDiff.beforeTree}
                    isBefore
                    searchQuery={searchQuery}
                    removedIds={currentSummary?.removedIds}
                    originalIds={originalIds}
                    expandAll={expandAllTree}
                  />
                </div>
              </div>

              {/* Right: After */}
              <div className="flex flex-col overflow-hidden bg-background">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.45rem] text-[0.78rem] font-semibold text-accent-foreground">
                  <span>处理后</span>
                  <Badge variant="subtle" size="sm">{currentDiff.afterTabs.length} 标签</Badge>
                </div>

                <div className="flex-1 overflow-y-auto p-3">
                  <DiffTreeColumn
                    nodes={currentDiff.afterTree}
                    isBefore={false}
                    searchQuery={searchQuery}
                    movedInIds={currentSummary?.movedInIds}
                    originalIds={originalIds}
                    expandAll={expandAllTree}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
            <div className="text-[0.76rem] text-muted-foreground">
              确认应用后写入快照树，支持随时撤销回滚。
            </div>

            <div className="flex items-center gap-[0.45rem]">
              <Button variant="ghost" size="xs" pill onClick={onClose}>
                取消
              </Button>
              <Button variant="solid" size="xs" pill onClick={onConfirm} disabled={confirmDisabled || summary.total === 0}>
                <Check size={14} />
                <span>{confirmDisabled ? "当前范围为空" : summary.total > 0 ? `应用 ${summary.total} 项变更` : "没有可应用的变更"}</span>
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>

    </Dialog.Root>
  );
}

function matchesSearch(tab: SideberyTab, q: string): boolean {
  if (!q) return true;
  const lower = q.toLowerCase();
  return (
    (tab.title || "").toLowerCase().includes(lower) ||
    (tab.url || "").toLowerCase().includes(lower)
  );
}

function ChangesSummaryView({
  summary,
  searchQuery,
}: {
  summary: ComputedPanelSummary;
  searchQuery: string;
}) {
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    return new Set(summary.newGroups.slice(0, 4).map((g) => g.id));
  });

  useEffect(() => {
    setExpandedGroups(new Set(summary.newGroups.slice(0, 4).map((g) => g.id)));
  }, [summary.panelId, summary.newGroups]);

  const q = searchQuery.trim().toLowerCase();

  const filteredGroups = summary.newGroups.filter((g) => {
    if (!q) return true;
    return (
      matchesSearch(g.tab, q) ||
      g.children.some((c) => matchesSearch(c.tab, q))
    );
  });
  const filteredMovedIn = summary.movedInTabs.filter((t) => matchesSearch(t, q));
  const filteredRemoved = summary.removedTabs.filter((t) => matchesSearch(t, q));
  const filteredHierarchy = summary.hierarchyTabs.filter(t => matchesSearch(t, q));

  if (summary.changeCount === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-10 text-center text-[0.82rem] text-muted-foreground">
        面板「{summary.panelName}」无增删或新建分组变更（保持 {summary.afterCount} 个标签原位）
      </div>
    );
  }

  if (
    q &&
    filteredGroups.length === 0 &&
    filteredMovedIn.length === 0 &&
    filteredHierarchy.length === 0 &&
    filteredRemoved.length === 0
  ) {
    return (
      <div className="p-8 text-center text-[0.8rem] text-muted-foreground">
        在「{summary.panelName}」的变更项中未匹配到 “{searchQuery}”
      </div>
    );
  }

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {filteredHierarchy.length > 0 && (
        <CollapsibleSection
          chevronPosition="left"
          className="rounded-lg border border-[var(--border-subtle)] p-3"
          trigger={
            <span className="text-[13px] text-foreground">
              层级调整 · {filteredHierarchy.length} 项
            </span>
          }
        >
          <div className="max-h-[240px] overflow-y-auto pt-2">
            {filteredHierarchy.map(tab => (
              <div key={tab.id} className="py-[5px] text-[12px] text-muted-foreground">
                {tab.title || tab.url} <span className="ml-2">→ 第 {(tab.lvl || 0) + 1} 层</span>
              </div>
            ))}
          </div>
        </CollapsibleSection>
      )}
      {/* 1. Newly Created Groups */}
      {filteredGroups.length > 0 && (
        <div className="flex flex-col gap-[0.45rem]">
          <div className="text-[0.76rem] font-bold text-[var(--success)]">
            新建分组 / 归类 ({filteredGroups.length})
          </div>

          <MasonryColumns
            items={filteredGroups}
            getKey={(group) => group.id}
            estimateHeight={estimateChangesGroupHeight}
            renderItem={(group) => {
              const isExpanded = expandedGroups.has(group.id) || Boolean(q);
              return (
                <div className="overflow-hidden rounded-[0.65rem] border border-[var(--success-border)] bg-card">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "折叠" : "展开"}${group.tab.title || "未命名分组"}`}
                    onClick={() => toggleGroup(group.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-[0.4rem] border-none bg-[var(--success-subtle)] px-3 py-[0.55rem] text-left text-[0.78rem] font-semibold text-foreground"
                  >
                    <span className="inline-flex min-w-0 items-center gap-[0.4rem]">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <Folder size={13} className="shrink-0 text-[var(--success)]" />
                      <span className="truncate">
                        {group.tab.title || "未命名分组"}
                      </span>
                    </span>
                    <Badge variant="subtle" size="sm" className="shrink-0 text-[length:var(--font-caption)] text-[var(--success)]">
                      {group.children.length}
                    </Badge>
                  </button>

                  {isExpanded && group.children.length > 0 && (
                    <div className="flex max-h-[260px] flex-col gap-1 overflow-y-auto px-[0.7rem] py-[0.45rem]">
                      {group.children
                        .filter((c) => !q || matchesSearch(c.tab, q) || matchesSearch(group.tab, q))
                        .map((child) => {
                          const domain = extractDomain(child.tab.url);
                          return (
                            <div
                              key={child.id}
                              className="flex items-center justify-between gap-[0.45rem] text-[0.74rem] text-foreground"
                            >
                              <span className="truncate">
                                · {child.tab.title || child.tab.url}
                              </span>
                              {domain && (
                                <span className="shrink-0 text-[length:var(--font-caption)] text-muted-foreground">
                                  {domain}
                                </span>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              );
            }}
          />
        </div>
      )}

      {/* 2. Moved In Tabs */}
      {filteredMovedIn.length > 0 && (
        <div className="flex flex-col gap-[0.35rem]">
          <div className="text-[0.76rem] font-bold text-accent-foreground">
            跨面板移入标签 ({filteredMovedIn.length})
          </div>
          <div className="overflow-hidden rounded-[0.65rem] border border-[var(--accent-border)]">
            {filteredMovedIn.map((tab, idx) => {
              const domain = extractDomain(tab.url);
              return (
                <div
                  key={tab.id}
                  className={cn(
                    "flex items-center gap-2 bg-accent px-[0.7rem] py-[0.42rem] text-[0.76rem]",
                    idx > 0 && "border-t border-[var(--border-subtle)]"
                  )}
                >
                  <span className="shrink-0 font-bold text-[var(--accent)]">+</span>
                  <span className="flex-1 truncate">
                    {tab.title || tab.url}
                  </span>
                  {domain && <span className="shrink-0 text-[length:var(--font-caption)] text-muted-foreground">{domain}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Removed / Deduped Tabs */}
      {filteredRemoved.length > 0 && (
        <div className="flex flex-col gap-[0.35rem]">
          <div className="text-[0.76rem] font-bold text-[var(--danger)]">
            去重 / 移出标签 ({filteredRemoved.length})
          </div>
          <div className="overflow-hidden rounded-[0.65rem] border border-[var(--danger-border)]">
            {filteredRemoved.map((tab, idx) => {
              const domain = extractDomain(tab.url);
              return (
                <div
                  key={tab.id}
                  className={cn(
                    "flex items-center gap-2 bg-[var(--danger-subtle)] px-[0.7rem] py-[0.42rem] text-[0.76rem]",
                    idx > 0 && "border-t border-[var(--border-subtle)]"
                  )}
                >
                  <span className="shrink-0 font-bold text-[var(--danger)]">−</span>
                  <span className="flex-1 truncate line-through opacity-85">
                    {tab.title || tab.url}
                  </span>
                  {domain && <span className="shrink-0 text-[length:var(--font-caption)] text-muted-foreground">{domain}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function DiffTreeColumn({
  nodes,
  isBefore,
  searchQuery,
  removedIds,
  movedInIds,
  originalIds,
  expandAll,
}: {
  nodes: TabTreeNode[];
  isBefore: boolean;
  searchQuery: string;
  removedIds?: Set<string | number>;
  movedInIds?: Set<string | number>;
  originalIds: ReadonlySet<string>;
  expandAll: boolean;
}) {
  const q = searchQuery.trim().toLowerCase();
  const matchIds = useMemo(() => collectTreeSearchMatchIds(nodes, q), [nodes, q]);
  const visibleNodes = filterTreeByMatchIds(nodes, matchIds);
  const [toggledIds, setToggledIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    setToggledIds(new Set());
  }, [expandAll]);
  const toggleNode = (id: string) =>
    setToggledIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (visibleNodes.length === 0) {
    return (
      <div className="p-6 text-center text-[0.76rem] text-muted-foreground">
        无匹配节点
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {visibleNodes.map((node) => (
        <DiffNodeItem
          key={node.id}
          node={node}
          isBefore={isBefore}
          searchQuery={q}
          removedIds={removedIds}
          movedInIds={movedInIds}
          originalIds={originalIds}
          matchIds={matchIds}
          collapsed={expandAll ? toggledIds.has(node.id) : !toggledIds.has(node.id)}
          onToggle={() => toggleNode(node.id)}
        />
      ))}
    </div>
  );
}

function DiffNodeItem({
  node,
  isBefore,
  searchQuery,
  removedIds,
  movedInIds,
  originalIds,
  matchIds,
  collapsed,
  onToggle,
}: {
  node: TabTreeNode;
  isBefore: boolean;
  searchQuery: string;
  removedIds?: Set<string | number>;
  movedInIds?: Set<string | number>;
  originalIds: ReadonlySet<string>;
  matchIds: ReadonlySet<string> | null;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const isGroup = node.isGroup;
  const isNewlyAddedGroup = isNewlyAddedGroupNode(node, isBefore, originalIds);
  const isRemoved = isBefore && Boolean(removedIds?.has(node.tab.id));
  const isMovedIn = !isBefore && Boolean(movedInIds?.has(node.tab.id));

  const stateClass = isRemoved
    ? "bg-[var(--danger-subtle)] border-[var(--danger-border)] text-[var(--danger)]"
    : isNewlyAddedGroup
      ? "bg-[var(--success-subtle)] border-[var(--success-border)] text-[var(--success)]"
      : isMovedIn
        ? "bg-accent border-[var(--accent-border)] text-accent-foreground"
        : "bg-muted border-[var(--border-subtle)] text-foreground";

  const visibleChildren = filterTreeByMatchIds(node.children, matchIds);

  return (
    <div>
      <div
        role={visibleChildren.length > 0 ? "button" : undefined}
        tabIndex={visibleChildren.length > 0 ? 0 : undefined}
        aria-expanded={visibleChildren.length > 0 ? (!collapsed || Boolean(searchQuery)) : undefined}
        onClick={() => visibleChildren.length > 0 && onToggle()}
        onKeyDown={(e) => {
          if (visibleChildren.length > 0 && shouldHandleRowKeyActivation(e)) {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "flex items-center gap-[0.35rem] rounded-[0.375rem] border px-2 py-[0.28rem] text-[0.78rem]",
          stateClass,
          visibleChildren.length > 0 ? "cursor-pointer" : "cursor-default"
        )}
      >
        {visibleChildren.length > 0 && (
          <span aria-hidden="true" className="inline-flex shrink-0 text-muted-foreground">
            {collapsed && !searchQuery ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </span>
        )}
        {isGroup && (
          <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-card px-[5px] text-[0.62rem] text-muted-foreground">
            Group
          </span>
        )}
        {isRemoved && <span className="shrink-0 font-bold">−</span>}
        {isMovedIn && <span className="shrink-0 font-bold">+</span>}
        <span className={cn("flex-1 truncate", isRemoved && "line-through")}>
          {node.tab.title || node.tab.url}
        </span>
        {node.children.length > 0 && (
          <span className="shrink-0 text-[length:var(--font-caption)] text-muted-foreground">
            ({node.children.length})
          </span>
        )}
      </div>

      {visibleChildren.length > 0 && (!collapsed || Boolean(searchQuery)) && (
        <div className="mt-[0.22rem] flex flex-col gap-[0.22rem] border-l border-[var(--border-subtle)] pl-[1.1rem]">
          {visibleChildren.map((child) => (
            <DiffNodeItem
              key={child.id}
              node={child}
              isBefore={isBefore}
              searchQuery={searchQuery}
              removedIds={removedIds}
              movedInIds={movedInIds}
              originalIds={originalIds}
              matchIds={matchIds}
              collapsed={collapsed}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}
