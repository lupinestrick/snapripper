"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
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
  Sparkles,
  Maximize2,
  Minimize2,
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
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null); // "unassigned" | catKey
  const [cardPositions, setCardPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [cardKeys, setCardKeys] = useState<string[]>([]);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [autoLayout, setAutoLayout] = useState(true);
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 560,
  });
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [activePanDrag, setActivePanDrag] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const cardNodesRef = useRef<Record<string, HTMLDivElement | null>>({});
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const nextUidRef = useRef(1);
  const [activeCardDrag, setActiveCardDrag] = useState<{
    key: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const GRID_SIZE = 20;
  const CARD_WIDTH = 220;
  const CARD_GAP = 20;
  // Viewport-local height cap: keeps individual cards compact inside the fixed window
  const cardMaxHeight = Math.max(240, Math.min(420, Math.floor(canvasSize.height - 48)));
  const snapToGrid = (val: number) => Math.max(0, Math.round(val / GRID_SIZE) * GRID_SIZE);
  const snapUpToGrid = (val: number) => Math.max(GRID_SIZE, Math.ceil(val / GRID_SIZE) * GRID_SIZE);

  // Push down overlapping cards deterministically in world coordinates (unbounded 2D space)
  const resolveCollisions = useCallback(
    (
      rawPositions: Record<string, { x: number; y: number }>,
      heights: Record<string, number>,
      maxCardH: number,
      priorityKey?: string
    ): Record<string, { x: number; y: number }> => {
      const next: Record<string, { x: number; y: number }> = {};
      for (const [k, p] of Object.entries(rawPositions)) {
        next[k] = {
          x: Math.max(CARD_GAP, snapToGrid(p.x)),
          y: Math.max(CARD_GAP, snapToGrid(p.y)),
        };
      }

      // Run a bounded fixpoint pass so cascading downward pushes never leave overlapping pairs
      const totalKeys = Object.keys(next);
      for (let pass = 0; pass < totalKeys.length; pass++) {
        let moved = false;
        const keys = [...totalKeys].sort((a, b) => {
          if (next[a].y !== next[b].y) return next[a].y - next[b].y;
          if (a === priorityKey) return -1;
          if (b === priorityKey) return 1;
          return next[a].x - next[b].x;
        });

        for (let i = 0; i < keys.length; i++) {
          const kA = keys[i];
          const posA = next[kA];
          const hA = heights[kA] ?? Math.min(maxCardH, 180);
          for (let j = i + 1; j < keys.length; j++) {
            const kB = keys[j];
            const posB = next[kB];
            const horizOverlap = Math.abs(posA.x - posB.x) < CARD_WIDTH + CARD_GAP - 4;
            if (horizOverlap) {
              const minYB = posA.y + snapUpToGrid(hA + CARD_GAP);
              if (posB.y < minYB) {
                next[kB] = { ...posB, y: minYB };
                moved = true;
              }
            }
          }
        }
        if (!moved) break;
      }

      return next;
    },
    []
  );

  // Track canvas container viewport width/height dynamically
  useEffect(() => {
    if (!isOpen) return;
    const el = canvasScrollRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setCanvasSize((prev) =>
          Math.abs(prev.width - w) > 2 || Math.abs(prev.height - h) > 2
            ? { width: w, height: h }
            : prev
        );
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, draft?.id]);

  // Compute non-overlapping masonry column positions using measured heights (strictly rounding UP so cards never overlap)
  const computeMasonryPositions = useCallback(
    (
      keys: string[],
      schemeData: ReorganizationScheme,
      heights: Record<string, number>,
      viewportWidth: number,
      maxCardH: number
    ): Record<string, { x: number; y: number }> => {
      const colCount = Math.max(1, Math.floor((viewportWidth - CARD_GAP) / (CARD_WIDTH + CARD_GAP)));
      const colHeights = new Array<number>(colCount).fill(CARD_GAP);
      const positions: Record<string, { x: number; y: number }> = {};

      const place = (key: string, fallbackItems: number) => {
        let minCol = 0;
        for (let i = 1; i < colCount; i++) {
          if (colHeights[i] < colHeights[minCol]) minCol = i;
        }
        const x = snapToGrid(CARD_GAP + minCol * (CARD_WIDTH + CARD_GAP));
        const y = colHeights[minCol];
        positions[key] = { x, y };

        const estHeight = Math.min(maxCardH, Math.max(128, 72 + fallbackItems * 62));
        const h = heights[key] ?? estHeight;
        colHeights[minCol] = y + snapUpToGrid(h + CARD_GAP);
      };

      place("unassigned", schemeData.excludedClusterIds?.length || 0);
      schemeData.categories.forEach((cat, idx) => {
        const key = keys[idx] || `cat_${idx}`;
        place(key, cat.clusterIds?.length || 0);
      });

      return positions;
    },
    []
  );

  useEffect(() => {
    if (isOpen && scheme) {
      const cloned: ReorganizationScheme = JSON.parse(JSON.stringify(scheme));
      const initialKeys = cloned.categories.map(() => `cat_uid_${nextUidRef.current++}`);
      const initW = canvasScrollRef.current?.clientWidth || (typeof window !== "undefined" ? window.innerWidth * 0.9 : 920);
      const initH = canvasScrollRef.current?.clientHeight || (typeof window !== "undefined" ? window.innerHeight * 0.68 : 560);
      const initMaxH = Math.max(240, Math.min(420, Math.floor(initH - 48)));
      setDraft(cloned);
      setCardKeys(initialKeys);
      setExpandedCards({});
      setMeasuredHeights({});
      setPan({ x: 0, y: 0 });
      setZoom(1);
      setAutoLayout(true);
      setCardPositions(computeMasonryPositions(initialKeys, cloned, {}, initW, initMaxH));
    }
  }, [isOpen, scheme, computeMasonryPositions]);

  // Measure real card heights via ResizeObserver and re-pack in autoLayout mode
  useEffect(() => {
    if (!isOpen) return;
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      const updates: Record<string, number> = {};
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = el.dataset.bpCardKey;
        if (!key) continue;
        const nextH = Math.ceil(el.offsetHeight);
        if (nextH > 0 && Math.abs((measuredHeights[key] ?? 0) - nextH) > 1) {
          updates[key] = nextH;
          changed = true;
        }
      }
      if (changed) {
        setMeasuredHeights((prev) => ({ ...prev, ...updates }));
      }
    });

    for (const node of Object.values(cardNodesRef.current)) {
      if (node) ro.observe(node);
    }
    return () => ro.disconnect();
  }, [isOpen, cardKeys, draft?.categories.length, expandedCards, measuredHeights, cardMaxHeight]);

  useEffect(() => {
    if (!draft || activeCardDrag) return;
    if (autoLayout) {
      setCardPositions(
        computeMasonryPositions(cardKeys, draft, measuredHeights, canvasSize.width, cardMaxHeight)
      );
    } else {
      setCardPositions((prev) => resolveCollisions(prev, measuredHeights, cardMaxHeight));
    }
  }, [
    autoLayout,
    draft,
    cardKeys,
    measuredHeights,
    canvasSize.width,
    cardMaxHeight,
    activeCardDrag,
    computeMasonryPositions,
    resolveCollisions,
  ]);

  const setCardRef = useCallback(
    (key: string) => (node: HTMLDivElement | null) => {
      cardNodesRef.current[key] = node;
    },
    []
  );

  // Pan viewport by dragging blank canvas space
  useEffect(() => {
    if (!activePanDrag) return;
    const handlePointerMove = (e: PointerEvent) => {
      const dx = e.clientX - activePanDrag.startX;
      const dy = e.clientY - activePanDrag.startY;
      setPan({
        x: activePanDrag.origX + dx,
        y: activePanDrag.origY + dy,
      });
    };
    const handlePointerUp = () => setActivePanDrag(null);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [activePanDrag]);

  useEffect(() => {
    if (!activeCardDrag) return;
    const handlePointerMove = (e: PointerEvent) => {
      const dx = (e.clientX - activeCardDrag.startX) / zoom;
      const dy = (e.clientY - activeCardDrag.startY) / zoom;
      setCardPositions((prev) => ({
        ...prev,
        [activeCardDrag.key]: {
          x: Math.max(CARD_GAP, activeCardDrag.origX + dx),
          y: Math.max(CARD_GAP, activeCardDrag.origY + dy),
        },
      }));
    };
    const handlePointerUp = () => {
      setCardPositions((prev) =>
        resolveCollisions(prev, measuredHeights, cardMaxHeight, activeCardDrag.key)
      );
      setActiveCardDrag(null);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [activeCardDrag, cardMaxHeight, measuredHeights, resolveCollisions, zoom]);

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
    const newKey = `cat_uid_${nextUidRef.current++}`;
    setCardKeys((prev) => [...prev, newKey]);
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
    const removedKey = cardKeys[idx];
    setCardKeys((prev) => prev.filter((_, i) => i !== idx));
    if (removedKey) {
      delete cardNodesRef.current[removedKey];
    }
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

  const handleAutoArrange = () => {
    if (!draft) return;
    setAutoLayout(true);
    setPan({ x: 0, y: 0 });
    setCardPositions(
      computeMasonryPositions(cardKeys, draft, measuredHeights, canvasSize.width, cardMaxHeight)
    );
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

            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexShrink: 0 }}>
              <Button
                variant={autoLayout ? "subtle" : "outline"}
                size="xs"
                pill
                onClick={handleAutoArrange}
                title="按真实卡片高度自动防重叠重排"
              >
                <Sparkles size={13} />
                <span>一键重排</span>
              </Button>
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

          {/* Fixed Viewport + Pannable 2D World Stage */}
          <div
            ref={canvasScrollRef}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const target = e.target as HTMLElement;
              if (target.closest("[data-bp-card-key]")) return;
              setActivePanDrag({
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
              });
            }}
            onWheel={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest("[data-bp-card-key]")) return;
              setPan((prev) => ({
                x: prev.x - e.deltaX,
                y: prev.y - e.deltaY,
              }));
            }}
            style={{
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
              backgroundColor: "var(--bg-app)",
              backgroundImage: "radial-gradient(var(--border-subtle) 1px, transparent 1px)",
              backgroundSize: `${GRID_SIZE * zoom}px ${GRID_SIZE * zoom}px`,
              backgroundPosition: `${pan.x}px ${pan.y}px`,
              position: "relative",
              cursor: activePanDrag ? "grabbing" : "grab",
            }}
          >
            <div
              style={{
                position: "absolute",
                inset: 0,
                transformOrigin: "0 0",
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                pointerEvents: "none",
              }}
            >
            {/* Unassigned / Excluded Pool Card */}
            <div
              ref={setCardRef("unassigned")}
              data-bp-card-key="unassigned"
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
                maxHeight: expandedCards["unassigned"] ? undefined : `${cardMaxHeight}px`,
                pointerEvents: "auto",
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
                transition: activeCardDrag?.key === "unassigned" ? "none" : "left 180ms ease, top 180ms ease",
              }}
            >
              <div
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest("button")) return;
                  const pos = cardPositions["unassigned"] ?? { x: 20, y: 20 };
                  setAutoLayout(false);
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
                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                  <span>{unassignedClusters.length}</span>
                  {unassignedClusters.length > 4 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCards((prev) => ({ ...prev, unassigned: !prev["unassigned"] }))
                      }
                      title={expandedCards["unassigned"] ? "收起至限高滚动" : "展开全部卡片"}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "var(--text-muted)",
                        cursor: "pointer",
                        padding: "1px",
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      {expandedCards["unassigned"] ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                    </button>
                  )}
                </span>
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
              const catKey = cardKeys[idx] || `cat_${idx}`;
              const isOver = dragOverTarget === catKey;
              const isCardExpanded = Boolean(expandedCards[catKey]);
              const pos = cardPositions[catKey] ?? { x: 20 + (idx + 1) * (CARD_WIDTH + 20), y: 20 };

              return (
                <div
                  key={catKey}
                  ref={setCardRef(catKey)}
                  data-bp-card-key={catKey}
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
                    maxHeight: isCardExpanded ? undefined : `${cardMaxHeight}px`,
                    pointerEvents: "auto",
                    zIndex: activeCardDrag?.key === catKey ? 20 : 1,
                    display: "flex",
                    flexDirection: "column",
                    borderRadius: "0.75rem",
                    border: "1px solid",
                    borderColor: isOver ? "var(--accent-solid)" : "var(--border-card)",
                    backgroundColor: isOver ? "var(--accent-subtle)" : "var(--bg-surface)",
                    boxShadow: activeCardDrag?.key === catKey ? "0 12px 28px rgba(0,0,0,0.14)" : undefined,
                    overflow: "hidden",
                    transition: activeCardDrag?.key === catKey ? "none" : "left 180ms ease, top 180ms ease, border-color 0.12s ease, background-color 0.12s ease",
                  }}
                >
                  {/* Column Header (Drag Handle) */}
                  <div
                    onPointerDown={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest("input, button")) return;
                      setAutoLayout(false);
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
                    {catClusters.length > 4 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCards((prev) => ({ ...prev, [catKey]: !prev[catKey] }))
                        }
                        title={isCardExpanded ? "收起至限高滚动" : "展开全部卡片"}
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "var(--text-muted)",
                          cursor: "pointer",
                          padding: "2px",
                          flexShrink: 0,
                          display: "inline-flex",
                          alignItems: "center",
                        }}
                      >
                        {isCardExpanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                      </button>
                    )}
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

            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                position: "absolute",
                right: "14px",
                bottom: "14px",
                zIndex: 30,
                display: "flex",
                alignItems: "center",
                gap: "0.35rem",
              }}
            >
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "2px",
                  borderRadius: "9999px",
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid var(--border-subtle)",
                  boxShadow: "var(--shadow-popover)",
                  gap: "2px",
                }}
              >
                {[0.5, 0.75, 1].map((z) => {
                  const active = zoom === z;
                  return (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setZoom(z)}
                      style={{
                        padding: "0.2rem 0.5rem",
                        borderRadius: "9999px",
                        border: "none",
                        cursor: "pointer",
                        fontSize: "0.7rem",
                        fontWeight: active ? 600 : 500,
                        backgroundColor: active ? "var(--accent-subtle)" : "transparent",
                        color: active ? "var(--accent-text)" : "var(--text-muted)",
                      }}
                    >
                      {Math.round(z * 100)}%
                    </button>
                  );
                })}
              </div>

              {(pan.x !== 0 || pan.y !== 0 || zoom !== 1) && (
                <Button
                  variant="outline"
                  size="xs"
                  pill
                  onClick={() => {
                    setPan({ x: 0, y: 0 });
                    setZoom(1);
                  }}
                  title="回到画布原点并重置缩放"
                  style={{
                    backgroundColor: "var(--bg-card)",
                    boxShadow: "var(--shadow-popover)",
                  }}
                >
                  <span>视图归位</span>
                </Button>
              )}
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
