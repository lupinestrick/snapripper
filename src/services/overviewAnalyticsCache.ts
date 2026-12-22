import type { CategorizationRule, SideberyPanel, SideberySnapshot, SideberyTab, TabTreeNode } from "@/types/sidebery";
import { clusterSnapshotTabs } from "@/services/tabClusterEngine";
import { isTabEligibleForRules, previewRulesOnTabs, type RuleEligibilityOptions } from "@/services/ruleEngine";
import { compareSnapshotsBaseline, type BaselineComparisonResult } from "@/services/snapshotDataService";

export type ClusterReport = ReturnType<typeof clusterSnapshotTabs>;
export type RulePreviewStatsMap = ReturnType<typeof previewRulesOnTabs>;

interface ClusterCacheEntry {
  rootNodes: TabTreeNode[];
  panels: Record<string, SideberyPanel>;
  report: ClusterReport;
}

interface RuleCacheEntry {
  rootNodes: TabTreeNode[];
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  stats: RulePreviewStatsMap;
}

interface BaselineCacheEntry {
  initialSnapshot: SideberySnapshot | null;
  activeWindowId: string;
  result: BaselineComparisonResult;
}

/**
 * PFM(19): OverviewHopup 打开/刷新时按快照引用缓存重计算，避免无关 store
 * 变更或重复打开时整套重跑聚类、规则预演与基线 diff。
 */
const clusterCache = new WeakMap<SideberySnapshot, ClusterCacheEntry>();
const ruleCache = new WeakMap<CategorizationRule[], RuleCacheEntry>();
const baselineCache = new WeakMap<SideberySnapshot, BaselineCacheEntry>();

export function getCachedClusterReport(
  rawSnapshot: SideberySnapshot,
  rootNodes: TabTreeNode[],
  tabs: SideberyTab[],
  panels: Record<string, SideberyPanel>
): ClusterReport {
  const cached = clusterCache.get(rawSnapshot);
  if (cached && cached.rootNodes === rootNodes && cached.panels === panels) {
    return cached.report;
  }
  const report = clusterSnapshotTabs(tabs, panels, "balanced");
  clusterCache.set(rawSnapshot, { rootNodes, panels, report });
  return report;
}

export function getCachedRulePreview(
  rawSnapshot: SideberySnapshot,
  rootNodes: TabTreeNode[],
  tabs: SideberyTab[],
  rules: CategorizationRule[],
  options: RuleEligibilityOptions
): RulePreviewStatsMap {
  const exemptPinned = Boolean(options.exemptPinned);
  const exemptInternalPages = Boolean(options.exemptInternalPages);
  const cached = ruleCache.get(rules);
  if (
    cached &&
    cached.rootNodes === rootNodes &&
    cached.exemptPinned === exemptPinned &&
    cached.exemptInternalPages === exemptInternalPages
  ) {
    return cached.stats;
  }
  const stats = previewRulesOnTabs(tabs, rules, options);
  ruleCache.set(rules, { rootNodes, exemptPinned, exemptInternalPages, stats });
  void rawSnapshot;
  return stats;
}

export function getCachedBaselineDiff(
  rawSnapshot: SideberySnapshot,
  initialSnapshot: SideberySnapshot | null,
  activeWindowId: string
): BaselineComparisonResult {
  const cached = baselineCache.get(rawSnapshot);
  if (cached && cached.initialSnapshot === initialSnapshot && cached.activeWindowId === activeWindowId) {
    return cached.result;
  }
  const result = compareSnapshotsBaseline(initialSnapshot, rawSnapshot, activeWindowId);
  baselineCache.set(rawSnapshot, { initialSnapshot, activeWindowId, result });
  return result;
}

export interface OverviewRuleHit {
  id: string;
  name: string;
  color?: string;
  enabled: boolean;
  hits: number;
  shadowed: number;
}

export interface OverviewHeavyAnalytics {
  clusterReport: ClusterReport;
  ruleMatchedTotal: number;
  ruleEligibleCount: number;
  ruleCoveragePct: number;
  unmatchedRuleCount: number;
  ruleHits: OverviewRuleHit[];
  baselineDiff: BaselineComparisonResult;
}

export function computeOverviewHeavyAnalytics(params: {
  rawSnapshot: SideberySnapshot;
  initialSnapshot: SideberySnapshot | null;
  activeWindowId: string;
  rootNodes: TabTreeNode[];
  tabs: SideberyTab[];
  rules: CategorizationRule[];
  exemptPinned: boolean;
  exemptInternalPages: boolean;
}): OverviewHeavyAnalytics {
  const {
    rawSnapshot,
    initialSnapshot,
    activeWindowId,
    rootNodes,
    tabs,
    rules,
    exemptPinned,
    exemptInternalPages,
  } = params;
  const panels = rawSnapshot.panels || {};
  const clusterReport = getCachedClusterReport(rawSnapshot, rootNodes, tabs, panels);
  const ruleStatsMap = getCachedRulePreview(rawSnapshot, rootNodes, tabs, rules, {
    exemptPinned,
    exemptInternalPages,
  });

  let ruleMatchedTotal = 0;
  const ruleHits = rules
    .map((r) => {
      const st = ruleStatsMap.get(r.id);
      const hits = st?.effectiveHits || 0;
      const shadowed = st?.shadowedHits || 0;
      ruleMatchedTotal += hits;
      return {
        id: r.id,
        name: r.name,
        color: r.color,
        enabled: r.enabled,
        hits,
        shadowed,
      };
    })
    .filter((r) => r.hits > 0 || r.shadowed > 0)
    .sort((a, b) => b.hits - a.hits);

  const ruleEligibleCount = tabs.filter((t) =>
    isTabEligibleForRules(t, { exemptPinned, exemptInternalPages })
  ).length;
  const ruleCoveragePct =
    ruleEligibleCount > 0 ? Math.min(100, Math.round((ruleMatchedTotal / ruleEligibleCount) * 100)) : 0;
  const unmatchedRuleCount = Math.max(0, ruleEligibleCount - ruleMatchedTotal);
  const baselineDiff = getCachedBaselineDiff(rawSnapshot, initialSnapshot, activeWindowId);

  return {
    clusterReport,
    ruleMatchedTotal,
    ruleEligibleCount,
    ruleCoveragePct,
    unmatchedRuleCount,
    ruleHits,
    baselineDiff,
  };
}

export const EMPTY_OVERVIEW_HEAVY: OverviewHeavyAnalytics = {
  clusterReport: clusterSnapshotTabs([], {}, "balanced"),
  ruleMatchedTotal: 0,
  ruleEligibleCount: 0,
  ruleCoveragePct: 0,
  unmatchedRuleCount: 0,
  ruleHits: [],
  baselineDiff: compareSnapshotsBaseline(null, null, "1"),
};
