import { AI_EVIDENCE_POLICY, DEFAULT_TAB_TAGGING_PROMPT } from "@/constants/aiPrompts";
import { SideberyTab } from "@/types/sidebery";
import { AICallSettings, AIConfig, AITaggingConfig, AIUsageStats, ClusterCompressionReport } from "@/types/ai";
import { isGroupTab } from "./snapshotParser";
import { cleanUrlForAI, extractDomain, isExemptUrl, redactSensitiveTextForAI } from "@/utils/urlHelper";
import {
  abortableDelay,
  checkAICallLimits,
  resolveCallSettings,
  sendAIConversationRequest,
  extractAndParseJSON,
  AICallOptions,
} from "./aiService";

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
  phase?: "tagging" | "verify";
  verifyCandidatesCount?: number;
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
  verifiedTabsCount?: number;
  correctedTabsCount?: number;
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
  const title = redactSensitiveTextForAI(
    (tab.title || "").trim().replace(/\s+/g, " ").slice(0, 72) || "无标题"
  );
  const hintSuffix = clusterHint ? ` [簇:${redactSensitiveTextForAI(clusterHint)}]` : "";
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
  const loc = domain ? `${domain}${pathSnippet}` : cleanUrlForAI(tab.url || "").slice(0, 64);
  return `- [${tab.id}] (${loc}) ${title}${hintSuffix}`;
}

/**
 * 构造单批逐页打标提示词（带固定词表约束及可选微簇上下文线索）
 */
