import type { PanelDiffResult, TabTreeNode } from "@/types/sidebery";

/**
 * COR(89): ids that existed before processing. The app generates `group_*`
 * ids for every group, so an id prefix cannot tell new groups from existing
 * ones after an export/import round trip.
 */
export function collectOriginalIds(panelDiffs: readonly PanelDiffResult[]): Set<string> {
  const ids = new Set<string>();
  for (const panel of panelDiffs) {
    for (const tab of panel.beforeTabs) {
      ids.add(String(tab.id));
    }
  }
  return ids;
}

/** A group is newly added only when its id did not exist before processing. */
export function isNewlyAddedGroupNode(
  node: Pick<TabTreeNode, "id" | "isGroup">,
  isBefore: boolean,
  originalIds: ReadonlySet<string>
): boolean {
  return !isBefore && Boolean(node.isGroup) && !originalIds.has(String(node.id));
}
