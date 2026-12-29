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
/**
 * 解析后的规则导入设置：仅包含文件中显式提供的全局设置字段，
 * 便于替换导入时保留用户当前未在文件里出现的设置。
 */
export type ParsedRulesSettings = Pick<RulesSettings, "rules"> &
  Partial<
    Pick<
      RulesSettings,
      "treatExistingGroupsAsUnit" | "defaultMinThreshold" | "crossPanelMerge" | "createGroupTabs"
    >
  >;
export interface RuleImportResult {
  valid: boolean;
  settings?: ParsedRulesSettings;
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

/** Hardening limits for imported rules (defense against abusive/huge files). */
export const MAX_RULES_COUNT = 2000;
export const MAX_CONDITIONS_PER_RULE = 50;
export const MAX_REGEX_LENGTH = 200;
export const MAX_MIN_THRESHOLD = 100;
export const MAX_TARGET_PANEL_NAME_LENGTH = 120;
export const MAX_RULE_NAME_LENGTH = 200;
const MAX_CONDITION_VALUE_LENGTH = 1000;
const MAX_MATCH_TEXT_LENGTH = 2000;
const MAX_TARGET_SCOPE_ID_LENGTH = 200;
const MAX_RULE_ID_LENGTH = 200;
/** Recognized rule keys; unknown keys warn instead of being silently dropped. */
const RULE_KEYS = new Set([
  "id", "name", "enabled", "scope", "targetScopeId", "matchMode", "conditions",
  "action", "matchDomain", "matchKeyword", "minThreshold", "color",
]);
const ACTION_KEYS = new Set(["type", "createGroup", "targetPanelId", "targetPanelName"]);
const CONDITION_KEYS = new Set(["id", "field", "operator", "value", "wholeWord"]);
const SETTING_KEYS = new Set([
  "format", "version", "exportedAt", "settings", "rules",
  "treatExistingGroupsAsUnit", "defaultMinThreshold", "crossPanelMerge", "createGroupTabs",
]);
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$/;
const BACKREFERENCE_PATTERN = /\\(?:[1-9]\d*|k<[^>]*>)/;
const QUANTIFIER_BRACES_PATTERN = /^\{\d+(?:,\d*)?\}/;

interface RegexGroupFrame {
  hasQuantifier: boolean;
  hasAlternation: boolean;
  branches: string[];
  current: string;
}

function readRegexQuantifier(
  pattern: string,
  pos: number
): { end: number; quantifier: string } | null {
  const ch = pattern[pos];
  if (ch === "*" || ch === "+" || ch === "?") {
    return { end: pos + 1, quantifier: ch };
  }
  if (ch === "{") {
    const match = QUANTIFIER_BRACES_PATTERN.exec(pattern.slice(pos));
    if (match) return { end: pos + match[0].length, quantifier: match[0] };
  }
  return null;
}

/**
 * 启发式识别高风险（易灾难性回溯）正则：反向引用、嵌套量词、量词作用于
 * 存在前缀/重复歧义的分支组（如 (a|aa)+）。普通模式（^/docs、(foo|bar)+）放行。
 */
export function isUnsafeRegexPattern(pattern: string): boolean {
  if (!pattern) return false;
  if (BACKREFERENCE_PATTERN.test(pattern)) return true;

  const stack: RegexGroupFrame[] = [];
  let inClass = false;
  let escaped = false;
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (escaped) {
      if (stack.length) stack[stack.length - 1].current += ch;
      escaped = false;
      i++;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      if (stack.length) stack[stack.length - 1].current += ch;
      i++;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      if (stack.length) stack[stack.length - 1].current += ch;
      i++;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      if (stack.length) stack[stack.length - 1].current += ch;
      i++;
      continue;
    }
    if (ch === "(") {
      // Skip group header prefixes: (?: (?= (?! (?<= (?<! (?<name>
      let headerEnd = i + 1;
      if (pattern[i + 1] === "?") {
        if (pattern[i + 2] === ":" || pattern[i + 2] === "=" || pattern[i + 2] === "!") {
          headerEnd = i + 3;
        } else if (pattern[i + 2] === "<" && (pattern[i + 3] === "=" || pattern[i + 3] === "!")) {
          headerEnd = i + 4;
        } else if (pattern[i + 2] === "<") {
          const close = pattern.indexOf(">", i + 3);
          headerEnd = close === -1 ? i + 2 : close + 1;
        } else {
          headerEnd = i + 2;
        }
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, branches: [], current: "" });
      i = headerEnd;
      continue;
    }
    if (ch === "|") {
      if (stack.length) {
        const frame = stack[stack.length - 1];
        frame.hasAlternation = true;
        frame.branches.push(frame.current);
        frame.current = "";
      }
      i++;
      continue;
    }
    if (ch === ")") {
      const frame = stack.pop();
      if (!frame) {
        i++;
        continue;
      }
      if (frame.hasAlternation) frame.branches.push(frame.current);
      const quantifier = readRegexQuantifier(pattern, i + 1);
      const isQuantified = Boolean(quantifier);
      if (isQuantified && frame.hasQuantifier) return true;
      if (isQuantified && frame.hasAlternation) {
        for (let a = 0; a < frame.branches.length; a++) {
          for (let b = 0; b < frame.branches.length; b++) {
            if (a === b) continue;
            const left = frame.branches[a];
            const right = frame.branches[b];
            if (left.length > 0 && right.startsWith(left)) return true;
          }
        }
      }
      const parent = stack[stack.length - 1];
      if (parent) {
        if (frame.hasQuantifier || isQuantified) parent.hasQuantifier = true;
        parent.current += `(${frame.current})${quantifier?.quantifier ?? ""}`;
      }
      i = quantifier ? quantifier.end : i + 1;
      continue;
    }
    const quantifier = readRegexQuantifier(pattern, i);
    if (quantifier) {
      if (stack.length) {
        stack[stack.length - 1].hasQuantifier = true;
        stack[stack.length - 1].current += quantifier.quantifier;
      }
      i = quantifier.end;
      continue;
    }
    if (stack.length) stack[stack.length - 1].current += ch;
    i++;
  }
  return false;
}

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
  let ruleInputs: unknown[] = input;
  if (ruleInputs.length > MAX_RULES_COUNT) {
    add("rules", `规则数量超过上限 ${MAX_RULES_COUNT} 条（共 ${ruleInputs.length} 条）`);
    // Keep validating so the user sees every problem, but never import the rest.
    ruleInputs = ruleInputs.slice(0, MAX_RULES_COUNT);
  }
  const seenIds = new Set<string>();
  ruleInputs.forEach((value: unknown, index: number) => {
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
    if (id.length > MAX_RULE_ID_LENGTH) add(`${path}.id`, `规则 ID 过长（上限 ${MAX_RULE_ID_LENGTH} 字符）`);
    if (seenIds.has(id)) add(`${path}.id`, `规则 ID 重复：${id}`);
    seenIds.add(id);
    for (const key of Object.keys(value)) {
      if (!RULE_KEYS.has(key)) add(`${path}.${key}`, "未知字段将被忽略", "warning");
    }
    const name = text("name");
    if (!name) add(`${path}.name`, "请输入规则名称");
    if (name.length > MAX_RULE_NAME_LENGTH) add(`${path}.name`, `规则名称过长（上限 ${MAX_RULE_NAME_LENGTH} 字符）`);
    const enabled = value.enabled === undefined ? true : value.enabled;
    if (typeof enabled !== "boolean") add(`${path}.enabled`, "启用状态必须是布尔值");
    const scope = value.scope === undefined ? "all" : value.scope;
    if (typeof scope !== "string" || !scopes.includes(scope)) add(`${path}.scope`, "作用域无效");
    let targetScopeId = text("targetScopeId");
    const checkTarget = (target: string, ids: string[] | undefined, targetPath: string, label: string) => {
      if (!target) add(targetPath, `请选择${label}`);
      else if (ids && !ids.includes(target)) add(targetPath, `${label}不存在：${target}`);
      else if (!ids) add(targetPath, `未加载快照，尚未核对${label}：${target}`, "warning");
    };
    if (scope === "panel") checkTarget(targetScopeId, context.panelIds, `${path}.targetScopeId`, "作用域面板");
    if (scope === "container") checkTarget(targetScopeId, context.containerIds, `${path}.targetScopeId`, "作用域容器");
    if (scope === "all" && targetScopeId) {
      add(`${path}.targetScopeId`, "作用域为“全部”时将忽略并清除目标作用域 ID", "warning");
      targetScopeId = "";
    }
    if (targetScopeId.length > MAX_TARGET_SCOPE_ID_LENGTH) add(`${path}.targetScopeId`, `目标作用域 ID 过长（上限 ${MAX_TARGET_SCOPE_ID_LENGTH} 字符）`);
    const matchDomain = text("matchDomain");
    const matchKeyword = text("matchKeyword");
    if (matchDomain.length > MAX_MATCH_TEXT_LENGTH) add(`${path}.matchDomain`, `匹配域名过长（上限 ${MAX_MATCH_TEXT_LENGTH} 字符）`);
    if (matchKeyword.length > MAX_MATCH_TEXT_LENGTH) add(`${path}.matchKeyword`, `匹配关键词过长（上限 ${MAX_MATCH_TEXT_LENGTH} 字符）`);
    const conditions: RuleCondition[] = [];
    if (value.conditions !== undefined && !Array.isArray(value.conditions)) add(`${path}.conditions`, "条件必须是数组");
    if (Array.isArray(value.conditions)) {
      if (value.conditions.length > MAX_CONDITIONS_PER_RULE) {
        add(`${path}.conditions`, `单条规则条件数量超过上限 ${MAX_CONDITIONS_PER_RULE} 条（共 ${value.conditions.length} 条）`);
      }
      value.conditions.slice(0, MAX_CONDITIONS_PER_RULE).forEach((condition: unknown, cIndex: number) => {
        const cPath = `${path}.conditions[${cIndex}]`;
        if (!isRecord(condition)) { add(cPath, "条件必须是对象"); return; }
        for (const key of Object.keys(condition)) {
          if (!CONDITION_KEYS.has(key)) add(`${cPath}.${key}`, "未知字段将被忽略", "warning");
        }
        if (typeof condition.field !== "string" || !fields.includes(condition.field)) add(`${cPath}.field`, "条件字段无效");
        if (typeof condition.operator !== "string" || !operators.includes(condition.operator)) add(`${cPath}.operator`, "条件操作符无效");
        if (typeof condition.value !== "string" || !condition.value.trim()) add(`${cPath}.value`, "请填写非空条件值");
        if (typeof condition.value === "string" && condition.value.length > MAX_CONDITION_VALUE_LENGTH) {
          add(`${cPath}.value`, `条件值过长（上限 ${MAX_CONDITION_VALUE_LENGTH} 字符）`);
        }
        if (condition.operator === "regex" && typeof condition.value === "string") {
          const pattern = condition.value.trim();
          if (pattern.length > MAX_REGEX_LENGTH) {
            add(`${cPath}.value`, `正则表达式过长（上限 ${MAX_REGEX_LENGTH} 字符）`);
          } else if (isUnsafeRegexPattern(pattern)) {
            add(`${cPath}.value`, "正则表达式包含高风险模式（如嵌套量词、反向引用或歧义分支），请简化后再试");
          } else {
            try { new RegExp(pattern, "i"); }
            catch { add(`${cPath}.value`, "正则表达式无效"); }
          }
        }
        if (condition.id !== undefined && (typeof condition.id !== "string" || !condition.id.trim())) add(`${cPath}.id`, "条件 ID 无效");
        if (condition.wholeWord !== undefined && typeof condition.wholeWord !== "boolean") {
          add(`${cPath}.wholeWord`, "整词匹配开关必须是布尔值");
        }
        conditions.push({
          id: typeof condition.id === "string" && condition.id.trim() ? condition.id : `${id}_c${cIndex}`,
          field: condition.field as RuleCondition["field"],
          operator: condition.operator as RuleCondition["operator"],
          value: typeof condition.value === "string" ? condition.value.trim() : "",
          ...(condition.wholeWord === true ? { wholeWord: true } : {}),
        });
      });
    }
    if (!conditions.length && !matchDomain && !matchKeyword) add(`${path}.conditions`, "请至少填写一条有效条件");
    const matchMode = value.matchMode === undefined ? (conditions.length ? "all" : "any") : value.matchMode;
    if (matchMode !== "all" && matchMode !== "any") add(`${path}.matchMode`, "条件组合方式无效");
    const minThreshold = value.minThreshold === undefined ? 2 : value.minThreshold;
    if (!isPositiveInteger(minThreshold)) add(`${path}.minThreshold`, "最低成组数量必须是正整数");
    else if (minThreshold > MAX_MIN_THRESHOLD) add(`${path}.minThreshold`, `最低成组数量不能超过 ${MAX_MIN_THRESHOLD}`);
    let action: RuleAction = { type: "group", createGroup: true };
    if (value.action !== undefined) {
      if (!isRecord(value.action) || typeof value.action.type !== "string" || !actions.includes(value.action.type)) add(`${path}.action`, "执行动作无效");
      else {
        const rawAction = value.action;
        for (const key of Object.keys(rawAction)) {
          if (!ACTION_KEYS.has(key)) add(`${path}.action.${key}`, "未知字段将被忽略", "warning");
        }
        if (rawAction.createGroup !== undefined && typeof rawAction.createGroup !== "boolean") add(`${path}.action.createGroup`, "建组开关必须是布尔值");
        if (rawAction.targetPanelId !== undefined && typeof rawAction.targetPanelId !== "string") add(`${path}.action.targetPanelId`, "目标面板 ID 必须是字符串");
        if (rawAction.targetPanelName !== undefined && typeof rawAction.targetPanelName !== "string") add(`${path}.action.targetPanelName`, "目标面板名称必须是字符串");
        const trimmedPanelName = typeof rawAction.targetPanelName === "string" ? rawAction.targetPanelName.trim() : undefined;
        if (trimmedPanelName !== undefined && trimmedPanelName.length > MAX_TARGET_PANEL_NAME_LENGTH) {
          add(`${path}.action.targetPanelName`, `目标面板名称过长（上限 ${MAX_TARGET_PANEL_NAME_LENGTH} 字符）`);
        }
        action = { type: rawAction.type as RuleAction["type"],
          createGroup: rawAction.createGroup as boolean | undefined,
          targetPanelId: typeof rawAction.targetPanelId === "string" ? rawAction.targetPanelId.trim() : undefined,
          targetPanelName: trimmedPanelName || undefined };
        if (action.type === "moveToPanel" || action.type === "groupAndMove") checkTarget(action.targetPanelId || "", context.panelIds, `${path}.action.targetPanelId`, "目标面板");
      }
    }
    if (value.color !== undefined && typeof value.color !== "string") add(`${path}.color`, "颜色必须是字符串");
    else if (typeof value.color === "string" && value.color.trim() && !HEX_COLOR_PATTERN.test(value.color.trim())) {
      add(`${path}.color`, "颜色必须是 #rgb 或 #rrggbb 格式");
    }
    if (errorCount === errorsBefore) {
      rules.push({ id, name, enabled: enabled as boolean, scope: scope as CategorizationRule["scope"],
        targetScopeId: targetScopeId || undefined, matchMode: matchMode as CategorizationRule["matchMode"],
        ...(conditions.length ? { conditions } : {}), matchDomain: matchDomain || undefined,
        matchKeyword: matchKeyword || undefined, action, minThreshold: minThreshold as number,
        color: typeof value.color === "string" && value.color.trim() ? value.color.trim() : undefined });
    }
  });
  return { valid: !issues.some(i => i.severity === "error"), rules, issues };
}

