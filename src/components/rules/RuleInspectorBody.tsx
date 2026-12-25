"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Info,
  ListFilter,
  Minus,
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
import { Menu } from "@/components/ui/menu";
import { SegmentGroup, type SegmentOption } from "@/components/ui/segment-group";
import { UnifiedSelect, type UnifiedSelectOption } from "@/components/ui/select";
import {
  normalizeRuleToDSL,
  testTabAgainstRules,
  type RulePreviewStats,
  type RuleShadowSource,
} from "@/services/ruleEngine";
import { validateRules, type RuleValidationContext } from "@/services/ruleValidation";
import {
  TARGET_NONE,
  buildConditionTargetOptions,
  buildRuleTesterInput,
  buildTargetOptions,
  cleanRuleForCommit,
  createEmptyRuleCondition,
  createRuleId,
  getRuleFieldErrors,
  getRuleTesterContainerHint,
  prepareConditionOperatorChange,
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
  onMoveAbove?: (targetRuleId: string) => void;
  onJumpToWorkbench?: (ruleId: string) => void;
}

const MIN_THRESHOLD = 1;
const MAX_THRESHOLD = 100;
const PORTAL_DROPDOWN_SELECTOR =
  '[role="listbox"], [role="option"], [role="menuitem"], [data-scope="select"][data-part="content"], [data-scope="select"][data-part="positioner"], [data-scope="menu"][data-part="content"]';

const ACTION_LABELS: Record<RuleActionType, string> = {
  group: "建组",
  moveToPanel: "移面板",
  groupAndMove: "建组+移面板",
  exempt: "跳过保护",
};

const SCOPE_OPTIONS: readonly SegmentOption<RuleScope>[] = [
  { value: "all", label: "全局范围" },
  { value: "panel", label: "限定面板" },
  { value: "container", label: "限定容器" },
];

const ACTION_OPTIONS: readonly SegmentOption<RuleActionType>[] = [
  { value: "group", label: "自动建组" },
  { value: "groupAndMove", label: "建组并移动" },
  { value: "moveToPanel", label: "仅移至面板" },
  { value: "exempt", label: "跳过保护" },
];

const MATCH_MODE_OPTIONS: readonly SegmentOption<RuleMatchMode>[] = [
  { value: "all", label: "全部 AND" },
  { value: "any", label: "任一 OR" },
];

interface CapsuleOption<T extends string = string> {
  value: T;
  label: string;
  tone?: "default" | "warning";
}

interface CapsuleOptionGroup<T extends string = string> {
  label: string;
  tone?: "default" | "warning";
  items: readonly CapsuleOption<T>[];
}

const FIELD_OPTIONS: readonly CapsuleOption<RuleConditionField>[] = [
  { value: "domain", label: "域名" },
  { value: "urlPath", label: "路径" },
  { value: "title", label: "标题" },
  { value: "url", label: "完整 URL" },
  { value: "panel", label: "来源面板" },
  { value: "container", label: "所属容器" },
];

const OPERATOR_GROUPS: readonly CapsuleOptionGroup<RuleConditionOperator>[] = [
  {
    label: "正向匹配",
    tone: "default",
    items: [
      { value: "contains", label: "包含" },
      { value: "equals", label: "等于" },
      { value: "startsWith", label: "开头为" },
      { value: "regex", label: "正则" },
    ],
  },
  {
    label: "排除匹配",
    tone: "warning",
    items: [
      { value: "notContains", label: "不包含" },
      { value: "notEquals", label: "不等于" },
      { value: "notStartsWith", label: "不以…开头" },
    ],
  },
];

const FIELD_LABEL_MAP = new Map<RuleConditionField, string>(FIELD_OPTIONS.map((opt) => [opt.value, opt.label]));
const OPERATOR_LABEL_MAP = new Map<RuleConditionOperator, string>(
  OPERATOR_GROUPS.flatMap((group) => group.items.map((opt) => [opt.value, opt.label]))
);

function isNegatedOperator(operator: RuleConditionOperator): boolean {
  return operator === "notContains" || operator === "notEquals" || operator === "notStartsWith";
}

const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/* Lightweight inline styles aligned with SettingsPage card surface & hairline hierarchy. */
const CARD: React.CSSProperties = {
  backgroundColor: "var(--bg-card)",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--border-subtle)",
  borderRadius: "var(--radius-card, 10px)",
};
const HAIRLINE: React.CSSProperties = {
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--border-subtle)",
};
const ELLIPSIS: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const ICON_CENTER: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};
const TINY_MUTED: React.CSSProperties = { fontSize: "0.68rem", color: "var(--text-muted)" };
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
  borderRadius: 8,
  padding: "0.52rem 0.72rem",
  display: "flex",
  alignItems: "flex-start",
  gap: "0.45rem",
  fontSize: "0.73rem",
  lineHeight: 1.45,
  color: "var(--text-main)",
  minWidth: 0,
};
const FIELD_BLOCK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
  minWidth: 0,
};
const FIELD_LABEL_STYLE: React.CSSProperties = {
  fontSize: "0.72rem",
  fontWeight: 600,
  color: "var(--text-muted)",
};
const CONDITION_ROW_STYLE: React.CSSProperties = {
  minWidth: 0,
  display: "flex",
  alignItems: "flex-start",
  gap: "0.5rem",
  padding: "0.32rem 0",
};
const CONNECTOR_DIVIDER_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  margin: "0.1rem 0",
};
const CONNECTOR_LINE_STYLE: React.CSSProperties = {
  height: 1,
  backgroundColor: "var(--border-subtle)",
};
const CONNECTOR_PILL_STYLE: React.CSSProperties = {
  padding: "0 6px",
  borderRadius: 9999,
  backgroundColor: "var(--bg-subtle)",
  fontSize: "0.58rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  lineHeight: 1.6,
  color: "var(--text-muted)",
  flexShrink: 0,
};
const CONDITION_INDEX_STYLE: React.CSSProperties = {
  ...ICON_CENTER,
  width: 20,
  height: 20,
  marginTop: 5,
  borderRadius: 6,
  fontSize: "0.64rem",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
  backgroundColor: "var(--bg-subtle)",
  color: "var(--text-muted)",
};
const MENU_GROUP_LABEL_STYLE: React.CSSProperties = {
  padding: "0.22rem 0.55rem 0.14rem",
  fontSize: "0.62rem",
  fontWeight: 700,
  letterSpacing: "0.04em",
  color: "var(--text-muted)",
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
const STEPPER_DIVIDER_STYLE: React.CSSProperties = {
  width: 1,
  alignSelf: "stretch",
  backgroundColor: "var(--border-subtle)",
  flexShrink: 0,
};
const TESTER_GRID_STYLE: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
  gap: "0.45rem",
};
const TESTER_INPUT_STYLE: React.CSSProperties = {
  height: "32px",
  fontSize: "0.75rem",
  padding: "0 0.65rem",
  backgroundColor: "var(--bg-card)",
};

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
    <section
      style={{
        ...CARD,
        padding: "0.9rem 1.05rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.68rem",
        minWidth: 0,
        ...style,
      }}
    >
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minWidth: 0 }}>
          {icon && (
            <span aria-hidden="true" style={{ ...ICON_CENTER, color: iconColor || "var(--accent)" }}>
              {icon}
            </span>
          )}
          <h3 style={{ margin: 0, fontSize: "0.82rem", fontWeight: 700, letterSpacing: "0.01em" }}>{title}</h3>
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

