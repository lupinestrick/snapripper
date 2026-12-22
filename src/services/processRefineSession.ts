import type { SideberySnapshot, SideberyPanel, SideberyTab } from "@/types/sidebery";
import type {
  ClusterCompressionReport,
  ClusterGranularity,
  ClusterPolicy,
} from "@/types/ai";
import { clusterSnapshotTabs } from "./tabClusterEngine";

export interface TagGroupingPhase1Input {
  tabs: SideberyTab[];
  panels?: Record<string, SideberyPanel>;
  granularity: ClusterGranularity;
  couplingEnabled: boolean;
  topicTagsByTab?: Record<string, string[]>;
  clusterPolicy?: Partial<ClusterPolicy>;
}

/**
 * COR(57): phase 1 of "AI tag grouping" must cluster only the tabs inside the
 * current process scope, honour the user's clustering policy and inject the
 * scoped topic-tag priors when coupling is enabled.
 */
export function buildTagGroupingPhase1Report(
  input: TagGroupingPhase1Input
): ClusterCompressionReport | null {
  if (!input.couplingEnabled || input.tabs.length === 0) return null;
  return clusterSnapshotTabs(
    input.tabs,
    input.panels,
    input.granularity,
    input.topicTagsByTab,
    input.clusterPolicy
  );
}

export interface TagGroupingRefineOptions {
  topicTagsByTab?: Record<string, string[]>;
  includeTailClusters: boolean;
  protectHubDomains: boolean;
}

/** Shared refine/prior options for tag grouping phase 1 (scope + hub protection). */
export function buildTagGroupingRefineOptions(input: {
  topicTagsByTab?: Record<string, string[]>;
  includeTailClusters?: boolean;
  protectHubDomains?: boolean;
}): TagGroupingRefineOptions {
  return {
    topicTagsByTab: input.topicTagsByTab,
    includeTailClusters: Boolean(input.includeTailClusters),
    protectHubDomains: input.protectHubDomains ?? true,
  };
}

export interface RefineSessionFingerprint {
  baseSnapshot: SideberySnapshot;
  scopeKey: string;
  granularity: string;
  tabIdsKey: string;
}

/**
 * Stable identity for a reviewed refine session. Tag writes change derived
 * cluster reports, so validity must not rely on report object identity.
 */
export function buildRefineFingerprint(input: {
  baseSnapshot: SideberySnapshot;
  scopeKey: string;
  granularity: string;
  tabIds: Array<string | number>;
}): RefineSessionFingerprint {
  return {
    baseSnapshot: input.baseSnapshot,
    scopeKey: input.scopeKey,
    granularity: input.granularity,
    tabIdsKey: input.tabIds.map(String).sort().join("\u0000"),
  };
}

export function isRefineSessionValid(
  session: RefineSessionFingerprint,
  current: RefineSessionFingerprint
): boolean {
  return (
    session.baseSnapshot === current.baseSnapshot &&
    session.scopeKey === current.scopeKey &&
    session.granularity === current.granularity &&
    session.tabIdsKey === current.tabIdsKey
  );
}

/**
 * COR(59): inspector AI refine results are only applied when the snapshot,
 * scope, granularity and scoped tab set are unchanged since the request began.
 */
export function isInspectorRefineResultCurrent(
  expected: RefineSessionFingerprint,
  live: {
    baseSnapshot: SideberySnapshot | null;
    scopeKey: string;
    granularity: string;
    tabIds: Array<string | number>;
  }
): boolean {
  if (!live.baseSnapshot) return false;
  return isRefineSessionValid(
    expected,
    buildRefineFingerprint({
      baseSnapshot: live.baseSnapshot,
      scopeKey: live.scopeKey,
      granularity: live.granularity,
      tabIds: live.tabIds,
    })
  );
}

export type SyncAndTagDecision =
  | { kind: "noop"; reason: "no-remaining" }
  | { kind: "blocked"; reason: "limit"; message: string }
  | {
      kind: "tag";
      remainingCount: number;
      directTagPatch: Record<string, string[]> | null;
      directTaggedTabCount: number;
    };

/**
 * Decide whether "sync tags and tag remaining" should write the direct cluster
 * tag patch. Early cancels (nothing remaining, limit reached) must not write
 * irreversible tags.
 */
export function planSyncAndTagRemaining(input: {
  directTagPatch: Record<string, string[]> | null;
  directTaggedTabCount: number;
  remainingCount: number;
  limitOk: boolean;
  limitReason?: string;
}): SyncAndTagDecision {
  if (input.remainingCount <= 0) {
    return { kind: "noop", reason: "no-remaining" };
  }
  if (!input.limitOk) {
    return {
      kind: "blocked",
      reason: "limit",
      message: input.limitReason || "当前触发 AI 调用频率限制，请稍后重试",
    };
  }
  return {
    kind: "tag",
    remainingCount: input.remainingCount,
    directTagPatch: input.directTaggedTabCount > 0 ? input.directTagPatch : null,
    directTaggedTabCount: input.directTaggedTabCount,
  };
}
