import { SideberyTab, TabTreeNode, SideberyPanel, SideberyContainer } from "@/types/sidebery";
import { cleanUrlForAI, isExemptUrl } from "@/utils/urlHelper";
import { createIdAllocator } from "@/utils/idAllocator";
import { isGroupTab } from "./snapshotParser";

/**
 * Canonical URL form used by every duplicate-detection entry point:
 * strips `#hash`, lowercases http(s) hostname without leading `www.`, and trims
 * non-root trailing `/`. Query parameters are preserved verbatim so search
 * result pages (`?s=...`) never collide.
 */
export function normalizeUrlForDedup(url: string | undefined | null): string {
  const withoutHash = (url || "").replace(/#.*$/, "").trim();
  if (!withoutHash) return "";
  try {
    const parsed = new URL(withoutHash);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
        parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
      }
      const serialized = parsed.toString();
      if (parsed.pathname === "/" && !parsed.search) {
        return serialized.replace(/\/$/, "");
      }
      return serialized;
    }
    return withoutHash;
  } catch {
    return withoutHash;
  }
}

/** Shared dedup key combining normalized URL with optional container isolation. */
export function getTabDedupKey(
  tab: Pick<SideberyTab, "url" | "containerId">,
  respectContainer = true
): string {
  const normalized = normalizeUrlForDedup(tab.url);
  if (!normalized) return "";
  if (respectContainer && tab.containerId) {
    return `${tab.containerId}\0${normalized}`;
  }
  return normalized;
}

/** Shared membership test matching `getDuplicateUrlSet` keys. */
export function isTabInDuplicateSet(
  tab: Pick<SideberyTab, "url" | "containerId" | "pinned"> & Partial<Pick<SideberyTab, "isGroup">>,
  duplicateUrls: ReadonlySet<string>,
  respectContainer = true
): boolean {
  if (!isDeduplicableTab(tab)) return false;
  const key = getTabDedupKey(tab, respectContainer);
  return Boolean(key && duplicateUrls.has(key));
}

/** Single source of truth for whether a tab may be deduplicated at all. */
export function isDeduplicableTab(
  tab: Pick<SideberyTab, "url" | "pinned"> & Partial<Pick<SideberyTab, "isGroup">>
): boolean {
  if (tab.pinned) return false;
  if (tab.isGroup || isGroupTab(tab)) return false;
  const normalized = normalizeUrlForDedup(tab.url);
  if (!normalized) return false;
  return !isExemptUrl(normalized, tab.pinned);
}

