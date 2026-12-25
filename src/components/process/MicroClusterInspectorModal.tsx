"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Edit3,
  ExternalLink,
  EyeOff,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SegmentGroup } from "@/components/ui/segment-group";
import type { ClusterCompressionReport, ClusterGranularity } from "@/types/ai";
import type { SideberyTab } from "@/types/sidebery";
import { shouldHandleRowKeyActivation } from "@/utils/a11y";
import {
  buildInspectorSearchIndex,
  filterInspectorClusters,
  type ClusterInspectorFilter,
} from "@/services/clusterInspectorSearch";

export type { ClusterInspectorFilter };

export interface MicroClusterInspectorModalProps {
  open: boolean;
  onClose: () => void;
  clusterReport: ClusterCompressionReport;
  effectiveClusterReport?: ClusterCompressionReport | null;
  tabById: Map<string, SideberyTab>;
  granularity: ClusterGranularity;
  onChangeGranularity: (g: ClusterGranularity) => void;
  isCustomClusterPolicy: boolean;
  onOpenClusterSettings: () => void;
  refineNames: Map<string, string>;
  manualNames: Map<string, string>;
  excludedClusterIds: string[];
  onRenameCluster: (clusterId: string, name: string) => void;
  onToggleExcludeCluster: (clusterId: string) => void;
  onResetOverrides: () => void;
  isRefining: boolean;
  refineDisabled: boolean;
  onRunAIRefine: () => void;
  onCancelAIRefine?: () => void;
}