export function buildTabTaggingPrompt(
  batchTabs: SideberyTab[],
  config: AITaggingConfig,
  activeVocabulary: string[],
  options?: { clusterHints?: Record<string, string>; allowUncertainFlag?: boolean; customSystemPrompt?: string }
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
  const uncertainHint = options?.allowUncertainFlag
    ? '若对某页归类把握不足，可在对象中可选附带 "uncertain": true。'
    : "";

  const baseTaggingPrompt = options?.customSystemPrompt?.trim() || DEFAULT_TAB_TAGGING_PROMPT;
  const systemPrompt = `${baseTaggingPrompt}
规则：
1. 必须覆盖输入的每一个 tabId，tabId 原样返回，禁止遗漏或编造 ID。
${vocabRule}${clusterRule}
3. 每个标签页最多 ${maxTags} 个标签，不要加 # 号。词表没有证据支持的标签时返回 tags: []；仍返回该 tabId。词表中存在“待读”“待归档”等词不代表页面具有该用户状态。
4. ${uncertainHint}仅输出一个合法的 \`\`\`json [ ... ] \`\`\` 数组，不要输出省略号或多余解释：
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
  /**
   * Covered tabIds for which the model explicitly returned no usable tags
   * (e.g. `tags: []`). Callers use this to clear stale tags instead of
   * treating the page as untouched.
   */
  emptyTabIds: Set<string>;
  /** Valid tabIds explicitly marked uncertain / lowConfidence by the model (when provided). */
  uncertainTabIds: Set<string>;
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
  const emptyTabIds = new Set<string>();
  const uncertainTabIds = new Set<string>();

  for (const item of items) {
    const tabId = String(
      item?.tabId ?? item?.tab_id ?? item?.id ?? ""
    ).trim();
    if (!tabId || !validTabIds.has(tabId)) continue;
    coveredTabIds.add(tabId);

    if (
      item?.uncertain === true ||
      item?.lowConfidence === true ||
      (typeof item?.confidence === "number" && item.confidence < 0.6)
    ) {
      uncertainTabIds.add(tabId);
    }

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
    } else {
      emptyTabIds.add(tabId);
    }
  }

  return { tags, coveredTabIds, emptyTabIds, uncertainTabIds };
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

export type VerificationReason =
  | "uncovered"
  | "empty_in_cluster"
  | "cluster_conflict"
  | "uncertain";

export interface VerificationCandidate {
  tab: SideberyTab;
  reason: VerificationReason;
  currentTags: string[];
  clusterLabel?: string;
  clusterDominantTag?: string;
  clusterSamples?: string[];
}

const VERIFICATION_PRIORITY: Record<VerificationReason, number> = {
  uncovered: 1,
  empty_in_cluster: 2,
  cluster_conflict: 3,
  uncertain: 4,
};

const VERIFICATION_REASON_LABELS: Record<VerificationReason, string> = {
  uncovered: "首轮遗漏",
  empty_in_cluster: "簇内空标",
  cluster_conflict: "同簇主标签冲突",
  uncertain: "模型低置信",
};

/**
 * 收集 Option C 复核候选池（带上限安全阀）：
 * 按「首轮遗漏 > 簇内空标 > 同簇主标签冲突 > 模型低置信」排序并去重。
 */
export function collectVerificationCandidates(
  tabs: SideberyTab[],
  tabTags: Record<string, string[]>,
  options: {
    config: AITaggingConfig;
    clusterReport?: ClusterCompressionReport | null;
    uncoveredTabIds?: Set<string>;
    emptyTaggedIds?: Set<string>;
    uncertainTabIds?: Set<string>;
    maxVerifyCount?: number;
  }
): VerificationCandidate[] {
  const eligible = getEligibleTabsForTagging(tabs, options.config);
  if (eligible.length === 0) return [];

  const statusTagSet = getStatusTagSet(options.config);
  const clusterMetaByTab = new Map<
    string,
    { label?: string; dominantTag?: string; samples?: string[] }
  >();

  if (options.clusterReport?.clusters?.length) {
    for (const cluster of options.clusterReport.clusters) {
      if (cluster.cohesionReason === "tail_misc" || cluster.cohesionReason === "group_subtree") {
        continue;
      }
      const cleanedLabel = redactSensitiveTextForAI(
        String(cluster.labelHint || "")
          .replace(/^(?:🏷️|📁|🌲|📌)\s*/u, "")
          .trim()
          .slice(0, 24)
      );
      const samples = cluster.sampleTitles.slice(0, 2).map((s) => redactSensitiveTextForAI(s));

      const topicFreq = new Map<string, number>();
      let taggedInCluster = 0;
      for (const rawId of cluster.tabIds) {
        const tid = String(rawId);
        const tags = tabTags[tid] || [];
        const primaryTopic = tags.find((t) => !statusTagSet.has(String(t || "").trim()));
        if (!primaryTopic) continue;
        taggedInCluster += 1;
        topicFreq.set(primaryTopic, (topicFreq.get(primaryTopic) || 0) + 1);
      }

      let dominantTag: string | undefined;
      if (taggedInCluster >= 3 && topicFreq.size > 0) {
        const sorted = Array.from(topicFreq.entries()).sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
        );
        if (sorted[0][1] >= 2 && sorted[0][1] / taggedInCluster >= 0.6) {
          dominantTag = sorted[0][0];
        }
      }

      for (const rawId of cluster.tabIds) {
        clusterMetaByTab.set(String(rawId), {
          label: cleanedLabel || undefined,
          dominantTag,
          samples: samples.length > 0 ? samples : undefined,
        });
      }
    }
  }

  const picked = new Map<string, VerificationCandidate>();
  const register = (tab: SideberyTab, reason: VerificationReason, currentTags: string[], meta?: { label?: string; dominantTag?: string; samples?: string[] }) => {
    const tid = String(tab.id);
    const prev = picked.get(tid);
    if (prev && VERIFICATION_PRIORITY[prev.reason] <= VERIFICATION_PRIORITY[reason]) {
      return;
    }
    picked.set(tid, {
      tab,
      reason,
      currentTags,
      clusterLabel: meta?.label,
      clusterDominantTag: meta?.dominantTag,
      clusterSamples: meta?.samples,
    });
  };

  for (const tab of eligible) {
    const tid = String(tab.id);
    const currentTags = tabTags[tid] || [];
    const topicTags = currentTags.filter((t) => !statusTagSet.has(String(t || "").trim()));
    const meta = clusterMetaByTab.get(tid);

    if (options.uncoveredTabIds?.has(tid)) {
      register(tab, "uncovered", currentTags, meta);
    }
    if (options.emptyTaggedIds?.has(tid) && (meta?.dominantTag || meta?.label)) {
      register(tab, "empty_in_cluster", currentTags, meta);
    }
    if (
      meta?.dominantTag &&
      topicTags.length > 0 &&
      !topicTags.includes(meta.dominantTag)
    ) {
      register(tab, "cluster_conflict", currentTags, meta);
    }
    if (options.uncertainTabIds?.has(tid)) {
      register(tab, "uncertain", currentTags, meta);
    }
  }

  const cap =
    options.maxVerifyCount ??
    Math.min(120, Math.max(20, Math.ceil(eligible.length * 0.25)));

  return Array.from(picked.values())
    .sort((a, b) => VERIFICATION_PRIORITY[a.reason] - VERIFICATION_PRIORITY[b.reason])
    .slice(0, cap);
}

/**
 * 构造 Option C 邻域对照复核提示词（带防从众误纠约束）
 */
export function buildTagVerificationPrompt(
  candidates: VerificationCandidate[],
  config: AITaggingConfig,
  activeVocabulary: string[]
): { systemPrompt: string; userPrompt: string } {
  const maxTags = Math.max(1, Math.min(3, Math.round(config.maxTagsPerTab || 2)));
  const vocab = normalizeTagVocabulary(activeVocabulary);
  const vocabRule = config.strictVocabulary && vocab.length > 0
    ? `2. **严格词表约束**：所有标签必须严格从以下固定词表中选择：\n   [${vocab.join("、")}]`
    : vocab.length > 0
      ? `2. **参考词表约束**：优先从以下词表选择标签；仅当词表完全无法表达时才可补充 2–5 字通用标签：\n   [${vocab.join("、")}]`
      : `2. 分配 2–5 字的简短准确主题标签。`;

  const systemPrompt = `你是浏览器标签页打标复核员。输入页面在首轮打标中出现遗漏、空标、低置信或与所属本地微簇主流标签冲突。${AI_EVIDENCE_POLICY}
规则：
1. 必须覆盖输入的每一个 tabId，原样返回，禁止编造 ID。
${vocabRule}
3. **防从众偏见**：请逐页对比「当前标签」与「同簇主流及同簇样本」：若确因语境缺失导致漏标或误标，请输出更准确的标签；若页面自身标题与网址明确属于独立跨主题（真异类），请坚持其真实标签，严禁无证据盲目迎合同簇。
4. 每个标签页最多 ${maxTags} 个标签，不要加 # 号；仍无明确证据时返回 tags: []。仅输出合法的 \`\`\`json [ ... ] \`\`\` 数组。`;

  const lines = candidates.map((c) => {
    const base = formatTabCompactForTagging(c.tab, config.includeUrls);
    const cur = c.currentTags.length > 0 ? c.currentTags.join(",") : "无";
    const clusterParts: string[] = [];
    if (c.clusterLabel) clusterParts.push(c.clusterLabel);
    if (c.clusterDominantTag) clusterParts.push(`主流:${c.clusterDominantTag}`);
    if (c.clusterSamples?.length) clusterParts.push(`样本:${c.clusterSamples.join(" / ").slice(0, 48)}`);
    const clusterDesc = clusterParts.length > 0 ? ` | 同簇:[${clusterParts.join("; ")}]` : "";
    return `${base} | 异常:${VERIFICATION_REASON_LABELS[c.reason]} | 当前:[${cur}]${clusterDesc}`;
  });

  return {
    systemPrompt,
    userPrompt: `请复核以下 ${candidates.length} 个疑难/冲突标签页：\n${lines.join("\n")}`,
  };
}