function collectTreeIds(nodes: TabTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: TabTreeNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      if (node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return ids;
}

const SYNTHETIC_HEADER_PREFIXES = [
  "group_",
  "cat_header_",
  "cat_uncat_",
  "cat_rule_",
  "cat_cluster_",
] as const;

/** Identify synthetic group/category header IDs regardless of which engine created them. */
export function isSyntheticHeaderId(id: string | number | undefined): boolean {
  if (id === undefined || id === null) return false;
  const s = String(id);
  return SYNTHETIC_HEADER_PREFIXES.some((prefix) => s.startsWith(prefix));
}

/** Identify synthetic group/category header tabs across Diff & Merge reports. */
export function isSyntheticHeaderTab(
  tab: Pick<SideberyTab, "id" | "isGroup" | "url">
): boolean {
  if (tab.isGroup) return true;
  if (isSyntheticHeaderId(tab.id)) return true;
  const url = tab.url || "";
  return (
    url.includes("/sidebery/group.html") ||
    url.startsWith("about:blank#category=") ||
    url.startsWith("about:blank#cluster=") ||
    url.startsWith("group:")
  );
}

function reparentSubtree(
  node: TabTreeNode,
  panelId: string,
  parentId: string | number,
  depth: number
): TabTreeNode {
  return {
    ...node,
    depth,
    tab: {
      ...node.tab,
      panelId,
      parentId,
      lvl: depth,
    },
    children: (node.children || []).map((child) =>
      reparentSubtree(child, panelId, node.id, depth + 1)
    ),
  };
}

export interface TreeFilterOptions {
  containerId?: string;
  panelId?: string;
  showOnlyDuplicates?: boolean;
  duplicateUrls?: Set<string>;
  showOnlyPinned?: boolean;
  tabPredicate?: (tab: SideberyTab) => boolean;
}

/**
 * Single source of truth for "does this tab satisfy the active workbench
 * filters?". Used by both filterTree (visible subtrees) and selectAll
 * (which must only collect self-matching tabs, never ancestors kept for
 * structure).
 */
export function buildTreeFilterPredicate(
  query: string,
  options?: TreeFilterOptions
): (tab: SideberyTab) => boolean {
  const q = query.trim().toLowerCase();

  return (tab: SideberyTab): boolean => {
    if (options?.containerId && tab.containerId !== options.containerId) return false;
    if (options?.panelId && tab.panelId !== options.panelId) return false;
    if (options?.showOnlyPinned && !tab.pinned) return false;
    if (options?.showOnlyDuplicates && options.duplicateUrls) {
      if (!isTabInDuplicateSet(tab, options.duplicateUrls)) {
        return false;
      }
    }
    if (options?.tabPredicate && !options.tabPredicate(tab)) return false;

    if (!q) return true;
    const titleMatch = tab.title?.toLowerCase().includes(q);
    const urlMatch = tab.url?.toLowerCase().includes(q);
    return !!(titleMatch || urlMatch);
  };
}

export function filterTree(
  nodes: TabTreeNode[],
  query: string,
  options?: TreeFilterOptions
): TabTreeNode[] {
  const matches = buildTreeFilterPredicate(query, options);

  function filterRecursive(nodeList: TabTreeNode[]): TabTreeNode[] {
    const filtered: TabTreeNode[] = [];

    for (const node of nodeList) {
      const filteredChildren = filterRecursive(node.children);
      const isSelfMatch = matches(node.tab);

      if (isSelfMatch || filteredChildren.length > 0) {
        filtered.push({
          ...node,
          children: filteredChildren,
        });
      }
    }

    return filtered;
  }

  return filterRecursive(nodes);
}

export interface TreeFilterResult {
  tree: TabTreeNode[];
  matchCount: number;
  /** Ancestor ids with at least one matching descendant (force-expanded in the tree view). */
  forcedExpandedIds: Set<string>;
}

/**
 * Collect the ids of nodes that have at least one matching descendant.
 * Callers use this to force-expand the ancestor chain of search/filter hits so
 * the visible rows always contain every counted match, regardless of the
 * user's collapsed state.
 */
export function collectAncestorIdsWithMatchingDescendants(
  nodes: TabTreeNode[],
  matches: (tab: SideberyTab) => boolean
): Set<string> {
  const ancestors = new Set<string>();
  const walk = (list: TabTreeNode[]): boolean => {
    let hasMatchInSubtree = false;
    for (const node of list) {
      const childHasMatch = walk(node.children || []);
      if (childHasMatch) ancestors.add(node.id);
      if (matches(node.tab) || childHasMatch) hasMatchInSubtree = true;
    }
    return hasMatchInSubtree;
  };
  walk(nodes);
  return ancestors;
}

/**
 * Filter a tab tree, count self-matching tabs and collect ancestor ids that
 * must be force-expanded in a single traversal so the workbench filter, match
 * counter and tree view share one predicate evaluation per tab.
 */
export function filterTreeWithMatchCount(
  nodes: TabTreeNode[],
  query: string,
  options?: TreeFilterOptions
): TreeFilterResult {
  const matches = buildTreeFilterPredicate(query, options);
  let matchCount = 0;
  const forcedExpandedIds = new Set<string>();

  function filterRecursive(nodeList: TabTreeNode[]): { filtered: TabTreeNode[]; hasMatch: boolean } {
    const filtered: TabTreeNode[] = [];
    let hasMatchInSubtree = false;

    for (const node of nodeList) {
      const childResult = filterRecursive(node.children);
      const isSelfMatch = matches(node.tab);
      if (isSelfMatch) matchCount += 1;
      if (childResult.hasMatch) forcedExpandedIds.add(node.id);

      if (isSelfMatch || childResult.filtered.length > 0) {
        const childrenUnchanged =
          childResult.filtered.length === node.children.length &&
          childResult.filtered.every((child, index) => child === node.children[index]);
        filtered.push(childrenUnchanged ? node : { ...node, children: childResult.filtered });
      }
      if (isSelfMatch || childResult.hasMatch) hasMatchInSubtree = true;
    }

    return { filtered, hasMatch: hasMatchInSubtree };
  }

  const result = filterRecursive(nodes);
  return { tree: result.filtered, matchCount, forcedExpandedIds };
}

export function getDuplicateUrlSet(
  tabs: SideberyTab[],
  options?: { respectContainer?: boolean }
): Set<string> {
  const respectContainer = options?.respectContainer ?? true;
  const urlCount = new Map<string, number>();
  for (const tab of tabs) {
    if (!isDeduplicableTab(tab)) continue;
    const key = getTabDedupKey(tab, respectContainer);
    urlCount.set(key, (urlCount.get(key) || 0) + 1);
  }

  const duplicates = new Set<string>();
  for (const [key, count] of urlCount.entries()) {
    if (count > 1) {
      duplicates.add(key);
    }
  }
  return duplicates;
}

export function batchDeleteNodes(
  nodes: TabTreeNode[],
  idsToDelete: Set<string>,
  cascade = false
): TabTreeNode[] {
  function process(list: TabTreeNode[]): TabTreeNode[] {
    const result: TabTreeNode[] = [];

    for (const node of list) {
      if (idsToDelete.has(node.id)) {
        if (!cascade && node.children.length > 0) {
          const processedChildren = process(node.children);
          result.push(...processedChildren);
        }
      } else {
        result.push({
          ...node,
          children: process(node.children),
        });
      }
    }

    return result;
  }

  return process(nodes);
}

export function batchUpdatePanel(
  nodes: TabTreeNode[],
  idsToUpdate: Set<string>,
  targetPanelId: string,
  inherited = false
): TabTreeNode[] {
  return nodes.map((node) => {
    const shouldMove = inherited || idsToUpdate.has(node.id);
    return {
      ...node,
      tab: shouldMove ? { ...node.tab, panelId: targetPanelId } : node.tab,
      children: batchUpdatePanel(node.children, idsToUpdate, targetPanelId, shouldMove),
    };
  });
}

export function batchUpdatePinned(
  nodes: TabTreeNode[],
  idsToUpdate: Set<string>,
  pinned: boolean
): TabTreeNode[] {
  return nodes.map((node) => {
    const isTarget = idsToUpdate.has(node.id);
    return {
      ...node,
      isPinned: isTarget ? pinned : node.isPinned,
      tab: isTarget ? { ...node.tab, pinned } : node.tab,
      children: batchUpdatePinned(node.children, idsToUpdate, pinned),
    };
  });
}

/**
 * 根据类别各面板出现的频次，推导该类别应当归并的目标面板（默认为该类型标签最多的面板）
 */
export function determineTargetPanelForCategory(
  categoryTabs: SideberyTab[],
  fallbackPanelId: string = "main"
): string {
  if (categoryTabs.length === 0) return fallbackPanelId;
  const panelCounts = new Map<string, number>();
  for (const tab of categoryTabs) {
    const pId = tab.panelId || "main";
    panelCounts.set(pId, (panelCounts.get(pId) || 0) + 1);
  }
  let bestPanel = fallbackPanelId;
  let maxCount = -1;
  for (const [pId, count] of panelCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      bestPanel = pId;
    }
  }
  return bestPanel;
}

