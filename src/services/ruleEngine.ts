import { validateRules, type RuleValidationContext, type RuleValidationIssue } from "./ruleValidation";
import {
  SideberyTab,
  TabTreeNode,
  CategorizationRule,
  RulesSettings,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
} from "@/types/sidebery";
import { extractDomain, getCustomExemptPatterns, isExemptUrl } from "@/utils/urlHelper";
import { isGroupTab } from "./snapshotParser";
import { createIdAllocator, collectIdsFromNodes } from "@/utils/idAllocator";

export {
  DEFAULT_RULES,
  RULE_PRESETS,
  DEFAULT_RULES_SETTINGS,
} from "@/constants/rulePresets";
export { deduplicateTreeNodes } from "./treeOperations";

/**
 * 将旧版 matchDomain / matchKeyword 规则无损标准化为 Option B 条件组 DSL
 */
export function normalizeRuleToDSL(rule: CategorizationRule): CategorizationRule {
  if (rule.conditions && rule.conditions.length > 0) {
    return {
      ...rule,
      matchMode: rule.matchMode || "all",
      action: rule.action || { type: "group", createGroup: true },
    };
  }

  const synthesized: RuleCondition[] = [];
  if (rule.matchDomain && rule.matchDomain.trim()) {
    synthesized.push({
      id: `${rule.id}_dom`,
      field: "domain",
      operator: "contains",
      value: rule.matchDomain.trim(),
    });
  }
  if (rule.matchKeyword && rule.matchKeyword.trim()) {
    synthesized.push({
      id: `${rule.id}_kw`,
      field: "title",
      operator: "contains",
      value: rule.matchKeyword.trim(),
    });
  }

  return {
    ...rule,
    matchMode: rule.matchMode || "any",
    conditions: synthesized,
    action: rule.action || { type: "group", createGroup: true },
  };
}

function getTabFieldValue(tab: SideberyTab, field: RuleConditionField): string {
  switch (field) {
    case "domain":
      return extractDomain(tab.url).toLowerCase();
    case "urlPath": {
      try {
        return new URL(tab.url).pathname.toLowerCase();
      } catch {
        return "";
      }
    }
    case "title":
      return (tab.title || "").toLowerCase();
    case "url":
      return (tab.url || "").toLowerCase();
    case "panel":
      return (tab.panelId || "main").toLowerCase();
    case "container":
      return (tab.containerId || "").toLowerCase();
    default:
      return "";
  }
}

function matchSingleValue(
  haystack: string,
  field: RuleConditionField,
  operator: RuleConditionOperator,
  needle: string
): boolean {
  const cleanNeedle = needle.trim().toLowerCase();
  if (!cleanNeedle) return false;

  if (field === "domain" && (operator === "contains" || operator === "equals")) {
    return haystack === cleanNeedle || haystack.endsWith(`.${cleanNeedle}`);
  }

  switch (operator) {
    case "contains":
      return haystack.includes(cleanNeedle);
    case "equals":
      return haystack === cleanNeedle;
    case "startsWith":
      return haystack.startsWith(cleanNeedle);
    default:
      return false;
  }
}

/**
 * 评估单条条件是否命中指定标签页（支持逗号分隔多值、正则与否定操作符）
 */
export function evaluateCondition(tab: SideberyTab, condition: RuleCondition): boolean {
  const rawVal = (condition.value || "").trim();
  if (!rawVal) return false;

  const haystack = getTabFieldValue(tab, condition.field);
  // title 字段在旧版中同时检查 title 与 url，保持一致体验
  const secondaryUrl = condition.field === "title" ? (tab.url || "").toLowerCase() : "";

  if (condition.operator === "regex") {
    try {
      const re = new RegExp(rawVal, "i");
      return re.test(haystack) || (secondaryUrl ? re.test(secondaryUrl) : false);
    } catch {
      return false;
    }
  }

  const terms = rawVal
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (terms.length === 0) return false;

  const isNegated =
    condition.operator === "notContains" ||
    condition.operator === "notEquals" ||
    condition.operator === "notStartsWith";
  const baseOp: RuleConditionOperator =
    condition.operator === "notContains"
      ? "contains"
      : condition.operator === "notEquals"
        ? "equals"
        : condition.operator === "notStartsWith"
          ? "startsWith"
          : condition.operator;

  const anyMatched = terms.some(
    (term) =>
      matchSingleValue(haystack, condition.field, baseOp, term) ||
      (secondaryUrl ? matchSingleValue(secondaryUrl, "url", baseOp, term) : false)
  );

  return isNegated ? !anyMatched : anyMatched;
}

