"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Info,
  ListFilter,
  Plus,
  Quote,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnifiedSelect, type UnifiedSelectOption } from "@/components/ui/select";
import {
  normalizeRuleToDSL,
  testTabAgainstRules,
  type RulePreviewStats,
} from "@/services/ruleEngine";
import { validateRules, type RuleValidationContext } from "@/services/ruleValidation";
import {
  cleanRuleForCommit,
  createEmptyRuleCondition,
  createRuleId,
  getRuleFieldErrors,
} from "./ruleCommitActions";
import type { RuleHitFilter } from "./RuleHitHopup";
import type {
  CategorizationRule,
  RuleAction,
  RuleActionType,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
  RuleMatchMode,
  RuleScope,
  SideberyContainer,
  SideberyPanel,
} from "@/types/sidebery";

export interface RuleInspectorBodyProps {
  rule: CategorizationRule;
  stats?: RulePreviewStats;
  hasSnapshot: boolean;
  panels?: Record<string, SideberyPanel>;
  containers?: Record<string, SideberyContainer>;
  defaultMinThreshold: number;
  validationContext: RuleValidationContext;
  rules: CategorizationRule[];
  isDraft: boolean;
  draftShadowedCount: number;
  crossPanelMerge?: boolean;
  createGroupTabs?: boolean;
  onDraftChange: (next: CategorizationRule) => void;
  onCommitRule: (next: CategorizationRule, label: string) => boolean;
  onPreview: (filter: RuleHitFilter) => void;
  onSelectRule: (ruleId: string) => void;
  onJumpToWorkbench?: (ruleId: string) => void;
}

const TARGET_NONE = "__none__";

const ACTION_LABELS: Record<RuleActionType, string> = {
  group: "建组",
  moveToPanel: "移面板",
  groupAndMove: "建组+移面板",
  exempt: "跳过保护",
};

const SCOPE_OPTIONS: UnifiedSelectOption[] = [
  { value: "all", label: "全局范围" },
  { value: "panel", label: "限定面板" },
  { value: "container", label: "限定容器" },
];

const ACTION_OPTIONS: UnifiedSelectOption[] = [
  { value: "group", label: "自动建折叠组" },
  { value: "groupAndMove", label: "建组并移至指定面板" },
  { value: "moveToPanel", label: "仅移至指定面板" },
  { value: "exempt", label: "跳过保护（不归类）" },
];

const MATCH_MODE_OPTIONS: UnifiedSelectOption[] = [
  { value: "all", label: "满足全部 (AND)" },
  { value: "any", label: "满足任一 (OR)" },
];

const FIELD_OPTIONS: UnifiedSelectOption[] = [
  { value: "domain", label: "域名" },
  { value: "urlPath", label: "路径" },
  { value: "title", label: "标题" },
  { value: "url", label: "完整 URL" },
  { value: "panel", label: "来源面板" },
  { value: "container", label: "所属容器" },
];

const OPERATOR_OPTIONS: UnifiedSelectOption[] = [
  { value: "contains", label: "包含" },
  { value: "equals", label: "等于" },
  { value: "startsWith", label: "开头为" },
  { value: "regex", label: "正则" },
  { value: "notContains", label: "不包含" },
  { value: "notEquals", label: "不等于" },
  { value: "notStartsWith", label: "不以...开头" },
];

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/* Shared inline style tokens built from CSS variables. */
const CARD: React.CSSProperties = {
  backgroundColor: "var(--bg-card)",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--border-card)",
  borderRadius: "var(--radius-card, 8px)",
  boxShadow: "var(--shadow-sm)",
};
const HAIRLINE: React.CSSProperties = {
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--border-subtle)",
};
const ELLIPSIS: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const ICON_CENTER: React.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 };
const TINY_MUTED: React.CSSProperties = { fontSize: "0.67rem", color: "var(--text-muted)" };
const TINY_BTN: React.CSSProperties = {
  ...ICON_CENTER,
  width: 22,
  height: 22,
  padding: 0,
  borderRadius: 5,
  ...HAIRLINE,
  backgroundColor: "var(--bg-card)",
  color: "var(--text-muted)",
  cursor: "pointer",
};
const ENABLED_BADGE: React.CSSProperties = {
  gap: "0.26rem",
  backgroundColor: "var(--success-subtle)",
  borderColor: "var(--success-border)",
  color: "var(--success)",
};
const VALIDATION_NOTICE_STYLE: React.CSSProperties = {
  ...HAIRLINE,
  borderColor: "var(--warning-border)",
  backgroundColor: "var(--warning-subtle)",
  borderRadius: 6,
  padding: "0.5rem 0.68rem",
  display: "flex",
  alignItems: "flex-start",
  gap: "0.45rem",
  fontSize: "0.73rem",
  lineHeight: 1.45,
  color: "var(--text-main)",
  minWidth: 0,
};
const INFO_BAR_STYLE: React.CSSProperties = {
  ...HAIRLINE,
  borderStyle: "dashed",
  display: "flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.45rem 0.65rem",
  borderRadius: 6,
  backgroundColor: "var(--bg-subtle)",
  fontSize: "0.72rem",
  color: "var(--text-muted)",
  lineHeight: 1.45,
};
const FIELD_ROW_STYLE: React.CSSProperties = { display: "flex", alignItems: "flex-start", flexWrap: "wrap", gap: "0.6rem" };
const FIELD_BLOCK_STYLE: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "0.2rem", minWidth: 0, flex: "0 1 auto" };
const FIELD_LABEL_STYLE: React.CSSProperties = { fontSize: "0.67rem", fontWeight: 600, color: "var(--text-muted)" };
const CONDITION_ROW_STYLE: React.CSSProperties = {
  ...HAIRLINE,
  backgroundColor: "var(--bg-subtle)",
  borderRadius: 6,
  minWidth: 0,
  display: "flex",
  alignItems: "flex-start",
  gap: "0.55rem",
  padding: "0.5rem 0.6rem",
};
const CONDITION_GRID_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "grid",
  gridTemplateColumns: "minmax(80px, 0.8fr) minmax(80px, 0.8fr) minmax(120px, 1.8fr) 26px",
  gap: "0.4rem",
  alignItems: "start",
};
const CONDITION_GRID_NARROW_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 26px",
  gap: "0.4rem",
  alignItems: "start",
};
const CONDITION_VALUE_NARROW_STYLE: React.CSSProperties = { gridColumn: "1 / 3", gridRow: 2 };
const CONDITION_DELETE_NARROW_STYLE: React.CSSProperties = { gridColumn: 3, gridRow: 1 };
const CONNECTOR_ROW_STYLE: React.CSSProperties = { display: "flex", alignItems: "center", gap: "0.55rem", paddingLeft: "0.6rem" };
const CONNECTOR_PILL_STYLE: React.CSSProperties = {
  ...HAIRLINE,
  borderRadius: 9999,
  padding: "0 8px",
  backgroundColor: "var(--bg-subtle)",
  fontSize: "0.6rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  lineHeight: 1.6,
  color: "var(--text-muted)",
};
const CONDITION_INDEX_STYLE: React.CSSProperties = {
  ...ICON_CENTER,
  width: 20,
  height: 20,
  borderRadius: 5,
  fontSize: "0.64rem",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
  backgroundColor: "var(--accent-subtle)",
  color: "var(--accent-text)",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--accent-border)",
};
const LINK_BUTTON_STYLE: React.CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  margin: 0,
  color: "var(--accent-text)",
  fontFamily: "inherit",
  fontSize: "0.72rem",
  fontWeight: 600,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 2,
};
const SHADOW_LINK_STYLE: React.CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  margin: 0,
  color: "var(--accent-text)",
  fontFamily: "inherit",
  fontSize: "inherit",
  fontWeight: 600,
  cursor: "pointer",
  textDecoration: "underline",
  textUnderlineOffset: 2,
  overflowWrap: "anywhere",
};
const SAMPLE_BUTTON_STYLE: React.CSSProperties = {
  ...HAIRLINE,
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  width: "100%",
  minWidth: 0,
  textAlign: "left",
  padding: "0.34rem 0.5rem",
  borderRadius: 5,
  backgroundColor: "var(--bg-subtle)",
  fontSize: "0.73rem",
  color: "var(--text-main)",
  fontFamily: "inherit",
  cursor: "pointer",
};
const TESTER_GRID_STYLE: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "0.45rem" };
const TESTER_INPUT_STYLE: React.CSSProperties = { height: "32px", fontSize: "0.75rem", padding: "0 0.65rem", backgroundColor: "var(--bg-card)" };

