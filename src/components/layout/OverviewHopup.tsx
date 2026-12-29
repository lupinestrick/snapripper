"use client";

import React, { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree, isGroupTab } from "@/services/snapshotParser";
import { isTabInDuplicateSet } from "@/services/treeOperations";
import { summarizeTabTags } from "@/services/aiTaggingService";
import {
  EMPTY_OVERVIEW_HEAVY,
  computeOverviewHeavyAnalytics,
  type OverviewHeavyAnalytics,
} from "@/services/overviewAnalyticsCache";
import { extractDomain, isExemptUrl } from "@/utils/urlHelper";
import { buildSnapshotFingerprint } from "@/services/snapshotFingerprint";
import { isProportionReportStale } from "@/services/overviewAiAnalysis";
import { OverviewAIAnalysisTab } from "@/components/layout/OverviewAIAnalysisTab";
import { TopicProportionCard } from "@/components/layout/TopicProportionCard";
import { isBoardWorkbenchStyle, openBoardColumn } from "@/services/boardNavigation";
import { shouldHandleRowKeyActivation } from "@/utils/a11y";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UnifiedTabs } from "@/components/ui/tabs";
import { PanelLoadBar } from "@/components/ui/PanelLoadBar";
import { cn } from "@/lib/utils";
import {
  X,
  BarChart3,
  Globe,
  Layers,
  Sparkles,
  CopyCheck,
  SlidersHorizontal,
  ArrowRight,
  FolderTree,
  Shield,
  Tag,
  Activity,
} from "lucide-react";

interface OverviewHopupProps {
  isOpen: boolean;
  onClose: () => void;
}

type OverviewTab = "overview" | "domains" | "rules_clusters" | "ai_analysis";

