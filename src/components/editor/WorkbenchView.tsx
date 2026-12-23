"use client";

import React, { useCallback, useMemo, useState, useEffect } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore, resolveEffectiveWorkbenchPanelLayout } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { filterTreeWithMatchCount } from "@/services/treeOperations";
import { buildWorkbenchRulePredicate } from "@/services/ruleEngine";
import { SearchFilter } from "./SearchFilter";
import { TabTreeView } from "./TabTreeView";
import { BatchBar } from "./BatchBar";
import { WorkbenchSettingsModal } from "./WorkbenchSettingsModal";
import { WorkbenchPrototype } from "./prototype/WorkbenchPrototype";
import { HorizontalStrip } from "@/components/ui/horizontal-strip";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { LayoutList } from "lucide-react";

export function WorkbenchView({ isActive = true }: { isActive?: boolean }) {
  const {
    rawSnapshot,
    rootNodes,
    panelFilter,
    setActivePanelId,
    searchQuery,
    containerFilter,
    onlyDuplicates,
    onlyPinned,
    ruleFilter,
    onlyUnmatchedByRules,
    aiTabTags,
    aiTagFilter,
    duplicateUrls,
  } = useSnapshotStore();
  const { uiSettings, sidebarCollapsed, rulesSettings, exemptPinned, exemptInternalPages } = useConfigStore();
  const [isNarrow, setIsNarrow] = useState(false);
  // The settings dialog is owned here so it stays open while the style is switched inside it.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const workbenchStyle = uiSettings?.workbenchStyle || "classic";
  const isClassic = workbenchStyle === "classic";

  useEffect(() => {
    const check = () => setIsNarrow(window.innerWidth < 900);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  const panelLayout = resolveEffectiveWorkbenchPanelLayout(
    uiSettings?.workbenchPanelLayout,
    sidebarCollapsed
  );

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );

  const rulePredicate = useMemo(
    () =>
      buildWorkbenchRulePredicate(rulesSettings.rules, {
        ruleId: ruleFilter,
        onlyUnmatched: onlyUnmatchedByRules,
        eligibility: { exemptPinned, exemptInternalPages },
      }),
    [rulesSettings.rules, ruleFilter, onlyUnmatchedByRules, exemptPinned, exemptInternalPages]
  );

  const combinedPredicate = useMemo(() => {
    if (!rulePredicate && !aiTagFilter) return undefined;
    return (t: import("@/types/sidebery").SideberyTab) =>
      (!rulePredicate || rulePredicate(t)) &&
      (!aiTagFilter || (aiTabTags[String(t.id)] || []).includes(aiTagFilter));
  }, [rulePredicate, aiTagFilter, aiTabTags]);

  const filteredResult = useMemo(
    () =>
      rawSnapshot
        ? filterTreeWithMatchCount(rootNodes, searchQuery, {
            panelId: panelFilter || undefined,
            containerId: containerFilter || undefined,
            showOnlyDuplicates: onlyDuplicates,
            duplicateUrls,
            showOnlyPinned: onlyPinned,
            tabPredicate: combinedPredicate,
          })
        : { tree: [], matchCount: 0, forcedExpandedIds: new Set<string>() },
    [rawSnapshot, rootNodes, searchQuery, panelFilter, containerFilter, onlyDuplicates, onlyPinned, duplicateUrls, combinedPredicate]
  );
  const filteredTree = filteredResult.tree;
  const matchCount = filteredResult.matchCount;
  // Panel switching alone should allow normal manual collapse/expand; only content filters auto-expand.
  const hasActiveTreeFilters = Boolean(
    searchQuery.trim() ||
      containerFilter ||
      onlyDuplicates ||
      onlyPinned ||
      ruleFilter ||
      onlyUnmatchedByRules ||
      aiTagFilter
  );

  const panelEntries = useMemo(() => {
    if (!rawSnapshot?.panels) return [];
    const counts = new Map<string, number>();
    for (const t of allTabs) {
      const pId = t.panelId || "main";
      counts.set(pId, (counts.get(pId) || 0) + 1);
    }

    const list = Object.values(rawSnapshot.panels).map((p: any) => ({
      id: p.id,
      name: p.name || p.id,
      count: counts.get(p.id) || 0,
    }));

    return uiSettings?.hideEmptyPanels
      ? list.filter((p) => p.count > 0)
      : list;
  }, [rawSnapshot?.panels, allTabs, uiSettings?.hideEmptyPanels]);

  const showPanelBar = Boolean(
    rawSnapshot &&
      panelEntries.length > 0 &&
      panelLayout !== "dropdown" &&
      panelLayout !== "sidebar"
  );
  const renderHorizontal = panelLayout === "horizontal" || isNarrow;

  const classicView = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        overflow: "hidden",
      }}
    >
      {/* Unified Top Navbar for Workbench (Search + Filters + Actions) */}
      {rawSnapshot ? (
        <SearchFilter
          isActive={isActive}
          allTabs={allTabs}
          matchCount={matchCount}
          onOpenSettings={openSettings}
        />
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0.55rem 1.25rem",
            minHeight: "50px",
            backgroundColor: "var(--bg-surface)",
            borderBottom: "1px solid var(--border-subtle)",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
            <SidebarDrawerTrigger />
            <h1 style={{ fontSize: "1.05rem", fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>
              工作台
            </h1>
          </div>
        </div>
      )}

      {/* Body: Panel Rail (Vertical Left or Horizontal Top) + Tab Tree */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: renderHorizontal ? "column" : "row",
          minHeight: 0,
          width: "100%",
          overflow: "hidden",
        }}
      >
        {/* Panel Rail: Horizontal Park UI Strip OR Vertical Left Sidebar */}
        {showPanelBar &&
          (renderHorizontal ? (
            <HorizontalStrip
              ariaLabel="面板横向导航栏"
              activeKey={panelFilter || "__all__"}
              itemCount={panelEntries.length}
              leading={
                <button
                  type="button"
                  className="sr-hstrip-item"
                  data-active={!panelFilter ? "true" : "false"}
                  aria-pressed={!panelFilter}
                  onClick={() => setActivePanelId(null)}
                >
                  <span>全部</span>
                  <span className="sr-hstrip-count">{allTabs.length}</span>
                </button>
              }
            >
              {panelEntries.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="sr-hstrip-item"
                  data-active={panelFilter === p.id ? "true" : "false"}
                  aria-pressed={panelFilter === p.id}
                  onClick={() => setActivePanelId(p.id)}
                  title={p.name}
                >
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: "160px",
                    }}
                  >
                    {p.name}
                  </span>
                  <span className="sr-hstrip-count">{p.count}</span>
                </button>
              ))}
            </HorizontalStrip>
          ) : (
            <aside
              style={{
                width: "184px",
                flexShrink: 0,
                borderRight: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                flexDirection: "column",
                overflowY: "auto",
                padding: "0.55rem 0.45rem",
                gap: "0.15rem",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  fontSize: "0.68rem",
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  padding: "0.2rem 0.5rem 0.35rem 0.5rem",
                  letterSpacing: "0.02em",
                }}
              >
                <LayoutList size={12} />
                <span>面板</span>
              </div>

              <PanelRailItem
                label="全部"
                count={allTabs.length}
                active={!panelFilter}
                compact={false}
                onClick={() => setActivePanelId(null)}
              />

              {panelEntries.map((p) => (
                <PanelRailItem
                  key={p.id}
                  label={p.name}
                  count={p.count}
                  active={panelFilter === p.id}
                  compact={false}
                  onClick={() => setActivePanelId(p.id)}
                />
              ))}
            </aside>
          ))}

        {/* Main Canvas: Scrollable Tree + Floating BatchBar */}
        <div
          style={{
            flex: 1,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <TabTreeView
            filteredTree={filteredTree}
            forcedExpandedIds={hasActiveTreeFilters ? filteredResult.forcedExpandedIds : undefined}
          />
          <BatchBar />
        </div>
      </div>
    </div>
  );

  return (
    <>
      {isClassic ? (
        classicView
      ) : (
        <WorkbenchPrototype style={workbenchStyle} isActive={isActive} openSettings={openSettings} />
      )}
      <WorkbenchSettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}

function PanelRailItem({
  label,
  count,
  active,
  compact,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  compact: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={label}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.4rem",
        padding: compact ? "0.22rem 0.65rem" : "0.38rem 0.55rem",
        borderRadius: compact ? "9999px" : "0.45rem",
        border: "1px solid",
        borderColor: active ? "var(--accent-border)" : "transparent",
        backgroundColor: active ? "var(--accent-subtle)" : "transparent",
        color: active ? "var(--accent-text)" : "var(--text-main)",
        fontSize: "0.75rem",
        fontWeight: active ? 600 : 400,
        cursor: "pointer",
        textAlign: "left",
        whiteSpace: "nowrap",
        flexShrink: 0,
        width: compact ? "auto" : "100%",
        transition: "background-color 0.12s ease",
      }}
    >
      <span
        style={{
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          minWidth: 0,
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontSize: "0.66rem",
          color: active ? "var(--accent-text)" : "var(--text-muted)",
          flexShrink: 0,
        }}
      >
        {count}
      </span>
    </button>
  );
}
