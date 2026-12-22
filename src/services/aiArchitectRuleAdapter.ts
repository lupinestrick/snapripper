import type { CategorizationRule, SideberyTab } from "@/types/sidebery";
import type { TabMicroCluster } from "@/types/ai";
import { compileRules, matchTabWithCompiledRule } from "./ruleEngine";

export interface ClusterRuleHint {
  ruleName: string;
  matchedCount: number;
  sharePct: number;
}

export interface ArchitectRuleSignals {
  enabled: boolean;
  /** clusterId -> top matching rule hints (read-only soft priors) */
  ruleHintsByCluster: Record<string, ClusterRuleHint[]>;
  matchedTabCount: number;
  matchedClusterCount: number;
  activeRuleCount: number;
}

/**
 * Read-only adapter that translates enabled rule-engine matches into soft
 * per-cluster hints for AI Architect. Disabled by default so deterministic
 * rules do not conflict with pure semantic grouping unless opted in.
 */
export function buildArchitectRuleSignals(
  tabs: SideberyTab[],
  rules: CategorizationRule[] | undefined,
  clusters: TabMicroCluster[],
  options?: { enabled?: boolean }
): ArchitectRuleSignals {
  const enabled = options?.enabled ?? false;
  const activeRules = (rules || []).filter((r) => r.enabled);
  if (!enabled || activeRules.length === 0 || clusters.length === 0) {
    return {
      enabled,
      ruleHintsByCluster: {},
      matchedTabCount: 0,
      matchedClusterCount: 0,
      activeRuleCount: activeRules.length,
    };
  }

  // First matching enabled rule wins, matching ruleEngine precedence.
  const compiledRules = compileRules(activeRules);
  const matchedRuleByTabId = new Map<string, string>();
  for (const tab of tabs) {
    if (tab.isGroup) continue;
    for (const compiled of compiledRules) {
      if (matchTabWithCompiledRule(tab, compiled)) {
        const name = (compiled.rule.name || "").trim();
        if (name) {
          matchedRuleByTabId.set(String(tab.id), name);
        }
        break;
      }
    }
  }

  const ruleHintsByCluster: Record<string, ClusterRuleHint[]> = {};
  let matchedClusterCount = 0;

  for (const cluster of clusters) {
    if (cluster.tabIds.length === 0) continue;
    const counts = new Map<string, number>();
    for (const tabId of cluster.tabIds) {
      const ruleName = matchedRuleByTabId.get(String(tabId));
      if (!ruleName) continue;
      counts.set(ruleName, (counts.get(ruleName) || 0) + 1);
    }
    if (counts.size === 0) continue;

    const hints = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([ruleName, matchedCount]) => ({
        ruleName,
        matchedCount,
        sharePct: Math.round((matchedCount / cluster.tabIds.length) * 100),
      }));

    ruleHintsByCluster[cluster.id] = hints;
    matchedClusterCount += 1;
  }

  return {
    enabled,
    ruleHintsByCluster,
    matchedTabCount: matchedRuleByTabId.size,
    matchedClusterCount,
    activeRuleCount: activeRules.length,
  };
}

/**
 * Formats enabled rule signals as a compact read-only soft-prior section for
 * AI Architect prompts. Returns undefined when disabled or empty.
 */
export function formatRuleSignalsForPrompt(
  signals: ArchitectRuleSignals | undefined
): string | undefined {
  if (!signals?.enabled || signals.matchedClusterCount === 0) {
    return undefined;
  }

  const lines = Object.entries(signals.ruleHintsByCluster)
    .slice(0, 15)
    .map(([clusterId, hints]) => {
      const summary = hints
        .map((h) => `${h.ruleName}(${h.matchedCount}页/${h.sharePct}%)`)
        .join("、");
      return `- ${clusterId}: ${summary}`;
    });

  if (lines.length === 0) return undefined;

  return `\n\n【可选规则引擎参考先验（只读软提示，可按语义合并或拆分）】:\n${lines.join("\n")}`;
}