export function reorganizeTreeIntoCategories(
  rootNodes: TabTreeNode[],
  classificationMap: Map<string, string>,
  categoryNames: string[],
  options?: {
    categoryLabels?: ReadonlyMap<string, string>;
    allocateHeaderId?: () => string;
    allocateId?: (prefix: string) => string;
    crossPanelMerge?: boolean;
    createGroupTab?: boolean;
    extensionBaseUrl?: string;
    targetPanelId?: string;
    /** Tabs (and their whole subtree) that must stay in place. */
    preserveTabIds?: ReadonlySet<string>;
    /** Per-category target panel / color / createGroup overrides. */
    categoryMeta?: ReadonlyMap<
      string,
      { targetPanelId?: string; color?: string; createGroup?: boolean }
    >;
  }
): TabTreeNode[] {
  const isGroup = options?.createGroupTab ?? true;
  const extensionBaseUrl = options?.extensionBaseUrl || "moz-extension://sidebery-placeholder";
  const crossPanelMerge = options?.crossPanelMerge ?? true;
  const allocateId =
    options?.allocateId ?? createIdAllocator(collectTreeIds(rootNodes));
  const allocateHeader = (prefix: string, group: boolean) =>
    options?.allocateHeaderId?.() ??
    (group ? allocateId("group_cat") : allocateId(prefix));

  const categorizedBuckets = new Map<string, TabTreeNode[]>();

  // Category names are used as bucket keys and classificationMap values. Two
  // identical names must merge into one bucket/header; iterating the raw list
  // would build two headers over the same children and duplicate tab ids.
  const uniqueCategoryNames = Array.from(new Set(categoryNames));
  uniqueCategoryNames.forEach((cat) => categorizedBuckets.set(cat, []));
  const uncategorizedBucket: TabTreeNode[] = [];
  const preserveIds = options?.preserveTabIds;

  const isSelfPreserved = (node: TabTreeNode): boolean =>
    !!node.isPinned ||
    (!!node.isExempt && !node.isGroup && !node.isCategoryHeader) ||
    !!preserveIds?.has(node.id);

  /**
   * Split a root node around preserveTabIds. A preserved node keeps its whole
   * subtree; a container with preserved descendants keeps only the branches
   * that hit preserveTabIds, extracting the rest for normal categorization.
   */
  function splitPreserved(node: TabTreeNode): {
    preserved?: TabTreeNode;
    extracted: TabTreeNode[];
  } {
    if (isSelfPreserved(node)) return { preserved: node, extracted: [] };

    const subtreeIds = collectTreeIds([node]);
    const hasPreservedDescendant = subtreeIds.some(
      (id) => id !== node.id && preserveIds?.has(id)
    );
    if (!hasPreservedDescendant) return { extracted: [node] };

    const preservedChildren: TabTreeNode[] = [];
    const extracted: TabTreeNode[] = [];
    for (const child of node.children) {
      const result = splitPreserved(child);
      if (result.preserved) preservedChildren.push(result.preserved);
      extracted.push(...result.extracted);
    }
    if (preservedChildren.length === 0) return { extracted: [node] };
    return {
      preserved: { ...node, children: preservedChildren },
      extracted,
    };
  }

  function classifyNode(node: TabTreeNode): string | null {
    let assignedCategory = classificationMap.get(node.id);

    // A group / subtree root may not carry its own classification entry even
    // though its children do (common for group_subtree micro-clusters). If all
    // classified descendants agree on a single category, treat the whole unit
    // as that category.
    if (
      !assignedCategory &&
      (node.isGroup || node.isCategoryHeader || node.children.length > 0)
    ) {
      const descendantCategories = collectTreeIds([node])
        .filter((id) => id !== node.id)
        .map((id) => classificationMap.get(id))
        .filter((cat): cat is string => Boolean(cat));
      const unique = new Set(descendantCategories);
      if (unique.size === 1) {
        assignedCategory = [...unique][0];
      }
    }

    if (assignedCategory && categorizedBuckets.has(assignedCategory)) {
      return assignedCategory;
    }
    return null;
  }

  type TreeSlot =
    | { type: "preserved"; node: TabTreeNode }
    | { type: "category"; key: string }
    | { type: "uncategorized" };

  const slots: TreeSlot[] = [];
  const emittedCategories = new Set<string>();
  let uncategorizedEmitted = false;

  const addToCategory = (node: TabTreeNode, categoryKey: string | null) => {
    if (categoryKey) {
      categorizedBuckets.get(categoryKey)!.push(node);
      if (!emittedCategories.has(categoryKey)) {
        emittedCategories.add(categoryKey);
        slots.push({ type: "category", key: categoryKey });
      }
    } else {
      uncategorizedBucket.push(node);
      if (!uncategorizedEmitted) {
        uncategorizedEmitted = true;
        slots.push({ type: "uncategorized" });
      }
    }
  };

  for (const node of rootNodes) {
    const split = splitPreserved(node);
    if (split.preserved) {
      slots.push({ type: "preserved", node: split.preserved });
    }
    for (const extracted of split.extracted) {
      addToCategory(extracted, classifyNode(extracted));
    }
  }

  const finalTree: TabTreeNode[] = [];

  const buildCategoryHeader = (
    catName: string,
    panelId: string,
    children: TabTreeNode[],
    group: boolean,
    color?: string
  ): TabTreeNode => {
    const headerId = allocateHeader("cat_header", group);
    const headerUrl = group
      ? `${extensionBaseUrl}/sidebery/group.html#${encodeURIComponent(catName)}`
      : `about:blank#category=${encodeURIComponent(catName)}`;
    const headerTitle = group ? catName : `📁 [${catName}] (${children.length})`;

    const headerTab: SideberyTab = {
      id: headerId,
      panelId,
      parentId: -1,
      lvl: 0,
      title: headerTitle,
      url: headerUrl,
      folded: true,
      isGroup: group,
      customTitle: group ? null : `📁 [${catName}]`,
      customColor: color ?? null,
    };

    return {
      id: headerId,
      tab: headerTab,
      depth: 0,
      isCategoryHeader: true,
      isGroup: group,
      categoryName: catName,
      children: children.map((child) => reparentSubtree(child, panelId, headerId, 1)),
    };
  };

  const emitCategoryHeaders = (key: string) => {
    const catName = options?.categoryLabels?.get(key) ?? key;
    const bucket = categorizedBuckets.get(key) || [];
    if (bucket.length === 0) return;

    const meta = options?.categoryMeta?.get(key);
    const group = meta?.createGroup ?? isGroup;
    const explicitTarget = meta?.targetPanelId ?? options?.targetPanelId;

    if (explicitTarget) {
      // Explicit target panel (global or per-category override)
      finalTree.push(
        buildCategoryHeader(catName, explicitTarget, bucket, group, meta?.color)
      );
    } else if (crossPanelMerge) {
      // 跨面板合并：默认合并到此类标签最多的面板
      const targetPanel = determineTargetPanelForCategory(
        bucket.map((n) => n.tab),
        bucket[0]?.tab.panelId || "main"
      );
      finalTree.push(
        buildCategoryHeader(catName, targetPanel, bucket, group, meta?.color)
      );
    } else {
      // 不跨面板合并：保持在各自原始面板中，分别形成该面板的组
      const panelSubBuckets = new Map<string, TabTreeNode[]>();
      for (const node of bucket) {
        const pId = node.tab.panelId || "main";
        if (!panelSubBuckets.has(pId)) {
          panelSubBuckets.set(pId, []);
        }
        panelSubBuckets.get(pId)!.push(node);
      }

      for (const [panelId, subBucket] of panelSubBuckets.entries()) {
        finalTree.push(
          buildCategoryHeader(catName, panelId, subBucket, group, meta?.color)
        );
      }
    }
  };

  for (const slot of slots) {
    if (slot.type === "preserved") {
      finalTree.push(slot.node);
    } else if (slot.type === "category") {
      emitCategoryHeaders(slot.key);
    } else {
      const headerId = allocateHeader("cat_uncat", false);
      const uncatPanelId =
        options?.targetPanelId || uncategorizedBucket[0]?.tab.panelId || "main";
      finalTree.push({
        id: headerId,
        tab: {
          id: headerId,
          panelId: uncatPanelId,
          parentId: -1,
          lvl: 0,
          title: `📁 [未分类] (${uncategorizedBucket.length})`,
          url: "about:blank#category=uncategorized",
          folded: false,
        },
        depth: 0,
        isCategoryHeader: true,
        categoryName: "未分类",
        children: uncategorizedBucket.map((child) =>
          reparentSubtree(child, uncatPanelId, headerId, 1)
        ),
      });
    }
  }

  return finalTree;
}