interface SectionCardProps {
  title: string;
  icon?: React.ReactNode;
  iconColor?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  style?: React.CSSProperties;
}

function SectionCard({ title, icon, iconColor, right, children, style }: SectionCardProps) {
  return (
    <section style={{ ...CARD, padding: "0.78rem 0.9rem", display: "flex", flexDirection: "column", gap: "0.58rem", minWidth: 0, ...style }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.38rem", minWidth: 0 }}>
          {icon && (
            <span aria-hidden="true" style={{ ...ICON_CENTER, color: iconColor || "var(--accent)" }}>
              {icon}
            </span>
          )}
          <h3 style={{ margin: 0, fontSize: "0.8rem", fontWeight: 700, letterSpacing: "0.01em" }}>{title}</h3>
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

interface InlineCommitInputProps {
  value: string;
  onCommit: (text: string) => string | null;
  placeholder?: string;
  ariaLabel?: string;
  style?: React.CSSProperties;
  wrapperStyle?: React.CSSProperties;
  type?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  min?: number;
  max?: number;
  step?: number;
  title?: string;
  onEscape?: () => void;
  onChangeText?: (text: string) => void;
  resetKey?: string | number;
}

function InlineCommitInput({
  value,
  onCommit,
  placeholder,
  ariaLabel,
  style,
  wrapperStyle,
  type = "text",
  inputMode,
  min,
  max,
  step,
  title,
  onEscape,
  onChangeText,
  resetKey,
}: InlineCommitInputProps) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusedRef = useRef(false);
  const skipNextBlurCommitRef = useRef(false);

  // External value changes (undo / merge / parent update) sync when not focused.
  useEffect(() => {
    if (!focusedRef.current) {
      setText(value);
      setError(null);
    }
  }, [value]);

  // Rule switches always reset local text and failed-commit error.
  useEffect(() => {
    setText(value);
    setError(null);
    skipNextBlurCommitRef.current = false;
    focusedRef.current = typeof document !== "undefined" && document.activeElement === inputRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const commit = () => {
    const nextError = onCommit(text);
    if (nextError) {
      setError(nextError);
      return;
    }
    setError(null);
    setText(text.trim());
  };

  return (
    <span style={{ display: "flex", flexDirection: "column", gap: "0.15rem", minWidth: 0, flex: "1 1 auto", ...wrapperStyle }}>
      <Input
        ref={inputRef}
        type={type}
        inputMode={inputMode}
        min={min}
        max={max}
        step={step}
        size="sm"
        value={text}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        title={title}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
          onChangeText?.(e.target.value);
        }}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            skipNextBlurCommitRef.current = true;
            setText(value);
            setError(null);
            onEscape?.();
            inputRef.current?.blur();
          }
        }}
        onBlur={() => {
          focusedRef.current = false;
          if (skipNextBlurCommitRef.current) {
            skipNextBlurCommitRef.current = false;
            return;
          }
          commit();
        }}
        style={{
          height: 30,
          fontSize: "0.76rem",
          padding: "0.28rem 0.55rem",
          ...style,
          ...(error ? { borderColor: "var(--danger)" } : null),
        }}
      />
      {error && (
        <span role="alert" style={{ fontSize: "0.66rem", lineHeight: 1.35, color: "var(--danger)", overflowWrap: "anywhere" }}>
          {error}
        </span>
      )}
    </span>
  );
}

interface InlineCommitNumberInputProps {
  value: number;
  onCommit: (value: number) => string | null;
  onChangeValue?: (value: number) => void;
  ariaLabel?: string;
  placeholder?: string;
  title?: string;
  style?: React.CSSProperties;
  wrapperStyle?: React.CSSProperties;
  resetKey?: string | number;
}