/**
 * 评估标签页是否命中规则（支持 scope 过滤、Condition DSL 与旧版兼容）
 */
export function matchTabWithRule(tab: SideberyTab, rule: CategorizationRule): boolean {
  if (!rule.enabled) return false;

  if (rule.scope === "panel" && rule.targetScopeId && tab.panelId !== rule.targetScopeId) {
    return false;
  }
  if (rule.scope === "container" && rule.targetScopeId && tab.containerId !== rule.targetScopeId) {
    return false;
  }

  const normalized = normalizeRuleToDSL(rule);
  const conditions = normalized.conditions || [];
  if (conditions.length === 0) return false;

  if (normalized.matchMode === "all") {
    return conditions.every((cond) => evaluateCondition(tab, cond));
  }
  return conditions.some((cond) => evaluateCondition(tab, cond));
}

/**
 * 解释单个标签在规则集中的命中与被前置规则遮蔽（冲突）情况
 */
export function explainTabMatch(
  tab: SideberyTab,
  rules: CategorizationRule[]
): {
  matchedRule: CategorizationRule | null;
  allMatchingRules: CategorizationRule[];
} {
  const allMatchingRules = rules.filter((r) => matchTabWithRule(tab, r));
  return {
    matchedRule: allMatchingRules[0] || null,
    allMatchingRules,
  };
}

export interface RuleShadowSource {
  ruleId: string;
  ruleName: string;
  count: number;
}

export interface RulePreviewStats {
  ruleId: string;
  effectiveHits: number;
  potentialHits: number;
  shadowedHits: number;
  shadowedBy?: RuleShadowSource[];
  sampleTitles: string[];
}

interface CachedRuleMatchResult {
  matchedIndices: number[];
  sampleTitles: string[];
}

export interface RuleEligibilityOptions {
  exemptPinned?: boolean;
  exemptInternalPages?: boolean;
}

/**
 * 判断标签是否可被规则引擎认领（与 diffEngine.isTabExempted 保持一致：分组标签永不参与，
 * 置顶页与内部页/自定义豁免页按当前豁免开关决定）
 */
export function isTabEligibleForRules(
  tab: SideberyTab,
  options: RuleEligibilityOptions = {}
): boolean {
  const exemptPinned = options.exemptPinned ?? true;
  const exemptInternal = options.exemptInternalPages ?? true;
  if (isGroupTab(tab)) return false;
  if (tab.pinned) return !exemptPinned;
  if (exemptInternal && isExemptUrl(tab.url, false)) return false;
  return true;
}

const eligibleTabsCache = new WeakMap<SideberyTab[], Map<string, SideberyTab[]>>();
const ruleMatchCache = new WeakMap<SideberyTab[], Map<string, CachedRuleMatchResult>>();

function getEligibilityKey(options: RuleEligibilityOptions = {}): string {
  const exemptPinned = options.exemptPinned ?? true;
  const exemptInternal = options.exemptInternalPages ?? true;
  const customPatterns = getCustomExemptPatterns().join(",");
  return `${exemptPinned ? 1 : 0}|${exemptInternal ? 1 : 0}|${customPatterns}`;
}

function getEligibleTabsForPreview(
  tabs: SideberyTab[],
  options: RuleEligibilityOptions = {}
): SideberyTab[] {
  const eligKey = getEligibilityKey(options);
  let perTabs = eligibleTabsCache.get(tabs);
  if (!perTabs) {
    perTabs = new Map();
    eligibleTabsCache.set(tabs, perTabs);
  }
  let cached = perTabs.get(eligKey);
  if (!cached) {
    cached = tabs.filter((tab) => isTabEligibleForRules(tab, options));
    perTabs.set(eligKey, cached);
  }
  return cached;
}