export function reorganizeTabsIntoPanels(
  tabs: SideberyTab[],
  classificationMap: Map<string, string>,
  categories: { id: string; name: string; panelName?: string; color?: string }[],
  existingPanels: Record<string, SideberyPanel> = {}
): { tabs: SideberyTab[]; panels: Record<string, SideberyPanel> } {
  const panels: Record<string, SideberyPanel> = { ...existingPanels };
  const catToPanelId = new Map<string, string>();

  // Duplicate category names must resolve to a single panel.
  const uniqueCategories: typeof categories = [];
  const seenCategoryNames = new Set<string>();
  for (const cat of categories) {
    if (!cat || seenCategoryNames.has(cat.name)) continue;
    seenCategoryNames.add(cat.name);
    uniqueCategories.push(cat);
  }

  // Only create target panels for categories that actually receive >= 1 movable tab
  const usedCatNames = new Set<string>();
  for (const tab of tabs) {
    if (tab.pinned || tab.url?.startsWith("about:")) continue;
    const catName = classificationMap.get(String(tab.id));
    if (catName) usedCatNames.add(catName);
  }

  const findPanelIdByName = (name: string): string | undefined => {
    for (const [id, panel] of Object.entries(panels)) {
      if (panel?.name === name) return id;
    }
    return undefined;
  };

  const allocatePanelId = (): string => {
    let n = 1;
    while (panels[`panel_cat_${n}`]) n++;
    return `panel_cat_${n}`;
  };

  for (const cat of uniqueCategories) {
    if (!usedCatNames.has(cat.name)) continue;
    const desiredName = cat.panelName || cat.name;
    let panelId = findPanelIdByName(desiredName) ?? findPanelIdByName(cat.name);
    if (!panelId) {
      panelId = allocatePanelId();
      panels[panelId] = {
        id: panelId,
        name: desiredName,
        color: cat.color || "toolbar",
      };
    } else {
      const existing = panels[panelId];
      panels[panelId] = {
        ...existing,
        name: desiredName,
        color: cat.color || existing.color || "toolbar",
      };
    }
    catToPanelId.set(cat.name, panelId);
  }

  const movedTabs = tabs.map((tab) => {
    if (tab.pinned || tab.url?.startsWith("about:")) {
      return tab;
    }
    const catName = classificationMap.get(String(tab.id));
    if (catName && catToPanelId.has(catName)) {
      const targetPanelId = catToPanelId.get(catName)!;
      return {
        ...tab,
        panelId: targetPanelId,
      };
    }
    return tab;
  });

  // Prevent dangling cross-panel parentId links after moving tabs across panels.
  // Then rebuild every node's lvl from the resolved parent chain so descendants
  // of promoted tabs keep a consistent hierarchy depth.
  const movedById = new Map<string, SideberyTab>();
  for (const tab of movedTabs) movedById.set(String(tab.id), tab);

  const resolvedParent = new Map<string, string | null>();
  for (const tab of movedTabs) {
    const id = String(tab.id);
    const rawParent = tab.parentId;
    if (rawParent === undefined || rawParent === null || rawParent === -1 || rawParent === "-1") {
      resolvedParent.set(id, null);
      continue;
    }
    const parentKey = String(rawParent);
    const parentTab = movedById.get(parentKey);
    const samePanel =
      !!parentTab &&
      parentKey !== id &&
      (parentTab.panelId || "main") === (tab.panelId || "main");
    resolvedParent.set(id, samePanel ? parentKey : null);
  }

  // Break any parent cycles introduced by malformed input.
  const visitState = new Map<string, 1 | 2>();
  for (const tab of movedTabs) {
    const start = String(tab.id);
    if (visitState.get(start) === 2) continue;
    const path: string[] = [];
    let cursor: string | null = start;
    while (cursor && visitState.get(cursor) !== 2) {
      if (visitState.get(cursor) === 1) {
        const cycleStart = path.indexOf(cursor);
        for (let i = cycleStart; i < path.length; i++) {
          resolvedParent.set(path[i], null);
        }
        break;
      }
      visitState.set(cursor, 1);
      path.push(cursor);
      cursor = resolvedParent.get(cursor) ?? null;
    }
    for (const id of path) visitState.set(id, 2);
  }

  const depthById = new Map<string, number>();
  const getDepth = (id: string): number => {
    const cached = depthById.get(id);
    if (cached !== undefined) return cached;
    const parentKey = resolvedParent.get(id) ?? null;
    const depth = parentKey ? getDepth(parentKey) + 1 : 0;
    depthById.set(id, depth);
    return depth;
  };

  const updatedTabs = movedTabs.map((tab) => {
    const id = String(tab.id);
    const parentKey = resolvedParent.get(id) ?? null;
    const nextParentId: number | string = parentKey
      ? movedById.get(parentKey)!.id
      : -1;
    const nextLvl = getDepth(id);
    if (tab.parentId === nextParentId && (tab.lvl ?? 0) === nextLvl) {
      return tab;
    }
    return {
      ...tab,
      parentId: nextParentId,
      lvl: nextLvl,
    };
  });

  // Drop synthetic panels that no longer hold any tab.
  const usedPanelIds = new Set(updatedTabs.map((tab) => tab.panelId || "main"));
  for (const panelId of Object.keys(panels)) {
    if (panelId.startsWith("panel_cat_") && !usedPanelIds.has(panelId)) {
      delete panels[panelId];
    }
  }

  return { tabs: updatedTabs, panels };
}

