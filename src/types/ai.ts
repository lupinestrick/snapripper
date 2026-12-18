import { SideberySnapshot, CategorizationRule } from "./sidebery";

export type BuiltinAIProviderKey = "deepseek" | "claude" | "openai" | "gemini";
export type AIProviderKey = BuiltinAIProviderKey | "custom" | (string & {});
export type AIProtocolType = "openai" | "anthropic" | "gemini";

export interface CustomAIProvider {
  id: string;
  name: string;
  type: AIProtocolType;
  baseUrl: string;
  model: string;
}

export interface AIProviderPreset {
  name: string;
  baseUrl: string;
  model: string;
  models: string[];
  type: AIProtocolType;
}

export const BUILTIN_PROVIDER_KEYS: BuiltinAIProviderKey[] = [
  "deepseek",
  "claude",
  "openai",
  "gemini",
];

export const AI_PROVIDERS: Record<string, AIProviderPreset> = {
  deepseek: {
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    models: ["deepseek-flash", "deepseek-v4-pro"],
    type: "openai",
  },
  claude: {
    name: "Claude",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-fable-5-1",
    models: [
      "claude-fable-5-1",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ],
    type: "anthropic",
  },
  openai: {
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-6-astra",
    models: ["gpt-6-astra", "gpt-6.1-sol", "gpt-6-luna"],
    type: "openai",
  },
  gemini: {
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-3.8-flash",
    models: ["gemini-3.8-flash", "gemini-4-argon"],
    type: "gemini",
  },
  custom: {
    name: "自定义接口",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    models: [],
    type: "openai",
  },
};

export type AICallPreset = "eco" | "balanced" | "deep" | "custom";
export type AIReasoningEffort = "off" | "auto" | "low" | "medium" | "high";
export type AICallTaskKind = "heavy" | "light";

export interface AICallSettings {
  preset: AICallPreset;
  temperature: number;
  maxTokens?: number;
  maxContextTokens?: number;
  reasoningEffort?: AIReasoningEffort;
  timeoutSeconds: number;
  maxHistoryTurns: number;
  minIntervalSeconds: number;
  dailyCallLimit: number;
  /** 每日 Token 预算上限（0 或 undefined 表示不限） */
  dailyTokenLimit?: number;
  /** 批打标/微簇精炼等结构化轻任务自动采用低温度与轻量推理（默认开启） */
  lightweightBatchMode?: boolean;
}

export interface AIUsageStats {
  date: string;
  callsToday: number;
  totalCalls: number;
  promptTokensToday: number;
  completionTokensToday: number;
  lastCallAt?: number;
}

export interface AIConfig {
  provider: AIProviderKey;
  baseURL: string;
  apiKey: string;
  model: string;
  temperature?: number;
  type?: AIProtocolType;
  callSettings?: AICallSettings;
  /**
   * 各 API 选项独立的密钥映射池（如 deepseek, claude, openai, gemini, custom_openai, custom_anthropic）
   */
  apiKeys?: Record<string, string>;
  /**
   * 各 API 选项独立的 Base URL 映射池
   */
  baseURLs?: Record<string, string>;
  /**
   * 各 API 选项独立选中的模型映射池
   */
  models?: Record<string, string>;
  /**
   * 各 API 选项置顶的常用模型列表映射池
   */
  pinnedModels?: Record<string, string[]>;
  /**
   * 各 API 选项最近拉取的可用模型缓存列表
   */
  cachedModels?: Record<string, string[]>;
  /**
   * 用户通过「+」自定义添加的供应商列表
   */
  customProviders?: CustomAIProvider[];
}

export interface AIDropdownSettings {
  visibleProviders: string[];
  maxDropdownModels: number;
}

export interface CategoryProportion {
  id: string;
  name: string;
  color: string;
  ratio: number; // percentage (0 - 100)
  targetRatio?: number;
  description: string;
  matchCount: number;
  keywords?: string[];
  associatedRuleId?: string;
}

export interface ProportionReport {
  totalAnalyzed: number;
  excludedCount: number;
  categories: CategoryProportion[];
  suggestedAction?: string;
}

export interface TabClassificationResult {
  tabId: string | number;
  categoryId: string;
  categoryName: string;
  confidence?: number;
}

export interface AIProcessedCache {
  originalSnapshot: SideberySnapshot;
  processedSnapshot: SideberySnapshot;
  timestamp: number;
  categoryNames: string[];
  classificationMap: Record<string, string>; // tabId -> categoryName
  generatedRules?: CategorizationRule[];
  summary: {
    total: number;
    categorizedCount: number;
    uncategorizedCount: number;
    categoryCounts: Record<string, number>;
  };
  targetMode: "tree" | "panel";
  targetPanelId?: string;
  /** Tab ids (including locked-panel tabs) that must stay in place when the
   * tree preview is re-derived from a different target mode. */
  excludedTabIds?: string[];
  /** Panels whose tabs must stay in place. */
  excludedPanelIds?: string[];
  /** Per-category overrides used by the tree path. */
  categoryMeta?: Record<
    string,
    { targetPanelId?: string; color?: string; createGroup?: boolean }
  >;
}

export type ClusterGranularity = "coarse" | "balanced" | "fine";

export type ClusterCohesionReason =
  | "group_subtree"
  | "tree_subtree"
  | "domain_path"
  | "semantic_topic"
  | "tail_misc";

