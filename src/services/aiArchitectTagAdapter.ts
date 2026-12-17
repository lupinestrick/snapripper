import type { AITaggingConfig } from "@/types/ai";
import type { SideberyTab } from "@/types/sidebery";
import { getStatusTagSet } from "./aiTaggingService";

export interface ArchitectTagSignals {
  enabled: boolean;
  /** Valid non-group tabId -> topic-only tags (status tags stripped) */
  topicTagsByTab: Record<string, string[]>;
  /** Count of tabs in current snapshot that carry >= 1 usable topic tag */
  taggedTabCount: number;
  /** Count of tabs in current snapshot that carry any AI tag (topic or status) */
  rawTaggedTabCount: number;
  /** Count of status-tag occurrences filtered out before reaching AI Architect */
  filteredStatusTagCount: number;
}

/**
 * 架构师信号适配器：
 * 从全局语义打标产物 (aiTabTags) 中提取仅面向主题结构的线索，
 * 按开关门控、剔除失效 tabId，并过滤工作流状态词（如「待读」「待归档」），
 * 防止状态标签污染 AI 架构师的微簇聚类与拆簇提示词。
 */
export function buildArchitectTagSignals(
  tabs: SideberyTab[],
  rawAiTabTags: Record<string, string[]> | undefined,
  taggingConfig?: Partial<AITaggingConfig>,
  options?: { enabled?: boolean }
): ArchitectTagSignals {
  const enabled = options?.enabled ?? true;
  if (!rawAiTabTags || typeof rawAiTabTags !== "object") {
    return {
      enabled,
      topicTagsByTab: {},
      taggedTabCount: 0,
      rawTaggedTabCount: 0,
      filteredStatusTagCount: 0,
    };
  }

  const validTabIds = new Set(
    tabs.filter((t) => !t.isGroup).map((t) => String(t.id))
  );
  const statusTagSet = getStatusTagSet(taggingConfig);

  const topicTagsByTab: Record<string, string[]> = {};
  let rawTaggedTabCount = 0;
  let taggedTabCount = 0;
  let filteredStatusTagCount = 0;

  for (const [tabId, tags] of Object.entries(rawAiTabTags)) {
    const key = String(tabId);
    if (!validTabIds.has(key) || !Array.isArray(tags) || tags.length === 0) {
      continue;
    }

    const cleanedTags = tags
      .map((tag) => String(tag || "").trim())
      .filter(Boolean);
    if (cleanedTags.length === 0) continue;

    rawTaggedTabCount += 1;

    const topicTags: string[] = [];
    for (const tag of cleanedTags) {
      if (statusTagSet.has(tag)) {
        filteredStatusTagCount += 1;
      } else {
        topicTags.push(tag);
      }
    }

    if (enabled && topicTags.length > 0) {
      topicTagsByTab[key] = topicTags;
      taggedTabCount += 1;
    }
  }

  return {
    enabled,
    topicTagsByTab,
    taggedTabCount,
    rawTaggedTabCount,
    filteredStatusTagCount,
  };
}

/**
 * 为微簇拆簇等按页提示词读取经过适配器过滤后的主题标签（尊重开关与状态词隔离）
 */
export function getTopicTagsForTab(
  signals: ArchitectTagSignals | undefined,
  tabId: string | number
): string[] | undefined {
  if (!signals?.enabled) return undefined;
  const tags = signals.topicTagsByTab[String(tabId)];
  return tags && tags.length > 0 ? tags : undefined;
}