function getRuleMatchSignature(rule: CategorizationRule): string {
  const normalized = normalizeRuleToDSL(rule);
  return JSON.stringify([
    normalized.scope || "all",
    normalized.targetScopeId || "",
    normalized.matchMode || "all",
    normalized.conditions || [],
  ]);
}

function getOrComputeRuleMatch(
  tabsKey: SideberyTab[],
  eligibleTabs: SideberyTab[],
  rule: CategorizationRule,
  eligKey: string
): CachedRuleMatchResult {
  let perTabCache = ruleMatchCache.get(tabsKey);
  if (!perTabCache) {
    perTabCache = new Map();
    ruleMatchCache.set(tabsKey, perTabCache);
  }

  const sig = `${eligKey}|${getRuleMatchSignature(rule)}`;
  const hit = perTabCache.get(sig);
  if (hit) return hit;

  const evaluable: CategorizationRule = { ...normalizeRuleToDSL(rule), enabled: true };
  const matchedIndices: number[] = [];
  const sampleTitles: string[] = [];

  for (let i = 0; i < eligibleTabs.length; i++) {
    const tab = eligibleTabs[i];
    if (matchTabWithRule(tab, evaluable)) {
      matchedIndices.push(i);
      if (sampleTitles.length < 3 && tab.title) {
        sampleTitles.push(tab.title.trim().slice(0, 40));
      }
    }
  }

  const computed: CachedRuleMatchResult = { matchedIndices, sampleTitles };
  perTabCache.set(sig, computed);
  return computed;
}

/**
 * 实时计算当前规则列表在快照标签上的命中分布与冲突抢占数（带单规则签名缓存）
 */
export function previewRulesOnTabs(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  options: RuleEligibilityOptions = {}
): Map<string, RulePreviewStats> {
  const statsMap = new Map<string, RulePreviewStats>();
  const eligKey = getEligibilityKey(options);
  const eligibleTabs = getEligibleTabsForPreview(tabs, options);
  const claimedByRuleIdx = new Int32Array(eligibleTabs.length).fill(-1);

  for (let rIdx = 0; rIdx < rules.length; rIdx++) {
    const r = rules[rIdx];
    const { matchedIndices, sampleTitles: cachedSamples } = getOrComputeRuleMatch(tabs, eligibleTabs, r, eligKey);

    if (!r.enabled) {
      statsMap.set(r.id, {
        ruleId: r.id,
        effectiveHits: 0,
        potentialHits: matchedIndices.length,
        shadowedHits: 0,
        sampleTitles: cachedSamples,
      });
      continue;
    }

    let effectiveHits = 0;
    let shadowedHits = 0;
    const sampleTitles: string[] = [];
    const shadowCounts = new Map<number, number>();

    for (let k = 0; k < matchedIndices.length; k++) {
      const tabIdx = matchedIndices[k];
      const ownerIdx = claimedByRuleIdx[tabIdx];
      if (ownerIdx === -1) {
        claimedByRuleIdx[tabIdx] = rIdx;
        effectiveHits++;
        if (sampleTitles.length < 3) {
          const title = eligibleTabs[tabIdx]?.title;
          if (title) sampleTitles.push(title.trim().slice(0, 40));
        }
      } else {
        shadowedHits++;
        shadowCounts.set(ownerIdx, (shadowCounts.get(ownerIdx) || 0) + 1);
      }
    }

    const shadowedBy: RuleShadowSource[] = Array.from(shadowCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([ownerIdx, count]) => ({
        ruleId: rules[ownerIdx].id,
        ruleName: rules[ownerIdx].name,
        count,
      }));

    statsMap.set(r.id, {
      ruleId: r.id,
      effectiveHits,
      potentialHits: matchedIndices.length,
      shadowedHits,
      ...(shadowedBy.length > 0 ? { shadowedBy } : {}),
      sampleTitles,
    });
  }

  return statsMap;
}

export type RuleHitStatus = "effective" | "shadowed" | "disabled" | "draft";

