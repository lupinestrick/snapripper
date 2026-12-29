import {
  validateRules,
  isUnsafeRegexPattern,
  type RuleValidationContext,
  type RuleValidationIssue,
} from "./ruleValidation";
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

  // domain 与其他字段共用同一套操作符语义：contains 为子串匹配、equals 为精确匹配。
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

export function isWholeWordConditionSupported(
  field: RuleConditionField,
  operator: RuleConditionOperator
): boolean {
  return (field === "title" || field === "url") && (operator === "contains" || operator === "notContains");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileWholeWordRegex(term: string): RegExp | null {
  const clean = term.trim();
  if (!clean) return null;
  const startsAlnum = /^[a-z0-9]/i.test(clean);
  const endsAlnum = /[a-z0-9]$/i.test(clean);
  const left = startsAlnum ? "(?<![a-z0-9])" : "";
  const right = endsAlnum ? "(?![a-z0-9])" : "";
  try {
    return new RegExp(`${left}${escapeRegExp(clean)}${right}`, "i");
  } catch {
    return null;
  }
}

export interface CompiledRuleCondition {
  readonly rawVal: string;
  readonly field: RuleConditionField;
  readonly operator: RuleConditionOperator;
  readonly wholeWord: boolean;
  readonly terms: readonly string[];
  readonly wholeWordRegexes: readonly (RegExp | null)[];
  readonly regex: RegExp | null;
  readonly isNegated: boolean;
  readonly baseOp: RuleConditionOperator;
}

export interface CompiledRule {
  readonly rule: CategorizationRule;
  readonly normalized: CategorizationRule;
  readonly enabled: boolean;
  readonly scope: CategorizationRule["scope"];
  readonly targetScopeId?: string;
  readonly matchMode: "all" | "any";
  readonly conditions: readonly CompiledRuleCondition[];
  readonly signature: string;
}

export interface CompileRuleOptions {
  /** 忽略规则停用状态（用于预览/诊断等需要评估停用规则的场景） */
  forceEnabled?: boolean;
}

const compiledConditionCache = new WeakMap<RuleCondition, CompiledRuleCondition>();

function getCompiledCondition(condition: RuleCondition): CompiledRuleCondition {
  const rawVal = (condition.value || "").trim();
  const wholeWord = Boolean(condition.wholeWord);
  const cached = compiledConditionCache.get(condition);
  if (
    cached &&
    cached.rawVal === rawVal &&
    cached.field === condition.field &&
    cached.operator === condition.operator &&
    cached.wholeWord === wholeWord
  ) {
    return cached;
  }

  let regex: RegExp | null = null;
  if (condition.operator === "regex" && rawVal && !isUnsafeRegexPattern(rawVal)) {
    try {
      regex = new RegExp(rawVal, "i");
    } catch {
      regex = null;
    }
  }

  const terms = rawVal
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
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
  const applyWholeWord = wholeWord && isWholeWordConditionSupported(condition.field, baseOp);
  const wholeWordRegexes = applyWholeWord ? terms.map(compileWholeWordRegex) : [];

  const compiled: CompiledRuleCondition = {
    rawVal,
    field: condition.field,
    operator: condition.operator,
    wholeWord,
    terms,
    wholeWordRegexes,
    regex,
    isNegated,
    baseOp,
  };
  compiledConditionCache.set(condition, compiled);
  return compiled;
}

function evaluateCompiledCondition(tab: SideberyTab, condition: CompiledRuleCondition): boolean {
  if (!condition.rawVal) return false;

  const haystack = getTabFieldValue(tab, condition.field);

  if (condition.operator === "regex") {
    if (!condition.regex) return false;
    return condition.regex.test(haystack);
  }

  if (condition.terms.length === 0) return false;

  const useWholeWord = condition.wholeWordRegexes.length > 0;
  const anyMatched = useWholeWord
    ? condition.terms.some((term, idx) => {
        const re = condition.wholeWordRegexes[idx];
        return re ? re.test(haystack) : matchSingleValue(haystack, condition.field, condition.baseOp, term);
      })
    : condition.terms.some((term) =>
        matchSingleValue(haystack, condition.field, condition.baseOp, term)
      );

  return condition.isNegated ? !anyMatched : anyMatched;
}

/**
 * 评估单条条件是否命中指定标签页（支持逗号分隔多值、正则与否定操作符）
 */
export function evaluateCondition(tab: SideberyTab, condition: RuleCondition): boolean {
  return evaluateCompiledCondition(tab, getCompiledCondition(condition));
}

interface RuleCompileCacheEntry {
  normal?: CompiledRule;
  forced?: CompiledRule;
}

const compiledRuleCache = new WeakMap<CategorizationRule, RuleCompileCacheEntry>();

/**
 * 将规则标准化并预编译为正则/多值条件，按规则对象缓存复用。
 * 规则对象视为不可变（编辑时由调用方创建新对象）。
 */
export function compileRule(
  rule: CategorizationRule,
  options: CompileRuleOptions = {}
): CompiledRule {
  const forceEnabled = Boolean(options.forceEnabled);
  let entry = compiledRuleCache.get(rule);
  if (!entry) {
    entry = {};
    compiledRuleCache.set(rule, entry);
  }
  const cached = forceEnabled ? entry.forced : entry.normal;
  if (cached) return cached;

  const normalized = normalizeRuleToDSL(rule);
  const conditions = (normalized.conditions || []).map((condition) => getCompiledCondition(condition));
  const signature = JSON.stringify([
    normalized.scope || "all",
    normalized.targetScopeId || "",
    normalized.matchMode || "all",
    (normalized.conditions || []).map((c) => ({
      id: c.id,
      field: c.field,
      operator: c.operator,
      value: c.value,
      ...(c.wholeWord && isWholeWordConditionSupported(c.field, c.operator)
        ? { wholeWord: true }
        : {}),
    })),
  ]);
  const compiled: CompiledRule = {
    rule,
    normalized,
    enabled: forceEnabled ? true : Boolean(rule.enabled),
    scope: normalized.scope,
    targetScopeId: normalized.targetScopeId,
    matchMode: normalized.matchMode === "all" ? "all" : "any",
    conditions,
    signature,
  };
  if (forceEnabled) {
    entry.forced = compiled;
  } else {
    entry.normal = compiled;
  }
  return compiled;
}

export function compileRules(
  rules: CategorizationRule[],
  options: CompileRuleOptions = {}
): CompiledRule[] {
  return rules.map((rule) => compileRule(rule, options));
}

/**
 * 使用预编译规则评估标签页是否命中（支持 scope 过滤与 Condition DSL）
 */
export function matchTabWithCompiledRule(tab: SideberyTab, compiled: CompiledRule): boolean {
  if (!compiled.enabled) return false;

  if (compiled.scope === "panel" && (!compiled.targetScopeId || tab.panelId !== compiled.targetScopeId)) {
    return false;
  }
  if (compiled.scope === "container" && (!compiled.targetScopeId || tab.containerId !== compiled.targetScopeId)) {
    return false;
  }

  const conditions = compiled.conditions;
  if (conditions.length === 0) return false;

  if (compiled.matchMode === "all") {
    return conditions.every((cond) => evaluateCompiledCondition(tab, cond));
  }
  return conditions.some((cond) => evaluateCompiledCondition(tab, cond));
}

/**
 * 评估标签页是否命中规则（支持 scope 过滤、Condition DSL 与旧版兼容）
 */
export function matchTabWithRule(tab: SideberyTab, rule: CategorizationRule): boolean {
  if (!rule.enabled) return false;
  return matchTabWithCompiledRule(tab, compileRule(rule));
}

/**
 * 返回按优先级顺序首个命中的已启用规则（无命中返回 null）
 */
export function findFirstMatchingRule(
  tab: SideberyTab,
  compiledRules: readonly CompiledRule[]
): CategorizationRule | null {
  for (const compiled of compiledRules) {
    if (matchTabWithCompiledRule(tab, compiled)) return compiled.rule;
  }
  return null;
}

/**
 * 解释单个标签在规则集中的命中与被前置规则遮蔽（冲突）情况
 */
export function explainTabMatch(
  tab: SideberyTab,
  rules: CategorizationRule[],
  compiledRules?: readonly CompiledRule[]
): {
  matchedRule: CategorizationRule | null;
  allMatchingRules: CategorizationRule[];
} {
  const compiled = compiledRules ?? compileRules(rules);
  const allMatchingRules: CategorizationRule[] = [];
  for (const entry of compiled) {
    if (matchTabWithCompiledRule(tab, entry)) allMatchingRules.push(entry.rule);
  }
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
  ruleId: string;
  eligKey: string;
}

/** 每个标签数组最多保留的规则命中缓存条目数（按 LRU 淘汰）。 */
export const MAX_RULE_MATCH_CACHE_ENTRIES = 100;

export interface RulePreviewOptions {
  /** 是否写入共享命中缓存；草稿/临时预览可设为 false 避免污染共享缓存。默认 true。 */
  cache?: boolean;
}

/** 草稿规则不进入共享命中缓存，避免逐字编辑时持续累积条目。 */
function isDraftRuleId(ruleId: string): boolean {
  return ruleId.startsWith("draft_") || ruleId.startsWith("draft-");
}

export interface RuleEligibilityOptions {
  exemptPinned?: boolean;
  exemptInternalPages?: boolean;
  /** 允许既有分组标签作为普通标签参与规则（对应 treatExistingGroupsAsUnit=false）；默认 false */
  allowGroupNodes?: boolean;
}

/**
 * 判断标签是否可被规则引擎认领（与 diffEngine 保持一致：分组标签默认不参与，
 * 置顶页与内部页/自定义豁免页按当前豁免开关决定）
 */
export function isTabEligibleForRules(
  tab: SideberyTab,
  options: RuleEligibilityOptions = {}
): boolean {
  const exemptPinned = options.exemptPinned ?? true;
  const exemptInternal = options.exemptInternalPages ?? true;
  const allowGroupNodes = options.allowGroupNodes ?? false;
  const group = isGroupTab(tab);
  if (group && !allowGroupNodes) return false;
  if (tab.pinned) return !exemptPinned;
  // 分组标签的合成 URL（moz-extension:/about:blank#group）不应让它被内部页豁免挡掉
  if (!group && exemptInternal && isExemptUrl(tab.url, false)) return false;
  return true;
}

const eligibleTabsCache = new WeakMap<SideberyTab[], Map<string, SideberyTab[]>>();
const ruleMatchCache = new WeakMap<SideberyTab[], Map<string, CachedRuleMatchResult>>();

function getEligibilityKey(options: RuleEligibilityOptions = {}): string {
  const exemptPinned = options.exemptPinned ?? true;
  const exemptInternal = options.exemptInternalPages ?? true;
  const allowGroupNodes = options.allowGroupNodes ?? false;
  const customPatterns = getCustomExemptPatterns().join(",");
  return `${exemptPinned ? 1 : 0}|${exemptInternal ? 1 : 0}|${allowGroupNodes ? 1 : 0}|${customPatterns}`;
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

function getOrComputeRuleMatch(
  tabsKey: SideberyTab[],
  eligibleTabs: SideberyTab[],
  compiledRule: CompiledRule,
  eligKey: string,
  useCache: boolean
): CachedRuleMatchResult {
  const ruleId = String(compiledRule.rule.id ?? "");
  const sig = `${eligKey}|${ruleId}|${compiledRule.signature}`;
  let perTabCache: Map<string, CachedRuleMatchResult> | undefined;
  if (useCache) {
    perTabCache = ruleMatchCache.get(tabsKey);
    if (!perTabCache) {
      perTabCache = new Map();
      ruleMatchCache.set(tabsKey, perTabCache);
    }
    const hit = perTabCache.get(sig);
    if (hit) {
      // Refresh LRU position.
      perTabCache.delete(sig);
      perTabCache.set(sig, hit);
      return hit;
    }
  }

  const matchedIndices: number[] = [];
  const sampleTitles: string[] = [];

  for (let i = 0; i < eligibleTabs.length; i++) {
    const tab = eligibleTabs[i];
    if (matchTabWithCompiledRule(tab, compiledRule)) {
      matchedIndices.push(i);
      if (sampleTitles.length < 3 && tab.title) {
        sampleTitles.push(tab.title.trim().slice(0, 40));
      }
    }
  }

  const computed: CachedRuleMatchResult = { matchedIndices, sampleTitles, ruleId, eligKey };
  if (useCache && perTabCache) {
    // A rule edit produces a new signature under the same rule id; drop stale entries.
    for (const [key, entry] of perTabCache) {
      if (entry.ruleId === ruleId && entry.eligKey === eligKey) perTabCache.delete(key);
    }
    while (perTabCache.size >= MAX_RULE_MATCH_CACHE_ENTRIES) {
      const oldestKey = perTabCache.keys().next().value;
      if (oldestKey === undefined) break;
      perTabCache.delete(oldestKey);
    }
    perTabCache.set(sig, computed);
  }
  return computed;
}

/**
 * 实时计算当前规则列表在快照标签上的命中分布与冲突抢占数（带单规则签名缓存）
 */
export function previewRulesOnTabs(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  options: RuleEligibilityOptions = {},
  previewOptions: RulePreviewOptions = {}
): Map<string, RulePreviewStats> {
  const statsMap = new Map<string, RulePreviewStats>();
  const eligKey = getEligibilityKey(options);
  const eligibleTabs = getEligibleTabsForPreview(tabs, options);
  const claimedByRuleIdx = new Int32Array(eligibleTabs.length).fill(-1);
  const cacheEnabled = previewOptions.cache !== false;

  for (let rIdx = 0; rIdx < rules.length; rIdx++) {
    const r = rules[rIdx];
    const compiledRule = compileRule(r, { forceEnabled: true });
    const useCache = cacheEnabled && !isDraftRuleId(String(r.id || ""));
    const { matchedIndices, sampleTitles: cachedSamples } = getOrComputeRuleMatch(
      tabs,
      eligibleTabs,
      compiledRule,
      eligKey,
      useCache
    );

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

/**
 * “生效命中”表示标签被该规则认领且未被更高优先级规则抢占，不等同于建组/移动。
 * exempt 规则不建组也不移动标签，而是把命中的标签保护起来并阻止后续规则匹配，
 * 因此界面用独立文案区分，避免用户误以为这些标签会被建组或移动。
 */
export function getRuleEffectiveHitLabel(
  rule: Pick<CategorizationRule, "action"> | null | undefined
): string {
  return rule?.action?.type === "exempt" ? "跳过保护" : "生效";
}

export function getRuleEffectiveHitTooltip(
  rule: Pick<CategorizationRule, "action"> | null | undefined
): string {
  return rule?.action?.type === "exempt"
    ? "命中此规则的标签会被保护：不建组、不移动，并阻止后续规则匹配"
    : "命中此规则且未被更高优先级规则抢占的标签（认领后按动作建组或移动）";
}

export function getRuleHitStatusLabel(
  rule: Pick<CategorizationRule, "action"> | null | undefined,
  status: RuleHitStatus
): string {
  if (status === "effective") return getRuleEffectiveHitLabel(rule);
  if (status === "shadowed") return "被抢占";
  if (status === "disabled") return "已停用";
  return "未创建";
}

export interface RuleHitRow {
  tab: SideberyTab;
  status: RuleHitStatus;
  ownerRuleId?: string;
  ownerRuleName?: string;
  domain?: string;
}

export interface RuleHitDetails {
  rows: RuleHitRow[];      // 按 tabs 顺序排列的可参与规则命中标签
  excludedMatches: number; // 条件满足但不可参与规则归类（置顶/内部/自定义豁免/分组）的标签数
}

/** 命中详情弹层首屏渲染行数上限，超出后由用户按页加载。 */
export const RULE_HIT_DETAILS_RENDER_LIMIT = 200;

/** 计算命中详情弹层当前应渲染的行（至少渲染一页，避免空白）。 */
export function getVisibleRuleHitRows<T>(rows: readonly T[], visibleCount: number): T[] {
  const limit = Math.max(RULE_HIT_DETAILS_RENDER_LIMIT, Math.floor(visibleCount));
  return rows.slice(0, limit);
}

function getTabDomainForHit(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * 判断规则中是否已有针对该域名的排除条件（与 domain 操作符语义保持一致：
 * notContains 按子串匹配，notEquals 按精确匹配）。
 */
export function isDomainExcludedByRule(rule: CategorizationRule, domain: string): boolean {
  const target = domain.trim().toLowerCase();
  if (!target) return false;
  return (normalizeRuleToDSL(rule).conditions || []).some((condition) => {
    if (condition.field !== "domain") return false;
    const value = (condition.value || "").trim().toLowerCase();
    if (!value) return false;
    if (condition.operator === "notContains") return target.includes(value);
    if (condition.operator === "notEquals") return target === value;
    return false;
  });
}

/**
 * 收集单条规则的命中明细（用于命中详情弹层：区分生效、被抢占、已停用与草稿状态）。
 * 规则优先级归属单趟计算并复用规则命中缓存，避免逐标签重扫全部规则。
 */
export function collectRuleHitDetails(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  targetRule: CategorizationRule,
  options: RuleEligibilityOptions = {},
  opts: { draft?: boolean } = {}
): RuleHitDetails {
  const eligKey = getEligibilityKey(options);
  const eligibleTabs = getEligibleTabsForPreview(tabs, options);
  const eligibleSet = new Set(eligibleTabs);
  const evalRule = compileRule(targetRule, { forceEnabled: true });
  const compiledRules = opts.draft ? [] : compileRules(rules);
  const targetUseCache = !opts.draft && !isDraftRuleId(String(targetRule.id || ""));
  const targetMatch = getOrComputeRuleMatch(tabs, eligibleTabs, evalRule, eligKey, targetUseCache);
  const targetHitIndices = targetMatch.matchedIndices;

  let excludedMatches = 0;
  for (const tab of tabs) {
    if (eligibleSet.has(tab)) continue;
    if (matchTabWithCompiledRule(tab, evalRule)) excludedMatches++;
  }

  const hitIndexSet = new Set(targetHitIndices);
  const owners = new Map<number, CategorizationRule>();
  if (!opts.draft && targetRule.enabled && targetHitIndices.length > 0) {
    let remaining = targetHitIndices.length;
    for (const compiled of compiledRules) {
      if (!compiled.enabled) continue;
      const useCache = !isDraftRuleId(String(compiled.rule.id || ""));
      const { matchedIndices } = getOrComputeRuleMatch(
        tabs,
        eligibleTabs,
        compiled,
        eligKey,
        useCache
      );
      for (const idx of matchedIndices) {
        if (!hitIndexSet.has(idx) || owners.has(idx)) continue;
        owners.set(idx, compiled.rule);
        remaining--;
      }
      if (remaining === 0) break;
    }
  }

  const rows: RuleHitRow[] = targetHitIndices.map((idx) => {
    const tab = eligibleTabs[idx];
    const domain = getTabDomainForHit(tab.url);
    if (opts.draft) {
      return { tab, status: "draft", domain };
    }
    if (!targetRule.enabled) {
      return { tab, status: "disabled", domain };
    }
    const owner = owners.get(idx);
    if (owner && owner.id !== targetRule.id) {
      return {
        tab,
        status: "shadowed",
        ownerRuleId: owner.id,
        ownerRuleName: owner.name,
        domain,
      };
    }
    return { tab, status: "effective", domain };
  });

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
    .map((c) => {
      const suffix = c.wholeWord && isWholeWordConditionSupported(c.field, c.operator) ? " [整词]" : "";
      return `${FIELD_LABELS[c.field]} ${OP_LABELS[c.operator]} ${c.value.trim()}${suffix}`;
    });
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
  const treatExistingGroupsAsUnit = Boolean(settings.treatExistingGroupsAsUnit);
  const eligibility: RuleEligibilityOptions = {
    ...options,
    allowGroupNodes: !treatExistingGroupsAsUnit,
  };

  const ruleBuckets = new Map<
    string,
    { rule: CategorizationRule; entries: { node: TabTreeNode; order: number }[] }
  >();
  for (const rule of activeRules) {
    ruleBuckets.set(rule.id, { rule, entries: [] });
  }
  const compiledActiveRules = decisions ? null : compileRules(activeRules);

  const unassignedEntries: { node: TabTreeNode; order: number }[] = [];
  let matchedCount = 0;

  for (let order = 0; order < nodes.length; order++) {
    const node = nodes[order];
    if (!isTabEligibleForRules(node.tab, eligibility)) {
      unassignedEntries.push({ node, order });
      continue;
    }

    let matchedRule: CategorizationRule | null = null;
    if (decisions) {
      matchedRule = decisions.get(node.id) ?? null;
    } else {
      matchedRule = findFirstMatchingRule(node.tab, compiledActiveRules!);
    }

    if (!matchedRule) {
      unassignedEntries.push({ node, order });
      continue;
    }

    const actionType = matchedRule.action?.type || "group";
    if (actionType === "exempt") {
      // 跳过保护动作：直接保留在原位且不被后续规则匹配
      unassignedEntries.push({ node, order });
    } else {
      const bucket = ruleBuckets.get(matchedRule.id);
      if (!bucket) {
        // decisions 可能引用已停用/不存在的规则（外部传入）；按未分配处理而不是抛错
        unassignedEntries.push({ node, order });
        continue;
      }
      bucket.entries.push({ node, order });
      matchedCount += 1;
    }
  }

  const resultNodes: TabTreeNode[] = [];
  let groupsCreated = 0;

  for (const [, { rule, entries }] of ruleBuckets.entries()) {
    const action = rule.action || { type: "group", createGroup: true };

    if (action.type === "moveToPanel") {
      const targetPanel = action.targetPanelId || entries[0]?.node.tab.panelId || "main";
      for (const { node, order } of entries) {
        unassignedEntries.push({
          node: {
            ...node,
            tab: { ...node.tab, panelId: targetPanel },
          },
          order,
        });
      }
      continue;
    }

    const matchedNodes = entries.map((entry) => entry.node);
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
      unassignedEntries.push(...entries);
    }
  }

  // 未生效/未命中的节点保持原有相对顺序，避免未生效规则改变标签顺序
  unassignedEntries.sort((a, b) => a.order - b.order);
  resultNodes.push(...unassignedEntries.map((entry) => entry.node));

  return {
    newNodes: resultNodes,
    matchedCount,
    groupsCreated,
  };
}

function unwrapRulesArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    const rules = (parsed as { rules?: unknown }).rules;
    if (Array.isArray(rules)) return rules;
  }
  return null;
}

/**
 * 从任意文本中扫描出顶层平衡的 JSON 数组/对象片段（跳过字符串字面量），
 * 替代易跨段贪婪匹配的正则提取，避免多段 JSON 时拼出非法片段。
 */
function extractBalancedJsonSegments(text: string): string[] {
  const segments: string[] = [];
  const stack: string[] = [];
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "[" || ch === "{") {
      if (stack.length === 0) start = i;
      stack.push(ch);
      continue;
    }
    if (ch === "]" || ch === "}") {
      const expected = ch === "]" ? "[" : "{";
      if (stack.length === 0 || stack[stack.length - 1] !== expected) {
        stack.length = 0;
        start = -1;
        continue;
      }
      stack.pop();
      if (stack.length === 0 && start >= 0) {
        segments.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return segments;
}

/**
 * 解析 AI 返回的 Rule DSL JSON（兼容顶层数组、{rules:[...]} 包装、新版 conditions/action DSL 与旧版 matchDomain/matchKeyword，并剥离 <think>）
 * 候选按“末尾优先”尝试；某候选校验失败时记录问题并继续尝试其余候选，全部失败时汇总校验问题。
 */
export function parseAIRulesFromResponse(rawResponse: string, context: RuleValidationContext = {}): {
  rules?: Omit<CategorizationRule, "id">[];
  cleanedText: string;
  validationIssues?: RuleValidationIssue[];
} {
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fences = Array.from(withoutThink.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi));
  const balanced = extractBalancedJsonSegments(withoutThink);

  const candidates: { json: string; block: string }[] = [];
  const seenCandidates = new Set<string>();
  const addCandidate = (json: string, block: string) => {
    const key = json.trim();
    if (!key || seenCandidates.has(key)) return;
    seenCandidates.add(key);
    candidates.push({ json, block });
  };
  for (const match of [...fences].reverse()) addCandidate(match[1], match[0]);
  for (const segment of [...balanced].reverse()) addCandidate(segment, segment);
  addCandidate(withoutThink, withoutThink);

  const aggregatedIssues: RuleValidationIssue[] = [];
  const seenIssues = new Set<string>();
  let sawRulesArray = false;

  for (const candidate of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate.json);
    } catch {
      try {
        parsed = JSON.parse(candidate.json.replace(/[“”]/g, '"').replace(/,\s*([\]}])/g, "$1"));
      } catch {
        continue;
      }
    }
    const rulesArray = unwrapRulesArray(parsed);
    if (!rulesArray) continue;
    sawRulesArray = true;
    const result = validateRules(rulesArray, context);
    if (result.valid) {
      return {
        rules: result.rules.map((rule) => {
          const { id: _id, ...rest } = normalizeRuleToDSL(rule);
          return rest;
        }),
        validationIssues: result.issues,
        cleanedText: withoutThink.replace(candidate.block, "").trim(),
      };
    }
    for (const issue of result.issues) {
      const key = `${issue.severity}|${issue.path}|${issue.message}`;
      if (seenIssues.has(key)) continue;
      seenIssues.add(key);
      aggregatedIssues.push(issue);
    }
  }

  if (sawRulesArray) {
    return { validationIssues: aggregatedIssues, cleanedText: withoutThink };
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
  const compiledRules = compileRules(rules);

  for (const tab of tabs) {
    if (!isTabEligibleForRules(tab, options)) continue;
    eligibleCount++;
    const matchedRule = findFirstMatchingRule(tab, compiledRules);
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
  return !findFirstMatchingRule(tab, compileRules(rules));
}

/**
 * 为工作台构造规则筛选谓词（支持按单条规则筛选，或仅显示规则未命中标签）
 */
export function buildWorkbenchRulePredicate(
  rules: CategorizationRule[],
  options: { ruleId?: string | null; onlyUnmatched?: boolean; eligibility?: RuleEligibilityOptions }
): ((tab: SideberyTab) => boolean) | undefined {
  if (options.onlyUnmatched) {
    const compiledRules = compileRules(rules);
    const memo = new WeakMap<SideberyTab, boolean>();
    return (tab) => {
      const cached = memo.get(tab);
      if (cached !== undefined) return cached;
      const result =
        isTabEligibleForRules(tab, options.eligibility) &&
        !findFirstMatchingRule(tab, compiledRules);
      memo.set(tab, result);
      return result;
    };
  }
  if (options.ruleId) {
    const targetRule = rules.find((r) => r.id === options.ruleId);
    if (!targetRule) return () => false;
    // Allow inspecting a selected rule in the workbench filter even if currently disabled.
    const compiledTarget = compileRule(targetRule, { forceEnabled: true });
    const memo = new WeakMap<SideberyTab, boolean>();
    return (tab) => {
      const cached = memo.get(tab);
      if (cached !== undefined) return cached;
      const result =
        isTabEligibleForRules(tab, options.eligibility) &&
        matchTabWithCompiledRule(tab, compiledTarget);
      memo.set(tab, result);
      return result;
    };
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
  const conditionKey = (c: RuleCondition) =>
    `${c.field}|${c.operator}|${c.wholeWord && isWholeWordConditionSupported(c.field, c.operator) ? "ww" : ""}|${c.value.trim().toLowerCase()}`;
  const seen = new Set(existingConds.map(conditionKey));

  const additions = (normIncoming.conditions || []).filter((c) => {
    const key = conditionKey(c);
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
  const compiledRules = compileRules(rules);
  for (let i = 0; i < compiledRules.length; i++) {
    if (matchTabWithCompiledRule(syntheticTab, compiledRules[i])) {
      matchedRules.push({ rule: compiledRules[i].rule, index: i });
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
