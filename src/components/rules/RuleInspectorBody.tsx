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
import { cn } from "@/lib/utils";
import {
  isWholeWordConditionSupported,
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
  '[role="listbox"], [role="option"], [role="menuitem"], [data-slot="select-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"], [data-radix-popper-content-wrapper]';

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

/* Lightweight Tailwind classes aligned with SettingsPage card surface & hairline hierarchy. */
const CARD_CLASS =
  "rounded-[var(--radius-card,10px)] border border-[var(--border-subtle)] bg-card";
const HAIRLINE_CLASS = "border border-[var(--border-subtle)]";
const ELLIPSIS_CLASS = "overflow-hidden text-ellipsis whitespace-nowrap";
const ICON_CENTER_CLASS = "inline-flex shrink-0 items-center justify-center";
const TINY_MUTED_CLASS = "text-[0.68rem] text-muted-foreground";
const TINY_BTN_CLASS =
  "inline-flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] border border-[var(--border-subtle)] bg-card p-0 text-muted-foreground";
const ENABLED_BADGE_CLASS =
  "gap-[0.26rem] border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success)]";
const VALIDATION_NOTICE_CLASS =
  "flex min-w-0 items-start gap-[0.45rem] rounded-[8px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-[0.72rem] py-[0.52rem] text-[0.73rem] leading-[1.45] text-foreground";
const FIELD_BLOCK_CLASS = "flex min-w-0 flex-col gap-[0.35rem]";
const FIELD_LABEL_CLASS = "text-[0.72rem] font-semibold text-muted-foreground";
const CONDITION_ROW_CLASS = "flex min-w-0 items-start gap-2 py-[0.32rem]";
const CONNECTOR_DIVIDER_CLASS = "my-[0.1rem] flex items-center gap-[0.45rem]";
const CONNECTOR_LINE_CLASS = "h-px bg-[var(--border-subtle)]";
const CONNECTOR_PILL_CLASS =
  "shrink-0 rounded-full bg-[var(--bg-subtle)] px-[6px] text-[0.58rem] leading-[1.6] font-bold tracking-[0.06em] text-muted-foreground";
const CONDITION_INDEX_CLASS =
  "mt-[5px] inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] bg-[var(--bg-subtle)] text-[0.64rem] font-bold text-muted-foreground tabular-nums";
const MENU_GROUP_LABEL_CLASS =
  "px-[0.55rem] pt-[0.22rem] pb-[0.14rem] text-[0.62rem] font-bold tracking-[0.04em] text-muted-foreground";
const LINK_BUTTON_CLASS =
  "m-0 cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[0.72rem] font-semibold text-accent-foreground underline underline-offset-2";
const STEPPER_DIVIDER_CLASS = "w-px shrink-0 self-stretch bg-[var(--border-subtle)]";
const TESTER_GRID_CLASS = "grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-[0.45rem]";
const TESTER_INPUT_CLASS = "h-8 bg-card px-[0.65rem] text-[0.75rem]";

interface SectionCardProps {
  title: string;
  icon?: React.ReactNode;
  iconClassName?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

function SectionCard({ title, icon, iconClassName, right, children, className }: SectionCardProps) {
  return (
    <section
      className={cn(
        CARD_CLASS,
        "flex min-w-0 flex-col gap-[0.68rem] px-[1.05rem] py-[0.9rem]",
        className
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex min-w-0 items-center gap-[0.4rem]">
          {icon && (
            <span aria-hidden="true" className={cn(ICON_CENTER_CLASS, iconClassName || "text-[var(--accent)]")}>
              {icon}
            </span>
          )}
          <h3 className="m-0 text-[0.82rem] font-bold tracking-[0.01em]">{title}</h3>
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
          className={cn(
            active ? "font-semibold" : "font-normal",
            itemTone === "warning" && "text-[var(--warning)]"
          )}
        >
          {option.label}
        </span>
        {active && <Check size={12} aria-hidden="true" className="shrink-0 text-accent-foreground" />}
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
          className={cn(
            "inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-[0.28rem] rounded-[7px] border px-[0.56rem] font-[inherit] text-[0.75rem] font-semibold whitespace-nowrap transition-[background-color,border-color] duration-150",
            isWarning
              ? "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]"
              : "border-transparent bg-[var(--bg-subtle)] text-foreground hover:border-border hover:bg-card"
          )}
        >
          <span>{label}</span>
          <ChevronDown size={12} aria-hidden="true" className="shrink-0 opacity-70" />
        </button>
      </Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content className="min-w-[146px]">
          {props.kind === "grouped"
            ? props.groups.map((group, groupIdx) => (
                <Menu.ItemGroup key={group.label}>
                  {groupIdx > 0 && (
                    <Menu.Separator className="mx-1 my-[2px] h-px bg-[var(--border-subtle)]" />
                  )}
                  <Menu.ItemGroupLabel className={MENU_GROUP_LABEL_CLASS}>{group.label}</Menu.ItemGroupLabel>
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
    <div className={CONNECTOR_DIVIDER_CLASS}>
      <span aria-hidden="true" className={cn(CONNECTOR_LINE_CLASS, "w-4")} />
      <span data-condition-connector="" className={CONNECTOR_PILL_CLASS}>
        {connector}
      </span>
      <span aria-hidden="true" className={cn(CONNECTOR_LINE_CLASS, "flex-1")} />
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
  wholeWord?: boolean;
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
  onWholeWordToggle: () => void;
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
  wholeWord,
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
  onWholeWordToggle,
  onValueCommit,
  onValueChangeText,
  onValueEscape,
  onDelete,
}: ConditionRowProps) {
  const showWholeWord = isWholeWordConditionSupported(field, operator);
  const wholeWordButton = showWholeWord ? (
    <button
      type="button"
      aria-pressed={Boolean(wholeWord)}
      aria-label={`条件 ${indexNumber} 整词匹配`}
      title={wholeWord ? "已开启整词匹配（点击关闭）" : "仅匹配完整英文词边界（点击开启）"}
      onMouseDown={isPending ? (e) => e.preventDefault() : undefined}
      onClick={onWholeWordToggle}
      className={cn(
        "h-[26px] shrink-0 cursor-pointer rounded-full border px-[0.48rem] text-[0.68rem] leading-none transition-colors",
        wholeWord
          ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
          : "border-[var(--border-subtle)] bg-transparent text-muted-foreground hover:text-foreground"
      )}
    >
      整词
    </button>
  ) : null;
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
      className={cn(
        "h-[26px] w-[26px] shrink-0 p-0",
        isNarrowLayout ? "ml-auto" : "mt-[2px]",
        isPending || deleteDisabled ? "text-muted-foreground" : "text-[var(--danger)]"
      )}
    >
      {isPending ? <X size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
    </Button>
  );

  return (
    <div className={CONDITION_ROW_CLASS} data-pending-condition={isPending ? "true" : undefined}>
      <span aria-hidden="true" className={CONDITION_INDEX_CLASS}>
        {indexNumber}
      </span>
      <div
        className={cn(
          "flex min-w-0 flex-1 gap-[0.38rem]",
          isNarrowLayout ? "flex-col items-stretch" : "flex-row items-start"
        )}
      >
        <div className="flex shrink-0 items-center gap-[0.35rem]">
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
          {wholeWordButton}
          {isNarrowLayout && removeButton}
        </div>
        {targetSelect ? (
          <span
            ref={targetSelect.pendingRef}
            data-pending-condition-target={targetSelect.pending ? "true" : undefined}
            className="flex min-w-0 flex-auto"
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
            className="h-[30px] px-[0.52rem] py-[0.26rem] font-mono text-[0.74rem]"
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
    <div className="inline-flex flex-col items-start gap-[0.18rem]">
      <div className={cn("sr-stepper", stepError && "!border-[var(--danger)]")}>
        {renderStepButton(controls[0])}
        <span aria-hidden="true" className={STEPPER_DIVIDER_CLASS} />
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
          wrapperClassName="min-w-[46px] flex-none"
          className="h-7 w-12 rounded-none border-0 bg-transparent px-1 text-center text-[0.76rem] font-semibold tabular-nums"
        />
        <span aria-hidden="true" className={STEPPER_DIVIDER_CLASS} />
        {renderStepButton(controls[1])}
      </div>
      {stepError && (
        <span role="alert" className="text-[0.66rem] leading-[1.35] text-[var(--danger)]">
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
    <div className={FIELD_BLOCK_CLASS}>
      <span className={FIELD_LABEL_CLASS}>{label}</span>
      <span
        ref={wrapRef}
        data-pending-target={isPending ? "true" : undefined}
        title={label}
        className="inline-flex min-w-0"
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
      iconClassName="text-[var(--warning)]"
      className="border-[var(--warning-border)]"
      right={
        <div className="inline-flex flex-wrap items-center gap-2">
          <span className={cn(TINY_MUTED_CLASS, "tabular-nums")}>
            被抢占 {shadowedHits} 个
          </span>
          <button
            type="button"
            onClick={onPreviewShadowed}
            title="查看被抢占标签"
            className={LINK_BUTTON_CLASS}
          >
            查看被抢占标签
          </button>
        </div>
      }
    >
      <ul className="m-0 flex list-none flex-col gap-[0.3rem] p-0">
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
              className="flex min-w-0 items-center gap-[0.4rem]"
            >
              <button
                type="button"
                onClick={() => onSelectRule(source.ruleId)}
                title={`选中规则「${source.ruleName}」`}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[6px] border-0 bg-[var(--bg-subtle)] px-[0.56rem] py-[0.38rem] text-left font-[inherit] text-[0.75rem] text-foreground"
              >
                <span
                  aria-hidden="true"
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="shrink-0 text-[0.67rem] font-bold text-muted-foreground tabular-nums">
                  {rank}
                </span>
                <span className={cn(ELLIPSIS_CLASS, "min-w-0 flex-1 font-semibold")}>{source.ruleName}</span>
                {!isNarrowLayout && (
                  <span
                    aria-hidden="true"
                    className="h-[5px] w-11 shrink-0 overflow-hidden rounded-full bg-card"
                  >
                    <span
                      className="block h-full rounded-full bg-[var(--warning)]"
                      style={{ width: `${barPct}%` }}
                    />
                  </span>
                )}
                <span className="shrink-0 text-[0.72rem] font-bold text-[var(--warning)] tabular-nums">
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
                  className="h-7 shrink-0 gap-[0.22rem] px-2"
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
  return (
    <button
      type="button"
      onClick={onClick}
      title="查看全部命中标签"
      className="flex w-full min-w-0 cursor-pointer items-center gap-[0.48rem] rounded-[6px] border-0 bg-[var(--bg-subtle)] px-[0.58rem] py-[0.38rem] text-left font-[inherit] text-[0.73rem] text-foreground transition-[background-color,color] duration-150 hover:bg-accent hover:text-accent-foreground"
    >
      <span
        aria-hidden="true"
        className={cn("h-1 w-1 shrink-0 rounded-full", enabled ? "bg-[var(--accent)]" : "bg-muted-foreground")}
      />
      <span className={cn(ELLIPSIS_CLASS, "min-w-0 flex-1")}>{title}</span>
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
  className?: string;
  wrapperClassName?: string;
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
  className,
  wrapperClassName,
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
    <span className={cn("flex min-w-0 flex-auto flex-col gap-[0.15rem]", wrapperClassName)}>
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
        className={cn(
          "h-[30px] px-[0.55rem] py-[0.28rem] text-[0.76rem]",
          className,
          error && !isExternalError && "border-[var(--danger)]"
        )}
      />
      {error && !isExternalError && (
        <span role="alert" className="text-[0.66rem] leading-[1.35] text-[var(--danger)] wrap-anywhere">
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
  className?: string;
  wrapperClassName?: string;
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
  className,
  wrapperClassName,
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
      className={className}
      wrapperClassName={wrapperClassName}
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
      const nextConditions = conditions.map((condition, i) => {
        if (i !== index) return condition;
        const next: RuleCondition = { ...condition, field };
        if (!isWholeWordConditionSupported(field, next.operator)) delete next.wholeWord;
        return next;
      });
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
      const nextConditions = conditions.map((condition, i) => {
        if (i !== index) return condition;
        const next: RuleCondition = { ...condition, operator };
        if (!isWholeWordConditionSupported(next.field, operator)) delete next.wholeWord;
        return next;
      });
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

  const handleConditionWholeWordToggle = (index: number) => {
    setConditionError(null);
    const current = conditions[index];
    if (!current || !isWholeWordConditionSupported(current.field, current.operator)) return;
    const nextConditions = conditions.map((condition, i) => {
      if (i !== index) return condition;
      const next: RuleCondition = { ...condition };
      if (next.wholeWord) delete next.wholeWord;
      else next.wholeWord = true;
      return next;
    });
    if (isDraft) {
      applyDraft({ conditions: nextConditions });
      return;
    }
    commitCandidate({ ...normalized, conditions: nextConditions }, editLabel, [`conditions[${index}]`]);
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
    <div ref={inspectorRootRef} className="flex max-w-[1120px] min-w-0 flex-col gap-3">
      {!isDraft && liveIssues.length > 0 && (
        <div aria-live="polite" className={VALIDATION_NOTICE_CLASS}>
          <CircleAlert
            size={14}
            aria-hidden="true"
            className="mt-[2px] shrink-0 text-[var(--warning)]"
          />
          <div className="flex min-w-0 flex-col gap-[0.15rem]">
            {liveIssues.map((issue, idx) => (
              <span key={`${issue.path}_${idx}`} className="wrap-anywhere">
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
            <span className="text-[0.76rem] text-muted-foreground">
              未配置任何条件，此规则不会命中任何标签页。
            </span>
          ) : (
            <div className="flex flex-col">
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
                      wholeWord={condition.wholeWord}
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
                      onWholeWordToggle={() => handleConditionWholeWordToggle(index)}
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
                    wholeWord={pendingCondition.wholeWord}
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
                        const next: RuleCondition = {
                          ...prev,
                          field: val,
                          value: (wasTarget || isTarget) && prev.field !== val ? "" : prev.value,
                        };
                        if (!isWholeWordConditionSupported(val, next.operator)) delete next.wholeWord;
                        return next;
                      })
                    }
                    onOperatorChange={(val) =>
                      setPendingCondition((prev) => {
                        if (!prev) return prev;
                        const next: RuleCondition = { ...prev, operator: val };
                        if (!isWholeWordConditionSupported(next.field, val)) delete next.wholeWord;
                        return next;
                      })
                    }
                    onWholeWordToggle={() =>
                      setPendingCondition((prev) => {
                        if (!prev || !isWholeWordConditionSupported(prev.field, prev.operator)) return prev;
                        const next: RuleCondition = { ...prev };
                        if (next.wholeWord) delete next.wholeWord;
                        else next.wholeWord = true;
                        return next;
                      })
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
            <span role="alert" className="text-[0.7rem] leading-[1.4] text-[var(--danger)]">
              {conditionError}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-[0.4rem]">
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
        className="flex min-w-0 flex-col gap-3"
      >
        <SectionCard title="范围与执行" icon={<ShieldCheck size={14} aria-hidden="true" />}>
          <div className="sr-cq flex min-w-0 flex-col gap-[0.78rem]">
            <div className="sr-range-primary">
              <div className={FIELD_BLOCK_CLASS}>
                <span className={FIELD_LABEL_CLASS}>适用范围</span>
                <SegmentGroup
                  size="sm"
                  fullWidth
                  ariaLabel="适用范围"
                  value={scopeValue}
                  onChange={handleScopeChange}
                  options={SCOPE_OPTIONS}
                />
              </div>

              <div className={FIELD_BLOCK_CLASS}>
                <span className={FIELD_LABEL_CLASS}>执行动作</span>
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
              <div className="flex flex-wrap items-start gap-x-4 gap-y-[0.65rem] pt-[0.1rem]">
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
                  <div className={FIELD_BLOCK_CLASS}>
                    <span className={FIELD_LABEL_CLASS}>成组阈值</span>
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
                    className={cn(
                      TINY_MUTED_CLASS,
                      "inline-flex min-h-[30px] items-center self-end leading-[1.45]",
                      !isNarrowLayout && "ml-auto"
                    )}
                  >
                    {rangeCaption}
                  </span>
                )}
              </div>
            )}
          </div>

          {rangeError && (
            <span role="alert" className="text-[0.67rem] leading-[1.35] text-[var(--danger)]">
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
              iconClassName="text-[var(--warning)]"
              className="border-[var(--warning-border)]"
            >
              <span className="text-[0.75rem] leading-[1.55] text-foreground">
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
                  className={LINK_BUTTON_CLASS}
                >
                  查看全部
                </button>
              ) : hasSnapshot && stats ? (
                <span className={TINY_MUTED_CLASS}>来自当前快照</span>
              ) : undefined
            }
          >
            {!hasSnapshot ? (
              <div className="flex items-center gap-[0.4rem] text-[0.72rem] text-muted-foreground">
                <Info size={13} aria-hidden="true" className="shrink-0" />
                <span>载入快照后显示命中示例</span>
              </div>
            ) : sampleTitles.length > 0 ? (
              <>
                <ul className="m-0 flex list-none flex-col gap-[0.28rem] p-0">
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
                  <span className={cn(TINY_MUTED_CLASS, "leading-[1.45]")}>
                    规则已停用；以上为启用后预计可命中的示例。
                  </span>
                )}
                {normalized.enabled && effectiveHits > sampleTitles.length && (
                  <span className={cn(TINY_MUTED_CLASS, "leading-[1.45]")}>
                    {action.type === "exempt"
                      ? `仅展示前 ${sampleTitles.length} 条，共 ${effectiveHits} 个标签被跳过保护（不建组、不移动）。`
                      : `仅展示前 ${sampleTitles.length} 条，共 ${effectiveHits} 条生效命中。`}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[0.74rem] leading-[1.45] text-muted-foreground">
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

      <section className={cn(CARD_CLASS, "overflow-hidden")}>
        <div className="flex items-center justify-between gap-2 px-[1.05rem] py-[0.72rem]">
          <button
            type="button"
            onClick={() => setTesterOpen((open) => !open)}
            aria-expanded={testerOpen}
            aria-controls="rule-tester-panel"
            className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-[0.4rem] border-0 bg-transparent p-0 text-left font-[inherit] text-foreground"
          >
            <span aria-hidden="true" className={cn(ICON_CENTER_CLASS, "text-[var(--accent)]")}>
              {testerOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            </span>
            <span aria-hidden="true" className={cn(ICON_CENTER_CLASS, "text-[var(--accent)]")}>
              <FlaskConical size={14} aria-hidden="true" />
            </span>
            <span className="shrink-0 text-[0.82rem] font-bold tracking-[0.01em]">规则试跑</span>
            <span className={cn(TINY_MUTED_CLASS, ELLIPSIS_CLASS)}>按优先级求值全部已启用规则</span>
          </button>
          {testerOpen && testerHasInput && (
            <button
              type="button"
              onClick={handleClearTester}
              title="清空测试输入"
              aria-label="清空测试输入"
              className={TINY_BTN_CLASS}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>

        {testerOpen && (
          <div
            id="rule-tester-panel"
            className="flex flex-col gap-[0.58rem] px-[1.05rem] pb-[0.9rem]"
          >
            <div className={TESTER_GRID_CLASS}>
              <Input
                ref={urlInputRef}
                type="text"
                size="sm"
                value={testUrl}
                onChange={(e) => setTestUrl(e.target.value)}
                placeholder="粘贴测试 URL，例如 https://github.com/vercel/next.js/issues"
                aria-label="测试 URL"
                className={cn(TESTER_INPUT_CLASS, "text-[0.74rem]")}
              />
              <Input
                type="text"
                size="sm"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="可选：测试标题"
                aria-label="测试标题"
                className={TESTER_INPUT_CLASS}
              />
            </div>
            <div className={TESTER_GRID_CLASS}>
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
                className="flex items-center gap-[0.35rem] text-[0.7rem] leading-[1.4] text-[var(--warning)]"
              >
                <Info size={12} aria-hidden="true" className="shrink-0" />
                <span>{testerContainerHint}</span>
              </div>
            )}

            {!ruleTestResult ? (
              <div className="flex items-center gap-[0.4rem] text-[0.71rem] leading-[1.45] text-muted-foreground">
                <Info size={13} aria-hidden="true" className="shrink-0" />
                <span>输入 URL 或标题后即时试跑；结果按当前优先级显示优先命中的规则。</span>
              </div>
            ) : ruleTestResult.winningRule ? (
              <div className="flex flex-col gap-[0.45rem]">
                <div className="flex flex-wrap items-center gap-[0.35rem]">
                  <Badge variant="subtle" size="sm" className={ENABLED_BADGE_CLASS}>
                    <CheckCircle2 size={11} aria-hidden="true" />
                    优先命中
                  </Badge>
                  <span className="text-[0.78rem] font-semibold text-foreground tabular-nums wrap-anywhere">
                    #{ruleTestResult.winningIndex + 1} {ruleTestResult.winningRule.name}
                  </span>
                  <Badge variant="outline" size="sm" className="text-[0.64rem]">
                    {ACTION_LABELS[ruleTestResult.winningRule.action?.type || "group"]}
                  </Badge>
                  {ruleTestResult.winningRule.id === rule.id && (
                    <Badge variant="subtle" size="sm" className="text-[0.65rem]">
                      当前规则
                    </Badge>
                  )}
                </div>
                {ruleTestResult.matchedRules.length > 1 ? (
                  <div className="flex flex-col gap-1">
                    <span className={TINY_MUTED_CLASS}>
                      同时匹配但被抢占（{ruleTestResult.matchedRules.length - 1} 条）
                    </span>
                    <div className="flex flex-wrap gap-[0.3rem]">
                      {ruleTestResult.matchedRules.slice(1).map((matched) => (
                        <span
                          key={matched.rule.id}
                          className={cn(
                            HAIRLINE_CLASS,
                            "inline-flex max-w-full items-center gap-[0.28rem] rounded-full bg-[var(--bg-subtle)] px-2 py-[1px] text-[0.69rem] leading-[1.5] text-muted-foreground tabular-nums"
                          )}
                        >
                          <span className="shrink-0 font-semibold text-foreground">
                            #{matched.index + 1}
                          </span>
                          <span className={cn(ELLIPSIS_CLASS, "max-w-[180px]")}>{matched.rule.name}</span>
                          <span className="shrink-0 opacity-80">
                            · {ACTION_LABELS[matched.rule.action?.type || "group"]}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <span className="text-[0.68rem] text-muted-foreground">
                    没有其他已启用规则同时匹配此输入。
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-[0.4rem] text-[0.73rem] leading-[1.45] text-muted-foreground">
                <CircleAlert size={13} aria-hidden="true" className="shrink-0" />
                <span>未命中任何已启用规则</span>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
