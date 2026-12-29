import { parseRulesImport, prepareRulesImport, type RuleImportMode, type RuleValidationContext } from "@/services/ruleValidation";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { AIConfig, AI_PROVIDERS, AIProviderKey, AIProtocolType, AIDropdownSettings, BUILTIN_PROVIDER_KEYS, CustomAIProvider, AICallPreset, AICallSettings, AIUsageStats, AITaggingConfig, CategorySkeletonPreset, ArchitectCorrectionExample } from "@/types/ai";
import { getAPIKeySlot, getProviderMeta } from "@/services/aiService";
import { CategorizationRule, RulesSettings } from "@/types/sidebery";
import { DEFAULT_RULES_SETTINGS } from "@/services/ruleEngine";
import { DomainMergeConfig, DEFAULT_DOMAIN_MERGE_CONFIG } from "@/services/domainMergeEngine";
import { AIPromptsConfig, DEFAULT_AI_PROMPTS } from "@/constants/aiPrompts";
import type { DedupKeepStrategy } from "@/services/treeOperations";
import { setCustomExemptPatterns, setRedactSensitiveForAI } from "@/utils/urlHelper";
import { createDebouncedPersistStorage } from "./debouncedPersistStorage";
import { CONFIG_STORAGE_KEY } from "@/constants/storageKeys";
import type { ConfigBackupSource } from "@/types/backup";
import { parseBoardClosedPanels, parseBoardColumns } from "@/services/boardConditions";

import {
  AppTheme,
  CatppuccinAccentName,
  DEFAULT_CATPPUCCIN_ACCENT,
  DEFAULT_NORD_AURORA_ACCENT,
  DEFAULT_NORD_FROST_ACCENT,
  DEFAULT_PARK_ACCENT,
  DEFAULT_PARK_CUSTOM_ACCENT,
  NordAuroraAccentName,
  NordFrostAccentName,
  ParkAccentName,
  ThemeFamilyVariants,
  getThemeFamilyByThemeId,
  normalizeAppTheme,
  normalizeCatppuccinAccent,
  normalizeNordAuroraAccent,
  normalizeNordFrostAccent,
  normalizeParkAccent,
  normalizeParkCustomAccent,
  normalizeThemeFamilyVariants,
  resolveThemeFamilyVariant,
} from "@/constants/themes";

export type { AppTheme };
export type AppPage = "workbench" | "process" | "rules" | "ai" | "settings";

export type ProcessScope = "current" | "all" | "selected";

export type WorkbenchPanelLayout = "vertical" | "horizontal" | "dropdown" | "sidebar";
/** Which workbench layout renders: the classic tree, the dense ledger, or the panel board. */
export type WorkbenchStyle = "classic" | "ledger" | "board";
export type AIChatHistoryLayout = "horizontal" | "dropdown" | "sidebar";
export type RulesLayoutMode = "list" | "grid";
export type DialogStyleMode = "drawer" | "classic";
export type DialogBackdropMode = "glass" | "blur" | "dim";
export type MotionMode = "standard" | "reduced" | "off";

export type ClusterOutputMode = "tree" | "tags";

export interface UISettings {
  ruleAssistantActions: import("@/types/sidebery").RuleActionType[];
  ruleAssistantLimit: 0 | 3 | 5;
  ruleAssistantCurrentPanel: boolean;
  ruleAssistantSaveDisabled: boolean;
  ruleAssistantOnlyNewHits: boolean;
  refineGoal: "names" | "names-and-merges";
  refineIncludeTitles: boolean;
  refineIncludeTailClusters?: boolean;
  refineProtectHubDomains?: boolean;
  refineDefaultSyncTags?: boolean;
  clusterOutputMode?: ClusterOutputMode;
  clusterPolicy?: import("@/types/ai").ClusterPolicy;
  lastConfigBackupAt?: number;
  lastCredentialBackupAt?: number;
  lastSnapshotDataBackupAt?: number;
  workbenchDensity?: "compact" | "comfortable";
  workbenchUrlDisplay?: "domain" | "full" | "hidden";
  workbenchShowIndentGuides?: boolean;
  workbenchDimExempt?: boolean;
  workbenchShowAiTags?: boolean;
  workbenchRowActionsMode?: "show" | "hide" | "dynamic";
  toastMode?: "all" | "important";
  toastPosition?: "top-right" | "top-center" | "bottom-right";
  timeDisplayFormat?: "relative" | "absolute";
  dialogStyleMode?: DialogStyleMode;
  dialogBackdropMode?: DialogBackdropMode;
  motionMode?: MotionMode;
  showChangedRowHighlight?: boolean;
  hideSidebarOverviewCard: boolean;
  hideEmptyPanels: boolean;
  workbenchPanelLayout?: WorkbenchPanelLayout;
  workbenchStyle?: WorkbenchStyle;
  aiChatHistoryLayout?: AIChatHistoryLayout;
  aiArchitectCategoryBudget?: "auto" | "compact" | "detailed";
  aiArchitectUseAiTags?: boolean;
  aiArchitectUseRulePriors?: boolean;
  aiArchitectSkipOutline?: boolean;
  aiArchitectFlowMode?: "grill" | "outline" | "direct";
  aiArchitectSkeletonPresets?: CategorySkeletonPreset[];
  aiArchitectActiveSkeletonId?: string;
  /** Editable Category Skeleton draft; undefined falls back to the active preset's categories. */
  aiArchitectSkeletonDraft?: string;
  aiArchitectCorrections?: ArchitectCorrectionExample[];
  rulesLayoutMode?: RulesLayoutMode;
  rulesHideDisabled?: boolean;
  rulesOnlyWithHits?: boolean;
  rulesShowSampleTitles?: boolean;
  resetSnapshotIdOnExport?: boolean;
  resetSnapshotTimeOnExport?: boolean;
  autoCleanEmptyGroups?: boolean;
  dedupKeepStrategy?: DedupKeepStrategy;
  customExemptPatterns?: string[];
  redactSensitiveForAI?: boolean;
  /** Workbench Board Filter Columns, in creation order. */
  boardColumns?: import("@/types/board").BoardFilterColumn[];
  /** Panel Columns the user closed, remembered by panel id and name. */
  boardClosedPanels?: import("@/types/board").BoardClosedPanel[];
  /** COR(82): snapshot / AI chat persistence privacy controls. */
  dataPersistenceMode?: import("./snapshotPersistencePolicy").DataPersistenceMode;
  dataRetentionDays?: number;
}

