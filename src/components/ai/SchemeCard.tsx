"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  ClusterCompressionReport,
  ReorganizationScheme,
  TabMicroCluster,
} from "@/types/ai";
import { computeSchemeCoverage, buildSchemeFollowUpChips, generateMoreSchemeTweaks } from "@/services/aiArchitectEngine";
import { checkAICallLimits } from "@/services/aiService";
import { scoreScheme } from "@/services/schemeQuality";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { Dialog } from "@/components/ui/dialog";
import { Popover } from "@/components/ui/popover";
import { ProgressBar } from "@/components/ui/progress";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { toast } from "@/store/useFeedbackStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { indexTabsById, selectTabsByIds } from "@/services/tabLookup";
import { isSafeOpenProtocol, safeOpenUrl } from "@/utils/urlHelper";
import { buildDraftRuleFromTabs } from "@/services/ruleEngine";
import {
  Sparkles,
  MessageSquare,
  ArrowRight,
  Loader2,
  X,
  RotateCcw,
  ArrowRightLeft,
  Layers,
  LayoutGrid,
  AlertTriangle,
  Info,
  ExternalLink,
  Scissors,
  BookmarkPlus,
  Package,
} from "lucide-react";
import { buildContextPackFromScheme } from "@/services/architectContextPack";
import { ContextPackModal } from "./ContextPackModal";

interface SchemeCardProps {
  scheme: ReorganizationScheme;
  clusterReport?: ClusterCompressionReport;
  isApplying?: boolean;
  onApply: (scheme: ReorganizationScheme) => void;
  onTweak: (scheme: ReorganizationScheme) => void;
  onChangeScheme?: (updatedScheme: ReorganizationScheme) => void;
  onOpenBlueprint?: (scheme: ReorganizationScheme) => void;
  onQuickRefine?: (scheme: ReorganizationScheme, prompt: string, fillOnly?: boolean) => void;
  onSplitCluster?: (scheme: ReorganizationScheme, cluster: TabMicroCluster) => Promise<void>;
  splittingClusterId?: string | null;
  onBatchSplitLargeClusters?: (scheme: ReorganizationScheme) => Promise<void>;
  isBatchSplitting?: boolean;
  topicTagsByTab?: Record<string, string[]>;
}