export interface RuleHitRow {
  tab: SideberyTab;
  status: RuleHitStatus;
  ownerRuleId?: string;
  ownerRuleName?: string;
}

export interface RuleHitDetails {
  rows: RuleHitRow[];      // 按 tabs 顺序排列的可参与规则命中标签
  excludedMatches: number; // 条件满足但不可参与规则归类（置顶/内部/自定义豁免/分组）的标签数
}

/**
 * 收集单条规则的命中明细（用于命中详情弹层：区分生效、被抢占、已停用与草稿状态）
 */
export function collectRuleHitDetails(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  targetRule: CategorizationRule,
  options: RuleEligibilityOptions = {},
  opts: { draft?: boolean } = {}
): RuleHitDetails {
  const evalRule: CategorizationRule = { ...normalizeRuleToDSL(targetRule), enabled: true };
  const rows: RuleHitRow[] = [];
  let excludedMatches = 0;

  for (const tab of tabs) {
    const eligible = isTabEligibleForRules(tab, options);
    if (!eligible) {
      if (matchTabWithRule(tab, evalRule)) excludedMatches++;
      continue;
    }
    if (!matchTabWithRule(tab, evalRule)) continue;

    if (opts.draft) {
      rows.push({ tab, status: "draft" });
    } else if (!targetRule.enabled) {
      rows.push({ tab, status: "disabled" });
    } else {
      const owner = explainTabMatch(tab, rules).matchedRule;
      if (owner && owner.id !== targetRule.id) {
        rows.push({
          tab,
          status: "shadowed",
          ownerRuleId: owner.id,
          ownerRuleName: owner.name,
        });
      } else {
        rows.push({ tab, status: "effective" });
      }
    }
  }

  return { rows, excludedMatches };
}

const FIELD_LABELS: Record<RuleConditionField, string> = {
  domain: "域名",
  urlPath: "路径",
  title: "标题",
  url: "URL",
  panel: "面板",
  container: "容器",
};

const OP_LABELS: Record<RuleConditionOperator, string> = {
  contains: "含",
  equals: "=",
  startsWith: "开头",
  regex: "正则",
  notContains: "不含",
  notEquals: "≠",
  notStartsWith: "非开头",
};

/**
 * 将规则条件格式化为极简的胶囊描述标签列表（用于 UI 展示）
 */
export function formatRuleConditionsCompact(rule: CategorizationRule): string[] {
  const normalized = normalizeRuleToDSL(rule);
  return (normalized.conditions || [])
    .filter((c) => c.value.trim())
    .map((c) => `${FIELD_LABELS[c.field]} ${OP_LABELS[c.operator]} ${c.value.trim()}`);
}

/**
 * 执行规则集合的动作（建折叠组 / 仅移入面板 / 建组并移入面板 / 跳过保护）
 */