export interface TabMicroCluster {
  /** Local-only source clusters represented by a compact summary. Never sent in the AI digest. */
  members?: TabMicroCluster[];
  id: string;
  labelHint: string;
  tabIds: string[];
  tabCount: number;
  domains: string[];
  sampleTitles: string[];
  sourcePanelIds: string[];
  sourcePanelNames: string[];
  cohesionReason: ClusterCohesionReason;
  keywords: string[];
  /** 共享自逐页 AI 打标的高频词表标签汇总 */
  aiTags?: string[];
}

export interface ClusterCompressionReport {
  excludedPanelIds?: string[];
  totalTabs: number;
  nonExemptCount: number;
  exemptProtectedCount: number;
  granularity: ClusterGranularity;
  clusters: TabMicroCluster[];
  compressionRatio: number;
  emptyPanelNames: string[];
  activePanels: { id: string; name: string; count: number; pct: string }[];
  treeDepthDistribution: Record<number, number>;
}

export interface ReorganizationCategory {
  name: string;
  description?: string;
  clusterIds?: string[];
  matchDomains?: string[];
  matchKeywords?: string[];
  targetPanelId?: string;
  targetPanelName?: string;
  color?: string;
  createGroup?: boolean;
  estimatedCount?: number;
}

export interface ReorganizationScheme {
  id: string;
  name: string;
  strategy: string;
  tags?: string[];
  categories: ReorganizationCategory[];
  excludedClusterIds?: string[];
  /** 被单独移出整理范围、保留在原位的标签 ID（不影响所属微簇的其他标签） */
  excludedTabIds?: string[];
  granularity?: ClusterGranularity;
  pros?: string[];
  cons?: string[];
  targetMode?: "tree" | "panel";
}

export interface ArchitectDirectionChip {
  id: string;
  label: string;
  prompt: string;
  description?: string;
}

export interface AIMergeReportItem {
  tabId: string | number;
  title: string;
  url: string;
  domain: string;
  fromPanelId: string;
  fromPanelName: string;
  toPanelId: string;
  toPanelName: string;
  toCategoryName: string;
}

export interface AIMergeCategorySummary {
  categoryName: string;
  targetPanelId: string;
  targetPanelName: string;
  tabCount: number;
  movedAcrossPanelsCount: number;
  sampleTitles: string[];
}

export interface AIMergeReport {
  id: string;
  timestamp: number;
  totalTabs: number;
  categorizedCount: number;
  movedAcrossPanelsCount: number;
  unchangedCount: number;
  categories: AIMergeCategorySummary[];
  items: AIMergeReportItem[];
}

export interface ThinkingTraceStep {
  stage: "cluster" | "model" | "verify";
  title: string;
  summary: string;
  detail?: string;
  durationMs?: number;
  status?: "pending" | "running" | "done" | "error";
}

export interface ThinkingTrace {
  modelName?: string;
  providerName?: string;
  durationMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoning?: string;
  steps: ThinkingTraceStep[];
}

export interface CategorySkeletonItem {
  name: string;
  description?: string;
}

export interface CategorySkeletonPreset {
  id: string;
  name: string;
  categories: CategorySkeletonItem[];
}

export interface ArchitectCorrectionExample {
  clusterLabel: string;
  domains: string[];
  targetCategory: string;
  timestamp: number;
}

export interface SchemeOutlineCategory {
  name: string;
  description?: string;
  expectedThemes: string[];
}

export interface SchemeOutline {
  categories: SchemeOutlineCategory[];
  notes?: string;
}

export interface ArchitectGrillOption {
  id: string;
  label: string;
  answerText: string;
  isRecommended?: boolean;
}

export interface ArchitectGrillQuestion {
  id: string;
  title: string;
  question: string;
  options: ArchitectGrillOption[];
}

export interface ArchitectGrillRound {
  round: number;
  done: boolean;
  summary?: string;
  questions: ArchitectGrillQuestion[];
  suggestedSkeleton?: CategorySkeletonItem[];
}

export interface AIChatMessage {
  id: string;
  sender: "user" | "assistant" | "system";
  timestamp: number;
  text: string;
  schemes?: ReorganizationScheme[];
  outline?: SchemeOutline;
  grillRound?: ArchitectGrillRound;
  directionChips?: ArchitectDirectionChip[];
  mergeReport?: AIMergeReport;
  schemeReports?: Record<string, ClusterCompressionReport>;
  clusterReport?: ClusterCompressionReport;
  appliedSchemeId?: string;
  thinkingTrace?: ThinkingTrace;
}

export interface AIChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: AIChatMessage[];
}

export interface AITaggingConfig {
  /** 是否启用 Option A：全量逐页分批打标 */
  enabled: boolean;
  /** 每批发送给 AI 的标签页数量 */
  batchSize: number;
  /** 每个标签页最多分配的标签数量 */
  maxTagsPerTab: number;
  /** 固定/种子标签词表 */
  vocabulary: string[];
  /** 被视为用户工作流状态的词（保留在工作台筛选，不参与 AI 架构师主题聚类） */
  statusTags?: string[];
  /** 是否严格限制 AI 只能从固定词表中选标签 */
  strictVocabulary: boolean;
  /** 是否在提示词中包含网址域名与路径 */
  includeUrls: boolean;
  /** 是否跳过置顶页与浏览器内部豁免页 */
  skipPinnedAndExempt: boolean;
  /** 是否开启微簇双向协同（簇先验加速并校准打标，已有主题标签反向辅助微簇精炼） */
  clusterCoupling?: boolean;
  /** 是否开启 Option C 低置信与微簇冲突复核闭环（默认关闭） */
  verifyLowConfidenceTags?: boolean;
}
