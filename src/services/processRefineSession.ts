import type { SideberySnapshot } from "@/types/sidebery";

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