export const DEFAULT_UI_SETTINGS: UISettings = {
  ruleAssistantActions: ["group", "moveToPanel", "groupAndMove", "exempt"],
  ruleAssistantLimit: 0,
  ruleAssistantCurrentPanel: false,
  ruleAssistantSaveDisabled: false,
  ruleAssistantOnlyNewHits: false,
  refineGoal: "names-and-merges",
  refineIncludeTitles: true,
  refineIncludeTailClusters: false,
  refineProtectHubDomains: true,
  refineDefaultSyncTags: true,
  clusterOutputMode: "tree",
  clusterPolicy: {
    minClusterSize: 2,
    simThreshold: 0.25,
    maxClusters: 38,
    pathBucketMode: "platform",
    protectGroupSubtrees: true,
    protectTreeSubtrees: true,
  },
  workbenchDensity: "compact",
  workbenchUrlDisplay: "domain",
  workbenchShowIndentGuides: true,
  workbenchDimExempt: false,
  workbenchShowAiTags: true,
  workbenchRowActionsMode: "dynamic",
  toastMode: "all",
  toastPosition: "top-right",
  timeDisplayFormat: "relative",
  dialogStyleMode: "drawer",
  dialogBackdropMode: "blur",
  motionMode: "standard",
  showChangedRowHighlight: true,
  hideSidebarOverviewCard: false,
  hideEmptyPanels: false,
  workbenchPanelLayout: "sidebar",
  workbenchStyle: "classic",
  aiChatHistoryLayout: "sidebar",
  aiArchitectCategoryBudget: "auto",
  aiArchitectUseAiTags: true,
  aiArchitectUseRulePriors: false,
  aiArchitectSkipOutline: false,
  aiArchitectFlowMode: "outline",
  aiArchitectSkeletonPresets: [],
  aiArchitectActiveSkeletonId: "",
  aiArchitectSkeletonDraft: undefined,
  aiArchitectCorrections: [],
  rulesLayoutMode: "list",
  rulesHideDisabled: false,
  rulesOnlyWithHits: false,
  rulesShowSampleTitles: false,
  resetSnapshotIdOnExport: false,
  resetSnapshotTimeOnExport: false,
  autoCleanEmptyGroups: false,
  dedupKeepStrategy: "first",
  customExemptPatterns: [],
  redactSensitiveForAI: true,
  boardColumns: [],
  boardClosedPanels: [],
  dataPersistenceMode: "persistent",
  dataRetentionDays: 0,
};

/**
 * Resolve effective workbench panel layout; falls back from "sidebar" to "horizontal" when sidebar is collapsed.
 */
export function resolveEffectiveWorkbenchPanelLayout(
  layout: WorkbenchPanelLayout | undefined,
  sidebarCollapsed: boolean
): WorkbenchPanelLayout {
  const base = layout || "sidebar";
  return base === "sidebar" && sidebarCollapsed ? "horizontal" : base;
}

/**
 * Resolve effective AI chat history layout; falls back from "sidebar" to "dropdown" when sidebar is collapsed.
 */
export function resolveEffectiveAIChatHistoryLayout(
  layout: AIChatHistoryLayout | undefined,
  sidebarCollapsed: boolean
): AIChatHistoryLayout {
  const base = layout || "sidebar";
  return base === "sidebar" && sidebarCollapsed ? "dropdown" : base;
}

export const DEFAULT_AI_DROPDOWN_SETTINGS: AIDropdownSettings = {
  visibleProviders: ["deepseek", "claude", "openai", "gemini"],
  maxDropdownModels: 8,
};

export const AI_CALL_PRESET_CONFIGS: Record<Exclude<AICallPreset, "custom">, AICallSettings> = {
  eco: {
    preset: "eco",
    temperature: 0.0,
    maxTokens: undefined,
    maxContextTokens: 131072,
    reasoningEffort: "off",
    timeoutSeconds: 90,
    maxHistoryTurns: 4,
    minIntervalSeconds: 1,
    dailyCallLimit: 0,
    dailyTokenLimit: 0,
    lightweightBatchMode: true,
  },
  balanced: {
    preset: "balanced",
    temperature: 0.2,
    maxTokens: undefined,
    maxContextTokens: 131072,
    reasoningEffort: "auto",
    timeoutSeconds: 120,
    maxHistoryTurns: 6,
    minIntervalSeconds: 1,
    dailyCallLimit: 0,
    dailyTokenLimit: 0,
    lightweightBatchMode: true,
  },
  deep: {
    preset: "deep",
    temperature: 0.4,
    maxTokens: undefined,
    maxContextTokens: 131072,
    reasoningEffort: "high",
    timeoutSeconds: 240,
    maxHistoryTurns: 8,
    minIntervalSeconds: 1,
    dailyCallLimit: 0,
    dailyTokenLimit: 0,
    lightweightBatchMode: true,
  },
};

export const DEFAULT_AI_CALL_SETTINGS: AICallSettings = {
  ...AI_CALL_PRESET_CONFIGS.balanced,
};

function getTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * COR(88): read AI usage as of today. Persisted stats are only normalized when
 * the next call is recorded, so a page opened after midnight would otherwise
 * show yesterday's call/token counts. UI and limit checks should read through
 * this selector.
 */
export function getTodayAIUsage(
  stats?: AIUsageStats | null,
  now: Date = new Date()
): AIUsageStats {
  const today = getTodayDateString(now);
  if (!stats) {
    return {
      date: today,
      callsToday: 0,
      totalCalls: 0,
      promptTokensToday: 0,
      completionTokensToday: 0,
    };
  }
  if (stats.date === today) return stats;
  return {
    ...stats,
    date: today,
    callsToday: 0,
    promptTokensToday: 0,
    completionTokensToday: 0,
  };
}

export const DEFAULT_AI_USAGE_STATS: AIUsageStats = {
  date: getTodayDateString(),
  callsToday: 0,
  totalCalls: 0,
  promptTokensToday: 0,
  completionTokensToday: 0,
};

export const DEFAULT_AI_STATUS_TAGS: string[] = ["待读", "待归档"];

export const DEFAULT_AI_TAGGING_CONFIG: AITaggingConfig = {
  enabled: false,
  batchSize: 80,
  maxTagsPerTab: 2,
  vocabulary: [
    "开发技术",
    "AI工具",
    "文档百科",
    "影音娱乐",
    "社区资讯",
    "购物比价",
    "待读",
    "待归档",
  ],
  statusTags: [...DEFAULT_AI_STATUS_TAGS],
  strictVocabulary: true,
  includeUrls: true,
  skipPinnedAndExempt: true,
  clusterCoupling: true,
  verifyLowConfidenceTags: false,
};

export interface AIThresholds {
  minTabsPerGroup: number;
  maxCategories: number;
}

interface ConfigState {
  activePage: AppPage;
  theme: AppTheme;
  themeFamilyVariants: ThemeFamilyVariants;
  catppuccinAccent: CatppuccinAccentName;
  parkAccent: ParkAccentName;
  parkCustomAccent: string;
  nordFrostAccent: NordFrostAccentName;
  nordAuroraAccent: NordAuroraAccentName;
  aiConfig: AIConfig;
  rulesSettings: RulesSettings;
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  preserveSubtrees: boolean;
  cascadeSelectChildren: boolean;
  aiThresholds: AIThresholds;
  aiGenerateRulesFirst: boolean;
  crossPanelMerge: boolean;
  createGroupTabs: boolean;

