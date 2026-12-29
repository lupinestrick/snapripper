import {
  CONFIG_BACKUP_EXCLUDED_PATHS,
  CONFIG_BACKUP_FORMAT,
  CONFIG_SECTION_IDS,
  RULES_BACKUP_FORMAT,
  CREDENTIALS_BACKUP_FORMAT,
  SNAPSHOT_DATA_BACKUP_FORMAT,
  BACKUP_VERSION,
  type AIBackupSection,
  type AppearanceBackupSection,
  type ConfigBackupEnvelope,
  type ConfigBackupSections,
  type ConfigBackupSource,
  type ConfigSectionId,
  type CredentialsBackupEnvelope,
  type DomainMergeBackupSection,
  type ParsedBackup,
  type ProcessBackupSection,
  type PromptsBackupSection,
  type RulesBackupEnvelope,
  type RulesBackupSection,
  type SnapshotDataBackupEnvelope,
  type TaggingBackupSection,
  type UIBackupSection,
} from "@/types/backup";
import type { AICallSettings, AIConfig, AITaggingConfig, CustomAIProvider } from "@/types/ai";
import { normalizeClusterPolicy } from "@/types/ai";
import type { RulesSettings } from "@/types/sidebery";
import type { AIPromptsConfig } from "@/constants/aiPrompts";
import {
  DEFAULT_UI_SETTINGS,
  DEFAULT_AI_CALL_SETTINGS,
  DEFAULT_AI_DROPDOWN_SETTINGS,
  DEFAULT_AI_TAGGING_CONFIG,
} from "@/store/useConfigStore";
import { DEFAULT_AI_PROMPTS } from "@/constants/aiPrompts";
import { parseBoardClosedPanels, parseBoardColumns } from "@/services/boardConditions";
import {
  DEFAULT_DOMAIN_MERGE_CONFIG,
  type DomainMatchMode,
} from "@/services/domainMergeEngine";
import {
  prepareRulesImport,
  validateRules,
  type RuleImportMode,
  type RuleValidationContext,
  type RuleValidationIssue,
} from "@/services/ruleValidation";
import {
  normalizeAppTheme,
  normalizeCatppuccinAccent,
  normalizeNordAuroraAccent,
  normalizeNordFrostAccent,
  normalizeParkAccent,
  normalizeParkCustomAccent,
} from "@/constants/themes";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasOwn = (value: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key);

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

const asBoolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;

const asFiniteNumber = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const positiveIntOrUndefined = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const stripTrailingSlashes = (value: string) => value.replace(/\/+$/, "");

const UI_ENUM_VALUES: Record<string, readonly string[]> = {
  workbenchDensity: ["compact", "comfortable"],
  workbenchUrlDisplay: ["domain", "full", "hidden"],
  workbenchRowActionsMode: ["show", "hide", "dynamic"],
  toastMode: ["all", "important"],
  toastPosition: ["top-right", "top-center", "bottom-right"],
  timeDisplayFormat: ["relative", "absolute"],
  dialogStyleMode: ["drawer", "classic"],
  dialogBackdropMode: ["glass", "blur", "dim"],
  motionMode: ["standard", "reduced", "off"],
  workbenchPanelLayout: ["vertical", "horizontal", "dropdown", "sidebar"],
  workbenchStyle: ["classic", "ledger", "board"],
  aiChatHistoryLayout: ["horizontal", "dropdown", "sidebar"],
  aiArchitectCategoryBudget: ["auto", "compact", "detailed"],
  aiArchitectFlowMode: ["grill", "outline", "direct"],
  rulesLayoutMode: ["list", "grid"],
  clusterOutputMode: ["tree", "tags"],
  dedupKeepStrategy: ["first", "last", "deepest"],
};

const UI_BOOLEAN_KEYS = [
  "ruleAssistantCurrentPanel",
  "ruleAssistantSaveDisabled",
  "ruleAssistantOnlyNewHits",
  "refineIncludeTitles",
  "refineIncludeTailClusters",
  "refineProtectHubDomains",
  "refineDefaultSyncTags",
  "workbenchShowIndentGuides",
  "workbenchDimExempt",
  "workbenchShowAiTags",
  "showChangedRowHighlight",
  "hideSidebarOverviewCard",
  "hideEmptyPanels",
  "aiArchitectUseAiTags",
  "aiArchitectUseRulePriors",
  "aiArchitectSkipOutline",
  "rulesHideDisabled",
  "rulesOnlyWithHits",
  "rulesShowSampleTitles",
  "resetSnapshotIdOnExport",
  "resetSnapshotTimeOnExport",
  "autoCleanEmptyGroups",
  "redactSensitiveForAI",
] as const;

const RULE_ACTIONS = ["group", "moveToPanel", "groupAndMove", "exempt"] as const;

const CALL_PRESETS = ["eco", "balanced", "deep", "custom"] as const;
const REASONING_EFFORTS = ["off", "auto", "low", "medium", "high"] as const;
const AI_PROTOCOLS = ["openai", "anthropic", "gemini"] as const;
const DOMAIN_MATCH_MODES: DomainMatchMode[] = ["full", "suffix", "keyword", "custom"];

const PROMPT_KEYS = [
  "proportionAnalysisPrompt",
  "rulesGeneratorPrompt",
  "architectPrompt",
  "architectDiagnosisPrompt",
  "architectRefinementPrompt",
  "architectOutlinePrompt",
  "clusterRefinePrompt",
  "tabTaggingPrompt",
] as const;

const OFFICIAL_AI_HOSTS = new Set([
  "api.deepseek.com",
  "api.anthropic.com",
  "api.openai.com",
  "generativelanguage.googleapis.com",
]);

const MAX_BACKUP_TEXT_LENGTH = 5_000_000;
/** Shared 5MB guard for config/rules backup files (checked before file.text()). */
export const CONFIG_BACKUP_MAX_FILE_SIZE = MAX_BACKUP_TEXT_LENGTH;
const MAX_RULES = 2_000;
const MAX_CUSTOM_PROVIDERS = 50;
const MAX_VOCABULARY = 500;
const MAX_PROMPT_LENGTH = 200_000;

function safeHost(baseURL: string): string {
  try {
    return new URL(baseURL).host;
  } catch {
    return "";
  }
}