type InlineCapsuleSource<T extends string> =
  | { kind: "flat"; options: readonly CapsuleOption<T>[] }
  | { kind: "grouped"; groups: readonly CapsuleOptionGroup<T>[] };

type InlineCapsuleSelectProps<T extends string> = InlineCapsuleSource<T> & {
  value: T;
  label: string;
  onChange: (value: T) => void;
  ariaLabel: string;
  title?: string;
  tone?: "default" | "warning";
  dataKind?: "field" | "operator";
};

function InlineCapsuleSelect<T extends string>(props: InlineCapsuleSelectProps<T>) {
  const { value, label, onChange, ariaLabel, title, tone = "default", dataKind } = props;
  const [hovered, setHovered] = useState(false);
  const isWarning = tone === "warning";

  const flatOptions = useMemo<readonly CapsuleOption<T>[]>(
    () => (props.kind === "flat" ? props.options : props.groups.flatMap((group) => group.items)),
    [props]
  );

  const renderItem = (option: CapsuleOption<T>, groupTone?: "default" | "warning") => {
    const active = option.value === value;
    const itemTone = option.tone ?? groupTone ?? "default";
    return (
      <Menu.Item key={option.value} value={option.value}>
        <span
          style={{
            fontWeight: active ? 600 : 400,
            color: itemTone === "warning" ? "var(--warning)" : undefined,
          }}
        >
          {option.label}
        </span>
        {active && <Check size={12} aria-hidden="true" style={{ color: "var(--accent-text)", flexShrink: 0 }} />}
      </Menu.Item>
    );
  };

  return (
    <Menu.Root
      positioning={{ placement: "bottom-start", gutter: 4 }}
      lazyMount
      unmountOnExit
      onSelect={({ value: next }) => {
        const matched = flatOptions.find((option) => option.value === next);
        if (matched) onChange(matched.value);
      }}
    >
      <Menu.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          title={title || ariaLabel}
          data-capsule-select={dataKind}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.28rem",
            height: 30,
            padding: "0 0.56rem",
            borderRadius: 7,
            borderWidth: 1,
            borderStyle: "solid",
            borderColor: isWarning
              ? "var(--warning-border)"
              : hovered
                ? "var(--border-card)"
                : "transparent",
            backgroundColor: isWarning
              ? "var(--warning-subtle)"
              : hovered
                ? "var(--bg-card)"
                : "var(--bg-subtle)",
            color: isWarning ? "var(--warning)" : "var(--text-main)",
            fontFamily: "inherit",
            fontSize: "0.75rem",
            fontWeight: 600,
            whiteSpace: "nowrap",
            cursor: "pointer",
            flexShrink: 0,
            transition: "background-color 120ms ease, border-color 120ms ease",
          }}
        >
          <span>{label}</span>
          <ChevronDown size={12} aria-hidden="true" style={{ opacity: 0.7, flexShrink: 0 }} />
        </button>
      </Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content style={{ minWidth: 146 }}>
          {props.kind === "grouped"
            ? props.groups.map((group, groupIdx) => (
                <Menu.ItemGroup key={group.label}>
                  {groupIdx > 0 && (
                    <Menu.Separator style={{ height: 1, backgroundColor: "var(--border-subtle)", margin: "2px 4px" }} />
                  )}
                  <Menu.ItemGroupLabel style={MENU_GROUP_LABEL_STYLE}>{group.label}</Menu.ItemGroupLabel>
                  {group.items.map((option) => renderItem(option, group.tone))}
                </Menu.ItemGroup>
              ))
            : props.options.map((option) => renderItem(option))}
        </Menu.Content>
      </Menu.Positioner>
    </Menu.Root>
  );
}

function ConditionConnectorDivider({ connector }: { connector: "AND" | "OR" }) {
  return (
    <div style={CONNECTOR_DIVIDER_STYLE}>
      <span aria-hidden="true" style={{ ...CONNECTOR_LINE_STYLE, width: 16 }} />
      <span data-condition-connector="" style={CONNECTOR_PILL_STYLE}>
        {connector}
      </span>
      <span aria-hidden="true" style={{ ...CONNECTOR_LINE_STYLE, flex: 1 }} />
    </div>
  );
}

interface ConditionTargetSelectProps {
  value: string;
  options: UnifiedSelectOption[];
  pending?: boolean;
  pendingRef?: React.RefObject<HTMLSpanElement | null>;
  onChange: (value: string) => void;
}

