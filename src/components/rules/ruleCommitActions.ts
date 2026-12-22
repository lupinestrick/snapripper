"use client";

import type {
  CategorizationRule,
  RuleCondition,
  RulesSettings,
} from "@/types/sidebery";
import { mergeRuleConditions, normalizeRuleToDSL } from "@/services/ruleEngine";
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
