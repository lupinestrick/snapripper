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
          <div
            style={{
              padding: "0.8rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: "var(--bg-surface)",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
              <Sparkles size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 700 }}>
                AI 方案变更确认
              </Dialog.Title>
              <Badge
                variant="subtle"
                size="sm"
                style={{ backgroundColor: "var(--success-subtle)", color: "var(--success)", fontSize: "0.7rem" }}
              >
                已归类 {summary.categorizedCount} ({categorizedPercent}%)
              </Badge>
              {summary.uncategorizedCount > 0 && (
                <Badge variant="subtle" size="sm" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                  保持原位 {summary.uncategorizedCount}
                </Badge>
              )}
              <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                {changedPanelsCount} / {panelList.length} 个面板有变更
              </span>
            </div>

            <Dialog.CloseTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                pill
                onClick={onClose}
                style={{ color: "var(--text-muted)", padding: "4px" }}
                title="关闭"
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Toolbar: Separated Rows (Strategy/View | Dedicated Panel Strip | Search) */}
          <div
            style={{
              padding: "0.6rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              flexDirection: "column",
              gap: "0.55rem",
            }}
          >
            {/* Row 1: Fixed Strategy Controls + View Mode Switcher */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.65rem", flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                <SegmentGroup
                  value={strategy}
                  onChange={handleStrategyChange}
                  options={[
                    {
                      value: "keep" as const,
                      label: (
                        <span title="不跨面板，仅在各原面板内按分类建组" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                          <FolderTree size={12} />
                          <span>原地建组</span>
                        </span>
                      ),
                    },
                    {
                      value: "merge" as const,
                      label: (
                        <span title="在现有面板中按类智能归并或集中至指定面板" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                          <Folder size={12} />
                          <span>跨面板归并</span>
                        </span>
                      ),
                    },
                    {
                      value: "panel" as const,
                      label: (
                        <span title="抛弃旧面板划分，按每个分类新建顶层面板" style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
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
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                        <GitCommit size={13} />
                        <span>变更摘要</span>
                      </span>
                    ),
                  },
                  {
                    value: "tree" as const,
                    label: (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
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
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", minWidth: 0 }}>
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
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", overflowX: "auto", paddingBottom: "2px", width: "100%" }}>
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
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.35rem",
                            padding: "0.26rem 0.65rem",
                            borderRadius: "9999px",
                            border: "1px solid",
                            borderColor: isActive ? "var(--accent-solid)" : "var(--border-subtle)",
                            backgroundColor: isActive ? "var(--accent-subtle)" : "var(--bg-card)",
                            color: isActive ? "var(--accent-text)" : chg > 0 ? "var(--text-main)" : "var(--text-muted)",
                            fontSize: "0.73rem",
                            fontWeight: isActive || chg > 0 ? 600 : 400,
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                            cursor: "pointer",
                          }}
                        >
                          <span>{p.name}</span>
                          {chg > 0 ? (
                            <span
                              style={{
                                fontSize: "0.66rem",
                                padding: "0 5px",
                                borderRadius: "9999px",
                                backgroundColor: "var(--accent-solid)",
                                color: "var(--accent-fg)",
                              }}
                            >
                              {chg}
                            </span>
                          ) : (
                            <span style={{ fontSize: "0.68rem", opacity: 0.6 }}>{s?.afterTabs.length || 0}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Row 3: Search + Quick Toggles */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
              <div style={{ position: "relative", flex: 1, minWidth: "200px" }}>
                <Search
                  size={13}
                  style={{
                    position: "absolute",
                    left: "0.65rem",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-muted)",
                  }}
                />
                <Input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label={strategy === "panel" && viewMode === "changes" ? "搜索新建面板名、标签标题或来源面板" : "搜索标签标题、域名或新建分类"}
                  placeholder={strategy === "panel" && viewMode === "changes" ? "搜索新建面板名、标签标题或来源面板..." : "搜索标签标题、域名或新建分类..."}
                  style={{ paddingLeft: "1.9rem", fontSize: "0.76rem", paddingTop: "0.28rem", paddingBottom: "0.28rem" }}
                />
              </div>

              {(strategy !== "panel" || viewMode === "tree") && changedPanelsCount > 0 && (
                <Checkbox
                  checked={onlyChangedPanels}
                  onChange={setOnlyChangedPanels}
                  label={<span>仅看有变更面板</span>}
                  ariaLabel="仅看有变更面板"
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", fontSize: "0.73rem", color: "var(--text-muted)" }}
                />
              )}

              {viewMode === "tree" && (
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  aria-pressed={expandAllTree}
                  onClick={() => setExpandAllTree((prev) => !prev)}
                  style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}
                >
                  <ChevronsUpDown size={12} />
                  <span>{expandAllTree ? "全部折叠" : "全部展开"}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Main Diff Content Area */}
          {viewMode === "changes" ? (
            <div style={{ flex: 1, overflowY: "auto", padding: "1rem 1.25rem", backgroundColor: "var(--bg-canvas)" }}>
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
            <div style={{ flex: 1, display: "grid", gridTemplateColumns: diffLayout.gridTemplateColumns, gridTemplateRows: diffLayout.gridTemplateRows, overflow: "hidden" }}>
              {/* Left: Before */}
              <div
                style={{
                  borderRight: diffLayout.stacked ? "none" : "1px solid var(--border-subtle)",
                  borderBottom: diffLayout.stacked ? "1px solid var(--border-subtle)" : "none",
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  backgroundColor: "var(--bg-canvas)",
                }}
              >
                <div
                  style={{
                    padding: "0.45rem 1rem",
                    backgroundColor: "var(--bg-surface)",
                    borderBottom: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: "0.78rem",
                    fontWeight: 600,
                    color: "var(--text-muted)",
                  }}
                >
                  <span>重构前</span>
                  <Badge variant="outline" size="sm">{currentSummary?.beforeTabs.length || 0} 标签</Badge>
                </div>

                <div style={{ flex: 1, overflowY: "auto", padding: "0.75rem" }}>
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
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  backgroundColor: "var(--bg-canvas)",
                }}
              >
                <div
                  style={{
                    padding: "0.45rem 1rem",
                    backgroundColor: "var(--bg-surface)",
                    borderBottom: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: "0.78rem",
                    fontWeight: 600,
                    color: "var(--accent-text)",
                  }}
                >
                  <span>重构后</span>
                  <Badge variant="subtle" size="sm">{currentSummary?.afterTabs.length || 0} 标签</Badge>
                </div>

                <div style={{ flex: 1, overflowY: "auto", padding: "0.75rem" }}>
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
          <div
            style={{
              padding: "0.75rem 1.25rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
              确认应用后将写入快照树，并自动生成可搜索的合并变更报告。
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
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
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Top Compact Overview of Panel Reconstruction */}
      <div
        style={{
          padding: "0.7rem 0.9rem",
          borderRadius: "0.75rem",
          backgroundColor: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: "0.45rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.78rem", fontWeight: 700, color: "var(--accent-text)" }}>
            <PanelsTopLeft size={14} />
            <span>全局重建 {newPanels.length} 个顶层面板（迁入 {totalMovedTabs} 个标签）</span>
          </div>
          {retainedOldTabs > 0 && (
            <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
              原面板留守 {retainedOldTabs} 个固定/豁免或未归类标签
            </span>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
          {legacyPanels.map((lp) => {
            const s = panelSummaries.get(lp.id);
            if (!s || (s.beforeTabs.length === 0 && s.afterTabs.length === 0)) return null;
            return (
              <Badge key={lp.id} variant="outline" size="sm" style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                {lp.name}: {s.beforeTabs.length} → {s.afterTabs.length}
              </Badge>
            );
          })}
        </div>
      </div>

      {/* Waterfall Cards for Each Newly Created Panel */}
      {filteredNewPanels.length === 0 ? (
        <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.8rem", color: "var(--text-muted)" }}>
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
              <div
                style={{
                  borderRadius: "0.65rem",
                  border: "1px solid var(--accent-border)",
                  backgroundColor: "var(--bg-card)",
                  overflow: "hidden",
                }}
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? "折叠" : "展开"}面板 ${panel.name}`}
                  onClick={() => togglePanelCard(panel.id)}
                  style={{
                    width: "100%",
                    padding: "0.55rem 0.75rem",
                    backgroundColor: "var(--accent-subtle)",
                    border: "none",
                    color: "var(--text-main)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.2rem",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <div style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.4rem" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minWidth: 0, fontSize: "0.78rem", fontWeight: 700, color: "var(--accent-text)" }}>
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <PanelsTopLeft size={13} style={{ flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {panel.name}
                      </span>
                    </span>
                    <Badge variant="subtle" size="sm" style={{ fontSize: "0.66rem", flexShrink: 0 }}>
                      {s?.afterTabs.length || 0}
                    </Badge>
                  </div>
                  {sourceHint && (
                    <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", paddingLeft: "1.1rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      来自: {sourceHint}
                    </div>
                  )}
                </button>

                {isExpanded && tabs.length > 0 && (
                  <div
                    style={{
                      padding: "0.45rem 0.7rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.25rem",
                      maxHeight: "260px",
                      overflowY: "auto",
                    }}
                  >
                    {tabs.map((tab) => {
                      const srcName = origTabPanelNameById.get(tab.id);
                      const domain = extractDomain(tab.url);
                      return (
                        <div
                          key={tab.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.45rem",
                            fontSize: "0.74rem",
                            color: "var(--text-main)",
                          }}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            · {tab.title || tab.url}
                          </span>
                          <span style={{ fontSize: "0.65rem", color: "var(--text-muted)", flexShrink: 0 }}>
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
      <div
        style={{
          padding: "2.5rem 1rem",
          textAlign: "center",
          borderRadius: "0.75rem",
          border: "1px dashed var(--border-subtle)",
          color: "var(--text-muted)",
          fontSize: "0.82rem",
        }}
      >
        面板「{summary.panelName}」无变更（保持 {summary.afterTabs.length} 个标签原位）
      </div>
    );
  }

  if (q && filteredGroups.length === 0 && filteredMovedIn.length === 0 && filteredRemoved.length === 0) {
    return (
      <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.8rem", color: "var(--text-muted)" }}>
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
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {filteredGroups.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--success)" }}>
            新建分类 / 分组 ({filteredGroups.length})
          </div>

          <MasonryColumns
            items={filteredGroups}
            getKey={(group) => group.id}
            estimateHeight={estimateChangesGroupHeight}
            renderItem={(group) => {
              const isExpanded = expandedGroups.has(group.id) || Boolean(q);
              return (
                <div
                  style={{
                    borderRadius: "0.65rem",
                    border: "1px solid var(--success-border)",
                    backgroundColor: "var(--bg-card)",
                    overflow: "hidden",
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? "折叠" : "展开"}${group.tab.title || "未命名分组"}`}
                    onClick={() => toggleGroup(group.id)}
                    style={{
                      width: "100%",
                      padding: "0.55rem 0.75rem",
                      backgroundColor: "var(--success-subtle)",
                      border: "none",
                      color: "var(--text-main)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.4rem",
                      cursor: "pointer",
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      textAlign: "left",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minWidth: 0 }}>
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <Folder size={13} style={{ color: "var(--success)", flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {group.tab.title || "未命名分类"}
                      </span>
                    </span>
                    <Badge variant="subtle" size="sm" style={{ fontSize: "0.66rem", color: "var(--success)", flexShrink: 0 }}>
                      {group.children.length}
                    </Badge>
                  </button>

                  {isExpanded && group.children.length > 0 && (
                    <div
                      style={{
                        padding: "0.45rem 0.7rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.25rem",
                        maxHeight: "260px",
                        overflowY: "auto",
                      }}
                    >
                      {group.children
                        .filter((c) => !q || matchesSearch(c.tab, q) || matchesSearch(group.tab, q))
                        .map((child) => {
                          const domain = extractDomain(child.tab.url);
                          return (
                            <div
                              key={child.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.45rem",
                                fontSize: "0.74rem",
                                color: "var(--text-main)",
                              }}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                · {child.tab.title || child.tab.url}
                              </span>
                              {domain && (
                                <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", flexShrink: 0 }}>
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
        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--accent-text)" }}>
            跨面板移入标签 ({filteredMovedIn.length})
          </div>
          <div style={{ borderRadius: "0.65rem", border: "1px solid var(--accent-border)", overflow: "hidden" }}>
            {filteredMovedIn.map((tab, idx) => {
              const domain = extractDomain(tab.url);
              return (
                <div
                  key={tab.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    padding: "0.42rem 0.7rem",
                    borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                    backgroundColor: "var(--accent-subtle)",
                    fontSize: "0.76rem",
                  }}
                >
                  <span style={{ fontWeight: 700, color: "var(--accent)", flexShrink: 0 }}>+</span>
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {tab.title || tab.url}
                  </span>
                  {domain && <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", flexShrink: 0 }}>{domain}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {filteredRemoved.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--danger)" }}>
            移出此面板 ({filteredRemoved.length})
          </div>
          <div style={{ borderRadius: "0.65rem", border: "1px solid var(--danger-border)", overflow: "hidden" }}>
            {filteredRemoved.map((tab, idx) => {
              const domain = extractDomain(tab.url);
              return (
                <div
                  key={tab.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    padding: "0.42rem 0.7rem",
                    borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                    backgroundColor: "var(--danger-subtle)",
                    fontSize: "0.76rem",
                  }}
                >
                  <span style={{ fontWeight: 700, color: "var(--danger)", flexShrink: 0 }}>−</span>
                  <span
                    style={{
                      flex: 1,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      textDecoration: "line-through",
                      opacity: 0.85,
                    }}
                  >
                    {tab.title || tab.url}
                  </span>
                  {domain && <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", flexShrink: 0 }}>{domain}</span>}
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
      <div style={{ padding: "1.5rem", textAlign: "center", fontSize: "0.76rem", color: "var(--text-muted)" }}>
        无匹配节点
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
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

  const bgColor = isRemoved
    ? "var(--danger-subtle)"
    : isNewlyAddedGroup
      ? "var(--success-subtle)"
      : isMovedIn
        ? "var(--accent-subtle)"
        : "var(--bg-subtle)";

  const borderColor = isRemoved
    ? "var(--danger-border)"
    : isNewlyAddedGroup
      ? "var(--success-border)"
      : isMovedIn
        ? "var(--accent-border)"
        : "var(--border-subtle)";

  const textColor = isRemoved
    ? "var(--danger)"
    : isNewlyAddedGroup
      ? "var(--success)"
      : isMovedIn
        ? "var(--accent-text)"
        : "var(--text-main)";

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
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.35rem",
          padding: "0.28rem 0.5rem",
          borderRadius: "0.375rem",
          backgroundColor: bgColor,
          border: `1px solid ${borderColor}`,
          fontSize: "0.78rem",
          color: textColor,
          cursor: visibleChildren.length > 0 ? "pointer" : "default",
        }}
      >
        {visibleChildren.length > 0 && (
          <span aria-hidden="true" style={{ display: "inline-flex", color: "var(--text-muted)", flexShrink: 0 }}>
            {collapsed && !searchQuery ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </span>
        )}
        {isGroup && (
          <span style={{ padding: "0 5px", borderRadius: "9999px", backgroundColor: "var(--bg-card)", border: "1px solid var(--border-subtle)", fontSize: "0.62rem", color: "var(--text-muted)", flexShrink: 0 }}>
            {String(node.id).startsWith("cat_") || Boolean((node as any).categoryName) ? "分类" : "Group"}
          </span>
        )}
        {isRemoved && <span style={{ fontWeight: 700, flexShrink: 0 }}>−</span>}
        {isMovedIn && <span style={{ fontWeight: 700, flexShrink: 0 }}>+</span>}
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            flex: 1,
            textDecoration: isRemoved ? "line-through" : undefined,
          }}
        >
          {node.tab.title || node.tab.url}
        </span>
        {node.children.length > 0 && (
          <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", flexShrink: 0 }}>
            ({node.children.length})
          </span>
        )}
      </div>

      {visibleChildren.length > 0 && (!collapsed || Boolean(searchQuery)) && (
        <div
          style={{
            paddingLeft: "1.1rem",
            borderLeft: "1px solid var(--border-subtle)",
            marginTop: "0.22rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.22rem",
          }}
        >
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