interface ConditionRowProps {
  indexNumber: number;
  field: RuleConditionField;
  operator: RuleConditionOperator;
  value: string;
  resetKey: string;
  isNarrowLayout: boolean;
  isPending?: boolean;
  deleteDisabled?: boolean;
  deleteTitle: string;
  deleteAriaLabel: string;
  fieldAriaLabel: string;
  operatorAriaLabel: string;
  valueAriaLabel: string;
  targetSelect?: ConditionTargetSelectProps;
  onFieldChange: (field: RuleConditionField) => void;
  onOperatorChange: (operator: RuleConditionOperator) => void;
  onValueCommit: (text: string) => string | null;
  onValueChangeText?: (text: string) => void;
  onValueEscape?: () => void;
  onDelete: () => void;
}

function ConditionRow({
  indexNumber,
  field,
  operator,
  value,
  resetKey,
  isNarrowLayout,
  isPending,
  deleteDisabled,
  deleteTitle,
  deleteAriaLabel,
  fieldAriaLabel,
  operatorAriaLabel,
  valueAriaLabel,
  targetSelect,
  onFieldChange,
  onOperatorChange,
  onValueCommit,
  onValueChangeText,
  onValueEscape,
  onDelete,
}: ConditionRowProps) {
  const removeButton = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      disabled={deleteDisabled}
      title={deleteTitle}
      aria-label={deleteAriaLabel}
      onMouseDown={isPending ? (e) => e.preventDefault() : undefined}
      onClick={onDelete}
      style={{
        width: 26,
        height: 26,
        padding: 0,
        flexShrink: 0,
        ...(isNarrowLayout ? { marginLeft: "auto" } : { marginTop: 2 }),
        color: isPending || deleteDisabled ? "var(--text-muted)" : "var(--danger)",
      }}
    >
      {isPending ? <X size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
    </Button>
  );

  return (
    <div style={CONDITION_ROW_STYLE} data-pending-condition={isPending ? "true" : undefined}>
      <span aria-hidden="true" style={CONDITION_INDEX_STYLE}>
        {indexNumber}
      </span>
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: isNarrowLayout ? "column" : "row",
          alignItems: isNarrowLayout ? "stretch" : "flex-start",
          gap: "0.38rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexShrink: 0 }}>
          <InlineCapsuleSelect
            kind="flat"
            value={field}
            label={FIELD_LABEL_MAP.get(field) || field}
            options={FIELD_OPTIONS}
            onChange={onFieldChange}
            ariaLabel={fieldAriaLabel}
            title="条件字段"
            dataKind="field"
          />
          <InlineCapsuleSelect
            kind="grouped"
            value={operator}
            label={OPERATOR_LABEL_MAP.get(operator) || operator}
            groups={OPERATOR_GROUPS}
            onChange={onOperatorChange}
            ariaLabel={operatorAriaLabel}
            title="条件操作符"
            tone={isNegatedOperator(operator) ? "warning" : "default"}
            dataKind="operator"
          />
          {isNarrowLayout && removeButton}
        </div>
        {targetSelect ? (
          <span
            ref={targetSelect.pendingRef}
            data-pending-condition-target={targetSelect.pending ? "true" : undefined}
            style={{ display: "flex", flex: "1 1 auto", minWidth: 0 }}
          >
            <UnifiedSelect
              value={targetSelect.value}
              onChange={targetSelect.onChange}
              options={targetSelect.options}
              ariaLabel={valueAriaLabel}
              controlWidth="100%"
            />
          </span>
        ) : (
          <InlineCommitInput
            value={value}
            onCommit={onValueCommit}
            onChangeText={onValueChangeText}
            onEscape={onValueEscape}
            ariaLabel={valueAriaLabel}
            placeholder={operator === "regex" ? "正则表达式" : "值（多值用逗号分隔）"}
            resetKey={resetKey}
            style={{ fontFamily: MONO_FONT, fontSize: "0.74rem", height: 30, padding: "0.26rem 0.52rem" }}
          />
        )}
        {!isNarrowLayout && removeButton}
      </div>
    </div>
  );
}

interface ThresholdStepperProps {
  ruleId: string;
  value: number;
  safeValue: number;
  onStep: (delta: -1 | 1) => void;
  onCommit: (value: number) => string | null;
  onChangeValue: (value: number) => void;
}

function ThresholdStepper({ ruleId, value, safeValue, onStep, onCommit, onChangeValue }: ThresholdStepperProps) {
  const [stepError, setStepError] = useState<string | null>(null);

  useEffect(() => {
    setStepError(null);
  }, [ruleId]);

  const errorDisplay = useMemo<InlineErrorDisplay>(
    () => ({ kind: "external", onChange: setStepError }),
    []
  );

  const controls: readonly { delta: -1 | 1; label: string; isDisabled: boolean; icon: React.ReactNode }[] = [
    {
      delta: -1,
      label: "减少阈值",
      isDisabled: safeValue <= MIN_THRESHOLD,
      icon: <Minus size={12} aria-hidden="true" />,
    },
    {
      delta: 1,
      label: "增加阈值",
      isDisabled: safeValue >= MAX_THRESHOLD,
      icon: <Plus size={12} aria-hidden="true" />,
    },
  ];

  const renderStepButton = (control: (typeof controls)[number]) => (
    <button
      type="button"
      className="sr-stepper-btn"
      aria-label={control.label}
      title={control.label}
      disabled={control.isDisabled}
      onClick={() => {
        setStepError(null);
        onStep(control.delta);
      }}
    >
      {control.icon}
    </button>
  );

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", gap: "0.18rem", alignItems: "flex-start" }}>
      <div className="sr-stepper" style={stepError ? { borderColor: "var(--danger)" } : undefined}>
        {renderStepButton(controls[0])}
        <span aria-hidden="true" style={STEPPER_DIVIDER_STYLE} />
        <InlineCommitNumberInput
          key={ruleId}
          value={value}
          onCommit={onCommit}
          onChangeValue={onChangeValue}
          errorDisplay={errorDisplay}
          ariaLabel="成组阈值"
          placeholder={`${MIN_THRESHOLD}-${MAX_THRESHOLD}`}
          title={`最低成组数量（${MIN_THRESHOLD}–${MAX_THRESHOLD} 的整数）`}
          resetKey={ruleId}
          wrapperStyle={{ flex: "0 0 auto", minWidth: 46 }}
          style={{
            width: 48,
            height: 28,
            padding: "0 0.25rem",
            textAlign: "center",
            fontSize: "0.76rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
            backgroundColor: "transparent",
            border: "none",
            borderRadius: 0,
          }}
        />
        <span aria-hidden="true" style={STEPPER_DIVIDER_STYLE} />
        {renderStepButton(controls[1])}
      </div>
      {stepError && (
        <span role="alert" style={{ fontSize: "0.66rem", lineHeight: 1.35, color: "var(--danger)" }}>
          {stepError}
        </span>
      )}
    </div>
  );
}

