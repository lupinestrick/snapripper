import type { CategorizationRule, RuleAction, RuleCondition, RulesSettings, SideberySnapshot } from "@/types/sidebery";

export interface RuleValidationContext {
  panelIds?: string[];
  containerIds?: string[];
  requireIds?: boolean;
}

export interface RuleValidationIssue {
  severity: "error" | "warning";
  path: string;
  message: string;
}

export interface RuleValidationResult {
  valid: boolean;
  rules: CategorizationRule[];
  issues: RuleValidationIssue[];
}

export type RuleImportMode = "merge" | "replace";
export interface RuleImportResult {
  valid: boolean;
  settings?: RulesSettings;
  issues: RuleValidationIssue[];
}

const fields = ["domain", "urlPath", "title", "url", "panel", "container"];
const operators = ["contains", "equals", "startsWith", "regex", "notContains", "notEquals", "notStartsWith"];
const scopes = ["all", "panel", "container"];
const actions = ["group", "moveToPanel", "groupAndMove", "exempt"];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function getRuleValidationContext(snapshot?: SideberySnapshot | null): RuleValidationContext {
  if (!snapshot) return {};
  const panelIds = new Set(Object.keys(snapshot.panels || {}));
  const containerIds = new Set(Object.keys(snapshot.containers || {}));
  for (const win of Object.values(snapshot.windows)) {
    for (const tab of win.tabs) {
      panelIds.add(tab.panelId || "main");
      if (tab.containerId) containerIds.add(tab.containerId);
    }
  }
  return { panelIds: [...panelIds], containerIds: [...containerIds] };
}

export function validateRules(input: unknown, context: RuleValidationContext = {}): RuleValidationResult {
  const issues: RuleValidationIssue[] = [];
  const rules: CategorizationRule[] = [];
  let errorCount = 0;
  const add = (path: string, message: string, severity: RuleValidationIssue["severity"] = "error") => {
    issues.push({ path, message, severity });
    if (severity === "error") errorCount++;
  };
  if (!Array.isArray(input)) {
    add("rules", "规则列表必须是数组");
    return { valid: false, rules, issues };
  }
  const seenIds = new Set<string>();
  input.forEach((value: unknown, index: number) => {
    const path = `rules[${index}]`;
    const errorsBefore = errorCount;
    if (!isRecord(value)) {
      add(path, "规则必须是对象");
      return;
    }
    const text = (field: string, fallback = ""): string => {
      const v = value[field];
      if (v === undefined) return fallback;
      if (typeof v !== "string") {
        add(`${path}.${field}`, "必须是字符串");
        return fallback;
      }
      return v.trim();
    };
    const id = text("id", context.requireIds ? "" : `draft_${index}`);
    if (!id) add(`${path}.id`, "规则 ID 不能为空");
    if (seenIds.has(id)) add(`${path}.id`, `规则 ID 重复：${id}`);
    seenIds.add(id);
    const name = text("name");
    if (!name) add(`${path}.name`, "请输入规则名称");
    const enabled = value.enabled === undefined ? true : value.enabled;
    if (typeof enabled !== "boolean") add(`${path}.enabled`, "启用状态必须是布尔值");
    const scope = value.scope === undefined ? "all" : value.scope;
    if (typeof scope !== "string" || !scopes.includes(scope)) add(`${path}.scope`, "作用域无效");
    const targetScopeId = text("targetScopeId");
    const checkTarget = (target: string, ids: string[] | undefined, targetPath: string, label: string) => {
      if (!target) add(targetPath, `请选择${label}`);
      else if (ids && !ids.includes(target)) add(targetPath, `${label}不存在：${target}`);
      else if (!ids) add(targetPath, `未加载快照，尚未核对${label}：${target}`, "warning");
    };
    if (scope === "panel") checkTarget(targetScopeId, context.panelIds, `${path}.targetScopeId`, "作用域面板");
    if (scope === "container") checkTarget(targetScopeId, context.containerIds, `${path}.targetScopeId`, "作用域容器");
    const matchDomain = text("matchDomain");
    const matchKeyword = text("matchKeyword");
    const conditions: RuleCondition[] = [];
    if (value.conditions !== undefined && !Array.isArray(value.conditions)) add(`${path}.conditions`, "条件必须是数组");
    if (Array.isArray(value.conditions)) {
      value.conditions.forEach((condition: unknown, cIndex: number) => {
        const cPath = `${path}.conditions[${cIndex}]`;
        if (!isRecord(condition)) { add(cPath, "条件必须是对象"); return; }
        if (typeof condition.field !== "string" || !fields.includes(condition.field)) add(`${cPath}.field`, "条件字段无效");
        if (typeof condition.operator !== "string" || !operators.includes(condition.operator)) add(`${cPath}.operator`, "条件操作符无效");
        if (typeof condition.value !== "string" || !condition.value.trim()) add(`${cPath}.value`, "请填写非空条件值");
        if (condition.operator === "regex" && typeof condition.value === "string") {
          try { new RegExp(condition.value.trim(), "i"); }
          catch { add(`${cPath}.value`, "正则表达式无效"); }
        }
        if (condition.id !== undefined && (typeof condition.id !== "string" || !condition.id.trim())) add(`${cPath}.id`, "条件 ID 无效");
        conditions.push({ id: typeof condition.id === "string" ? condition.id : `${id}_c${cIndex}`,
          field: condition.field as RuleCondition["field"], operator: condition.operator as RuleCondition["operator"],
          value: typeof condition.value === "string" ? condition.value.trim() : "" });
      });
    }
    if (!conditions.length && !matchDomain && !matchKeyword) add(`${path}.conditions`, "请至少填写一条有效条件");
    const matchMode = value.matchMode === undefined ? (conditions.length ? "all" : "any") : value.matchMode;
    if (matchMode !== "all" && matchMode !== "any") add(`${path}.matchMode`, "条件组合方式无效");
    const minThreshold = value.minThreshold === undefined ? 2 : value.minThreshold;
    if (!isPositiveInteger(minThreshold)) add(`${path}.minThreshold`, "最低成组数量必须是正整数");
    let action: RuleAction = { type: "group", createGroup: true };
    if (value.action !== undefined) {
      if (!isRecord(value.action) || typeof value.action.type !== "string" || !actions.includes(value.action.type)) add(`${path}.action`, "执行动作无效");
      else {
        const rawAction = value.action;
        if (rawAction.createGroup !== undefined && typeof rawAction.createGroup !== "boolean") add(`${path}.action.createGroup`, "建组开关必须是布尔值");
        if (rawAction.targetPanelId !== undefined && typeof rawAction.targetPanelId !== "string") add(`${path}.action.targetPanelId`, "目标面板 ID 必须是字符串");
        if (rawAction.targetPanelName !== undefined && typeof rawAction.targetPanelName !== "string") add(`${path}.action.targetPanelName`, "目标面板名称必须是字符串");
        action = { type: rawAction.type as RuleAction["type"],
          createGroup: rawAction.createGroup as boolean | undefined,
          targetPanelId: typeof rawAction.targetPanelId === "string" ? rawAction.targetPanelId.trim() : undefined,
          targetPanelName: typeof rawAction.targetPanelName === "string" ? rawAction.targetPanelName : undefined };
        if (action.type === "moveToPanel" || action.type === "groupAndMove") checkTarget(action.targetPanelId || "", context.panelIds, `${path}.action.targetPanelId`, "目标面板");
      }
    }
    if (value.color !== undefined && typeof value.color !== "string") add(`${path}.color`, "颜色必须是字符串");
    if (errorCount === errorsBefore) {
      rules.push({ id, name, enabled: enabled as boolean, scope: scope as CategorizationRule["scope"],
        targetScopeId: targetScopeId || undefined, matchMode: matchMode as CategorizationRule["matchMode"],
        ...(conditions.length ? { conditions } : {}), matchDomain: matchDomain || undefined,
        matchKeyword: matchKeyword || undefined, action, minThreshold: minThreshold as number,
        color: typeof value.color === "string" ? value.color : undefined });
    }
  });
  return { valid: !issues.some(i => i.severity === "error"), rules, issues };
}