  // Process & Diff Scope Settings
  processScope: ProcessScope;
  selectedProcessPanelIds: string[];
  domainMergeConfig: DomainMergeConfig;
  aiPrompts: AIPromptsConfig;
  uiSettings: UISettings;
  aiDropdownSettings: AIDropdownSettings;
  aiCallSettings: AICallSettings;
  aiUsageStats: AIUsageStats;
  aiTaggingConfig: AITaggingConfig;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  isMobileViewport: boolean;
  setIsMobileViewport: (mobile: boolean) => void;
  mobileDrawerOpen: boolean;
  setMobileDrawerOpen: (open: boolean) => void;
  setUISettings: (settings: Partial<UISettings>) => void;
  setAIDropdownSettings: (settings: Partial<AIDropdownSettings>) => void;
  setAICallSettings: (settings: Partial<AICallSettings>) => void;
  applyAICallPreset: (preset: Exclude<AICallPreset, "custom">) => void;
  recordAIUsage: (usage?: { promptTokens?: number; completionTokens?: number }) => void;
  resetTodayAIUsage: () => void;
  togglePinnedModel: (slot: string, modelName: string) => void;
  selectAIModel: (modelName: string) => void;
  switchAIProvider: (key: AIProviderKey, protocolOverride?: AIProtocolType) => void;
  addCustomProvider: (provider: Omit<CustomAIProvider, "id">, apiKey?: string, initialCachedModels?: string[]) => string;
  updateCustomProvider: (id: string, partial: Partial<CustomAIProvider>) => void;
  deleteCustomProvider: (id: string) => void;

  setActivePage: (page: AppPage) => void;
  setTheme: (theme: AppTheme) => void;
  selectThemeFamily: (familyId: string) => void;
  setCatppuccinAccent: (accent: CatppuccinAccentName) => void;
  setParkAccent: (accent: ParkAccentName) => void;
  setParkCustomAccent: (hex: string) => void;
  setNordFrostAccent: (accent: NordFrostAccentName) => void;
  setNordAuroraAccent: (accent: NordAuroraAccentName) => void;
  setAIConfig: (config: Partial<AIConfig>) => void;
  setRulesSettings: (settings: Partial<RulesSettings>) => void;
  addRule: (rule: Omit<CategorizationRule, "id">) => void;
  updateRule: (id: string, rule: Partial<CategorizationRule>) => void;
  deleteRule: (id: string) => void;
  toggleRule: (id: string) => void;
  reorderRules: (fromIndex: number, toIndex: number) => void;
  importRulesJSON: (jsonString: string, mode?: RuleImportMode, context?: RuleValidationContext) => boolean;
  exportRulesJSON: () => string;

  setExemptPinned: (val: boolean) => void;
  setExemptInternalPages: (val: boolean) => void;
  setPreserveSubtrees: (val: boolean) => void;
  setCascadeSelectChildren: (val: boolean) => void;
  setAiThresholds: (thresholds: Partial<AIThresholds>) => void;
  setAiGenerateRulesFirst: (val: boolean) => void;
  setCrossPanelMerge: (val: boolean) => void;
  setCreateGroupTabs: (val: boolean) => void;

  setProcessScope: (scope: ProcessScope) => void;
  setSelectedProcessPanelIds: (panelIds: string[]) => void;
  setDomainMergeConfig: (config: Partial<DomainMergeConfig>) => void;
  /** Apply a normalized config-import patch while keeping derived state in sync. */
  applyConfigPatch: (patch: Partial<ConfigBackupSource>) => void;
  setAIPrompt: (key: keyof AIPromptsConfig, prompt: string) => void;
  resetAIPrompt: (key: keyof AIPromptsConfig) => void;
  resetAllAIPrompts: () => void;
  setAITaggingConfig: (config: Partial<AITaggingConfig>) => void;
  resetAITaggingConfig: () => void;
}

const configPersistStorage = createDebouncedPersistStorage<ConfigState>(
  () => (typeof window !== "undefined" ? window.localStorage : undefined),
  400
);

const isRecordValue = (value: unknown): value is Record<string, any> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * SEC(5): API keys must never be written to localStorage in plaintext. The
 * live store keeps them in memory for the session; persisted config stores
 * only non-secret fields.
 */
export function stripSecretsForConfigPersistence<
  T extends { aiConfig?: Pick<AIConfig, "apiKey" | "apiKeys"> },
>(state: T): T {
  if (!state?.aiConfig) return state;
  return {
    ...state,
    aiConfig: {
      ...state.aiConfig,
      apiKey: "",
      apiKeys: {},
    },
  };
}

export interface MigratedPersistedAIConfig {
  provider: AIProviderKey;
  type: AIProtocolType;
  apiKey: string;
  baseURL: string;
  model: string;
  customProviders: CustomAIProvider[];
  apiKeys: Record<string, string>;
  baseURLs: Record<string, string>;
  models: Record<string, string>;
  cachedModels: Record<string, string[]>;
  pinnedModels: Record<string, string[]>;
}

/**
 * Normalize a persisted `aiConfig` blob, migrating legacy built-in provider
 * slots into the custom-provider list. Extracted as a pure function so the
 * migration rules can be regression-tested without rehydrating the store.
 */
