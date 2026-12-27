"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { toast } from "@/store/useFeedbackStore";
import { buildAIMergeReport } from "@/services/aiArchitectEngine";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { UnifiedSelect } from "@/components/ui/select";
import { MasonryColumns } from "@/components/ui/MasonryColumns";
import { SegmentGroup } from "@/components/ui/segment-group";
import { cn } from "@/lib/utils";
import { buildTabTree } from "@/services/snapshotParser";
import { isSyntheticHeaderId, isSyntheticHeaderTab } from "@/services/treeOperations";
import { TabTreeNode, SideberyTab } from "@/types/sidebery";
import {
  Sparkles,
  X,
  Check,
  FolderTree,
  PanelsTopLeft,
  GitCommit,
  ListTree,
  Folder,
  Search,
  ChevronRight,
  ChevronDown,
  ChevronsUpDown,
} from "lucide-react";
import { extractDomain } from "@/utils/urlHelper";
import { shouldHandleRowKeyActivation } from "@/utils/a11y";
import {
  collectTreeSearchMatchIds,
  estimateChangesGroupHeight,
  filterTreeByMatchIds,
  getDiffTreeLayout,
} from "@/services/diffTreeSearch";

interface AIDiffModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ComputedPanelSummary {
  panelId: string;
  panelName: string;
  beforeTabs: SideberyTab[];
  afterTabs: SideberyTab[];
  beforeTree: TabTreeNode[];
  afterTree: TabTreeNode[];
  removedTabs: SideberyTab[];
  movedInTabs: SideberyTab[];
  newGroups: TabTreeNode[];
  removedIds: Set<string | number>;
  movedInIds: Set<string | number>;
  changeCount: number;
}

