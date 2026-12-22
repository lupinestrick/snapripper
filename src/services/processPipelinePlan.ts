export type ClusterMode = "local" | "ai";

export type PipelineRunAction = "ai-refine" | "local-diff";

/**
 * COR(79): pipeline presets and manual runs share one routing rule. In AI
 * cluster mode a pipeline that includes clustering must launch the AI refine
 * flow instead of silently running local clustering.
 */
export function resolvePipelineRunAction(
  steps: { enableLocalCluster: boolean },
  clusterMode: ClusterMode
): PipelineRunAction {
  return steps.enableLocalCluster && clusterMode === "ai" ? "ai-refine" : "local-diff";
}
