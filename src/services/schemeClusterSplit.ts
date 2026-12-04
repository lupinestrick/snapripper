import type { AIChatMessage, ClusterCompressionReport, ReorganizationScheme, TabMicroCluster } from "@/types/ai";
import type { SplitClusterResultItem } from "./aiArchitectEngine";

export function reportForScheme(message: AIChatMessage, id: string, fallback?: ClusterCompressionReport) {
  if (message.schemeReports && Object.hasOwn(message.schemeReports, id)) return message.schemeReports[id];
  return message.clusterReport ?? fallback;
}

// Validate before changing either the report or its references. This also catches stale snapshot members.
function replaceCluster(report: ClusterCompressionReport, parentId: string, children: TabMicroCluster[]) {
  const parent = report.clusters.find(c => c.id === parentId);
  if (!parent || !children.length) throw new Error("原微簇不存在或拆分为空");
  const remaining = new Set(parent.tabIds);
  const ids = new Set(report.clusters.map(c => c.id));
  for (const child of children) {
    if (ids.has(child.id) || !child.tabIds.length || child.tabCount !== child.tabIds.length) throw new Error("子簇编号或计数无效");
    ids.add(child.id);
    for (const id of child.tabIds) if (!remaining.delete(id)) throw new Error("子簇包含未知或重复标签");
  }
  if (remaining.size) throw new Error("原簇成员不完整，请重新加载后拆分");
  const clusters = report.clusters.flatMap(c => c.id === parentId ? children : [c]);
  const compressionRatio = Math.max(0, Number(((1 - clusters.length / Math.max(1, report.nonExemptCount)) * 100).toFixed(1)));
  return { ...report, clusters, compressionRatio };
}

function replaceRefs(ids: string[], parent: string, children: TabMicroCluster[]) {
  return ids.flatMap(id => id === parent ? children.map(c => c.id) : [id]);
}

export function applyClusterSplit(scheme: ReorganizationScheme, report: ClusterCompressionReport, parent: string, items: SplitClusterResultItem[]) {
  const children = items.map(item => item.cluster);
  const nextReport = replaceCluster(report, parent, children);
  const excluded = scheme.excludedClusterIds?.includes(parent);
  const categories = scheme.categories.map(cat => cat.clusterIds?.includes(parent)
    ? { ...cat, clusterIds: cat.clusterIds.filter(id => id !== parent) } : cat);
  if (!excluded) for (const { cluster, targetCategory } of items) {
    const index = categories.findIndex(cat => cat.name === targetCategory);
    if (index === -1) categories.push({ name: targetCategory, clusterIds: [cluster.id], color: "#3b82f6" });
    else categories[index] = { ...categories[index], clusterIds: [...(categories[index].clusterIds || []), cluster.id] };
  }
  return {
    scheme: { ...scheme, categories: categories.filter((cat, i) => !scheme.categories[i]?.clusterIds?.includes(parent) ||
      cat.clusterIds?.length || cat.matchDomains?.length || cat.matchKeywords?.length),
      ...(excluded ? { excludedClusterIds: replaceRefs(scheme.excludedClusterIds!, parent, children) } : {}) },
    report: nextReport,
  };
}

/** Expanding a summary preserves its assigned/unassigned/excluded state without a model call. */
export function expandLocalSummary(scheme: ReorganizationScheme, report: ClusterCompressionReport, id: string) {
  const members = report.clusters.find(c => c.id === id)?.members;
  if (!members?.length) throw new Error("没有可展开的本地结构");
  return { report: replaceCluster(report, id, members), scheme: { ...scheme,
    categories: scheme.categories.map(cat => cat.clusterIds?.includes(id) ? { ...cat, clusterIds: replaceRefs(cat.clusterIds, id, members) } : cat),
    ...(scheme.excludedClusterIds?.includes(id) ? { excludedClusterIds: replaceRefs(scheme.excludedClusterIds, id, members) } : {}),
  } };
}
