import type { SideberyTab } from "@/types/sidebery";

/** Index tabs once by string id so render paths can look tabs up in O(1). */
export function indexTabsById(tabs: SideberyTab[]): Map<string, SideberyTab> {
  const map = new Map<string, SideberyTab>();
  for (const tab of tabs) {
    map.set(String(tab.id), tab);
  }
  return map;
}

/** Resolve tabs for the given ids in request order, skipping ids not in the index. */
export function selectTabsByIds(
  index: ReadonlyMap<string, SideberyTab>,
  ids: Array<string | number>
): SideberyTab[] {
  const result: SideberyTab[] = [];
  for (const id of ids) {
    const tab = index.get(String(id));
    if (tab) result.push(tab);
  }
  return result;
}
