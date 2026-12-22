import type { ClusterCompressionReport } from "@/types/ai";

export interface ClusterOverrides {
  refineNames: Map<string, string>;
  manualNames: Map<string, string>;
  excludedClusterIds: string[];
}

export interface ClusterOverrideContext {
  snapshot: unknown;
  scopeKey: string;
  report: ClusterCompressionReport | null;
}

export function emptyClusterOverrides(): ClusterOverrides {
  return {
    refineNames: new Map(),
    manualNames: new Map(),
    excludedClusterIds: [],
  };
}

/**
 * Single source of truth for the cluster report consumed by KPI counts, AI refine
 * and local clustering: drop excluded clusters and apply manual/AI renames.
 */
export function applyClusterOverrides(
  report: ClusterCompressionReport | null,
  overrides: ClusterOverrides
): ClusterCompressionReport | null {
  if (!report) return null;
  const hasOverrides =
    overrides.refineNames.size > 0 ||
    overrides.manualNames.size > 0 ||
    overrides.excludedClusterIds.length > 0;
  if (!hasOverrides) return report;

  const excludedSet = new Set(overrides.excludedClusterIds);
  const nextClusters = report.clusters
    .filter((cluster) => !excludedSet.has(cluster.id))
    .map((cluster) => {
      const overrideName =
        overrides.manualNames.get(cluster.id) ?? overrides.refineNames.get(cluster.id);
      return overrideName ? { ...cluster, labelHint: overrideName } : cluster;
    });
  const nonExemptCount = nextClusters.reduce((sum, cluster) => sum + cluster.tabCount, 0);
  const compressionRatio = nonExemptCount
    ? Math.max(0, Number(((1 - nextClusters.length / nonExemptCount) * 100).toFixed(1)))
    : 0;
  return {
    ...report,
    clusters: nextClusters,
    nonExemptCount,
    compressionRatio,
  };
}

function clusterSignature(cluster: { tabIds: Array<string | number> }): string {
  return cluster.tabIds.map(String).sort().join("\u0000");
}

/**
 * Re-key overrides by cluster tab-id signature so background tagging batches,
 * tag-coupling or granularity changes keep names/exclusions for clusters whose
 * membership survives. Snapshot or scope changes reset everything.
 */
export function reconcileClusterOverrides(params: {
  previous: ClusterOverrideContext;
  next: ClusterOverrideContext;
  overrides: ClusterOverrides;
}): ClusterOverrides {
  const { previous, next, overrides } = params;
  const baseChanged =
    previous.snapshot !== next.snapshot || previous.scopeKey !== next.scopeKey;
  if (baseChanged || !next.report) return emptyClusterOverrides();

  const prevSignatureById = new Map<string, string>();
  for (const cluster of previous.report?.clusters || []) {
    prevSignatureById.set(cluster.id, clusterSignature(cluster));
  }
  const nextIdBySignature = new Map<string, string>();
  for (const cluster of next.report.clusters) {
    nextIdBySignature.set(clusterSignature(cluster), cluster.id);
  }
  const remapId = (oldId: string): string | null => {
    const signature = prevSignatureById.get(oldId);
    if (!signature) return null;
    return nextIdBySignature.get(signature) ?? null;
  };
  const remapNames = (names: Map<string, string>): Map<string, string> => {
    const nextNames = new Map<string, string>();
    for (const [oldId, name] of names) {
      const newId = remapId(oldId);
      if (newId) nextNames.set(newId, name);
    }
    return nextNames;
  };

  const excludedClusterIds = Array.from(
    new Set(
      overrides.excludedClusterIds
        .map(remapId)
        .filter((id): id is string => Boolean(id))
    )
  );

  return {
    refineNames: remapNames(overrides.refineNames),
    manualNames: remapNames(overrides.manualNames),
    excludedClusterIds,
  };
}

/**
 * Translate cluster-level overrides into explicit tab-level parameters for the
 * local clustering stage of computeSnapshotDiff.
 */
export function buildLocalClusterOverrides(
  report: ClusterCompressionReport | null,
  overrides: ClusterOverrides
): { excludedClusterTabIds: string[]; clusterLabelByTabId: Record<string, string> } {
  if (!report) return { excludedClusterTabIds: [], clusterLabelByTabId: {} };
  const excludedSet = new Set(overrides.excludedClusterIds);
  const excludedClusterTabIds: string[] = [];
  const clusterLabelByTabId: Record<string, string> = {};
  for (const cluster of report.clusters) {
    if (excludedSet.has(cluster.id)) {
      for (const id of cluster.tabIds) excludedClusterTabIds.push(String(id));
      continue;
    }
    const label =
      overrides.manualNames.get(cluster.id) ?? overrides.refineNames.get(cluster.id);
    if (label) {
      for (const id of cluster.tabIds) clusterLabelByTabId[String(id)] = label;
    }
  }
  return { excludedClusterTabIds, clusterLabelByTabId };
}
