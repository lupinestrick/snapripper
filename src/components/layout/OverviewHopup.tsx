"use client";

import React, { startTransition, useEffect, useMemo, useState } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree, isGroupTab } from "@/services/snapshotParser";
import { summarizeTabTags } from "@/services/aiTaggingService";
import {
  EMPTY_OVERVIEW_HEAVY,
  computeOverviewHeavyAnalytics,
  type OverviewHeavyAnalytics,
} from "@/services/overviewAnalyticsCache";
import { extractDomain, isExemptUrl } from "@/utils/urlHelper";
import { isBoardWorkbenchStyle, openBoardColumn } from "@/services/boardNavigation";
import { shouldHandleRowKeyActivation } from "@/utils/a11y";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UnifiedTabs } from "@/components/ui/tabs";
import { PanelLoadBar } from "@/components/ui/PanelLoadBar";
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

type OverviewTab = "overview" | "domains" | "rules_clusters";

export function OverviewHopup({ isOpen, onClose }: OverviewHopupProps) {
  const {
    rawSnapshot,
    initialSnapshot,
    activeWindowId,
    rootNodes,
    duplicateUrls,
    aiTabTags,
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
    return () => {
      cancelled = true;
      clearTimeout(timer);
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
    let exemptCount = 0;
    let duplicateTabCount = 0;

    for (const t of allTabs) {
      const pId = t.panelId || "main";
      panelCounts.set(pId, (panelCounts.get(pId) || 0) + 1);

      if (isGroupTab(t)) groupCount++;
      if (t.pinned) pinnedCount++;
      if (isExemptUrl(t.url, t.pinned)) exemptCount++;
      if (duplicateUrls.has(t.url)) duplicateTabCount++;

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

    return {
      totalTabs: allTabs.length,
      panelCount: panelEntriesList.length,
      groupCount,
      pinnedCount,
      exemptCount,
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
            style={{
              maxWidth: "420px",
              width: "92vw",
              padding: "1.5rem",
              textAlign: "center",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              color: "var(--text-main)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Button variant="ghost" size="xs" pill onClick={onClose} aria-label="关闭" title="关闭" style={{ padding: "4px" }}>
                <X size={15} aria-hidden="true" />
              </Button>
            </div>
            <BarChart3 size={28} style={{ color: "var(--accent)", margin: "0.25rem auto 0.75rem" }} />
            <Dialog.Title style={{ fontSize: "1rem", fontWeight: 700 }}>暂无快照数据</Dialog.Title>
            <Dialog.Description style={{ marginTop: "0.4rem", fontSize: "0.8rem", color: "var(--text-muted)" }}>
              请先导入 Sidebery 快照 JSON 文件。
            </Dialog.Description>
            <div style={{ marginTop: "1.1rem" }}>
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
          style={{
            maxWidth: "760px",
            width: "94vw",
            height: "min(640px, 84vh)",
            maxHeight: "86vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "0.8rem 1.2rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0, flexWrap: "wrap" }}>
              <BarChart3 size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 700 }}>
                快照多维分析
              </Dialog.Title>
              <Badge variant="subtle" size="sm" style={{ fontSize: "0.68rem" }}>
                {analytics.totalTabs} 标签 · {analytics.panelCount} 面板
              </Badge>
              {heavyPending && (
                <span role="status" style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                  正在计算聚类与规则预演…
                </span>
              )}
            </div>

            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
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
            ]}
          />

          {/* Body */}
          <div
            key={activeTab}
            className="sr-tab-panel-in"
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "1.05rem 1.2rem",
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            {activeTab === "overview" && (
              <>
                {/* 4 KPI Cards */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "0.6rem" }}>
                  <div
                    style={{
                      padding: "0.7rem 0.85rem",
                      borderRadius: "0.65rem",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>可整理 / 总标签</div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 700, marginTop: "0.15rem" }}>
                      {heavyPending && !heavyAnalytics ? "—" : analytics.clusterReport.nonExemptCount}{" "}
                      <span style={{ fontSize: "0.75rem", fontWeight: 500, color: "var(--text-muted)" }}>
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
                    style={{
                      padding: "0.7rem 0.85rem",
                      minHeight: "auto",
                      borderRadius: "0.65rem",
                      backgroundColor: "var(--bg-surface)",
                      borderColor: analytics.duplicateTabCount > 0 ? "var(--warning-border)" : "var(--border-subtle)",
                      textAlign: "left",
                      color: "var(--text-main)",
                      display: "block",
                      width: "100%",
                      justifyContent: "flex-start",
                    }}
                    title={analytics.duplicateTabCount > 0 ? "点击前往工作台筛选重复标签" : undefined}
                  >
                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>重复 URL 标签</div>
                    <div
                      style={{
                        fontSize: "1.15rem",
                        fontWeight: 700,
                        marginTop: "0.15rem",
                        color: analytics.duplicateTabCount > 0 ? "var(--accent-secondary, var(--warning))" : "var(--text-main)",
                      }}
                    >
                      {analytics.duplicateTabCount}
                    </div>
                  </Button>

                  <div
                    style={{
                      padding: "0.7rem 0.85rem",
                      borderRadius: "0.65rem",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>原生 Group 组</div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 700, marginTop: "0.15rem" }}>
                      {analytics.groupCount}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "0.7rem 0.85rem",
                      borderRadius: "0.65rem",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>固定 / 内部豁免</div>
                    <div style={{ fontSize: "1.15rem", fontWeight: 700, marginTop: "0.15rem" }}>
                      {analytics.pinnedCount}{" "}
                      <span style={{ fontSize: "0.75rem", fontWeight: 500, color: "var(--text-muted)" }}>
                        / {analytics.exemptCount}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Baseline Progress & Quick Actions */}
                <div
                  style={{
                    padding: "0.75rem 0.9rem",
                    borderRadius: "0.7rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                      <Activity size={14} style={{ color: "var(--accent)" }} />
                      <span style={{ fontSize: "0.79rem", fontWeight: 600 }}>
                        {heavyPending && !heavyAnalytics
                          ? "正在对比初始快照…"
                          : analytics.baselineDiff.hasChanges
                            ? `较初始快照：已移除 ${analytics.baselineDiff.removedCount} · 迁移 ${analytics.baselineDiff.movedInCount} · 新建分组 ${analytics.baselineDiff.newGroupsCount}`
                            : "当前与初始快照一致"}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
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
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                    <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>面板负载分布</span>
                    <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>点击面板跳转工作台</span>
                  </div>
                  <PanelLoadBar panels={analytics.panelRows} onSelect={panelId => jumpToWorkbench({ panelId })} />
                </div>
              </>
            )}

            {activeTab === "domains" && (
              <>
                {/* Top Domains */}
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                    <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>Top 12 高频域名</span>
                    <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>点击域名筛选</span>
                  </div>
                  {analytics.topDomains.length === 0 ? (
                    <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>暂无有效域名数据</div>
                  ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.4rem" }}>
                      {analytics.topDomains.map((d) => {
                        const relWidth = Math.max(4, Math.round((d.count / maxDomainCount) * 100));
                        return (
                          <Button
                            key={d.domain}
                            variant="outline"
                            size="xs"
                            onClick={() => jumpToWorkbench({ query: d.domain })}
                            style={{
                              position: "relative",
                              overflow: "hidden",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "0.5rem",
                              padding: "0.48rem 0.65rem",
                              minHeight: "auto",
                              borderRadius: "0.55rem",
                              border: "1px solid var(--border-subtle)",
                              backgroundColor: "var(--bg-surface)",
                              color: "var(--text-main)",
                              fontSize: "0.75rem",
                              textAlign: "left",
                              width: "100%",
                            }}
                          >
                            <span
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                left: 0,
                                bottom: 0,
                                height: "2px",
                                width: `${relWidth}%`,
                                backgroundColor: "var(--accent)",
                                opacity: 0.65,
                                pointerEvents: "none",
                              }}
                            />
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                              {d.domain}
                            </span>
                            <span style={{ color: "var(--accent-text)", fontWeight: 600, flexShrink: 0 }}>
                              {d.count} <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>({d.pct}%)</span>
                            </span>
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Container Breakdown */}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", fontWeight: 600, marginBottom: "0.65rem" }}>
                    <Shield size={13} style={{ color: "var(--accent)" }} />
                    <span>容器分布</span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "1.25rem",
                      flexWrap: "wrap",
                      padding: "0.85rem 1rem",
                      borderRadius: "0.75rem",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    {/* SVG Donut Chart */}
                    {(() => {
                      const radius = 42;
                      const circumference = 2 * Math.PI * radius;
                      const total = analytics.containerRows.reduce((sum, item) => sum + item.count, 0) || 1;
                      let accumulated = 0;
                      return (
                        <div style={{ position: "relative", width: 112, height: 112, flexShrink: 0 }}>
                          <svg width={112} height={112} viewBox="0 0 112 112" style={{ transform: "rotate(-90deg)" }}>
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
                                  className="sr-donut-segment"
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
                                  style={{ cursor: "pointer", transition: "opacity 0.15s ease" }}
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
                          <div
                            style={{
                              position: "absolute",
                              inset: 0,
                              display: "flex",
                              flexDirection: "column",
                              alignItems: "center",
                              justifyContent: "center",
                              pointerEvents: "none",
                            }}
                          >
                            <span style={{ fontSize: "0.95rem", fontWeight: 700, color: "var(--text-main)", lineHeight: 1.1 }}>
                              {total}
                            </span>
                            <span style={{ fontSize: "0.65rem", color: "var(--text-muted)" }}>标签</span>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Legend Pills */}
                    <div style={{ flex: 1, minWidth: "200px", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                      {analytics.containerRows.map((c) => (
                        <Button
                          key={c.id}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => jumpToWorkbench({ container: c.id })}
                          style={{
                            padding: "0.35rem 0.7rem",
                            minHeight: "auto",
                            border: "1px solid var(--border-subtle)",
                            backgroundColor: "var(--bg-card)",
                            color: "var(--text-main)",
                            fontSize: "0.74rem",
                          }}
                        >
                          <span
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: "50%",
                              backgroundColor: c.color,
                              flexShrink: 0,
                            }}
                          />
                          <span>{c.name}</span>
                          <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>
                            {c.count} ({c.pct}%)
                          </span>
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Tree Depth Distribution */}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", fontWeight: 600, marginBottom: "0.45rem" }}>
                    <FolderTree size={13} style={{ color: "var(--accent)" }} />
                    <span>树状嵌套深度分布</span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                    {Object.entries(analytics.clusterReport.treeDepthDistribution)
                      .sort((a, b) => Number(a[0]) - Number(b[0]))
                      .map(([depth, count]) => (
                        <div
                          key={depth}
                          style={{
                            padding: "0.35rem 0.7rem",
                            borderRadius: "0.5rem",
                            backgroundColor: "var(--bg-surface)",
                            border: "1px solid var(--border-subtle)",
                            fontSize: "0.74rem",
                          }}
                        >
                          <span style={{ color: "var(--text-muted)" }}>第 {depth} 层：</span>
                          <strong>{count}</strong>
                        </div>
                      ))}
                  </div>
                </div>

                {/* Top 5 Largest Subtrees */}
                {analytics.topSubtrees.length > 0 && (
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.45rem" }}>
                      <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>最大子树 Top 5</span>
                      <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>点击定位到所在面板</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                      {analytics.topSubtrees.map((item) => (
                        <Button
                          key={item.id}
                          variant="outline"
                          size="xs"
                          onClick={() => jumpToWorkbench({ panelId: item.panelId, query: item.title })}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.6rem",
                            padding: "0.45rem 0.7rem",
                            minHeight: "auto",
                            borderRadius: "0.55rem",
                            border: "1px solid var(--border-subtle)",
                            backgroundColor: "var(--bg-surface)",
                            color: "var(--text-main)",
                            fontSize: "0.75rem",
                            textAlign: "left",
                            width: "100%",
                          }}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
                            {item.title}
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexShrink: 0 }}>
                            <span style={{ fontSize: "0.69rem", color: "var(--text-muted)" }}>{item.panelName}</span>
                            <Badge variant="subtle" size="sm" style={{ fontSize: "0.68rem" }}>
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
                <div
                  style={{
                    padding: "0.85rem 1rem",
                    borderRadius: "0.7rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.6rem",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                    <div>
                      <div style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                        {heavyPending && !heavyAnalytics
                          ? "规则引擎实时覆盖率：计算中…"
                          : `规则引擎实时覆盖率：${analytics.ruleCoveragePct}%`}
                      </div>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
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
                <div
                  style={{
                    padding: "0.85rem 1rem",
                    borderRadius: "0.7rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.6rem",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                      <Tag size={13} style={{ color: "var(--accent)" }} />
                      <div>
                        <div style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                          AI 标签分布：{analytics.taggedTabCount} 页已打标
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
                          {analytics.aiTagSummary.length > 0
                            ? `共提取 ${analytics.aiTagSummary.length} 个语义标签，点击标签可在工作台筛选`
                            : "尚未运行 AI 批量打标，可在工作台右上角「工作台设置」中一键打标"}
                        </div>
                      </div>
                    </div>
                  </div>

                  {analytics.aiTagSummary.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                      {analytics.aiTagSummary.slice(0, 16).map((item) => (
                        <Button
                          key={item.tag}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => jumpToWorkbench({ aiTag: item.tag })}
                          style={{
                            fontSize: "0.72rem",
                            padding: "0.22rem 0.6rem",
                            minHeight: "auto",
                            backgroundColor: "var(--bg-card)",
                            border: "1px solid var(--border-subtle)",
                            color: "var(--text-main)",
                          }}
                        >
                          #{item.tag} <span style={{ color: "var(--accent-text)", fontWeight: 600 }}>({item.count})</span>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Micro-Cluster Preview */}
                <div
                  style={{
                    padding: "0.85rem 1rem",
                    borderRadius: "0.7rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.6rem",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                    <div>
                      <div style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                        {heavyPending && !heavyAnalytics
                          ? "本地微簇聚类：计算中…"
                          : `本地微簇聚类：${analytics.clusterReport.clusters.length} 簇`}
                      </div>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.1rem" }}>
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
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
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
                            style={{
                              fontSize: "0.71rem",
                              padding: "0.22rem 0.62rem",
                              minHeight: "auto",
                              backgroundColor: isSelected ? "var(--accent-subtle)" : "var(--bg-card)",
                              borderColor: isSelected ? "var(--accent-solid)" : "var(--border-subtle)",
                              color: isSelected ? "var(--accent-text)" : "var(--text-main)",
                            }}
                          >
                            {c.labelHint} <span style={{ color: "var(--accent-text)", fontWeight: 600 }}>({c.tabCount})</span>
                          </Button>
                        );
                      })}
                    </div>
                  )}

                  {selectedCluster && (
                    <div
                      style={{
                        marginTop: "0.15rem",
                        padding: "0.65rem 0.75rem",
                        borderRadius: "0.55rem",
                        backgroundColor: "var(--bg-card)",
                        border: "1px solid var(--accent-border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.4rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                        <div style={{ fontSize: "0.76rem", fontWeight: 600 }}>
                          {selectedCluster.labelHint}{" "}
                          <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>
                            · {selectedCluster.tabCount} 个标签
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="xs"
                          pill
                          onClick={() => setSelectedClusterId(null)}
                          aria-label="收起微簇明细"
                          style={{ padding: "2px" }}
                        >
                          <X size={13} />
                        </Button>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", maxHeight: "180px", overflowY: "auto" }}>
                        {selectedCluster.tabIds.slice(0, 20).map((tabId) => {
                          const tab = tabById.get(String(tabId));
                          if (!tab) return null;
                          const domain = extractDomain(tab.url);
                          return (
                            <button
                              key={tabId}
                              type="button"
                              onClick={() => jumpToWorkbench({ panelId: tab.panelId || "main", query: domain || tab.title })}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.6rem",
                                padding: "0.3rem 0.45rem",
                                borderRadius: "0.4rem",
                                border: "none",
                                background: "transparent",
                                color: "var(--text-main)",
                                fontSize: "0.73rem",
                                textAlign: "left",
                                cursor: "pointer",
                              }}
                              title="点击前往工作台筛选定位"
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                                {tab.title || "无标题"}
                              </span>
                              <span style={{ color: "var(--text-muted)", fontSize: "0.69rem", flexShrink: 0 }}>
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
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
