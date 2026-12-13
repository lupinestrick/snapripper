import type {
  AICallSettings,
  AIConfig,
  AIDropdownSettings,
  AITaggingConfig,
  AIProtocolType,
  CustomAIProvider,
} from "./ai";
import type { RulesSettings } from "./sidebery";
import type { DomainMergeConfig } from "@/services/domainMergeEngine";
import type { AIPromptsConfig } from "@/constants/aiPrompts";
import type {
  AppTheme,
  CatppuccinAccentName,
  NordAuroraAccentName,
  NordFrostAccentName,
  ParkAccentName,
} from "@/constants/themes";
import type { UISettings } from "@/store/useConfigStore";

/**
 * Backup envelope contracts.
 *
 * Every exportable file gets a `format` + `version` envelope so imports can
 * tell config backups, rule backups, credentials and snapshot data apart, and
 * so future versions can migrate instead of silently guessing.
 */

export const CONFIG_BACKUP_FORMAT = "snapripper-config" as const;
export const RULES_BACKUP_FORMAT = "snapripper-rules" as const;
export const CREDENTIALS_BACKUP_FORMAT = "snapripper-credentials" as const;
export const SNAPSHOT_DATA_BACKUP_FORMAT = "snapripper-snapshot-data" as const;

export const BACKUP_VERSION = 1 as const;

export type ConfigSectionId =
  | "appearance"
  | "ui"
  | "ai"
  | "prompts"
  | "tagging"
  | "rules"
  | "process"
  | "domainMerge";

export const CONFIG_SECTION_IDS: ConfigSectionId[] = [
  "appearance",
  "ui",
  "ai",
  "prompts",
  "tagging",
  "rules",
  "process",
  "domainMerge",
];

export interface ConfigSectionInfo {
  label: string;
  description: string;
}

export const CONFIG_SECTION_INFO: Record<ConfigSectionId, ConfigSectionInfo> = {
  appearance: { label: "外观与主题", description: "主题、Catppuccin / Park / Nord 强调色与自定义色值" },
  ui: { label: "界面与交互", description: "工作台、日志、规则列表、面板布局等全部显示偏好" },
  ai: { label: "AI 模型与调用", description: "供应商、端点、模型、置顶模型与调用参数（不含 API 密钥）" },
  prompts: { label: "AI 提示词", description: "规则生成助手与 AI 架构师的自定义提示词" },
  tagging: { label: "AI 打标", description: "打标开关、批次参数、严格度与固定标签词表" },
  rules: { label: "分类规则", description: "全部规则、优先级与规则全局开关" },
  process: { label: "整理偏好", description: "豁免、子树保护、跨面板合并与原生折叠组偏好" },
  domainMerge: { label: "域名合并", description: "域名匹配模式、自定义正则与成组阈值" },
};

/**
 * Field paths that must never appear inside a config backup. Kept explicit so
 * tests can assert the deny-list and the export preview can tell users what is
 * being left out.
 */
export const CONFIG_BACKUP_EXCLUDED_PATHS = [
  "aiConfig.apiKey",
  "aiConfig.apiKeys",
  "aiConfig.cachedModels",
  "aiConfig.temperature",
  "aiConfig.callSettings",
  "aiUsageStats",
  "activePage",
  "sidebarCollapsed",
  "isMobileViewport",
  "mobileDrawerOpen",
  "processScope",
  "selectedProcessPanelIds",
  "aiThresholds",
  "aiGenerateRulesFirst",
  "aiDropdownSettings.maxDropdownModels",
] as const;

export interface AppearanceBackupSection {
  theme: AppTheme;
  catppuccinAccent: CatppuccinAccentName;
  parkAccent: ParkAccentName;
  parkCustomAccent: string;
  nordFrostAccent: NordFrostAccentName;
  nordAuroraAccent: NordAuroraAccentName;
}

export type UIBackupSection = UISettings;

export interface AIBackupSection {
  provider: string;
  type: AIProtocolType;
  baseURL: string;
  model: string;
  baseURLs: Record<string, string>;
  models: Record<string, string>;
  pinnedModels: Record<string, string[]>;
  customProviders: CustomAIProvider[];
  visibleProviders: string[];
  callSettings: AICallSettings;
}

export type PromptsBackupSection = AIPromptsConfig;
export type TaggingBackupSection = AITaggingConfig;
export type RulesBackupSection = RulesSettings;
export type DomainMergeBackupSection = DomainMergeConfig;

export interface ProcessBackupSection {
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  preserveSubtrees: boolean;
  cascadeSelectChildren: boolean;
  crossPanelMerge: boolean;
  createGroupTabs: boolean;
}

export interface ConfigBackupSections {
  appearance: AppearanceBackupSection;
  ui: UIBackupSection;
  ai: AIBackupSection;
  prompts: PromptsBackupSection;
  tagging: TaggingBackupSection;
  rules: RulesBackupSection;
  process: ProcessBackupSection;
  domainMerge: DomainMergeBackupSection;
}

/** The subset of the config store the backup layer needs to read. */
export interface ConfigBackupSource {
  theme: AppTheme;
  catppuccinAccent: CatppuccinAccentName;
  parkAccent: ParkAccentName;
  parkCustomAccent: string;
  nordFrostAccent: NordFrostAccentName;
  nordAuroraAccent: NordAuroraAccentName;
  aiConfig: AIConfig;
  aiCallSettings: AICallSettings;
  aiDropdownSettings: AIDropdownSettings;
  aiPrompts: AIPromptsConfig;
  aiTaggingConfig: AITaggingConfig;
  uiSettings: UISettings;
  rulesSettings: RulesSettings;
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  preserveSubtrees: boolean;
  cascadeSelectChildren: boolean;
  crossPanelMerge: boolean;
  createGroupTabs: boolean;
  domainMergeConfig: DomainMergeConfig;
}

export interface ConfigBackupMeta {
  /** Always true today: credentials are never written to a config file. */
  secretsExcluded: true;
  excluded: string[];
  ruleCount: number;
  app: string;
}

export interface ConfigBackupEnvelope {
  format: typeof CONFIG_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  sections: Partial<ConfigBackupSections>;
  meta: ConfigBackupMeta;
}

export interface RulesBackupEnvelope {
  format: typeof RULES_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  settings: RulesSettings;
}

export interface CredentialsBackupEnvelope {
  format: typeof CREDENTIALS_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  algorithm: "AES-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
  meta: { slotCount: number };
}

export interface SnapshotDataBackupEnvelope<T = Record<string, unknown>> {
  format: typeof SNAPSHOT_DATA_BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  fileName?: string;
  tabCount?: number;
  data: T;
}

export type ParsedBackup =
  | { kind: "config"; envelope: ConfigBackupEnvelope }
  | { kind: "rules"; envelope: RulesBackupEnvelope }
  | { kind: "legacy-rules"; settings: RulesSettings }
  | { kind: "credentials"; envelope: CredentialsBackupEnvelope }
  | { kind: "snapshot-data"; envelope: SnapshotDataBackupEnvelope }
  | { kind: "unknown"; error: string };
