import { AI_EVIDENCE_POLICY } from "@/constants/aiPrompts";
import { SideberyTab } from "@/types/sidebery";
import { AIConfig, AITaggingConfig, ClusterCompressionReport } from "@/types/ai";
import { isGroupTab } from "./snapshotParser";
import { extractDomain, isExemptUrl } from "@/utils/urlHelper";
import { sendAIConversationRequest, extractAndParseJSON, AICallOptions } from "./aiService";

export interface TabTaggingProgress {
  currentBatch: number;
  totalBatches: number;
  /** Tabs successfully covered by the model (not merely attempted). */
  completedTabs: number;
  totalTabs: number;
  tagsMap: Record<string, string[]>;
  failedBatches: number;
  failedTabs: number;
  /** Pages missing from otherwise-successful batches. */
  uncoveredTabs: number;
}

export interface TabTaggingResult {
  tabTags: Record<string, string[]>;
  vocabularyUsed: string[];
  taggedCount: number;
  totalEligible: number;
  /** Tabs successfully covered by the model (not merely attempted). */
  completedTabs: number;
  failedBatches: number;
  failedTabs: number;
  /** Pages missing from otherwise-successful batches. */
  uncoveredTabs: number;
}

export const DEFAULT_STATUS_TAG_VOCABULARY = ["待读", "待归档"];

/**
 * 清洗并去重词表（支持数组或逗号/换行分隔字符串）
 */