export function parseRulesImport(json: string, context: RuleValidationContext = {}): RuleImportResult {
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { return { valid: false, issues: [{ severity: "error", path: "file", message: "文件不是合法 JSON" }] }; }
  if (!isRecord(parsed)) return { valid: false, issues: [{ severity: "error", path: "file", message: "请选择包含 rules 数组的规则配置文件" }] };
  const result = validateRules(parsed.rules, { ...context, requireIds: true });
  const issues = [...result.issues];
  for (const key of ["treatExistingGroupsAsUnit", "crossPanelMerge", "createGroupTabs"] as const) {
    if (parsed[key] !== undefined && typeof parsed[key] !== "boolean") issues.push({ severity: "error", path: key, message: "必须是布尔值" });
  }
  if (parsed.defaultMinThreshold !== undefined && !isPositiveInteger(parsed.defaultMinThreshold)) issues.push({ severity: "error", path: "defaultMinThreshold", message: "最低成组数量必须是正整数" });
  if (issues.some(i => i.severity === "error")) return { valid: false, issues };
  return { valid: true, issues, settings: {
    rules: result.rules,
    treatExistingGroupsAsUnit: (parsed.treatExistingGroupsAsUnit as boolean | undefined) ?? true,
    defaultMinThreshold: (parsed.defaultMinThreshold as number | undefined) ?? 2,
    ...(parsed.crossPanelMerge !== undefined ? { crossPanelMerge: parsed.crossPanelMerge as boolean } : {}),
    ...(parsed.createGroupTabs !== undefined ? { createGroupTabs: parsed.createGroupTabs as boolean } : {}),
  } };
}

export function prepareRulesImport(current: RulesSettings, imported: RulesSettings, mode: RuleImportMode) {
  const ids = new Set(current.rules.map(rule => rule.id));
  const additions = imported.rules.filter(rule => !ids.has(rule.id));
  return mode === "merge"
    ? { settings: { ...current, rules: [...current.rules, ...additions] }, addedCount: additions.length, skippedCount: imported.rules.length - additions.length }
    : { settings: { ...current, ...imported }, addedCount: imported.rules.length, skippedCount: 0 };
}