export type DedupKeepStrategy = "first" | "last" | "deepest";

/**
 * Recursively removes empty group/header nodes that have no remaining children.
 */
export function pruneEmptyGroups(nodes: TabTreeNode[]): {
  newNodes: TabTreeNode[];
  removedGroupsCount: number;
} {
  let removedGroupsCount = 0;

  function pruneList(list: TabTreeNode[]): TabTreeNode[] {
    const kept: TabTreeNode[] = [];
    for (const node of list) {
      const cleanedChildren = pruneList(node.children);
      if ((node.isGroup || isSyntheticHeaderTab(node.tab)) && cleanedChildren.length === 0) {
        removedGroupsCount += 1;
        continue;
      }
      kept.push({
        ...node,
        children: cleanedChildren,
      });
    }
    return kept;
  }

  return {
    newNodes: pruneList(nodes),
    removedGroupsCount,
  };
}

function collectDedupWinnerIds(
  nodes: TabTreeNode[],
  strategy: Exclude<DedupKeepStrategy, "first">,
  respectContainer: boolean
): Map<string, string> {
  const winners = new Map<string, { id: string; depth: number }>();

  function visit(list: TabTreeNode[], depth: number) {
    for (const node of list) {
      if (node.isGroup) {
        visit(node.children, depth + 1);
        continue;
      }
      if (isDeduplicableTab(node.tab)) {
        const key = getTabDedupKey(node.tab, respectContainer);
        const existing = winners.get(key);
        if (
          !existing ||
          strategy === "last" ||
          (strategy === "deepest" && depth > existing.depth)
        ) {
          winners.set(key, { id: node.id, depth });
        }
      }
      visit(node.children, depth + 1);
    }
  }

  visit(nodes, 0);
  return new Map(Array.from(winners.entries()).map(([key, v]) => [key, v.id]));
}

