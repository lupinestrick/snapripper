export interface SideberyTab {
  id: number | string;
  panelId: string;
  parentId: number | string; // -1 or undefined for root tabs
  lvl?: number;
  title: string;
  url: string;
  pinned?: boolean;
  containerId?: string;
  customTitle?: string | null;
  customColor?: string | null;
  favIconUrl?: string;
  isParent?: boolean;
  folded?: boolean;
  isGroup?: boolean;
}

export interface SideberyPanel {
  id: string;
  name: string;
  color?: string;
  iconSVG?: string;
  iconIMG?: string;
  type?: number;
}

export interface SideberyContainer {
  id: string;
  name: string;
  color: string;
  icon: string;
}

export interface SideberyWindow {
  tabs: SideberyTab[];
}

export interface SideberySnapshot {
  id: string;
  time: number;
  containers?: Record<string, SideberyContainer>;
  panels?: Record<string, SideberyPanel>;
  windows: Record<string, SideberyWindow>;
  sidebar?: {
    nav?: string[];
    panels?: Record<string, SideberyPanel>;
  };
  rawTabsFormat?: boolean; // True if original was 3D array tabs[win][section]
  extensionBaseUrl?: string; // Captured from existing group tabs (e.g. moz-extension://uuid)
}

export interface TabTreeNode {
  id: string;
  tab: SideberyTab;
  children: TabTreeNode[];
  depth: number;
  isCategoryHeader?: boolean;
  categoryName?: string;
  isPinned?: boolean;
  isExempt?: boolean;
  isGroup?: boolean;
}

export type RuleScope = "all" | "panel" | "container";

export type RuleConditionField =
  | "domain"
  | "urlPath"
  | "title"
  | "url"
  | "panel"
  | "container";

export type RuleConditionOperator =
  | "contains"
  | "equals"
  | "startsWith"
  | "regex"
  | "notContains"
  | "notEquals"
  | "notStartsWith";

export type RuleMatchMode = "all" | "any";

export interface RuleCondition {
  id: string;
  field: RuleConditionField;
  operator: RuleConditionOperator;
  value: string;
  wholeWord?: boolean;
}

export type RuleActionType = "group" | "moveToPanel" | "groupAndMove" | "exempt";

export interface RuleAction {
  type: RuleActionType;
  targetPanelId?: string;
  targetPanelName?: string;
  createGroup?: boolean;
}

export interface CategorizationRule {
  id: string;
  name: string;               // 目标 Group / 规则名称
  enabled: boolean;
  scope: RuleScope;           // 适用范围：全部、指定面板、指定容器
  targetScopeId?: string;     // 对应的 panelId 或 containerId
  matchMode?: RuleMatchMode;  // 条件组合模式：all (AND) | any (OR)
  conditions?: RuleCondition[]; // Option B 条件组 DSL
  action?: RuleAction;        // Option B 动作定义
  matchDomain?: string;       // 兼容旧版：匹配域名 (逗号分隔)
  matchKeyword?: string;      // 兼容旧版：匹配标题关键词 (逗号分隔)
  minThreshold: number;       // 最低阈值：匹配到几个标签才组成 Group (默认 2)
  color?: string;
}

export interface RulesSettings {
  treatExistingGroupsAsUnit: boolean; // 本来就是 group 的当成一个整体
  defaultMinThreshold: number;        // 默认最小成组阈值
  crossPanelMerge?: boolean;          // 跨面板合并分类（默认合并到此类标签最多的面板）
  createGroupTabs?: boolean;          // 将同类标签组织为 Sidebery Group 组
  rules: CategorizationRule[];
}

export interface DiffTabChange {
  tab: SideberyTab;
  changeType: "added" | "removed" | "grouped" | "unchanged" | "deduped";
  groupName?: string;
}

export interface PanelDiffResult {
  panelId: string;
  panelName: string;
  beforeTabs: SideberyTab[];
  afterTabs: SideberyTab[];
  beforeTree: TabTreeNode[];
  afterTree: TabTreeNode[];
  addedGroupsCount: number;
  dedupedCount: number;
}