export function AIDiffModal({ isOpen, onClose }: AIDiffModalProps) {
  const {
    aiProcessedCache,
    activeWindowId,
    updateProcessedTreeTarget,
    applySnapshotUpdate,
    addAiChatMessage,
    setActiveMergeReport,
    setAiProcessedCache,
  } = useSnapshotStore();

  const { uiSettings, rulesSettings, setCrossPanelMerge } = useConfigStore();
  const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;

  const [activePanelId, setActivePanelId] = useState<string>("");
  const [viewMode, setViewMode] = useState<"changes" | "tree">("changes");
  const [isNarrowScreen, setIsNarrowScreen] = useState(false);
  const [onlyChangedPanels, setOnlyChangedPanels] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [expandAllTree, setExpandAllTree] = useState(false);
  const diffLayout = getDiffTreeLayout(isNarrowScreen);

  // Explicit 3-way strategy: "keep" (stay in original panels) | "merge" (tree merge into existing panel) | "panel" (new top-level panels)
  const [strategy, setStrategy] = useState<"keep" | "merge" | "panel">(() => {
    if (aiProcessedCache?.targetMode === "panel") return "panel";
    if (aiProcessedCache?.targetPanelId || crossPanelMerge) return "merge";
    return "keep";
  });
  const [mergeTargetPanelId, setMergeTargetPanelId] = useState<string>(
    aiProcessedCache?.targetPanelId || ""
  );

  useEffect(() => {
    const checkWidth = () => setIsNarrowScreen(window.innerWidth < 800);
    checkWidth();
    window.addEventListener("resize", checkWidth);
    return () => window.removeEventListener("resize", checkWidth);
  }, []);

  useEffect(() => {
    if (!aiProcessedCache) return;
    const mode = aiProcessedCache.targetMode || "tree";
    if (mode === "panel") {
      setStrategy("panel");
      setMergeTargetPanelId("");
    } else if (aiProcessedCache.targetPanelId) {
      setStrategy("merge");
      setMergeTargetPanelId(aiProcessedCache.targetPanelId);
    } else {
      setStrategy(crossPanelMerge ? "merge" : "keep");
      setMergeTargetPanelId("");
    }
    setActivePanelId("");
  }, [aiProcessedCache?.timestamp]);

  const originalTabs = useMemo(() => {
    return aiProcessedCache?.originalSnapshot.windows[activeWindowId]?.tabs || [];
  }, [aiProcessedCache, activeWindowId]);

  const processedTabs = useMemo(() => {
    if (!aiProcessedCache) return [];
    return aiProcessedCache.processedSnapshot.windows[activeWindowId]?.tabs || [];
  }, [aiProcessedCache, activeWindowId]);

  const panelList = useMemo(() => {
    if (!aiProcessedCache) return [{ id: "main", name: "主面板" }];
    const panels = aiProcessedCache.processedSnapshot.panels || aiProcessedCache.originalSnapshot.panels || {};
    const list = Object.entries(panels).map(([id, p]: [string, any]) => ({
      id,
      name: p.name || (id === "main" ? "主面板" : id),
    }));
    return list.length > 0 ? list : [{ id: "main", name: "主面板" }];
  }, [aiProcessedCache]);

  const panelSummaries = useMemo(() => {
    const map = new Map<string, ComputedPanelSummary>();
    for (const p of panelList) {
      const beforeTabs = originalTabs.filter((t) => (t.panelId || "main") === p.id);
      const afterTabs = processedTabs.filter((t) => (t.panelId || "main") === p.id);
      const beforeTree = buildTabTree(beforeTabs);
      const afterTree = buildTabTree(afterTabs);

      const afterIds = new Set(afterTabs.map((t) => t.id));
      const beforeIds = new Set(beforeTabs.map((t) => t.id));
      const removedTabs = beforeTabs.filter((t) => !afterIds.has(t.id));
      const movedInTabs = afterTabs.filter(
        (t) => !beforeIds.has(t.id) && !isSyntheticHeaderTab(t)
      );
      const newGroups = afterTree.filter(
        (n) => !beforeIds.has(n.tab.id) && isSyntheticHeaderTab(n.tab)
      );
      const changeCount = removedTabs.length + movedInTabs.length + newGroups.length;

      map.set(p.id, {
        panelId: p.id,
        panelName: p.name,
        beforeTabs,
        afterTabs,
        beforeTree,
        afterTree,
        removedTabs,
        movedInTabs,
        newGroups,
        removedIds: new Set(removedTabs.map((t) => t.id)),
        movedInIds: new Set(movedInTabs.map((t) => t.id)),
        changeCount,
      });
    }
    return map;
  }, [panelList, originalTabs, processedTabs]);

  const displayedPanelList = useMemo(() => {
    let list = panelList;
    if (uiSettings?.hideEmptyPanels) {
      const nonEmpty = list.filter((p) => {
        const s = panelSummaries.get(p.id);
        return (s?.beforeTabs.length || 0) > 0 || (s?.afterTabs.length || 0) > 0;
      });
      if (nonEmpty.length > 0) list = nonEmpty;
    }
    if (onlyChangedPanels) {
      const changed = list.filter((p) => (panelSummaries.get(p.id)?.changeCount || 0) > 0);
      if (changed.length > 0) list = changed;
    }
    return list;
  }, [panelList, uiSettings?.hideEmptyPanels, onlyChangedPanels, panelSummaries]);

  useEffect(() => {
    if (!isOpen || displayedPanelList.length === 0) return;
    if (!displayedPanelList.some((p) => p.id === activePanelId)) {
      const firstChanged = displayedPanelList.find(
        (p) => (panelSummaries.get(p.id)?.changeCount || 0) > 0
      );
      setActivePanelId((firstChanged || displayedPanelList[0]).id);
    }
  }, [isOpen, displayedPanelList, activePanelId, panelSummaries]);

  const existingPanelsForTarget = useMemo(() => {
    const origPanels = aiProcessedCache?.originalSnapshot.panels || {};
    const list = Object.entries(origPanels).map(([id, p]: [string, any]) => ({
      id,
      name: p.name || (id === "main" ? "主面板" : id),
    }));
    return list.length > 0 ? list : [{ id: "main", name: "主面板" }];
  }, [aiProcessedCache?.originalSnapshot.panels]);

  const effectivePanelId = activePanelId || displayedPanelList[0]?.id || "main";
  const currentSummary = panelSummaries.get(effectivePanelId);
  const changedPanelsCount = Array.from(panelSummaries.values()).filter((s) => s.changeCount > 0).length;

  const handleStrategyChange = (nextStrategy: "keep" | "merge" | "panel") => {
    setStrategy(nextStrategy);
    setActivePanelId("");
    if (nextStrategy === "panel") {
      updateProcessedTreeTarget("panel", undefined, { crossPanelMerge: true });
    } else if (nextStrategy === "keep") {
      updateProcessedTreeTarget("tree", undefined, { crossPanelMerge: false });
    } else {
      updateProcessedTreeTarget("tree", mergeTargetPanelId || undefined, { crossPanelMerge: true });
    }
  };

  const handleMergeTargetChange = (panelId: string) => {
    setMergeTargetPanelId(panelId);
    setActivePanelId("");
    updateProcessedTreeTarget("tree", panelId || undefined, { crossPanelMerge: true });
  };

  const handleDirectApply = () => {
    if (!aiProcessedCache) return;
    // COR(44): preview strategy only affects the preview; write it back to the
    // global config when the user actually applies the scheme.
    setCrossPanelMerge(strategy !== "keep");
    applySnapshotUpdate(aiProcessedCache.processedSnapshot, "应用 AI 重构方案");
    const report = buildAIMergeReport(aiProcessedCache);
    // COR(70): the cached scheme has been applied; clear it so it cannot be
    // re-applied to the already reorganized snapshot.
    setAiProcessedCache(null);
    addAiChatMessage({
      id: `ai_report_${Date.now()}`,
      sender: "assistant",
      timestamp: Date.now(),
      text: `已完成重构写入：**${report.categorizedCount}** 个标签已归类，**${report.movedAcrossPanelsCount}** 个标签跨面板迁移。点击下方按钮可随时检索每个标签的去向：`,
      mergeReport: report,
    });
    onClose();
    setActiveMergeReport(report);
    toast.success("已应用方案并生成合并变更报告");
  };

  const summary = aiProcessedCache?.summary || {
    total: 0,
    categorizedCount: 0,
    uncategorizedCount: 0,
    categoryCounts: {},
  };
  const coverageBase = summary.eligibleCount ?? summary.total;
  const categorizedPercent =
    coverageBase > 0 ? Math.round((summary.categorizedCount / coverageBase) * 100) : 0;

  return (
    <Dialog.Root
      open={isOpen && Boolean(aiProcessedCache)}
      onOpenChange={(open) => !open && onClose()}
    >
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        {aiProcessedCache && (
        <Dialog.Content
          style={{
            width: "94vw",
            maxWidth: "1140px",
            height: "88vh",
            display: "flex",
            flexDirection: "column",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            padding: 0,
            overflow: "hidden",
            boxShadow: "0 24px 48px rgba(0, 0, 0, 0.45)",
          }}
        >
          {/* Top Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.8rem]">
            <div className="flex flex-wrap items-center gap-[0.65rem]">
              <Sparkles size={16} className="text-[var(--accent)]" />
              <Dialog.Title className="text-[0.95rem] font-bold">
                AI 方案变更确认
              </Dialog.Title>
              <Badge
                variant="subtle"
                size="sm"
                className="bg-[var(--success-subtle)] text-[0.7rem] text-[var(--success)]"
              >
                已归类 {summary.categorizedCount} ({categorizedPercent}%)
              </Badge>
              {summary.uncategorizedCount > 0 && (
                <Badge variant="subtle" size="sm" className="text-[0.7rem] text-muted-foreground">
                  保持原位 {summary.uncategorizedCount}
                </Badge>
              )}
              <span className="text-[0.72rem] text-muted-foreground">
                {changedPanelsCount} / {panelList.length} 个面板有变更
              </span>
            </div>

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

          {/* Toolbar: Separated Rows (Strategy/View | Dedicated Panel Strip | Search) */}
          <div className="flex flex-col gap-[0.55rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.6rem]">
            {/* Row 1: Fixed Strategy Controls + View Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-[0.65rem]">
              <div className="flex flex-wrap items-center gap-[0.45rem]">
                <SegmentGroup
                  value={strategy}
                  onChange={handleStrategyChange}
                  options={[
                    {
                      value: "keep" as const,
                      label: (
                        <span title="不跨面板，仅在各原面板内按分类建组" className="inline-flex items-center gap-[0.3rem]">
                          <FolderTree size={12} />
                          <span>原地建组</span>
                        </span>
                      ),
                    },
                    {
                      value: "merge" as const,
                      label: (
                        <span title="在现有面板中按类智能归并或集中至指定面板" className="inline-flex items-center gap-[0.3rem]">
                          <Folder size={12} />
                          <span>跨面板归并</span>
                        </span>
                      ),
                    },
                    {
                      value: "panel" as const,
                      label: (
                        <span title="抛弃旧面板划分，按每个分类新建顶层面板" className="inline-flex items-center gap-[0.3rem]">
                          <PanelsTopLeft size={12} />
                          <span>新建面板</span>
                        </span>
                      ),
                    },
                  ]}
                  size="sm"
                  ariaLabel="重构策略"
                />

                {strategy === "merge" && (
                  <UnifiedSelect
                    value={mergeTargetPanelId || "__auto__"}
                    onChange={(val) => handleMergeTargetChange(val === "__auto__" ? "" : val)}
                    controlWidth="210px"
                    options={[
                      { value: "__auto__", label: "智能归并至最多标签面板" },
                      ...existingPanelsForTarget.map((p) => ({
                        value: p.id,
                        label: `全部集中至: ${p.name}`,
                      })),
                    ]}
                  />
                )}
              </div>

              <SegmentGroup
                value={viewMode}
                onChange={setViewMode}
                options={[
                  {
                    value: "changes" as const,
                    label: (
                      <span className="inline-flex items-center gap-[0.3rem]">
                        <GitCommit size={13} />
                        <span>变更摘要</span>
                      </span>
                    ),
                  },
                  {
                    value: "tree" as const,
                    label: (
                      <span className="inline-flex items-center gap-[0.3rem]">
                        <ListTree size={13} />
                        <span>左右树对比</span>
                      </span>
                    ),
                  },
                ]}
                size="sm"
                ariaLabel="视图模式"
              />
            </div>

            {/* Row 2: Dedicated Panel Strip (hidden in New-Panel Summary mode where global waterfall shows all new panels at once) */}
            {(strategy !== "panel" || viewMode === "tree") && (
              <div className="flex min-w-0 items-center gap-[0.4rem]">
                {isNarrowScreen ? (
                  <UnifiedSelect
                    value={effectivePanelId}
                    onChange={(val) => setActivePanelId(val)}
                    controlWidth="240px"
                    options={displayedPanelList.map((p) => {
                      const s = panelSummaries.get(p.id);
                      const chg = s?.changeCount || 0;
                      return {
                        value: p.id,
                        label: `${p.name} (${s?.beforeTabs.length || 0} → ${s?.afterTabs.length || 0}${chg > 0 ? ` · ${chg} 变更` : ""})`,
                      };
                    })}
                  />
                ) : (
                  <div className="flex w-full items-center gap-[0.35rem] overflow-x-auto pb-0.5">
                    {displayedPanelList.map((p) => {
                      const isActive = p.id === effectivePanelId;
                      const s = panelSummaries.get(p.id);
                      const chg = s?.changeCount || 0;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setActivePanelId(p.id)}
                          className={cn(
                            "inline-flex shrink-0 cursor-pointer items-center gap-[0.35rem] whitespace-nowrap rounded-full border px-[0.65rem] py-[0.26rem] text-[0.73rem]",
                            isActive
                              ? "border-[var(--accent-solid)] bg-accent font-semibold text-accent-foreground"
                              : cn(
                                  "border-[var(--border-subtle)] bg-card",
                                  chg > 0
                                    ? "font-semibold text-foreground"
                                    : "font-normal text-muted-foreground"
                                )
                          )}
                        >
                          <span>{p.name}</span>
                          {chg > 0 ? (
                            <span className="rounded-full bg-primary px-[5px] text-[0.66rem] text-primary-foreground">
                              {chg}
                            </span>
                          ) : (
                            <span className="text-[0.68rem] opacity-60">{s?.afterTabs.length || 0}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Row 3: Search + Quick Toggles */}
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
                  aria-label={strategy === "panel" && viewMode === "changes" ? "搜索新建面板名、标签标题或来源面板" : "搜索标签标题、域名或新建分类"}
                  placeholder={strategy === "panel" && viewMode === "changes" ? "搜索新建面板名、标签标题或来源面板..." : "搜索标签标题、域名或新建分类..."}
                  className="py-[0.28rem] pl-[1.9rem] text-[0.76rem]"
                />
              </div>

              {(strategy !== "panel" || viewMode === "tree") && changedPanelsCount > 0 && (
                <Checkbox
                  checked={onlyChangedPanels}
                  onChange={setOnlyChangedPanels}
                  label={<span>仅看有变更面板</span>}
                  ariaLabel="仅看有变更面板"
                  className="inline-flex items-center gap-[0.35rem] text-[0.73rem] text-muted-foreground"
                />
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
              {strategy === "panel" ? (
                <PanelModeGlobalSummaryView
                  panelList={panelList}
                  panelSummaries={panelSummaries}
                  originalTabs={originalTabs}
                  originalPanels={aiProcessedCache.originalSnapshot.panels || {}}
                  searchQuery={searchQuery}
                />
              ) : (
                currentSummary && (
                  <ChangesSummaryView summary={currentSummary} searchQuery={searchQuery} />
                )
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
                    ? "border-b border-[var(--border-subtle)] border-r-0"
                    : "border-b-0 border-r border-[var(--border-subtle)]"
                )}
              >
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.45rem] text-[0.78rem] font-semibold text-muted-foreground">
                  <span>重构前</span>
                  <Badge variant="outline" size="sm">{currentSummary?.beforeTabs.length || 0} 标签</Badge>
                </div>

                <div className="flex-1 overflow-y-auto p-3">
                  <DiffTreeColumn
                    nodes={currentSummary?.beforeTree || []}
                    isBefore
                    searchQuery={searchQuery}
                    removedIds={currentSummary?.removedIds}
                    expandAll={expandAllTree}
                  />
                </div>
              </div>

              {/* Right: After */}
              <div className="flex flex-col overflow-hidden bg-background">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.45rem] text-[0.78rem] font-semibold text-accent-foreground">
                  <span>重构后</span>
                  <Badge variant="subtle" size="sm">{currentSummary?.afterTabs.length || 0} 标签</Badge>
                </div>

                <div className="flex-1 overflow-y-auto p-3">
                  <DiffTreeColumn
                    nodes={currentSummary?.afterTree || []}
                    isBefore={false}
                    searchQuery={searchQuery}
                    movedInIds={currentSummary?.movedInIds}
                    expandAll={expandAllTree}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
            <div className="text-[0.76rem] text-muted-foreground">
              确认应用后将写入快照树，并自动生成可搜索的合并变更报告。
            </div>

            <div className="flex items-center gap-[0.45rem]">
              <Button variant="ghost" size="xs" pill onClick={onClose}>
                取消
              </Button>
              <Button variant="solid" size="xs" pill onClick={handleDirectApply}>
                <Check size={14} />
                <span>确认应用并生成报告</span>
              </Button>
            </div>
          </div>
        </Dialog.Content>
        )}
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

function PanelModeGlobalSummaryView({
  panelList,
  panelSummaries,
  originalTabs,
  originalPanels,
  searchQuery,
}: {
  panelList: { id: string; name: string }[];
  panelSummaries: Map<string, ComputedPanelSummary>;
  originalTabs: SideberyTab[];
  originalPanels: Record<string, any>;
  searchQuery: string;
}) {
  const newPanels = panelList.filter((p) => p.id.startsWith("panel_cat_"));
  const legacyPanels = panelList.filter((p) => !p.id.startsWith("panel_cat_"));

  const [expandedPanels, setExpandedPanels] = useState<Set<string>>(
    () => new Set(newPanels.map((p) => p.id))
  );

  useEffect(() => {
    setExpandedPanels(new Set(panelList.filter((p) => p.id.startsWith("panel_cat_")).map((p) => p.id)));
  }, [panelList]);

  const origTabPanelNameById = useMemo(() => {
    const map = new Map<string | number, string>();
    for (const t of originalTabs) {
      const pId = t.panelId || "main";
      const pName = originalPanels[pId]?.name || (pId === "main" ? "主面板" : pId);
      map.set(t.id, pName);
    }
    return map;
  }, [originalTabs, originalPanels]);

  const q = searchQuery.trim().toLowerCase();

  const filteredNewPanels = newPanels.filter((p) => {
    const s = panelSummaries.get(p.id);
    if (!s || s.afterTabs.length === 0) return false;
    if (!q) return true;
    if (p.name.toLowerCase().includes(q)) return true;
    return s.afterTabs.some(
      (t) => matchesSearch(t, q) || (origTabPanelNameById.get(t.id) || "").toLowerCase().includes(q)
    );
  });

  const togglePanelCard = (id: string) => {
    setExpandedPanels((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const totalMovedTabs = newPanels.reduce(
    (acc, p) => acc + (panelSummaries.get(p.id)?.afterTabs.length || 0),
    0
  );
  const retainedOldTabs = legacyPanels.reduce(
    (acc, p) => acc + (panelSummaries.get(p.id)?.afterTabs.length || 0),
    0
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Top Compact Overview of Panel Reconstruction */}
      <div className="flex flex-col gap-[0.45rem] rounded-[0.75rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.9rem] py-[0.7rem]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-[0.45rem] text-[0.78rem] font-bold text-accent-foreground">
            <PanelsTopLeft size={14} />
            <span>全局重建 {newPanels.length} 个顶层面板（迁入 {totalMovedTabs} 个标签）</span>
          </div>
          {retainedOldTabs > 0 && (
            <span className="text-[0.72rem] text-muted-foreground">
              原面板留守 {retainedOldTabs} 个固定/豁免或未归类标签
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-[0.35rem]">
          {legacyPanels.map((lp) => {
            const s = panelSummaries.get(lp.id);
            if (!s || (s.beforeTabs.length === 0 && s.afterTabs.length === 0)) return null;
            return (
              <Badge key={lp.id} variant="outline" size="sm" className="text-[0.68rem] text-muted-foreground">
                {lp.name}: {s.beforeTabs.length} → {s.afterTabs.length}
              </Badge>
            );
          })}
        </div>
      </div>

      {/* Waterfall Cards for Each Newly Created Panel */}
      {filteredNewPanels.length === 0 ? (
        <div className="p-8 text-center text-[0.8rem] text-muted-foreground">
          {q ? `未匹配到 “${searchQuery}” 相关新建面板或标签` : "当前方案暂无新建分类面板"}
        </div>
      ) : (
        <MasonryColumns
          items={filteredNewPanels.map((p) => ({
            ...p,
            afterTabs: panelSummaries.get(p.id)?.afterTabs || [],
          }))}
          getKey={(p) => p.id}
          estimateHeight={estimateNewPanelHeight}
          renderItem={(panel) => {
            const s = panelSummaries.get(panel.id);
            const tabs = (s?.afterTabs || []).filter(
              (t) =>
                !q ||
                panel.name.toLowerCase().includes(q) ||
                matchesSearch(t, q) ||
                (origTabPanelNameById.get(t.id) || "").toLowerCase().includes(q)
            );
            const isExpanded = expandedPanels.has(panel.id) || Boolean(q);

            const sourceBreakdown = new Map<string, number>();
            for (const t of s?.afterTabs || []) {
              const src = origTabPanelNameById.get(t.id) || "原面板";
              sourceBreakdown.set(src, (sourceBreakdown.get(src) || 0) + 1);
            }
            const sourceHint = Array.from(sourceBreakdown.entries())
              .map(([name, cnt]) => `${name}(${cnt})`)
              .join(" · ");

            return (
              <div className="overflow-hidden rounded-[0.65rem] border border-[var(--accent-border)] bg-card">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? "折叠" : "展开"}面板 ${panel.name}`}
                  onClick={() => togglePanelCard(panel.id)}
                  className="flex w-full cursor-pointer flex-col gap-[0.2rem] border-0 bg-accent px-3 py-[0.55rem] text-left text-foreground"
                >
                  <div className="flex w-full items-center justify-between gap-[0.4rem]">
                    <span className="inline-flex min-w-0 items-center gap-[0.4rem] text-[0.78rem] font-bold text-accent-foreground">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <PanelsTopLeft size={13} className="shrink-0" />
                      <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                        {panel.name}
                      </span>
                    </span>
                    <Badge variant="subtle" size="sm" className="shrink-0 text-[0.66rem]">
                      {s?.afterTabs.length || 0}
                    </Badge>
                  </div>
                  {sourceHint && (
                    <div className="overflow-hidden text-ellipsis whitespace-nowrap pl-[1.1rem] text-[0.66rem] text-muted-foreground">
                      来自: {sourceHint}
                    </div>
                  )}
                </button>

                {isExpanded && tabs.length > 0 && (
                  <div className="flex max-h-[260px] flex-col gap-1 overflow-y-auto px-[0.7rem] py-[0.45rem]">
                    {tabs.map((tab) => {
                      const srcName = origTabPanelNameById.get(tab.id);
                      const domain = extractDomain(tab.url);
                      return (
                        <div
                          key={tab.id}
                          className="flex items-center justify-between gap-[0.45rem] text-[0.74rem] text-foreground"
                        >
                          <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                            · {tab.title || tab.url}
                          </span>
                          <span className="shrink-0 text-[0.65rem] text-muted-foreground">
                            {srcName ? `${srcName} →` : domain}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }}
        />
      )}
    </div>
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
    return matchesSearch(g.tab, q) || g.children.some((c) => matchesSearch(c.tab, q));
  });
  const filteredMovedIn = summary.movedInTabs.filter((t) => matchesSearch(t, q));
  const filteredRemoved = summary.removedTabs.filter((t) => matchesSearch(t, q));

  if (summary.changeCount === 0) {
    return (
      <div className="rounded-[0.75rem] border border-dashed border-[var(--border-subtle)] px-4 py-10 text-center text-[0.82rem] text-muted-foreground">
        面板「{summary.panelName}」无变更（保持 {summary.afterTabs.length} 个标签原位）
      </div>
    );
  }

  if (q && filteredGroups.length === 0 && filteredMovedIn.length === 0 && filteredRemoved.length === 0) {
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
      {filteredGroups.length > 0 && (
        <div className="flex flex-col gap-[0.45rem]">
          <div className="text-[0.76rem] font-bold text-[var(--success)]">
            新建分类 / 分组 ({filteredGroups.length})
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
                    className="flex w-full cursor-pointer items-center justify-between gap-[0.4rem] border-0 bg-[var(--success-subtle)] px-3 py-[0.55rem] text-left text-[0.78rem] font-semibold text-foreground"
                  >
                    <span className="inline-flex min-w-0 items-center gap-[0.4rem]">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <Folder size={13} className="shrink-0 text-[var(--success)]" />
                      <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                        {group.tab.title || "未命名分类"}
                      </span>
                    </span>
                    <Badge variant="subtle" size="sm" className="shrink-0 text-[0.66rem] text-[var(--success)]">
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
                              <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                                · {child.tab.title || child.tab.url}
                              </span>
                              {domain && (
                                <span className="shrink-0 text-[0.66rem] text-muted-foreground">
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
                    idx === 0 ? "border-t-0" : "border-t border-[var(--border-subtle)]"
                  )}
                >
                  <span className="shrink-0 font-bold text-[var(--accent)]">+</span>
                  <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                    {tab.title || tab.url}
                  </span>
                  {domain && <span className="shrink-0 text-[0.68rem] text-muted-foreground">{domain}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filteredRemoved.length > 0 && (
        <div className="flex flex-col gap-[0.35rem]">
          <div className="text-[0.76rem] font-bold text-[var(--danger)]">
            移出此面板 ({filteredRemoved.length})
          </div>
          <div className="overflow-hidden rounded-[0.65rem] border border-[var(--danger-border)]">
            {filteredRemoved.map((tab, idx) => {
              const domain = extractDomain(tab.url);
              return (
                <div
                  key={tab.id}
                  className={cn(
                    "flex items-center gap-2 bg-[var(--danger-subtle)] px-[0.7rem] py-[0.42rem] text-[0.76rem]",
                    idx === 0 ? "border-t-0" : "border-t border-[var(--border-subtle)]"
                  )}
                >
                  <span className="shrink-0 font-bold text-[var(--danger)]">−</span>
                  <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap line-through opacity-85">
                    {tab.title || tab.url}
                  </span>
                  {domain && <span className="shrink-0 text-[0.68rem] text-muted-foreground">{domain}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function estimateNewPanelHeight(panel: { id: string; name?: string; afterTabs?: SideberyTab[] }): number {
  return 48 + Math.min((panel.afterTabs?.length || 0) * 26, 260);
}

function DiffTreeColumn({
  nodes,
  isBefore,
  searchQuery,
  removedIds,
  movedInIds,
  expandAll,
}: {
  nodes: TabTreeNode[];
  isBefore: boolean;
  searchQuery: string;
  removedIds?: Set<string | number>;
  movedInIds?: Set<string | number>;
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
  matchIds,
  collapsed,
  onToggle,
}: {
  node: TabTreeNode;
  isBefore: boolean;
  searchQuery: string;
  removedIds?: Set<string | number>;
  movedInIds?: Set<string | number>;
  matchIds: ReadonlySet<string> | null;
  collapsed: boolean;
  onToggle: () => void;
}) {

  const isGroup = node.isGroup || Boolean((node as any).categoryName);
  const isNewlyAddedGroup =
    !isBefore && (isSyntheticHeaderId(node.id) || Boolean((node as any).categoryName));
  const isRemoved = isBefore && Boolean(removedIds?.has(node.tab.id));
  const isMovedIn = !isBefore && Boolean(movedInIds?.has(node.tab.id));

  const stateClasses = isRemoved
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
          "flex items-center gap-[0.35rem] rounded-md border px-2 py-[0.28rem] text-[0.78rem]",
          stateClasses,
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
            {String(node.id).startsWith("cat_") || Boolean((node as any).categoryName) ? "分类" : "Group"}
          </span>
        )}
        {isRemoved && <span className="shrink-0 font-bold">−</span>}
        {isMovedIn && <span className="shrink-0 font-bold">+</span>}
        <span
          className={cn(
            "flex-1 overflow-hidden text-ellipsis whitespace-nowrap",
            isRemoved && "line-through"
          )}
        >
          {node.tab.title || node.tab.url}
        </span>
        {node.children.length > 0 && (
          <span className="shrink-0 text-[0.68rem] text-muted-foreground">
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