export function parseRulesImport(json: string, context: RuleValidationContext = {}): RuleImportResult {
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { return { valid: false, issues: [{ severity: "error", path: "file", message: "文件不是合法 JSON" }] }; }
  if (!isRecord(parsed)) return { valid: false, issues: [{ severity: "error", path: "file", message: "请选择包含 rules 数组的规则配置文件" }] };
  const issues: RuleValidationIssue[] = [];
  let source: Record<string, unknown> = parsed;
  // A full config backup carries rules under sections.rules; the dedicated
  // config importer (系统设置) owns it, so reject it here with clear guidance.
  if (parsed.format === "snapripper-config") {
    return {
      valid: false,
      issues: [{ severity: "error", path: "file", message: "这是完整配置备份，请到系统设置导入" }],
    };
  }
  if (parsed.format !== undefined) {
    // snapripper-rules envelope: validate nested settings, unwrap below.
    if (parsed.format !== "snapripper-rules") {
      return { valid: false, issues: [{ severity: "error", path: "file", message: "无法识别的文件格式，请选择规则备份文件" }] };
    }
    if (!isRecord(parsed.settings)) {
      return { valid: false, issues: [{ severity: "error", path: "file", message: "规则备份缺少 settings 对象" }] };
    }
    source = parsed.settings;
  }
  const result = validateRules(source.rules, { ...context, requireIds: true });
  issues.push(...result.issues);
  for (const key of ["treatExistingGroupsAsUnit", "crossPanelMerge", "createGroupTabs"] as const) {
    if (source[key] !== undefined && typeof source[key] !== "boolean") issues.push({ severity: "error", path: key, message: "必须是布尔值" });
  }
  if (source.defaultMinThreshold !== undefined && !isPositiveInteger(source.defaultMinThreshold)) issues.push({ severity: "error", path: "defaultMinThreshold", message: "最低成组数量必须是正整数" });
  else if (typeof source.defaultMinThreshold === "number" && source.defaultMinThreshold > MAX_MIN_THRESHOLD) {
    issues.push({ severity: "error", path: "defaultMinThreshold", message: `最低成组数量不能超过 ${MAX_MIN_THRESHOLD}` });
  }
  for (const key of Object.keys(source)) {
    if (!SETTING_KEYS.has(key)) issues.push({ severity: "warning", path: key, message: "未知字段将被忽略" });
  }
  if (issues.some(i => i.severity === "error")) return { valid: false, issues };
  return { valid: true, issues, settings: {
    rules: result.rules,
    ...(source.treatExistingGroupsAsUnit !== undefined ? { treatExistingGroupsAsUnit: source.treatExistingGroupsAsUnit as boolean } : {}),
    ...(source.defaultMinThreshold !== undefined ? { defaultMinThreshold: source.defaultMinThreshold as number } : {}),
    ...(source.crossPanelMerge !== undefined ? { crossPanelMerge: source.crossPanelMerge as boolean } : {}),
    ...(source.createGroupTabs !== undefined ? { createGroupTabs: source.createGroupTabs as boolean } : {}),
  } };
}

export function prepareRulesImport(
  current: RulesSettings,
  imported: ParsedRulesSettings,
  mode: RuleImportMode
): { settings: RulesSettings; addedCount: number; skippedCount: number } {
  const ids = new Set(current.rules.map(rule => rule.id));
  const additions = imported.rules.filter(rule => !ids.has(rule.id));
  if (mode === "merge") {
    return {
      settings: { ...current, rules: [...current.rules, ...additions] },
      addedCount: additions.length,
      skippedCount: imported.rules.length - additions.length,
    };
  }
  const settings: RulesSettings = {
    ...current,
    rules: imported.rules,
    treatExistingGroupsAsUnit:
      imported.treatExistingGroupsAsUnit ?? current.treatExistingGroupsAsUnit,
    defaultMinThreshold: imported.defaultMinThreshold ?? current.defaultMinThreshold,
    ...(imported.crossPanelMerge !== undefined ? { crossPanelMerge: imported.crossPanelMerge } : {}),
    ...(imported.createGroupTabs !== undefined ? { createGroupTabs: imported.createGroupTabs } : {}),
  };
  return { settings, addedCount: imported.rules.length, skippedCount: 0 };
}
