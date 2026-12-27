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
import { WorkbenchStyleHost } from "./WorkbenchStyleHost";
import { HorizontalStrip } from "@/components/ui/horizontal-strip";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { LayoutList } from "lucide-react";
import { cn } from "@/lib/utils";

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
    <div className="flex h-full w-full flex-col overflow-hidden">
      {/* Unified Top Navbar for Workbench (Search + Filters + Actions) */}
      {rawSnapshot ? (
        <SearchFilter
          isActive={isActive}
          allTabs={allTabs}
          matchCount={matchCount}
          onOpenSettings={openSettings}
        />
      ) : (
        <div className="flex min-h-[50px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.55rem]">
          <div className="flex items-center gap-[0.45rem]">
            <SidebarDrawerTrigger />
            <h1 className="m-0 text-[1.05rem] font-bold tracking-[-0.02em]">
              工作台
            </h1>
          </div>
        </div>
      )}

      {/* Body: Panel Rail (Vertical Left or Horizontal Top) + Tab Tree */}
      <div
        className={cn(
          "flex min-h-0 w-full flex-1 overflow-hidden",
          renderHorizontal ? "flex-col" : "flex-row"
        )}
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
                  <span className="max-w-[160px] overflow-hidden text-ellipsis">
                    {p.name}
                  </span>
                  <span className="sr-hstrip-count">{p.count}</span>
                </button>
              ))}
            </HorizontalStrip>
          ) : (
            <aside className="flex w-[184px] shrink-0 flex-col gap-[0.15rem] overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.45rem] py-[0.55rem]">
              <div className="flex items-center gap-[0.35rem] px-2 pb-[0.35rem] pt-[0.2rem] text-[0.68rem] font-semibold tracking-[0.02em] text-muted-foreground">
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
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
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
        <WorkbenchStyleHost style={workbenchStyle} isActive={isActive} openSettings={openSettings} />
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
      className={cn(
        "flex shrink-0 cursor-pointer items-center justify-between gap-[0.4rem] whitespace-nowrap border text-left text-[0.75rem] transition-colors duration-150",
        compact ? "w-auto rounded-full px-[0.65rem] py-[0.22rem]" : "w-full rounded-[0.45rem] px-[0.55rem] py-[0.38rem]",
        active
          ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
          : "border-transparent bg-transparent font-normal text-foreground"
      )}
    >
      <span className="min-w-0 truncate">
        {label}
      </span>
      <span
        className={cn(
          "shrink-0 text-[0.66rem]",
          active ? "text-accent-foreground" : "text-muted-foreground"
        )}
      >
        {count}
      </span>
    </button>
  );
}