interface TargetSelectFieldProps {
  label: string;
  value: string;
  options: UnifiedSelectOption[];
  isPending: boolean;
  wrapRef: React.RefObject<HTMLSpanElement | null>;
  onChange: (value: string) => void;
}

function TargetSelectField({ label, value, options, isPending, wrapRef, onChange }: TargetSelectFieldProps) {
  return (
    <div style={FIELD_BLOCK_STYLE}>
      <span style={FIELD_LABEL_STYLE}>{label}</span>
      <span
        ref={wrapRef}
        data-pending-target={isPending ? "true" : undefined}
        title={label}
        style={{ display: "inline-flex", minWidth: 0 }}
      >
        <UnifiedSelect value={value} onChange={onChange} options={options} controlWidth="190px" />
      </span>
    </div>
  );
}

interface ShadowedSourcesCardProps {
  shadowedBy: RuleShadowSource[];
  shadowedHits: number;
  potentialHits: number;
  ruleIndexMap: Map<string, { index: number; color?: string }>;
  isNarrowLayout: boolean;
  onPreviewShadowed: () => void;
  onSelectRule: (ruleId: string) => void;
  onMoveAbove?: (targetRuleId: string) => void;
}

function ShadowedSourcesCard({
  shadowedBy,
  shadowedHits,
  potentialHits,
  ruleIndexMap,
  isNarrowLayout,
  onPreviewShadowed,
  onSelectRule,
  onMoveAbove,
}: ShadowedSourcesCardProps) {
  return (
    <SectionCard
      title="抢占明细"
      icon={<TriangleAlert size={14} aria-hidden="true" />}
      iconColor="var(--warning)"
      style={{ borderColor: "var(--warning-border)" }}
      right={
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span style={{ ...TINY_MUTED, fontVariantNumeric: "tabular-nums" }}>
            被抢占 {shadowedHits} 个
          </span>
          <button
            type="button"
            onClick={onPreviewShadowed}
            title="查看被抢占标签"
            style={LINK_BUTTON_STYLE}
          >
            查看被抢占标签
          </button>
        </div>
      }
    >
      <ul
        style={{
          listStyle: "none",
          margin: 0,
          padding: 0,
          display: "flex",
          flexDirection: "column",
          gap: "0.3rem",
        }}
      >
        {shadowedBy.map((source) => {
          const info = ruleIndexMap.get(source.ruleId);
          const rank = info ? `#${info.index + 1}` : "#?";
          const dotColor = info?.color || "var(--warning)";
          const denom = potentialHits > 0 ? potentialHits : Math.max(1, shadowedHits);
          const barPct = Math.max(6, Math.min(100, Math.round((source.count / denom) * 100)));
          const canMoveAbove = Boolean(onMoveAbove && info !== undefined);

          return (
            <li
              key={source.ruleId}
              data-shadow-source={source.ruleId}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.4rem",
                minWidth: 0,
              }}
            >
              <button
                type="button"
                onClick={() => onSelectRule(source.ruleId)}
                title={`选中规则「${source.ruleName}」`}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  padding: "0.38rem 0.56rem",
                  border: "none",
                  borderRadius: 6,
                  backgroundColor: "var(--bg-subtle)",
                  color: "var(--text-main)",
                  fontFamily: "inherit",
                  fontSize: "0.75rem",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    flexShrink: 0,
                    backgroundColor: dotColor,
                  }}
                />
                <span
                  style={{
                    fontSize: "0.67rem",
                    fontWeight: 700,
                    fontVariantNumeric: "tabular-nums",
                    color: "var(--text-muted)",
                    flexShrink: 0,
                  }}
                >
                  {rank}
                </span>
                <span style={{ ...ELLIPSIS, flex: 1, minWidth: 0, fontWeight: 600 }}>{source.ruleName}</span>
                {!isNarrowLayout && (
                  <span
                    aria-hidden="true"
                    style={{
                      width: 44,
                      height: 5,
                      borderRadius: 9999,
                      backgroundColor: "var(--bg-card)",
                      overflow: "hidden",
                      flexShrink: 0,
                    }}
                  >
                    <span
                      style={{
                        display: "block",
                        width: `${barPct}%`,
                        height: "100%",
                        borderRadius: 9999,
                        backgroundColor: "var(--warning)",
                      }}
                    />
                  </span>
                )}
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    fontVariantNumeric: "tabular-nums",
                    color: "var(--warning)",
                    flexShrink: 0,
                  }}
                >
                  {source.count} 个
                </span>
              </button>
              {canMoveAbove && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-label="移至其上"
                  onClick={() => onMoveAbove?.(source.ruleId)}
                  title={`将当前规则移至「${source.ruleName}」之前`}
                  style={{ height: 28, padding: "0 0.5rem", gap: "0.22rem", flexShrink: 0 }}
                >
                  <ArrowUp size={12} aria-hidden="true" />
                  <span>移至其上</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}

function SampleHitButton({ title, enabled, onClick }: { title: string; enabled: boolean; onClick: () => void }) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title="查看全部命中标签"
      style={{
        border: "none",
        display: "flex",
        alignItems: "center",
        gap: "0.48rem",
        width: "100%",
        minWidth: 0,
        textAlign: "left",
        padding: "0.38rem 0.58rem",
        borderRadius: 6,
        backgroundColor: hovered ? "var(--accent-subtle)" : "var(--bg-subtle)",
        fontSize: "0.73rem",
        color: hovered ? "var(--accent-text)" : "var(--text-main)",
        fontFamily: "inherit",
        cursor: "pointer",
        transition: "background-color 120ms ease, color 120ms ease",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 4,
          height: 4,
          borderRadius: "50%",
          flexShrink: 0,
          backgroundColor: enabled ? "var(--accent)" : "var(--text-muted)",
        }}
      />
      <span style={{ ...ELLIPSIS, flex: 1, minWidth: 0 }}>{title}</span>
    </button>
  );
}

