"use client";

import type {
  CategorizationRule,
  RuleCondition,
  RuleConditionOperator,
  RulesSettings,
} from "@/types/sidebery";
import {
  isWholeWordConditionSupported,
  mergeRuleConditions,
  normalizeRuleToDSL,
} from "@/services/ruleEngine";
import {
  validateRules,
  type RuleValidationContext,
  type RuleValidationIssue,
} from "@/services/ruleValidation";
import { useConfigStore } from "@/store/useConfigStore";
import { useRulesUndoStore } from "@/store/useRulesUndoStore";

export const TARGET_NONE = "__none__";

export interface TargetSelectOption {
  value: string;
  label: string;
}

/** Build dropdown options preserving any existing custom/legacy value when not present in base options. */
export function buildTargetOptions(
  base: readonly TargetSelectOption[],
  current: string,
  fallbackLabel: string,
  placeholderLabel: string
): TargetSelectOption[] {
  const options: TargetSelectOption[] = [{ value: TARGET_NONE, label: placeholderLabel }, ...base];
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: fallbackLabel || current });
  }
  return options;
}

/** Build dropdown options for `panel` or `container` rule conditions. */
export function buildConditionTargetOptions(
  field: "panel" | "container",
  base: readonly TargetSelectOption[],
  currentValue: string,
  panels?: Record<string, { name?: string }>,
  containers?: Record<string, { name?: string }>
): TargetSelectOption[] {
  const isContainer = field === "container";
  const placeholder =
    base.length === 0
      ? isContainer
        ? "暂无可用容器（请载入快照）"
        : "暂无可用面板（请载入快照）"
      : isContainer
        ? "选择容器..."
        : "选择面板...";
  const fallback = isContainer
    ? containers?.[currentValue]?.name || currentValue
    : panels?.[currentValue]?.name || currentValue;
  return buildTargetOptions(base, currentValue, fallback, placeholder);
}

export const RULE_COLOR_SWATCHES: string[] = [
  "#3b82f6",
  "#10b981",
  "#ef4444",
  "#06b6d4",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#64748b",
  "#f97316",
];

export function createRuleId(prefix = "rule"): string {
  const uniqueId =
    globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `${prefix ?? "rule"}_${uniqueId}`;
}

export function createEmptyRuleCondition(): RuleCondition {
  return {
    id: createRuleId("cond"),
    field: "domain",
    operator: "contains",
    value: "",
  };
}

export function createRuleDraft(defaultMinThreshold: number): CategorizationRule {
  return {
    id: createRuleId("draft"),
    name: "",
    enabled: true,
    scope: "all",
    targetScopeId: "",
    matchMode: "all",
    conditions: [createEmptyRuleCondition()],
    action: { type: "group", createGroup: true },
    minThreshold: defaultMinThreshold || 2,
    color: "#3b82f6",
  };
}

export function normalizeRuleDraft(
  input: Omit<CategorizationRule, "id"> | CategorizationRule,
  defaultMinThreshold: number
): CategorizationRule {
  const raw = (input || {}) as Partial<CategorizationRule>;
  const hasLegacyText = Boolean(raw.matchDomain || raw.matchKeyword);
  const hasDslConditions = Array.isArray(raw.conditions) && raw.conditions.length > 0;
  const base: CategorizationRule = {
    ...(raw as CategorizationRule),
    id: raw.id || createRuleId("draft"),
    // When neither DSL conditions nor legacy text exist, default to AND ("all")
    // instead of normalizeRuleToDSL's legacy fallback ("any").
    matchMode: raw.matchMode ?? (hasLegacyText || hasDslConditions ? undefined : "all"),
  };
  const normalized = normalizeRuleToDSL(base);
  const conditions =
    normalized.conditions && normalized.conditions.length > 0
      ? normalized.conditions
      : [createEmptyRuleCondition()];
  return {
    ...normalized,
    name: normalized.name ?? "",
    enabled: normalized.enabled ?? true,
    scope: normalized.scope ?? "all",
    targetScopeId: normalized.targetScopeId ?? "",
    matchMode: normalized.matchMode ?? "all",
    conditions,
    action: normalized.action ?? { type: "group", createGroup: true },
    minThreshold:
      typeof normalized.minThreshold === "number" && normalized.minThreshold > 0
        ? normalized.minThreshold
        : defaultMinThreshold || 2,
    color: normalized.color || "#3b82f6",
  };
}