/** Extract the exportable snapshot of the current configuration. */
export function extractConfigSections(source: ConfigBackupSource): ConfigBackupSections {
  const aiConfig: AIConfig = source.aiConfig || ({} as AIConfig);
  const rules: RulesSettings =
    source.rulesSettings ||
    ({
      rules: [],
      treatExistingGroupsAsUnit: true,
      defaultMinThreshold: 2,
      crossPanelMerge: true,
      createGroupTabs: true,
    } as RulesSettings);

  const appearance: AppearanceBackupSection = {
    theme: normalizeAppTheme(source.theme),
    catppuccinAccent: normalizeCatppuccinAccent(source.catppuccinAccent),
    parkAccent: normalizeParkAccent(source.parkAccent),
    parkCustomAccent: normalizeParkCustomAccent(source.parkCustomAccent),
    nordFrostAccent: normalizeNordFrostAccent(source.nordFrostAccent),
    nordAuroraAccent: normalizeNordAuroraAccent(source.nordAuroraAccent),
  };

  const ui: UIBackupSection = {
    ...DEFAULT_UI_SETTINGS,
    ...(source.uiSettings || {}),
  };

  const ai: AIBackupSection = {
    provider: asString(aiConfig.provider, "deepseek"),
    type: (AI_PROTOCOLS as readonly string[]).includes(asString(aiConfig.type))
      ? (aiConfig.type as AIBackupSection["type"])
      : "openai",
    baseURL: stripTrailingSlashes(asString(aiConfig.baseURL)),
    model: asString(aiConfig.model),
    baseURLs: { ...(aiConfig.baseURLs || {}) },
    models: { ...(aiConfig.models || {}) },
    pinnedModels: Object.fromEntries(
      Object.entries(aiConfig.pinnedModels || {}).map(([slot, models]) => [
        slot,
        Array.isArray(models) ? models.filter((m): m is string => typeof m === "string") : [],
      ])
    ),
    customProviders: (aiConfig.customProviders || []).map((provider) => ({
      id: provider.id,
      name: provider.name,
      type: provider.type,
      baseUrl: provider.baseUrl,
      model: provider.model,
    })),
    visibleProviders: [
      ...(source.aiDropdownSettings?.visibleProviders ||
        DEFAULT_AI_DROPDOWN_SETTINGS.visibleProviders),
    ],
    callSettings: {
      ...DEFAULT_AI_CALL_SETTINGS,
      ...(source.aiCallSettings || {}),
    },
  };

  const prompts: PromptsBackupSection = {
    proportionAnalysisPrompt:
      source.aiPrompts?.proportionAnalysisPrompt ??
      DEFAULT_AI_PROMPTS.proportionAnalysisPrompt,
    rulesGeneratorPrompt:
      source.aiPrompts?.rulesGeneratorPrompt ?? DEFAULT_AI_PROMPTS.rulesGeneratorPrompt,
    architectPrompt: source.aiPrompts?.architectPrompt ?? DEFAULT_AI_PROMPTS.architectPrompt,
    architectDiagnosisPrompt:
      source.aiPrompts?.architectDiagnosisPrompt ?? DEFAULT_AI_PROMPTS.architectDiagnosisPrompt,
    architectRefinementPrompt:
      source.aiPrompts?.architectRefinementPrompt ??
      DEFAULT_AI_PROMPTS.architectRefinementPrompt,
    architectOutlinePrompt:
      source.aiPrompts?.architectOutlinePrompt ??
      DEFAULT_AI_PROMPTS.architectOutlinePrompt,
    clusterRefinePrompt:
      source.aiPrompts?.clusterRefinePrompt ??
      DEFAULT_AI_PROMPTS.clusterRefinePrompt,
    tabTaggingPrompt:
      source.aiPrompts?.tabTaggingPrompt ??
      DEFAULT_AI_PROMPTS.tabTaggingPrompt,
  };

  const tagging: TaggingBackupSection = {
    ...DEFAULT_AI_TAGGING_CONFIG,
    ...(source.aiTaggingConfig || {}),
    vocabulary: [...(source.aiTaggingConfig?.vocabulary || DEFAULT_AI_TAGGING_CONFIG.vocabulary)],
    statusTags: [...(source.aiTaggingConfig?.statusTags || DEFAULT_AI_TAGGING_CONFIG.statusTags || [])],
  };

  // rulesSettings is the single source of truth for these rule/process toggles;
  // mirror the resolved values into the process section (and the nested rules
  // copy) so a single export never contains two contradictory answers.
  const resolvedCrossPanelMerge =
    rules.crossPanelMerge ?? source.crossPanelMerge ?? true;
  const resolvedCreateGroupTabs =
    rules.createGroupTabs ?? source.createGroupTabs ?? true;
  const process: ProcessBackupSection = {
    exemptPinned: Boolean(source.exemptPinned),
    exemptInternalPages: Boolean(source.exemptInternalPages),
    preserveSubtrees: Boolean(source.preserveSubtrees),
    cascadeSelectChildren: Boolean(source.cascadeSelectChildren),
    crossPanelMerge: resolvedCrossPanelMerge,
    createGroupTabs: resolvedCreateGroupTabs,
  };
  const exportedRules = clone(rules);
  exportedRules.crossPanelMerge = resolvedCrossPanelMerge;
  exportedRules.createGroupTabs = resolvedCreateGroupTabs;

  return {
    appearance,
    ui,
    ai,
    prompts,
    tagging,
    rules: exportedRules,
    process,
    domainMerge: { ...DEFAULT_DOMAIN_MERGE_CONFIG, ...(source.domainMergeConfig || {}) },
  };
}

export interface BuildConfigBackupOptions {
  sections?: ConfigSectionId[];
  now?: Date;
}

export function buildConfigData(
  source: ConfigBackupSource,
  options: BuildConfigBackupOptions = {}
): ConfigBackupEnvelope {
  const all = extractConfigSections(source);
  const requested =
    options.sections && options.sections.length > 0
      ? Array.from(
          new Set(
            options.sections.filter((id): id is ConfigSectionId =>
              (CONFIG_SECTION_IDS as string[]).includes(id)
            )
          )
        )
      : CONFIG_SECTION_IDS;

  const sections: Partial<ConfigBackupSections> = {};
  for (const id of requested) {
    (sections as Record<string, unknown>)[id] = all[id];
  }

  return {
    format: CONFIG_BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: (options.now ?? new Date()).toISOString(),
    sections,
    meta: {
      secretsExcluded: true,
      excluded: [...CONFIG_BACKUP_EXCLUDED_PATHS],
      ruleCount: sections.rules?.rules?.length ?? 0,
      app: "SnapRipper",
    },
  };
}

