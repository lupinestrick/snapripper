"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  ClusterCompressionReport,
  ReorganizationScheme,
  ReorganizationCategory,
  TabMicroCluster,
} from "@/types/ai";
import { computeSchemeCoverage } from "@/services/aiArchitectEngine";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  X,
  Plus,
  Trash2,
  GripVertical,
  LayoutGrid,
  ArrowRight,
  Check,
  Inbox,
} from "lucide-react";

interface BlueprintCanvasModalProps {
  isOpen: boolean;
  scheme: ReorganizationScheme | null;
  clusterReport?: ClusterCompressionReport;
  onClose: () => void;
  onSave: (updatedScheme: ReorganizationScheme) => void;
  onApply: (updatedScheme: ReorganizationScheme) => void;
}

const PALETTE = [
  "#3b82f6",
  "#ec4899",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#06b6d4",
  "#6366f1",
  "#f97316",
];

export function BlueprintCanvasModal({
  isOpen,
  scheme,
  clusterReport,
  onClose,
  onSave,
  onApply,
}: BlueprintCanvasModalProps) {
  const [draft, setDraft] = useState<ReorganizationScheme | null>(null);
  const [draggingClusterId, setDraggingClusterId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null); // "unassigned" | `cat_${idx}`
  const [cardPositions, setCardPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [activeCardDrag, setActiveCardDrag] = useState<{
    key: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const GRID_SIZE = 20;
  const CARD_WIDTH = 220;
  const snapToGrid = (val: number) => Math.max(0, Math.round(val / GRID_SIZE) * GRID_SIZE);

  useEffect(() => {
    if (isOpen && scheme) {
      const cloned: ReorganizationScheme = JSON.parse(JSON.stringify(scheme));
      setDraft(cloned);

      // Compute initial top-to-bottom column-packed positions snapped to 20px grid
      const maxColHeight = typeof window !== "undefined" ? Math.max(460, window.innerHeight * 0.72) : 600;
      const positions: Record<string, { x: number; y: number }> = {};
      let curX = 20;
      let curY = 20;

      const placeCard = (key: string, itemCount: number) => {
        const estHeight = Math.max(120, 60 + itemCount * 52);
        if (curY > 20 && curY + estHeight > maxColHeight) {
          curX += CARD_WIDTH + 20;
          curY = 20;
        }
        positions[key] = { x: snapToGrid(curX), y: snapToGrid(curY) };
        curY += snapToGrid(estHeight + 20);
      };

      placeCard("unassigned", cloned.excludedClusterIds?.length || 0);
      cloned.categories.forEach((cat, idx) => {
        placeCard(`cat_${idx}`, cat.clusterIds?.length || 0);
      });
      setCardPositions(positions);
    }
  }, [isOpen, scheme]);

  useEffect(() => {
    if (!activeCardDrag) return;
    const handlePointerMove = (e: PointerEvent) => {
      const dx = e.clientX - activeCardDrag.startX;
      const dy = e.clientY - activeCardDrag.startY;
      setCardPositions((prev) => ({
        ...prev,
        [activeCardDrag.key]: {
          x: Math.max(0, activeCardDrag.origX + dx),
          y: Math.max(0, activeCardDrag.origY + dy),
        },
      }));
    };
    const handlePointerUp = () => {
      setCardPositions((prev) => {
        const cur = prev[activeCardDrag.key];
        if (!cur) return prev;
        return {
          ...prev,
          [activeCardDrag.key]: {
            x: snapToGrid(cur.x),
            y: snapToGrid(cur.y),
          },
        };
      });
      setActiveCardDrag(null);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [activeCardDrag]);

  const clusterById = useMemo(() => {
    const map = new Map<string, TabMicroCluster>();
    if (clusterReport) {
      for (const c of clusterReport.clusters) {
        map.set(c.id, c);
      }
    }
    return map;
  }, [clusterReport]);

  const coverage = useMemo(() => {
    if (!draft) {
      return { totalNonExemptTabs: 0, coveredTabs: 0, coveragePct: 0, coveredClusterIds: [] as string[] };
    }
    return computeSchemeCoverage(draft, clusterReport);
  }, [draft, clusterReport]);

  const unassignedClusters = useMemo(() => {
    if (!draft || !clusterReport) return [];
    const assigned = new Set(coverage.coveredClusterIds);
    return clusterReport.clusters.filter((c) => !assigned.has(c.id));
  }, [draft, clusterReport, coverage.coveredClusterIds]);

  if (!isOpen || !draft) return null;

  const moveCluster = (clusterId: string, targetCategoryIndex: number | null) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextCategories = prev.categories.map((cat, idx) => {
        const cleaned = (cat.clusterIds || []).filter((id) => id !== clusterId);
        if (targetCategoryIndex !== null && idx === targetCategoryIndex) {
          return { ...cat, clusterIds: [...cleaned, clusterId] };
        }
        return { ...cat, clusterIds: cleaned };
      });
      const nextExcluded =
        targetCategoryIndex === null
          ? Array.from(new Set([...(prev.excludedClusterIds || []), clusterId]))
          : (prev.excludedClusterIds || []).filter((id) => id !== clusterId);

      return {
        ...prev,
        categories: nextCategories,
        excludedClusterIds: nextExcluded,
      };
    });
  };

  const handleRenameCategory = (idx: number, name: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextCategories = prev.categories.map((cat, i) =>
        i === idx ? { ...cat, name, targetPanelName: name } : cat
      );
      return { ...prev, categories: nextCategories };
    });
  };

  const handleAddCategory = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextIdx = prev.categories.length;
      const newCat: ReorganizationCategory = {
        name: `新分类 ${nextIdx + 1}`,
        color: PALETTE[nextIdx % PALETTE.length],
        clusterIds: [],
        createGroup: true,
      };
      return { ...prev, categories: [...prev.categories, newCat] };
    });
  };

  const handleDeleteCategory = (idx: number) => {
    setDraft((prev) => {
      if (!prev || prev.categories.length <= 1) return prev;
      const removedIds = prev.categories[idx]?.clusterIds || [];
      const nextCategories = prev.categories.filter((_, i) => i !== idx);
      const nextExcluded = Array.from(new Set([...(prev.excludedClusterIds || []), ...removedIds]));
      return {
        ...prev,
        categories: nextCategories,
        excludedClusterIds: nextExcluded,
      };
    });
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        <Dialog.Content
          style={{
            maxWidth: "none",
            width: "96vw",
            height: "92vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 24px 48px rgba(0, 0, 0, 0.45)",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "0.9rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "0.6rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                  color: "var(--accent)",
                  flexShrink: 0,
                }}
              >
                <LayoutGrid size={15} />
              </div>
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 700, margin: 0 }}>
                蓝图画布 · {draft.name}
              </Dialog.Title>
              {clusterReport && coverage.totalNonExemptTabs > 0 && (
                <Badge
                  variant="subtle"
                  size="sm"
                  style={{
                    fontSize: "0.7rem",
                    color: coverage.coveragePct >= 85 ? "var(--success)" : "var(--accent-text)",
                    backgroundColor:
                      coverage.coveragePct >= 85 ? "rgba(48, 164, 108, 0.14)" : "var(--accent-subtle)",
                  }}
                >
                  覆盖 {coverage.coveragePct}% ({coverage.coveredTabs}/{coverage.totalNonExemptTabs})
                </Badge>
              )}
              <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                拖拽微簇卡片跨分类调整（0 Token 本地即时生效）
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Button variant="outline" size="xs" pill onClick={handleAddCategory}>
                <Plus size={13} />
                <span>新增分类</span>
              </Button>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
                  <X size={16} />
                </Button>
              </Dialog.CloseTrigger>
            </div>
          </div>

          {/* Freeform 2D Grid-Snapping Canvas */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflow: "auto",
              backgroundColor: "var(--bg-app)",
              backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
              backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
              position: "relative",
            }}
          >
            <div
              style={{
                position: "relative",
                minWidth: `${Math.max(900, ...Object.values(cardPositions).map((p) => p.x + CARD_WIDTH + 60))}px`,
                minHeight: `${Math.max(600, ...Object.values(cardPositions).map((p) => p.y + 420))}px`,
              }}
            >
            {/* Unassigned / Excluded Pool Card */}
            <div
              onDragOver={(e) => {
                if (!draggingClusterId) return;
                e.preventDefault();
                setDragOverTarget("unassigned");
              }}
              onDragLeave={() => setDragOverTarget(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTarget(null);
                if (draggingClusterId) {
                  moveCluster(draggingClusterId, null);
                  setDraggingClusterId(null);
                }
              }}
              style={{
                position: "absolute",
                left: cardPositions["unassigned"]?.x ?? 20,
                top: cardPositions["unassigned"]?.y ?? 20,
                width: `${CARD_WIDTH}px`,
                zIndex: activeCardDrag?.key === "unassigned" ? 20 : 1,
                display: "flex",
                flexDirection: "column",
                borderRadius: "0.75rem",
                border: "1px dashed",
                borderColor:
                  dragOverTarget === "unassigned" ? "var(--accent-solid)" : "var(--border-subtle)",
                backgroundColor:
                  dragOverTarget === "unassigned" ? "var(--accent-subtle)" : "var(--bg-surface)",
                overflow: "hidden",
                boxShadow: activeCardDrag?.key === "unassigned" ? "0 12px 28px rgba(0,0,0,0.14)" : undefined,
              }}
            >
              <div
                onPointerDown={(e) => {
                  const pos = cardPositions["unassigned"] ?? { x: 20, y: 20 };
                  setActiveCardDrag({
                    key: "unassigned",
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pos.x,
                    origY: pos.y,
                  });
                }}
                style={{
                  padding: "0.65rem 0.75rem",
                  borderBottom: "1px solid var(--border-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  cursor: "grab",
                  userSelect: "none",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                  <Inbox size={13} />
                  <span>保留原位 / 未分配</span>
                </span>
                <span>{unassignedClusters.length}</span>
              </div>

              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "0.55rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.45rem",
                }}
              >
                {unassignedClusters.length === 0 ? (
                  <div
                    style={{
                      padding: "1.5rem 0.5rem",
                      textAlign: "center",
                      fontSize: "0.72rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    拖入此处可保留在原面板
                  </div>
                ) : (
                  unassignedClusters.map((c) => (
                    <div
                      key={c.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", c.id);
                        setDraggingClusterId(c.id);
                      }}
                      onDragEnd={() => {
                        setDraggingClusterId(null);
                        setDragOverTarget(null);
                      }}
                      style={{
                        padding: "0.5rem 0.6rem",
                        borderRadius: "0.55rem",
                        border: "1px solid var(--border-subtle)",
                        backgroundColor: "var(--bg-card)",
                        cursor: "grab",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            fontSize: "0.75rem",
                            fontWeight: 600,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <GripVertical size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{c.labelHint}</span>
                        </span>
                        <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", flexShrink: 0 }}>
                          {c.tabCount}
                        </span>
                      </div>
                      {c.domains.length > 0 && (
                        <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {c.domains.slice(0, 2).join(", ")}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Category Columns */}
            {draft.categories.map((cat, idx) => {
              const catClusters = (cat.clusterIds || [])
                .map((id) => clusterById.get(id))
                .filter((c): c is TabMicroCluster => Boolean(c));
              const totalCatTabs = catClusters.reduce((acc, c) => acc + c.tabCount, 0);
              const isOver = dragOverTarget === `cat_${idx}`;

              const catKey = `cat_${idx}`;
              const pos = cardPositions[catKey] ?? { x: 20 + (idx + 1) * (CARD_WIDTH + 20), y: 20 };

              return (
                <div
                  key={`${idx}_${cat.color || ""}`}
                  onDragOver={(e) => {
                    if (!draggingClusterId) return;
                    e.preventDefault();
                    setDragOverTarget(catKey);
                  }}
                  onDragLeave={() => setDragOverTarget(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverTarget(null);
                    if (draggingClusterId) {
                      moveCluster(draggingClusterId, idx);
                      setDraggingClusterId(null);
                    }
                  }}
                  style={{
                    position: "absolute",
                    left: pos.x,
                    top: pos.y,
                    width: `${CARD_WIDTH}px`,
                    zIndex: activeCardDrag?.key === catKey ? 20 : 1,
                    display: "flex",
                    flexDirection: "column",
                    borderRadius: "0.75rem",
                    border: "1px solid",
                    borderColor: isOver ? "var(--accent-solid)" : "var(--border-card)",
                    backgroundColor: isOver ? "var(--accent-subtle)" : "var(--bg-surface)",
                    boxShadow: activeCardDrag?.key === catKey ? "0 12px 28px rgba(0,0,0,0.14)" : undefined,
                    overflow: "hidden",
                    transition: activeCardDrag?.key === catKey ? "none" : "border-color 0.12s ease, background-color 0.12s ease",
                  }}
                >
                  {/* Column Header (Drag Handle) */}
                  <div
                    onPointerDown={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest("input, button")) return;
                      setActiveCardDrag({
                        key: catKey,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: pos.x,
                        origY: pos.y,
                      });
                    }}
                    style={{
                      padding: "0.6rem 0.7rem",
                      borderBottom: "1px solid var(--border-subtle)",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.4rem",
                      cursor: "grab",
                      userSelect: "none",
                    }}
                  >
                    <GripVertical size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                    <span
                      style={{
                        width: "9px",
                        height: "9px",
                        borderRadius: "50%",
                        backgroundColor: cat.color || PALETTE[idx % PALETTE.length],
                        flexShrink: 0,
                      }}
                    />
                    <input
                      type="text"
                      value={cat.name}
                      onChange={(e) => handleRenameCategory(idx, e.target.value)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        backgroundColor: "transparent",
                        border: "1px solid transparent",
                        borderRadius: "4px",
                        color: "var(--text-main)",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                        padding: "1px 4px",
                        outline: "none",
                      }}
                    />
                    <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", flexShrink: 0 }}>
                      {totalCatTabs}
                    </span>
                    {draft.categories.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(idx)}
                        title="删除分类（微簇将回到未分配）"
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "var(--text-muted)",
                          cursor: "pointer",
                          padding: "2px",
                          display: "flex",
                          alignItems: "center",
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {/* Column Cluster Cards */}
                  <div
                    style={{
                      flex: 1,
                      overflowY: "auto",
                      padding: "0.55rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.45rem",
                    }}
                  >
                    {catClusters.length === 0 ? (
                      <div
                        style={{
                          padding: "1.5rem 0.5rem",
                          textAlign: "center",
                          fontSize: "0.72rem",
                          color: "var(--text-muted)",
                        }}
                      >
                        拖拽微簇到此分类
                      </div>
                    ) : (
                      catClusters.map((c) => (
                        <div
                          key={c.id}
                          draggable
                          onDragStart={(e) => {
                            e.stopPropagation();
                            setDraggingClusterId(c.id);
                          }}
                          onDragEnd={() => {
                            setDraggingClusterId(null);
                            setDragOverTarget(null);
                          }}
                          style={{
                            padding: "0.35rem 0.5rem",
                            borderRadius: "0.45rem",
                            border: "1px solid var(--border-subtle)",
                            backgroundColor: "var(--bg-card)",
                            cursor: "grab",
                            display: "flex",
                            flexDirection: "column",
                            gap: "0.12rem",
                            fontSize: "0.72rem",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.35rem" }}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.25rem",
                                fontSize: "0.75rem",
                                fontWeight: 600,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              <GripVertical size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{c.labelHint}</span>
                            </span>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}>
                              <span style={{ fontSize: "0.68rem", color: "var(--accent-text)", fontWeight: 600 }}>
                                {c.tabCount}
                              </span>
                              <button
                                type="button"
                                onClick={() => moveCluster(c.id, null)}
                                title="移出至保留原位"
                                style={{
                                  background: "transparent",
                                  border: "none",
                                  color: "var(--text-muted)",
                                  cursor: "pointer",
                                  padding: "1px",
                                  display: "flex",
                                }}
                              >
                                <X size={11} />
                              </button>
                            </div>
                          </div>

                          {c.domains.length > 0 && (
                            <div style={{ fontSize: "0.66rem", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {c.domains.slice(0, 2).join(", ")}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              padding: "0.85rem 1.25rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
            }}
          >
            <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
              共 {draft.categories.length} 个分类 · 调整仅在当前草稿生效
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
              <Button variant="ghost" size="sm" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onSave(draft);
                  onClose();
                }}
              >
                <Check size={13} />
                <span>保存草稿</span>
              </Button>
              <Button
                variant="solid"
                size="sm"
                onClick={() => {
                  onApply(draft);
                  onClose();
                }}
              >
                <span>保存并预览 DIFF</span>
                <ArrowRight size={13} />
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
