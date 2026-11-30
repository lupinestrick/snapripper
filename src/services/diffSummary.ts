import { PanelDiffResult } from "@/types/sidebery";

/** Count changed entities once, rather than counting both ends of a move. */
export function summarizeDiff(panelDiffs: PanelDiffResult[]) {
  const before = new Map(panelDiffs.flatMap(p => p.beforeTabs.map(t => [String(t.id), t] as const)));
  const after = new Map(panelDiffs.flatMap(p => p.afterTabs.map(t => [String(t.id), t] as const)));
  let added = 0, removed = 0, moved = 0, reparented = 0;
  for (const [id, tab] of after) {
    const old = before.get(id);
    if (!old) added++;
    else if (old.panelId !== tab.panelId) moved++;
    else if (String(old.parentId) !== String(tab.parentId) || (old.lvl ?? 0) !== (tab.lvl ?? 0)) reparented++;
  }
  for (const id of before.keys()) if (!after.has(id)) removed++;
  return { added, removed, moved, reparented, total: added + removed + moved + reparented };
}