export function isRuleDraftEmpty(draft: CategorizationRule): boolean {
  if (!draft) return true;
  const normalized = normalizeRuleToDSL(draft);
  if ((normalized.name || "").trim()) return false;
  if ((normalized.conditions || []).some((cond) => (cond.value || "").trim().length > 0)) {
    return false;
  }
  const action = normalized.action || { type: "group", createGroup: true };
  if (action.type !== "group" || action.targetPanelId) return false;
  if ((normalized.scope || "all") !== "all" || normalized.targetScopeId) return false;
  const effectiveMatchMode =
    draft.matchMode ?? (draft.matchDomain || draft.matchKeyword ? "any" : "all");
  if (effectiveMatchMode !== "all") return false;
  return true;
}

export function cleanRuleForCommit(rule: CategorizationRule): CategorizationRule {
  const normalized = normalizeRuleToDSL(rule);
  const { matchDomain: _matchDomain, matchKeyword: _matchKeyword, ...rest } = normalized;
  const baseAction = normalized.action || { type: "group" as const, createGroup: true };
  return {
    ...rest,
    name: (normalized.name || "").trim(),
    action: {
      ...baseAction,
      createGroup: baseAction.type === "group" || baseAction.type === "groupAndMove",
    },
  };
}

export function getRuleFieldErrors(
  candidate: CategorizationRule,
  context: RuleValidationContext,
  pathPrefixes: string[]
): RuleValidationIssue[] {
  const { issues } = validateRules([cleanRuleForCommit(candidate)], context);
  return issues.filter((issue) => {
    if (issue.severity !== "error") return false;
    if (!issue.path.startsWith("rules[0].")) return false;
    const rel = issue.path.slice("rules[0].".length);
    return pathPrefixes.some(
      (prefix) =>
        rel === prefix ||
        rel.startsWith(`${prefix}.`) ||
        rel.startsWith(`${prefix}[`) ||
        // Array-level errors (e.g. condition count limit) block edits within that array.
        (prefix.startsWith(`${rel}[`) && rel.length > 0)
    );
  });
}

function getRulesSettings(): RulesSettings {
  return useConfigStore.getState().rulesSettings;
}

/** Validate a candidate rule set before it enters the undo stack. */
export function validateRuleCommit(
  rules: CategorizationRule[],
  context: RuleValidationContext = {}
): { valid: boolean; error?: string } {
  const result = validateRules(rules, { ...context, requireIds: true });
  if (result.valid) return { valid: true };
  return {
    valid: false,
    error: result.issues.find((issue) => issue.severity === "error")?.message || "规则校验失败",
  };
}

function isValidRuleCommit(
  rules: CategorizationRule[],
  context: RuleValidationContext = {}
): boolean {
  return validateRuleCommit(rules, context).valid;
}

export function commitRuleReplace(
  nextRule: CategorizationRule,
  label: string,
  context: RuleValidationContext = {}
): boolean {
  if (!nextRule || !nextRule.id) return false;
  const settings = getRulesSettings();
  if (!settings.rules.some((r) => r.id === nextRule.id)) return false;
  if (!isValidRuleCommit([nextRule], context)) return false;
  const next: RulesSettings = {
    ...settings,
    rules: settings.rules.map((r) => (r.id === nextRule.id ? nextRule : r)),
  };
  return useRulesUndoStore.getState().applyChange(next, label);
}

export function commitRuleAdd(
  rule: Omit<CategorizationRule, "id"> | CategorizationRule,
  label: string,
  context: RuleValidationContext = {}
): CategorizationRule | null {
  if (!rule) return null;
  const settings = getRulesSettings();
  const existingId = "id" in rule && typeof rule.id === "string" && rule.id ? rule.id : "";
  const newRule: CategorizationRule = {
    ...rule,
    id: existingId || createRuleId("rule"),
  } as CategorizationRule;
  if (settings.rules.some((r) => r.id === newRule.id)) return null;
  if (!isValidRuleCommit([newRule], context)) return null;
  const next: RulesSettings = {
    ...settings,
    rules: [...settings.rules, newRule],
  };
  return useRulesUndoStore.getState().applyChange(next, label) ? newRule : null;
}