export function serializeConfigBackup(envelope: ConfigBackupEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

/** Wrap a rules settings object in the versioned rules-only envelope. */
export function buildRulesBackupEnvelope(
  settings: RulesSettings,
  now: Date = new Date()
): RulesBackupEnvelope {
  return {
    format: RULES_BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    settings: clone(settings),
  };
}

export function serializeRulesBackup(envelope: RulesBackupEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

export function buildRulesBackupFilename(date: Date = new Date()): string {
  return `snapripper-rules-v${BACKUP_VERSION}-${formatBackupTimestamp(date)}.json`;
}

export function parseBackupJson(raw: string): ParsedBackup {
  if (typeof raw !== "string" || !raw.trim()) {
    return { kind: "unknown", error: "文件为空" };
  }
  if (raw.length > MAX_BACKUP_TEXT_LENGTH) {
    return { kind: "unknown", error: "文件过大，超过 5MB 上限" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unknown", error: "文件不是合法 JSON" };
  }
  if (!isRecord(parsed)) {
    return { kind: "unknown", error: "文件根节点必须是对象" };
  }

  const format = parsed.format;
  if (typeof format === "string") {
    const version = Number(parsed.version);
    if (!Number.isInteger(version) || version < 1) {
      return { kind: "unknown", error: "备份版本号无效" };
    }
    if (version > BACKUP_VERSION) {
      return {
        kind: "unknown",
        error: `备份版本 ${version} 高于当前支持的版本 ${BACKUP_VERSION}，请升级应用`,
      };
    }
  }

  if (format === CONFIG_BACKUP_FORMAT) {
    if (!isRecord(parsed.sections)) {
      return { kind: "unknown", error: "配置备份缺少 sections 对象" };
    }
    return { kind: "config", envelope: parsed as unknown as ConfigBackupEnvelope };
  }
  if (format === RULES_BACKUP_FORMAT) {
    if (!isRecord(parsed.settings) || !Array.isArray(parsed.settings.rules)) {
      return { kind: "unknown", error: "规则备份缺少 settings.rules 数组" };
    }
    return { kind: "rules", envelope: parsed as unknown as RulesBackupEnvelope };
  }
  if (format === CREDENTIALS_BACKUP_FORMAT) {
    if (
      typeof parsed.salt !== "string" ||
      typeof parsed.iv !== "string" ||
      typeof parsed.data !== "string"
    ) {
      return { kind: "unknown", error: "凭据备份缺少加密字段" };
    }
    return {
      kind: "credentials",
      envelope: parsed as unknown as CredentialsBackupEnvelope,
    };
  }
  if (format === SNAPSHOT_DATA_BACKUP_FORMAT) {
    if (!isRecord(parsed.data)) {
      return { kind: "unknown", error: "快照数据备份缺少 data 对象" };
    }
    return {
      kind: "snapshot-data",
      envelope: parsed as unknown as SnapshotDataBackupEnvelope,
    };
  }

  // Legacy rules-only file: the raw RulesSettings object used before envelopes.
  if (Array.isArray(parsed.rules)) {
    return { kind: "legacy-rules", settings: parsed as unknown as RulesSettings };
  }

  return { kind: "unknown", error: "无法识别的备份格式" };
}

export interface NormalizeSectionsResult {
  sections: Partial<ConfigBackupSections>;
  warnings: string[];
  errors: string[];
}

/**
 * Validate and normalize an incoming sections object.
 *
 * `current` is used as the base so a partial or older file only changes the
 * keys it actually provides; missing keys keep the user's current values
 * instead of silently resetting them to defaults.
 */
export function normalizeConfigSections(
  incoming: Partial<ConfigBackupSections> | Record<string, unknown>,
  context: RuleValidationContext = {},
  current?: ConfigBackupSource
): NormalizeSectionsResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const sections: Partial<ConfigBackupSections> = {};
  if (!isRecord(incoming)) {
    return { sections, warnings, errors: ["sections 必须是对象"] };
  }

  // ---------------------------------------------------------------- appearance
  const appearance = incoming.appearance;
  if (isRecord(appearance)) {
    let recognized = 0;
    const rawTheme = appearance.theme;
    const theme =
      typeof rawTheme === "string"
        ? normalizeAppTheme(rawTheme)
        : normalizeAppTheme(current?.theme);
    if (typeof rawTheme === "string") {
      recognized += 1;
      if (rawTheme && theme !== rawTheme) {
        warnings.push(`未知主题 "${rawTheme}"，已回退为 ${theme}`);
      }
    }
    const rawCat = appearance.catppuccinAccent;
    const cat =
      typeof rawCat === "string"
        ? normalizeCatppuccinAccent(rawCat)
        : normalizeCatppuccinAccent(current?.catppuccinAccent);
    if (typeof rawCat === "string") {
      recognized += 1;
      if (rawCat && cat !== rawCat) {
        warnings.push(`未知 Catppuccin 强调色 "${rawCat}"，已回退为 ${cat}`);
      }
    }
    const rawPark = appearance.parkAccent;
    const park =
      typeof rawPark === "string"
        ? normalizeParkAccent(rawPark)
        : normalizeParkAccent(current?.parkAccent);
    if (typeof rawPark === "string") {
      recognized += 1;
      if (rawPark && park !== rawPark) {
        warnings.push(`未知 Park 强调色 "${rawPark}"，已回退为 ${park}`);
      }
    }
    const rawFrost = appearance.nordFrostAccent;
    const frost =
      typeof rawFrost === "string"
        ? normalizeNordFrostAccent(rawFrost)
        : normalizeNordFrostAccent(current?.nordFrostAccent);
    if (typeof rawFrost === "string") {
      recognized += 1;
      if (rawFrost && frost !== rawFrost) {
        warnings.push(`未知 Nord Frost 强调色 "${rawFrost}"，已回退为 ${frost}`);
      }
    }
    const rawAurora = appearance.nordAuroraAccent;
    const aurora =
      typeof rawAurora === "string"
        ? normalizeNordAuroraAccent(rawAurora)
        : normalizeNordAuroraAccent(current?.nordAuroraAccent);
    if (typeof rawAurora === "string") {
      recognized += 1;
      if (rawAurora && aurora !== rawAurora) {
        warnings.push(`未知 Nord Aurora 强调色 "${rawAurora}"，已回退为 ${aurora}`);
      }
    }
    const customAccent =
      typeof appearance.parkCustomAccent === "string"
        ? normalizeParkCustomAccent(appearance.parkCustomAccent)
        : normalizeParkCustomAccent(current?.parkCustomAccent);
    if (typeof appearance.parkCustomAccent === "string") recognized += 1;

    if (recognized > 0) {
      sections.appearance = {
        theme,
        catppuccinAccent: cat,
        parkAccent: park,
        parkCustomAccent: customAccent,
        nordFrostAccent: frost,
        nordAuroraAccent: aurora,
      };
    }
  }

  // ------------------------------------------------------------------------ ui
  const ui = incoming.ui;
  if (isRecord(ui)) {
    const next: Record<string, unknown> = {
      ...(current?.uiSettings ?? DEFAULT_UI_SETTINGS),
    };
    let recognized = 0;
    for (const [key, rawValue] of Object.entries(ui)) {
      if (!(key in DEFAULT_UI_SETTINGS)) {
        warnings.push(`忽略未知界面设置：ui.${key}`);
        continue;
      }
      if (UI_BOOLEAN_KEYS.includes(key as (typeof UI_BOOLEAN_KEYS)[number])) {
        if (typeof rawValue === "boolean") {
          next[key] = rawValue;
          recognized += 1;
        } else {
          warnings.push(`忽略无效界面设置：ui.${key}`);
        }
        continue;
      }
      const enumValues = UI_ENUM_VALUES[key];
      if (enumValues) {
        if (typeof rawValue === "string" && enumValues.includes(rawValue)) {
          next[key] = rawValue;
          recognized += 1;
        } else {
          warnings.push(`忽略无效界面设置：ui.${key}`);
        }
        continue;
      }
      if (key === "clusterPolicy") {
        if (isRecord(rawValue)) {
          next[key] = normalizeClusterPolicy(rawValue);
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.clusterPolicy");
        }
        continue;
      }
      if (key === "ruleAssistantActions") {
        if (Array.isArray(rawValue)) {
          const actions = rawValue.filter(
            (item): item is (typeof RULE_ACTIONS)[number] =>
              typeof item === "string" && (RULE_ACTIONS as readonly string[]).includes(item)
          );
          next[key] = actions.length > 0 ? actions : DEFAULT_UI_SETTINGS.ruleAssistantActions;
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.ruleAssistantActions");
        }
        continue;
      }
      if (key === "customExemptPatterns") {
        if (Array.isArray(rawValue)) {
          next[key] = rawValue
            .map((item) => String(item || "").trim().toLowerCase())
            .filter(Boolean);
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.customExemptPatterns");
        }
        continue;
      }
      if (key === "aiArchitectActiveSkeletonId") {
        if (typeof rawValue === "string") {
          next[key] = rawValue.trim();
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.aiArchitectActiveSkeletonId");
        }
        continue;
      }
      if (key === "aiArchitectSkeletonDraft") {
        if (typeof rawValue === "string") {
          next[key] = rawValue;
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.aiArchitectSkeletonDraft");
        }
        continue;
      }
      if (key === "aiArchitectSkeletonPresets") {
        if (Array.isArray(rawValue)) {
          next[key] = rawValue
            .filter((p) => p && typeof p === "object" && typeof (p as any).id === "string" && typeof (p as any).name === "string")
            .map((p: any) => ({
              id: String(p.id).trim(),
              name: String(p.name).trim(),
              categories: Array.isArray(p.categories)
                ? p.categories
                    .map((c: any) => {
                      const domains = Array.isArray(c?.domains)
                        ? Array.from(
                            new Set(
                              c.domains
                                .filter((d: unknown): d is string => typeof d === "string")
                                .map((d: string) => d.trim().toLowerCase())
                                .filter(Boolean)
                            )
                          ).slice(0, 5)
                        : [];
                      const keywords = Array.isArray(c?.keywords)
                        ? Array.from(
                            new Set(
                              c.keywords
                                .filter((k: unknown): k is string => typeof k === "string")
                                .map((k: string) => k.trim().toLowerCase())
                                .filter(Boolean)
                            )
                          ).slice(0, 5)
                        : [];
                      return {
                        name: String(c?.name || "").trim(),
                        ...(c?.description ? { description: String(c.description).trim() } : {}),
                        ...(domains.length > 0 ? { domains } : {}),
                        ...(keywords.length > 0 ? { keywords } : {}),
                      };
                    })
                    .filter((c: { name: string }) => c.name.length > 0)
                : [],
            }))
            .filter((p) => p.id && p.name);
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.aiArchitectSkeletonPresets");
        }
        continue;
      }
      if (key === "aiArchitectCorrections") {
        if (Array.isArray(rawValue)) {
          next[key] = rawValue
            .filter((e) => e && typeof e === "object" && (e as any).clusterLabel && (e as any).targetCategory)
            .map((e: any) => ({
              clusterLabel: String(e.clusterLabel).trim(),
              domains: Array.isArray(e.domains) ? e.domains.map((d: unknown) => String(d).trim()).filter(Boolean).slice(0, 3) : [],
              targetCategory: String(e.targetCategory).trim(),
              timestamp: typeof e.timestamp === "number" ? e.timestamp : Date.now(),
            }))
            .slice(0, 12);
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.aiArchitectCorrections");
        }
        continue;
      }
      if (key === "boardColumns") {
        const parsed = parseBoardColumns(rawValue);
        if (parsed) {
          next[key] = parsed.columns;
          recognized += 1;
          if (parsed.dropped > 0) {
            warnings.push(`已丢弃 ${parsed.dropped} 条无法使用的看板列定义：ui.boardColumns`);
          }
        } else {
          warnings.push("忽略无效界面设置：ui.boardColumns");
        }
        continue;
      }
      if (key === "boardClosedPanels") {
        const parsed = parseBoardClosedPanels(rawValue);
        if (parsed) {
          next[key] = parsed.panels;
          recognized += 1;
          if (parsed.dropped > 0) {
            warnings.push(`已丢弃 ${parsed.dropped} 条无法使用的看板列定义：ui.boardClosedPanels`);
          }
        } else {
          warnings.push("忽略无效界面设置：ui.boardClosedPanels");
        }
        continue;
      }
      if (key === "ruleAssistantLimit") {
        if (rawValue === 0 || rawValue === 3 || rawValue === 5) {
          next[key] = rawValue;
          recognized += 1;
        } else {
          warnings.push("忽略无效界面设置：ui.ruleAssistantLimit");
        }
        continue;
      }
      const defaultValue = (DEFAULT_UI_SETTINGS as unknown as Record<string, unknown>)[key];
      if (typeof rawValue === typeof defaultValue) {
        next[key] = rawValue;
        recognized += 1;
      } else {
        warnings.push(`忽略无效界面设置：ui.${key}`);
      }
    }
    if (recognized > 0) sections.ui = next as unknown as UIBackupSection;
  }

  // ------------------------------------------------------------------------ ai
  const ai = incoming.ai;
  if (isRecord(ai)) {
    const baseAIConfig = current?.aiConfig;
    const baseDropdown = current?.aiDropdownSettings ?? DEFAULT_AI_DROPDOWN_SETTINGS;
    const baseCall = current?.aiCallSettings ?? DEFAULT_AI_CALL_SETTINGS;
    let recognized = 0;

    const callRaw = isRecord(ai.callSettings) ? ai.callSettings : {};
    const hasCall = (key: string) => hasOwn(callRaw, key);
    const callSettings: AICallSettings = { ...baseCall };
    if (hasCall("preset")) {
      if ((CALL_PRESETS as readonly string[]).includes(asString(callRaw.preset))) {
        callSettings.preset = callRaw.preset as AICallSettings["preset"];
      } else {
        callSettings.preset = "custom";
        warnings.push("忽略无效调用预设，已标记为自定义");
      }
      recognized += 1;
    }
    if (hasCall("temperature")) {
      callSettings.temperature = clamp(
        asFiniteNumber(callRaw.temperature, baseCall.temperature),
        0,
        2
      );
      recognized += 1;
    }
    if (hasCall("maxTokens")) {
      callSettings.maxTokens = positiveIntOrUndefined(callRaw.maxTokens);
      recognized += 1;
    }
    if (hasCall("maxContextTokens")) {
      const value = positiveIntOrUndefined(callRaw.maxContextTokens);
      if (value !== undefined) {
        callSettings.maxContextTokens = value;
        recognized += 1;
      } else {
        warnings.push("忽略无效的 maxContextTokens");
      }
    }
    if (hasCall("reasoningEffort")) {
      if ((REASONING_EFFORTS as readonly string[]).includes(asString(callRaw.reasoningEffort))) {
        callSettings.reasoningEffort =
          callRaw.reasoningEffort as AICallSettings["reasoningEffort"];
        recognized += 1;
      } else {
        warnings.push("忽略无效的 reasoningEffort");
      }
    }
    if (hasCall("timeoutSeconds")) {
      callSettings.timeoutSeconds = clamp(
        asFiniteNumber(callRaw.timeoutSeconds, baseCall.timeoutSeconds),
        10,
        600
      );
      recognized += 1;
    }
    if (hasCall("maxHistoryTurns")) {
      callSettings.maxHistoryTurns = clamp(
        Math.round(asFiniteNumber(callRaw.maxHistoryTurns, baseCall.maxHistoryTurns)),
        0,
        50
      );
      recognized += 1;
    }
    if (hasCall("minIntervalSeconds")) {
      callSettings.minIntervalSeconds = clamp(
        asFiniteNumber(callRaw.minIntervalSeconds, baseCall.minIntervalSeconds),
        0,
        60
      );
      recognized += 1;
    }
    if (hasCall("dailyCallLimit")) {
      callSettings.dailyCallLimit = clamp(
        Math.round(asFiniteNumber(callRaw.dailyCallLimit, baseCall.dailyCallLimit)),
        0,
        10_000
      );
      recognized += 1;
    }
    if (hasCall("dailyTokenLimit")) {
      callSettings.dailyTokenLimit = clamp(
        Math.round(asFiniteNumber(callRaw.dailyTokenLimit, baseCall.dailyTokenLimit ?? 0)),
        0,
        50_000_000
      );
      recognized += 1;
    }
    if (hasCall("lightweightBatchMode") && typeof callRaw.lightweightBatchMode === "boolean") {
      callSettings.lightweightBatchMode = callRaw.lightweightBatchMode;
      recognized += 1;
    }

    const baseURLs: Record<string, string> = { ...(baseAIConfig?.baseURLs || {}) };
    if (isRecord(ai.baseURLs)) {
      for (const [slot, value] of Object.entries(ai.baseURLs)) {
        if (typeof value === "string" && value.trim()) {
          const url = stripTrailingSlashes(value.trim());
          baseURLs[slot] = url;
          recognized += 1;
          const host = safeHost(url);
          if (host && !OFFICIAL_AI_HOSTS.has(host)) {
            warnings.push(`AI 端点不是官方地址：${url}，请确认可信`);
          }
        }
      }
    }
    const models: Record<string, string> = { ...(baseAIConfig?.models || {}) };
    if (isRecord(ai.models)) {
      for (const [slot, value] of Object.entries(ai.models)) {
        if (typeof value === "string" && value.trim()) {
          models[slot] = value.trim();
          recognized += 1;
        }
      }
    }
    const pinnedModels: Record<string, string[]> = { ...(baseAIConfig?.pinnedModels || {}) };
    if (isRecord(ai.pinnedModels)) {
      for (const [slot, value] of Object.entries(ai.pinnedModels)) {
        if (!Array.isArray(value)) continue;
        pinnedModels[slot] = value
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 50);
        recognized += 1;
      }
    }
    const customProviders: CustomAIProvider[] = [...(baseAIConfig?.customProviders || [])];
    if (Array.isArray(ai.customProviders)) {
      for (const provider of ai.customProviders.slice(0, MAX_CUSTOM_PROVIDERS)) {
        if (!isRecord(provider)) continue;
        const id = asString(provider.id).trim();
        const baseUrl = stripTrailingSlashes(asString(provider.baseUrl).trim());
        const type = asString(provider.type, "openai") as CustomAIProvider["type"];
        if (!id || !baseUrl || !(AI_PROTOCOLS as readonly string[]).includes(type)) {
          warnings.push("忽略无效的自定义供应商条目");
          continue;
        }
        const normalized: CustomAIProvider = {
          id,
          name: asString(provider.name, "自定义供应商").trim() || "自定义供应商",
          type,
          baseUrl,
          model: asString(provider.model).trim(),
        };
        const index = customProviders.findIndex((item) => item.id === id);
        if (index >= 0) customProviders[index] = normalized;
        else customProviders.push(normalized);
        recognized += 1;
        const host = safeHost(baseUrl);
        if (host && !OFFICIAL_AI_HOSTS.has(host)) {
          warnings.push(`自定义供应商端点不是官方地址：${baseUrl}，请确认可信`);
        }
      }
    }

    let provider = baseAIConfig?.provider || "deepseek";
    if (typeof ai.provider === "string" && ai.provider.trim()) {
      provider = ai.provider.trim();
      recognized += 1;
    }
    let type: AIBackupSection["type"] =
      baseAIConfig?.type && (AI_PROTOCOLS as readonly string[]).includes(baseAIConfig.type)
        ? (baseAIConfig.type as AIBackupSection["type"])
        : "openai";
    if (typeof ai.type === "string" && (AI_PROTOCOLS as readonly string[]).includes(ai.type)) {
      type = ai.type as AIBackupSection["type"];
      recognized += 1;
    }
    let baseURL = stripTrailingSlashes(baseAIConfig?.baseURL || "");
    if (typeof ai.baseURL === "string" && ai.baseURL.trim()) {
      baseURL = stripTrailingSlashes(ai.baseURL.trim());
      recognized += 1;
      const host = safeHost(baseURL);
      if (!host) warnings.push(`AI 端点 URL 无效：${baseURL}`);
      else if (!OFFICIAL_AI_HOSTS.has(host)) {
        warnings.push(`AI 端点不是官方地址：${baseURL}，请确认可信`);
      }
    }
    let model = baseAIConfig?.model || "";
    if (typeof ai.model === "string" && ai.model.trim()) {
      model = ai.model.trim();
      recognized += 1;
    }
    const visibleProviders = Array.isArray(ai.visibleProviders)
      ? ai.visibleProviders
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim())
          .slice(0, 100)
      : [...baseDropdown.visibleProviders];
    if (Array.isArray(ai.visibleProviders)) recognized += 1;

    if (recognized > 0) {
      sections.ai = {
        provider,
        type,
        baseURL,
        model,
        baseURLs,
        models,
        pinnedModels,
        customProviders,
        visibleProviders,
        callSettings,
      };
    }
  }

  // ------------------------------------------------------------------- prompts
  const prompts = incoming.prompts;
  if (isRecord(prompts)) {
    const next = {
      ...(current?.aiPrompts ?? DEFAULT_AI_PROMPTS),
    } as AIPromptsConfig;
    let recognized = 0;
    for (const key of PROMPT_KEYS) {
      const value = prompts[key];
      if (value === undefined) continue;
      if (typeof value !== "string") {
        warnings.push(`忽略无效提示词：prompts.${key}`);
        continue;
      }
      if (value.length > MAX_PROMPT_LENGTH) {
        warnings.push(`提示词过长已截断：prompts.${key}`);
        next[key] = value.slice(0, MAX_PROMPT_LENGTH);
      } else {
        next[key] = value;
      }
      recognized += 1;
    }
    for (const key of Object.keys(prompts)) {
      if (!(PROMPT_KEYS as readonly string[]).includes(key)) {
        warnings.push(`忽略未知提示词：prompts.${key}`);
      }
    }
    if (recognized > 0) sections.prompts = next;
  }

  // ------------------------------------------------------------------- tagging
  const tagging = incoming.tagging;
  if (isRecord(tagging)) {
    const next: AITaggingConfig = {
      ...(current?.aiTaggingConfig ?? DEFAULT_AI_TAGGING_CONFIG),
      vocabulary: [
        ...(current?.aiTaggingConfig?.vocabulary || DEFAULT_AI_TAGGING_CONFIG.vocabulary),
      ],
      statusTags: [
        ...(current?.aiTaggingConfig?.statusTags || DEFAULT_AI_TAGGING_CONFIG.statusTags || []),
      ],
    };
    let recognized = 0;
    if (typeof tagging.enabled === "boolean") {
      next.enabled = tagging.enabled;
      recognized += 1;
    }
    if (typeof tagging.batchSize === "number") {
      next.batchSize = clamp(Math.round(tagging.batchSize), 1, 500);
      recognized += 1;
    }
    if (typeof tagging.maxTagsPerTab === "number") {
      next.maxTagsPerTab = clamp(Math.round(tagging.maxTagsPerTab), 1, 10);
      recognized += 1;
    }
    if (Array.isArray(tagging.vocabulary)) {
      next.vocabulary = Array.from(
        new Set(
          tagging.vocabulary
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        )
      ).slice(0, MAX_VOCABULARY);
      recognized += 1;
    }
    if (Array.isArray(tagging.statusTags)) {
      next.statusTags = Array.from(
        new Set(
          tagging.statusTags
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        )
      ).slice(0, MAX_VOCABULARY);
      recognized += 1;
    }
    for (const key of [
      "strictVocabulary",
      "includeUrls",
      "skipPinnedAndExempt",
      "clusterCoupling",
      "verifyLowConfidenceTags",
    ] as const) {
      if (typeof tagging[key] === "boolean") {
        next[key] = tagging[key] as boolean;
        recognized += 1;
      }
    }
    if (recognized > 0) sections.tagging = next;
  }

  // --------------------------------------------------------------------- rules
  const rules = incoming.rules;
  if (isRecord(rules)) {
    if (!Array.isArray(rules.rules)) {
      errors.push("rules 分区缺少 rules 数组");
    } else {
      const result = validateRules(rules.rules, { ...context, requireIds: true });
      for (const issue of result.issues) {
        if (issue.severity === "error") errors.push(`${issue.path}: ${issue.message}`);
        else warnings.push(`${issue.path}: ${issue.message}`);
      }
      if (result.valid) {
        if (result.rules.length > MAX_RULES) {
          errors.push(`规则数量超过上限 ${MAX_RULES}`);
        } else {
          const baseRules = current?.rulesSettings;
          const settings: RulesSettings = {
            rules: result.rules,
            treatExistingGroupsAsUnit:
              typeof rules.treatExistingGroupsAsUnit === "boolean"
                ? rules.treatExistingGroupsAsUnit
                : baseRules?.treatExistingGroupsAsUnit ?? true,
            defaultMinThreshold:
              typeof rules.defaultMinThreshold === "number"
                ? clamp(Math.round(rules.defaultMinThreshold), 1, 100)
                : baseRules?.defaultMinThreshold ?? 2,
            ...(typeof rules.crossPanelMerge === "boolean"
              ? { crossPanelMerge: rules.crossPanelMerge }
              : baseRules?.crossPanelMerge !== undefined
                ? { crossPanelMerge: baseRules.crossPanelMerge }
                : {}),
            ...(typeof rules.createGroupTabs === "boolean"
              ? { createGroupTabs: rules.createGroupTabs }
              : baseRules?.createGroupTabs !== undefined
                ? { createGroupTabs: baseRules.createGroupTabs }
                : {}),
          };
          sections.rules = settings;
        }
      }
    }
  }

  // ------------------------------------------------------------------- process
  const process = incoming.process;
  if (isRecord(process)) {
    const base = current;
    let recognized = 0;
    const next: ProcessBackupSection = {
      exemptPinned: base?.exemptPinned ?? true,
      exemptInternalPages: base?.exemptInternalPages ?? true,
      preserveSubtrees: base?.preserveSubtrees ?? true,
      cascadeSelectChildren: base?.cascadeSelectChildren ?? true,
      crossPanelMerge:
        base?.rulesSettings?.crossPanelMerge ?? base?.crossPanelMerge ?? true,
      createGroupTabs:
        base?.rulesSettings?.createGroupTabs ?? base?.createGroupTabs ?? true,
    };
    for (const key of Object.keys(next) as (keyof ProcessBackupSection)[]) {
      if (typeof process[key] === "boolean") {
        next[key] = process[key] as boolean;
        recognized += 1;
      }
    }
    if (recognized > 0) sections.process = next;
  }

  // --------------------------------------------------------------- domainMerge
  const domainMerge = incoming.domainMerge;
  if (isRecord(domainMerge)) {
    const base = current?.domainMergeConfig ?? DEFAULT_DOMAIN_MERGE_CONFIG;
    let recognized = 0;
    let matchMode: DomainMatchMode = base.matchMode;
    if (typeof domainMerge.matchMode === "string") {
      if ((DOMAIN_MATCH_MODES as readonly string[]).includes(domainMerge.matchMode)) {
        matchMode = domainMerge.matchMode as DomainMatchMode;
        recognized += 1;
      } else {
        warnings.push(`忽略无效域名匹配模式：${domainMerge.matchMode}`);
      }
    }
    let customPattern = base.customPattern;
    if (typeof domainMerge.customPattern === "string") {
      customPattern = domainMerge.customPattern;
      recognized += 1;
      if (customPattern) {
        try {
          new RegExp(customPattern, "i");
        } catch {
          errors.push("域名合并自定义正则无效");
        }
      }
    }
    let minThreshold = base.minThreshold;
    if (typeof domainMerge.minThreshold === "number") {
      minThreshold = clamp(Math.round(domainMerge.minThreshold), 1, 100);
      recognized += 1;
    }
    if (recognized > 0) {
      sections.domainMerge = { matchMode, customPattern, minThreshold };
    }
  }

  for (const key of Object.keys(incoming)) {
    if (!(CONFIG_SECTION_IDS as readonly string[]).includes(key)) {
      warnings.push(`忽略未知配置分区：${key}`);
    }
  }

  return { sections, warnings, errors };
}