/**
 * Option A 主流程：全量逐页分批打标 + 固定词表约束 + 可选 Option C 自检复核闭环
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
    verifyLowConfidenceTags?: boolean;
    customSystemPrompt?: string;
    /** Reads persisted daily usage (e.g. from config store) so mid-run limits include prior calls. */
    getUsageStats?: () => AIUsageStats | undefined;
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
  const verifyEnabled =
    options?.verifyLowConfidenceTags ?? Boolean(taggingConfig.verifyLowConfidenceTags);
  const mergedTags: Record<string, string[]> = {};
  const dynamicVocab = [...vocabulary];
  const dynamicVocabSet = new Set(dynamicVocab);
  const uncoveredPool = new Set<string>();
  const emptyTaggedPool = new Set<string>();
  const uncertainPool = new Set<string>();
  let completedTabs = 0;
  let failedBatches = 0;
  let failedTabs = 0;
  let uncoveredTabs = 0;

  // Daily call/token limits are re-checked before every batch and verification request.
  const limitSettings: AICallSettings = {
    ...resolveCallSettings(aiConfig, "light"),
    minIntervalSeconds: 0,
  };
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
  const baselineUsage = options?.getUsageStats?.();
  const baselineSameDay = baselineUsage?.date === todayKey;
  let runCallCount = 0;
  let runPromptTokens = 0;
  let runCompletionTokens = 0;
  const assertWithinCallLimits = () => {
    const usage: AIUsageStats = {
      date: todayKey,
      callsToday: (baselineSameDay ? baselineUsage!.callsToday : 0) + runCallCount,
      totalCalls: (baselineSameDay ? baselineUsage!.totalCalls : 0) + runCallCount,
      promptTokensToday: (baselineSameDay ? baselineUsage!.promptTokensToday : 0) + runPromptTokens,
      completionTokensToday:
        (baselineSameDay ? baselineUsage!.completionTokensToday : 0) + runCompletionTokens,
    };
    const limit = checkAICallLimits(limitSettings, usage);
    if (!limit.ok) {
      const err = new Error(
        `AI 打标已中止：${limit.reason || "已达到今日调用或 Token 限额，请稍后重试"}`
      );
      err.name = "AILimitError";
      throw err;
    }
  };
  const trackedOptions: AICallOptions = {
    ...options,
    onUsage: (u) => {
      runPromptTokens += Number(u?.promptTokens) || 0;
      runCompletionTokens += Number(u?.completionTokens) || 0;
      options?.onUsage?.(u);
    },
  };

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
      verifiedTabsCount: 0,
      correctedTabsCount: 0,
    };
  }

  for (let idx = 0; idx < batches.length; idx++) {
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    assertWithinCallLimits();
    const batchIntervalMs =
      idx > 0
        ? Math.min(Math.max(Number(aiConfig.callSettings?.minIntervalSeconds ?? 0), 0), 10) * 1000
        : 0;
    if (batchIntervalMs > 0) {
      await abortableDelay(batchIntervalMs, options?.signal);
    }
    const batch = batches[idx];
    const validIds = new Set(batch.map((t) => String(t.id)));
    const { systemPrompt, userPrompt } = buildTabTaggingPrompt(
      batch,
      taggingConfig,
      dynamicVocab,
      { clusterHints, allowUncertainFlag: verifyEnabled, customSystemPrompt: options?.customSystemPrompt }
    );

    try {
      runCallCount += 1;
      const raw = await sendAIConversationRequest(
        aiConfig,
        systemPrompt,
        [{ role: "user", content: userPrompt }],
        { ...trackedOptions, taskKind: "light" }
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
        for (const id of validIds) uncoveredPool.add(id);
      } else {
        if (covered < batch.length) {
          uncoveredTabs += batch.length - covered;
          for (const id of validIds) {
            if (!parsedBatch.coveredTabIds.has(id)) uncoveredPool.add(id);
          }
        }
        for (const id of parsedBatch.coveredTabIds) {
          if (!parsedBatch.tags[id]?.length) {
            emptyTaggedPool.add(id);
            // Explicit empty result: keep an empty entry so callers clear any
            // stale tags previously stored for this tab.
            mergedTags[id] = [];
          }
        }
        for (const id of parsedBatch.uncertainTabIds) {
          uncertainPool.add(id);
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
      for (const id of validIds) uncoveredPool.add(id);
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
      phase: "tagging",
    });
  }

  let verifiedTabsCount = 0;
  let correctedTabsCount = 0;

  if (verifyEnabled && !options?.signal?.aborted) {
    const combinedSnapshotTags = {
      ...(options?.existingTabTags || {}),
      ...mergedTags,
    };
    const candidates = collectVerificationCandidates(tabs, combinedSnapshotTags, {
      config: taggingConfig,
      clusterReport: options?.clusterReport,
      uncoveredTabIds: uncoveredPool,
      emptyTaggedIds: emptyTaggedPool,
      uncertainTabIds: uncertainPool,
    });

    if (candidates.length > 0) {
      const verifyBatchSize = Math.max(
        10,
        Math.min(120, Math.round(taggingConfig.batchSize || 80))
      );
      const statusTagSet = getStatusTagSet(taggingConfig);
      const maxTags = Math.max(1, Math.min(3, Math.round(taggingConfig.maxTagsPerTab || 2)));
      const verifyBatches: VerificationCandidate[][] = [];
      for (let i = 0; i < candidates.length; i += verifyBatchSize) {
        verifyBatches.push(candidates.slice(i, i + verifyBatchSize));
      }

      for (let vIdx = 0; vIdx < verifyBatches.length; vIdx++) {
        if (options?.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        assertWithinCallLimits();
        const verifyIntervalMs =
          Math.min(Math.max(Number(aiConfig.callSettings?.minIntervalSeconds ?? 0), 0), 10) * 1000;
        if (verifyIntervalMs > 0) {
          await abortableDelay(verifyIntervalMs, options?.signal);
        }
        const vBatch = verifyBatches[vIdx];
        const validVerifyIds = new Set(vBatch.map((c) => String(c.tab.id)));

        options?.onProgress?.({
          currentBatch: vIdx + 1,
          totalBatches: verifyBatches.length,
          completedTabs: verifiedTabsCount,
          totalTabs: candidates.length,
          tagsMap: { ...mergedTags },
          failedBatches,
          failedTabs,
          uncoveredTabs,
          phase: "verify",
          verifyCandidatesCount: candidates.length,
        });

        try {
          const { systemPrompt, userPrompt } = buildTagVerificationPrompt(
            vBatch,
            taggingConfig,
            dynamicVocab
          );
          runCallCount += 1;
          const raw = await sendAIConversationRequest(
            aiConfig,
            systemPrompt,
            [{ role: "user", content: userPrompt }],
            { ...trackedOptions, taskKind: "light" }
          );
          const parsedVerify = parseTaggingBatchResponseDetailed(raw, validVerifyIds, {
            ...taggingConfig,
            vocabulary: dynamicVocab,
          });
          verifiedTabsCount += parsedVerify.coveredTabIds.size;

          const applyVerifiedTags = (tid: string, newTopicOrMixedTags: string[]) => {
            const prevTags = combinedSnapshotTags[tid] || [];
            const prevStatus = prevTags.filter((t) => statusTagSet.has(String(t || "").trim()));
            const nextStatusIncluded = new Set(newTopicOrMixedTags);
            const preservedStatus = prevStatus.filter((s) => !nextStatusIncluded.has(s));
            const nextTags =
              preservedStatus.length > 0
                ? [...newTopicOrMixedTags, ...preservedStatus].slice(
                    0,
                    Math.max(maxTags, newTopicOrMixedTags.length + preservedStatus.length)
                  )
                : newTopicOrMixedTags;

            if (JSON.stringify(nextTags) !== JSON.stringify(prevTags)) {
              correctedTabsCount += 1;
            }
            mergedTags[tid] = nextTags;
            combinedSnapshotTags[tid] = nextTags;

            if (!taggingConfig.strictVocabulary) {
              for (const tag of nextTags) {
                if (!dynamicVocabSet.has(tag)) {
                  dynamicVocabSet.add(tag);
                  dynamicVocab.push(tag);
                }
              }
            }
          };

          for (const [tid, newTopicOrMixedTags] of Object.entries(parsedVerify.tags)) {
            applyVerifiedTags(tid, newTopicOrMixedTags);
          }
          // Explicit empty verification result clears previous topic tags
          // (status tags are preserved by applyVerifiedTags).
          for (const tid of parsedVerify.emptyTabIds) {
            applyVerifiedTags(tid, []);
          }
        } catch (err: any) {
          if (err?.name === "AbortError" || options?.signal?.aborted) throw err;
          // Verification failure should not discard primary-pass tags.
        }

        options?.onProgress?.({
          currentBatch: vIdx + 1,
          totalBatches: verifyBatches.length,
          completedTabs: verifiedTabsCount,
          totalTabs: candidates.length,
          tagsMap: { ...mergedTags },
          failedBatches,
          failedTabs,
          uncoveredTabs,
          phase: "verify",
          verifyCandidatesCount: candidates.length,
        });
      }
    }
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
    verifiedTabsCount,
    correctedTabsCount,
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

/**
 * Builds a lightweight prompt that proposes 10~15 reusable topic tags from a
 * snapshot's micro-cluster summary. Status tags are explicitly excluded.
 */
export function buildVocabularySuggestionPrompt(
  clusterReport: ClusterCompressionReport,
  taggingConfig?: Partial<AITaggingConfig>,
  excludeTags?: string[]
): { systemPrompt: string; userPrompt: string } {
  const statusList = Array.from(getStatusTagSet(taggingConfig));
  const excludeList = normalizeTagVocabulary(excludeTags || []).slice(0, 40);
  const excludeNote =
    statusList.length > 0 ? `不要输出工作流状态词（例如：${statusList.join("、")}）。` : "";
  const avoidNote =
    excludeList.length > 0 ? `\n4. 尽量避开以下已有或已看过的词，给出新的互补主题：${excludeList.join("、")}。` : "";

  const systemPrompt = `你是浏览器标签页词表设计助手。请根据快照的微簇摘要提炼 10~15 个简洁、可复用的中文主题标签（每个 2~6 字）。${AI_EVIDENCE_POLICY}
要求：
1. 覆盖输入中出现的主要领域与主题，不要编造不存在的类别。
2. 标签之间语义清晰互斥，避免近义词重复。
3. ${excludeNote}${avoidNote}
5. 仅输出一个合法的 \`\`\`json ["标签1", "标签2", ...] \`\`\` 字符串数组。`;

  const lines = (clusterReport.clusters || [])
    .slice(0, 35)
    .map((c) => {
      const doms = c.domains.slice(0, 3).join(", ");
      const titles = c.sampleTitles
        .slice(0, 2)
        .map((s) => redactSensitiveTextForAI(s))
        .join(" / ");
      return `- ${redactSensitiveTextForAI(c.labelHint)} (${c.tabCount}页) [${doms}]${titles ? ` 示例: ${titles}` : ""}`;
    });

  const userPrompt = `当前快照共 ${clusterReport.nonExemptCount} 个有效标签页，压缩为 ${clusterReport.clusters.length} 个微簇：\n${lines.join("\n")}`;
  return { systemPrompt, userPrompt };
}

/**
 * Parses and cleans AI-suggested tag vocabulary, deduplicating entries and
 * stripping configured workflow status tags.
 */
export function parseVocabularySuggestionResponse(
  rawResponse: string,
  taggingConfig?: Partial<AITaggingConfig>,
  maxTags = 18
): string[] {
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const parsed = extractAndParseJSON(withoutThink);
  const rawArray: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.tags)
      ? parsed.tags
      : Array.isArray(parsed?.vocabulary)
        ? parsed.vocabulary
        : [];

  const stringItems = rawArray
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim());
  const normalized = normalizeTagVocabulary(stringItems);
  const statusSet = getStatusTagSet(taggingConfig);
  return normalized.filter((tag) => !statusSet.has(tag)).slice(0, Math.max(1, maxTags));
}

/**
 * Generates candidate fixed tag vocabulary from the current snapshot using the
 * lightweight batch task policy.
 */
export async function generateTagVocabularyWithAI(
  config: AIConfig,
  clusterReport: ClusterCompressionReport,
  taggingConfig?: Partial<AITaggingConfig>,
  options?: AICallOptions & { excludeTags?: string[] }
): Promise<string[]> {
  const { systemPrompt, userPrompt } = buildVocabularySuggestionPrompt(
    clusterReport,
    taggingConfig,
    options?.excludeTags
  );
  const raw = await sendAIConversationRequest(
    config,
    systemPrompt,
    [{ role: "user", content: userPrompt }],
    {
      ...options,
      taskKind: "light",
    }
  );
  return parseVocabularySuggestionResponse(raw, taggingConfig);
}