export function migratePersistedAIConfig(
  persistedAIConfig: Record<string, any> | null | undefined
): MigratedPersistedAIConfig {
  const source = isRecordValue(persistedAIConfig) ? persistedAIConfig : {};
  const provider = typeof source.provider === "string" ? source.provider : "";
  const type: AIProtocolType =
    source.type === "anthropic" || source.type === "gemini" ? source.type : "openai";
  const slot =
    provider === "custom"
      ? type === "anthropic"
        ? "custom_anthropic"
        : "custom_openai"
      : provider;

  const mergedApiKeys: Record<string, string> = {
    ...(isRecordValue(source.apiKeys) ? source.apiKeys : {}),
  };
  // 若旧存储中有全局 apiKey 但尚未记录进具体槽位，则进行平滑同步
  if (typeof source.apiKey === "string" && source.apiKey && !mergedApiKeys[slot]) {
    mergedApiKeys[slot] = source.apiKey;
  }

  const mergedBaseURLs: Record<string, string> = {
    ...(isRecordValue(source.baseURLs) ? source.baseURLs : {}),
  };
  // 彻底清除历史缓存中的假域名 api.custome.ai
  for (const k of Object.keys(mergedBaseURLs)) {
    if (typeof mergedBaseURLs[k] === "string" && mergedBaseURLs[k].includes("api.custome.ai")) {
      delete mergedBaseURLs[k];
    }
  }
  if (
    typeof source.baseURL === "string" &&
    !source.baseURL.includes("api.custome.ai") &&
    !mergedBaseURLs[slot]
  ) {
    mergedBaseURLs[slot] = source.baseURL;
  }

  const mergedModels: Record<string, string> = {
    ...(isRecordValue(source.models) ? source.models : {}),
  };
  if (typeof source.model === "string" && source.model && !mergedModels[slot]) {
    mergedModels[slot] = source.model;
  }

  // Auto-migrate any legacy built-in providers that already have an API key configured
  const existingCustom: CustomAIProvider[] = Array.isArray(source.customProviders)
    ? [...source.customProviders]
    : [];
  const existingIds = new Set(existingCustom.map((c) => c.id));
  const migratedCachedModels: Record<string, string[]> = {
    ...(isRecordValue(source.cachedModels) ? source.cachedModels : {}),
  };
  const migratedPinnedModels: Record<string, string[]> = {
    ...(isRecordValue(source.pinnedModels) ? source.pinnedModels : {}),
  };
  const migratedIdMap = new Map<string, string>();

  // COR(45): legacy provider="custom" with an empty customProviders list used
  // to resolve to "" and wipe the current configuration. Synthesize a custom
  // provider entry from the legacy slot/global fields instead.
  if (provider === "custom" && existingCustom.length === 0) {
    const legacySlot = getAPIKeySlot("custom", type);
    const legacyKey = (
      mergedApiKeys[legacySlot] ||
      (typeof source.apiKey === "string" ? source.apiKey : "") ||
      ""
    ).trim();
    const legacyBaseUrl =
      mergedBaseURLs[legacySlot] ||
      (typeof source.baseURL === "string" &&
      source.baseURL &&
      !source.baseURL.includes("api.custome.ai")
        ? source.baseURL
        : "") ||
      (type === "anthropic"
        ? "https://api.anthropic.com/v1"
        : "https://api.openai.com/v1");
    const legacyModel =
      mergedModels[legacySlot] ||
      (typeof source.model === "string" && source.model ? source.model : "") ||
      (type === "anthropic" ? "claude-3-7-sonnet-20250219" : "gpt-4o-mini");
    existingCustom.push({
      id: "custom",
      name: AI_PROVIDERS.custom.name,
      type,
      baseUrl: legacyBaseUrl,
      model: legacyModel,
    });
    existingIds.add("custom");
    if (legacyKey) mergedApiKeys[legacySlot] = legacyKey;
    mergedBaseURLs[legacySlot] = legacyBaseUrl;
    mergedModels[legacySlot] = legacyModel;
  }

  for (const builtinKey of BUILTIN_PROVIDER_KEYS) {
    const preset = AI_PROVIDERS[builtinKey];
    if (!preset) continue;
    const legacyKey = (mergedApiKeys[builtinKey] || "").trim();
    if (!legacyKey) continue;
    const match = existingCustom.find(
      (cp) => cp.id === builtinKey || cp.baseUrl === preset.baseUrl
    );
    if (match) {
      migratedIdMap.set(builtinKey, match.id);
      // COR(45): when a custom provider already shares the legacy baseUrl,
      // copy the legacy slot's key/config into the custom slot if it is empty
      // so switching providers does not lose the API key.
      const targetSlot = getAPIKeySlot(match.id, match.type);
      if (!mergedApiKeys[targetSlot]) mergedApiKeys[targetSlot] = legacyKey;
      if (!mergedBaseURLs[targetSlot] && mergedBaseURLs[builtinKey]) {
        mergedBaseURLs[targetSlot] = mergedBaseURLs[builtinKey];
      }
      if (!mergedModels[targetSlot] && mergedModels[builtinKey]) {
        mergedModels[targetSlot] = mergedModels[builtinKey];
      }
      if (migratedCachedModels[builtinKey] && !migratedCachedModels[targetSlot]) {
        migratedCachedModels[targetSlot] = migratedCachedModels[builtinKey];
      }
      if (migratedPinnedModels[builtinKey] && !migratedPinnedModels[targetSlot]) {
        migratedPinnedModels[targetSlot] = migratedPinnedModels[builtinKey];
      }
      continue;
    }
    const migratedId = existingIds.has(builtinKey) ? `migrated_${builtinKey}` : builtinKey;
    existingIds.add(migratedId);
    migratedIdMap.set(builtinKey, migratedId);
    existingCustom.push({
      id: migratedId,
      name: preset.name,
      type: preset.type,
      baseUrl: mergedBaseURLs[builtinKey] || preset.baseUrl,
      model: mergedModels[builtinKey] || preset.model,
    });
    mergedApiKeys[migratedId] = legacyKey;
    mergedBaseURLs[migratedId] = mergedBaseURLs[builtinKey] || preset.baseUrl;
    mergedModels[migratedId] = mergedModels[builtinKey] || preset.model;
    if (migratedCachedModels[builtinKey] && !migratedCachedModels[migratedId]) {
      migratedCachedModels[migratedId] = migratedCachedModels[builtinKey];
    }
    if (migratedPinnedModels[builtinKey] && !migratedPinnedModels[migratedId]) {
      migratedPinnedModels[migratedId] = migratedPinnedModels[builtinKey];
    }
  }

  const resolvedProvider = migratedIdMap.get(provider)
    ?? (existingCustom.some((cp) => cp.id === provider) ? provider : existingCustom[0]?.id || "");
  const resolvedCustom = existingCustom.find((cp) => cp.id === resolvedProvider);
  const resolvedSlot = resolvedCustom
    ? getAPIKeySlot(resolvedCustom.id, resolvedCustom.type)
    : "";
  const activeApiKey = resolvedSlot ? (mergedApiKeys[resolvedSlot] ?? "") : "";
  const activeBaseURL = resolvedCustom
    ? (mergedBaseURLs[resolvedSlot] || resolvedCustom.baseUrl || "")
    : "";
  const activeModel = resolvedCustom
    ? (mergedModels[resolvedSlot] || resolvedCustom.model || "")
    : "";
  const activeType: AIProtocolType = resolvedCustom ? resolvedCustom.type : "openai";

  return {
    provider: resolvedProvider,
    type: activeType,
    apiKey: activeApiKey,
    baseURL: activeBaseURL,
    model: activeModel,
    customProviders: existingCustom,
    apiKeys: mergedApiKeys,
    baseURLs: mergedBaseURLs,
    models: mergedModels,
    cachedModels: migratedCachedModels,
    pinnedModels: migratedPinnedModels,
  };
}