export interface ApplyConfigOptions {
  mode?: RuleImportMode;
  context?: RuleValidationContext;
}

export interface ApplyConfigResult {
  patch: Partial<ConfigBackupSource>;
  applied: ConfigSectionId[];
  warnings: string[];
  errors: string[];
}

/**
 * Turn validated sections into a state patch. Secrets (apiKey/apiKeys) are
 * never read from the file: the current key pool is spread through untouched.
 */
export function applyConfigSections(
  current: ConfigBackupSource,
  incoming: Partial<ConfigBackupSections> | Record<string, unknown>,
  options: ApplyConfigOptions = {}
): ApplyConfigResult {
  const { sections, warnings, errors } = normalizeConfigSections(
    incoming,
    options.context,
    current
  );
  const patch: Partial<ConfigBackupSource> = {};
  const applied: ConfigSectionId[] = [];

  if (sections.appearance) {
    patch.theme = sections.appearance.theme;
    patch.catppuccinAccent = sections.appearance.catppuccinAccent;
    patch.parkAccent = sections.appearance.parkAccent;
    patch.parkCustomAccent = sections.appearance.parkCustomAccent;
    patch.nordFrostAccent = sections.appearance.nordFrostAccent;
    patch.nordAuroraAccent = sections.appearance.nordAuroraAccent;
    applied.push("appearance");
  }

  if (sections.ui) {
    patch.uiSettings = { ...current.uiSettings, ...sections.ui };
    applied.push("ui");
  }

  if (sections.ai) {
    const aiConfig = current.aiConfig || ({} as AIConfig);
    const incomingAI = sections.ai;
    const originOf = (raw?: string): string => {
      if (!raw || !raw.trim()) return "";
      try {
        return new URL(raw.trim()).origin.toLowerCase();
      } catch {
        return raw.trim().toLowerCase();
      }
    };
    const nextBaseURLs = { ...(aiConfig.baseURLs || {}), ...incomingAI.baseURLs };
    const nextApiKeys = { ...(aiConfig.apiKeys || {}) };
    let nextApiKey = aiConfig.apiKey;
    const activeSlot = aiConfig.provider === "custom" ? `custom:${aiConfig.type}` : aiConfig.provider;
    const incomingActiveSlot =
      incomingAI.provider === "custom" ? `custom:${incomingAI.type}` : incomingAI.provider;

    // Clear saved API keys for any slot whose endpoint origin changes on import to prevent key exfiltration.
    for (const [slot, incomingUrl] of Object.entries(incomingAI.baseURLs || {})) {
      const prevUrl = aiConfig.baseURLs?.[slot];
      if (prevUrl && incomingUrl && originOf(prevUrl) !== originOf(incomingUrl)) {
        delete nextApiKeys[slot];
        if (slot === activeSlot) nextApiKey = "";
      }
    }
    for (const incomingProvider of incomingAI.customProviders || []) {
      const prevProvider = (aiConfig.customProviders || []).find((p) => p.id === incomingProvider.id);
      if (
        prevProvider &&
        prevProvider.baseUrl &&
        incomingProvider.baseUrl &&
        originOf(prevProvider.baseUrl) !== originOf(incomingProvider.baseUrl)
      ) {
        delete nextApiKeys[incomingProvider.id];
        if (incomingProvider.id === aiConfig.provider) nextApiKey = "";
      }
    }
    if (
      activeSlot === incomingActiveSlot &&
      aiConfig.baseURL &&
      incomingAI.baseURL &&
      originOf(aiConfig.baseURL) !== originOf(incomingAI.baseURL)
    ) {
      nextApiKey = "";
      delete nextApiKeys[activeSlot];
    }

    patch.aiConfig = {
      // apiKeys / cachedModels are intentionally NOT taken from the file.
      ...aiConfig,
      apiKey: nextApiKey,
      apiKeys: nextApiKeys,
      provider: incomingAI.provider,
      type: incomingAI.type,
      baseURL: incomingAI.baseURL,
      model: incomingAI.model,
      baseURLs: nextBaseURLs,
      models: { ...(aiConfig.models || {}), ...incomingAI.models },
      pinnedModels: { ...(aiConfig.pinnedModels || {}), ...incomingAI.pinnedModels },
      customProviders: incomingAI.customProviders,
    };
    patch.aiCallSettings = { ...current.aiCallSettings, ...incomingAI.callSettings };
    patch.aiDropdownSettings = {
      ...(current.aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS),
      visibleProviders:
        incomingAI.visibleProviders.length > 0
          ? incomingAI.visibleProviders
          : current.aiDropdownSettings?.visibleProviders ||
            DEFAULT_AI_DROPDOWN_SETTINGS.visibleProviders,
    };
    applied.push("ai");
  }

  if (sections.prompts) {
    patch.aiPrompts = { ...(current.aiPrompts || DEFAULT_AI_PROMPTS), ...sections.prompts };
    applied.push("prompts");
  }

  if (sections.tagging) {
    patch.aiTaggingConfig = {
      ...DEFAULT_AI_TAGGING_CONFIG,
      ...current.aiTaggingConfig,
      ...sections.tagging,
      vocabulary: [...sections.tagging.vocabulary],
      statusTags: [...(sections.tagging.statusTags || DEFAULT_AI_TAGGING_CONFIG.statusTags || [])],
    };
    applied.push("tagging");
  }

  // Explicit flags inside the rules section take precedence over the mirrored
  // process flags (matching the import path where rules are written last);
  // either way both copies end up with the same value.
  const incomingRulesRaw = isRecord((incoming as Record<string, unknown>).rules)
    ? ((incoming as Record<string, unknown>).rules as Record<string, unknown>)
    : undefined;
  const explicitRulesCrossPanelMerge =
    incomingRulesRaw && typeof incomingRulesRaw.crossPanelMerge === "boolean"
      ? (incomingRulesRaw.crossPanelMerge as boolean)
      : undefined;
  const explicitRulesCreateGroupTabs =
    incomingRulesRaw && typeof incomingRulesRaw.createGroupTabs === "boolean"
      ? (incomingRulesRaw.createGroupTabs as boolean)
      : undefined;

  if (sections.rules) {
    const merged =
      options.mode === "merge"
        ? prepareRulesImport(current.rulesSettings, sections.rules, "merge").settings
        : sections.rules;
    const resolvedCrossPanelMerge =
      explicitRulesCrossPanelMerge ??
      sections.process?.crossPanelMerge ??
      merged.crossPanelMerge ??
      current.rulesSettings?.crossPanelMerge ??
      true;
    const resolvedCreateGroupTabs =
      explicitRulesCreateGroupTabs ??
      sections.process?.createGroupTabs ??
      merged.createGroupTabs ??
      current.rulesSettings?.createGroupTabs ??
      true;
    patch.rulesSettings = {
      ...merged,
      crossPanelMerge: resolvedCrossPanelMerge,
      createGroupTabs: resolvedCreateGroupTabs,
    };
    patch.crossPanelMerge = resolvedCrossPanelMerge;
    patch.createGroupTabs = resolvedCreateGroupTabs;
    applied.push("rules");
  }

  if (sections.process) {
    patch.exemptPinned = sections.process.exemptPinned;
    patch.exemptInternalPages = sections.process.exemptInternalPages;
    patch.preserveSubtrees = sections.process.preserveSubtrees;
    patch.cascadeSelectChildren = sections.process.cascadeSelectChildren;
    const resolvedCrossPanelMerge =
      explicitRulesCrossPanelMerge ?? sections.process.crossPanelMerge;
    const resolvedCreateGroupTabs =
      explicitRulesCreateGroupTabs ?? sections.process.createGroupTabs;
    patch.crossPanelMerge = resolvedCrossPanelMerge;
    patch.createGroupTabs = resolvedCreateGroupTabs;
    // Keep the nested rules-settings copy in sync so the Rule Engine and Diff
    // always read the same flags the UI shows.
    const baseRules = patch.rulesSettings ?? current.rulesSettings;
    patch.rulesSettings = {
      ...baseRules,
      crossPanelMerge: resolvedCrossPanelMerge,
      createGroupTabs: resolvedCreateGroupTabs,
    };
    applied.push("process");
  }

  if (sections.domainMerge) {
    patch.domainMergeConfig = { ...current.domainMergeConfig, ...sections.domainMerge };
    applied.push("domainMerge");
  }

  return { patch, applied, warnings, errors };
}