export function MicroClusterInspectorModal({
  open,
  onClose,
  clusterReport,
  effectiveClusterReport,
  tabById,
  granularity,
  onChangeGranularity,
  isCustomClusterPolicy,
  onOpenClusterSettings,
  refineNames,
  manualNames,
  excludedClusterIds,
  onRenameCluster,
  onToggleExcludeCluster,
  onResetOverrides,
  isRefining,
  refineDisabled,
  onRunAIRefine,
  onCancelAIRefine,
}: MicroClusterInspectorModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<ClusterInspectorFilter>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editingClusterId, setEditingClusterId] = useState<string | null>(null);
  const [editingClusterName, setEditingClusterName] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeReport = effectiveClusterReport || clusterReport;
  const hasOverrides =
    refineNames.size > 0 || manualNames.size > 0 || excludedClusterIds.length > 0;

  const commitRename = (clusterId: string) => {
    const trimmed = editingClusterName.trim();
    if (trimmed) {
      onRenameCluster(clusterId, trimmed);
    }
    setEditingClusterId(null);
  };

  const searchIndex = useMemo(
    () => buildInspectorSearchIndex(clusterReport.clusters, tabById),
    [clusterReport.clusters, tabById]
  );
  const filtered = filterInspectorClusters({
    report: clusterReport,
    searchQuery,
    filterMode,
    refineNames,
    manualNames,
    excludedClusterIds,
    tabById,
    searchIndex,
  });

  return (
    <Dialog.Root open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        <Dialog.Content
          style={{
            maxWidth: "660px",
            width: "94vw",
            maxHeight: "82vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 40px rgba(0,0,0,0.45)",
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
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
              <Layers size={15} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.92rem", fontWeight: 600 }}>
                预聚类微簇 ({activeReport.clusters.length})
              </Dialog.Title>
              <Badge variant="subtle" size="sm" style={{ fontSize: "0.68rem" }}>
                {activeReport.nonExemptCount} 标签 · 压缩 {activeReport.compressionRatio}%
              </Badge>
              {refineNames.size > 0 && (
                <Badge
                  variant="subtle"
                  size="sm"
                  style={{
                    fontSize: "0.66rem",
                    backgroundColor: "var(--accent-subtle)",
                    color: "var(--accent-text)",
                  }}
                >
                  AI 已精炼 {refineNames.size}
                </Badge>
              )}
            </div>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Quick Controls Toolbar */}
          <div
            style={{
              padding: "0.55rem 1.1rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-card)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.5rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
              <SegmentGroup
                value={granularity}
                onChange={onChangeGranularity}
                options={[
                  { value: "coarse", label: "粗略" },
                  { value: "balanced", label: "均衡" },
                  { value: "fine", label: "精细" },
                ]}
                size="sm"
                disabled={isRefining}
                ariaLabel="微簇聚拢预设"
              />
              {isCustomClusterPolicy && (
                <Badge
                  variant="subtle"
                  size="sm"
                  style={{
                    fontSize: "0.66rem",
                    backgroundColor: "var(--accent-subtle)",
                    color: "var(--accent-text)",
                  }}
                >
                  自定义
                </Badge>
              )}
              <Button variant="outline" size="xs" pill onClick={onOpenClusterSettings}>
                <Settings size={12} />
                <span>参数设置</span>
              </Button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              {hasOverrides && (
                <Button variant="ghost" size="xs" pill onClick={onResetOverrides}>
                  <RotateCcw size={12} />
                  <span>还原</span>
                </Button>
              )}
              {isRefining && onCancelAIRefine && (
                <Button
                  variant="outline"
                  size="xs"
                  pill
                  onClick={onCancelAIRefine}
                >
                  <X size={12} aria-hidden="true" />
                  <span>取消精炼</span>
                </Button>
              )}
              <Button
                variant="solid"
                size="xs"
                pill
                disabled={isRefining || refineDisabled}
                onClick={onRunAIRefine}
              >
                {isRefining ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Sparkles size={12} aria-hidden="true" />}
                <span>{isRefining ? "精炼中…" : "AI 精炼"}</span>
              </Button>
            </div>
          </div>

          {/* Search & Quick Filter Bar */}
          <div
            style={{
              padding: "0.5rem 1.1rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.5rem",
            }}
          >
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.25rem 0.6rem",
                borderRadius: "9999px",
                backgroundColor: "var(--bg-card)",
                border: "1px solid var(--border-subtle)",
                flex: "1 1 190px",
                maxWidth: "280px",
              }}
            >
              <Search size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="搜索簇 ID、名称、域名或标题"
                placeholder="搜索簇 ID、名称、域名或标题…"
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--text-main)",
                  fontSize: "0.73rem",
                  width: "100%",
                  outline: "none",
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                  aria-label="清空搜索"
                  title="清空搜索"
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    padding: 0,
                    display: "inline-flex",
                  }}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.3rem" }}>
              {(
                [
                  { key: "all", label: "全部" },
                  { key: "ai", label: `AI (${refineNames.size})` },
                  { key: "manual", label: `手动 (${manualNames.size})` },
                  { key: "excluded", label: `已排除 (${excludedClusterIds.length})` },
                  { key: "tail", label: "长尾" },
                ] as const
              ).map((chip) => {
                const active = filterMode === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilterMode(chip.key)}
                    style={{
                      padding: "2px 8px",
                      borderRadius: "9999px",
                      fontSize: "0.68rem",
                      border: "1px solid",
                      borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                      backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
                      color: active ? "var(--accent-text)" : "var(--text-muted)",
                      fontWeight: active ? 600 : 400,
                      cursor: "pointer",
                    }}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cluster List */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "0.85rem 1.1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.45rem",
            }}
          >
            {filtered.length === 0 ? (
              <div
                style={{
                  padding: "2rem 1rem",
                  textAlign: "center",
                  fontSize: "0.78rem",
                  color: "var(--text-muted)",
                }}
              >
                没有匹配的微簇
              </div>
            ) : (
              filtered.map((clu) => {
                const isExpanded = Boolean(expandedIds[clu.id]);
                const isExcluded = excludedClusterIds.includes(clu.id);
                const manualName = manualNames.get(clu.id);
                const aiName = refineNames.get(clu.id);
                const displayName = manualName ?? aiName ?? clu.labelHint;
                const isEditingThis = editingClusterId === clu.id;
                const clusterTabs = isExpanded
                  ? clu.tabIds
                      .map((tid) => tabById.get(String(tid)))
                      .filter((t): t is SideberyTab => Boolean(t))
                  : [];

                return (
                  <div
                    key={clu.id}
                    role={isEditingThis ? undefined : "button"}
                    tabIndex={isEditingThis ? undefined : 0}
                    aria-expanded={isEditingThis ? undefined : isExpanded}
                    aria-label={isEditingThis ? undefined : `微簇 ${clu.id} ${displayName}`}
                    onClick={() => {
                      if (isEditingThis) return;
                      setExpandedIds((prev) => ({ ...prev, [clu.id]: !prev[clu.id] }));
                    }}
                    onKeyDown={(e) => {
                      if (isEditingThis) return;
                      if (shouldHandleRowKeyActivation(e)) {
                        e.preventDefault();
                        setExpandedIds((prev) => ({ ...prev, [clu.id]: !prev[clu.id] }));
                      }
                    }}
                    style={{
                      padding: "0.55rem 0.75rem",
                      borderRadius: "0.6rem",
                      backgroundColor: "var(--bg-surface)",
                      border: `1px solid ${isExpanded ? "var(--accent-border)" : "var(--border-subtle)"}`,
                      opacity: isExcluded ? 0.52 : 1,
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.25rem",
                      flexShrink: 0,
                      cursor: isEditingThis ? "default" : "pointer",
                      transition: "border-color 0.12s ease, opacity 0.12s ease",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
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
                        <ChevronDown
                          size={14}
                          aria-hidden="true"
                          style={{
                            color: "var(--text-muted)",
                            flexShrink: 0,
                            transform: isExpanded ? "rotate(0deg)" : "rotate(-90deg)",
                            transition: "transform 0.15s ease",
                          }}
                        />
                        <span
                          style={{
                            fontFamily: "monospace",
                            fontSize: "0.68rem",
                            padding: "1px 5px",
                            borderRadius: "4px",
                            backgroundColor: "var(--accent-subtle)",
                            color: "var(--accent-text)",
                            fontWeight: 600,
                            flexShrink: 0,
                          }}
                        >
                          {clu.id}
                        </span>
                        {isEditingThis ? (
                          <input
                            type="text"
                            autoFocus
                            aria-label="簇名称"
                            value={editingClusterName}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setEditingClusterName(e.target.value)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === "Enter") commitRename(clu.id);
                              else if (e.key === "Escape") setEditingClusterId(null);
                            }}
                            onBlur={() => commitRename(clu.id)}
                            style={{
                              flex: 1,
                              minWidth: "120px",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              border: "1px solid var(--accent-border)",
                              backgroundColor: "var(--bg-card)",
                              color: "var(--text-main)",
                              fontSize: "0.78rem",
                              outline: "none",
                            }}
                          />
                        ) : (
                          <span
                            style={{
                              fontSize: "0.8rem",
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              textDecoration: isExcluded ? "line-through" : "none",
                            }}
                            title={displayName}
                          >
                            {displayName}
                          </span>
                        )}
                        {!isEditingThis && manualName && (
                          <Badge variant="subtle" size="sm" style={{ fontSize: "0.62rem", flexShrink: 0 }}>
                            手动
                          </Badge>
                        )}
                        {!isEditingThis && !manualName && aiName && (
                          <Badge
                            variant="subtle"
                            size="sm"
                            style={{
                              fontSize: "0.62rem",
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--accent-text)",
                              flexShrink: 0,
                            }}
                          >
                            AI
                          </Badge>
                        )}
                        {!isEditingThis && isExcluded && (
                          <Badge variant="outline" size="sm" style={{ fontSize: "0.62rem", flexShrink: 0 }}>
                            已排除
                          </Badge>
                        )}
                      </div>

                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}
                      >
                        <Button
                          variant="ghost"
                          size="xs"
                          title="重命名微簇"
                          aria-label={`重命名微簇 ${clu.id}`}
                          onClick={() => {
                            setEditingClusterId(clu.id);
                            setEditingClusterName(displayName);
                          }}
                          style={{ width: 24, height: 24, padding: 0, color: "var(--text-muted)" }}
                        >
                          <Edit3 size={12} aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          title={isExcluded ? "恢复纳入整理" : "排除出本次整理"}
                          aria-label={isExcluded ? `恢复微簇 ${clu.id}` : `排除微簇 ${clu.id}`}
                          onClick={() => onToggleExcludeCluster(clu.id)}
                          style={{
                            width: 24,
                            height: 24,
                            padding: 0,
                            color: isExcluded ? "var(--accent)" : "var(--text-muted)",
                          }}
                        >
                          {isExcluded ? <RotateCcw size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
                        </Button>
                        <Badge variant="outline" size="sm" style={{ fontSize: "0.65rem" }}>
                          {clu.tabCount} 标签
                        </Badge>
                      </div>
                    </div>

                    {!isExpanded && clu.sampleTitles.length > 0 && (
                      <div
                        style={{
                          fontSize: "0.7rem",
                          color: "var(--text-muted)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          paddingLeft: "1.2rem",
                        }}
                      >
                        {clu.sampleTitles.join(" · ")}
                      </div>
                    )}

                    {isExpanded && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          marginTop: "0.35rem",
                          paddingTop: "0.45rem",
                          borderTop: "1px solid var(--border-subtle)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.3rem",
                          maxHeight: "240px",
                          overflowY: "auto",
                          cursor: "default",
                        }}
                      >
                        {clusterTabs.length === 0 ? (
                          <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", padding: "0.25rem 0" }}>
                            未找到匹配的标签页
                          </div>
                        ) : (
                          clusterTabs.map((tab, idx) => (
                            <div
                              key={`${tab.id}_${idx}`}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.5rem",
                                padding: "0.35rem 0.5rem",
                                borderRadius: "0.45rem",
                                backgroundColor: "var(--bg-card)",
                                border: "1px solid var(--border-subtle)",
                              }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontSize: "0.75rem",
                                    fontWeight: 500,
                                    color: "var(--text-main)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {tab.title || "(无标题)"}
                                </div>
                                <div
                                  style={{
                                    fontSize: "0.67rem",
                                    color: "var(--text-muted)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {tab.url}
                                </div>
                              </div>
                              <Button
                                size="xs"
                                variant="ghost"
                                title="在浏览器中打开"
                                aria-label={`在浏览器中打开 ${tab.title || tab.url}`}
                                onClick={() => window.open(tab.url, "_blank", "noopener,noreferrer")}
                                style={{ padding: "0.2rem", height: "22px", flexShrink: 0 }}
                              >
                                <ExternalLink size={12} aria-hidden="true" />
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