export function applyRulesToTreeNodes(
  nodes: TabTreeNode[],
  settings: RulesSettings,
  extensionBaseUrl = "moz-extension://sidebery-placeholder",
  decisions?: ReadonlyMap<string, CategorizationRule | null>,
  options: RuleEligibilityOptions = {}
): {
  newNodes: TabTreeNode[];
  matchedCount: number;
  groupsCreated: number;
} {
  const activeRules = settings.rules.filter((r) => r.enabled);
  if (activeRules.length === 0) {
    return { newNodes: nodes, matchedCount: 0, groupsCreated: 0 };
  }

  const allocateId = createIdAllocator(collectIdsFromNodes(nodes));

  const ruleBuckets = new Map<string, { rule: CategorizationRule; nodes: TabTreeNode[] }>();
  for (const rule of activeRules) {
    ruleBuckets.set(rule.id, { rule, nodes: [] });
  }

  const unassignedNodes: TabTreeNode[] = [];
  let matchedCount = 0;

  for (const node of nodes) {
    if (!isTabEligibleForRules(node.tab, options)) {
      unassignedNodes.push(node);
      continue;
    }

    if (node.isGroup && settings.treatExistingGroupsAsUnit) {
      unassignedNodes.push(node);
      continue;
    }

    let matched = false;
    const rulesToCheck = decisions
      ? [decisions.get(node.id)].filter((rule): rule is CategorizationRule => Boolean(rule))
      : activeRules;
    for (const rule of rulesToCheck) {
      if (decisions || matchTabWithRule(node.tab, rule)) {
        const actionType = rule.action?.type || "group";
        if (actionType === "exempt") {
          // 跳过保护动作：直接保留在原位且不被后续规则匹配
          unassignedNodes.push(node);
        } else {
          ruleBuckets.get(rule.id)!.nodes.push(node);
          matchedCount += 1;
        }
        matched = true;
        break;
      }
    }

    if (!matched) {
      unassignedNodes.push(node);
    }
  }

  const resultNodes: TabTreeNode[] = [];
  let groupsCreated = 0;

  for (const [, { rule, nodes: matchedNodes }] of ruleBuckets.entries()) {
    const action = rule.action || { type: "group", createGroup: true };

    if (action.type === "moveToPanel") {
      const targetPanel = action.targetPanelId || matchedNodes[0]?.tab.panelId || "main";
      for (const n of matchedNodes) {
        unassignedNodes.push({
          ...n,
          tab: { ...n.tab, panelId: targetPanel },
        });
      }
      continue;
    }

    const threshold = rule.minThreshold || settings.defaultMinThreshold || 2;
    if (matchedNodes.length >= threshold) {
      const shouldCreateGroup =
        (action.createGroup ?? true) && (settings.createGroupTabs ?? true);
      const targetPanel =
        action.type === "groupAndMove" && action.targetPanelId
          ? action.targetPanelId
          : matchedNodes[0]?.tab.panelId || "main";

      groupsCreated += 1;

      const groupId = shouldCreateGroup
        ? allocateId(`group_rule_${rule.id}`)
        : allocateId(`cat_rule_${rule.id}`);
      const groupTabUrl = shouldCreateGroup
        ? `${extensionBaseUrl}/sidebery/group.html#${encodeURIComponent(rule.name)}`
        : `about:blank#category=${encodeURIComponent(rule.name)}`;
      const groupTitle = shouldCreateGroup
        ? rule.name
        : `📁 [${rule.name}] (${matchedNodes.length})`;

      const groupTab: SideberyTab = {
        id: groupId,
        panelId: targetPanel,
        parentId: -1,
        lvl: 0,
        title: groupTitle,
        url: groupTabUrl,
        folded: true,
        isGroup: shouldCreateGroup,
        customTitle: shouldCreateGroup ? null : `📁 [${rule.name}]`,
        customColor: rule.color,
      };

      const children = matchedNodes.map((childNode) => ({
        ...childNode,
        depth: 1,
        tab: {
          ...childNode.tab,
          panelId: targetPanel,
          parentId: groupId,
          lvl: 1,
        },
      }));

      resultNodes.push({
        id: groupId,
        tab: groupTab,
        children,
        depth: 0,
        isGroup: shouldCreateGroup,
        isCategoryHeader: !shouldCreateGroup,
        categoryName: rule.name,
      });
    } else {
      unassignedNodes.push(...matchedNodes);
    }
  }

  resultNodes.push(...unassignedNodes);

  return {
    newNodes: resultNodes,
    matchedCount,
    groupsCreated,
  };
}

/**
 * 解析 AI 返回的 Rule DSL JSON（兼容新版 conditions/action DSL 与旧版 matchDomain/matchKeyword，并剥离 <think>）
 */
