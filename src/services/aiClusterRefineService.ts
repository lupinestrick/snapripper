import { AIConfig, ClusterCompressionReport } from "@/types/ai";
import {
  AICallOptions,
  repairJSONString,
  sendAIConversationRequest,
} from "./aiService";

export interface RefinedClusterGroup {
  groupName: string;
  clusterIds: string[];
}

const REFINE_MICRO_CLUSTERS_SYSTEM_PROMPT = `你是 Sidebery 标签页微簇精炼助手。
输入是本地已聚类的微簇摘要（id, label, count, domains, samples）。
请执行两件事：
1. 为每个微簇起一个简洁、人类可读的中文分组名（2~8字）；
2. 将主题高度相关的微簇合并到同一个分组名下。

严格要求：
- 仅在回复末尾输出一个 JSON 数组：[{"groupName":"分组名","clusterIds":["c1","c2"]}]
- 每个 clusterId 只能出现一次，必须来自输入列表。
- 不要输出任何多余解释或空分组。`;

export function parseRefinedClusterGroups(rawResponse: string): RefinedClusterGroup[] {
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = Array.from(withoutThink.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi));
  const candidate = fenced.length > 0 ? fenced[fenced.length - 1][1] : withoutThink.match(/(\[\s*\{[\s\S]*\}\s*\])/)?.[1] || withoutThink;

  const tryParse = (input: string): RefinedClusterGroup[] => {
    const parsed = JSON.parse(input);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.groups) ? parsed.groups : [];
    return arr
      .filter((g: any) => g && typeof g.groupName === "string" && Array.isArray(g.clusterIds))
      .map((g: any) => ({
        groupName: g.groupName.trim(),
        clusterIds: Array.from(new Set(g.clusterIds.map((id: any) => String(id).trim()).filter(Boolean))),
      }))
      .filter((g: RefinedClusterGroup) => g.groupName.length > 0 && g.clusterIds.length > 0);
  };

  try {
    return tryParse(candidate);
  } catch {
    return tryParse(repairJSONString(candidate));
  }
}

export async function refineMicroClustersWithAI(
  config: AIConfig,
  report: ClusterCompressionReport,
  options?: AICallOptions
): Promise<{
  classificationMap: Map<string, string>;
  categoryNames: string[];
  groups: RefinedClusterGroup[];
}> {
  const compactClusters = report.clusters.map((c) => ({
    id: c.id,
    label: c.labelHint,
    count: c.tabCount,
    domains: c.domains.slice(0, 3),
    samples: c.sampleTitles.slice(0, 2),
  }));

  const rawResponse = await sendAIConversationRequest(
    config,
    REFINE_MICRO_CLUSTERS_SYSTEM_PROMPT,
    [
      {
        role: "user",
        content: `请精炼命名并合并以下 ${compactClusters.length} 个微簇：\n${JSON.stringify(compactClusters)}`,
      },
    ],
    options
  );

  const groups = parseRefinedClusterGroups(rawResponse);
  if (groups.length === 0) {
    throw new Error("AI 未返回有效的微簇精炼结果");
  }

  const clusterById = new Map(report.clusters.map((c) => [c.id, c]));
  const classificationMap = new Map<string, string>();
  const categoryNames: string[] = [];

  for (const g of groups) {
    if (!categoryNames.includes(g.groupName)) {
      categoryNames.push(g.groupName);
    }
    for (const cid of g.clusterIds) {
      const clu = clusterById.get(cid);
      if (!clu) continue;
      for (const tid of clu.tabIds) {
        const key = String(tid);
        if (!classificationMap.has(key)) {
          classificationMap.set(key, g.groupName);
        }
      }
    }
  }

  return { classificationMap, categoryNames, groups };
}
