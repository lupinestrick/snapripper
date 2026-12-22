import type { ClusterCompressionReport, TabMicroCluster } from "@/types/ai";
import type { SideberyTab } from "@/types/sidebery";

export type ClusterInspectorFilter = "all" | "ai" | "manual" | "excluded" | "tail";

export interface InspectorClusterSearchInput {
  report: ClusterCompressionReport;
  searchQuery: string;
  filterMode: ClusterInspectorFilter;
  refineNames: ReadonlyMap<string, string>;
  manualNames: ReadonlyMap<string, string>;
  excludedClusterIds: readonly string[];
  tabById: ReadonlyMap<string, SideberyTab>;
  /** Optional lowercase haystack precomputed with buildInspectorSearchIndex. */
  searchIndex?: ReadonlyMap<string, string>;
}

/**
 * UX(10): sampleTitles is capped at 4 entries per cluster, so searching only
 * that preview misses later tab titles. Build a lowercase haystack covering
 * every tab title/url in the cluster plus its id, label, domains and samples.
 */
export function buildInspectorSearchIndex(
  clusters: readonly TabMicroCluster[],
  tabById: ReadonlyMap<string, SideberyTab>
): Map<string, string> {
  const index = new Map<string, string>();
  for (const cluster of clusters) {
    const parts: string[] = [cluster.id, cluster.labelHint, ...cluster.domains, ...cluster.sampleTitles];
    for (const id of cluster.tabIds) {
      const tab = tabById.get(String(id));
      if (!tab) continue;
      if (tab.title) parts.push(tab.title);
      if (tab.url) parts.push(tab.url);
    }
    index.set(cluster.id, parts.join("\n").toLowerCase());
  }
  return index;
}

export function filterInspectorClusters(input: InspectorClusterSearchInput): TabMicroCluster[] {
  const {
    report,
    searchQuery,
    filterMode,
    refineNames,
    manualNames,
    excludedClusterIds,
    tabById,
    searchIndex,
  } = input;
  const q = searchQuery.trim().toLowerCase();
  const index = q ? searchIndex ?? buildInspectorSearchIndex(report.clusters, tabById) : null;

  return report.clusters.filter((cluster) => {
    if (filterMode === "ai" && !refineNames.has(cluster.id)) return false;
    if (filterMode === "manual" && !manualNames.has(cluster.id)) return false;
    if (filterMode === "excluded" && !excludedClusterIds.includes(cluster.id)) return false;
    if (filterMode === "tail" && cluster.cohesionReason !== "tail_misc") return false;
    if (!q) return true;
    const name = (manualNames.get(cluster.id) ?? refineNames.get(cluster.id) ?? cluster.labelHint).toLowerCase();
    if (name.includes(q)) return true;
    return (index?.get(cluster.id) ?? "").includes(q);
  });
}