export function commitRuleDelete(ruleId: string, label: string): boolean {
  const settings = getRulesSettings();
  if (!settings.rules.some((r) => r.id === ruleId)) return false;
  const next: RulesSettings = {
    ...settings,
    rules: settings.rules.filter((r) => r.id !== ruleId),
  };
  return useRulesUndoStore.getState().applyChange(next, label);
}

export function commitRuleToggle(ruleId: string): boolean {
  const settings = getRulesSettings();
  const target = settings.rules.find((r) => r.id === ruleId);
  if (!target) return false;
  const label = target.enabled
    ? `停用规则「${target.name}」`
    : `启用规则「${target.name}」`;
  const next: RulesSettings = {
    ...settings,
    rules: settings.rules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    ),
  };
  return useRulesUndoStore.getState().applyChange(next, label);
}

export function commitRuleReorder(fromIndex: number, toIndex: number): boolean {
  const settings = getRulesSettings();
  const list = settings.rules;
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return false;
  }
  const moved = list[fromIndex];
  const reordered = [...list];
  reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, moved);
  const next: RulesSettings = {
    ...settings,
    rules: reordered,
  };
  return useRulesUndoStore.getState().applyChange(next, `调整「${moved.name}」优先级`);
}

export function commitRuleDuplicate(
  rule: CategorizationRule,
  context: RuleValidationContext = {}
): CategorizationRule | null {
  if (!rule) return null;
  const settings = getRulesSettings();
  const copy: CategorizationRule = {
    ...rule,
    id: createRuleId("rule"),
    name: `${rule.name} (副本)`,
    ...(rule.conditions
      ? { conditions: rule.conditions.map((cond) => ({ ...cond })) }
      : {}),
  };
  if (!isValidRuleCommit([copy], context)) return null;
  const next: RulesSettings = {
    ...settings,
    rules: [...settings.rules, copy],
  };
  return useRulesUndoStore.getState().applyChange(next, `复制规则「${rule.name}」`)
    ? copy
    : null;
}

export function commitRuleMergeDraft(
  targetRuleId: string,
  draft: Omit<CategorizationRule, "id"> | CategorizationRule,
  context: RuleValidationContext = {}
): CategorizationRule | null {
  if (!draft) return null;
  const settings = getRulesSettings();
  const target = settings.rules.find((r) => r.id === targetRuleId);
  if (!target) return null;
  const merged = cleanRuleForCommit(mergeRuleConditions(target, draft));
  if (!isValidRuleCommit([merged], context)) return null;
  const next: RulesSettings = {
    ...settings,
    rules: settings.rules.map((r) => (r.id === targetRuleId ? merged : r)),
  };
  return useRulesUndoStore.getState().applyChange(
    next,
    `合并草稿到「${target.name}」`
  )
    ? merged
    : null;
}

export function commitRuleExcludeDomain(
  ruleId: string,
  domain: string,
  context: RuleValidationContext = {}
): CategorizationRule | null {
  const domainValue = (domain || "").trim();
  if (!domainValue) return null;
  const settings = getRulesSettings();
  const target = settings.rules.find((r) => r.id === ruleId);
  if (!target) return null;
  const base = cleanRuleForCommit(target);
  if (base.matchMode !== "all") return null;
  const existing = base.conditions || [];
  const targetDomain = domainValue.toLowerCase();
  const alreadyExcluded = existing.some((cond) => {
    if (cond.field !== "domain") return false;
    const value = (cond.value || "").trim().toLowerCase();
    if (!value) return false;
    if (cond.operator === "notContains") return targetDomain.includes(value);
    if (cond.operator === "notEquals") return targetDomain === value;
    return false;
  });
  if (alreadyExcluded) return null;
  const updated: CategorizationRule = {
    ...base,
    conditions: [
      ...existing,
      {
        id: createRuleId("cond"),
        field: "domain",
        operator: "notContains",
        value: domainValue,
      },
    ],
  };
  if (!isValidRuleCommit([updated], context)) return null;
  const next: RulesSettings = {
    ...settings,
    rules: settings.rules.map((r) => (r.id === ruleId ? updated : r)),
  };
  return useRulesUndoStore.getState().applyChange(next, `排除域名 ${domainValue}`)
    ? updated
    : null;
}