export function parseAIRulesFromResponse(rawResponse: string, context: RuleValidationContext = {}): {
  rules?: Omit<CategorizationRule, "id">[];
  cleanedText: string;
  validationIssues?: RuleValidationIssue[];
} {
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fences = Array.from(withoutThink.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi));
  const nakedArray = withoutThink.match(/(\[\s*(?:\{[\s\S]*\}\s*)?\])/);
  const candidates = [...fences.map(match => ({ json: match[1], block: match[0] })).reverse(),
    { json: withoutThink, block: withoutThink }, ...(nakedArray ? [{ json: nakedArray[1], block: nakedArray[1] }] : [])];
  for (const candidate of candidates) {
    let parsed: unknown;
    try { parsed = JSON.parse(candidate.json); }
    catch {
      try { parsed = JSON.parse(candidate.json.replace(/[“”]/g, '"').replace(/,\s*([\]}])/g, "$1")); }
      catch { continue; }
    }
    if (!Array.isArray(parsed)) continue;
    const result = validateRules(parsed, context);
    return {
      rules: result.valid ? result.rules.map(rule => { const { id: _id, ...rest } = normalizeRuleToDSL(rule); return rest; }) : undefined,
      validationIssues: result.issues,
      cleanedText: withoutThink.replace(candidate.block, "").trim(),
    };
  }
  return { cleanedText: withoutThink };
}
/**
 * 0-Token 统计当前快照中尚未被任何已启用规则命中的高频域名、可用面板与容器上下文
 */
export function buildUnmatchedSnapshotContext(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  panels: Record<string, any> = {},
  containers: Record<string, any> = {},
  options: RuleEligibilityOptions = {}
): {
  eligibleCount: number;
  unmatchedCount: number;
  topUnmatchedDomains: { domain: string; count: number; samples: string[] }[];
  contextText: string;
} {
  const domainMap = new Map<string, { count: number; samples: string[] }>();
  let eligibleCount = 0;
  let unmatchedCount = 0;

  for (const tab of tabs) {
    if (!isTabEligibleForRules(tab, options)) continue;
    eligibleCount++;
    const { matchedRule } = explainTabMatch(tab, rules);
    if (!matchedRule) {
      unmatchedCount++;
      const d = extractDomain(tab.url);
      if (d) {
        const entry = domainMap.get(d) || { count: 0, samples: [] };
        entry.count++;
        if (entry.samples.length < 2 && tab.title) {
          entry.samples.push(tab.title.trim().slice(0, 32));
        }
        domainMap.set(d, entry);
      }
    }
  }

  const topUnmatchedDomains = Array.from(domainMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 15)
    .map(([domain, info]) => ({ domain, count: info.count, samples: info.samples }));

  const panelList = Object.values(panels).map((p: any) => `${p.id} (${p.name || p.id})`);
  const containerList = Object.values(containers).map((c: any) => `${c.id} (${c.name || c.id})`);

  const lines: string[] = [
    `当前快照统计：可整理标签 ${eligibleCount} 个，其中尚未被现有规则命中 ${unmatchedCount} 个。`,
  ];
  if (topUnmatchedDomains.length > 0) {
    lines.push("未命中高频域名 (Top 15)：");
    for (const d of topUnmatchedDomains) {
      lines.push(`- ${d.domain} (${d.count}个) 示例: ${d.samples.join(" / ") || "无标题"}`);
    }
  }
  if (panelList.length > 0) {
    lines.push(`可用目标面板 (targetPanelId)：${panelList.join("，")}`);
  }
  if (containerList.length > 0) {
    lines.push(`可用容器 (container)：${containerList.join("，")}`);
  }

  return {
    eligibleCount,
    unmatchedCount,
    topUnmatchedDomains,
    contextText: lines.join("\n"),
  };
}

/**
 * 判断单个标签是否属于“可整理且未被任何已启用规则命中”
 */
export function isTabUnmatchedByRules(
  tab: SideberyTab,
  rules: CategorizationRule[],
  options: RuleEligibilityOptions = {}
): boolean {
  if (!isTabEligibleForRules(tab, options)) return false;
  return !explainTabMatch(tab, rules).matchedRule;
}

/**
 * 为工作台构造规则筛选谓词（支持按单条规则筛选，或仅显示规则未命中标签）
 */
export function buildWorkbenchRulePredicate(
  rules: CategorizationRule[],
  options: { ruleId?: string | null; onlyUnmatched?: boolean; eligibility?: RuleEligibilityOptions }
): ((tab: SideberyTab) => boolean) | undefined {
  if (options.onlyUnmatched) {
    return (tab) => isTabUnmatchedByRules(tab, rules, options.eligibility);
  }
  if (options.ruleId) {
    const targetRule = rules.find((r) => r.id === options.ruleId);
    if (!targetRule) return () => false;
    // Allow inspecting a selected rule in the workbench filter even if currently disabled.
    const evaluableRule = targetRule.enabled ? targetRule : { ...targetRule, enabled: true };
    return (tab) =>
      isTabEligibleForRules(tab, options.eligibility) && matchTabWithRule(tab, evaluableRule);
  }
  return undefined;
}

