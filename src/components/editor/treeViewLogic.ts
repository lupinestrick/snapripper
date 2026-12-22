import type { TabTreeNode } from "@/types/sidebery";

export interface FlatTreeItem {
  node: TabTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

/**
 * Flatten a tree into the rows that are currently visible.
 * `forcedExpandedIds` lets search/filter results reveal the ancestor chain of
 * matches even when the user collapsed those nodes (or collapsed everything).
 */
export function flattenVisibleTree(
  nodes: TabTreeNode[],
  expandedIds: Set<string>,
  forcedExpandedIds?: ReadonlySet<string>
): FlatTreeItem[] {
  const items: FlatTreeItem[] = [];
  const walk = (list: TabTreeNode[], depth: number) => {
    for (const node of list) {
      const hasChildren = Boolean(node.children && node.children.length > 0);
      const isExpanded =
        hasChildren &&
        (expandedIds.has(node.id) || Boolean(forcedExpandedIds?.has(node.id)));
      items.push({ node, depth, hasChildren, isExpanded });
      if (isExpanded) {
        walk(node.children, depth + 1);
      }
    }
  };
  walk(nodes, 0);
  return items;
}

/**
 * Row-level keyboard shortcuts (selection, ArrowLeft/Right expand) only apply
 * when the row itself is the event target. Nested buttons, checkboxes and
 * inputs keep their native Enter/Space/arrow behaviour.
 */
export function isRowLevelKeyTarget(target: unknown, currentTarget: unknown): boolean {
  return target === currentTarget;
}