/** Commit a whole rule set (batch tools) only when every rule validates. */
export function commitRuleSet(
  nextRules: CategorizationRule[],
  label: string,
  context: RuleValidationContext = {}
): boolean {
  if (!Array.isArray(nextRules)) return false;
  if (!isValidRuleCommit(nextRules, context)) return false;
  const settings = getRulesSettings();
  const next: RulesSettings = {
    ...settings,
    rules: nextRules,
  };
  return useRulesUndoStore.getState().applyChange(next, label);
}

/* ------------------------------------------------------------------ */
/* COR(54): validate condition operator changes before committing      */
/* ------------------------------------------------------------------ */

export interface ConditionOperatorChangeResult {
  nextRule: CategorizationRule | null;
  error: string | null;
}

/**
 * Validate an operator switch (notably switching to `regex`) against the full
 * condition before it is committed. Returns a cleaned rule on success, or an
 * error message when the existing condition value becomes invalid.
 */
export function patchRuleCondition(
  condition: RuleCondition,
  patch: Partial<RuleCondition>
): RuleCondition {
  const next: RuleCondition = { ...condition, ...patch };
  if (!isWholeWordConditionSupported(next.field, next.operator) || !next.wholeWord) {
    delete next.wholeWord;
  }
  return next;
}

export function toggleRuleConditionWholeWord(condition: RuleCondition): RuleCondition {
  if (!isWholeWordConditionSupported(condition.field, condition.operator)) {
    return patchRuleCondition(condition, { wholeWord: undefined });
  }
  return patchRuleCondition(condition, { wholeWord: condition.wholeWord ? undefined : true });
}

export function prepareConditionOperatorChange(
  rule: CategorizationRule,
  index: number,
  operator: RuleConditionOperator,
  context: RuleValidationContext = {}
): ConditionOperatorChangeResult {
  const normalized = normalizeRuleToDSL(rule);
  const conditions = normalized.conditions || [];
  const current = conditions[index];
  if (!current) return { nextRule: null, error: "条件不存在" };
  if (current.operator === operator) return { nextRule: null, error: null };
  const nextConditions = conditions.map((condition, i) =>
    i === index ? patchRuleCondition(condition, { operator }) : condition
  );
  const candidate: CategorizationRule = { ...normalized, conditions: nextConditions };
  const errors = getRuleFieldErrors(candidate, context, [`conditions[${index}]`]);
  if (errors.length > 0) return { nextRule: null, error: errors[0].message };
  return { nextRule: cleanRuleForCommit(candidate), error: null };
}

/* ------------------------------------------------------------------ */
/* COR(55): rule editor dirty check                                    */
/* ------------------------------------------------------------------ */

function canonicalRuleShape(
  rule: CategorizationRule | Omit<CategorizationRule, "id">
): string {
  const normalized = normalizeRuleToDSL(rule as CategorizationRule);
  const conditions = (normalized.conditions || [])
    .filter((condition) => (condition.value || "").trim().length > 0)
    .map((condition) => ({
      field: condition.field,
      operator: condition.operator,
      value: condition.value,
      ...(condition.wholeWord && isWholeWordConditionSupported(condition.field, condition.operator)
        ? { wholeWord: true }
        : {}),
    }));
  const action = normalized.action || { type: "group" as const, createGroup: true };
  const actionType = action.type || "group";
  return JSON.stringify({
    name: normalized.name ?? "",
    enabled: normalized.enabled ?? true,
    scope: normalized.scope ?? "all",
    targetScopeId: normalized.targetScopeId ?? "",
    matchMode: normalized.matchMode ?? "all",
    conditions,
    action: {
      type: actionType,
      targetPanelId: action.targetPanelId ?? "",
      targetPanelName: action.targetPanelName ?? "",
      createGroup: action.createGroup ?? (actionType === "group" || actionType === "groupAndMove"),
    },
    minThreshold: normalized.minThreshold ?? 2,
    color: normalized.color ?? "#3b82f6",
  });
}

/**
 * True when the draft differs from the rule the editor opened with. Empty
 * conditions are ignored so the auto-added blank condition of a fresh rule
 * does not mark it dirty.
 */
export function isRuleEditorDirty(
  initialRule: CategorizationRule | Omit<CategorizationRule, "id"> | null,
  draft: CategorizationRule | null
): boolean {
  if (!initialRule || !draft) return false;
  return canonicalRuleShape(initialRule) !== canonicalRuleShape(draft);
}

