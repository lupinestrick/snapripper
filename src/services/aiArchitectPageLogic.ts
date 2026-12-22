import type {
  AIChatMessage,
  ClusterCompressionReport,
  ClusterGranularity,
  ReorganizationScheme,
} from "@/types/ai";
import type { SideberyPanel, SideberySnapshot, SideberyTab } from "@/types/sidebery";
import { inspectTailCluster } from "./aiClusterRefineService";
import { applyClusterOverrides, type ClusterOverrides } from "./clusterOverrides";
import type { RuleEligibilityOptions } from "./ruleEngine";
import { clusterSnapshotTabs } from "./tabClusterEngine";

/**
 * Key that changes only when a new chat message arrives or generation starts/ends.
 * In-place scheme/outline edits keep the same key so the stream does not jump.
 */
export function getChatScrollTrigger(
  messages: AIChatMessage[],
  isGenerating: boolean
): string {
  const last = messages[messages.length - 1];
  return `${messages.length}:${last?.id ?? ""}:${isGenerating ? "1" : "0"}`;
}

export interface BatchSplitStaleContext {
  initialSnapshot: SideberySnapshot | null | undefined;
  currentSnapshot: SideberySnapshot | null | undefined;
  originSessionId: string | null | undefined;
  currentActiveSessionId: string | null | undefined;
  currentMessages: AIChatMessage[];
  msgId: string;
  schemeId: string;
  expectedScheme: ReorganizationScheme;
}

/** A batch split result is stale once the snapshot, session, or target scheme changed. */
export function isBatchSplitResultStale(params: BatchSplitStaleContext): boolean {
  if (params.currentSnapshot !== params.initialSnapshot) return true;
  if ((params.originSessionId ?? null) !== (params.currentActiveSessionId ?? null)) return true;
  const message = params.currentMessages.find((m) => m.id === params.msgId);
  const currentScheme = message?.schemes?.find((s) => s.id === params.schemeId);
  return currentScheme !== params.expectedScheme;
}

export interface TailInspectionParams {
  report: ClusterCompressionReport | null | undefined;
  tailSelection: { parent: ClusterCompressionReport; id: string } | null;
  overrides: ClusterOverrides;
  allTabs: SideberyTab[];
  panels?: Record<string, SideberyPanel>;
  topicTagsByTab?: Record<string, string[]>;
}

/**
 * Tail inspection/refine report derived from the effective report so excluded
 * tail clusters cannot be inspected and renamed child clusters keep their names.
 */
export function resolveTailInspectionReport(
  params: TailInspectionParams
): ClusterCompressionReport | null {
  const { report, tailSelection, overrides, allTabs, panels, topicTagsByTab } = params;
  if (!report || !tailSelection || report !== tailSelection.parent) return null;
  const effective = applyClusterOverrides(report, overrides);
  if (!effective) return null;
  const inspected = inspectTailCluster(
    effective,
    tailSelection.id,
    allTabs,
    panels,
    topicTagsByTab
  );
  if (!inspected) return null;
  return applyClusterOverrides(inspected, overrides) ?? inspected;
}

export interface SnapshotLoadStats {
  tabCount: number;
  clusterCount: number;
}

/**
 * Snapshot load stats for the model-limits tab. Reuses the page's cluster
 * report when available; otherwise clusters with the user's exemption settings.
 */
export function resolveSnapshotLoadStats(params: {
  clusterReport?: ClusterCompressionReport | null;
  allTabs: SideberyTab[];
  rawSnapshot?: SideberySnapshot | null;
  panels?: Record<string, SideberyPanel>;
  granularity?: ClusterGranularity;
  eligibility?: RuleEligibilityOptions;
}): SnapshotLoadStats | null {
  const { clusterReport, allTabs, rawSnapshot, panels, granularity, eligibility } = params;
  if (clusterReport) {
    return { tabCount: allTabs.length, clusterCount: clusterReport.clusters.length };
  }
  const effectivePanels = panels ?? rawSnapshot?.panels;
  if (!rawSnapshot && !effectivePanels) return null;
  const report = clusterSnapshotTabs(
    allTabs,
    effectivePanels,
    granularity ?? "balanced",
    undefined,
    undefined,
    eligibility
  );
  return { tabCount: allTabs.length, clusterCount: report.clusters.length };
}
