import type { CategorizationRule, SideberyTab } from "@/types/sidebery";
import {
  compileRule,
  compileRules,
  findFirstMatchingRule,
  isTabEligibleForRules,
  matchTabWithCompiledRule,
  previewRulesOnTabs,
  type RuleEligibilityOptions,
} from "./ruleEngine";

export function planDisableZeroHitRules(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  options: RuleEligibilityOptions = {}
) {
  const stats = previewRulesOnTabs(tabs, rules, options);
  const canEvaluate = tabs.some(tab => isTabEligibleForRules(tab, options));
  const compiledByRule = new Map(rules.map(rule => [rule.id, compileRule(rule)]));
  const candidates = rules.filter(rule => canEvaluate && rule.enabled && stats.get(rule.id)?.potentialHits === 0 && !tabs.some(tab => matchTabWithCompiledRule(tab, compiledByRule.get(rule.id)!)));
  const shadowedRules = rules.filter(rule => rule.enabled && (stats.get(rule.id)?.shadowedHits || 0) > 0 && stats.get(rule.id)?.effectiveHits === 0);
  const ids = new Set(candidates.map(rule => rule.id));
  return { candidates, shadowedRules, rules: rules.map(rule => ids.has(rule.id) ? { ...rule, enabled: false } : rule) };
}

export interface RuleOwnershipChange {
  tabId: string;
  title: string;
  fromRuleId?: string;
  fromRuleName: string;
  toRuleId?: string;
  toRuleName: string;
}

export function planRulesSort(
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  options: RuleEligibilityOptions = {}
) {
  const stats = previewRulesOnTabs(tabs, rules, options);
  const sorted = rules.map((rule, index) => ({ rule, index })).sort((a, b) =>
    (stats.get(b.rule.id)?.effectiveHits || 0) - (stats.get(a.rule.id)?.effectiveHits || 0) || a.index - b.index
  ).map(item => item.rule);
  const changes: RuleOwnershipChange[] = [];
  const compiledBefore = compileRules(rules);
  const compiledAfter = compileRules(sorted);
  for (const tab of tabs) {
    if (!isTabEligibleForRules(tab, options)) continue;
    const before = findFirstMatchingRule(tab, compiledBefore);
    const after = findFirstMatchingRule(tab, compiledAfter);
    if (before?.id !== after?.id) changes.push({ tabId: String(tab.id), title: tab.title || tab.url,
      fromRuleId: before?.id, fromRuleName: before?.name || "未匹配", toRuleId: after?.id, toRuleName: after?.name || "未匹配" });
  }
  return { rules: sorted, changes };
}