/* ------------------------------------------------------------------ */
/* COR(56): AI draft same-name apply plan + field diffs                */
/* ------------------------------------------------------------------ */

export interface RuleDraftFieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface RuleDraftOverwrite {
  draft: CategorizationRule;
  existingRule: CategorizationRule;
  ruleName: string;
  diffs: RuleDraftFieldDiff[];
}

export interface RuleDraftApplyPlan {
  additions: CategorizationRule[];
  overwrites: RuleDraftOverwrite[];
}

const RULE_FIELD_LABELS: Record<string, string> = {
  domain: "域名",
  urlPath: "路径",
  title: "标题",
  url: "完整 URL",
  panel: "来源面板",
  container: "所属容器",
};

const RULE_OPERATOR_LABELS: Record<string, string> = {
  contains: "包含",
  equals: "等于",
  startsWith: "开头为",
  regex: "正则",
  notContains: "不包含",
  notEquals: "不等于",
  notStartsWith: "不以...开头",
};

const RULE_SCOPE_LABELS: Record<string, string> = {
  all: "全局范围",
  panel: "限定面板",
  container: "限定容器",
};

function formatConditionsForDiff(rule: CategorizationRule): string {
  const conditions = (rule.conditions || []).filter((c) => (c.value || "").trim().length > 0);
  if (conditions.length === 0) return "（无条件）";
  return conditions
    .map(
      (c) =>
        `${RULE_FIELD_LABELS[c.field] || c.field} ${
          RULE_OPERATOR_LABELS[c.operator] || c.operator
        } ${c.value}`
    )
    .join("；");
}

function formatActionForDiff(rule: CategorizationRule): string {
  const action = rule.action || { type: "group", createGroup: true };
  switch (action.type) {
    case "moveToPanel":
      return `仅移至面板：${action.targetPanelName || action.targetPanelId || "未指定"}`;
    case "groupAndMove":
      return `建组并移至面板：${action.targetPanelName || action.targetPanelId || "未指定"}`;
    case "exempt":
      return "跳过保护（不归类）";
    case "group":
    default:
      return "自动建组";
  }
}

function diffRules(existing: CategorizationRule, draft: CategorizationRule): RuleDraftFieldDiff[] {
  const before = normalizeRuleToDSL(existing);
  const after = normalizeRuleToDSL(draft);
  const diffs: RuleDraftFieldDiff[] = [];
  const push = (field: string, label: string, beforeValue: string, afterValue: string) => {
    if (beforeValue !== afterValue) {
      diffs.push({ field, label, before: beforeValue, after: afterValue });
    }
  };
  push("name", "名称", before.name ?? "", after.name ?? "");
  push(
    "enabled",
    "启用状态",
    before.enabled ? "启用" : "停用",
    after.enabled ? "启用" : "停用"
  );
  push(
    "scope",
    "作用域",
    RULE_SCOPE_LABELS[before.scope || "all"] || before.scope || "all",
    RULE_SCOPE_LABELS[after.scope || "all"] || after.scope || "all"
  );
  push("targetScopeId", "目标作用域", before.targetScopeId || "", after.targetScopeId || "");
  push(
    "matchMode",
    "条件组合",
    before.matchMode === "any" ? "任一 (OR)" : "全部 (AND)",
    after.matchMode === "any" ? "任一 (OR)" : "全部 (AND)"
  );
  push(
    "conditions",
    "匹配条件",
    formatConditionsForDiff(before),
    formatConditionsForDiff(after)
  );
  push("action", "执行动作", formatActionForDiff(before), formatActionForDiff(after));
  push(
    "minThreshold",
    "成组阈值",
    String(before.minThreshold ?? 2),
    String(after.minThreshold ?? 2)
  );
  push("color", "颜色", before.color || "#3b82f6", after.color || "#3b82f6");
  return diffs;
}

/**
 * Split selected AI drafts into new rules and same-name overwrites. Overwrites
 * carry field-level diffs so the UI can ask for confirmation instead of
 * silently replacing a hand-maintained rule.
 */