export function OverviewHopup({ isOpen, onClose }: OverviewHopupProps) {
  const {
    rawSnapshot,
    initialSnapshot,
    initialLoadedAt,
    fileName,
    activeWindowId,
    rootNodes,
    duplicateUrls,
    aiTabTags,
    proportionReport,
    setActivePanelId,
    setSearchQuery,
    setContainerFilter,
    setOnlyDuplicates,
    setRuleFilter,
    setOnlyUnmatchedByRules,
    setAiTagFilter,
  } = useSnapshotStore();
  const { rulesSettings, setActivePage, exemptPinned, exemptInternalPages } = useConfigStore();
  const rules = rulesSettings?.rules || [];
  const [activeTab, setActiveTab] = useState<OverviewTab>("overview");
  const [heavyAnalytics, setHeavyAnalytics] = useState<OverviewHeavyAnalytics | null>(null);
  const [heavyPending, setHeavyPending] = useState(false);
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const heavyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const allTabs = useMemo(
    () => (isOpen && rawSnapshot ? flattenTabTree(rootNodes) : []),
    [isOpen, rawSnapshot, rootNodes]
  );

  const tabById = useMemo(() => {
    const map = new Map<string, (typeof allTabs)[number]>();
    for (const t of allTabs) map.set(String(t.id), t);
    return map;
  }, [allTabs]);

  // PFM(19): 聚类、规则预演与基线 diff 可能很重，延后到首帧之后并缓存结果，避免打开弹窗阻塞主线程
  useEffect(() => {
    if (!isOpen || !rawSnapshot) {
      setHeavyAnalytics(null);
      setHeavyPending(false);
      setSelectedClusterId(null);
      return;
    }
    let cancelled = false;
    setHeavyPending(true);
    const timer = setTimeout(() => {
      heavyTimerRef.current = null;
      if (cancelled) return;
      const next = computeOverviewHeavyAnalytics({
        rawSnapshot,
        initialSnapshot,
        activeWindowId,
        rootNodes,
        tabs: allTabs,
        rules,
        exemptPinned,
        exemptInternalPages,
      });
      if (cancelled) return;
      startTransition(() => {
        setHeavyAnalytics(next);
        setHeavyPending(false);
      });
    }, 0);
    heavyTimerRef.current = timer;
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (heavyTimerRef.current === timer) heavyTimerRef.current = null;
    };
  }, [isOpen, rawSnapshot, initialSnapshot, activeWindowId, rootNodes, allTabs, rules, exemptPinned, exemptInternalPages]);

  const lightAnalytics = useMemo(() => {
    if (!isOpen || !rawSnapshot) return null;

    const panels = rawSnapshot.panels || {};
    const panelEntriesList = Object.values(panels) as any[];

    const panelCounts = new Map<string, number>();
    const domainCounts = new Map<string, number>();
    const containerCounts = new Map<string, number>();

    let groupCount = 0;
    let pinnedCount = 0;
    let otherExemptCount = 0;
    let duplicateTabCount = 0;

    for (const t of allTabs) {
      const pId = t.panelId || "main";
      panelCounts.set(pId, (panelCounts.get(pId) || 0) + 1);

      // Mutually exclusive partition: organizable + group + pinned + otherExempt === totalTabs.
      if (isGroupTab(t)) {
        groupCount++;
      } else if (t.pinned) {
        pinnedCount++;
      } else if (isExemptUrl(t.url, false)) {
        otherExemptCount++;
      }
      if (isTabInDuplicateSet(t, duplicateUrls)) duplicateTabCount++;

      const d = extractDomain(t.url);
      if (d) {
        domainCounts.set(d, (domainCounts.get(d) || 0) + 1);
      }

      const cId = t.containerId || "firefox-default";
      containerCounts.set(cId, (containerCounts.get(cId) || 0) + 1);
    }

    // Include panels referenced by tabs even when their metadata is missing.
    const panelIds = Array.from(new Set([...panelEntriesList.map(p => p.id), ...panelCounts.keys()]));
    const panelRows = panelIds.map((id) => {
      const p = panels[id] || { id, name: id === "main" ? "主面板" : id };
      const count = panelCounts.get(p.id) || 0;
      const pct = allTabs.length > 0 ? Math.round((count / allTabs.length) * 100) : 0;
      return {
        id: p.id,
        name: p.name || p.id,
        color: panels[id]?.color || rawSnapshot.sidebar?.panels?.[id]?.color,
        count,
        pct,
      };
    });

    const emptyPanels = panelRows.filter((p) => p.count === 0);

    const topDomains = Array.from(domainCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([domain, count]) => ({
        domain,
        count,
        pct: allTabs.length > 0 ? ((count / allTabs.length) * 100).toFixed(1) : "0",
      }));

    const CONTAINER_COLOR_MAP: Record<string, string> = {
      blue: "#3b82f6",
      turquoise: "#14b8a6",
      green: "#22c55e",
      yellow: "#eab308",
      orange: "#f97316",
      red: "#ef4444",
      pink: "#ec4899",
      purple: "#a855f7",
      toolbar: "#64748b",
    };

    const containersMap = (rawSnapshot.containers || {}) as Record<string, any>;
    const containerRows = Array.from(containerCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => {
        const meta = containersMap[id];
        const rawColor = typeof meta?.color === "string" ? meta.color.trim() : "";
        const color = rawColor.startsWith("#")
          ? rawColor
          : CONTAINER_COLOR_MAP[rawColor] || (id === "firefox-default" ? "#94a3b8" : "var(--accent)");
        return {
          id,
          name: meta?.name || (id === "firefox-default" ? "默认容器" : id),
          count,
          pct: allTabs.length > 0 ? Math.round((count / allTabs.length) * 100) : 0,
          color,
        };
      });

    // Top 5 largest subtrees
    const countDescendants = (node: typeof rootNodes[number]): number => {
      if (!node.children || node.children.length === 0) return 0;
      return node.children.reduce((acc, child) => acc + 1 + countDescendants(child), 0);
    };
    const topSubtrees = rootNodes
      .map((node) => ({
        id: node.id,
        title: node.tab.title || "未命名节点",
        panelId: node.tab.panelId || "main",
        panelName: (panels[node.tab.panelId || "main"]?.name as string) || (node.tab.panelId === "main" ? "主面板" : node.tab.panelId || "主面板"),
        descendantCount: countDescendants(node),
      }))
      .filter((item) => item.descendantCount > 0)
      .sort((a, b) => b.descendantCount - a.descendantCount)
      .slice(0, 5);

    // AI Tagging summary
    const taggedTabCount = Object.keys(aiTabTags || {}).length;
    const aiTagSummary = summarizeTabTags(aiTabTags || {});

    const exemptCount = pinnedCount + otherExemptCount;
    const organizableCount = Math.max(0, allTabs.length - groupCount - exemptCount);

    return {
      totalTabs: allTabs.length,
      panelCount: panelEntriesList.length,
      groupCount,
      pinnedCount,
      otherExemptCount,
      exemptCount,
      organizableCount,
      duplicateTabCount,
      emptyPanels,
      panelRows,
      topDomains,
      containerRows,
      topSubtrees,
      taggedTabCount,
      aiTagSummary,
    };
  }, [isOpen, rawSnapshot, allTabs, duplicateUrls, aiTabTags]);

  const analytics = useMemo(() => {
    if (!lightAnalytics) return null;
    const heavy = heavyAnalytics ?? EMPTY_OVERVIEW_HEAVY;
    return {
      ...lightAnalytics,
      ...heavy,
    };
  }, [lightAnalytics, heavyAnalytics]);

  const selectedCluster = useMemo(
    () =>
      selectedClusterId && analytics
        ? analytics.clusterReport.clusters.find((c) => c.id === selectedClusterId) || null
        : null,
    [selectedClusterId, analytics]
  );

  const currentFingerprint = useMemo(
    () => buildSnapshotFingerprint(fileName, initialLoadedAt, rawSnapshot),
    [fileName, initialLoadedAt, rawSnapshot]
  );

  const ensureHeavyAnalytics = () => {
    if (!rawSnapshot) return null;
    if (heavyTimerRef.current) {
      clearTimeout(heavyTimerRef.current);
      heavyTimerRef.current = null;
    }
    const next = computeOverviewHeavyAnalytics({
      rawSnapshot,
      initialSnapshot,
      activeWindowId,
      rootNodes,
      tabs: allTabs,
      rules,
      exemptPinned,
      exemptInternalPages,
    });
    setHeavyAnalytics(next);
    setHeavyPending(false);
    return next;
  };

  const maxDomainCount = analytics?.topDomains[0]?.count || 1;

  if (!isOpen) return null;

  const jumpToWorkbench = (opts: {
    panelId?: string | null;
    query?: string;
    container?: string | null;
    onlyDup?: boolean;
    ruleId?: string | null;
    onlyUnmatched?: boolean;
    aiTag?: string | null;
  }) => {
    if (isBoardWorkbenchStyle()) {
      // The board ignores the global filters: show these conditions as a column instead.
      openBoardColumn({
        panelId: opts.panelId ?? undefined,
        query: opts.query,
        containerId: opts.container ?? undefined,
        onlyDuplicates: Boolean(opts.onlyDup),
        ruleId: opts.ruleId ?? undefined,
        onlyUnmatched: Boolean(opts.onlyUnmatched),
        aiTag: opts.aiTag ?? undefined,
      });
    } else {
      setActivePanelId(opts.panelId ?? null);
      setSearchQuery(opts.query ?? "");
      setContainerFilter(opts.container ?? null);
      setOnlyDuplicates(Boolean(opts.onlyDup));
      setRuleFilter(opts.ruleId ?? null);
      setOnlyUnmatchedByRules(Boolean(opts.onlyUnmatched));
      setAiTagFilter(opts.aiTag ?? null);
    }
    setActivePage("workbench");
    onClose();
  };

  if (!rawSnapshot || !analytics) {
    return (
      <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <Dialog.Backdrop style={{ zIndex: 110 }} />
        <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 120 }}>
          <Dialog.Content
            className="w-[92vw] max-w-[420px] border border-border bg-card text-foreground"
            style={{
              padding: "1.5rem",
              textAlign: "center",
            }}
          >
            <div className="flex justify-end">
              <Button variant="ghost" size="xs" pill onClick={onClose} aria-label="关闭" title="关闭" className="p-1">
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
            <BarChart3 size={28} className="mx-auto mb-3 mt-1 text-[var(--accent)]" />
            <Dialog.Title className="text-[1rem] font-bold">暂无快照数据</Dialog.Title>
            <Dialog.Description className="mt-[0.4rem] text-[0.8rem] text-muted-foreground">
              请先导入 Sidebery 快照 JSON 文件。
            </Dialog.Description>
            <div className="mt-[1.1rem]">
              <Button variant="solid" size="xs" pill onClick={onClose}>
                关闭
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
    );
  }

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 120 }}>
        <Dialog.Content
          className="w-[94vw] max-w-[760px] max-h-[86vh] border border-border bg-card text-foreground"
          style={{
            height: "min(640px, 84vh)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.2rem] py-[0.8rem]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <BarChart3 size={16} className="text-[var(--accent)]" />
              <Dialog.Title className="text-[0.95rem] font-bold">
                快照多维分析
              </Dialog.Title>
              <Badge variant="subtle" size="sm" className="text-[0.68rem]">
                {analytics.totalTabs} 标签 · {analytics.panelCount} 面板
              </Badge>
              {heavyPending && (
                <span role="status" className="text-[0.68rem] text-muted-foreground">
                  正在计算聚类与规则预演…
                </span>
              )}
            </div>

            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1">
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Underline Tabs */}
          <UnifiedTabs
            value={activeTab}
            onChange={setActiveTab}
            size="sm"
            listStyle={{ padding: "0 1.2rem" }}
            items={[
              { value: "overview", label: "概览", icon: <Layers size={13} /> },
              { value: "domains", label: "域名与容器", icon: <Globe size={13} /> },
              { value: "rules_clusters", label: "规则与聚类", icon: <SlidersHorizontal size={13} /> },
              { value: "ai_analysis", label: "AI 分析", icon: <Sparkles size={13} /> },
            ]}
          />

          {/* Body */}
          <div
            key={activeTab}
            className="sr-tab-panel-in flex flex-1 flex-col gap-4 overflow-y-auto px-[1.2rem] py-[1.05rem]"
          >
            {activeTab === "overview" && (
              <>
                {/* 4 KPI Cards */}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-[0.6rem]">
                  <div className="rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.7rem]">
                    <div className="text-[0.7rem] text-muted-foreground">可整理 / 总标签</div>
                    <div className="mt-[0.15rem] text-[1.15rem] font-bold">
                      {analytics.organizableCount}{" "}
                      <span className="text-[0.75rem] font-medium text-muted-foreground">
                        / {analytics.totalTabs}
                      </span>
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={analytics.duplicateTabCount === 0}
                    onClick={() =>
                      analytics.duplicateTabCount > 0 && jumpToWorkbench({ onlyDup: true })
                    }
                    className={cn(
                      "block min-h-0 w-full justify-start rounded-[0.65rem] bg-[var(--bg-surface)] px-[0.85rem] py-[0.7rem] text-left text-foreground",
                      analytics.duplicateTabCount > 0
                        ? "border-[var(--warning-border)]"
                        : "border-[var(--border-subtle)]"
                    )}
                    title={analytics.duplicateTabCount > 0 ? "点击前往工作台筛选重复标签" : undefined}
                  >
                    <div className="text-[0.7rem] text-muted-foreground">重复 URL 标签</div>
                    <div
                      className={cn(
                        "mt-[0.15rem] text-[1.15rem] font-bold",
                        analytics.duplicateTabCount > 0
                          ? "text-[var(--accent-secondary,var(--warning))]"
                          : "text-foreground"
                      )}
                    >
                      {analytics.duplicateTabCount}
                    </div>
                  </Button>

                  <div className="rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.7rem]">
                    <div className="text-[0.7rem] text-muted-foreground">原生 Group 组</div>
                    <div className="mt-[0.15rem] text-[1.15rem] font-bold">
                      {analytics.groupCount}
                    </div>
                  </div>

                  <div className="rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.7rem]">
                    <div className="text-[0.7rem] text-muted-foreground">固定 / 内部豁免</div>
                    <div className="mt-[0.15rem] text-[1.15rem] font-bold">
                      {analytics.pinnedCount}{" "}
                      <span className="text-[0.75rem] font-medium text-muted-foreground">
                        / {analytics.otherExemptCount}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Baseline Progress & Quick Actions */}
                <div className="flex flex-col gap-[0.55rem] rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.9rem] py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-[0.45rem]">
                      <Activity size={14} className="text-[var(--accent)]" />
                      <span className="text-[0.79rem] font-semibold">
                        {heavyPending && !heavyAnalytics
                          ? "正在对比初始快照…"
                          : analytics.baselineDiff.hasChanges
                            ? `较初始快照：已移除 ${analytics.baselineDiff.removedCount} · 迁移 ${analytics.baselineDiff.movedInCount} · 新建分组 ${analytics.baselineDiff.newGroupsCount}`
                            : "当前与初始快照一致"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-[0.4rem]">
                    {analytics.duplicateTabCount > 0 && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => jumpToWorkbench({ onlyDup: true })}
                        >
                          <CopyCheck size={12} />
                          <span>筛选重复项 ({analytics.duplicateTabCount})</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => {
                            setActivePage("process");
                            onClose();
                          }}
                        >
                          <span>去重清理</span>
                          <ArrowRight size={12} />
                        </Button>
                      </>
                    )}
                    {!heavyPending && analytics.unmatchedRuleCount > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        onClick={() => jumpToWorkbench({ onlyUnmatched: true })}
                      >
                        <SlidersHorizontal size={12} />
                        <span>仅看规则未命中 ({analytics.unmatchedRuleCount})</span>
                      </Button>
                    )}
                    {analytics.emptyPanels.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        onClick={() => {
                          setActivePage("process");
                          onClose();
                        }}
                      >
                        <span>处理 {analytics.emptyPanels.length} 个空面板</span>
                        <ArrowRight size={12} />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="subtle"
                      size="xs"
                      pill
                      onClick={() => {
                        setActivePage("ai");
                        onClose();
                      }}
                    >
                      <Sparkles size={12} />
                      <span>前往 AI 架构师</span>
                    </Button>
                  </div>
                </div>

                {/* Panel Load Distribution (Clickable) */}
                <div>
                  <div className="mb-[0.45rem] flex items-center justify-between">
                    <span className="text-[0.78rem] font-semibold">面板负载分布</span>
                    <span className="text-[0.7rem] text-muted-foreground">点击面板跳转工作台</span>
                  </div>
                  <PanelLoadBar panels={analytics.panelRows} onSelect={panelId => jumpToWorkbench({ panelId })} />
                </div>

                {/* AI Topic Proportion Summary */}
                <TopicProportionCard
                  report={proportionReport}
                  tabs={allTabs}
                  isStale={isProportionReportStale(
                    proportionReport,
                    currentFingerprint,
                    analytics.organizableCount
                  )}
                  onJumpToQuery={(query) => jumpToWorkbench({ query })}
                  action={
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setActiveTab("ai_analysis")}
                    >
                      <span>查看详情</span>
                      <ArrowRight size={12} />
                    </Button>
                  }
                  emptyAction={
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => setActiveTab("ai_analysis")}
                    >
                      <Sparkles size={12} />
                      <span>前往 AI 分析</span>
                    </Button>
                  }
                />
              </>
            )}

            {activeTab === "domains" && (
              <>
                {/* Top Domains */}
                <div>
                  <div className="mb-[0.45rem] flex items-center justify-between">
                    <span className="text-[0.78rem] font-semibold">Top 12 高频域名</span>
                    <span className="text-[0.7rem] text-muted-foreground">点击域名筛选</span>
                  </div>
                  {analytics.topDomains.length === 0 ? (
                    <div className="text-[0.76rem] text-muted-foreground">暂无有效域名数据</div>
                  ) : (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-[0.4rem]">
                      {analytics.topDomains.map((d) => {
                        const relWidth = Math.max(4, Math.round((d.count / maxDomainCount) * 100));
                        return (
                          <Button
                            key={d.domain}
                            variant="outline"
                            size="xs"
                            onClick={() => jumpToWorkbench({ query: d.domain })}
                            className="relative flex min-h-0 w-full items-center justify-between gap-2 overflow-hidden rounded-[0.55rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.65rem] py-[0.48rem] text-left text-[0.75rem] text-foreground"
                          >
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute bottom-0 left-0 h-[2px] bg-[var(--accent)] opacity-65"
                              style={{ width: `${relWidth}%` }}
                            />
                            <span className="truncate font-medium">
                              {d.domain}
                            </span>
                            <span className="shrink-0 font-semibold text-accent-foreground">
                              {d.count} <span className="font-normal text-muted-foreground">({d.pct}%)</span>
                            </span>
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Container Breakdown */}
                <div>
                  <div className="mb-[0.65rem] flex items-center gap-[0.35rem] text-[0.78rem] font-semibold">
                    <Shield size={13} className="text-[var(--accent)]" />
                    <span>容器分布</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.85rem]">
                    {/* SVG Donut Chart */}
                    {(() => {
                      const radius = 42;
                      const circumference = 2 * Math.PI * radius;
                      const total = analytics.containerRows.reduce((sum, item) => sum + item.count, 0) || 1;
                      let accumulated = 0;
                      return (
                        <div className="relative h-[112px] w-[112px] shrink-0">
                          <svg width={112} height={112} viewBox="0 0 112 112" className="-rotate-90">
                            <circle
                              cx={56}
                              cy={56}
                              r={radius}
                              fill="none"
                              stroke="var(--border-subtle)"
                              strokeWidth={14}
                            />
                            {analytics.containerRows.map((c) => {
                              const segLen = (c.count / total) * circumference;
                              const dashOffset = -accumulated;
                              accumulated += segLen;
                              return (
                                <circle
                                  key={c.id}
                                  className="sr-donut-segment cursor-pointer transition-opacity duration-150"
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`${c.name}: ${c.count} (${c.pct}%)`}
                                  cx={56}
                                  cy={56}
                                  r={radius}
                                  fill="none"
                                  stroke={c.color}
                                  strokeWidth={14}
                                  strokeDasharray={`${segLen} ${circumference - segLen}`}
                                  strokeDashoffset={dashOffset}
                                  onClick={() => jumpToWorkbench({ container: c.id })}
                                  onKeyDown={(e) => {
                                    if (shouldHandleRowKeyActivation(e)) {
                                      e.preventDefault();
                                      jumpToWorkbench({ container: c.id });
                                    }
                                  }}
                                >
                                  <title>{`${c.name}: ${c.count} (${c.pct}%)`}</title>
                                </circle>
                              );
                            })}
                          </svg>
                          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                            <span className="text-[0.95rem] font-bold leading-[1.1] text-foreground">
                              {total}
                            </span>
                            <span className="text-[0.65rem] text-muted-foreground">标签</span>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Legend Pills */}
                    <div className="flex min-w-[200px] flex-1 flex-wrap gap-[0.45rem]">
                      {analytics.containerRows.map((c) => (
                        <Button
                          key={c.id}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => jumpToWorkbench({ container: c.id })}
                          className="min-h-0 border border-[var(--border-subtle)] bg-card px-[0.7rem] py-[0.35rem] text-[0.74rem] text-foreground"
                        >
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: c.color }}
                          />
                          <span>{c.name}</span>
                          <span className="font-semibold text-muted-foreground">
                            {c.count} ({c.pct}%)
                          </span>
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Tree Depth Distribution */}
                <div>
                  <div className="mb-[0.45rem] flex items-center gap-[0.35rem] text-[0.78rem] font-semibold">
                    <FolderTree size={13} className="text-[var(--accent)]" />
                    <span>树状嵌套深度分布</span>
                  </div>
                  <div className="flex flex-wrap gap-[0.4rem]">
                    {Object.entries(analytics.clusterReport.treeDepthDistribution)
                      .sort((a, b) => Number(a[0]) - Number(b[0]))
                      .map(([depth, count]) => (
                        <div
                          key={depth}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.7rem] py-[0.35rem] text-[0.74rem]"
                        >
                          <span className="text-muted-foreground">第 {depth} 层：</span>
                          <strong>{count}</strong>
                        </div>
                      ))}
                  </div>
                </div>

                {/* Top 5 Largest Subtrees */}
                {analytics.topSubtrees.length > 0 && (
                  <div>
                    <div className="mb-[0.45rem] flex items-center justify-between">
                      <span className="text-[0.78rem] font-semibold">最大子树 Top 5</span>
                      <span className="text-[0.7rem] text-muted-foreground">点击定位到所在面板</span>
                    </div>
                    <div className="flex flex-col gap-[0.35rem]">
                      {analytics.topSubtrees.map((item) => (
                        <Button
                          key={item.id}
                          variant="outline"
                          size="xs"
                          onClick={() => jumpToWorkbench({ panelId: item.panelId, query: item.title })}
                          className="flex min-h-0 w-full items-center justify-between gap-[0.6rem] rounded-[0.55rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.7rem] py-[0.45rem] text-left text-[0.75rem] text-foreground"
                        >
                          <span className="truncate font-medium">
                            {item.title}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-[0.45rem]">
                            <span className="text-[0.69rem] text-muted-foreground">{item.panelName}</span>
                            <Badge variant="subtle" size="sm" className="text-[0.68rem]">
                              +{item.descendantCount} 子标签
                            </Badge>
                          </span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === "rules_clusters" && (
              <>
                {/* Rule DSL Coverage */}
                <div className="flex flex-col gap-[0.6rem] rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.85rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[0.8rem] font-semibold">
                        {heavyPending && !heavyAnalytics
                          ? "规则引擎实时覆盖率：计算中…"
                          : `规则引擎实时覆盖率：${analytics.ruleCoveragePct}%`}
                      </div>
                      <div className="mt-[0.1rem] text-[0.72rem] text-muted-foreground">
                        {heavyPending && !heavyAnalytics
                          ? `正在对现有 ${rules.length} 条规则执行预演匹配…`
                          : `${analytics.ruleMatchedTotal} / ${analytics.ruleEligibleCount} 可整理标签已被现有 ${rules.length} 条规则命中`}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => {
                        setActivePage("rules");
                        onClose();
                      }}
                    >
                      <span>管理规则</span>
                      <ArrowRight size={12} />
                    </Button>
                  </div>

                  {!(heavyPending && !heavyAnalytics) && (
                    <PanelLoadBar
                      panels={[
                        ...analytics.ruleHits.map(rule => ({
                          id: rule.id,
                          name: rule.name,
                          count: rule.hits,
                          color: rule.color,
                          detail: rule.shadowed > 0 ? `被前置规则遮蔽 ${rule.shadowed} 项（不重复计入占比）` : undefined,
                        })),
                        { id: "__unmatched__", name: "未命中", count: analytics.unmatchedRuleCount, color: "var(--border-card)" },
                      ]}
                      onSelect={(id) => {
                        if (id === "__unmatched__") {
                          jumpToWorkbench({ onlyUnmatched: true });
                        } else {
                          jumpToWorkbench({ ruleId: id });
                        }
                      }}
                    />
                  )}
                </div>

                {/* AI Tab Tagging Distribution */}
                <div className="flex flex-col gap-[0.6rem] rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.85rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-[0.4rem]">
                      <Tag size={13} className="text-[var(--accent)]" />
                      <div>
                        <div className="text-[0.8rem] font-semibold">
                          AI 标签分布：{analytics.taggedTabCount} 页已打标
                        </div>
                        <div className="mt-[0.1rem] text-[0.72rem] text-muted-foreground">
                          {analytics.aiTagSummary.length > 0
                            ? `共提取 ${analytics.aiTagSummary.length} 个语义标签，点击标签可在工作台筛选`
                            : "尚未运行 AI 批量打标，可在工作台右上角「工作台设置」中一键打标"}
                        </div>
                      </div>
                    </div>
                  </div>

                  {analytics.aiTagSummary.length > 0 && (
                    <div className="flex flex-wrap gap-[0.35rem]">
                      {analytics.aiTagSummary.slice(0, 16).map((item) => (
                        <Button
                          key={item.tag}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => jumpToWorkbench({ aiTag: item.tag })}
                          className="min-h-0 border border-[var(--border-subtle)] bg-card px-[0.6rem] py-[0.22rem] text-[0.72rem] text-foreground"
                        >
                          #{item.tag} <span className="font-semibold text-accent-foreground">({item.count})</span>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Micro-Cluster Preview */}
                <div className="flex flex-col gap-[0.6rem] rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-[0.85rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[0.8rem] font-semibold">
                        {heavyPending && !heavyAnalytics
                          ? "本地微簇聚类：计算中…"
                          : `本地微簇聚类：${analytics.clusterReport.clusters.length} 簇`}
                      </div>
                      <div className="mt-[0.1rem] text-[0.72rem] text-muted-foreground">
                        {heavyPending && !heavyAnalytics
                          ? "正在聚合域名与标题特征…"
                          : `压缩率 ${analytics.clusterReport.compressionRatio}% · 100% 覆盖非豁免标签 · 点击微簇展开明细`}
                      </div>
                    </div>
                    <Button
                      variant="solid"
                      size="xs"
                      pill
                      onClick={() => {
                        setActivePage("ai");
                        onClose();
                      }}
                    >
                      <Sparkles size={12} />
                      <span>前往 AI 架构师</span>
                    </Button>
                  </div>

                  {!(heavyPending && !heavyAnalytics) && (
                    <div className="flex flex-wrap gap-[0.35rem]">
                      {analytics.clusterReport.clusters.slice(0, 16).map((c) => {
                        const isSelected = selectedClusterId === c.id;
                        return (
                          <Button
                            key={c.id}
                            variant={isSelected ? "subtle" : "outline"}
                            size="xs"
                            pill
                            aria-pressed={isSelected}
                            onClick={() => setSelectedClusterId(isSelected ? null : c.id)}
                            className={cn(
                              "min-h-0 px-[0.62rem] py-[0.22rem] text-[0.71rem]",
                              isSelected
                                ? "border-primary bg-accent text-accent-foreground"
                                : "border-[var(--border-subtle)] bg-card text-foreground"
                            )}
                          >
                            {c.labelHint} <span className="font-semibold text-accent-foreground">({c.tabCount})</span>
                          </Button>
                        );
                      })}
                    </div>
                  )}

                  {selectedCluster && (
                    <div className="mt-[0.15rem] flex flex-col gap-[0.4rem] rounded-[0.55rem] border border-[var(--accent-border)] bg-card px-3 py-[0.65rem]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[0.76rem] font-semibold">
                          {selectedCluster.labelHint}{" "}
                          <span className="font-normal text-muted-foreground">
                            · {selectedCluster.tabCount} 个标签
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="xs"
                          pill
                          onClick={() => setSelectedClusterId(null)}
                          aria-label="收起微簇明细"
                          className="p-0.5"
                        >
                          <X size={13} />
                        </Button>
                      </div>
                      <div className="flex max-h-[180px] flex-col gap-1 overflow-y-auto">
                        {selectedCluster.tabIds.slice(0, 20).map((tabId) => {
                          const tab = tabById.get(String(tabId));
                          if (!tab) return null;
                          const domain = extractDomain(tab.url);
                          return (
                            <button
                              key={tabId}
                              type="button"
                              onClick={() => jumpToWorkbench({ panelId: tab.panelId || "main", query: domain || tab.title })}
                              className="flex cursor-pointer items-center justify-between gap-[0.6rem] rounded-[0.4rem] border-0 bg-transparent px-[0.45rem] py-[0.3rem] text-left text-[0.73rem] text-foreground"
                              title="点击前往工作台筛选定位"
                            >
                              <span className="flex-1 truncate">
                                {tab.title || "无标题"}
                              </span>
                              <span className="shrink-0 text-[0.69rem] text-muted-foreground">
                                {domain}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Keep mounted while dialog is open so switching tabs does not silently abort an in-flight AI analysis. */}
            <div className={activeTab === "ai_analysis" ? undefined : "hidden"}>
              <OverviewAIAnalysisTab
                allTabs={allTabs}
                currentFingerprint={currentFingerprint}
                structureMetrics={{
                  totalTabs: analytics.totalTabs,
                  organizableCount: analytics.organizableCount,
                  pinnedCount: analytics.pinnedCount,
                  exemptCount: analytics.exemptCount,
                  groupCount: analytics.groupCount,
                  duplicateTabCount: analytics.duplicateTabCount,
                  emptyPanelCount: analytics.emptyPanels.length,
                  taggedTabCount: analytics.taggedTabCount,
                  ruleCount: rules.length,
                  panelRows: analytics.panelRows,
                  containerRows: analytics.containerRows,
                }}
                heavyAnalytics={heavyAnalytics}
                ensureHeavyAnalytics={ensureHeavyAnalytics}
                onJumpToQuery={(query) => jumpToWorkbench({ query })}
                onGoToArchitect={() => {
                  setActivePage("ai");
                  onClose();
                }}
                onGoToSettings={() => {
                  setActivePage("settings");
                  onClose();
                }}
              />
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
