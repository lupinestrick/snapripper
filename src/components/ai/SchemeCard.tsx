"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  ClusterCompressionReport,
  ReorganizationScheme,
  TabMicroCluster,
} from "@/types/ai";
import { computeSchemeCoverage, buildSchemeFollowUpChips } from "@/services/aiArchitectEngine";
import { scoreScheme } from "@/services/schemeQuality";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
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
}

export function SchemeCard({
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
}: SchemeCardProps) {
  const [showAllTabsModal, setShowAllTabsModal] = useState(false);
  const rootNodes = useSnapshotStore((s) => s.rootNodes);
  const [activeClusterInfo, setActiveClusterInfo] = useState<{
    clusterId: string;
    categoryIndex: number | null; // null = unassigned or excluded
    anchorRect: { top: number; bottom: number; left: number; width: number };
  } | null>(null);

  const popoverRef = useRef<HTMLDivElement>(null);
  const [issuesExpanded, setIssuesExpanded] = useState(false);

  useEffect(() => {
    setIssuesExpanded(false);
  }, [scheme.id]);

  useEffect(() => {
    if (!activeClusterInfo) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setActiveClusterInfo(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveClusterInfo(null);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [activeClusterInfo]);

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
    () => (clusterReport ? scoreScheme(scheme, clusterReport) : null),
    [scheme, clusterReport]
  );

  const errorCount = quality?.issues.filter((issue) => issue.severity === "error").length ?? 0;
  const hasErrors = errorCount > 0;
  const localEvaluable = quality ? quality.localEvaluable : true;
  const visibleIssues = quality
    ? issuesExpanded
      ? quality.issues
      : quality.issues.slice(0, 2)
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

  const activeClusterTabIds = useMemo(
    () => new Set((activeCluster?.tabIds || []).map(String)),
    [activeCluster]
  );
  const activeClusterExcludedCount = useMemo(() => {
    let count = 0;
    for (const tabId of activeClusterTabIds) {
      if (excludedTabIdSet.has(tabId)) count++;
    }
    return count;
  }, [activeClusterTabIds, excludedTabIdSet]);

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
      {/* Header */}
      <div
        className="sr-scheme-header"
        style={{
          padding: "0.75rem 1rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.65rem",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.45rem",
            minWidth: 0,
            flex: 1,
          }}
        >
          <h4
            title={scheme.name}
            style={{
              fontSize: "0.925rem",
              fontWeight: 700,
              color: "var(--text-main)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              margin: 0,
              minWidth: 0,
              flex: 1,
            }}
          >
            {scheme.name}
          </h4>
        </div>

        <div className="sr-scheme-actions" style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexShrink: 0 }}>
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
            variant="ghost"
            size="xs"
            pill
            onClick={() => onTweak(scheme)}
            title="以此方案为基础在聊天中调整"
            style={{ color: "var(--text-muted)", fontSize: "0.72rem" }}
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
            title={hasErrors ? "方案存在结构错误，请先修正再预览" : "生成差分预览"}
            style={{
              backgroundColor: "var(--accent-solid)",
              color: "#fff",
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

      <div className="sr-result-strip">
        <strong style={{ color: "var(--text-main)" }}>{scheme.categories.length} 个分类</strong>
        {clusterReport && quality?.localEvaluable !== false && <>
          <span>覆盖 {coverage.coveredTabs} / {coverage.totalNonExemptTabs} 项 · {coverage.coveragePct}%</span>
          <span>未覆盖 {Math.max(0, coverage.totalNonExemptTabs - coverage.coveredTabs)} 项</span>
        </>}
        {quality?.localEvaluable === false && <span>按规则匹配 · 应用时计算覆盖</span>}
        {quality && quality.issues.length > 0 && (
          <span
            style={{
              color: hasErrors ? "var(--danger)" : "var(--warning)",
              fontWeight: 600,
            }}
          >
            {hasErrors ? `${errorCount} 项结构错误` : `${quality.issues.length} 项提示`}
          </span>
        )}
        <span style={{ marginLeft: "auto" }}>
          {hasErrors ? "需先修正结构错误才能预览" : "预览后确认，不会立即修改快照"}
        </span>
      </div>

      {quality && quality.issues.length > 0 && (
        <div
          style={{
            padding: "0.45rem 1rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
            borderBottom: "1px solid var(--border-subtle)",
            borderLeft: `3px solid ${hasErrors ? "var(--danger)" : "var(--warning)"}`,
            backgroundColor: "var(--bg-subtle)",
          }}
        >
          {visibleIssues.map((issue, idx) => {
            const color =
              issue.severity === "error"
                ? "var(--danger)"
                : issue.severity === "warning"
                  ? "var(--warning)"
                  : "var(--text-muted)";
            return (
              <div
                key={`${issue.code}_${idx}`}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "0.3rem",
                  fontSize: "var(--font-caption)",
                  color,
                }}
              >
                {issue.severity === "info" ? (
                  <Info size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <AlertTriangle size={11} style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <span style={{ lineHeight: 1.45 }}>{issue.message}</span>
              </div>
            );
          })}
          {quality.issues.length > 2 && (
            <button
              type="button"
              onClick={() => setIssuesExpanded((prev) => !prev)}
              style={{
                alignSelf: "flex-start",
                background: "transparent",
                border: "none",
                color: "var(--accent-text)",
                fontSize: "var(--font-caption)",
                cursor: "pointer",
                padding: 0,
              }}
            >
              {issuesExpanded ? "收起" : `展开其余 ${quality.issues.length - 2} 项`}
            </button>
          )}
        </div>
      )}

      {/* Body: Strategy + Interactive Categories Grid */}
      <div style={{ padding: "0.75rem 1rem" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.5rem",
            marginBottom: "0.65rem",
          }}
        >
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", lineHeight: 1.4, margin: 0 }}>
            {scheme.strategy}
          </p>
          {clusterReport && onChangeScheme && localEvaluable && (
            <span
              style={{
                fontSize: "var(--font-caption)",
                color: "var(--text-muted)",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              点击微簇芯片可 0 Token 调整归属
            </span>
          )}
        </div>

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
                      return (
                        <button
                          key={cid}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSelected) {
                              setActiveClusterInfo(null);
                              return;
                            }
                            const rect = e.currentTarget.getBoundingClientRect();
                            setActiveClusterInfo({
                              clusterId: cid,
                              categoryIndex: idx,
                              anchorRect: {
                                top: rect.top,
                                bottom: rect.bottom,
                                left: rect.left,
                                width: rect.width,
                              },
                            });
                          }}
                          title={`${clu.labelHint} (${clu.tabCount} 标签)\n样本: ${clu.sampleTitles.join(" | ")}`}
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
                    onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setActiveClusterInfo({
                      clusterId: clu.id,
                      categoryIndex: null,
                      anchorRect: {
                        top: rect.top,
                        bottom: rect.bottom,
                        left: rect.left,
                        width: rect.width,
                      },
                    });
                  }}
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

      {/* Floating Cluster Popover Card (no backdrop blur) */}
      {activeCluster && activeClusterInfo && onChangeScheme && typeof window !== "undefined" && (() => {
        const rect = activeClusterInfo.anchorRect;
        const cardWidth = Math.min(360, window.innerWidth - 24);
        const left = Math.min(Math.max(12, rect.left), window.innerWidth - cardWidth - 12);
        const placeAbove = rect.bottom + 220 > window.innerHeight && rect.top > 200;
        const top = placeAbove ? Math.max(12, rect.top - 8) : Math.min(window.innerHeight - 24, rect.bottom + 8);

        return (
          <div
            ref={popoverRef}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left,
              top,
              transform: placeAbove ? "translateY(-100%)" : undefined,
              width: `${cardWidth}px`,
              zIndex: 90,
              padding: "0.75rem 0.9rem",
              borderRadius: "0.75rem",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--accent-border)",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.28)",
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.76rem", fontWeight: 600, minWidth: 0 }}>
                <Layers size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  [{activeCluster.id}] {activeCluster.labelHint} · {activeCluster.tabCount} 标签
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveClusterInfo(null)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: "2px",
                  flexShrink: 0,
                }}
              >
                <X size={13} />
              </button>
            </div>

            {activeCluster.domains.length > 0 && (
              <div style={{ fontSize: "var(--font-caption)", color: "var(--accent-text)" }}>
                域名：{activeCluster.domains.slice(0, 3).join(" · ")}
              </div>
            )}

            {activeCluster.sampleTitles.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                <div
                  style={{
                    fontSize: "var(--font-caption)",
                    color: "var(--text-muted)",
                    lineHeight: 1.4,
                    maxHeight: "64px",
                    overflowY: "auto",
                  }}
                >
                  样本：{activeCluster.sampleTitles.join(" · ")}
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.35rem" }}>
                  {onSplitCluster && activeCluster.tabCount >= 2 && (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={splittingClusterId === activeCluster.id}
                      onClick={() => onSplitCluster(scheme, activeCluster)}
                      style={{ fontSize: "0.7rem", color: "var(--accent-text)", padding: "0 0.45rem", height: "22px" }}
                    >
                      {splittingClusterId === activeCluster.id ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Sparkles size={11} />
                      )}
                      <span>{splittingClusterId === activeCluster.id ? "拆分中..." : "AI 拆簇重分"}</span>
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setShowAllTabsModal(true)}
                    style={{ fontSize: "0.7rem", color: "var(--accent-text)", padding: "0 0.4rem", height: "22px" }}
                  >
                    查看全部 ({activeCluster.tabCount})
                  </Button>
                </div>
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.3rem", paddingTop: "0.2rem", borderTop: "1px solid var(--border-subtle)" }}>
              <span style={{ fontSize: "var(--font-caption)", color: "var(--text-muted)", display: "inline-flex", alignItems: "center", gap: "0.2rem" }}>
                <ArrowRightLeft size={11} />
                移至：
              </span>

              {scheme.categories.map((targetCat, tIdx) => {
                const isCurrent = activeClusterInfo.categoryIndex === tIdx;
                return (
                  <Button
                    key={tIdx}
                    variant={isCurrent ? "subtle" : "outline"}
                    size="xs"
                    pill
                    disabled={isCurrent}
                    onClick={() => handleMoveCluster(activeCluster.id, tIdx)}
                    style={{ fontSize: "0.67rem", padding: "0.14rem 0.5rem" }}
                  >
                    {targetCat.name}
                  </Button>
                );
              })}

              {!excludedSet.has(activeCluster.id) ? (
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => handleExcludeCluster(activeCluster.id)}
                  style={{ fontSize: "0.67rem", color: "var(--danger)", padding: "0.14rem 0.5rem" }}
                >
                  <X size={11} />
                  <span>暂不整理</span>
                </Button>
              ) : (
                <Button
                  variant="subtle"
                  size="xs"
                  pill
                  onClick={() => handleRestoreCluster(activeCluster.id)}
                  style={{ fontSize: "0.67rem", padding: "0.14rem 0.5rem" }}
                >
                  <RotateCcw size={11} />
                  <span>恢复纳入</span>
                </Button>
              )}
            </div>
          </div>
        );
      })()}
      {/* Quick Follow-up Refine Chips (Option C) */}
      {onQuickRefine && (() => {
        const followUpChips = buildSchemeFollowUpChips(scheme, clusterReport);
        if (followUpChips.length === 0) return null;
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
              <button
                key={chip.label}
                type="button"
                title={`${chip.prompt}（点击直接发送，Shift+点击填入输入框）`}
                onClick={(e) => onQuickRefine(scheme, chip.prompt, e.shiftKey)}
                style={{
                  fontSize: "0.7rem",
                  padding: "0.2rem 0.55rem",
                  borderRadius: "9999px",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-card)",
                  color: "var(--text-main)",
                  cursor: "pointer",
                  transition: "border-color 0.12s ease, background-color 0.12s ease",
                }}
              >
                {chip.label}
              </button>
            ))}
          </div>
        );
      })()}
      {/* Cluster All Tabs Hop-up Modal */}
      {activeCluster && (
        <Dialog.Root open={showAllTabsModal} onOpenChange={(open) => setShowAllTabsModal(open)}>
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
                    {activeCluster.labelHint}
                  </Dialog.Title>
                  <Badge variant="subtle" size="sm">
                    {activeClusterExcludedCount > 0
                      ? `${activeCluster.tabCount - activeClusterExcludedCount}/${activeCluster.tabCount} 个标签页`
                      : `${activeCluster.tabCount} 个标签页`}
                  </Badge>
                </div>
                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" title="关闭" style={{ width: 28, height: 28, padding: 0 }}>
                    <X size={16} />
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
                {(() => {
                  const tabIdSet = new Set(activeCluster.tabIds);
                  const matchedTabs = flattenTabTree(rootNodes).filter((t) => tabIdSet.has(String(t.id)));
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
                            onClick={() => window.open(tab.url, "_blank", "noopener,noreferrer")}
                            title="在浏览器中打开此页面"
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
                              {isExcluded ? <RotateCcw size={11} /> : <X size={11} />}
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
}