export function planRuleDraftApply(
  existingRules: readonly CategorizationRule[],
  drafts: readonly CategorizationRule[]
): RuleDraftApplyPlan {
  const existingByName = new Map<string, CategorizationRule>();
  for (const rule of existingRules) {
    const key = (rule.name || "").trim().toLowerCase();
    if (key && !existingByName.has(key)) existingByName.set(key, rule);
  }
  const additions: CategorizationRule[] = [];
  const overwrites: RuleDraftOverwrite[] = [];
  for (const draft of drafts) {
    const key = (draft.name || "").trim().toLowerCase();
    const existing = key ? existingByName.get(key) : undefined;
    if (existing) {
      overwrites.push({
        draft,
        existingRule: existing,
        ruleName: existing.name || draft.name || existing.id,
        diffs: diffRules(existing, draft),
      });
    } else {
      additions.push(draft);
    }
  }
  return { additions, overwrites };
}

/** Materialize an apply plan into the next rule list, preserving overwritten ids. */
export function applyRuleDraftPlan(
  existingRules: readonly CategorizationRule[],
  plan: RuleDraftApplyPlan,
  options: { saveDisabled?: boolean } = {}
): CategorizationRule[] {
  const draftByExistingId = new Map<string, CategorizationRule>();
  for (const overwrite of plan.overwrites) {
    draftByExistingId.set(overwrite.existingRule.id, overwrite.draft);
  }
  const updated = existingRules.map((rule) => {
    const draft = draftByExistingId.get(rule.id);
    if (!draft) return rule;
    return {
      ...draft,
      id: rule.id,
      enabled: options.saveDisabled ? false : draft.enabled,
    };
  });
  const additions = plan.additions.map((draft) => ({
    ...draft,
    id: createRuleId("rule"),
    enabled: options.saveDisabled ? false : draft.enabled,
  }));
  return [...updated, ...additions];
}

/* ------------------------------------------------------------------ */
/* UX(2): single-rule tester input helpers                             */
/* ------------------------------------------------------------------ */

export const UNSPECIFIED_CONTAINER_HINT = "未指定容器：限定容器作用域与容器条件不会命中";

export interface RuleTesterFields {
  url?: string;
  title?: string;
  panelId?: string;
  containerId?: string;
}

/** Build the synthetic tab input for `testTabAgainstRules`, omitting blank scopes. */
export function buildRuleTesterInput(fields: RuleTesterFields): {
  url: string;
  title: string;
  panelId?: string;
  containerId?: string;
} {
  const url = (fields.url || "").trim();
  const title = (fields.title || "").trim();
  const panelId = (fields.panelId || "").trim();
  const containerId = (fields.containerId || "").trim();
  return {
    url,
    title,
    ...(panelId ? { panelId } : {}),
    ...(containerId ? { containerId } : {}),
  };
}

/** True when any rule depends on the tab's container (scope or condition). */
export function rulesUseContainerInput(rules: readonly CategorizationRule[]): boolean {
  return rules.some((rawRule) => {
    const rule = normalizeRuleToDSL(rawRule);
    if (rule.scope === "container" && rule.targetScopeId) return true;
    return (rule.conditions || []).some((condition) => condition.field === "container");
  });
}

/** Explain that container-scoped rules cannot match when no container was chosen. */
export function getRuleTesterContainerHint(
  containerId: string | undefined,
  rules: readonly CategorizationRule[]
): string | null {
  if ((containerId || "").trim()) return null;
  return rulesUseContainerInput(rules) ? UNSPECIFIED_CONTAINER_HINT : null;
}

/**
 * 选中规则失效（删除/撤销）时，在当前可见规则中按上次所在原始索引寻找最近邻项。
 * 距离相同优先选择原索引之后的规则；可见列表为空时返回 null。
 */
export function pickFallbackRuleId<T extends { rule: { id: string }; originalIndex: number }>(
  visibleRules: readonly T[],
  lastKnownIndex: number
): string | null {
  if (visibleRules.length === 0) return null;
  const target = Number.isFinite(lastKnownIndex) ? lastKnownIndex : 0;
  let best: T | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const entry of visibleRules) {
    const distance = Math.abs(entry.originalIndex - target);
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    } else if (
      distance === bestDistance &&
      best &&
      best.originalIndex < target &&
      entry.originalIndex >= target
    ) {
      best = entry;
    }
  }
  return best?.rule.id ?? null;
}