function InlineCommitNumberInput({
  value,
  onCommit,
  onChangeValue,
  ariaLabel,
  placeholder,
  title,
  style,
  wrapperStyle,
  resetKey,
}: InlineCommitNumberInputProps) {
  return (
    <InlineCommitInput
      type="number"
      inputMode="numeric"
      min={1}
      max={100}
      step={1}
      value={Number.isFinite(value) ? String(value) : ""}
      onCommit={(text) => {
        const trimmed = text.trim();
        const parsed = trimmed === "" ? Number.NaN : Number(trimmed);
        return onCommit(parsed);
      }}
      onChangeText={
        onChangeValue
          ? (text) => {
              const trimmed = text.trim();
              onChangeValue(trimmed === "" ? Number.NaN : Number(trimmed));
            }
          : undefined
      }
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      title={title}
      style={style}
      wrapperStyle={wrapperStyle}
      resetKey={resetKey}
    />
  );
}

function buildTargetOptions(
  base: UnifiedSelectOption[],
  current: string,
  fallbackLabel: string,
  placeholderLabel: string
): UnifiedSelectOption[] {
  const options: UnifiedSelectOption[] = [{ value: TARGET_NONE, label: placeholderLabel }, ...base];
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: fallbackLabel || current });
  }
  return options;
}

/**
 * 规则检查器主体：匹配条件、范围与执行、抢占明细、命中示例与规则试跑。
 * 库内规则全部通过受校验的即时提交写入撤销栈；草稿模式直接透传 onDraftChange。
 */