type InlineErrorDisplay =
  | { kind: "inline" }
  | { kind: "external"; onChange: (error: string | null) => void };

const INLINE_ERROR_DISPLAY: InlineErrorDisplay = { kind: "inline" };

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
  errorDisplay?: InlineErrorDisplay;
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
  errorDisplay = INLINE_ERROR_DISPLAY,
  resetKey,
}: InlineCommitInputProps) {
  const [text, setText] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusedRef = useRef(false);
  const skipNextBlurCommitRef = useRef(false);
  const isExternalError = errorDisplay.kind === "external";

  const updateError = (nextError: string | null) => {
    setError(nextError);
    if (errorDisplay.kind === "external") errorDisplay.onChange(nextError);
  };

  // External value changes (undo / merge / parent update) sync when not focused.
  useEffect(() => {
    if (!focusedRef.current) {
      setText(value);
      updateError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Rule switches always reset local text and failed-commit error.
  useEffect(() => {
    setText(value);
    updateError(null);
    skipNextBlurCommitRef.current = false;
    focusedRef.current = typeof document !== "undefined" && document.activeElement === inputRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const commit = () => {
    const nextError = onCommit(text);
    if (nextError) {
      updateError(nextError);
      return;
    }
    updateError(null);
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
          if (error) updateError(null);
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
            updateError(null);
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
          ...(error && !isExternalError ? { borderColor: "var(--danger)" } : null),
        }}
      />
      {error && !isExternalError && (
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
  errorDisplay?: InlineErrorDisplay;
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
  errorDisplay,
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
      min={MIN_THRESHOLD}
      max={MAX_THRESHOLD}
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
      errorDisplay={errorDisplay}
      placeholder={placeholder}
      ariaLabel={ariaLabel}
      title={title}
      style={style}
      wrapperStyle={wrapperStyle}
      resetKey={resetKey}
    />
  );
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
  onMoveAbove,
}: RuleInspectorBodyProps): React.ReactElement {
  const [pendingScope, setPendingScope] = useState<"panel" | "container" | null>(null);
  const [pendingAction, setPendingAction] = useState<"moveToPanel" | "groupAndMove" | null>(null);
  const [pendingFieldEdit, setPendingFieldEdit] = useState<{ index: number; field: "panel" | "container" } | null>(null);
  const [pendingCondition, setPendingCondition] = useState<RuleCondition | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [conditionError, setConditionError] = useState<string | null>(null);
  const [testerOpen, setTesterOpen] = useState(false);
  const [testUrl, setTestUrl] = useState("");
  const [testTitle, setTestTitle] = useState("");
  const [testPanelId, setTestPanelId] = useState("");
  const [testContainerId, setTestContainerId] = useState("");
  const [isNarrowLayout, setIsNarrowLayout] = useState(false);
  const inspectorRootRef = useRef<HTMLDivElement>(null);
  const conditionsWrapperRef = useRef<HTMLDivElement>(null);
  const pendingFieldWrapRef = useRef<HTMLSpanElement>(null);
  const rangeWrapperRef = useRef<HTMLDivElement>(null);
  const scopeTargetWrapRef = useRef<HTMLSpanElement>(null);
  const actionTargetWrapRef = useRef<HTMLSpanElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  // Measure the actual inspector container width (not the viewport) so split
  // view with an expanded sidebar stacks condition rows cleanly at 861px-1115px.
  useEffect(() => {
    const el = inspectorRootRef.current;
    if (!el) return;
    const update = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) setIsNarrowLayout(width <= 560);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Switching rules discards uncommitted pending choices and errors.
  useEffect(() => {
    setPendingScope(null);
    setPendingAction(null);
    setPendingFieldEdit(null);
    setPendingCondition(null);
    setRangeError(null);
    setConditionError(null);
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
      if (event.target.closest(PORTAL_DROPDOWN_SELECTOR)) return;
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

  // Clicking outside 匹配条件 or pressing Esc cancels pending panel/container field switch.
  useEffect(() => {
    if (!pendingFieldEdit) return;
    const cancelFieldPending = () => setPendingFieldEdit(null);
    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (conditionsWrapperRef.current?.contains(event.target)) return;
      if (event.target.closest(PORTAL_DROPDOWN_SELECTOR)) return;
      cancelFieldPending();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelFieldPending();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pendingFieldEdit]);

  // Focus the freshly revealed target select trigger.
  useEffect(() => {
    if (!pendingScope && !pendingAction) return;
    const raf = window.requestAnimationFrame(() => {
      const wrap = pendingScope ? scopeTargetWrapRef.current : actionTargetWrapRef.current;
      wrap?.querySelector("button")?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingScope, pendingAction]);

  useEffect(() => {
    if (!pendingFieldEdit) return;
    const raf = window.requestAnimationFrame(() => {
      pendingFieldWrapRef.current?.querySelector("button")?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFieldEdit]);

  const normalized = useMemo(() => normalizeRuleToDSL(rule), [rule]);
  const conditions = useMemo<RuleCondition[]>(() => normalized.conditions || [], [normalized]);
  const action: RuleAction = normalized.action || { type: "group", createGroup: true };
  const actionType: RuleActionType = action.type || "group";
  const matchMode: RuleMatchMode = normalized.matchMode === "any" ? "any" : "all";
  const connector: "AND" | "OR" = matchMode === "all" ? "AND" : "OR";
  const editLabel = `编辑规则「${rule.name || "未命名"}」`;

  const liveIssues = useMemo(
    () => validateRules([cleanRuleForCommit(rule)], validationContext).issues,
    [rule, validationContext]
  );

  const testerHasInput = testUrl.trim().length > 0 || testTitle.trim().length > 0;

  const panelOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(panels || {}).map(([id, panel]) => ({ value: id, label: panel?.name || id })),
    [panels]
  );
  const containerOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(containers || {}).map(([id, container]) => ({ value: id, label: container?.name || id })),
    [containers]
  );
  const effectiveTestPanelId =
    testPanelId || (panels?.main ? "main" : panelOptions[0]?.value || "");
  const testerInput = useMemo(
    () =>
      buildRuleTesterInput({
        url: testUrl,
        title: testTitle,
        panelId: effectiveTestPanelId,
        containerId: testContainerId,
      }),
    [testUrl, testTitle, effectiveTestPanelId, testContainerId]
  );
  const ruleTestResult = useMemo(
    () => (testerHasInput ? testTabAgainstRules(testerInput, rules) : null),
    [testerHasInput, testerInput, rules]
  );
  const testerContainerHint = useMemo(
    () => (testerOpen ? getRuleTesterContainerHint(testContainerId, rules) : null),
    [testerOpen, testContainerId, rules]
  );

  const ruleIndexMap = useMemo(() => {
    const map = new Map<string, { index: number; color?: string }>();
    rules.forEach((item, index) => map.set(item.id, { index, color: item.color }));
    return map;
  }, [rules]);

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

  const handleMatchModeChange = (nextMode: RuleMatchMode) => {
    if (nextMode === matchMode) return;
    if (isDraft) {
      applyDraft({ matchMode: nextMode });
      return;
    }
    commitCandidate({ ...normalized, matchMode: nextMode }, editLabel, ["matchMode"]);
  };

  const resolveConditionTargetOptions = (field: "panel" | "container", currentValue: string): UnifiedSelectOption[] =>
    buildConditionTargetOptions(
      field,
      field === "container" ? containerOptions : panelOptions,
      currentValue,
      panels,
      containers
    );

  const handleConditionFieldChange = (index: number, field: RuleConditionField) => {
    setConditionError(null);
    const current = conditions[index];
    if (!current) return;
    const isTargetField = field === "panel" || field === "container";

    if (!isTargetField) {
      if (pendingFieldEdit?.index === index) setPendingFieldEdit(null);
      if (current.field === field) return;
      const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, field } : condition));
      if (isDraft) {
        applyDraft({ conditions: nextConditions });
        return;
      }
      commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}].field`]);
      return;
    }

    const validOptions = field === "container" ? containerOptions : panelOptions;
    const hasValidCurrentValue = Boolean(current.value) && validOptions.some((opt) => opt.value === current.value);

    if (isDraft) {
      setPendingFieldEdit(null);
      if (current.field === field && (hasValidCurrentValue || current.value === "")) return;
      const nextConditions = conditions.map((condition, i) =>
        i === index ? { ...condition, field, value: hasValidCurrentValue ? current.value : "" } : condition
      );
      applyDraft({ conditions: nextConditions });
      return;
    }

    if (current.field === field && pendingFieldEdit?.index !== index) return;
    if (pendingFieldEdit?.index === index && field === current.field) {
      setPendingFieldEdit(null);
      return;
    }
    if (hasValidCurrentValue || current.operator === "regex") {
      setPendingFieldEdit(null);
      const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, field } : condition));
      commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}].field`]);
      return;
    }
    setPendingFieldEdit({ index, field });
  };

  const handleConditionTargetSelect = (index: number, val: string) => {
    setConditionError(null);
    if (val === TARGET_NONE) return;
    const current = conditions[index];
    if (!current) return;
    const nextField = pendingFieldEdit?.index === index ? pendingFieldEdit.field : current.field;
    if (pendingFieldEdit?.index === index) setPendingFieldEdit(null);
    if (current.field === nextField && current.value === val) return;
    const nextConditions = conditions.map((condition, i) =>
      i === index ? { ...condition, field: nextField, value: val } : condition
    );
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}]`]);
  };

  const handleConditionOperatorChange = (index: number, operator: RuleConditionOperator) => {
    if (operator === "regex" && pendingFieldEdit?.index === index) {
      setPendingFieldEdit(null);
    }
    if (conditions[index]?.operator === operator) return;
    if (isDraft) {
      setConditionError(null);
      const nextConditions = conditions.map((condition, i) => (i === index ? { ...condition, operator } : condition));
      applyDraft({ conditions: nextConditions });
      return;
    }
    const result = prepareConditionOperatorChange(rule, index, operator, validationContext);
    if (result.error) {
      setConditionError(result.error);
      return;
    }
    if (!result.nextRule) {
      setConditionError(null);
      return;
    }
    if (!onCommitRule(result.nextRule, editLabel)) {
      setConditionError("规则未更改");
      return;
    }
    setConditionError(null);
  };

  const handleConditionValueCommit = (index: number, text: string): string | null => {
    setConditionError(null);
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
    setConditionError(null);
    if (conditions.length <= 1) return;
    const nextConditions = conditions.filter((_, i) => i !== index);
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, ["conditions"]);
  };

  const handleAddCondition = () => {
    setConditionError(null);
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
  const requiresTargetPanel = effectiveActionType === "moveToPanel" || effectiveActionType === "groupAndMove";

  const handleScopeChange = (nextScope: RuleScope) => {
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

  const handleActionChange = (nextType: RuleActionType) => {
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

  const thresholdValue =
    typeof normalized.minThreshold === "number" ? normalized.minThreshold : defaultMinThreshold || 2;
  const safeThreshold = Number.isFinite(thresholdValue)
    ? Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, Math.trunc(thresholdValue)))
    : defaultMinThreshold || 2;

  const handleStepThreshold = (delta: -1 | 1) => {
    const next = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, safeThreshold + delta));
    if (next === safeThreshold && Number.isFinite(normalized.minThreshold)) return;
    if (isDraft) {
      applyDraft({ minThreshold: next });
      return;
    }
    commitCandidate({ ...normalized, minThreshold: next }, editLabel, ["minThreshold"]);
  };

  let rangeCaption: string | null = null;
  if (effectiveActionType === "group") {
    if (createGroupTabs === false) {
      rangeCaption = "全局已关闭自动建组，将仅生成分类头";
    } else if (crossPanelMerge !== false) {
      rangeCaption = "跨面板合并已开启，将在命中标签最多的面板内建组";
    } else {
      rangeCaption = "按标签所在面板分别建组";
    }
  } else if (effectiveActionType === "groupAndMove" && createGroupTabs === false) {
    rangeCaption = "全局已关闭自动建组，将生成分类头并移至目标面板";
  }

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
    setTestPanelId("");
    setTestContainerId("");
    urlInputRef.current?.focus();
  };

  return (
    <div ref={inspectorRootRef} style={{ display: "flex", flexDirection: "column", gap: "0.75rem", maxWidth: 1120, minWidth: 0 }}>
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

      <div
        ref={conditionsWrapperRef}
        onKeyDown={(e) => {
          if (e.key === "Escape" && pendingFieldEdit) {
            e.preventDefault();
            setPendingFieldEdit(null);
          }
        }}
      >
        <SectionCard
          title="匹配条件"
          icon={<ListFilter size={14} aria-hidden="true" />}
          right={
            <SegmentGroup
              size="sm"
              ariaLabel="条件组合方式"
              value={matchMode}
              onChange={handleMatchModeChange}
              options={MATCH_MODE_OPTIONS}
            />
          }
        >
          {conditions.length === 0 && !pendingCondition ? (
            <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
              未配置任何条件，此规则不会命中任何标签页。
            </span>
          ) : (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {conditions.map((condition, index) => {
                const isPendingTarget = !isDraft && pendingFieldEdit?.index === index;
                const effectiveField: RuleConditionField = isPendingTarget ? pendingFieldEdit.field : condition.field;
                const showDropdown =
                  (effectiveField === "panel" || effectiveField === "container") && condition.operator !== "regex";
                const dropdownValue = isPendingTarget ? TARGET_NONE : condition.value || TARGET_NONE;

                return (
                  <React.Fragment key={`${rule.id}_${condition.id || index}`}>
                    {index > 0 && <ConditionConnectorDivider connector={connector} />}
                    <ConditionRow
                      indexNumber={index + 1}
                      field={effectiveField}
                      operator={condition.operator}
                      value={condition.value || ""}
                      resetKey={rule.id}
                      isNarrowLayout={isNarrowLayout}
                      deleteDisabled={conditions.length <= 1}
                      deleteTitle={conditions.length <= 1 ? "规则至少保留一条条件" : "删除条件"}
                      deleteAriaLabel={`删除条件 ${index + 1}`}
                      fieldAriaLabel={`条件 ${index + 1} 字段`}
                      operatorAriaLabel={`条件 ${index + 1} 操作符`}
                      valueAriaLabel={`条件 ${index + 1} 的值`}
                      targetSelect={
                        showDropdown
                          ? {
                              value: dropdownValue,
                              options: resolveConditionTargetOptions(
                                effectiveField,
                                dropdownValue === TARGET_NONE ? "" : dropdownValue
                              ),
                              pending: isPendingTarget,
                              pendingRef: isPendingTarget ? pendingFieldWrapRef : undefined,
                              onChange: (val) => handleConditionTargetSelect(index, val),
                            }
                          : undefined
                      }
                      onFieldChange={(val) => handleConditionFieldChange(index, val)}
                      onOperatorChange={(val) => handleConditionOperatorChange(index, val)}
                      onValueCommit={(text) => handleConditionValueCommit(index, text)}
                      onValueChangeText={(text) => handleDraftConditionValueInput(index, text)}
                      onDelete={() => handleDeleteCondition(index)}
                    />
                  </React.Fragment>
                );
              })}

              {pendingCondition && (
                <>
                  {conditions.length > 0 && <ConditionConnectorDivider connector={connector} />}
                  <ConditionRow
                    isPending
                    indexNumber={conditions.length + 1}
                    field={pendingCondition.field}
                    operator={pendingCondition.operator}
                    value={pendingCondition.value}
                    resetKey={`${rule.id}_pending`}
                    isNarrowLayout={isNarrowLayout}
                    deleteTitle="取消添加条件"
                    deleteAriaLabel="取消添加条件"
                    fieldAriaLabel="待添加条件字段"
                    operatorAriaLabel="待添加条件操作符"
                    valueAriaLabel="待添加条件的值"
                    targetSelect={
                      (pendingCondition.field === "panel" || pendingCondition.field === "container") &&
                      pendingCondition.operator !== "regex"
                        ? {
                            value: pendingCondition.value || TARGET_NONE,
                            options: resolveConditionTargetOptions(pendingCondition.field, pendingCondition.value),
                            onChange: (val) => {
                              if (val === TARGET_NONE) return;
                              handlePendingConditionCommit(val);
                            },
                          }
                        : undefined
                    }
                    onFieldChange={(val) =>
                      setPendingCondition((prev) => {
                        if (!prev) return prev;
                        const wasTarget = prev.field === "panel" || prev.field === "container";
                        const isTarget = val === "panel" || val === "container";
                        return {
                          ...prev,
                          field: val,
                          value: (wasTarget || isTarget) && prev.field !== val ? "" : prev.value,
                        };
                      })
                    }
                    onOperatorChange={(val) =>
                      setPendingCondition((prev) => (prev ? { ...prev, operator: val } : prev))
                    }
                    onValueCommit={handlePendingConditionCommit}
                    onValueEscape={() => setPendingCondition(null)}
                    onDelete={() => setPendingCondition(null)}
                  />
                </>
              )}
            </div>
          )}
          {conditionError && (
            <span role="alert" style={{ fontSize: "0.7rem", lineHeight: 1.4, color: "var(--danger)" }}>
              {conditionError}
            </span>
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
      </div>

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
        style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minWidth: 0 }}
      >
        <SectionCard title="范围与执行" icon={<ShieldCheck size={14} aria-hidden="true" />}>
          <div className="sr-cq" style={{ display: "flex", flexDirection: "column", gap: "0.78rem", minWidth: 0 }}>
            <div className="sr-range-primary">
              <div style={FIELD_BLOCK_STYLE}>
                <span style={FIELD_LABEL_STYLE}>适用范围</span>
                <SegmentGroup
                  size="sm"
                  fullWidth
                  ariaLabel="适用范围"
                  value={scopeValue}
                  onChange={handleScopeChange}
                  options={SCOPE_OPTIONS}
                />
              </div>

              <div style={FIELD_BLOCK_STYLE}>
                <span style={FIELD_LABEL_STYLE}>执行动作</span>
                <SegmentGroup
                  size="sm"
                  fullWidth
                  ariaLabel="执行动作"
                  value={effectiveActionType}
                  onChange={handleActionChange}
                  options={ACTION_OPTIONS}
                />
              </div>
            </div>

            {(scopeValue !== "all" || requiresTargetPanel || isGrouping || rangeCaption) && (
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  flexWrap: "wrap",
                  gap: "0.65rem 1rem",
                  paddingTop: "0.1rem",
                }}
              >
                {scopeValue !== "all" && (
                  <TargetSelectField
                    label={scopeValue === "container" ? "作用域容器" : "作用域面板"}
                    value={scopeTargetValue}
                    options={scopeTargetOptions}
                    isPending={!isDraft && Boolean(pendingScope)}
                    wrapRef={scopeTargetWrapRef}
                    onChange={handleScopeTargetChange}
                  />
                )}

                {requiresTargetPanel && (
                  <TargetSelectField
                    label="目标面板"
                    value={actionTargetValue}
                    options={actionTargetOptions}
                    isPending={!isDraft && Boolean(pendingAction)}
                    wrapRef={actionTargetWrapRef}
                    onChange={handleActionTargetChange}
                  />
                )}

                {isGrouping && (
                  <div style={FIELD_BLOCK_STYLE}>
                    <span style={FIELD_LABEL_STYLE}>成组阈值</span>
                    <ThresholdStepper
                      ruleId={rule.id}
                      value={thresholdValue}
                      safeValue={safeThreshold}
                      onStep={handleStepThreshold}
                      onCommit={handleThresholdCommit}
                      onChangeValue={handleDraftThresholdInput}
                    />
                  </div>
                )}

                {rangeCaption && (
                  <span
                    style={{
                      ...TINY_MUTED,
                      display: "inline-flex",
                      alignItems: "center",
                      minHeight: 30,
                      lineHeight: 1.45,
                      alignSelf: "flex-end",
                      marginLeft: isNarrowLayout ? undefined : "auto",
                    }}
                  >
                    {rangeCaption}
                  </span>
                )}
              </div>
            )}
          </div>

          {rangeError && (
            <span role="alert" style={{ fontSize: "0.67rem", lineHeight: 1.35, color: "var(--danger)" }}>
              {rangeError}
            </span>
          )}
        </SectionCard>
      </div>

      <div className="sr-cq">
        <div className="sr-inspector-pair">
          {!isDraft && normalized.enabled && shadowedBy.length > 0 && (
            <ShadowedSourcesCard
              shadowedBy={shadowedBy}
              shadowedHits={shadowedHits}
              potentialHits={potentialHits}
              ruleIndexMap={ruleIndexMap}
              isNarrowLayout={isNarrowLayout}
              onPreviewShadowed={() => onPreview("shadowed")}
              onSelectRule={onSelectRule}
              onMoveAbove={onMoveAbove}
            />
          )}

          {isDraft && hasSnapshot && draftShadowedCount > 0 && (
            <SectionCard
              title="抢占明细"
              icon={<TriangleAlert size={14} aria-hidden="true" />}
              iconColor="var(--warning)"
              style={{ borderColor: "var(--warning-border)" }}
            >
              <span style={{ fontSize: "0.75rem", lineHeight: 1.55, color: "var(--text-main)" }}>
                创建后将排在列表末尾，预计有 {draftShadowedCount} 个标签会被现有规则抢占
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
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.72rem", color: "var(--text-muted)" }}>
                <Info size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>载入快照后显示命中示例</span>
              </div>
            ) : sampleTitles.length > 0 ? (
              <>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.28rem" }}>
                  {sampleTitles.map((title, index) => (
                    <li key={`${title}_${index}`}>
                      <SampleHitButton
                        title={title}
                        enabled={Boolean(normalized.enabled)}
                        onClick={() => onPreview("all")}
                      />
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
                    {action.type === "exempt"
                      ? `仅展示前 ${sampleTitles.length} 条，共 ${effectiveHits} 个标签被跳过保护（不建组、不移动）。`
                      : `仅展示前 ${sampleTitles.length} 条，共 ${effectiveHits} 条生效命中。`}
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
        </div>
      </div>

      <section style={{ ...CARD, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
            padding: "0.72rem 1.05rem",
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
            <span style={{ fontSize: "0.82rem", fontWeight: 700, letterSpacing: "0.01em", flexShrink: 0 }}>规则试跑</span>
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
            style={{ padding: "0 1.05rem 0.9rem", display: "flex", flexDirection: "column", gap: "0.58rem" }}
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
            <div style={TESTER_GRID_STYLE}>
              <UnifiedSelect
                value={effectiveTestPanelId || TARGET_NONE}
                onChange={(val) => setTestPanelId(val === TARGET_NONE ? "" : val)}
                options={
                  panelOptions.length > 0
                    ? panelOptions
                    : [{ value: TARGET_NONE, label: "未指定面板" }]
                }
                ariaLabel="测试面板"
                controlWidth="100%"
              />
              <UnifiedSelect
                value={testContainerId || TARGET_NONE}
                onChange={(val) => setTestContainerId(val === TARGET_NONE ? "" : val)}
                options={[
                  { value: TARGET_NONE, label: "未指定容器" },
                  ...containerOptions,
                ]}
                ariaLabel="测试容器"
                controlWidth="100%"
              />
            </div>
            {testerContainerHint && (
              <div
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  fontSize: "0.7rem",
                  color: "var(--warning)",
                  lineHeight: 1.4,
                }}
              >
                <Info size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>{testerContainerHint}</span>
              </div>
            )}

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
                            backgroundColor: "var(--bg-subtle)",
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
                  lineHeight: 1.45,
                }}
              >
                <CircleAlert size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>未命中任何已启用规则</span>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