export const useConfigStore = create<ConfigState>()(
  persist(
    (set, get) => ({
      activePage: "workbench",
      theme: "park-light",
      themeFamilyVariants: { park: "park-light" },
      catppuccinAccent: DEFAULT_CATPPUCCIN_ACCENT,
      parkAccent: DEFAULT_PARK_ACCENT,
      parkCustomAccent: DEFAULT_PARK_CUSTOM_ACCENT,
      nordFrostAccent: DEFAULT_NORD_FROST_ACCENT,
      nordAuroraAccent: DEFAULT_NORD_AURORA_ACCENT,
      aiConfig: {
        provider: "",
        baseURL: "",
        apiKey: "",
        model: "",
        temperature: 0.2,
        type: "openai",
        apiKeys: {},
        baseURLs: {},
        models: {},
        customProviders: [],
      },
      rulesSettings: DEFAULT_RULES_SETTINGS,
      exemptPinned: true,
      exemptInternalPages: true,
      preserveSubtrees: true,
      cascadeSelectChildren: true,
      aiThresholds: {
        minTabsPerGroup: 2,
        maxCategories: 6,
      },
      aiGenerateRulesFirst: true,
      crossPanelMerge: true,
      createGroupTabs: true,
      processScope: "all",
      selectedProcessPanelIds: [],
      domainMergeConfig: DEFAULT_DOMAIN_MERGE_CONFIG,
      aiPrompts: DEFAULT_AI_PROMPTS,
      uiSettings: DEFAULT_UI_SETTINGS,
      aiDropdownSettings: DEFAULT_AI_DROPDOWN_SETTINGS,
      aiCallSettings: DEFAULT_AI_CALL_SETTINGS,
      aiUsageStats: DEFAULT_AI_USAGE_STATS,
      aiTaggingConfig: DEFAULT_AI_TAGGING_CONFIG,
      sidebarCollapsed: false,
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      isMobileViewport: false,
      setIsMobileViewport: (isMobileViewport) => set({ isMobileViewport }),
      mobileDrawerOpen: false,
      setMobileDrawerOpen: (mobileDrawerOpen) => set({ mobileDrawerOpen }),
      setUISettings: (settings) =>
        set((state) => {
          const next = { ...state.uiSettings, ...settings };
          if (settings.customExemptPatterns !== undefined) {
            setCustomExemptPatterns(next.customExemptPatterns);
          }
          if (settings.redactSensitiveForAI !== undefined) {
            setRedactSensitiveForAI(next.redactSensitiveForAI);
          }
          return { uiSettings: next };
        }),
      setAIDropdownSettings: (settings) =>
        set((state) => ({
          aiDropdownSettings: {
            ...(state.aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS),
            ...settings,
          },
        })),
      setAICallSettings: (settings) =>
        set((state) => {
          const prev = state.aiCallSettings || DEFAULT_AI_CALL_SETTINGS;
          return {
            aiCallSettings: {
              ...prev,
              ...settings,
              preset: settings.preset ?? "custom",
            },
          };
        }),
      applyAICallPreset: (preset) =>
        set(() => ({
          aiCallSettings: {
            ...AI_CALL_PRESET_CONFIGS[preset],
          },
        })),
      recordAIUsage: (usage) =>
        set((state) => {
          const today = getTodayDateString();
          const prev = state.aiUsageStats || DEFAULT_AI_USAGE_STATS;
          const isSameDay = prev.date === today;
          return {
            aiUsageStats: {
              date: today,
              callsToday: (isSameDay ? prev.callsToday : 0) + 1,
              totalCalls: (prev.totalCalls || 0) + 1,
              promptTokensToday: (isSameDay ? prev.promptTokensToday : 0) + (usage?.promptTokens || 0),
              completionTokensToday:
                (isSameDay ? prev.completionTokensToday : 0) + (usage?.completionTokens || 0),
              lastCallAt: Date.now(),
            },
          };
        }),
      resetTodayAIUsage: () =>
        set((state) => ({
          aiUsageStats: {
            date: getTodayDateString(),
            callsToday: 0,
            totalCalls: state.aiUsageStats?.totalCalls || 0,
            promptTokensToday: 0,
            completionTokensToday: 0,
            lastCallAt: undefined,
          },
        })),

      togglePinnedModel: (slot, modelName) =>
        set((state) => {
          const cleanName = modelName.trim();
          if (!cleanName) return state;
          const currentMap = state.aiConfig.pinnedModels || {};
          const existing = currentMap[slot] || [];
          const exists = existing.includes(cleanName);
          const nextList = exists
            ? existing.filter((m) => m !== cleanName)
            : [cleanName, ...existing];
          return {
            aiConfig: {
              ...state.aiConfig,
              pinnedModels: {
                ...currentMap,
                [slot]: nextList,
              },
            },
          };
        }),

      selectAIModel: (modelName) =>
        set((state) => {
          const cleanName = modelName.trim();
          if (!cleanName) return state;
          const slot = getAPIKeySlot(state.aiConfig.provider, state.aiConfig.type);
          return {
            aiConfig: {
              ...state.aiConfig,
              model: cleanName,
              models: { ...(state.aiConfig.models || {}), [slot]: cleanName },
            },
          };
        }),

      switchAIProvider: (key, protocolOverride) =>
        set((state) => {
          const aiConfig = state.aiConfig;
          const currentSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
          const existingSlotKey = aiConfig.apiKeys?.[currentSlot];
          const apiKeysPool = {
            ...(aiConfig.apiKeys || {}),
            ...(aiConfig.apiKey || existingSlotKey === undefined
              ? { [currentSlot]: aiConfig.apiKey || existingSlotKey || "" }
              : {}),
          };
          const baseURLsPool = { ...(aiConfig.baseURLs || {}), [currentSlot]: aiConfig.baseURL };
          const modelsPool = { ...(aiConfig.models || {}), [currentSlot]: aiConfig.model };

          const meta = getProviderMeta(aiConfig, key);
          const newType =
            key === "custom"
              ? protocolOverride || (aiConfig.type === "anthropic" ? "anthropic" : "openai")
              : meta.type;
          const targetSlot = getAPIKeySlot(key, newType);
          const targetKey = apiKeysPool[targetSlot] || "";

          let targetBaseURL = meta.baseUrl;
          if (key === "custom") {
            const savedCustomUrl = baseURLsPool[targetSlot];
            if (savedCustomUrl && !savedCustomUrl.includes("api.custome.ai")) {
              targetBaseURL = savedCustomUrl;
            } else {
              targetBaseURL =
                newType === "anthropic"
                  ? "https://api.anthropic.com/v1"
                  : "https://api.openai.com/v1";
            }
          } else if (baseURLsPool[targetSlot]) {
            targetBaseURL = baseURLsPool[targetSlot];
          }

          let targetModel = meta.model;
          if (key === "custom") {
            const savedCustomModel = modelsPool[targetSlot];
            if (savedCustomModel && savedCustomModel !== "deepseek-flash") {
              targetModel = savedCustomModel;
            } else {
              targetModel =
                newType === "anthropic" ? "claude-3-7-sonnet-20250219" : "gpt-4o-mini";
            }
          } else if (modelsPool[targetSlot]) {
            targetModel = modelsPool[targetSlot];
          }

          baseURLsPool[targetSlot] = targetBaseURL;
          modelsPool[targetSlot] = targetModel;
          apiKeysPool[targetSlot] = targetKey;

          return {
            aiConfig: {
              ...aiConfig,
              provider: key,
              type: newType,
              baseURL: targetBaseURL,
              model: targetModel,
              apiKey: targetKey,
              apiKeys: apiKeysPool,
              baseURLs: baseURLsPool,
              models: modelsPool,
            },
          };
        }),

      addCustomProvider: (providerData, apiKey = "", initialCachedModels) => {
        const id = `custom_${Date.now()}`;
        set((state) => {
          const aiConfig = state.aiConfig;
          const currentSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
          const apiKeysPool = { ...(aiConfig.apiKeys || {}), [currentSlot]: aiConfig.apiKey, [id]: apiKey.trim() };
          const baseURLsPool = { ...(aiConfig.baseURLs || {}), [currentSlot]: aiConfig.baseURL, [id]: providerData.baseUrl.trim() };
          const modelsPool = { ...(aiConfig.models || {}), [currentSlot]: aiConfig.model, [id]: providerData.model.trim() };
          const cachedPool =
            initialCachedModels && initialCachedModels.length > 0
              ? { ...(aiConfig.cachedModels || {}), [id]: initialCachedModels }
              : aiConfig.cachedModels;

          const newProvider: CustomAIProvider = {
            id,
            name: providerData.name.trim() || "自定义供应商",
            type: providerData.type || "openai",
            baseUrl: providerData.baseUrl.trim() || "https://api.openai.com/v1",
            model: providerData.model.trim(),
          };

          const existingDropdown = state.aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS;
          const nextVisible = Array.from(new Set([...(existingDropdown.visibleProviders || []), id]));

          return {
            aiConfig: {
              ...aiConfig,
              customProviders: [...(aiConfig.customProviders || []), newProvider],
              provider: id,
              type: newProvider.type,
              baseURL: newProvider.baseUrl,
              model: newProvider.model,
              apiKey: apiKey.trim(),
              apiKeys: apiKeysPool,
              baseURLs: baseURLsPool,
              models: modelsPool,
              cachedModels: cachedPool,
            },
            aiDropdownSettings: {
              ...existingDropdown,
              visibleProviders: nextVisible,
            },
          };
        });
        return id;
      },

      updateCustomProvider: (id, partial) =>
        set((state) => {
          const updatedList = (state.aiConfig.customProviders || []).map((c) =>
            c.id === id ? { ...c, ...partial } : c
          );
          const isActive = state.aiConfig.provider === id;
          const updatedItem = updatedList.find((c) => c.id === id);
          return {
            aiConfig: {
              ...state.aiConfig,
              customProviders: updatedList,
              ...(isActive && updatedItem
                ? {
                    type: updatedItem.type,
                    baseURL: updatedItem.baseUrl,
                    model: updatedItem.model,
                    baseURLs: { ...(state.aiConfig.baseURLs || {}), [id]: updatedItem.baseUrl },
                    models: { ...(state.aiConfig.models || {}), [id]: updatedItem.model },
                  }
                : {}),
            },
          };
        }),

      deleteCustomProvider: (id) =>
        set((state) => {
          const remaining = (state.aiConfig.customProviders || []).filter((c) => c.id !== id);
          const existingDropdown = state.aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS;
          const nextVisible = (existingDropdown.visibleProviders || []).filter((p) => p !== id);
          const isDeletingActive = state.aiConfig.provider === id;

          // Drop the deleted provider's entries from every per-slot pool so no
          // orphan API key / URL / model / pinned list survives deletion.
          const omitSlot = <T,>(pool: Record<string, T> | undefined): Record<string, T> | undefined => {
            if (!pool || !(id in pool)) return pool;
            const next = { ...pool };
            delete next[id];
            return next;
          };
          const cleanedApiKeys = omitSlot(state.aiConfig.apiKeys);
          const cleanedBaseURLs = omitSlot(state.aiConfig.baseURLs);
          const cleanedModels = omitSlot(state.aiConfig.models);
          const cleanedCachedModels = omitSlot(state.aiConfig.cachedModels);
          const cleanedPinnedModels = omitSlot(state.aiConfig.pinnedModels);

          let nextConfig = {
            ...state.aiConfig,
            customProviders: remaining,
            ...(cleanedApiKeys !== undefined ? { apiKeys: cleanedApiKeys } : {}),
            ...(cleanedBaseURLs !== undefined ? { baseURLs: cleanedBaseURLs } : {}),
            ...(cleanedModels !== undefined ? { models: cleanedModels } : {}),
            ...(cleanedCachedModels !== undefined ? { cachedModels: cleanedCachedModels } : {}),
            ...(cleanedPinnedModels !== undefined ? { pinnedModels: cleanedPinnedModels } : {}),
          };

          if (isDeletingActive) {
            const nextActive = remaining[0];
            if (nextActive) {
              nextConfig = {
                ...nextConfig,
                provider: nextActive.id,
                type: nextActive.type,
                baseURL: nextConfig.baseURLs?.[nextActive.id] || nextActive.baseUrl,
                model: nextConfig.models?.[nextActive.id] || nextActive.model,
                apiKey: nextConfig.apiKeys?.[nextActive.id] || "",
              };
            } else {
              nextConfig = {
                ...nextConfig,
                provider: "",
                type: "openai",
                baseURL: "",
                model: "",
                apiKey: "",
              };
            }
          }

          return {
            aiConfig: nextConfig,
            aiDropdownSettings: {
              ...existingDropdown,
              visibleProviders: nextVisible.length > 0 ? nextVisible : remaining.map((c) => c.id),
            },
          };
        }),

      setActivePage: (page) => set({ activePage: page }),
      setTheme: (theme) =>
        set((state) => {
          const normalized = normalizeAppTheme(theme);
          const family = getThemeFamilyByThemeId(normalized);
          return {
            theme: normalized,
            themeFamilyVariants: {
              ...(state.themeFamilyVariants || {}),
              [family.id]: normalized,
            },
          };
        }),
      selectThemeFamily: (familyId) =>
        set((state) => {
          const targetTheme = resolveThemeFamilyVariant(
            familyId,
            state.themeFamilyVariants,
            state.theme
          );
          const family = getThemeFamilyByThemeId(targetTheme);
          return {
            theme: targetTheme,
            themeFamilyVariants: {
              ...(state.themeFamilyVariants || {}),
              [family.id]: targetTheme,
            },
          };
        }),
      setCatppuccinAccent: (accent) =>
        set({ catppuccinAccent: normalizeCatppuccinAccent(accent) }),
      setParkAccent: (accent) =>
        set({ parkAccent: normalizeParkAccent(accent) }),
      setParkCustomAccent: (hex) =>
        set({ parkCustomAccent: normalizeParkCustomAccent(hex) }),
      setNordFrostAccent: (accent) =>
        set({ nordFrostAccent: normalizeNordFrostAccent(accent) }),
      setNordAuroraAccent: (accent) =>
        set({ nordAuroraAccent: normalizeNordAuroraAccent(accent) }),

      setAIConfig: (config) =>
        set((state) => ({
          aiConfig: { ...state.aiConfig, ...config },
        })),

      setRulesSettings: (settings) =>
        set((state) => {
          const nextRules = { ...state.rulesSettings, ...settings };
          return {
            rulesSettings: nextRules,
            ...(typeof nextRules.crossPanelMerge === "boolean"
              ? { crossPanelMerge: nextRules.crossPanelMerge }
              : {}),
            ...(typeof nextRules.createGroupTabs === "boolean"
              ? { createGroupTabs: nextRules.createGroupTabs }
              : {}),
          };
        }),

      addRule: (newRuleData) =>
        set((state) => {
          const newRule: CategorizationRule = {
            ...newRuleData,
            id: `rule_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`,
          };
          return {
            rulesSettings: {
              ...state.rulesSettings,
              rules: [...state.rulesSettings.rules, newRule],
            },
          };
        }),

      updateRule: (id, partial) =>
        set((state) => ({
          rulesSettings: {
            ...state.rulesSettings,
            rules: state.rulesSettings.rules.map((r) => (r.id === id ? { ...r, ...partial } : r)),
          },
        })),

      deleteRule: (id) =>
        set((state) => ({
          rulesSettings: {
            ...state.rulesSettings,
            rules: state.rulesSettings.rules.filter((r) => r.id !== id),
          },
        })),

      toggleRule: (id) =>
        set((state) => ({
          rulesSettings: {
            ...state.rulesSettings,
            rules: state.rulesSettings.rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
          },
        })),

      reorderRules: (fromIndex, toIndex) =>
        set((state) => {
          const list = [...state.rulesSettings.rules];
          if (
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= list.length ||
            toIndex >= list.length ||
            fromIndex === toIndex
          ) {
            return state;
          }
          const [moved] = list.splice(fromIndex, 1);
          list.splice(toIndex, 0, moved);
          return {
            rulesSettings: {
              ...state.rulesSettings,
              rules: list,
            },
          };
        }),

      importRulesJSON: (jsonString: string, mode: RuleImportMode = "replace", context?: RuleValidationContext) => {
        if (mode !== "merge" && mode !== "replace") return false;
        const parsed = parseRulesImport(jsonString, context);
        if (!parsed.valid || !parsed.settings) return false;
        const plan = prepareRulesImport(get().rulesSettings, parsed.settings, mode);
        set({
          rulesSettings: plan.settings,
          ...(typeof plan.settings.crossPanelMerge === "boolean"
            ? { crossPanelMerge: plan.settings.crossPanelMerge }
            : {}),
          ...(typeof plan.settings.createGroupTabs === "boolean"
            ? { createGroupTabs: plan.settings.createGroupTabs }
            : {}),
        });
        return true;
      },
      exportRulesJSON: () => {
        return JSON.stringify(get().rulesSettings, null, 2);
      },

      setExemptPinned: (val) => set({ exemptPinned: val }),
      setExemptInternalPages: (val) => set({ exemptInternalPages: val }),
      setPreserveSubtrees: (val) => set({ preserveSubtrees: val }),
      setCascadeSelectChildren: (val) => set({ cascadeSelectChildren: val }),
      setAiThresholds: (thresholds) =>
        set((state) => ({
          aiThresholds: { ...state.aiThresholds, ...thresholds },
        })),
      setAiGenerateRulesFirst: (val) => set({ aiGenerateRulesFirst: val }),
      setCrossPanelMerge: (val) =>
        set((state) => ({
          crossPanelMerge: val,
          rulesSettings: { ...state.rulesSettings, crossPanelMerge: val },
        })),
      setCreateGroupTabs: (val) =>
        set((state) => ({
          createGroupTabs: val,
          rulesSettings: { ...state.rulesSettings, createGroupTabs: val },
        })),

      setProcessScope: (processScope) => set({ processScope }),
      setSelectedProcessPanelIds: (selectedProcessPanelIds) => set({ selectedProcessPanelIds }),
      setDomainMergeConfig: (config) =>
        set((state) => ({
          domainMergeConfig: { ...state.domainMergeConfig, ...config },
        })),
      applyConfigPatch: (patch) =>
        set((state) => {
          const touchesRuleFlags =
            patch.rulesSettings !== undefined ||
            patch.crossPanelMerge !== undefined ||
            patch.createGroupTabs !== undefined;
          const nextRules = patch.rulesSettings ?? state.rulesSettings;
          const nextCrossPanelMerge =
            typeof nextRules.crossPanelMerge === "boolean"
              ? nextRules.crossPanelMerge
              : typeof patch.crossPanelMerge === "boolean"
                ? patch.crossPanelMerge
                : state.crossPanelMerge;
          const nextCreateGroupTabs =
            typeof nextRules.createGroupTabs === "boolean"
              ? nextRules.createGroupTabs
              : typeof patch.createGroupTabs === "boolean"
                ? patch.createGroupTabs
                : state.createGroupTabs;
          if (patch.uiSettings !== undefined) {
            setCustomExemptPatterns(patch.uiSettings.customExemptPatterns);
            setRedactSensitiveForAI(patch.uiSettings.redactSensitiveForAI);
          }
          return {
            ...patch,
            ...(touchesRuleFlags
              ? {
                  rulesSettings: {
                    ...nextRules,
                    crossPanelMerge: nextCrossPanelMerge,
                    createGroupTabs: nextCreateGroupTabs,
                  },
                  crossPanelMerge: nextCrossPanelMerge,
                  createGroupTabs: nextCreateGroupTabs,
                }
              : {}),
          } as Partial<ConfigState>;
        }),
      setAIPrompt: (key, prompt) =>
        set((state) => ({
          aiPrompts: {
            ...(state.aiPrompts || DEFAULT_AI_PROMPTS),
            [key]: prompt,
          },
        })),
      resetAIPrompt: (key) =>
        set((state) => ({
          aiPrompts: {
            ...(state.aiPrompts || DEFAULT_AI_PROMPTS),
            [key]: DEFAULT_AI_PROMPTS[key],
          },
        })),
      resetAllAIPrompts: () =>
        set({
          aiPrompts: DEFAULT_AI_PROMPTS,
        }),
      setAITaggingConfig: (config) =>
        set((state) => ({
          aiTaggingConfig: {
            ...DEFAULT_AI_TAGGING_CONFIG,
            ...(state.aiTaggingConfig || {}),
            ...config,
          },
        })),
      resetAITaggingConfig: () =>
        set({
          aiTaggingConfig: DEFAULT_AI_TAGGING_CONFIG,
        }),
    }),
    {
      name: CONFIG_STORAGE_KEY,
      storage: configPersistStorage,
      // Keep API keys persisted locally in this single-user browser tool; config backup exports still strip secrets.
      merge: (persistedState: any, currentState: any) => {
        const persistedAIConfig = persistedState?.aiConfig || {};
        const migratedAIConfig = migratePersistedAIConfig(persistedAIConfig);

        const mergedTheme = normalizeAppTheme(persistedState?.theme);
        const mergedFamilyVariants = normalizeThemeFamilyVariants(
          persistedState?.themeFamilyVariants,
          mergedTheme
        );

        // rulesSettings is the single source of truth for the rule/process
        // toggles; normalize legacy top-level copies to match on hydration.
        const mergedRulesSettings: RulesSettings = {
          ...(currentState.rulesSettings || DEFAULT_RULES_SETTINGS),
          ...(persistedState?.rulesSettings || {}),
        };
        const normalizedCrossPanelMerge =
          typeof mergedRulesSettings.crossPanelMerge === "boolean"
            ? mergedRulesSettings.crossPanelMerge
            : typeof persistedState?.crossPanelMerge === "boolean"
              ? persistedState.crossPanelMerge
              : true;
        const normalizedCreateGroupTabs =
          typeof mergedRulesSettings.createGroupTabs === "boolean"
            ? mergedRulesSettings.createGroupTabs
            : typeof persistedState?.createGroupTabs === "boolean"
              ? persistedState.createGroupTabs
              : true;

        return {
          ...currentState,
          ...persistedState,
          theme: mergedTheme,
          themeFamilyVariants: mergedFamilyVariants,
          sidebarCollapsed: false,
          isMobileViewport: false,
          mobileDrawerOpen: false,
          rulesSettings: {
            ...mergedRulesSettings,
            crossPanelMerge: normalizedCrossPanelMerge,
            createGroupTabs: normalizedCreateGroupTabs,
          },
          crossPanelMerge: normalizedCrossPanelMerge,
          createGroupTabs: normalizedCreateGroupTabs,
          aiConfig: {
            ...currentState.aiConfig,
            ...persistedAIConfig,
            ...migratedAIConfig,
          },
          catppuccinAccent: normalizeCatppuccinAccent(
            persistedState?.catppuccinAccent
          ),
          parkAccent: normalizeParkAccent(persistedState?.parkAccent),
          parkCustomAccent: normalizeParkCustomAccent(persistedState?.parkCustomAccent),
          nordFrostAccent: normalizeNordFrostAccent(
            persistedState?.nordFrostAccent ??
              (typeof persistedState?.nordAccent === "string" &&
              persistedState.nordAccent.startsWith("frost-")
                ? persistedState.nordAccent
                : undefined)
          ),
          nordAuroraAccent: normalizeNordAuroraAccent(
            persistedState?.nordAuroraAccent ??
              (typeof persistedState?.nordAccent === "string" &&
              persistedState.nordAccent.startsWith("aurora-")
                ? persistedState.nordAccent
                : undefined)
          ),
          aiGenerateRulesFirst: persistedState?.aiGenerateRulesFirst ?? true,
          aiTaggingConfig: {
            ...DEFAULT_AI_TAGGING_CONFIG,
            ...(persistedState?.aiTaggingConfig || {}),
            vocabulary: Array.isArray(persistedState?.aiTaggingConfig?.vocabulary)
              ? persistedState.aiTaggingConfig.vocabulary
              : DEFAULT_AI_TAGGING_CONFIG.vocabulary,
            statusTags: Array.isArray(persistedState?.aiTaggingConfig?.statusTags)
              ? persistedState.aiTaggingConfig.statusTags
              : DEFAULT_AI_TAGGING_CONFIG.statusTags,
          },
          uiSettings: (() => {
            const merged = {
              ...DEFAULT_UI_SETTINGS,
              ...(persistedState?.uiSettings || {}),
            };
            setCustomExemptPatterns(merged.customExemptPatterns);
            setRedactSensitiveForAI(merged.redactSensitiveForAI);
            // Board column definitions the board could never show are dropped on rehydrate.
            merged.boardColumns = parseBoardColumns(merged.boardColumns)?.columns ?? [];
            merged.boardClosedPanels = parseBoardClosedPanels(merged.boardClosedPanels)?.panels ?? [];
            return merged;
          })(),
          aiPrompts: {
            proportionAnalysisPrompt:
              persistedState?.aiPrompts?.proportionAnalysisPrompt ||
              DEFAULT_AI_PROMPTS.proportionAnalysisPrompt,
            rulesGeneratorPrompt:
              persistedState?.aiPrompts?.rulesGeneratorPrompt ||
              DEFAULT_AI_PROMPTS.rulesGeneratorPrompt,
            architectPrompt:
              persistedState?.aiPrompts?.architectPrompt ||
              DEFAULT_AI_PROMPTS.architectPrompt,
            architectDiagnosisPrompt:
              persistedState?.aiPrompts?.architectDiagnosisPrompt ||
              DEFAULT_AI_PROMPTS.architectDiagnosisPrompt,
            architectRefinementPrompt:
              persistedState?.aiPrompts?.architectRefinementPrompt ||
              DEFAULT_AI_PROMPTS.architectRefinementPrompt,
            architectOutlinePrompt:
              persistedState?.aiPrompts?.architectOutlinePrompt ||
              DEFAULT_AI_PROMPTS.architectOutlinePrompt,
            clusterRefinePrompt:
              persistedState?.aiPrompts?.clusterRefinePrompt ||
              DEFAULT_AI_PROMPTS.clusterRefinePrompt,
            tabTaggingPrompt:
              persistedState?.aiPrompts?.tabTaggingPrompt ||
              DEFAULT_AI_PROMPTS.tabTaggingPrompt,
          },
        };
      },
    }
  )
);

