import { AI_EVIDENCE_POLICY } from "@/constants/aiPrompts";
import { SideberyTab } from "@/types/sidebery";
import { AIConfig, AITaggingConfig } from "@/types/ai";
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
 * 过滤可打标标签页并按 batchSize 切分批次
 */
export function chunkTabsForTagging(
  tabs: SideberyTab[],
  config: AITaggingConfig
): SideberyTab[][] {
  const batchSize = Math.max(10, Math.min(300, Math.round(config.batchSize || 80)));
  const eligible = tabs.filter((tab) => {
    if (isGroupTab(tab)) return false;
    if (config.skipPinnedAndExempt && (tab.pinned || isExemptUrl(tab.url, tab.pinned))) {
      return false;
    }
    return true;
  });

  const batches: SideberyTab[][] = [];
  for (let i = 0; i < eligible.length; i += batchSize) {
    batches.push(eligible.slice(i, i + batchSize));
  }
  return batches;
}

function formatTabCompactForTagging(tab: SideberyTab, includeUrls: boolean): string {
  const title = (tab.title || "").trim().replace(/\s+/g, " ").slice(0, 72) || "无标题";
  if (!includeUrls) {
    return `- [${tab.id}] ${title}`;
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
  return `- [${tab.id}] (${loc}) ${title}`;
}

/**
 * 构造单批逐页打标提示词（带固定词表约束）
 */
export function buildTabTaggingPrompt(
  batchTabs: SideberyTab[],
  config: AITaggingConfig,
  activeVocabulary: string[]
): { systemPrompt: string; userPrompt: string } {
  const maxTags = Math.max(1, Math.min(3, Math.round(config.maxTagsPerTab || 2)));
  const vocab = normalizeTagVocabulary(activeVocabulary);

  const vocabRule = config.strictVocabulary && vocab.length > 0
    ? `2. **严格词表约束**：所有标签必须严格从以下固定词表中选择，禁止自造词或改写同义词：\n   [${vocab.join("、")}]`
    : vocab.length > 0
      ? `2. **参考词表约束**：优先从以下词表选择标签；仅当现有词表完全无法表达时，才可补充简短通用标签（2–5字）：\n   [${vocab.join("、")}]`
      : `2. 为每个页面分配 2–5 字的简短主题标签，保持跨页用词一致。`;

  const systemPrompt = `你是浏览器标签页多维打标助手。请逐页为输入的每个标签页分配 0 到 ${maxTags} 个准确标签（有证据的核心主题标签放在第一位）。${AI_EVIDENCE_POLICY}
规则：
1. 必须覆盖输入的每一个 tabId，tabId 原样返回，禁止遗漏或编造 ID。
${vocabRule}
3. 每个标签页最多 ${maxTags} 个标签，不要加 # 号。词表没有证据支持的标签时返回 tags: []；仍返回该 tabId。词表中存在“待读”“待归档”等词不代表页面具有该用户状态。
4. 仅输出一个合法的 \`\`\`json [ ... ] \`\`\` 数组，不要输出省略号或多余解释：
[
  { "tabId": "101", "tags": ["标签1", "标签2"] }
]`;

  const lines = batchTabs.map((t) => formatTabCompactForTagging(t, config.includeUrls));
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
  }
): Promise<TabTaggingResult> {
  const batches = chunkTabsForTagging(tabs, taggingConfig);
  const totalTabs = batches.reduce((sum, b) => sum + b.length, 0);
  const vocabulary = normalizeTagVocabulary(taggingConfig.vocabulary);
  const mergedTags: Record<string, string[]> = {};
  const dynamicVocab = [...vocabulary];
  const dynamicVocabSet = new Set(dynamicVocab);
  let completedTabs = 0;
  let failedBatches = 0;
  let failedTabs = 0;
  let uncoveredTabs = 0;

  for (let idx = 0; idx < batches.length; idx++) {
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const batch = batches[idx];
    const validIds = new Set(batch.map((t) => String(t.id)));
    const { systemPrompt, userPrompt } = buildTabTaggingPrompt(
      batch,
      taggingConfig,
      dynamicVocab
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
  tabTags: Record<string, string[]>
): { classificationMap: Map<string, string>; categoryNames: string[] } {
  const classificationMap = new Map<string, string>();
  const categoryCounts = new Map<string, number>();

  for (const tab of tabs) {
    const tags = tabTags[String(tab.id)];
    const primary = tags?.[0];
    if (!primary) continue;
    classificationMap.set(String(tab.id), primary);
    categoryCounts.set(primary, (categoryCounts.get(primary) || 0) + 1);
  }

  const categoryNames = Array.from(categoryCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);

  return { classificationMap, categoryNames };
}
