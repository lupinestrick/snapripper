export const RULE_BATCH_REVIEW_VISIBLE_LIMIT = 50;

export interface RuleSortChangeLike {
  fromRuleName: string;
  toRuleName: string;
}

export interface RuleBatchTransitionSummary {
  fromRuleName: string;
  toRuleName: string;
  count: number;
}

export interface RuleSortChangeSummary<T extends RuleSortChangeLike> {
  visible: T[];
  total: number;
  hiddenCount: number;
  transitions: RuleBatchTransitionSummary[];
}

/**
 * Bound the detail rows rendered by the batch review modal and aggregate the
 * full change list by `fromRuleName -> toRuleName` so large snapshots stay light.
 */
export function summarizeRuleSortChanges<T extends RuleSortChangeLike>(
  changes: readonly T[],
  limit: number = RULE_BATCH_REVIEW_VISIBLE_LIMIT
): RuleSortChangeSummary<T> {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : RULE_BATCH_REVIEW_VISIBLE_LIMIT;
  const visible = changes.slice(0, safeLimit);
  const transitions: RuleBatchTransitionSummary[] = [];
  const indexByPair = new Map<string, number>();
  for (const change of changes) {
    const key = `${change.fromRuleName}\u0000${change.toRuleName}`;
    const existingIndex = indexByPair.get(key);
    if (existingIndex === undefined) {
      indexByPair.set(key, transitions.length);
      transitions.push({
        fromRuleName: change.fromRuleName,
        toRuleName: change.toRuleName,
        count: 1,
      });
    } else {
      transitions[existingIndex] = {
        ...transitions[existingIndex],
        count: transitions[existingIndex].count + 1,
      };
    }
  }
  return {
    visible,
    total: changes.length,
    hiddenCount: Math.max(0, changes.length - visible.length),
    transitions,
  };
}