export function normalizeTagVocabulary(raw: string[] | string): string[] {
  const items = Array.isArray(raw) ? raw : raw.split(/[,，\n;；]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const cleaned = String(item || "").trim().replace(/^#+/, "").trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

/**
 * 解析当前配置下视为工作流状态的标签集合（例如「待读」「待归档」）
 */
export function getStatusTagSet(config?: Partial<AITaggingConfig>): Set<string> {
  const list = Array.isArray(config?.statusTags)
    ? config.statusTags
    : DEFAULT_STATUS_TAG_VOCABULARY;
  return new Set(normalizeTagVocabulary(list));
}

export function isStatusTag(tag: string, config?: Partial<AITaggingConfig>): boolean {
  const cleaned = String(tag || "").trim().replace(/^#+/, "").trim();
  if (!cleaned) return false;
  return getStatusTagSet(config).has(cleaned);
}

/**
 * 修剪不存在于当前快照中的残留标签页打标记录
 */
export function pruneTabTagsMap(
  tabTags: Record<string, string[]>,
  validTabIds: Set<string>
): Record<string, string[]> {
  if (!tabTags || typeof tabTags !== "object") return {};
  const next: Record<string, string[]> = {};
  for (const [tabId, tags] of Object.entries(tabTags)) {
    if (!validTabIds.has(String(tabId))) continue;
    if (!Array.isArray(tags) || tags.length === 0) continue;
    next[String(tabId)] = tags;
  }
  return next;
}

export interface ChunkTabsOptions {
  existingTabTags?: Record<string, string[]>;
  incremental?: boolean;
  clusterReport?: ClusterCompressionReport | null;
}

/**
 * 按微簇边界重排标签页，使同一微簇的页面尽量落入同一个打标批次，
 * 非长尾结构微簇优先于长尾聚合页，减少跨批词表漂移。
 */
export function orderTabsByClusterContext(
  tabs: SideberyTab[],
  clusterReport?: ClusterCompressionReport | null
): SideberyTab[] {
  if (!clusterReport?.clusters?.length || tabs.length <= 1) return tabs;

  const rankByTabId = new Map<string, number>();
  let seq = 0;

  for (const cluster of clusterReport.clusters) {
    if (cluster.cohesionReason === "tail_misc") continue;
    for (const rawId of cluster.tabIds) {
      const key = String(rawId);
      if (!rankByTabId.has(key)) rankByTabId.set(key, seq++);
    }
  }
  for (const cluster of clusterReport.clusters) {
    if (cluster.cohesionReason !== "tail_misc") continue;
    for (const rawId of cluster.tabIds) {
      const key = String(rawId);
      if (!rankByTabId.has(key)) rankByTabId.set(key, seq++);
    }
  }

  return tabs
    .map((tab, originalIdx) => ({
      tab,
      originalIdx,
      rank: rankByTabId.get(String(tab.id)) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => a.rank - b.rank || a.originalIdx - b.originalIdx)
    .map((entry) => entry.tab);
}

/**
 * 从微簇报告与精炼命名覆盖中构造紧凑的 [簇:...] 提示映射
 */
export function buildClusterHintsFromReport(
  clusterReport?: ClusterCompressionReport | null,
  overridesByTabId?: Record<string, string>
): Record<string, string> {
  const hints: Record<string, string> = {};

  if (clusterReport?.clusters?.length) {
    for (const cluster of clusterReport.clusters) {
      if (cluster.cohesionReason === "tail_misc" || cluster.tabCount < 2) continue;
      const cleanedLabel = String(cluster.labelHint || "")
        .replace(/^(?:🏷️|📁|🌲|📌)\s*/u, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 22);
      if (!cleanedLabel) continue;
      for (const rawId of cluster.tabIds) {
        hints[String(rawId)] = cleanedLabel;
      }
    }
  }

  if (overridesByTabId) {
    for (const [tabId, label] of Object.entries(overridesByTabId)) {
      const clean = String(label || "").replace(/\s+/g, " ").trim().slice(0, 22);
      if (clean) {
        hints[String(tabId)] = clean;
      }
    }
  }

  return hints;
}

export function getEligibleTabsForTagging(
  tabs: SideberyTab[],
  config: AITaggingConfig,
  options?: ChunkTabsOptions
): SideberyTab[] {
  const filtered = tabs.filter((tab) => {
    if (isGroupTab(tab)) return false;
    if (config.skipPinnedAndExempt && (tab.pinned || isExemptUrl(tab.url, tab.pinned))) {
      return false;
    }
    if (options?.incremental && options.existingTabTags) {
      const existing = options.existingTabTags[String(tab.id)];
      if (Array.isArray(existing) && existing.length > 0) {
        return false;
      }
    }
    return true;
  });

  return options?.clusterReport
    ? orderTabsByClusterContext(filtered, options.clusterReport)
    : filtered;
}

export function countUntaggedEligibleTabs(
  tabs: SideberyTab[],
  config: AITaggingConfig,
  existingTabTags?: Record<string, string[]>
): number {
  return getEligibleTabsForTagging(tabs, config, {
    existingTabTags,
    incremental: true,
  }).length;
}

/**
 * 过滤可打标标签页并按 batchSize 切分批次
 */
export function chunkTabsForTagging(
  tabs: SideberyTab[],
  config: AITaggingConfig,
  options?: ChunkTabsOptions
): SideberyTab[][] {
  const batchSize = Math.max(10, Math.min(300, Math.round(config.batchSize || 80)));
  const eligible = getEligibleTabsForTagging(tabs, config, options);

  const batches: SideberyTab[][] = [];
  for (let i = 0; i < eligible.length; i += batchSize) {
    batches.push(eligible.slice(i, i + batchSize));
  }
  return batches;
}

function formatTabCompactForTagging(
  tab: SideberyTab,
  includeUrls: boolean,
  clusterHint?: string
): string {
  const title = (tab.title || "").trim().replace(/\s+/g, " ").slice(0, 72) || "无标题";
  const hintSuffix = clusterHint ? ` [簇:${clusterHint}]` : "";
  if (!includeUrls) {
    return `- [${tab.id}] ${title}${hintSuffix}`;
  }
  const domain = extractDomain(tab.url);
  let pathSnippet = "";
  try {
    const u = new URL(tab.url);
    pathSnippet = (u.pathname && u.pathname !== "/" ? u.pathname : "").slice(0, 40);
  } catch {
    pathSnippet = "";
  }
  const loc = domain ? `${domain}${pathSnippet}` : (tab.url || "").slice(0, 64);
  return `- [${tab.id}] (${loc}) ${title}${hintSuffix}`;
}

/**
 * 构造单批逐页打标提示词（带固定词表约束及可选微簇上下文线索）
 */
export function buildTabTaggingPrompt(
  batchTabs: SideberyTab[],
  config: AITaggingConfig,
  activeVocabulary: string[],
  options?: { clusterHints?: Record<string, string> }
): { systemPrompt: string; userPrompt: string } {
  const maxTags = Math.max(1, Math.min(3, Math.round(config.maxTagsPerTab || 2)));
  const vocab = normalizeTagVocabulary(activeVocabulary);
  const clusterHints = options?.clusterHints;
  const hasClusterHints = Boolean(
    clusterHints && batchTabs.some((t) => Boolean(clusterHints[String(t.id)]))
  );

  const vocabRule = config.strictVocabulary && vocab.length > 0
    ? `2. **严格词表约束**：所有标签必须严格从以下固定词表中选择，禁止自造词或改写同义词：\n   [${vocab.join("、")}]`
    : vocab.length > 0
      ? `2. **参考词表约束**：优先从以下词表选择标签；仅当现有词表完全无法表达时，才可补充简短通用标签（2–5字）：\n   [${vocab.join("、")}]`
      : `2. 为每个页面分配 2–5 字的简短主题标签，保持跨页用词一致。`;
  const clusterRule = hasClusterHints
    ? `\n   若行末附带 [簇:...] 本地聚类线索，可用于消歧与保持同组用词一致，但仍须以页面自身标题与网址证据为准。`
    : "";

  const systemPrompt = `你是浏览器标签页多维打标助手。请逐页为输入的每个标签页分配 0 到 ${maxTags} 个准确标签（有证据的核心主题标签放在第一位）。${AI_EVIDENCE_POLICY}
规则：
1. 必须覆盖输入的每一个 tabId，tabId 原样返回，禁止遗漏或编造 ID。
${vocabRule}${clusterRule}
3. 每个标签页最多 ${maxTags} 个标签，不要加 # 号。词表没有证据支持的标签时返回 tags: []；仍返回该 tabId。词表中存在“待读”“待归档”等词不代表页面具有该用户状态。
4. 仅输出一个合法的 \`\`\`json [ ... ] \`\`\` 数组，不要输出省略号或多余解释：
[
  { "tabId": "101", "tags": ["标签1", "标签2"] }
]`;

  const lines = batchTabs.map((t) =>
    formatTabCompactForTagging(t, config.includeUrls, clusterHints?.[String(t.id)])
  );
  const userPrompt = `请为以下 ${batchTabs.length} 个标签页打标：\n${lines.join("\n")}`;
  return { systemPrompt, userPrompt };
}

export interface TaggingBatchParseResult {
  tags: Record<string, string[]>;
  /** Every valid tabId the model actually returned (even with empty tags). */
  coveredTabIds: Set<string>;
}

/**
 * 解析并校验单批 AI 打标结果，强制执行词表约束与数量上限。
 * Returns coverage separately so callers can tell "returned no tags" apart
 * from "omitted the page entirely".
 */
export function parseTaggingBatchResponseDetailed(
  raw: string,
  validTabIds: Set<string>,
  config: AITaggingConfig
): TaggingBatchParseResult {
  const parsed = extractAndParseJSON(raw);
  const items: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as any)?.items)
      ? (parsed as any).items
      : parsed &&
          typeof parsed === "object" &&
          ("tabId" in (parsed as any) ||
            "tab_id" in (parsed as any) ||
            "id" in (parsed as any))
        ? [parsed]
        : parsed && typeof parsed === "object"
          ? Object.entries(parsed as Record<string, unknown>).map(
              ([tabId, tags]) => ({ tabId, tags })
            )
          : [];

  const maxTags = Math.max(1, Math.min(3, Math.round(config.maxTagsPerTab || 2)));
  const vocab = normalizeTagVocabulary(config.vocabulary);
  const vocabSet = new Set(vocab);
  const tags: Record<string, string[]> = {};
  const coveredTabIds = new Set<string>();

  for (const item of items) {
    const tabId = String(
      item?.tabId ?? item?.tab_id ?? item?.id ?? ""
    ).trim();
    if (!tabId || !validTabIds.has(tabId)) continue;
    coveredTabIds.add(tabId);

    const rawTags: string[] = Array.isArray(item?.tags)
      ? item.tags.filter((tag: unknown) => typeof tag === "string")
      : typeof item?.tag === "string"
        ? [item.tag]
        : [];

    const cleanedTags: string[] = [];
    const seen = new Set<string>();
    for (const rawTag of rawTags) {
      const normalized = rawTag.trim().replace(/^#+/, "").trim();
      if (!normalized || seen.has(normalized)) continue;
      if (config.strictVocabulary && vocabSet.size > 0 && !vocabSet.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      cleanedTags.push(normalized);
      if (cleanedTags.length >= maxTags) break;
    }

    if (cleanedTags.length > 0) {
      tags[tabId] = cleanedTags;
    }
  }

  return { tags, coveredTabIds };
}

/**
 * 解析并校验单批 AI 打标结果（向后兼容：只返回标签）。
 */
export function parseTaggingBatchResponse(
  raw: string,
  validTabIds: Set<string>,
  config: AITaggingConfig
): Record<string, string[]> {
  return parseTaggingBatchResponseDetailed(raw, validTabIds, config).tags;
}

/**
 * Option A 主流程：全量逐页分批打标 + 固定词表约束
 */
export async function runBatchTabTagging(
  tabs: SideberyTab[],
  aiConfig: AIConfig,
  taggingConfig: AITaggingConfig,
  options?: AICallOptions & {
    onProgress?: (progress: TabTaggingProgress) => void;
    existingTabTags?: Record<string, string[]>;
    incremental?: boolean;
    clusterReport?: ClusterCompressionReport | null;
    anchorVocabulary?: string[];
    clusterHintsByTabId?: Record<string, string>;
  }
): Promise<TabTaggingResult> {
  const batches = chunkTabsForTagging(tabs, taggingConfig, {
    existingTabTags: options?.existingTabTags,
    incremental: options?.incremental,
    clusterReport: options?.clusterReport,
  });
  const totalTabs = batches.reduce((sum, b) => sum + b.length, 0);
  const baseVocabulary = normalizeTagVocabulary(taggingConfig.vocabulary);
  const vocabulary =
    !taggingConfig.strictVocabulary && options?.anchorVocabulary?.length
      ? normalizeTagVocabulary([...baseVocabulary, ...options.anchorVocabulary])
      : baseVocabulary;
  const clusterHints = buildClusterHintsFromReport(
    options?.clusterReport,
    options?.clusterHintsByTabId
  );
  const mergedTags: Record<string, string[]> = {};
  const dynamicVocab = [...vocabulary];
  const dynamicVocabSet = new Set(dynamicVocab);
  let completedTabs = 0;
  let failedBatches = 0;
  let failedTabs = 0;
  let uncoveredTabs = 0;

  if (batches.length === 0) {
    return {
      tabTags: mergedTags,
      vocabularyUsed: dynamicVocab,
      taggedCount: 0,
      totalEligible: 0,
      completedTabs: 0,
      failedBatches: 0,
      failedTabs: 0,
      uncoveredTabs: 0,
    };
  }

  for (let idx = 0; idx < batches.length; idx++) {
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const batch = batches[idx];
    const validIds = new Set(batch.map((t) => String(t.id)));
    const { systemPrompt, userPrompt } = buildTabTaggingPrompt(
      batch,
      taggingConfig,
      dynamicVocab,
      { clusterHints }
    );

    try {
      const raw = await sendAIConversationRequest(
        aiConfig,
        systemPrompt,
        [{ role: "user", content: userPrompt }],
        options
      );
      const parsedBatch = parseTaggingBatchResponseDetailed(raw, validIds, {
        ...taggingConfig,
        vocabulary: dynamicVocab,
      });
      const covered = parsedBatch.coveredTabIds.size;

      if (covered === 0) {
        // The model returned no usable tabId for this batch: treat it as a
        // failed batch instead of silently counting it as completed.
        failedBatches++;
        failedTabs += batch.length;
      } else {
        if (covered < batch.length) {
          uncoveredTabs += batch.length - covered;
        }
        for (const [tid, tags] of Object.entries(parsedBatch.tags)) {
          mergedTags[tid] = tags;
          if (!taggingConfig.strictVocabulary) {
            for (const tag of tags) {
              if (!dynamicVocabSet.has(tag)) {
                dynamicVocabSet.add(tag);
                dynamicVocab.push(tag);
              }
            }
          }
        }
        completedTabs += covered;
      }
    } catch (err: any) {
      // A user cancel must propagate immediately, not be counted as a failed
      // batch and silently continue.
      if (err?.name === "AbortError" || options?.signal?.aborted) throw err;
      failedBatches++;
      failedTabs += batch.length;
    }

    options?.onProgress?.({
      currentBatch: idx + 1,
      totalBatches: batches.length,
      completedTabs,
      totalTabs,
      tagsMap: { ...mergedTags },
      failedBatches,
      failedTabs,
      uncoveredTabs,
    });
  }

  return {
    tabTags: mergedTags,
    vocabularyUsed: dynamicVocab,
    taggedCount: Object.keys(mergedTags).length,
    totalEligible: totalTabs,
    completedTabs,
    failedBatches,
    failedTabs,
    uncoveredTabs,
  };
}

/**
 * 统计各标签命中页数（按频次降序）
 */
export function summarizeTabTags(
  tabTags: Record<string, string[]>
): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const tags of Object.values(tabTags)) {
    for (const tag of tags) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count }));
}

/**
 * 将逐页标签映射为单主标签分类（供处理中心/Diff 按标签建组使用）
 */
export function buildClassificationFromTabTags(
  tabs: SideberyTab[],
  tabTags: Record<string, string[]>,
  taggingConfig?: Partial<AITaggingConfig>
): { classificationMap: Map<string, string>; categoryNames: string[] } {
  const classificationMap = new Map<string, string>();
  const categoryCounts = new Map<string, number>();
  const statusSet = taggingConfig ? getStatusTagSet(taggingConfig) : null;

  for (const tab of tabs) {
    const tags = tabTags[String(tab.id)];
    if (!tags || tags.length === 0) continue;
    const primary = (statusSet ? tags.find((t) => !statusSet.has(t)) : undefined) || tags[0];
    if (!primary) continue;
    classificationMap.set(String(tab.id), primary);
    categoryCounts.set(primary, (categoryCounts.get(primary) || 0) + 1);
  }

  const categoryNames = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);

  return { classificationMap, categoryNames };
}
