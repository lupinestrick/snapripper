import type {
  CategorizationRule,
  SideberyContainer,
  SideberySnapshot,
  SideberyTab,
  TabTreeNode,
} from "@/types/sidebery";
import type { BoardFilterConditions } from "@/types/board";
import { normalizeBoardConditions } from "./boardConditions";
import {
  filterTreeWithMatchCount,
  isTabInDuplicateSet,
} from "./treeOperations";
import { buildWorkbenchRulePredicate, type RuleEligibilityOptions } from "./ruleEngine";
import { isGroupTab } from "./snapshotParser";
import { compileTabSearchMatcher, type TabSearchRegexError } from "@/utils/tabSearch";

export {
  boardConditionsEqual,
  boardConditionsKey,
  boardFilterColumnKey,
  boardPanelColumnKey,
  hasBoardConditions,
  isPanelOnlyConditions,
  normalizeBoardConditions,
} from "./boardConditions";

/**
 * Pure rules of the Workbench Board: what a Board Column's conditions mean,
 * which order Panel Columns appear in, how a column is named, when it is
 * stale, and which tabs it holds. Nothing here touches a store or the DOM.
 */

export interface BoardPanelEntry {
  id: string;
  name: string;
}

/** Names of the objects a Filter Column can cite, for its automatic name. */
export interface BoardNameContext {
  panelName?: (panelId: string) => string | undefined;
  ruleName?: (ruleId: string) => string | undefined;
  containerName?: (containerId: string) => string | undefined;
}

/** Whether the objects a Filter Column cites still exist in the current snapshot. */
export interface BoardStaleContext {
  panelExists: (panelId: string) => boolean;
  ruleExists: (ruleId: string) => boolean;
  containerExists: (containerId: string) => boolean;
  tagExists: (tag: string) => boolean;
}

/** Everything a column needs to be evaluated against the current snapshot. */
export interface BoardEvalContext {
  rules: CategorizationRule[];
  eligibility: RuleEligibilityOptions;
  aiTabTags: Record<string, string[]>;
  duplicateUrls: Set<string>;
}

export interface BoardColumnContent {
  tree: TabTreeNode[];
  /** Ancestors of matches that must stay open regardless of manual collapse. */
  forcedExpandedIds: Set<string>;
  /** Self-matching, non-group tabs. Ancestors kept for structure are not counted. */
  count: number;
}

/**
 * Panel Columns of the current snapshot, in board order: `sidebar.nav` first,
 * then panels missing from nav in object key order, then panel ids only tabs
 * refer to (named by their id) last.
 */
export function resolveBoardPanels(
  snapshot: SideberySnapshot | null | undefined,
  tabs: SideberyTab[]
): BoardPanelEntry[] {
  if (!snapshot) return [];
  const panels = snapshot.panels || {};
  const out: BoardPanelEntry[] = [];
  const seen = new Set<string>();

  for (const id of snapshot.sidebar?.nav || []) {
    if (id === "search" || id === "add_tp") continue;
    if (seen.has(id) || !panels[id]) continue;
    seen.add(id);
    out.push({ id, name: panels[id].name || id });
  }
  for (const id of Object.keys(panels)) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: panels[id].name || id });
  }
  for (const tab of tabs) {
    const id = tab.panelId || "main";
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: id });
  }
  return out;
}

/** Automatic column name; follows renamed objects and falls back to their ids. */
export function buildBoardColumnName(
  conditions: BoardFilterConditions | null | undefined,
  context: BoardNameContext
): string {
  const n = normalizeBoardConditions(conditions);
  const parts: string[] = [];
  if (n.panelId) parts.push(`面板：${context.panelName?.(n.panelId) || n.panelId}`);
  if (n.query) parts.push(`搜索：${n.query}`);
  if (n.ruleId) parts.push(`规则：${context.ruleName?.(n.ruleId) || n.ruleId}`);
  if (n.aiTag) parts.push(`#${n.aiTag}`);
  if (n.containerId) parts.push(`容器：${context.containerName?.(n.containerId) || n.containerId}`);
  if (n.onlyUnmatched) parts.push("仅未命中");
  if (n.onlyPinned) parts.push("仅置顶");
  if (n.onlyDuplicates) parts.push("仅重复");
  return parts.join(" · ");
}