export function deduplicateTreeNodes(
  nodes: TabTreeNode[],
  options?: {
    keepStrategy?: DedupKeepStrategy;
    autoCleanEmptyGroups?: boolean;
    respectContainer?: boolean;
  }
): {
  newNodes: TabTreeNode[];
  removedCount: number;
} {
  const keepStrategy = options?.keepStrategy ?? "first";
  const respectContainer = options?.respectContainer ?? true;
  const winnerByKey =
    keepStrategy === "first" ? null : collectDedupWinnerIds(nodes, keepStrategy, respectContainer);
  const seenKeys = new Set<string>();
  let removedCount = 0;

  function processList(list: TabTreeNode[]): TabTreeNode[] {
    const filtered: TabTreeNode[] = [];

    for (const node of list) {
      if (node.isGroup) {
        const cleanedChildren = processList(node.children);
        filtered.push({
          ...node,
          children: cleanedChildren,
        });
        continue;
      }

      if (!isDeduplicableTab(node.tab)) {
        filtered.push(node);
        continue;
      }

      const key = getTabDedupKey(node.tab, respectContainer);
      const isDuplicate = winnerByKey
        ? winnerByKey.get(key) !== node.id
        : seenKeys.has(key);
      if (isDuplicate) {
        removedCount += 1;
        // Keep unique descendants by promoting them to the current level.
        const promotedChildren = processList(node.children);
        filtered.push(...promotedChildren);
        continue;
      }

      seenKeys.add(key);
      const cleanedChildren = processList(node.children);
      filtered.push({
        ...node,
        children: cleanedChildren,
      });
    }

    return filtered;
  }

  const deduped = processList(nodes);
  const finalNodes = options?.autoCleanEmptyGroups
    ? pruneEmptyGroups(deduped).newNodes
    : deduped;

  return {
    newNodes: finalNodes,
    removedCount,
  };
}
