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

/**
 * A11Y(8): roving tabindex resolution. The active row is the single row in the
 * tab order; if it was filtered/collapsed away, fall back to the first row.
 */
export function resolveActiveRowId(
  items: FlatTreeItem[],
  activeId: string | null
): string | null {
  if (items.length === 0) return null;
  if (activeId && items.some((item) => item.node.id === activeId)) return activeId;
  return items[0].node.id;
}

export interface TreeKeyAction {
  nextActiveId?: string;
  expandId?: string;
  collapseId?: string;
}

/**
 * WAI-ARIA TreeView keyboard navigation over the flattened visible rows.
 * Returns null when the key has no effect (e.g. ArrowUp on the first row).
 */
export function getTreeKeyNavigation(
  items: FlatTreeItem[],
  currentId: string,
  key: string
): TreeKeyAction | null {
  const index = items.findIndex((item) => item.node.id === currentId);
  if (index === -1) return null;
  const current = items[index];

  switch (key) {
    case "ArrowDown":
      return index + 1 < items.length ? { nextActiveId: items[index + 1].node.id } : null;
    case "ArrowUp":
      return index > 0 ? { nextActiveId: items[index - 1].node.id } : null;
    case "Home":
      return { nextActiveId: items[0].node.id };
    case "End":
      return { nextActiveId: items[items.length - 1].node.id };
    case "ArrowRight": {
      if (!current.hasChildren) return null;
      if (!current.isExpanded) return { expandId: currentId };
      const next = items[index + 1];
      return next && next.depth === current.depth + 1
        ? { nextActiveId: next.node.id }
        : null;
    }
    case "ArrowLeft": {
      if (current.hasChildren && current.isExpanded) return { collapseId: currentId };
      if (current.depth === 0) return null;
      for (let i = index - 1; i >= 0; i--) {
        if (items[i].depth === current.depth - 1) {
          return { nextActiveId: items[i].node.id };
        }
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Returns the scrollTop needed to reveal a row in the virtual window, or null
 * when the row is already visible.
 */
export function getRowScrollTopToReveal(
  index: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number
): number | null {
  if (index < 0) return null;
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return Math.max(0, bottom - viewportHeight);
  return null;
}