/** Cited objects that no longer exist, in a fixed order. */
export function resolveBoardStaleReasons(
  conditions: BoardFilterConditions | null | undefined,
  context: BoardStaleContext
): string[] {
  const n = normalizeBoardConditions(conditions);
  const out: string[] = [];
  if (n.panelId && !context.panelExists(n.panelId)) out.push(`面板「${n.panelId}」`);
  if (n.ruleId && !context.ruleExists(n.ruleId)) out.push(`规则「${n.ruleId}」`);
  if (n.aiTag && !context.tagExists(n.aiTag)) out.push(`AI 标签「#${n.aiTag}」`);
  if (n.containerId && !context.containerExists(n.containerId)) out.push(`容器「${n.containerId}」`);
  return out;
}

export function boardStaleMessage(reasons: string[]): string {
  return `引用的 ${reasons.join("、")} 已不存在`;
}

/** Names of the objects a Filter Column cites, read from the current snapshot and rules. */
export function createBoardNameContext(input: {
  panels: BoardPanelEntry[];
  rules: CategorizationRule[];
  containers?: Record<string, SideberyContainer>;
}): BoardNameContext {
  const panelNames = new Map(input.panels.map((panel) => [panel.id, panel.name]));
  const ruleNames = new Map(input.rules.map((rule) => [rule.id, rule.name]));
  const containers = input.containers || {};
  return {
    panelName: (id) => panelNames.get(id),
    ruleName: (id) => ruleNames.get(id),
    containerName: (id) => containers[id]?.name || containers[id]?.id,
  };
}

/**
 * Whether the objects a Filter Column cites still exist. A disabled rule still
 * exists; an AI Tag exists while any tab of the current snapshot carries it;
 * a panel id that only tabs refer to counts as existing.
 */
export function createBoardStaleContext(input: {
  panels: BoardPanelEntry[];
  rules: CategorizationRule[];
  containers?: Record<string, SideberyContainer>;
  aiTabTags: Record<string, string[]>;
}): BoardStaleContext {
  const panelIds = new Set(input.panels.map((panel) => panel.id));
  const ruleIds = new Set(input.rules.map((rule) => rule.id));
  const containers = input.containers || {};
  const tags = new Set<string>();
  for (const list of Object.values(input.aiTabTags || {})) {
    for (const tag of list || []) tags.add(tag);
  }
  return {
    panelExists: (id) => panelIds.has(id),
    ruleExists: (id) => ruleIds.has(id),
    containerExists: (id) => Boolean(containers[id]),
    tagExists: (tag) => tags.has(tag),
  };
}

/**
 * Conditions without the search text. Group tabs never match: they stay in a
 * column only as the structure that holds their matching descendants.
 */
export function buildBoardTabPredicate(
  conditions: BoardFilterConditions | null | undefined,
  context: BoardEvalContext
): (tab: SideberyTab) => boolean {
  const n = normalizeBoardConditions(conditions);
  const rulePredicate = buildWorkbenchRulePredicate(context.rules, {
    ruleId: n.ruleId,
    onlyUnmatched: n.onlyUnmatched,
    eligibility: context.eligibility,
  });

  return (tab: SideberyTab): boolean => {
    if (isGroupTab(tab)) return false;
    if (n.panelId && (tab.panelId || "main") !== n.panelId) return false;
    if (n.containerId && tab.containerId !== n.containerId) return false;
    if (n.onlyPinned && !tab.pinned) return false;
    if (n.onlyDuplicates) {
      if (!isTabInDuplicateSet(tab, context.duplicateUrls)) {
        return false;
      }
    }
    if (rulePredicate && !rulePredicate(tab)) return false;
    if (n.aiTag && !(context.aiTabTags[String(tab.id)] || []).includes(n.aiTag)) return false;
    return true;
  };
}

/** Every condition including the search text. */
export function buildBoardTabMatcher(
  conditions: BoardFilterConditions | null | undefined,
  context: BoardEvalContext
): (tab: SideberyTab) => boolean {
  const n = normalizeBoardConditions(conditions);
  const predicate = buildBoardTabPredicate(n, context);
  const matcher = compileTabSearchMatcher(n.query || "");
  return (tab: SideberyTab): boolean =>
    predicate(tab) && (matcher.mode === "empty" || matcher.matches(tab.title, tab.url));
}

