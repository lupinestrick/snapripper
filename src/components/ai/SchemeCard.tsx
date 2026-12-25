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
import { Dialog } from "@/components/ui/dialog";
import { Popover } from "@/components/ui/popover";
import { ProgressBar } from "@/components/ui/progress";
import { Tooltip } from "@/components/ui/tooltip";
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
} from "lucide-react";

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
    <div
      style={{
        marginTop: "0.75rem",
        marginBottom: "0.75rem",
        borderRadius: "var(--radius-card, 8px)",
        border: "1px solid var(--border-card)",
        backgroundColor: "var(--bg-surface)",
        overflow: "hidden",
        boxShadow: "var(--shadow-sm)",
        transition: "border-color 0.15s, box-shadow 0.15s",
      }}
    >
      {/* Unified Header: Metrics + Coverage Bar + Issues Popover + Action Buttons */}
      <div
        className="sr-scheme-header"
        style={{
          padding: "0.7rem 1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.65rem",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.6rem",
            minWidth: 0,
            flex: 1,
          }}
        >
          <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--text-main)" }}>
            {scheme.categories.length} 个分类
          </span>

          {clusterReport && quality?.localEvaluable !== false && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                fontSize: "0.74rem",
                color: "var(--text-muted)",
              }}
              title={`已覆盖 ${coverage.coveredTabs} 项，未覆盖 ${Math.max(0, coverage.totalNonExemptTabs - coverage.coveredTabs)} 项`}
            >
              <ProgressBar
                value={Math.min(100, Math.max(0, coverage.coveragePct))}
                max={100}
                height="5px"
                style={{ width: "54px", flexShrink: 0 }}
              />
              <span>
                覆盖 <strong style={{ color: "var(--text-main)" }}>{coverage.coveragePct}%</strong> ({coverage.coveredTabs}/{coverage.totalNonExemptTabs})
              </span>
            </div>
          )}

          {quality?.localEvaluable === false && (
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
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
                  style={{
                    gap: "0.28rem",
                    padding: "0.16rem 0.55rem",
                    minHeight: "auto",
                    borderColor: hasErrors
                      ? "var(--danger-border)"
                      : "var(--warning-border)",
                    backgroundColor: hasErrors
                      ? "var(--danger-subtle)"
                      : "var(--warning-subtle)",
                    color: hasErrors
                      ? "var(--danger)"
                      : "var(--accent-secondary, var(--warning))",
                    fontSize: "0.7rem",
                    fontWeight: 600,
                  }}
                >
                  <AlertTriangle size={11} />
                  <span>{hasErrors ? `${errorCount} 项错误` : `${displayIssues.length} 项提示`}</span>
                </Button>
              </Popover.Trigger>
              <Popover.Positioner style={{ zIndex: 1300 }}>
                <Popover.Content
                  style={{
                    width: "min(360px, 88vw)",
                    padding: "0.75rem 0.85rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.45rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-main)" }}>
                      方案诊断详情 ({displayIssues.length})
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setIssuesExpanded(false)}
                      aria-label="关闭方案诊断详情"
                      style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)" }}
                    >
                      <X size={13} aria-hidden="true" />
                    </Button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem", maxHeight: "220px", overflowY: "auto" }}>
                    {displayIssues.map((issue, idx) => {
                      const color =
                        issue.severity === "error"
                          ? "var(--danger)"
                          : issue.severity === "warning"
                            ? "var(--accent-secondary, var(--warning))"
                            : "var(--text-muted)";
                      return (
                        <div
                          key={`${issue.code}_${idx}`}
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: "0.35rem",
                            fontSize: "0.73rem",
                            color,
                            padding: "0.32rem 0.45rem",
                            borderRadius: "0.45rem",
                            backgroundColor: "var(--bg-subtle)",
                          }}
                        >
                          {issue.severity === "info" ? (
                            <Info size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                          ) : (
                            <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 2 }} />
                          )}
                          <span style={{ lineHeight: 1.45, flex: 1 }}>{issue.message}</span>
                          {issue.code === "mixed_topic_category" && onBatchSplitLargeClusters && (
                            <Button
                              variant="subtle"
                              size="xs"
                              disabled={isBatchSplitting}
                              onClick={() => {
                                setIssuesExpanded(false);
                                onBatchSplitLargeClusters(scheme);
                              }}
                              style={{ fontSize: "0.68rem", minHeight: "auto", padding: "0.14rem 0.45rem", flexShrink: 0 }}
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

        <div className="sr-scheme-actions" style={{ display: "flex", alignItems: "center", gap: "0.38rem", flexShrink: 0 }}>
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
                style={{ fontSize: "0.72rem" }}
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
              style={{ fontSize: "0.72rem" }}
            >
              <LayoutGrid size={12} />
              <span>蓝图画布</span>
            </Button>
          )}

          <Button
            variant="outline"
            size="xs"
            pill
            onClick={() => onTweak(scheme)}
            title="以此方案为基础在聊天中调整"
            style={{ fontSize: "0.72rem" }}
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
            style={{
              backgroundColor: "var(--accent-solid)",
              color: "var(--accent-fg, #fff)",
              fontWeight: 600,
              fontSize: "0.72rem",
            }}
          >
            {isApplying ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            <span>{isApplying ? "生成预览中…" : "预览方案变更"}</span>
            <ArrowRight size={12} />
          </Button>
        </div>
      </div>

      {/* Body: Optional distinct strategy + Interactive Categories Grid */}
      <div style={{ padding: "0.75rem 1rem" }}>
        {(() => {
          const cleanStrategy = (scheme.strategy || "").trim();
          const hasDistinctStrategy =
            Boolean(cleanStrategy) &&
            !scheme.name.toLowerCase().includes(cleanStrategy.toLowerCase());
          if (!hasDistinctStrategy) return null;
          return (
            <p style={{ fontSize: "0.76rem", color: "var(--text-muted)", lineHeight: 1.4, margin: "0 0 0.55rem" }}>
              {cleanStrategy}
            </p>
          );
        })()}

        {/* Categories Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(225px, 1fr))",
            gap: "0.5rem",
          }}
        >
          {scheme.categories.map((cat, idx) => {
            const catClusterIds = (cat.clusterIds || []).filter((cid) => !excludedSet.has(cid));
            const tabCount = coverage.categoryTabCounts[cat.name];

            return (
              <div
                key={idx}
                style={{
                  padding: "0.55rem 0.7rem",
                  borderRadius: "0.6rem",
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid var(--border-subtle)",
                  borderLeft: `3px solid ${cat.color || "#38bdf8"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.35rem",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                  <span
                    style={{
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      color: "var(--text-main)",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.35rem",
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        width: "7px",
                        height: "7px",
                        borderRadius: "50%",
                        backgroundColor: cat.color || "#38bdf8",
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {cat.name}
                    </span>
                  </span>

                  <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}>
                    {typeof tabCount === "number" && (
                      <span
                        style={{
                          fontSize: "0.64rem",
                          padding: "1px 5px",
                          borderRadius: "9999px",
                          backgroundColor: "var(--bg-subtle)",
                          color: "var(--text-muted)",
                          fontWeight: 600,
                        }}
                      >
                        {tabCount}
                      </span>
                    )}
                    {cat.createGroup && (
                      <span
                        style={{
                          fontSize: "0.62rem",
                          padding: "1px 4px",
                          borderRadius: "3px",
                          backgroundColor: "var(--accent-subtle)",
                          color: "var(--accent-text)",
                        }}
                      >
                        折叠组
                      </span>
                    )}
                  </div>
                </div>

                {/* Option B Micro-Cluster Chips */}
                {catClusterIds.length > 0 && clusterById.size > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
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
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            fontSize: "var(--font-caption)",
                            padding: "2px 6px",
                            borderRadius: "9999px",
                            backgroundColor: isSelected ? "var(--accent-subtle)" : "var(--bg-subtle)",
                            color: isSelected ? "var(--accent-text)" : "var(--text-main)",
                            border: "1px solid",
                            borderColor: isSelected ? "var(--accent-border)" : "transparent",
                            cursor: onChangeScheme ? "pointer" : "default",
                            maxWidth: "100%",
                            transition: "all 0.12s ease",
                          }}
                        >
                          <span
                            style={{
                              color: "var(--text-muted)",
                              fontFamily: "monospace",
                              fontSize: "0.6rem",
                            }}
                          >
                            {cid}
                          </span>
                          <span
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              maxWidth: "130px",
                            }}
                          >
                            {clu.labelHint}
                          </span>
                          <span style={{ color: "var(--text-muted)", fontSize: "0.6rem" }}>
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
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.2rem" }}>
                      {cat.matchDomains.slice(0, 3).map((dom, dIdx) => (
                        <span
                          key={dIdx}
                          style={{
                            fontSize: "0.63rem",
                            padding: "1px 4px",
                            borderRadius: "3px",
                            backgroundColor: "var(--bg-subtle)",
                            color: "var(--text-muted)",
                          }}
                        >
                          {dom}
                        </span>
                      ))}
                      {cat.matchDomains.length > 3 && (
                        <span style={{ fontSize: "0.62rem", color: "var(--text-muted)" }}>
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
          <div
            style={{
              marginTop: "0.6rem",
              paddingTop: "0.5rem",
              borderTop: "1px dashed var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
            }}
          >
            {localEvaluable && unassignedClusters.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.25rem" }}>
                <span style={{ fontSize: "var(--font-caption)", color: "var(--warning)", fontWeight: 600 }}>
                  待分配微簇 ({unassignedClusters.length})：
                </span>
                {unassignedClusters.map((clu) => (
                  <button
                    key={clu.id}
                    type="button"
                    onPointerDown={() => handleClusterChipPointerDown(clu.id)}
                    onClick={(e) => handleClusterChipClick(e, clu.id, null)}
                    style={{
                      fontSize: "0.64rem",
                      padding: "1px 6px",
                      borderRadius: "9999px",
                      border: "1px dashed var(--border-card)",
                      backgroundColor: "transparent",
                      color: "var(--text-muted)",
                      cursor: onChangeScheme ? "pointer" : "default",
                    }}
                  >
                    {clu.id} · {clu.labelHint} ({clu.tabCount})
                  </button>
                ))}
              </div>
            )}

            {excludedClusters.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.25rem" }}>
                <span style={{ fontSize: "var(--font-caption)", color: "var(--text-muted)" }}>
                  已跳过 ({excludedClusters.length})：
                </span>
                {excludedClusters.map((clu) => (
                  <button
                    key={clu.id}
                    type="button"
                    onClick={() => handleRestoreCluster(clu.id)}
                    title="点击恢复纳入方案"
                    style={{
                      fontSize: "0.64rem",
                      padding: "1px 6px",
                      borderRadius: "9999px",
                      border: "1px solid var(--border-subtle)",
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--text-muted)",
                      textDecoration: "line-through",
                      cursor: onChangeScheme ? "pointer" : "default",
                    }}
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
          <div
            style={{
              marginTop: "0.65rem",
              paddingTop: "0.55rem",
              borderTop: "1px solid var(--border-subtle)",
              display: "flex",
              flexWrap: "wrap",
              gap: "0.4rem 1rem",
              fontSize: "var(--font-caption)",
              color: "var(--text-muted)",
            }}
          >
            {scheme.pros?.slice(0, 2).map((p, i) => (
              <span key={`p_${i}`} style={{ color: "var(--success)" }}>
                + {p}
              </span>
            ))}
            {scheme.cons?.slice(0, 1).map((c, i) => (
              <span key={`c_${i}`} style={{ color: "var(--text-muted)" }}>
                − {c}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Floating Cluster Popover Card (Ark UI Popover) */}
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
            <Popover.Content
              style={{
                width: "min(372px, calc(100vw - 24px))",
                maxHeight: "min(460px, 82vh)",
                overflowY: "auto",
                padding: "0.8rem 0.9rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.6rem",
              }}
            >
              {/* Header */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", minWidth: 0, flex: 1 }}>
                  <Layers size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  <span
                    style={{
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      color: "var(--text-main)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    [{activeCluster.id}] {activeCluster.labelHint}
                  </span>
                  <span
                    style={{
                      fontSize: "0.66rem",
                      fontWeight: 600,
                      padding: "0.1rem 0.42rem",
                      borderRadius: "9999px",
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--text-muted)",
                      flexShrink: 0,
                    }}
                  >
                    {activeCluster.tabCount} 标签
                  </span>
                </div>
                <Tooltip content="关闭微簇详情">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setActiveClusterInfo(null)}
                    aria-label="关闭微簇详情"
                    style={{ padding: "2px", minHeight: "auto", color: "var(--text-muted)", flexShrink: 0 }}
                  >
                    <X size={13} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>

              {/* Domain Pills */}
              {activeCluster.domains.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.3rem" }}>
                  {activeCluster.domains.slice(0, 3).map((dom) => (
                    <span
                      key={dom}
                      style={{
                        fontSize: "0.68rem",
                        padding: "0.12rem 0.45rem",
                        borderRadius: "0.38rem",
                        backgroundColor: "var(--accent-subtle)",
                        color: "var(--accent-text)",
                        border: "1px solid var(--accent-border)",
                      }}
                    >
                      {dom}
                    </span>
                  ))}
                  {activeCluster.domains.length > 3 && (
                    <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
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
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.28rem",
                      padding: "0.45rem 0.6rem",
                      borderRadius: "0.5rem",
                      backgroundColor: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      maxHeight: "112px",
                      overflowY: "auto",
                      flexShrink: 0,
                    }}
                  >
                    {previewItems.map((item) => (
                      <div
                        key={item.key}
                        title={item.title}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.38rem",
                          fontSize: "0.72rem",
                          color: "var(--text-muted)",
                          minWidth: 0,
                          flexShrink: 0,
                        }}
                      >
                        <span
                          style={{
                            width: "4px",
                            height: "4px",
                            borderRadius: "50%",
                            backgroundColor: "var(--border-card)",
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            flex: 1,
                          }}
                        >
                          {item.title}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Unified Action Bar */}
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.38rem" }}>
                {onSplitCluster && (activeCluster.tabCount >= 2 || activeCluster.members?.length > 0) && (
                  <Button
                    size="xs"
                    variant="outline"
                    pill
                    disabled={splittingClusterId === activeCluster.id}
                    onClick={() => onSplitCluster(scheme, activeCluster)}
                    style={{ fontSize: "0.7rem" }}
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
                  style={{ fontSize: "0.7rem" }}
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
                  style={{ fontSize: "0.7rem" }}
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
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.35rem",
                      paddingTop: "0.5rem",
                      borderTop: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span
                        style={{
                          fontSize: "0.69rem",
                          fontWeight: 600,
                          color: "var(--text-muted)",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.25rem",
                        }}
                      >
                        <ArrowRightLeft size={11} />
                        <span>移至其他分类</span>
                      </span>
                      {canCollapse && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setMoveTargetsExpanded((prev) => !prev)}
                          aria-expanded={moveTargetsExpanded}
                          style={{ padding: "0 2px", minHeight: "auto", color: "var(--accent-text)", fontSize: "0.68rem", fontWeight: 600 }}
                        >
                          {moveTargetsExpanded
                            ? "收起"
                            : `展开全部 (${otherTargets.length})`}
                        </Button>
                      )}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.32rem" }}>
                      {visibleTargets.map(({ targetCat, tIdx }) => (
                        <Button
                          key={tIdx}
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => handleMoveCluster(activeCluster.id, tIdx)}
                          style={{ fontSize: "0.69rem", padding: "0.18rem 0.55rem" }}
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
                          style={{
                            fontSize: "0.68rem",
                            color: "var(--text-muted)",
                            padding: "0.18rem 0.45rem",
                          }}
                        >
                          +{otherTargets.length - COLLAPSE_LIMIT}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Footer: Exclude / Restore */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  paddingTop: "0.4rem",
                  borderTop: "1px solid var(--border-subtle)",
                }}
              >
                {!excludedSet.has(activeCluster.id) ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => handleExcludeCluster(activeCluster.id)}
                    style={{ fontSize: "0.69rem", color: "var(--danger)", padding: "0.14rem 0.5rem" }}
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
                    style={{ fontSize: "0.69rem", padding: "0.14rem 0.5rem" }}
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
          <div
            style={{
              padding: "0.55rem 0.95rem 0.7rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.4rem",
            }}
          >
            <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", fontWeight: 600 }}>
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
                style={{ fontSize: "0.7rem", padding: "0.2rem 0.55rem", minHeight: "auto" }}
              >
                {chip.label}
              </Button>
            ))}
            <button
              type="button"
              disabled={isLoadingMoreChips}
              onClick={() => void handleFetchMoreChips()}
              style={{
                border: "none",
                background: "transparent",
                padding: "0.18rem 0.35rem",
                fontSize: "0.7rem",
                color: isLoadingMoreChips ? "var(--text-muted)" : "var(--accent-text)",
                cursor: isLoadingMoreChips ? "default" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.25rem",
              }}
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
              <header
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.65rem",
                  padding: "0.9rem 1.25rem",
                  background: "var(--bg-surface)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                  <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 700, color: "var(--text-main)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {modalCluster.labelHint}
                  </Dialog.Title>
                  <Badge variant="subtle" size="sm">
                    {modalClusterExcludedCount > 0
                      ? `${modalCluster.tabCount - modalClusterExcludedCount}/${modalCluster.tabCount} 个标签页`
                      : `${modalCluster.tabCount} 个标签页`}
                  </Badge>
                </div>
                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" title="关闭" style={{ width: 28, height: 28, padding: 0 }}>
                    <X size={16} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </header>

              <div
                style={{
                  padding: "1rem 1.25rem",
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                {modalCluster.members && <details><summary>原始本地结构 · {modalCluster.members.length} 个微簇</summary>
                  <ul>{modalCluster.members.map(c => <li key={c.id}>{c.labelHint} · {c.tabCount} 页 · {c.sourcePanelNames.join(" / ")}</li>)}</ul>
                </details>}
                {(() => {
                  const matchedTabs = selectTabsByIds(flatTabById, modalCluster.tabIds);
                  if (matchedTabs.length === 0) {
                    return (
                      <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", textAlign: "center", padding: "1.5rem 0" }}>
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
                        style={{
                          padding: "0.65rem 0.85rem",
                          borderRadius: "0.65rem",
                          border: `1px solid ${isExcluded ? "var(--border-card)" : "var(--border-subtle)"}`,
                          backgroundColor: "var(--bg-surface)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.2rem",
                          opacity: isExcluded ? 0.6 : 1,
                          transition: "opacity 0.12s ease",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color: "var(--text-main)",
                            wordBreak: "break-word",
                            textDecoration: isExcluded ? "line-through" : "none",
                          }}
                        >
                          {tab.title || "(无标题)"}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", wordBreak: "break-all" }}>
                          {tab.url}
                        </div>

                        <div
                          style={{
                            display: "flex",
                            justifyContent: "flex-end",
                            alignItems: "center",
                            gap: "0.35rem",
                            marginTop: "0.3rem",
                          }}
                        >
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
                            style={{ fontSize: "0.68rem", padding: "0.1rem 0.45rem", height: "22px" }}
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
                              style={{
                                fontSize: "0.68rem",
                                padding: "0.1rem 0.45rem",
                                height: "22px",
                                color: isExcluded ? "var(--accent-text)" : "var(--danger)",
                              }}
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
    </div>
  );
});