/**
 * 将新规则/AI草案的条件去重并增量合并到目标已有规则中
 */
export function mergeRuleConditions(
  target: CategorizationRule,
  incoming: Omit<CategorizationRule, "id"> | CategorizationRule
): CategorizationRule {
  const normTarget = normalizeRuleToDSL(target);
  const normIncoming = normalizeRuleToDSL({ ...incoming, id: target.id });

  const existingConds = normTarget.conditions || [];
  const seen = new Set(
    existingConds.map((c) => `${c.field}|${c.operator}|${c.value.trim().toLowerCase()}`)
  );

  const additions = (normIncoming.conditions || []).filter((c) => {
    const key = `${c.field}|${c.operator}|${c.value.trim().toLowerCase()}`;
    if (!c.value.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    ...normTarget,
    conditions: [...existingConds, ...additions],
  };
}

export interface RuleTestResult {
  winningRule: CategorizationRule | null;
  winningIndex: number;
  matchedRules: { rule: CategorizationRule; index: number }[];
}

/**
 * 使用单条模拟标签（URL + 可选标题/面板/容器）按优先级顺序试跑全量规则
 */
export function testTabAgainstRules(
  input: { url: string; title?: string; panelId?: string; containerId?: string },
  rules: CategorizationRule[]
): RuleTestResult {
  const cleanUrl = (input.url || "").trim();
  const cleanTitle = (input.title || "").trim();
  if (!cleanUrl && !cleanTitle) {
    return { winningRule: null, winningIndex: -1, matchedRules: [] };
  }

  const syntheticTab: SideberyTab = {
    id: "__rule_test__",
    url: cleanUrl || "https://example.com/",
    title: cleanTitle || cleanUrl,
    panelId: input.panelId || "main",
    containerId: input.containerId,
    pinned: false,
    lvl: 0,
    parentId: -1,
  };

  const matchedRules: { rule: CategorizationRule; index: number }[] = [];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (r.enabled && matchTabWithRule(syntheticTab, r)) {
      matchedRules.push({ rule: r, index: i });
    }
  }

  return {
    winningRule: matchedRules[0]?.rule ?? null,
    winningIndex: matchedRules[0]?.index ?? -1,
    matchedRules,
  };
}

/**
 * 从选中的标签页或微簇样本提炼一条新规则草案（支持多域名聚合）
 */
export function buildDraftRuleFromTabs(
  tabs: SideberyTab[],
  suggestedName?: string
): Omit<CategorizationRule, "id"> {
  const validTabs = tabs.filter((t) => !isGroupTab(t) && Boolean(t.url));
  const domainCounts = new Map<string, number>();

  for (const t of validTabs) {
    const dom = extractDomain(t.url).toLowerCase();
    if (dom) {
      domainCounts.set(dom, (domainCounts.get(dom) || 0) + 1);
    }
  }

  const topDomains = Array.from(domainCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([dom]) => dom);

  const conditions: RuleCondition[] = [];
  if (topDomains.length > 0) {
    conditions.push({
      id: `cond_dom_${Date.now()}`,
      field: "domain",
      operator: "equals",
      value: topDomains.join(", "),
    });
  } else if (validTabs[0]?.title) {
    conditions.push({
      id: `cond_title_${Date.now()}`,
      field: "title",
      operator: "contains",
      value: validTabs[0].title.trim().slice(0, 24),
    });
  }

  const ruleName = (suggestedName || topDomains[0] || "新建规则").trim();
  return {
    name: ruleName,
    enabled: true,
    scope: "all",
    matchMode: "any",
    minThreshold: 2,
    conditions,
    action: {
      type: "group",
      createGroup: true,
    },
  };
}