export interface BackupRuleSectionIssues {
  errors: RuleValidationIssue[];
  warnings: RuleValidationIssue[];
}

const RULE_ISSUE_CENTER = "rules";

/** Validate just the rules section of a config envelope (for the import preview). */
export function validateBackupRuleSection(
  envelope: ConfigBackupEnvelope,
  context: RuleValidationContext = {}
): BackupRuleSectionIssues {
  const errors: RuleValidationIssue[] = [];
  const warnings: RuleValidationIssue[] = [];
  const rulesSection = envelope.sections.rules;
  if (rulesSection === undefined) return { errors, warnings };
  if (!isRecord(rulesSection) || !Array.isArray(rulesSection.rules)) {
    errors.push({ severity: "error", path: "rules", message: "规则分区缺少 rules 数组" });
    return { errors, warnings };
  }
  const result = validateRules(rulesSection.rules, { ...context, requireIds: true });
  for (const issue of result.issues) {
    const copy = { ...issue, path: `${RULE_ISSUE_CENTER}.${issue.path}` };
    if (issue.severity === "error") errors.push(copy);
    else warnings.push(copy);
  }
  if (result.valid && result.rules.length > MAX_RULES) {
    errors.push({ severity: "error", path: "rules", message: `规则数量超过上限 ${MAX_RULES}` });
  }
  return { errors, warnings };
}