/** Ids of the tabs a column holds on their own merits. */
export function collectBoardColumnTabIds(
  tabs: SideberyTab[],
  conditions: BoardFilterConditions | null | undefined,
  context: BoardEvalContext
): string[] {
  const matches = buildBoardTabMatcher(conditions, context);
  const ids: string[] = [];
  for (const tab of tabs) {
    if (matches(tab)) ids.push(String(tab.id));
  }
  return ids;
}

/** Content of a Filter Column, re-evaluated against the current snapshot. */
export function evaluateBoardFilterColumn(
  rootNodes: TabTreeNode[],
  conditions: BoardFilterConditions | null | undefined,
  context: BoardEvalContext
): BoardColumnContent {
  const n = normalizeBoardConditions(conditions);
  const result = filterTreeWithMatchCount(rootNodes, n.query || "", {
    tabPredicate: buildBoardTabPredicate(n, context),
  });
  return { tree: result.tree, forcedExpandedIds: result.forcedExpandedIds, count: result.matchCount };
}

/** Keep the nodes of one panel, plus any ancestor needed to reach them. */
export function subtreeForBoardPanel(nodes: TabTreeNode[], panelId: string): TabTreeNode[] {
  const out: TabTreeNode[] = [];
  for (const node of nodes) {
    const children = subtreeForBoardPanel(node.children || [], panelId);
    if ((node.tab.panelId || "main") === panelId || children.length > 0) {
      out.push(children.length === (node.children || []).length ? node : { ...node, children });
    }
  }
  return out;
}

function isGroupNodeLike(node: TabTreeNode): boolean {
  return Boolean(node.isCategoryHeader || node.isGroup) || isGroupTab(node.tab);
}

/** Ids of the non-group tabs of one panel. */
export function collectBoardPanelTabIds(nodes: TabTreeNode[], panelId: string): string[] {
  const ids: string[] = [];
  const walk = (list: TabTreeNode[]) => {
    for (const node of list) {
      if ((node.tab.panelId || "main") === panelId && !isGroupNodeLike(node)) ids.push(node.id);
      if (node.children && node.children.length > 0) walk(node.children);
    }
  };
  walk(nodes);
  return ids;
}

/** Non-group tabs of one panel; a Panel Column never force-expands anything. */
export function countBoardPanelTabs(nodes: TabTreeNode[], panelId: string): number {
  return collectBoardPanelTabIds(nodes, panelId).length;
}

export interface BoardSearchResult {
  id: string;
  title: string;
  url: string;
  panelId: string;
  panelName: string;
}

export const BOARD_SEARCH_RESULT_LIMIT = 100;

/**
 * Search results of the board's search box: the whole loaded tree, tabs only,
 * ordered by Panel Column order and then tree order.
 */
export function searchBoardTabs(
  tabs: SideberyTab[],
  query: string,
  panels: BoardPanelEntry[],
  limit = BOARD_SEARCH_RESULT_LIMIT
): { results: BoardSearchResult[]; total: number; error: TabSearchRegexError | null } {
  const matcher = compileTabSearchMatcher(query);
  if (matcher.mode === "empty") return { results: [], total: 0, error: null };
  if (matcher.error) return { results: [], total: 0, error: matcher.error };

  const rank = new Map<string, number>();
  panels.forEach((panel, index) => rank.set(panel.id, index));
  const names = new Map(panels.map((panel) => [panel.id, panel.name]));

  const matches: { tab: SideberyTab; order: number }[] = [];
  tabs.forEach((tab, index) => {
    if (isGroupTab(tab)) return;
    if (!matcher.matches(tab.title, tab.url)) return;
    matches.push({ tab, order: index });
  });

  matches.sort((a, b) => {
    const ra = rank.get(a.tab.panelId || "main") ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.tab.panelId || "main") ?? Number.MAX_SAFE_INTEGER;
    return ra - rb || a.order - b.order;
  });

  return {
    total: matches.length,
    error: null,
    results: matches.slice(0, limit).map(({ tab }) => {
      const panelId = tab.panelId || "main";
      return {
        id: String(tab.id),
        title: tab.title || tab.url || "无标题",
        url: tab.url || "",
        panelId,
        panelName: names.get(panelId) || panelId,
      };
    }),
  };
}