export function RuleInspectorBody({
  rule,
  stats,
  hasSnapshot,
  panels,
  containers,
  defaultMinThreshold,
  validationContext,
  rules,
  isDraft,
  draftShadowedCount,
  crossPanelMerge,
  createGroupTabs,
  onDraftChange,
  onCommitRule,
  onPreview,
  onSelectRule,
}: RuleInspectorBodyProps): React.ReactElement {
  const [pendingScope, setPendingScope] = useState<"panel" | "container" | null>(null);
  const [pendingAction, setPendingAction] = useState<"moveToPanel" | "groupAndMove" | null>(null);
  const [pendingCondition, setPendingCondition] = useState<RuleCondition | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [testerOpen, setTesterOpen] = useState(false);
  const [testUrl, setTestUrl] = useState("");
  const [testTitle, setTestTitle] = useState("");
  const [isNarrowLayout, setIsNarrowLayout] = useState(false);
  const rangeWrapperRef = useRef<HTMLDivElement>(null);
  const scopeTargetWrapRef = useRef<HTMLSpanElement>(null);
  const actionTargetWrapRef = useRef<HTMLSpanElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  // Narrow stacked layout: wrap condition controls into two rows so the value
  // input and delete button never overflow the clipped right pane.
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 560px)");
    const update = () => setIsNarrowLayout(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Switching rules discards uncommitted pending choices and errors.
  useEffect(() => {
    setPendingScope(null);
    setPendingAction(null);
    setPendingCondition(null);
    setRangeError(null);
  }, [rule.id]);

  // Clicking outside the 范围与执行 wrapper, or pressing Esc, cancels paired commits.
  useEffect(() => {
    if (!pendingScope && !pendingAction) return;
    const cancelPending = () => {
      setPendingScope(null);
      setPendingAction(null);
      setRangeError(null);
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (rangeWrapperRef.current?.contains(event.target)) return;
      // Select dropdowns render in a portal; clicks there belong to the pending target select.
      if (
        event.target.closest(
          '[role="listbox"], [role="option"], [data-scope="select"][data-part="content"], [data-scope="select"][data-part="positioner"]'
        )
      ) {
        return;
      }
      cancelPending();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelPending();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pendingScope, pendingAction]);

  // Focus the freshly revealed target select trigger.
  useEffect(() => {
    if (!pendingScope && !pendingAction) return;
    const raf = window.requestAnimationFrame(() => {
      const wrap = pendingScope ? scopeTargetWrapRef.current : actionTargetWrapRef.current;
      wrap?.querySelector("button")?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingScope, pendingAction]);

  const normalized = useMemo(() => normalizeRuleToDSL(rule), [rule]);
  const conditions = useMemo<RuleCondition[]>(() => normalized.conditions || [], [normalized]);
  const action: RuleAction = normalized.action || { type: "group", createGroup: true };
  const actionType: RuleActionType = action.type || "group";
  const matchMode: RuleMatchMode = normalized.matchMode === "any" ? "any" : "all";
  const connector = matchMode === "all" ? "AND" : "OR";
  const conditionGridStyle = isNarrowLayout ? CONDITION_GRID_NARROW_STYLE : CONDITION_GRID_STYLE;
  const editLabel = `编辑规则「${rule.name || "未命名"}」`;

  const liveIssues = useMemo(
    () => validateRules([cleanRuleForCommit(rule)], validationContext).issues,
    [rule, validationContext]
  );

  const testerHasInput = testUrl.trim().length > 0 || testTitle.trim().length > 0;
  const ruleTestResult = useMemo(
    () => (testerHasInput ? testTabAgainstRules({ url: testUrl, title: testTitle }, rules) : null),
    [testerHasInput, testUrl, testTitle, rules]
  );

  const panelOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(panels || {}).map(([id, panel]) => ({ value: id, label: panel?.name || id })),
    [panels]
  );
  const containerOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(containers || {}).map(([id, container]) => ({ value: id, label: container?.name || id })),
    [containers]
  );

  const resolvePanelName = (id: string, fallbackName?: string): string => {
    if (!id) return "";
    return panels?.[id]?.name || fallbackName || id;
  };

  const commitCandidate = (candidate: CategorizationRule, label: string, pathPrefixes: string[]): string | null => {
    const cleaned = cleanRuleForCommit(candidate);
    const errs = getRuleFieldErrors(candidate, validationContext, pathPrefixes);
    if (errs.length) return errs[0].message;
    return onCommitRule(cleaned, label) ? null : "规则未更改";
  };

  const attemptRangeCommit = (candidate: CategorizationRule, pathPrefixes: string[]): boolean => {
    setRangeError(null);
    const err = commitCandidate(candidate, editLabel, pathPrefixes);
    if (err) {
      setRangeError(err);
      return false;
    }
    return true;
  };

  const applyDraft = (patch: Partial<CategorizationRule>) => {
    onDraftChange({
      ...normalizeRuleToDSL(rule),
      ...patch,
      matchDomain: undefined,
      matchKeyword: undefined,
    });
  };

  /* ------------------------------------------------------------------ */
  /* 匹配条件 handlers                                                    */
  /* ------------------------------------------------------------------ */

  const handleMatchModeChange = (val: string) => {
    const nextMode: RuleMatchMode = val === "any" ? "any" : "all";
    if (nextMode === matchMode) return;
    if (isDraft) {
      applyDraft({ matchMode: nextMode });
      return;
    }
    commitCandidate({ ...normalized, matchMode: nextMode }, editLabel, ["matchMode"]);
  };

  const handleConditionFieldChange = (index: number, field: RuleConditionField) => {
    if (conditions[index]?.field === field) return;
    const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, field } : condition));
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}].field`]);
  };

  const handleConditionOperatorChange = (index: number, operator: RuleConditionOperator) => {
    if (conditions[index]?.operator === operator) return;
    const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, operator } : condition));
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}].operator`]);
  };

  const handleConditionValueCommit = (index: number, text: string): string | null => {
    const trimmed = text.trim();
    const currentValue = conditions[index]?.value || "";
    const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, value: trimmed } : condition));
    if (isDraft) {
      if (currentValue === trimmed) return null;
      applyDraft({ conditions: nextConditions });
      return null;
    }
    if (currentValue === trimmed) {
      const errs = getRuleFieldErrors({ ...normalized, conditions: nextConditions }, validationContext, [
        `conditions[${index}].value`,
      ]);
      return errs.length ? errs[0].message : null;
    }
    return commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}].value`]);
  };

  // Draft mode updates immediately while typing so stats and footer validation stay live.
  const handleDraftConditionValueInput = (index: number, text: string) => {
    if (!isDraft) return;
    if ((conditions[index]?.value || "") === text) return;
    const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, value: text } : condition));
    applyDraft({ conditions: nextConditions });
  };

  const handleDeleteCondition = (index: number) => {
    if (conditions.length <= 1) return;
    const nextConditions = conditions.filter((_, i) => i !== index);
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, ["conditions"]);
  };

  const handleAddCondition = () => {
    if (isDraft) {
      applyDraft({ conditions: [...conditions, createEmptyRuleCondition()] });
      return;
    }
    if (pendingCondition) return;
    setPendingCondition({
      id: createRuleId("cond"),
      field: "domain",
      operator: "contains",
      value: "",
    });
  };

  const handlePendingConditionCommit = (text: string): string | null => {
    if (!pendingCondition) return null;
    const candidateCondition: RuleCondition = { ...pendingCondition, value: text.trim() };
    const candidate: CategorizationRule = {
      ...normalized,
      conditions: [...conditions, candidateCondition],
    };
    const err = commitCandidate(candidate, editLabel, [`conditions[${conditions.length}]`]);
    if (err) return err;
    // validateRules reports the 50-condition limit on `conditions` rather than the new row.
    const limitIssue = validateRules([cleanRuleForCommit(candidate)], validationContext).issues.find(
      (issue) => issue.severity === "error" && issue.path === "rules[0].conditions"
    );
    if (limitIssue) return limitIssue.message;
    setPendingCondition(null);
    return null;
  };

  /* ------------------------------------------------------------------ */
  /* 范围与执行 handlers                                                  */
  /* ------------------------------------------------------------------ */

  const scopeValue: RuleScope = !isDraft && pendingScope ? pendingScope : normalized.scope || "all";
  const effectiveActionType: RuleActionType = !isDraft && pendingAction ? pendingAction : actionType;
  const isGrouping = effectiveActionType === "group" || effectiveActionType === "groupAndMove";

  const handleScopeChange = (val: string) => {
    const nextScope = val as RuleScope;
    if (nextScope === scopeValue) return;
    setRangeError(null);
    if (isDraft) {
      setPendingScope(null);
      setPendingAction(null);
      applyDraft({ scope: nextScope, targetScopeId: "" });
      return;
    }
    setPendingAction(null);
    if (nextScope === (normalized.scope || "all")) {
      setPendingScope(null);
      return;
    }
    if (nextScope === "all") {
      setPendingScope(null);
      attemptRangeCommit({ ...normalized, scope: "all", targetScopeId: "" }, ["scope", "targetScopeId"]);
      return;
    }
    setPendingScope(nextScope);
  };

  const handleScopeTargetChange = (val: string) => {
    if (val === TARGET_NONE) return;
    setRangeError(null);
    if (isDraft) {
      if (val === (normalized.targetScopeId || "")) return;
      applyDraft({ targetScopeId: val });
      return;
    }
    if (pendingScope) {
      const nextScope = pendingScope;
      setPendingScope(null);
      attemptRangeCommit({ ...normalized, scope: nextScope, targetScopeId: val }, ["scope", "targetScopeId"]);
      return;
    }
    if (val === (normalized.targetScopeId || "")) return;
    attemptRangeCommit({ ...normalized, targetScopeId: val }, ["targetScopeId"]);
  };

  const handleActionChange = (val: string) => {
    const nextType = val as RuleActionType;
    if (nextType === effectiveActionType) return;
    setRangeError(null);
    const requiresTarget = nextType === "moveToPanel" || nextType === "groupAndMove";
    if (isDraft) {
      setPendingScope(null);
      setPendingAction(null);
      applyDraft({
        action: {
          ...action,
          type: nextType,
          createGroup: nextType === "group" || nextType === "groupAndMove",
          ...(requiresTarget ? {} : { targetPanelId: undefined, targetPanelName: undefined }),
        },
      });
      return;
    }
    setPendingScope(null);
    if (nextType === (normalized.action?.type || "group")) {
      setPendingAction(null);
      return;
    }
    if (requiresTarget) {
      const existingTargetId = action.targetPanelId || "";
      const hasUsableExistingTarget =
        Boolean(existingTargetId) && (Boolean(panels?.[existingTargetId]) || !hasSnapshot);
      if (!hasUsableExistingTarget) {
        setPendingAction(nextType);
        return;
      }
      setPendingAction(null);
      attemptRangeCommit(
        {
          ...normalized,
          action: {
            ...action,
            type: nextType,
            createGroup: nextType === "groupAndMove",
            targetPanelId: existingTargetId,
            targetPanelName: resolvePanelName(existingTargetId, action.targetPanelName),
          },
        },
        ["action"]
      );
      return;
    }
    setPendingAction(null);
    attemptRangeCommit(
      {
        ...normalized,
        action: {
          ...action,
          type: nextType,
          createGroup: nextType === "group",
          targetPanelId: undefined,
          targetPanelName: undefined,
        },
      },
      ["action"]
    );
  };

  const handleActionTargetChange = (val: string) => {
    if (val === TARGET_NONE) return;
    setRangeError(null);
    if (pendingAction) {
      const nextType = pendingAction;
      setPendingAction(null);
      attemptRangeCommit(
        {
          ...normalized,
          action: {
            ...action,
            type: nextType,
            createGroup: nextType === "groupAndMove",
            targetPanelId: val,
            targetPanelName: resolvePanelName(val),
          },
        },
        ["action"]
      );
      return;
    }
    if (val === (action.targetPanelId || "")) return;
    if (isDraft) {
      applyDraft({
        action: {
          ...action,
          targetPanelId: val,
          targetPanelName: resolvePanelName(val),
        },
      });
      return;
    }
    attemptRangeCommit(
      {
        ...normalized,
        action: {
          ...action,
          targetPanelId: val,
          targetPanelName: resolvePanelName(val),
        },
      },
      ["action"]
    );
  };

  const handleThresholdCommit = (parsed: number): string | null => {
    const currentThreshold =
      typeof normalized.minThreshold === "number" ? normalized.minThreshold : defaultMinThreshold || 2;
    const unchanged = Number.isNaN(parsed)
      ? Number.isNaN(normalized.minThreshold)
      : currentThreshold === parsed;
    if (isDraft) {
      // Draft mode never blocks; the footer reports validation errors (including NaN/empty).
      if (unchanged) return null;
      applyDraft({ minThreshold: parsed });
      return null;
    }
    if (unchanged) {
      const errs = getRuleFieldErrors({ ...normalized, minThreshold: parsed }, validationContext, ["minThreshold"]);
      return errs.length ? errs[0].message : null;
    }
    return commitCandidate({ ...normalized, minThreshold: parsed }, editLabel, ["minThreshold"]);
  };

  // Draft mode updates immediately while typing so footer validation stays live.
  const handleDraftThresholdInput = (parsed: number) => {
    if (!isDraft) return;
    const unchanged = Number.isNaN(parsed)
      ? Number.isNaN(normalized.minThreshold)
      : normalized.minThreshold === parsed;
    if (unchanged) return;
    applyDraft({ minThreshold: parsed });
  };

  const targetPanelId = action.targetPanelId || "";
  const targetPanelName =
    (targetPanelId && panels?.[targetPanelId]?.name) || action.targetPanelName || targetPanelId || "";
  // While a paired action choice is pending, its target is not chosen yet.
  const effectiveTargetName = pendingAction ? "" : targetPanelName;

  let actionHint: string;
  if (effectiveActionType === "exempt") {
    actionHint = "保持原位并跳过后续规则";
  } else if (effectiveActionType === "moveToPanel") {
    actionHint = effectiveTargetName ? `移至「${effectiveTargetName}」` : "移至指定面板";
  } else if (effectiveActionType === "groupAndMove") {
    const verb = createGroupTabs === false ? "生成分类头" : "建组";
    actionHint = effectiveTargetName ? `${verb}并移至「${effectiveTargetName}」` : `${verb}并移至指定面板`;
  } else if (createGroupTabs === false) {
    actionHint = "生成分类头（不创建折叠组）";
  } else if (crossPanelMerge !== false) {
    actionHint = "在标签最多的面板内建组（跨面板合并）";
  } else {
    actionHint = "在标签所在面板内建组";
  }

  const thresholdValue =
    typeof normalized.minThreshold === "number" ? normalized.minThreshold : defaultMinThreshold || 2;

  const isContainerScope = scopeValue === "container";
  const scopeTargetValue = !isDraft && pendingScope ? TARGET_NONE : normalized.targetScopeId || TARGET_NONE;
  const scopeTargetOptions = buildTargetOptions(
    isContainerScope ? containerOptions : panelOptions,
    scopeTargetValue === TARGET_NONE ? "" : scopeTargetValue,
    scopeTargetValue === TARGET_NONE
      ? ""
      : isContainerScope
        ? containers?.[scopeTargetValue]?.name || scopeTargetValue
        : panels?.[scopeTargetValue]?.name || scopeTargetValue,
    isContainerScope ? "选择容器..." : "选择面板..."
  );

  const actionTargetValue = !isDraft && pendingAction ? TARGET_NONE : action.targetPanelId || TARGET_NONE;
  const actionTargetOptions = buildTargetOptions(
    panelOptions,
    actionTargetValue === TARGET_NONE ? "" : actionTargetValue,
    actionTargetValue === TARGET_NONE
      ? ""
      : resolvePanelName(actionTargetValue, action.targetPanelName),
    "选择面板..."
  );

  const shadowedBy = stats?.shadowedBy ?? [];
  const shadowedHits = stats?.shadowedHits ?? 0;
  const sampleTitles = stats?.sampleTitles ?? [];
  const effectiveHits = stats?.effectiveHits ?? 0;
  const potentialHits = stats?.potentialHits ?? 0;
  const showSampleAll = Boolean(hasSnapshot && stats && (sampleTitles.length > 0 || potentialHits > 0 || effectiveHits > 0));

  const handleClearTester = () => {
    setTestUrl("");
    setTestTitle("");
    urlInputRef.current?.focus();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem", maxWidth: 1120, minWidth: 0 }}>
      {!isDraft && liveIssues.length > 0 && (
        <div aria-live="polite" style={VALIDATION_NOTICE_STYLE}>
          <CircleAlert
            size={14}
            aria-hidden="true"
            style={{ flexShrink: 0, marginTop: 2, color: "var(--warning)" }}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem", minWidth: 0 }}>
            {liveIssues.map((issue, idx) => (
              <span key={`${issue.path}_${idx}`} style={{ overflowWrap: "anywhere" }}>
                {issue.message}
              </span>
            ))}
          </div>
        </div>
      )}

      <SectionCard
        title="匹配条件"
        icon={<ListFilter size={14} aria-hidden="true" />}
        right={
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
            <span title="条件组合方式" style={{ display: "inline-flex", minWidth: 0 }}>
              <UnifiedSelect
                value={matchMode}
                onChange={handleMatchModeChange}
                options={MATCH_MODE_OPTIONS}
                controlWidth="148px"
              />
            </span>
            <span style={{ fontSize: "0.69rem", color: "var(--text-muted)" }}>
              {conditions.length} 条条件{matchMode === "all" ? "全部满足" : "任一满足"}
            </span>
          </div>
        }
      >
        {conditions.length === 0 && !pendingCondition ? (
          <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
            未配置任何条件，此规则不会命中任何标签页。
          </span>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
            {conditions.map((condition, index) => (
              <React.Fragment key={`${rule.id}_${condition.id || index}`}>
                {index > 0 && (
                  <div style={CONNECTOR_ROW_STYLE}>
                    <span aria-hidden="true" style={{ width: 20, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}>
                      <span style={{ width: 1, height: 16, backgroundColor: "var(--border-subtle)" }} />
                    </span>
                    <span style={CONNECTOR_PILL_STYLE}>{connector}</span>
                  </div>
                )}
                <div style={CONDITION_ROW_STYLE}>
                  <span aria-hidden="true" style={CONDITION_INDEX_STYLE}>
                    {index + 1}
                  </span>
                  <div style={conditionGridStyle}>
                    <span title="条件字段" style={{ display: "flex", minWidth: 0 }}>
                      <UnifiedSelect
                        value={condition.field}
                        onChange={(val) => handleConditionFieldChange(index, val as RuleConditionField)}
                        options={FIELD_OPTIONS}
                        controlWidth="100%"
                      />
                    </span>
                    <span title="条件操作符" style={{ display: "flex", minWidth: 0 }}>
                      <UnifiedSelect
                        value={condition.operator}
                        onChange={(val) => handleConditionOperatorChange(index, val as RuleConditionOperator)}
                        options={OPERATOR_OPTIONS}
                        controlWidth="100%"
                      />
                    </span>
                    <InlineCommitInput
                      value={condition.value || ""}
                      onCommit={(text) => handleConditionValueCommit(index, text)}
                      onChangeText={(text) => handleDraftConditionValueInput(index, text)}
                      ariaLabel={`条件 ${index + 1} 的值`}
                      placeholder={condition.operator === "regex" ? "正则表达式" : "值（多值用逗号分隔）"}
                      resetKey={rule.id}
                      wrapperStyle={isNarrowLayout ? CONDITION_VALUE_NARROW_STYLE : undefined}
                      style={{ fontFamily: MONO_FONT, fontSize: "0.74rem", height: 30, padding: "0.26rem 0.5rem" }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={conditions.length <= 1}
                      title={conditions.length <= 1 ? "规则至少保留一条条件" : "删除条件"}
                      aria-label={`删除条件 ${index + 1}`}
                      onClick={() => handleDeleteCondition(index)}
                      style={{
                        width: 26,
                        height: 26,
                        padding: 0,
                        color: conditions.length <= 1 ? "var(--text-muted)" : "var(--danger)",
                        ...(isNarrowLayout ? CONDITION_DELETE_NARROW_STYLE : null),
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </React.Fragment>
            ))}
            {pendingCondition && (
              <>
                {conditions.length > 0 && (
                  <div style={CONNECTOR_ROW_STYLE}>
                    <span aria-hidden="true" style={{ width: 20, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}>
                      <span style={{ width: 1, height: 16, backgroundColor: "var(--border-subtle)" }} />
                    </span>
                    <span style={CONNECTOR_PILL_STYLE}>{connector}</span>
                  </div>
                )}
                <div style={CONDITION_ROW_STYLE} data-pending-condition="true">
                  <span aria-hidden="true" style={CONDITION_INDEX_STYLE}>
                    {conditions.length + 1}
                  </span>
                  <div style={conditionGridStyle}>
                    <span title="条件字段" style={{ display: "flex", minWidth: 0 }}>
                      <UnifiedSelect
                        value={pendingCondition.field}
                        onChange={(val) =>
                          setPendingCondition((prev) =>
                            prev ? { ...prev, field: val as RuleConditionField } : prev
                          )
                        }
                        options={FIELD_OPTIONS}
                        controlWidth="100%"
                      />
                    </span>
                    <span title="条件操作符" style={{ display: "flex", minWidth: 0 }}>
                      <UnifiedSelect
                        value={pendingCondition.operator}
                        onChange={(val) =>
                          setPendingCondition((prev) =>
                            prev ? { ...prev, operator: val as RuleConditionOperator } : prev
                          )
                        }
                        options={OPERATOR_OPTIONS}
                        controlWidth="100%"
                      />
                    </span>
                    <InlineCommitInput
                      value=""
                      onCommit={handlePendingConditionCommit}
                      onEscape={() => setPendingCondition(null)}
                      ariaLabel="待添加条件的值"
                      placeholder={pendingCondition.operator === "regex" ? "正则表达式" : "值（多值用逗号分隔）"}
                      resetKey={`${rule.id}_pending`}
                      wrapperStyle={isNarrowLayout ? CONDITION_VALUE_NARROW_STYLE : undefined}
                      style={{ fontFamily: MONO_FONT, fontSize: "0.74rem", height: 30, padding: "0.26rem 0.5rem" }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      title="取消添加条件"
                      aria-label="取消添加条件"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setPendingCondition(null)}
                      style={{
                        width: 26,
                        height: 26,
                        padding: 0,
                        color: "var(--text-muted)",
                        ...(isNarrowLayout ? CONDITION_DELETE_NARROW_STYLE : null),
                      }}
                    >
                      <X size={13} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={handleAddCondition}
            disabled={!isDraft && pendingCondition !== null}
            title={!isDraft && pendingCondition ? "请先填写当前待添加条件" : "添加条件"}
          >
            <Plus size={12} aria-hidden="true" />
            <span>添加条件</span>
          </Button>
        </div>
      </SectionCard>

      <div
        ref={rangeWrapperRef}
        onKeyDown={(e) => {
          if (e.key === "Escape" && (pendingScope || pendingAction)) {
            e.preventDefault();
            setPendingScope(null);
            setPendingAction(null);
            setRangeError(null);
          }
        }}
        style={{ display: "flex", flexDirection: "column", gap: "0.7rem", minWidth: 0 }}
      >
        <SectionCard title="范围与执行" icon={<ShieldCheck size={14} aria-hidden="true" />}>
          <div style={FIELD_ROW_STYLE}>
            <div style={FIELD_BLOCK_STYLE}>
              <span style={FIELD_LABEL_STYLE}>适用范围</span>
              <span title="适用范围" style={{ display: "inline-flex", minWidth: 0 }}>
                <UnifiedSelect
                  value={scopeValue}
                  onChange={handleScopeChange}
                  options={SCOPE_OPTIONS}
                  controlWidth="140px"
                />
              </span>
            </div>
            {scopeValue !== "all" && (
              <div style={FIELD_BLOCK_STYLE}>
                <span style={FIELD_LABEL_STYLE}>{scopeValue === "container" ? "作用域容器" : "作用域面板"}</span>
                <span
                  ref={scopeTargetWrapRef}
                  data-pending-target={!isDraft && pendingScope ? "true" : undefined}
                  title={scopeValue === "container" ? "作用域容器" : "作用域面板"}
                  style={{ display: "inline-flex", minWidth: 0 }}
                >
                  <UnifiedSelect
                    value={scopeTargetValue}
                    onChange={handleScopeTargetChange}
                    options={scopeTargetOptions}
                    controlWidth="180px"
                  />
                </span>
              </div>
            )}
          </div>

          <div style={FIELD_ROW_STYLE}>
            <div style={FIELD_BLOCK_STYLE}>
              <span style={FIELD_LABEL_STYLE}>执行动作</span>
              <span title="执行动作" style={{ display: "inline-flex", minWidth: 0 }}>
                <UnifiedSelect
                  value={effectiveActionType}
                  onChange={handleActionChange}
                  options={ACTION_OPTIONS}
                  controlWidth="190px"
                />
              </span>
            </div>
            {(effectiveActionType === "moveToPanel" || effectiveActionType === "groupAndMove") && (
              <div style={FIELD_BLOCK_STYLE}>
                <span style={FIELD_LABEL_STYLE}>目标面板</span>
                <span
                  ref={actionTargetWrapRef}
                  data-pending-target={!isDraft && pendingAction ? "true" : undefined}
                  title="目标面板"
                  style={{ display: "inline-flex", minWidth: 0 }}
                >
                  <UnifiedSelect
                    value={actionTargetValue}
                    onChange={handleActionTargetChange}
                    options={actionTargetOptions}
                    controlWidth="180px"
                  />
                </span>
              </div>
            )}
            <div style={FIELD_BLOCK_STYLE}>
              <span style={FIELD_LABEL_STYLE}>成组阈值</span>
              {isGrouping ? (
                <InlineCommitNumberInput
                  key={rule.id}
                  value={thresholdValue}
                  onCommit={handleThresholdCommit}
                  onChangeValue={handleDraftThresholdInput}
                  ariaLabel="成组阈值"
                  placeholder="1-100"
                  title="最低成组数量（1–100 的整数）"
                  resetKey={rule.id}
                  wrapperStyle={{ minWidth: 120 }}
                  style={{ width: 86, textAlign: "center", fontSize: "0.76rem", height: 30, padding: "0.28rem 0.4rem" }}
                />
              ) : (
                <span style={{ fontSize: "0.74rem", color: "var(--text-muted)", lineHeight: "30px" }}>
                  不适用（仅建组类动作使用）
                </span>
              )}
            </div>
          </div>

          <div style={INFO_BAR_STYLE}>
            <Info size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>{actionHint}</span>
          </div>
          {rangeError && (
            <span role="alert" style={{ fontSize: "0.67rem", lineHeight: 1.35, color: "var(--danger)" }}>
              {rangeError}
            </span>
          )}
        </SectionCard>
      </div>

      {!isDraft && normalized.enabled && shadowedBy.length > 0 && (
        <SectionCard
          title="抢占明细"
          icon={<TriangleAlert size={14} aria-hidden="true" />}
          iconColor="var(--warning)"
          style={{ borderColor: "var(--warning-border)" }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.1rem",
              fontSize: "0.75rem",
              lineHeight: 1.55,
              color: "var(--text-main)",
              minWidth: 0,
            }}
          >
            <span>被更高优先级规则抢占 {shadowedHits} 个：</span>
            {shadowedBy.map((source, index) => (
              <React.Fragment key={source.ruleId}>
                {index > 0 && <span aria-hidden="true">、</span>}
                <button
                  type="button"
                  onClick={() => onSelectRule(source.ruleId)}
                  title={`选中规则「${source.ruleName}」`}
                  style={SHADOW_LINK_STYLE}
                >
                  「{source.ruleName}」×{source.count}
                </button>
              </React.Fragment>
            ))}
          </div>
        </SectionCard>
      )}

      {isDraft && hasSnapshot && (
        <SectionCard
          title="抢占明细"
          icon={<TriangleAlert size={14} aria-hidden="true" />}
          iconColor={draftShadowedCount > 0 ? "var(--warning)" : "var(--text-muted)"}
          style={draftShadowedCount > 0 ? { borderColor: "var(--warning-border)" } : undefined}
        >
          <span
            style={{
              fontSize: "0.75rem",
              lineHeight: 1.55,
              color: draftShadowedCount > 0 ? "var(--text-main)" : "var(--text-muted)",
            }}
          >
            创建后将排在列表末尾，{draftShadowedCount} 个会被现有规则抢占
          </span>
        </SectionCard>
      )}

      <SectionCard
        title="命中示例"
        icon={<Quote size={14} aria-hidden="true" />}
        right={
          showSampleAll ? (
            <button
              type="button"
              onClick={() => onPreview("all")}
              title="查看全部命中标签"
              style={LINK_BUTTON_STYLE}
            >
              查看全部
            </button>
          ) : hasSnapshot && stats ? (
            <span style={TINY_MUTED}>来自当前快照</span>
          ) : undefined
        }
      >
        {!hasSnapshot ? (
          <div style={{ ...INFO_BAR_STYLE, borderStyle: "solid", backgroundColor: "transparent" }}>
            <Info size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>载入快照后显示命中示例</span>
          </div>
        ) : sampleTitles.length > 0 ? (
          <>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.3rem" }}>
              {sampleTitles.map((title, index) => (
                <li key={`${title}_${index}`}>
                  <button
                    type="button"
                    onClick={() => onPreview("all")}
                    title="查看全部命中标签"
                    style={SAMPLE_BUTTON_STYLE}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 4,
                        height: 4,
                        borderRadius: "50%",
                        flexShrink: 0,
                        backgroundColor: normalized.enabled ? "var(--accent)" : "var(--text-muted)",
                      }}
                    />
                    <span style={{ ...ELLIPSIS, flex: 1, minWidth: 0 }}>{title}</span>
                  </button>
                </li>
              ))}
            </ul>
            {!normalized.enabled && (
              <span style={{ ...TINY_MUTED, lineHeight: 1.45 }}>
                规则已停用；以上为启用后预计可命中的示例。
              </span>
            )}
            {normalized.enabled && effectiveHits > sampleTitles.length && (
              <span style={{ ...TINY_MUTED, lineHeight: 1.45 }}>
                仅展示前 {sampleTitles.length} 条，共 {effectiveHits} 条生效命中。
              </span>
            )}
          </>
        ) : (
          <span style={{ fontSize: "0.74rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
            {potentialHits > 0
              ? normalized.enabled && effectiveHits === 0
                ? "匹配到的标签均被更高优先级规则抢占。"
                : "命中的标签页暂无可用标题。"
              : "当前快照中没有匹配该条件的标签页。"}
          </span>
        )}
      </SectionCard>

      <section style={{ ...CARD, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
            padding: "0.62rem 0.9rem",
          }}
        >
          <button
            type="button"
            onClick={() => setTesterOpen((open) => !open)}
            aria-expanded={testerOpen}
            aria-controls="rule-tester-panel"
            style={{
              flex: 1,
              minWidth: 0,
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              padding: 0,
              border: "none",
              background: "transparent",
              color: "var(--text-main)",
              cursor: "pointer",
              textAlign: "left",
              fontFamily: "inherit",
            }}
          >
            <span aria-hidden="true" style={{ ...ICON_CENTER, color: "var(--accent)" }}>
              {testerOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            </span>
            <span aria-hidden="true" style={{ ...ICON_CENTER, color: "var(--accent)" }}>
              <FlaskConical size={14} aria-hidden="true" />
            </span>
            <span style={{ fontSize: "0.8rem", fontWeight: 700, letterSpacing: "0.01em", flexShrink: 0 }}>规则试跑</span>
            <span style={{ ...TINY_MUTED, ...ELLIPSIS }}>按优先级求值全部已启用规则</span>
          </button>
          {testerOpen && testerHasInput && (
            <button
              type="button"
              onClick={handleClearTester}
              title="清空测试输入"
              aria-label="清空测试输入"
              style={TINY_BTN}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>

        {testerOpen && (
          <div
            id="rule-tester-panel"
            style={{ padding: "0 0.9rem 0.8rem", display: "flex", flexDirection: "column", gap: "0.58rem" }}
          >
            <div style={TESTER_GRID_STYLE}>
              <Input
                ref={urlInputRef}
                type="text"
                size="sm"
                value={testUrl}
                onChange={(e) => setTestUrl(e.target.value)}
                placeholder="粘贴测试 URL，例如 https://github.com/vercel/next.js/issues"
                aria-label="测试 URL"
                style={{ ...TESTER_INPUT_STYLE, fontSize: "0.74rem" }}
              />
              <Input
                type="text"
                size="sm"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="可选：测试标题"
                aria-label="测试标题"
                style={TESTER_INPUT_STYLE}
              />
            </div>

            {!ruleTestResult ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  fontSize: "0.71rem",
                  color: "var(--text-muted)",
                  lineHeight: 1.45,
                }}
              >
                <Info size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>输入 URL 或标题后即时试跑；结果按当前优先级显示优先命中的规则。</span>
              </div>
            ) : ruleTestResult.winningRule ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                  <Badge variant="subtle" size="sm" style={ENABLED_BADGE}>
                    <CheckCircle2 size={11} aria-hidden="true" />
                    优先命中
                  </Badge>
                  <span
                    style={{
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      color: "var(--text-main)",
                      fontVariantNumeric: "tabular-nums",
                      overflowWrap: "anywhere",
                    }}
                  >
                    #{ruleTestResult.winningIndex + 1} {ruleTestResult.winningRule.name}
                  </span>
                  <Badge variant="outline" size="sm" style={{ fontSize: "0.64rem" }}>
                    {ACTION_LABELS[ruleTestResult.winningRule.action?.type || "group"]}
                  </Badge>
                  {ruleTestResult.winningRule.id === rule.id && (
                    <Badge variant="subtle" size="sm" style={{ fontSize: "0.65rem" }}>
                      当前规则
                    </Badge>
                  )}
                </div>
                {ruleTestResult.matchedRules.length > 1 ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    <span style={TINY_MUTED}>
                      同时匹配但被抢占（{ruleTestResult.matchedRules.length - 1} 条）
                    </span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                      {ruleTestResult.matchedRules.slice(1).map((matched) => (
                        <span
                          key={matched.rule.id}
                          style={{
                            ...HAIRLINE,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.28rem",
                            maxWidth: "100%",
                            padding: "1px 8px",
                            borderRadius: 9999,
                            backgroundColor: "var(--bg-card)",
                            fontSize: "0.69rem",
                            lineHeight: 1.5,
                            color: "var(--text-muted)",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <span style={{ fontWeight: 600, color: "var(--text-main)", flexShrink: 0 }}>
                            #{matched.index + 1}
                          </span>
                          <span style={{ ...ELLIPSIS, maxWidth: 180 }}>{matched.rule.name}</span>
                          <span style={{ flexShrink: 0, opacity: 0.8 }}>
                            · {ACTION_LABELS[matched.rule.action?.type || "group"]}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                    没有其他已启用规则同时匹配此输入。
                  </span>
                )}
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  fontSize: "0.73rem",
                  color: "var(--text-muted)",
                }}
              >
                <CircleAlert size={13} aria-hidden="true" />
                未命中任何已启用规则
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