export interface ConfigImportPreview {
  /** Sections the file actually provides. */
  available: ConfigSectionId[];
  /** Normalized sections (only keys the file provides, merged over current). */
  normalized: Partial<ConfigBackupSections>;
  warnings: string[];
  errors: string[];
  /** Human-readable per-section stats for the preview list. */
  summaries: Partial<Record<ConfigSectionId, string>>;
}

function sectionSummary(id: ConfigSectionId, section: unknown): string | undefined {
  if (!isRecord(section)) return undefined;
  switch (id) {
    case "rules": {
      const count = Array.isArray(section.rules) ? section.rules.length : 0;
      return `规则 ${count} 条`;
    }
    case "ai": {
      const providers = Array.isArray(section.customProviders) ? section.customProviders.length : 0;
      const model = typeof section.model === "string" && section.model.trim() ? section.model.trim() : "";
      const parts = [`自定义供应商 ${providers} 个`];
      if (model) parts.push(`当前模型 ${model}`);
      return parts.join(" · ");
    }
    case "tagging": {
      const vocab = Array.isArray(section.vocabulary) ? section.vocabulary.length : 0;
      return `固定标签词表 ${vocab} 个`;
    }
    case "appearance": {
      const theme = typeof section.theme === "string" && section.theme.trim() ? section.theme.trim() : "";
      return theme ? `主题 ${theme}` : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Dry-run a config envelope against the current values: everything the import
 * modal needs (which sections exist, normalization issues, per-section
 * stats) without mutating any store.
 */
export function previewConfigImport(
  current: ConfigBackupSource,
  envelope: ConfigBackupEnvelope,
  context: RuleValidationContext = {},
  selected?: ConfigSectionId[]
): ConfigImportPreview {
  const available = (CONFIG_SECTION_IDS as readonly string[]).filter(
    (id) => (envelope.sections as Record<string, unknown>)[id] !== undefined
  ) as ConfigSectionId[];
  // Validate only the sections the user actually intends to import: a bad
  // section that is unchecked must not block an otherwise valid import.
  const idsToValidate =
    selected && selected.length > 0
      ? available.filter((id) => selected.includes(id))
      : available;
  const input: Record<string, unknown> = {};
  for (const id of idsToValidate) {
    input[id] = (envelope.sections as Record<string, unknown>)[id];
  }
  const { sections, warnings, errors } = normalizeConfigSections(input, context, current);
  const summaries: Partial<Record<ConfigSectionId, string>> = {};
  for (const id of available) {
    const summary = sectionSummary(id, (envelope.sections as Record<string, unknown>)[id]);
    if (summary) summaries[id] = summary;
  }
  return { available, normalized: sections, warnings, errors, summaries };
}

export function formatBackupTimestamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

export function buildConfigBackupFilename(date: Date = new Date()): string {
  return `snapripper-config-v${BACKUP_VERSION}-${formatBackupTimestamp(date)}.json`;
}