export const SchemeCard = React.memo(function SchemeCard({
  scheme,
  clusterReport,
  isApplying,
  onApply,
  onTweak,
  onChangeScheme,
  onOpenBlueprint,
  onQuickRefine,
  onSplitCluster,
  splittingClusterId,
  onBatchSplitLargeClusters,
  isBatchSplitting,
  topicTagsByTab,
}: SchemeCardProps) {
  const [allTabsClusterId, setAllTabsClusterId] = useState<string | null>(null);
  const [contextExportOpen, setContextExportOpen] = useState(false);
  const [extraChipsByScheme, setExtraChipsByScheme] = useState<Record<string, Array<{ label: string; prompt: string }>>>({});
  const [isLoadingMoreChips, setIsLoadingMoreChips] = useState(false);
  const rootNodes = useSnapshotStore((s) => s.rootNodes);
  const flatTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes]);
  const flatTabById = useMemo(() => indexTabsById(flatTabs), [flatTabs]);
  const closingClusterRef = useRef<string | null>(null);
  const [activeClusterInfo, setActiveClusterInfo] = useState<{
    clusterId: string;
    categoryIndex: number | null; // null = unassigned or excluded
    anchorEl: HTMLElement;
    anchorRect: { top: number; bottom: number; left: number; width: number };
  } | null>(null);

  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const [moveTargetsExpanded, setMoveTargetsExpanded] = useState(false);

  useEffect(() => {
    setIssuesExpanded(false);
    setMoveTargetsExpanded(false);
    setActiveClusterInfo(null);
    setAllTabsClusterId(null);
  }, [scheme.id]);

  useEffect(() => {
    setMoveTargetsExpanded(false);
  }, [activeClusterInfo?.clusterId]);

  // Keep floating cluster popover synced with its anchor chip on scroll, and auto-close if scrolled out of view
  useEffect(() => {
    const anchorEl = activeClusterInfo?.anchorEl;
    if (!anchorEl) return;

    const findScrollParent = (el: HTMLElement | null): HTMLElement | null => {
      let cur = el?.parentElement || null;
      while (cur && cur !== document.body) {
        const style = window.getComputedStyle(cur);
        if (/(auto|scroll)/.test(style.overflowY || "")) return cur;
        cur = cur.parentElement;
      }
      return null;
    };

    const scrollParent = findScrollParent(anchorEl);
    let rafId = 0;

    const syncOrClose = () => {
      rafId = 0;
      if (!anchorEl.isConnected) {
        setActiveClusterInfo(null);
        return;
      }
      const rect = anchorEl.getBoundingClientRect();
      const parentRect = scrollParent?.getBoundingClientRect();
      const clipTop = Math.max(0, parentRect?.top ?? 0);
      const clipBottom = Math.min(window.innerHeight, parentRect?.bottom ?? window.innerHeight);
      const clipLeft = Math.max(0, parentRect?.left ?? 0);
      const clipRight = Math.min(window.innerWidth, parentRect?.right ?? window.innerWidth);

      if (
        rect.bottom <= clipTop + 2 ||
        rect.top >= clipBottom - 2 ||
        rect.right <= clipLeft + 2 ||
        rect.left >= clipRight - 2
      ) {
        setActiveClusterInfo(null);
        return;
      }

      setActiveClusterInfo((prev) => {
        if (!prev || prev.anchorEl !== anchorEl) return prev;
        if (
          Math.abs(prev.anchorRect.top - rect.top) < 0.5 &&
          Math.abs(prev.anchorRect.left - rect.left) < 0.5 &&
          Math.abs(prev.anchorRect.bottom - rect.bottom) < 0.5
        ) {
          return prev;
        }
        return {
          ...prev,
          anchorRect: {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            width: rect.width,
          },
        };
      });
    };

    const handleScrollOrResize = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(syncOrClose);
    };

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [activeClusterInfo?.anchorEl, activeClusterInfo?.clusterId]);

  const clusterById = useMemo(() => {
    const map = new Map<string, TabMicroCluster>();
    if (clusterReport) {
      for (const c of clusterReport.clusters) {
        map.set(c.id, c);
      }
    }
    return map;
  }, [clusterReport]);

  const coverage = useMemo(
    () => computeSchemeCoverage(scheme, clusterReport),
    [scheme, clusterReport]
  );

  const quality = useMemo(
    () => (clusterReport ? scoreScheme(scheme, clusterReport, { topicTagsByTab }) : null),
    [scheme, clusterReport, topicTagsByTab]
  );

  const errorCount = quality?.issues.filter((issue) => issue.severity === "error").length ?? 0;
  const hasErrors = errorCount > 0;
  const localEvaluable = quality ? quality.localEvaluable : true;
  const displayIssues = quality
    ? quality.issues.filter(
        (issue) => issue.code !== "low_coverage" && issue.code !== "rule_based_scheme"
      )
    : [];

  const excludedSet = useMemo(
    () => new Set(scheme.excludedClusterIds || []),
    [scheme.excludedClusterIds]
  );

  const excludedTabIdSet = useMemo(
    () => new Set((scheme.excludedTabIds || []).map(String)),
    [scheme.excludedTabIds]
  );

  const unassignedClusters = useMemo(() => {
    if (!clusterReport) return [];
    const assigned = new Set(coverage.coveredClusterIds);
    return clusterReport.clusters.filter(
      (c) => !assigned.has(c.id) && !excludedSet.has(c.id)
    );
  }, [clusterReport, coverage.coveredClusterIds, excludedSet]);

  const excludedClusters = useMemo(() => {
    if (!clusterReport) return [];
    return (scheme.excludedClusterIds || [])
      .map((id) => clusterById.get(id))
      .filter((c): c is TabMicroCluster => Boolean(c));
  }, [clusterReport, scheme.excludedClusterIds, clusterById]);

  const handleMoveCluster = (clusterId: string, targetCategoryIndex: number) => {
    if (!onChangeScheme) return;
    const nextCategories = scheme.categories.map((cat, idx) => {
      const cleaned = (cat.clusterIds || []).filter((id) => id !== clusterId);
      if (idx === targetCategoryIndex) {
        return { ...cat, clusterIds: [...cleaned, clusterId] };
      }
      return { ...cat, clusterIds: cleaned };
    });
    const nextExcluded = (scheme.excludedClusterIds || []).filter((id) => id !== clusterId);

    onChangeScheme({
      ...scheme,
      categories: nextCategories,
      excludedClusterIds: nextExcluded,
    });
    setActiveClusterInfo(null);
  };

  const handleExcludeCluster = (clusterId: string) => {
    if (!onChangeScheme) return;
    const nextCategories = scheme.categories.map((cat) => ({
      ...cat,
      clusterIds: (cat.clusterIds || []).filter((id) => id !== clusterId),
    }));
    const nextExcluded = Array.from(new Set([...(scheme.excludedClusterIds || []), clusterId]));

    onChangeScheme({
      ...scheme,
      categories: nextCategories,
      excludedClusterIds: nextExcluded,
    });
    setActiveClusterInfo(null);
  };

  const handleRestoreCluster = (clusterId: string) => {
    if (!onChangeScheme) return;
    const nextExcluded = (scheme.excludedClusterIds || []).filter((id) => id !== clusterId);
    // 默认恢复到最后一个分类（或者第一个）
    const targetIdx = Math.max(0, scheme.categories.length - 1);
    const nextCategories = scheme.categories.map((cat, idx) =>
      idx === targetIdx
        ? { ...cat, clusterIds: Array.from(new Set([...(cat.clusterIds || []), clusterId])) }
        : cat
    );
    onChangeScheme({
      ...scheme,
      categories: nextCategories,
      excludedClusterIds: nextExcluded,
    });
    setActiveClusterInfo(null);
  };

  const handleToggleTabExclusion = (tabId: string) => {
    if (!onChangeScheme) return;
    const nextExcluded = new Set((scheme.excludedTabIds || []).map(String));
    if (nextExcluded.has(tabId)) {
      nextExcluded.delete(tabId);
    } else {
      nextExcluded.add(tabId);
    }
    onChangeScheme({
      ...scheme,
      excludedTabIds: Array.from(nextExcluded),
    });
  };

  const activeCluster = activeClusterInfo ? clusterById.get(activeClusterInfo.clusterId) : null;
  const modalCluster = allTabsClusterId ? clusterById.get(allTabsClusterId) : null;

  const modalClusterTabIds = useMemo(
    () => new Set((modalCluster?.tabIds || []).map(String)),
    [modalCluster]
  );
  const modalClusterExcludedCount = useMemo(() => {
    let count = 0;
    for (const tabId of modalClusterTabIds) {
      if (excludedTabIdSet.has(tabId)) count++;
    }
    return count;
  }, [modalClusterTabIds, excludedTabIdSet]);

  const handleClusterChipPointerDown = (clusterId: string) => {
    closingClusterRef.current = activeClusterInfo?.clusterId === clusterId ? clusterId : null;
  };

  const handleClusterChipClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    clusterId: string,
    categoryIndex: number | null
  ) => {
    e.stopPropagation();
    if (closingClusterRef.current === clusterId || activeClusterInfo?.clusterId === clusterId) {
      closingClusterRef.current = null;
      setActiveClusterInfo(null);
      return;
    }
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    setActiveClusterInfo({
      clusterId,
      categoryIndex,
      anchorEl: el,
      anchorRect: {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        width: rect.width,
      },
    });
  };

  return (
    <div className="my-3 overflow-hidden rounded-[var(--radius-card,8px)] border border-border bg-[var(--bg-surface)] shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-150">
      {/* Unified Header: Metrics + Coverage Bar + Issues Popover + Action Buttons */}
      <div className="sr-scheme-header flex flex-wrap items-center justify-between gap-[0.65rem] border-b border-[var(--border-subtle)] px-4 py-[0.7rem]">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-[0.6rem]">
          <span className="text-[0.8rem] font-bold text-foreground">
            {scheme.categories.length} 个分类
          </span>

          {clusterReport && quality?.localEvaluable !== false && (
            <div
              className="inline-flex items-center gap-[0.45rem] text-[0.74rem] text-muted-foreground"
              title={`已覆盖 ${coverage.coveredTabs} 项，未覆盖 ${Math.max(0, coverage.totalNonExemptTabs - coverage.coveredTabs)} 项`}
            >
              <ProgressBar
                value={Math.min(100, Math.max(0, coverage.coveragePct))}
                max={100}
                height="5px"
                style={{ width: "54px", flexShrink: 0 }}
              />
              <span>
                覆盖 <strong className="text-foreground">{coverage.coveragePct}%</strong> ({coverage.coveredTabs}/{coverage.totalNonExemptTabs})
              </span>
            </div>
          )}

          {quality?.localEvaluable === false && (
            <span className="text-[0.74rem] text-muted-foreground">
              按规则匹配 · 应用时计算覆盖
            </span>
          )}

          {displayIssues.length > 0 && (
            <Popover.Root
              open={issuesExpanded}
              onOpenChange={(d) => setIssuesExpanded(d.open)}
              positioning={{ placement: "bottom-start", offset: { mainAxis: 6 } }}
              lazyMount
              unmountOnExit
            >
              <Popover.Trigger asChild>
                <Button
                  variant="outline"
                  size="xs"
                  pill
                  className={cn(
                    "min-h-0 gap-[0.28rem] px-[0.55rem] py-[0.16rem] text-[0.7rem] font-semibold",
                    hasErrors
                      ? "border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[var(--danger)]"
                      : "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--accent-secondary,var(--warning))]"
                  )}
                >
                  <AlertTriangle size={11} />
                  <span>{hasErrors ? `${errorCount} 项错误` : `${displayIssues.length} 项提示`}</span>
                </Button>
              </Popover.Trigger>
              <Popover.Positioner style={{ zIndex: 1300 }}>
                <Popover.Content className="flex w-[min(360px,88vw)] flex-col gap-[0.45rem] px-[0.85rem] py-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[0.76rem] font-bold text-foreground">
                      方案诊断详情 ({displayIssues.length})
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setIssuesExpanded(false)}
                      aria-label="关闭方案诊断详情"
                      className="min-h-0 p-0.5 text-muted-foreground"
                    >
                      <X size={13} aria-hidden="true" />
                    </Button>
                  </div>
                  <div className="flex max-h-[220px] flex-col gap-[0.35rem] overflow-y-auto">
                    {displayIssues.map((issue, idx) => {
                      const toneClass =
                        issue.severity === "error"
                          ? "text-[var(--danger)]"
                          : issue.severity === "warning"
                            ? "text-[var(--accent-secondary,var(--warning))]"
                            : "text-muted-foreground";
                      return (
                        <div
                          key={`${issue.code}_${idx}`}
                          className={cn(
                            "flex items-start gap-[0.35rem] rounded-[0.45rem] bg-muted px-[0.45rem] py-[0.32rem] text-[0.73rem]",
                            toneClass
                          )}
                        >
                          {issue.severity === "info" ? (
                            <Info size={12} className="mt-0.5 shrink-0" />
                          ) : (
                            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                          )}
                          <span className="flex-1 leading-[1.45]">{issue.message}</span>
                          {issue.code === "mixed_topic_category" && onBatchSplitLargeClusters && (
                            <Button
                              variant="subtle"
                              size="xs"
                              disabled={isBatchSplitting}
                              onClick={() => {
                                setIssuesExpanded(false);
                                onBatchSplitLargeClusters(scheme);
                              }}
                              className="min-h-0 shrink-0 px-[0.45rem] py-[0.14rem] text-[0.68rem]"
                            >
                              {isBatchSplitting ? "拆分中..." : "按骨架拆簇重分"}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Popover.Content>
              </Popover.Positioner>
            </Popover.Root>
          )}
        </div>

        <div className="sr-scheme-actions flex shrink-0 items-center gap-[0.38rem]">
          {onBatchSplitLargeClusters &&
            clusterReport?.clusters.some(
              (c) =>
                (c.members && c.members.length > 0) ||
                (c.cohesionReason !== "group_subtree" &&
                  c.cohesionReason !== "tree_subtree" &&
                  c.tabCount >= 10)
            ) && (
              <Button
                variant="outline"
                size="xs"
                pill
                disabled={Boolean(isBatchSplitting || splittingClusterId)}
                onClick={() => onBatchSplitLargeClusters(scheme)}
                title="自动展开长尾并 AI 细分超大微簇"
                className="text-[0.72rem]"
              >
                {isBatchSplitting ? <Loader2 size={12} className="animate-spin" /> : <Scissors size={12} />}
                <span>{isBatchSplitting ? "细分中…" : "细化大簇"}</span>
              </Button>
            )}

          {onOpenBlueprint && clusterReport && (
            <Button
              variant="outline"
              size="xs"
              pill
              onClick={() => onOpenBlueprint(scheme)}
              title="打开拖拽式蓝图画布微调微簇分配"
              className="text-[0.72rem]"
            >
              <LayoutGrid size={12} />
              <span>蓝图画布</span>
            </Button>
          )}

          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => setContextExportOpen(true)}
            title="导出此方案的框架上下文（不含标签 URL/标题）"
            className="text-[0.72rem]"
          >
            <Package size={12} aria-hidden="true" />
            <span>导出上下文</span>
          </Button>

          <Button
            variant="outline"
            size="xs"
            pill
            onClick={() => onTweak(scheme)}
            title="以此方案为基础在聊天中调整"
            className="text-[0.72rem]"
          >
            <MessageSquare size={12} />
            <span>AI 微调</span>
          </Button>

          <Button
            variant="solid"
            size="xs"
            pill
            onClick={() => onApply(scheme)}
            disabled={isApplying || hasErrors}
            title={hasErrors ? "方案存在结构错误，请先修正再预览" : "生成差分预览（确认后才会修改快照）"}
            className="bg-primary text-[0.72rem] font-semibold text-primary-foreground"
          >
            {isApplying ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            <span>{isApplying ? "生成预览中…" : "预览方案变更"}</span>
            <ArrowRight size={12} />
          </Button>
        </div>
      </div>

      {/* Body: Optional distinct strategy + Interactive Categories Grid */}
      <div className="px-4 py-3">
        {(() => {
          const cleanStrategy = (scheme.strategy || "").trim();
          const hasDistinctStrategy =
            Boolean(cleanStrategy) &&
            !scheme.name.toLowerCase().includes(cleanStrategy.toLowerCase());
          if (!hasDistinctStrategy) return null;
          return (
            <p className="mb-[0.55rem] mt-0 text-[0.76rem] leading-[1.4] text-muted-foreground">
              {cleanStrategy}
            </p>
          );
        })()}

        {/* Categories Grid */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(225px,1fr))] gap-2">
          {scheme.categories.map((cat, idx) => {
            const catClusterIds = (cat.clusterIds || []).filter((cid) => !excludedSet.has(cid));
            const tabCount = coverage.categoryTabCounts[cat.name];

            return (
              <div
                key={idx}
                className="flex flex-col gap-[0.35rem] rounded-[0.6rem] border border-[var(--border-subtle)] bg-card px-[0.7rem] py-[0.55rem]"
                style={{
                  borderLeft: `3px solid ${cat.color || "#38bdf8"}`,
                }}
              >
                <div className="flex items-center justify-between gap-[0.35rem]">
                  <span className="flex min-w-0 items-center gap-[0.35rem] text-[0.78rem] font-semibold text-foreground">
                    <span
                      className="h-[7px] w-[7px] shrink-0 rounded-full"
                      style={{
                        backgroundColor: cat.color || "#38bdf8",
                      }}
                    />
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                      {cat.name}
                    </span>
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    {typeof tabCount === "number" && (
                      <span className="rounded-full bg-muted px-[5px] py-px text-[0.64rem] font-semibold text-muted-foreground">
                        {tabCount}
                      </span>
                    )}
                    {cat.createGroup && (
                      <span className="rounded-[3px] bg-accent px-1 py-px text-[0.62rem] text-accent-foreground">
                        折叠组
                      </span>
                    )}
                  </div>
                </div>

                {/* Option B Micro-Cluster Chips */}
                {catClusterIds.length > 0 && clusterById.size > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {catClusterIds.map((cid) => {
                      const clu = clusterById.get(cid);
                      if (!clu) return null;
                      const isSelected = activeClusterInfo?.clusterId === cid;
                      const chipButton = (
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onPointerDown={() => handleClusterChipPointerDown(cid)}
                          onClick={(e) => handleClusterChipClick(e, cid, idx)}
                          className={cn(
                            "inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[length:var(--font-caption)] transition-all duration-[120ms] ease-in-out",
                            isSelected
                              ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                              : "border-transparent bg-muted text-foreground",
                            onChangeScheme ? "cursor-pointer" : "cursor-default"
                          )}
                        >
                          <span className="font-mono text-[0.6rem] text-muted-foreground">
                            {cid}
                          </span>
                          <span className="max-w-[130px] overflow-hidden text-ellipsis whitespace-nowrap">
                            {clu.labelHint}
                          </span>
                          <span className="text-[0.6rem] text-muted-foreground">
                            ({clu.tabCount})
                          </span>
                        </button>
                      );
                      return isSelected ? (
                        <React.Fragment key={cid}>{chipButton}</React.Fragment>
                      ) : (
                        <Tooltip
                          key={cid}
                          content={`${clu.labelHint} (${clu.tabCount} 标签)
样本: ${clu.sampleTitles.join(" | ")}`}
                        >
                          {chipButton}
                        </Tooltip>
                      );
                    })}
                  </div>
                ) : (
                  cat.matchDomains &&
                  cat.matchDomains.length > 0 && (
                    <div className="flex flex-wrap gap-[0.2rem]">
                      {cat.matchDomains.slice(0, 3).map((dom, dIdx) => (
                        <span
                          key={dIdx}
                          className="rounded-[3px] bg-muted px-1 py-px text-[0.63rem] text-muted-foreground"
                        >
                          {dom}
                        </span>
                      ))}
                      {cat.matchDomains.length > 3 && (
                        <span className="text-[0.62rem] text-muted-foreground">
                          +{cat.matchDomains.length - 3}
                        </span>
                      )}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>

        {/* Unassigned & Excluded Strips */}
        {((localEvaluable && unassignedClusters.length > 0) || excludedClusters.length > 0) && (
          <div className="mt-[0.6rem] flex flex-col gap-[0.35rem] border-t border-dashed border-[var(--border-subtle)] pt-2">
            {localEvaluable && unassignedClusters.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[length:var(--font-caption)] font-semibold text-[var(--warning)]">
                  待分配微簇 ({unassignedClusters.length})：
                </span>
                {unassignedClusters.map((clu) => (
                  <button
                    key={clu.id}
                    type="button"
                    onPointerDown={() => handleClusterChipPointerDown(clu.id)}
                    onClick={(e) => handleClusterChipClick(e, clu.id, null)}
                    className={cn(
                      "rounded-full border border-dashed border-border bg-transparent px-1.5 py-px text-[0.64rem] text-muted-foreground",
                      onChangeScheme ? "cursor-pointer" : "cursor-default"
                    )}
                  >
                    {clu.id} · {clu.labelHint} ({clu.tabCount})
                  </button>
                ))}
              </div>
            )}

            {excludedClusters.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[length:var(--font-caption)] text-muted-foreground">
                  已跳过 ({excludedClusters.length})：
                </span>
                {excludedClusters.map((clu) => (
                  <button
                    key={clu.id}
                    type="button"
                    onClick={() => handleRestoreCluster(clu.id)}
                    title="点击恢复纳入方案"
                    className={cn(
                      "rounded-full border border-[var(--border-subtle)] bg-muted px-1.5 py-px text-[0.64rem] text-muted-foreground line-through",
                      onChangeScheme ? "cursor-pointer" : "cursor-default"
                    )}
                  >
                    {clu.id} · {clu.labelHint}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Concise Pros / Cons Strip */}
        {((scheme.pros && scheme.pros.length > 0) || (scheme.cons && scheme.cons.length > 0)) && (
          <div className="mt-[0.65rem] flex flex-wrap gap-x-4 gap-y-[0.4rem] border-t border-[var(--border-subtle)] pt-[0.55rem] text-[length:var(--font-caption)] text-muted-foreground">
            {scheme.pros?.slice(0, 2).map((p, i) => (
              <span key={`p_${i}`} className="text-[var(--success)]">
                + {p}
              </span>
            ))}
            {scheme.cons?.slice(0, 1).map((c, i) => (
              <span key={`c_${i}`} className="text-muted-foreground">
                − {c}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Floating Cluster Popover Card (Radix Popover) */}
      {activeCluster && activeClusterInfo && onChangeScheme && (
        <Popover.Root
          open={true}
          onOpenChange={(d) => {
            if (!d.open) setActiveClusterInfo(null);
          }}
          positioning={{
            getAnchorRect: () =>
              new DOMRect(
                activeClusterInfo.anchorRect.left,
                activeClusterInfo.anchorRect.top,
                activeClusterInfo.anchorRect.width,
                Math.max(1, activeClusterInfo.anchorRect.bottom - activeClusterInfo.anchorRect.top)
              ),
            placement: "bottom-start",
            gutter: 8,
          }}
        >
          <Popover.Positioner>
            <Popover.Content className="flex max-h-[min(460px,82vh)] w-[min(372px,calc(100vw-24px))] flex-col gap-[0.6rem] overflow-y-auto px-[0.9rem] py-[0.8rem]">
              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-[0.4rem]">
                  <Layers size={13} className="shrink-0 text-[var(--accent)]" />
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[0.78rem] font-bold text-foreground">
                    [{activeCluster.id}] {activeCluster.labelHint}
                  </span>
                  <span className="shrink-0 rounded-full bg-muted px-[0.42rem] py-[0.1rem] text-[0.66rem] font-semibold text-muted-foreground">
                    {activeCluster.tabCount} 标签
                  </span>
                </div>
                <Tooltip content="关闭微簇详情">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setActiveClusterInfo(null)}
                    aria-label="关闭微簇详情"
                    className="min-h-0 shrink-0 p-0.5 text-muted-foreground"
                  >
                    <X size={13} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>

              {/* Domain Pills */}
              {activeCluster.domains.length > 0 && (
                <div className="flex flex-wrap items-center gap-[0.3rem]">
                  {activeCluster.domains.slice(0, 3).map((dom) => (
                    <span
                      key={dom}
                      className="rounded-[0.38rem] border border-[var(--accent-border)] bg-accent px-[0.45rem] py-[0.12rem] text-[0.68rem] text-accent-foreground"
                    >
                      {dom}
                    </span>
                  ))}
                  {activeCluster.domains.length > 3 && (
                    <span className="text-[0.68rem] text-muted-foreground">
                      +{activeCluster.domains.length - 3}
                    </span>
                  )}
                </div>
              )}

              {/* Scrollable Tab Preview List */}
              {(() => {
                const realTabs = selectTabsByIds(flatTabById, activeCluster.tabIds);
                const previewItems =
                  realTabs.length > 0
                    ? realTabs.map((t) => ({
                        key: String(t.id),
                        title: t.title || t.url,
                      }))
                    : activeCluster.sampleTitles.map((title, idx) => ({
                        key: `sample_${idx}`,
                        title,
                      }));
                if (previewItems.length === 0) return null;
                return (
                  <div className="flex max-h-[112px] shrink-0 flex-col gap-[0.28rem] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-muted px-[0.6rem] py-[0.45rem]">
                    {previewItems.map((item) => (
                      <div
                        key={item.key}
                        title={item.title}
                        className="flex min-w-0 shrink-0 items-center gap-[0.38rem] text-[0.72rem] text-muted-foreground"
                      >
                        <span className="h-1 w-1 shrink-0 rounded-full bg-border" />
                        <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                          {item.title}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Unified Action Bar */}
              <div className="flex flex-wrap items-center gap-[0.38rem]">
                {onSplitCluster && (activeCluster.tabCount >= 2 || activeCluster.members?.length > 0) && (
                  <Button
                    size="xs"
                    variant="outline"
                    pill
                    disabled={splittingClusterId === activeCluster.id}
                    onClick={() => onSplitCluster(scheme, activeCluster)}
                    className="text-[0.7rem]"
                  >
                    {splittingClusterId === activeCluster.id ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Sparkles size={11} />
                    )}
                    <span>
                      {splittingClusterId === activeCluster.id
                        ? "拆分中..."
                        : activeCluster.members?.length
                          ? "展开原始微簇"
                          : "AI 拆簇重分"}
                    </span>
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  pill
                  onClick={() => {
                    const cluTabs = selectTabsByIds(flatTabById, activeCluster.tabIds);
                    const draft = buildDraftRuleFromTabs(cluTabs, activeCluster.labelHint);
                    useSnapshotStore.getState().setPendingDraftRule(draft);
                    setActiveClusterInfo(null);
                    useConfigStore.getState().setActivePage("rules");
                  }}
                  className="text-[0.7rem]"
                  title="将此微簇沉淀为固定规则"
                >
                  <BookmarkPlus size={11} />
                  <span>存为规则</span>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  pill
                  onClick={() => {
                    setAllTabsClusterId(activeCluster.id);
                    setActiveClusterInfo(null);
                  }}
                  className="text-[0.7rem]"
                >
                  查看全部 ({activeCluster.tabCount})
                </Button>
              </div>

              {/* Target Categories Grid (Collapsible) */}
              {(() => {
                const otherTargets = scheme.categories
                  .map((targetCat, tIdx) => ({ targetCat, tIdx }))
                  .filter(({ tIdx }) => activeClusterInfo.categoryIndex !== tIdx);
                if (otherTargets.length === 0) return null;
                const COLLAPSE_LIMIT = 3;
                const canCollapse = otherTargets.length > COLLAPSE_LIMIT;
                const visibleTargets =
                  canCollapse && !moveTargetsExpanded
                    ? otherTargets.slice(0, COLLAPSE_LIMIT)
                    : otherTargets;
                return (
                  <div className="flex flex-col gap-[0.35rem] border-t border-[var(--border-subtle)] pt-2">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1 text-[0.69rem] font-semibold text-muted-foreground">
                        <ArrowRightLeft size={11} />
                        <span>移至其他分类</span>
                      </span>
                      {canCollapse && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setMoveTargetsExpanded((prev) => !prev)}
                          aria-expanded={moveTargetsExpanded}
                          className="min-h-0 px-0.5 py-0 text-[0.68rem] font-semibold text-accent-foreground"
                        >
                          {moveTargetsExpanded
                            ? "收起"
                            : `展开全部 (${otherTargets.length})`}
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-[0.32rem]">
                      {visibleTargets.map(({ targetCat, tIdx }) => (
                        <Button
                          key={tIdx}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => handleMoveCluster(activeCluster.id, tIdx)}
                          className="px-[0.55rem] py-[0.18rem] text-[0.69rem]"
                        >
                          {targetCat.name}
                        </Button>
                      ))}
                      {canCollapse && !moveTargetsExpanded && (
                        <Button
                          variant="ghost"
                          size="xs"
                          pill
                          onClick={() => setMoveTargetsExpanded(true)}
                          className="px-[0.45rem] py-[0.18rem] text-[0.68rem] text-muted-foreground"
                        >
                          +{otherTargets.length - COLLAPSE_LIMIT}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Footer: Exclude / Restore */}
              <div className="flex justify-end border-t border-[var(--border-subtle)] pt-[0.4rem]">
                {!excludedSet.has(activeCluster.id) ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => handleExcludeCluster(activeCluster.id)}
                    className="px-2 py-[0.14rem] text-[0.69rem] text-[var(--danger)]"
                  >
                    <X size={11} aria-hidden="true" />
                    <span>暂不整理此微簇</span>
                  </Button>
                ) : (
                  <Button
                    variant="subtle"
                    size="xs"
                    pill
                    onClick={() => handleRestoreCluster(activeCluster.id)}
                    className="px-2 py-[0.14rem] text-[0.69rem]"
                  >
                    <RotateCcw size={11} />
                    <span>恢复纳入整理</span>
                  </Button>
                )}
              </div>
            </Popover.Content>
          </Popover.Positioner>
        </Popover.Root>
      )}
      {/* Quick Follow-up Refine Chips (Option C) */}
      {onQuickRefine && (() => {
        const baseChips = buildSchemeFollowUpChips(scheme, clusterReport);
        const extraChips = extraChipsByScheme[scheme.id] || [];
        const followUpChips = [...baseChips, ...extraChips];
        const handleFetchMoreChips = async () => {
          if (isLoadingMoreChips) return;
          const cfg = useConfigStore.getState();
          const limitCheck = checkAICallLimits(cfg.aiCallSettings, cfg.aiUsageStats);
          if (!limitCheck.ok) {
            toast.warning(limitCheck.reason || "已触发 AI 调用限制");
            return;
          }
          setIsLoadingMoreChips(true);
          try {
            let usageRecorded = false;
            const added = await generateMoreSchemeTweaks(
              { ...cfg.aiConfig, callSettings: cfg.aiCallSettings },
              scheme,
              followUpChips.map((c) => c.label),
              {
                onUsage: (u) => {
                  usageRecorded = true;
                  cfg.recordAIUsage(u);
                },
              }
            );
            if (!usageRecorded) {
              cfg.recordAIUsage({ promptTokens: 0, completionTokens: 0 });
            }
            if (added.length > 0) {
              setExtraChipsByScheme((prev) => ({
                ...prev,
                [scheme.id]: [...(prev[scheme.id] || []), ...added],
              }));
            } else {
              toast.info("AI 未返回更多新的微调建议");
            }
          } catch (err: any) {
            toast.error(`获取更多建议失败: ${err?.message || "请求异常"}`);
          } finally {
            setIsLoadingMoreChips(false);
          }
        };
        if (followUpChips.length === 0 && !isLoadingMoreChips) return null;
        return (
          <div className="flex flex-wrap items-center gap-[0.4rem] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.95rem] pb-[0.7rem] pt-[0.55rem]">
            <span className="text-[0.7rem] font-semibold text-muted-foreground">
              快捷微调：
            </span>
            {followUpChips.map((chip) => (
              <Button
                key={chip.label}
                variant="outline"
                size="xs"
                pill
                title={`${chip.prompt}（点击直接发送，Shift+点击填入输入框）`}
                onClick={(e) => onQuickRefine(scheme, chip.prompt, e.shiftKey)}
                className="min-h-0 px-[0.55rem] py-[0.2rem] text-[0.7rem]"
              >
                {chip.label}
              </Button>
            ))}
            <button
              type="button"
              disabled={isLoadingMoreChips}
              onClick={() => void handleFetchMoreChips()}
              className={cn(
                "inline-flex items-center gap-1 border-0 bg-transparent px-[0.35rem] py-[0.18rem] text-[0.7rem]",
                isLoadingMoreChips
                  ? "cursor-default text-muted-foreground"
                  : "cursor-pointer text-accent-foreground"
              )}
            >
              {isLoadingMoreChips && <Loader2 size={11} className="animate-spin" />}
              <span>{isLoadingMoreChips ? "获取中…" : "获取更多"}</span>
            </button>
          </div>
        );
      })()}
      {/* Cluster All Tabs Hop-up Modal */}
      {modalCluster && (
        <Dialog.Root open={Boolean(allTabsClusterId)} onOpenChange={(open) => { if (!open) setAllTabsClusterId(null); }}>
          <Dialog.Backdrop style={{ zIndex: 130 }} />
          <Dialog.Positioner style={{ zIndex: 140 }}>
            <Dialog.Content
              style={{
                width: "min(560px, 92vw)",
                maxHeight: "82vh",
                borderRadius: "1rem",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                border: "1px solid var(--border-card)",
                backgroundColor: "var(--bg-card)",
                boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
              }}
            >
              <header className="flex items-center justify-between gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.9rem]">
                <div className="flex min-w-0 items-center gap-2">
                  <Dialog.Title className="m-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.95rem] font-bold text-foreground">
                    {modalCluster.labelHint}
                  </Dialog.Title>
                  <Badge variant="subtle" size="sm">
                    {modalClusterExcludedCount > 0
                      ? `${modalCluster.tabCount - modalClusterExcludedCount}/${modalCluster.tabCount} 个标签页`
                      : `${modalCluster.tabCount} 个标签页`}
                  </Badge>
                </div>
                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" title="关闭" className="h-7 w-7 p-0">
                    <X size={16} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </header>

              <div className="flex flex-col gap-2 overflow-y-auto px-5 py-4">
                {modalCluster.members && (
                  <CollapsibleSection
                    chevronPosition="left"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[0.78rem]"
                    trigger={
                      <span className="font-medium text-foreground">
                        原始本地结构 · {modalCluster.members.length} 个微簇
                      </span>
                    }
                  >
                    <ul className="m-0 mt-2 flex flex-col gap-1 pl-4 text-muted-foreground">
                      {modalCluster.members.map((c) => (
                        <li key={c.id}>
                          {c.labelHint} · {c.tabCount} 页 · {c.sourcePanelNames.join(" / ")}
                        </li>
                      ))}
                    </ul>
                  </CollapsibleSection>
                )}
                {(() => {
                  const matchedTabs = selectTabsByIds(flatTabById, modalCluster.tabIds);
                  if (matchedTabs.length === 0) {
                    return (
                      <div className="py-6 text-center text-[0.8rem] text-muted-foreground">
                        未找到对应标签页详情
                      </div>
                    );
                  }
                  return matchedTabs.map((tab, idx) => {
                    const tabId = String(tab.id);
                    const isExcluded = excludedTabIdSet.has(tabId);
                    return (
                      <div
                        key={`${tab.id}_${idx}`}
                        className={cn(
                          "flex flex-col gap-[0.2rem] rounded-[0.65rem] border bg-[var(--bg-surface)] px-[0.85rem] py-[0.65rem] transition-opacity duration-[120ms] ease-in-out",
                          isExcluded ? "border-border opacity-60" : "border-[var(--border-subtle)] opacity-100"
                        )}
                      >
                        <div
                          className={cn(
                            "break-words text-[0.8rem] font-semibold text-foreground",
                            isExcluded && "line-through"
                          )}
                        >
                          {tab.title || "(无标题)"}
                        </div>
                        <div className="break-all text-[0.72rem] text-muted-foreground">
                          {tab.url}
                        </div>

                        <div className="mt-[0.3rem] flex items-center justify-end gap-[0.35rem]">
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={!isSafeOpenProtocol(tab.url)}
                            onClick={() => safeOpenUrl(tab.url)}
                            title={
                              isSafeOpenProtocol(tab.url)
                                ? "在浏览器中打开此页面"
                                : "非 http(s) 链接不可打开"
                            }
                            className="h-[22px] px-[0.45rem] py-[0.1rem] text-[0.68rem]"
                          >
                            <ExternalLink size={11} />
                            <span>打开</span>
                          </Button>
                          {onChangeScheme && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => handleToggleTabExclusion(tabId)}
                              title={
                                isExcluded
                                  ? "移回该微簇，参与本轮整理"
                                  : "移出该微簇，保留在原位并跳过整理"
                              }
                              className={cn(
                                "h-[22px] px-[0.45rem] py-[0.1rem] text-[0.68rem]",
                                isExcluded ? "text-accent-foreground" : "text-[var(--danger)]"
                              )}
                            >
                              {isExcluded ? <RotateCcw size={11} /> : <X size={11} aria-hidden="true" />}
                              <span>{isExcluded ? "移回簇" : "移出簇"}</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </Dialog.Content>
          </Dialog.Positioner>
        </Dialog.Root>
      )}
      {contextExportOpen && (
        <ContextPackModal
          open
          mode="export"
          pack={buildContextPackFromScheme(scheme, clusterReport, {
            corrections: useConfigStore.getState().uiSettings?.aiArchitectCorrections,
            taggingConfig: useConfigStore.getState().aiTaggingConfig,
            clusterPolicy: useConfigStore.getState().uiSettings?.clusterPolicy,
            refineGoal: useConfigStore.getState().uiSettings?.refineGoal,
          })}
          onClose={() => setContextExportOpen(false)}
        />
      )}
    </div>
  );
});