/**
 * Keep derived/cached config state in sync for every write path, including
 * direct `setState` calls from config import and the rules undo store:
 * - `uiSettings.customExemptPatterns` feeds the shared urlHelper cache used by
 *   Rule Engine, Process, AI and Diff exemption checks.
 * - `rulesSettings.crossPanelMerge` / `createGroupTabs` are canonical; the
 *   legacy top-level mirrors follow them (and vice versa for old callers).
 */
useConfigStore.subscribe((state, prevState) => {
  if (state.uiSettings?.customExemptPatterns !== prevState.uiSettings?.customExemptPatterns) {
    setCustomExemptPatterns(state.uiSettings?.customExemptPatterns);
  }
  if (state.uiSettings?.redactSensitiveForAI !== prevState.uiSettings?.redactSensitiveForAI) {
    setRedactSensitiveForAI(state.uiSettings?.redactSensitiveForAI);
  }

  const rulesChanged = state.rulesSettings !== prevState.rulesSettings;
  if (!rulesChanged) return;

  // rulesSettings is canonical; mirror its flags into the legacy top-level
  // fields for direct writes (undo store, import, legacy callers).
  const patch: Partial<ConfigState> = {};
  const nextCross =
    typeof state.rulesSettings?.crossPanelMerge === "boolean"
      ? state.rulesSettings.crossPanelMerge
      : true;
  const nextGroup =
    typeof state.rulesSettings?.createGroupTabs === "boolean"
      ? state.rulesSettings.createGroupTabs
      : true;
  if (nextCross !== state.crossPanelMerge) {
    patch.crossPanelMerge = nextCross;
  }
  if (nextGroup !== state.createGroupTabs) {
    patch.createGroupTabs = nextGroup;
  }

  if (Object.keys(patch).length > 0) {
    useConfigStore.setState(patch);
  }
});
