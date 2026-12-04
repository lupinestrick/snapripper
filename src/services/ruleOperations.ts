import type { CategorizationRule, SideberyTab } from "@/types/sidebery";
import { explainTabMatch, matchTabWithRule, previewRulesOnTabs } from "./ruleEngine";
import { isGroupTab } from "./snapshotParser";
import { isExemptUrl } from "@/utils/urlHelper";

function eligibleTabs(tabs: SideberyTab[]) {
  return tabs.filter(tab => !tab.pinned && !isExemptUrl(tab.url, tab.pinned) && !isGroupTab(tab));
}

export function planDisableZeroHitRules(tabs: SideberyTab[], rules: CategorizationRule[]) {
  const stats = previewRulesOnTabs(tabs, rules);
  const canEvaluate = eligibleTabs(tabs).length > 0;
  const candidates = rules.filter(rule => canEvaluate && rule.enabled && stats.get(rule.id)?.potentialHits === 0 && !tabs.some(tab => matchTabWithRule(tab, rule)));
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

export function planRulesSort(tabs: SideberyTab[], rules: CategorizationRule[]) {
  const stats = previewRulesOnTabs(tabs, rules);
  const sorted = rules.map((rule, index) => ({ rule, index })).sort((a, b) =>
    (stats.get(b.rule.id)?.effectiveHits || 0) - (stats.get(a.rule.id)?.effectiveHits || 0) || a.index - b.index
  ).map(item => item.rule);
  const changes: RuleOwnershipChange[] = [];
  for (const tab of eligibleTabs(tabs)) {
    const before = explainTabMatch(tab, rules).matchedRule;
    const after = explainTabMatch(tab, sorted).matchedRule;
    if (before?.id !== after?.id) changes.push({ tabId: String(tab.id), title: tab.title || tab.url,
      fromRuleId: before?.id, fromRuleName: before?.name || "未匹配", toRuleId: after?.id, toRuleName: after?.name || "未匹配" });
  }
  return { rules: sorted, changes };
}
