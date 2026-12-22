import type { SideberyTab, TabTreeNode } from "@/types/sidebery";

/** Shared tab title/url search predicate for diff tree views. */
export function matchesTreeTab(
  tab: Pick<SideberyTab, "title" | "url">,
  query: string
): boolean {
  if (!query) return true;
  const lower = query.toLowerCase();
  return (
    (tab.title || "").toLowerCase().includes(lower) ||
    (tab.url || "").toLowerCase().includes(lower)
  );
}

/**
 * PFM(18): precompute the set of node ids that match the query or have a
 * matching descendant in one traversal. Tree levels then filter by set lookup
 * instead of recursively re-scanning every subtree.
 */
export function collectTreeSearchMatchIds(
  nodes: TabTreeNode[],
  query: string
): Set<string> | null {
  const q = query.trim();
  if (!q) return null;
  const matchIds = new Set<string>();

  const walk = (list: TabTreeNode[]): boolean => {
    let hasMatch = false;
    for (const node of list) {
      const childHasMatch = walk(node.children || []);
      const selfMatch = matchesTreeTab(node.tab, q);
      if (selfMatch || childHasMatch) {
        matchIds.add(node.id);
        hasMatch = true;
      }
    }
    return hasMatch;
  };

  walk(nodes);
  return matchIds;
}

export function filterTreeByMatchIds(
  nodes: TabTreeNode[],
  matchIds: ReadonlySet<string> | null
): TabTreeNode[] {
  if (!matchIds) return nodes;
  return nodes.filter((node) => matchIds.has(node.id));
}

export interface DiffTreeLayout {
  gridTemplateColumns: string;
  gridTemplateRows?: string;
  stacked: boolean;
}

/** UI(3): stack before/after trees in one column on narrow screens. */
export function getDiffTreeLayout(isNarrow: boolean): DiffTreeLayout {
  if (isNarrow) {
    return {
      gridTemplateColumns: "minmax(0, 1fr)",
      gridTemplateRows: "minmax(0, 1fr) minmax(0, 1fr)",
      stacked: true,
    };
  }
  return {
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
    stacked: false,
  };
}

/** Stable masonry height estimator for a changed/new group card. */
export function estimateChangesGroupHeight(group: TabTreeNode): number {
  return 44 + Math.min((group.children?.length || 0) * 24, 260);
}
