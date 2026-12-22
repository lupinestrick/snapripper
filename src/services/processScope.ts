import type { ProcessScope } from "@/store/useConfigStore";
import type { SideberySnapshot } from "@/types/sidebery";

export interface ResolvedProcessScope {
  processScope: ProcessScope;
  selectedPanelIds: string[];
  currentActivePanelId: string | null;
  panelIds: string[];
  isEmpty: boolean;
}

export function getSnapshotPanelIds(
  snapshot: SideberySnapshot | null | undefined
): string[] {
  if (!snapshot) return [];
  const ids = new Set<string>();
  for (const id of Object.keys(snapshot.panels || {})) ids.add(id);
  for (const win of Object.values(snapshot.windows || {})) {
    for (const tab of win.tabs || []) ids.add(tab.panelId || "main");
  }
  return Array.from(ids);
}

/**
 * Resolve the process scope once for both display and execution. Stale panel
 * ids are filtered against the current snapshot and empty scopes stay empty
 * instead of falling back to all panels or the first panel.
 */
export function resolveProcessScope(input: {
  processScope: ProcessScope;
  selectedPanelIds: string[];
  activePanelId: string | null | undefined;
  availablePanelIds: string[];
}): ResolvedProcessScope {
  const available = new Set(input.availablePanelIds);
  const selectedPanelIds = Array.from(
    new Set(input.selectedPanelIds.filter((id) => available.has(id)))
  );
  const currentActivePanelId =
    input.activePanelId && available.has(input.activePanelId)
      ? input.activePanelId
      : null;

  if (input.processScope === "selected") {
    return {
      processScope: "selected",
      selectedPanelIds,
      currentActivePanelId: null,
      panelIds: selectedPanelIds,
      isEmpty: selectedPanelIds.length === 0,
    };
  }
  if (input.processScope === "current") {
    return {
      processScope: "current",
      selectedPanelIds,
      currentActivePanelId,
      panelIds: currentActivePanelId ? [currentActivePanelId] : [],
      isEmpty: !currentActivePanelId,
    };
  }
  return {
    processScope: "all",
    selectedPanelIds,
    currentActivePanelId: null,
    panelIds: [...input.availablePanelIds],
    isEmpty: input.availablePanelIds.length === 0,
  };
}

export function buildProcessScopeKey(scope: ResolvedProcessScope): string {
  return JSON.stringify([scope.processScope, [...scope.panelIds].sort()]);
}
