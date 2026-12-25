"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Inbox,
  ListFilter,
  MoreHorizontal,
  PanelRightOpen,
  Plus,
  Search,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Menu } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { UnifiedSelect, type UnifiedSelectOption } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import {
  formatRuleConditionsCompact,
  getRuleEffectiveHitLabel,
  getRuleEffectiveHitTooltip,
  normalizeRuleToDSL,
  previewRulesOnTabs,
  type RuleEligibilityOptions,
  type RulePreviewStats,
} from "@/services/ruleEngine";
import { validateRules, type RuleValidationContext } from "@/services/ruleValidation";
import {
  RULE_COLOR_SWATCHES,
  cleanRuleForCommit,
  getRuleFieldErrors,
  pickFallbackRuleId,
} from "./ruleCommitActions";
import type { RuleHitFilter } from "./RuleHitHopup";
import { RuleInspectorBody } from "./RuleInspectorBody";
import type {
  CategorizationRule,
  RuleActionType,
  SideberyContainer,
  SideberyPanel,
  SideberyTab,
} from "@/types/sidebery";

const ACTION_LABELS: Record<RuleActionType, string> = {
  group: "建组",
  moveToPanel: "移面板",
  groupAndMove: "建组+移面板",
  exempt: "跳过保护",
};

const ELLIPSIS: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const ICON_CENTER: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};
const TINY_MUTED: React.CSSProperties = { fontSize: "0.67rem", color: "var(--text-muted)" };

const LEFT_HEADER_STYLE: React.CSSProperties = {
  boxSizing: "border-box",
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: "0.42rem",
  padding: "0.58rem 0.65rem 0.6rem 0.75rem",
  backgroundColor: "var(--bg-surface)",
  borderBottomWidth: 1,
  borderBottomStyle: "solid",
  borderBottomColor: "var(--border-subtle)",
};
const LEFT_TITLE_ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.4rem",
  minWidth: 0,
};
const LEFT_SEARCH_ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  minWidth: 0,
};
const RIGHT_HEADER_STYLE: React.CSSProperties = {
  boxSizing: "border-box",
  flexShrink: 0,
  minHeight: 54,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "0.4rem 0.75rem",
  padding: "0.45rem 1.3rem",
  backgroundColor: "var(--bg-surface)",
  borderBottomWidth: 1,
  borderBottomStyle: "solid",
  borderBottomColor: "var(--border-subtle)",
  overflow: "visible",
};
const LEFT_PANE_STYLE: React.CSSProperties = {
  width: "clamp(300px, 31vw, 360px)",
  minWidth: 290,
  flexShrink: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  borderRightWidth: 1,
  borderRightStyle: "solid",
  borderRightColor: "var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
};
const LEFT_PANE_NARROW_STYLE: React.CSSProperties = {
  ...LEFT_PANE_STYLE,
  width: "100%",
  minWidth: 0,
  height: "clamp(200px, 38vh, 340px)",
  borderRightWidth: 0,
  borderBottomWidth: 1,
  borderBottomStyle: "solid",
  borderBottomColor: "var(--border-subtle)",
};
const SCROLL_STYLE: React.CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  overflowX: "hidden",
  overscrollBehavior: "contain",
};
const RIGHT_PANE_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  backgroundColor: "var(--bg-canvas)",
};
const BODY_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.7rem",
  maxWidth: 1120,
};
const DRAFT_FOOTER_STYLE: React.CSSProperties = {
  flexShrink: 0,
  borderTopWidth: 1,
  borderTopStyle: "solid",
  borderTopColor: "var(--border-subtle)",
  backgroundColor: "var(--bg-surface)",
  padding: "0.65rem 1.3rem 0.75rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.5rem",
};
const SEARCH_ICON_STYLE: React.CSSProperties = {
  position: "absolute",
  left: "0.64rem",
  top: "50%",
  transform: "translateY(-50%)",
  color: "var(--text-muted)",
  pointerEvents: "none",
};
const SEARCH_CLEAR_STYLE: React.CSSProperties = {
  position: "absolute",
  right: "0.28rem",
  top: "50%",
  transform: "translateY(-50%)",
  ...ICON_CENTER,
  width: 22,
  height: 22,
  padding: 0,
  border: "none",
  borderRadius: 4,
  backgroundColor: "transparent",
  color: "var(--text-muted)",
  cursor: "pointer",
};
const EMPTY_ART_STYLE: React.CSSProperties = { margin: "0.9rem 0.75rem", minHeight: "220px" };
const DRAFT_BADGE_STYLE: React.CSSProperties = {
  gap: "0.26rem",
  backgroundColor: "var(--accent-subtle)",
  borderColor: "var(--accent-border)",
  color: "var(--accent-text)",
  flexShrink: 0,
};

type StatusFilter = "all" | "enabled" | "disabled" | "conflict" | "zero";

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "enabled", label: "启用" },
  { value: "disabled", label: "停用" },
  { value: "conflict", label: "被抢占" },
  { value: "zero", label: "零命中" },
];

interface NormalizedRuleEntry {
  rawRule: CategorizationRule;
  rule: CategorizationRule;
  originalIndex: number;
}

export interface RulesSplitListProps {
  rules: CategorizationRule[];
  previewStats: Map<string, RulePreviewStats>;
  hasSnapshot: boolean;
  tabs: SideberyTab[];
  panels?: Record<string, SideberyPanel>;
  containers?: Record<string, SideberyContainer>;
  defaultMinThreshold: number;
  validationContext: RuleValidationContext;
  eligibility: RuleEligibilityOptions;
  crossPanelMerge: boolean;
  createGroupTabs: boolean;
  hideDisabled: boolean;
  onlyWithHits: boolean;
  onChangeHideDisabled: (value: boolean) => void;
  onChangeOnlyWithHits: (value: boolean) => void;
  draft: CategorizationRule | null;
  onDraftChange: (draft: CategorizationRule) => void;
  onCreateDraft: () => void;
  onCreateFromDraft: (draft: CategorizationRule) => string | null;
  onMergeDraft: (targetRuleId: string, draft: CategorizationRule) => void;
  onDiscardDraft: () => void;
  onCommitRule: (nextRule: CategorizationRule, label: string) => boolean;
  onToggle: (ruleId: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onDuplicate: (rule: CategorizationRule) => string | void;
  onDelete: (ruleId: string) => void;
  onPreview: (ruleId: string, filter: RuleHitFilter, isDraft?: boolean) => void;
  onJumpToWorkbench: (ruleId: string) => void;
  onSortByHits: () => void;
  onDisableZeroHits: () => void;
  onResetDefaultRules: () => void;
}

function formatScopeLabel(
  rule: CategorizationRule,
  panels?: Record<string, SideberyPanel>,
  containers?: Record<string, SideberyContainer>
): string {
  if (rule.scope === "all") return "全部范围";
  const id = rule.targetScopeId;
  if (rule.scope === "panel") return `面板 · ${(id && panels?.[id]?.name) || id || "未指定"}`;
  return `容器 · ${(id && containers?.[id]?.name) || id || "未指定"}`;
}

function getActionTargetSearchText(rule: CategorizationRule): string {
  return [rule.action?.targetPanelName, rule.action?.targetPanelId, rule.targetScopeId]
    .filter(Boolean)
    .join(" ");
}

function ruleMatchesSearch(
  rule: CategorizationRule,
  query: string,
  panels?: Record<string, SideberyPanel>,
  containers?: Record<string, SideberyContainer>
): boolean {
  if (!query) return true;
  const haystack = [
    rule.name,
    ...formatRuleConditionsCompact(rule),
    ACTION_LABELS[rule.action?.type || "group"],
    formatScopeLabel(rule, panels, containers),
    getActionTargetSearchText(rule),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function EmptyCopy({ title, hint, wide }: { title: string; hint: string; wide?: boolean }) {
  return (
    <span style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.3rem" }}>
      <span>{title}</span>
      <span
        style={{
          fontSize: wide ? "0.76rem" : "0.73rem",
          fontWeight: 400,
          color: "var(--text-muted)",
          lineHeight: 1.5,
          maxWidth: wide ? 330 : undefined,
        }}
      >
        {hint}
      </span>
    </span>
  );
}

interface HitStatButtonProps {
  kind: "effective" | "potential" | "shadowed";
  label: string;
  value: number;
  disabled: boolean;
  tone?: "default" | "accent" | "warning";
  title?: string;
  onClick: () => void;
}

const HIT_STAT_PALETTES: Record<
  NonNullable<HitStatButtonProps["tone"]>,
  { color: string; bg: string; border: string }
> = {
  default: { color: "var(--text-main)", bg: "var(--bg-subtle)", border: "var(--border-subtle)" },
  accent: { color: "var(--accent-text)", bg: "var(--accent-subtle)", border: "var(--accent-border)" },
  warning: { color: "var(--warning)", bg: "var(--warning-subtle)", border: "var(--warning-border)" },
};

function getHitStatPalette(disabled: boolean, tone: NonNullable<HitStatButtonProps["tone"]>, hovered: boolean) {
  if (disabled) return { color: "var(--text-muted)", bg: "var(--bg-subtle)", border: "transparent" };
  if (tone === "default" && hovered) {
    return { color: "var(--text-main)", bg: "var(--bg-card)", border: "var(--border-card)" };
  }
  return HIT_STAT_PALETTES[tone];
}

function HitStatButton({ kind, label, value, disabled, tone = "default", title, onClick }: HitStatButtonProps) {
  const [hovered, setHovered] = useState(false);
  const palette = getHitStatPalette(disabled, tone, hovered);
  return (
    <button
      type="button"
      data-hit-stat={kind}
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-label={`查看${label}命中（${disabled ? "未加载快照" : value}）`}
      title={disabled ? "载入快照后可用" : title || `查看${label}命中标签`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.28rem",
        height: 25,
        padding: "0 0.52rem",
        borderRadius: 9999,
        borderWidth: 1,
        borderStyle: "solid",
        borderColor: palette.border,
        backgroundColor: palette.bg,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        flexShrink: 0,
        whiteSpace: "nowrap",
        transition: "background-color 120ms ease, border-color 120ms ease",
      }}
    >
      <span style={{ fontSize: "0.69rem", fontWeight: 500, color: "var(--text-muted)" }}>{label}</span>
      <span
        style={{
          fontSize: "0.78rem",
          fontWeight: 700,
          fontVariantNumeric: "tabular-nums",
          color: palette.color,
        }}
      >
        {disabled ? "—" : value}
      </span>
    </button>
  );
}

interface RuleListRowProps {
  rule: CategorizationRule;
  originalIndex: number;
  selected: boolean;
  hasSnapshot: boolean;
  effectiveHits: number;
  potentialHits: number;
  shadowedHits: number;
  shadowTooltip?: string;
  dragActive: boolean;
  dragging: boolean;
  dragOver: boolean;
  onSelect: (ruleId: string) => void;
  onDragStart: (originalIndex: number) => void;
  onDragEnd: () => void;
  onDragOverRow: (originalIndex: number) => void;
  onDropRow: (originalIndex: number) => void;
  onMoveByKeyboard: (ruleId: string, direction: -1 | 1) => void;
}

const RuleListRow = React.memo(function RuleListRow({
  rule,
  originalIndex,
  selected,
  hasSnapshot,
  effectiveHits,
  potentialHits,
  shadowedHits,
  shadowTooltip,
  dragActive,
  dragging,
  dragOver,
  onSelect,
  onDragStart,
  onDragEnd,
  onDragOverRow,
  onDropRow,
  onMoveByKeyboard,
}: RuleListRowProps) {
  const [hovered, setHovered] = useState(false);
  const [handleFocused, setHandleFocused] = useState(false);
  const actionType: RuleActionType = rule.action?.type || "group";
  const dotColor = rule.color || "var(--accent)";
  const hasWarning = rule.enabled && shadowedHits > 0;
  const hitLabel = !hasSnapshot
    ? "—"
    : rule.enabled
      ? `${rule.action?.type === "exempt" ? "保护" : "命中"} ${effectiveHits}`
      : `潜在 ${potentialHits}`;
  const hitHighlighted = hasSnapshot && rule.enabled && effectiveHits > 0;
  const warningLabel = shadowTooltip || `被高优先级规则抢占 ${shadowedHits} 个标签`;

  return (
    <div
      data-rule-row={rule.id}
      data-original-index={originalIndex}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDragOver={(e) => {
        if (!dragActive) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        onDragOverRow(originalIndex);
      }}
      onDrop={(e) => {
        if (!dragActive) return;
        e.preventDefault();
        onDropRow(originalIndex);
      }}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "stretch",
        minWidth: 0,
        borderBottomWidth: 1,
        borderBottomStyle: "solid",
        borderBottomColor: "var(--border-subtle)",
        backgroundColor: dragOver
          ? "color-mix(in srgb, var(--accent-subtle) 70%, transparent)"
          : selected
            ? "var(--accent-subtle)"
            : hovered
              ? "var(--bg-subtle)"
              : "transparent",
        boxShadow: dragOver
          ? "inset 0 2px 0 var(--accent-solid)"
          : selected
            ? "inset 3px 0 0 var(--accent-solid)"
            : "inset 3px 0 0 transparent",
        opacity: dragging ? 0.45 : rule.enabled ? 1 : 0.66,
        transition: "background-color 120ms ease, box-shadow 120ms ease, opacity 120ms ease",
      }}
    >
      <button
        type="button"
        data-rule-drag-handle={rule.id}
        draggable
        aria-label={`拖动调整规则「${rule.name || "未命名规则"}」优先级`}
        title="拖动或使用上下方向键调整优先级"
        onClick={(e) => e.stopPropagation()}
        onFocus={() => setHandleFocused(true)}
        onBlur={() => setHandleFocused(false)}
        onDragStart={(e) => {
          e.stopPropagation();
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", rule.id);
          }
          onDragStart(originalIndex);
        }}
        onDragEnd={onDragEnd}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            onMoveByKeyboard(rule.id, -1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            onMoveByKeyboard(rule.id, 1);
          }
        }}
        style={{
          ...ICON_CENTER,
          alignSelf: "center",
          width: 22,
          height: 30,
          marginLeft: "0.22rem",
          padding: 0,
          border: "none",
          borderRadius: 5,
          backgroundColor: "transparent",
          color: "var(--text-muted)",
          opacity: handleFocused || hovered || selected ? 0.85 : 0.28,
          cursor: "grab",
          flexShrink: 0,
          transition: "opacity 120ms ease",
        }}
      >
        <GripVertical size={13} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onSelect(rule.id)}
        aria-pressed={selected}
        title={rule.name}
        style={{
          display: "flex",
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          padding: "0.58rem 0.78rem 0.58rem 0.12rem",
          border: "none",
          backgroundColor: "transparent",
          cursor: "pointer",
          color: "var(--text-main)",
          outline: "none",
        }}
      >
        <span style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", width: "100%", minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              marginTop: "0.35rem",
              borderRadius: "50%",
              flexShrink: 0,
              backgroundColor: rule.enabled ? dotColor : "var(--text-muted)",
              boxShadow: selected && rule.enabled ? `0 0 0 3px color-mix(in srgb, ${dotColor} 18%, transparent)` : "none",
            }}
          />
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.22rem" }}>
            <span style={{ display: "flex", alignItems: "center", gap: "0.35rem", minWidth: 0 }}>
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontWeight: 600,
                  fontSize: "0.82rem",
                  lineHeight: 1.35,
                  ...ELLIPSIS,
                  color: selected ? "var(--accent-text)" : "var(--text-main)",
                }}
              >
                {rule.name || "未命名规则"}
              </span>
              {hasWarning && (
                <span
                  role="img"
                  aria-label={warningLabel}
                  title={warningLabel}
                  style={{ display: "inline-flex", alignItems: "center", gap: 2, flexShrink: 0, color: "var(--warning)" }}
                >
                  <TriangleAlert size={12} aria-hidden="true" />
                  <span style={{ fontSize: "0.64rem", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {shadowedHits}
                  </span>
                </span>
              )}
            </span>
            <span
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.3rem",
                fontSize: "0.67rem",
                color: "var(--text-muted)",
                minWidth: 0,
                lineHeight: 1.3,
              }}
            >
              <span style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>#{originalIndex + 1}</span>
              <span aria-hidden="true" style={{ opacity: 0.55 }}>
                ·
              </span>
              <span style={{ flexShrink: 0 }}>{ACTION_LABELS[actionType]}</span>
              <span aria-hidden="true" style={{ opacity: 0.55 }}>
                ·
              </span>
              <span
                style={{
                  flexShrink: 0,
                  fontVariantNumeric: "tabular-nums",
                  fontWeight: hitHighlighted ? 600 : 500,
                  color: hitHighlighted ? "var(--accent-text)" : "var(--text-muted)",
                }}
              >
                {hitLabel}
              </span>
            </span>
          </span>
        </span>
      </button>
    </div>
  );
});

interface DraftListRowProps {
  draft: CategorizationRule;
  selected: boolean;
  hasSnapshot: boolean;
  potentialHits: number;
  onSelect: (draftId: string) => void;
}

function DraftListRow({ draft, selected, hasSnapshot, potentialHits, onSelect }: DraftListRowProps) {
  const [hovered, setHovered] = useState(false);
  const actionType: RuleActionType = draft.action?.type || "group";
  const dotColor = draft.color || "#3b82f6";
  return (
    <button
      type="button"
      data-draft-row=""
      onClick={() => onSelect(draft.id)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-pressed={selected}
      aria-label={`草稿规则${draft.name ? `「${draft.name}」` : ""}`}
      title={draft.name || "未命名规则"}
      style={{
        position: "sticky",
        top: 0,
        zIndex: 1,
        display: "flex",
        alignItems: "flex-start",
        gap: "0.55rem",
        width: "100%",
        minWidth: 0,
        textAlign: "left",
        padding: "0.56rem 0.8rem 0.56rem 0.9rem",
        border: "none",
        borderBottomWidth: 1,
        borderBottomStyle: "solid",
        borderBottomColor: "var(--border-subtle)",
        backgroundColor: selected
          ? "var(--accent-subtle)"
          : hovered
            ? "var(--bg-subtle)"
            : "var(--bg-surface)",
        boxShadow: selected ? "inset 3px 0 0 var(--accent-solid)" : "inset 3px 0 0 transparent",
        cursor: "pointer",
        color: "var(--text-main)",
        outline: "none",
        transition: "background-color 120ms ease, box-shadow 120ms ease",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 9,
          height: 9,
          marginTop: "0.33rem",
          borderRadius: "50%",
          flexShrink: 0,
          backgroundColor: dotColor,
          boxShadow: selected ? `0 0 0 3px color-mix(in srgb, ${dotColor} 18%, transparent)` : "none",
        }}
      />
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.22rem" }}>
        <span style={{ display: "flex", alignItems: "center", gap: "0.35rem", minWidth: 0 }}>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: 600,
              fontSize: "0.82rem",
              lineHeight: 1.35,
              ...ELLIPSIS,
              color: selected ? "var(--accent-text)" : "var(--text-main)",
            }}
          >
            {draft.name || "未命名规则"}
          </span>
          <Badge variant="subtle" size="sm" style={DRAFT_BADGE_STYLE}>
            草稿
          </Badge>
        </span>
        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.3rem",
            fontSize: "0.67rem",
            color: "var(--text-muted)",
            minWidth: 0,
            lineHeight: 1.3,
          }}
        >
          <span style={{ flexShrink: 0 }}>{ACTION_LABELS[actionType]}</span>
          <span aria-hidden="true" style={{ opacity: 0.55 }}>
            ·
          </span>
          <span style={{ flexShrink: 0 }}>草稿</span>
          {hasSnapshot && (
            <>
              <span aria-hidden="true" style={{ opacity: 0.55 }}>
                ·
              </span>
              <span style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>潜在 {potentialHits}</span>
            </>
          )}
        </span>
      </span>
    </button>
  );
}

/**
 * 双栏主从布局（规则列表 + 规则检查器），对应设置中的 `rulesLayoutMode: "list"`。
 */
export function RulesSplitList({
  rules,
  previewStats,
  hasSnapshot,
  tabs,
  panels,
  containers,
  defaultMinThreshold,
  validationContext,
  eligibility,
  crossPanelMerge,
  createGroupTabs,
  hideDisabled,
  onlyWithHits,
  onChangeHideDisabled,
  onChangeOnlyWithHits,
  draft,
  onDraftChange,
  onCreateDraft,
  onCreateFromDraft,
  onMergeDraft,
  onDiscardDraft,
  onCommitRule,
  onToggle,
  onReorder,
  onDuplicate,
  onDelete,
  onPreview,
  onJumpToWorkbench,
  onSortByHits,
  onDisableZeroHits,
  onResetDefaultRules,
}: RulesSplitListProps) {
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const [ruleSearch, setRuleSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastKnownIndexRef = useRef(0);
  const prevDraftIdRef = useRef<string | null>(draft?.id ?? null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const [nameText, setNameText] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameFocusedRef = useRef(false);
  const skipNameBlurRef = useRef(false);

  const clearFilters = () => {
    setRuleSearch("");
    setStatusFilter("all");
    if (hideDisabled) onChangeHideDisabled(false);
    if (onlyWithHits) onChangeOnlyWithHits(false);
  };

  // 快照缺失、隐藏停用规则等情况下，避免停留在已经无意义的筛选上。
  useEffect(() => {
    if (!hasSnapshot && (statusFilter === "conflict" || statusFilter === "zero")) {
      setStatusFilter("all");
    }
    if (hideDisabled && statusFilter === "disabled") {
      setStatusFilter("all");
    }
  }, [hasSnapshot, hideDisabled, statusFilter]);

  const normalizedRules = useMemo<NormalizedRuleEntry[]>(
    () =>
      (rules || []).map((rawRule, originalIndex) => ({
        rawRule,
        rule: normalizeRuleToDSL(rawRule),
        originalIndex,
      })),
    [rules]
  );

  const normalizedDraft = useMemo(
    () => (draft ? normalizeRuleToDSL(draft) : null),
    [draft]
  );

  const draftStats = useMemo(() => {
    if (!normalizedDraft) return undefined;
    return previewRulesOnTabs(
      tabs,
      [...rules, { ...normalizedDraft, enabled: true }],
      eligibility
    ).get(normalizedDraft.id);
  }, [tabs, rules, normalizedDraft, eligibility]);

  const visibleRules = useMemo(() => {
    const query = ruleSearch.trim().toLowerCase();
    return normalizedRules.filter(({ rule }) => {
      const stats = previewStats.get(rule.id);
      const effectiveHits = stats?.effectiveHits ?? 0;
      const shadowedHits = stats?.shadowedHits ?? 0;
      if (hideDisabled && !rule.enabled) return false;
      if (onlyWithHits && hasSnapshot && effectiveHits === 0) return false;
      if (statusFilter === "enabled" && !rule.enabled) return false;
      if (statusFilter === "disabled" && rule.enabled) return false;
      if (statusFilter === "conflict" && (!hasSnapshot || !rule.enabled || shadowedHits === 0)) return false;
      if (statusFilter === "zero" && (!hasSnapshot || !rule.enabled || effectiveHits !== 0)) return false;
      return ruleMatchesSearch(rule, query, panels, containers);
    });
  }, [normalizedRules, previewStats, statusFilter, ruleSearch, hasSnapshot, hideDisabled, onlyWithHits, panels, containers]);

  // 解析当前选中项：lib 规则 / 草稿 / 无。
  // 选中 id 已不在规则库中（删除、撤销、草稿丢弃）时，按上次所在原始索引回退到相邻规则，
  // 否则回退到默认项（有草稿选草稿，再否则选第一条可见规则）。
  const resolvedSelection = useMemo(() => {
    if (selectedId && draft && selectedId === draft.id) {
      return { kind: "draft" as const, id: draft.id, draftEntry: draft, ruleEntry: null as NormalizedRuleEntry | null };
    }
    if (selectedId) {
      const found = normalizedRules.find((entry) => entry.rule.id === selectedId);
      if (found) {
        return { kind: "rule" as const, id: found.rule.id, draftEntry: null as CategorizationRule | null, ruleEntry: found };
      }
      if (normalizedRules.length > 0) {
        const fallbackId = pickFallbackRuleId(visibleRules, lastKnownIndexRef.current ?? 0);
        const neighbor = fallbackId
          ? visibleRules.find((entry) => entry.rule.id === fallbackId) ?? null
          : null;
        if (neighbor) {
          return { kind: "rule" as const, id: neighbor.rule.id, draftEntry: null as CategorizationRule | null, ruleEntry: neighbor };
        }
      }
      if (draft) {
        return { kind: "draft" as const, id: draft.id, draftEntry: draft, ruleEntry: null as NormalizedRuleEntry | null };
      }
      return { kind: "none" as const, id: null as string | null, draftEntry: null as CategorizationRule | null, ruleEntry: null as NormalizedRuleEntry | null };
    }
    if (draft) {
      return { kind: "draft" as const, id: draft.id, draftEntry: draft, ruleEntry: null as NormalizedRuleEntry | null };
    }
    const firstVisible = visibleRules[0] ?? null;
    if (firstVisible) {
      return { kind: "rule" as const, id: firstVisible.rule.id, draftEntry: null as CategorizationRule | null, ruleEntry: firstVisible };
    }
    return { kind: "none" as const, id: null as string | null, draftEntry: null as CategorizationRule | null, ruleEntry: null as NormalizedRuleEntry | null };
  }, [selectedId, draft, normalizedRules, visibleRules]);

  const selectedRuleEntry = resolvedSelection.ruleEntry;
  const selectedRule = selectedRuleEntry?.rule ?? null;
  const selectedDraft = resolvedSelection.kind === "draft" ? draft : null;
  const selectedRuleIndex = selectedRuleEntry?.originalIndex ?? -1;
  const resolvedId = resolvedSelection.id;

  // 记住选中库规则的最后原始索引，供删除/撤销回退。
  useEffect(() => {
    if (selectedRuleEntry) lastKnownIndexRef.current = selectedRuleEntry.originalIndex;
  }, [selectedRuleEntry]);

  // 选中 id 失效（被删除、撤销或草稿被清除）时同步到回退结果。
  useEffect(() => {
    if (selectedId === null) return;
    if (selectedDraft) return;
    if (selectedRule && selectedRule.id === selectedId) return;
    setSelectedId(resolvedId);
  }, [selectedId, selectedDraft, selectedRule, resolvedId]);

  // 新草稿出现（新建或替换）时选中它。
  useEffect(() => {
    const nextDraftId = draft?.id ?? null;
    if (nextDraftId && nextDraftId !== prevDraftIdRef.current) {
      setSelectedId(nextDraftId);
    }
    prevDraftIdRef.current = nextDraftId;
  }, [draft?.id]);

  // 切换选中项时回到检查器顶部，并重置名称输入与颜色弹层。
  const selectedName = selectedDraft
    ? normalizedDraft?.name ?? ""
    : selectedRule?.name ?? "";
  useEffect(() => {
    setNameText(selectedName);
    setNameError(null);
    setColorOpen(false);
    // 仅在选中项切换时重置，名称实时变化由下方 effect 处理。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedId]);

  useEffect(() => {
    if (!nameFocusedRef.current) setNameText(selectedName);
  }, [selectedName]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [resolvedId]);

  // 草稿变更时重置合并目标。
  useEffect(() => {
    setMergeTargetId("");
  }, [draft?.id]);

  useEffect(() => {
    if (mergeTargetId && !normalizedRules.some((entry) => entry.rule.id === mergeTargetId)) {
      setMergeTargetId("");
    }
  }, [normalizedRules, mergeTargetId]);

  const applyDraftPatch = (patch: Partial<CategorizationRule>) => {
    if (!normalizedDraft) return;
    onDraftChange({ ...normalizedDraft, ...patch, matchDomain: undefined, matchKeyword: undefined });
  };

  const focusHandleById = useCallback((ruleId: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const handles = scrollRef.current?.querySelectorAll<HTMLButtonElement>("[data-rule-drag-handle]");
        if (!handles) return;
        handles.forEach((el) => {
          if (el.dataset.ruleDragHandle === ruleId) el.focus();
        });
      });
    });
  }, []);

  const moveRuleToAdjacentVisible = useCallback(
    (ruleId: string, direction: -1 | 1) => {
      const idx = visibleRules.findIndex((entry) => entry.rule.id === ruleId);
      if (idx < 0) return;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= visibleRules.length) return;
      const fromEntry = visibleRules[idx];
      const toEntry = visibleRules[targetIdx];
      if (fromEntry.originalIndex === toEntry.originalIndex) return;
      onReorder(fromEntry.originalIndex, toEntry.originalIndex);
      focusHandleById(ruleId);
    },
    [visibleRules, onReorder, focusHandleById]
  );

  const draggingIndexRef = useRef<number | null>(null);
  const setDraggingIndexSafe = useCallback((index: number | null) => {
    draggingIndexRef.current = index;
    setDraggingIndex(index);
  }, []);

  const handleRowDragStart = useCallback(
    (originalIndex: number) => {
      setDraggingIndexSafe(originalIndex);
      setDragOverIndex(null);
    },
    [setDraggingIndexSafe]
  );
  const handleRowDragEnd = useCallback(() => {
    setDraggingIndexSafe(null);
    setDragOverIndex(null);
  }, [setDraggingIndexSafe]);
  const handleRowDragOver = useCallback((originalIndex: number) => {
    if (draggingIndexRef.current === null || draggingIndexRef.current === originalIndex) return;
    setDragOverIndex((prev) => (prev === originalIndex ? prev : originalIndex));
  }, []);
  const handleRowDrop = useCallback(
    (originalIndex: number) => {
      const fromIndex = draggingIndexRef.current;
      if (fromIndex !== null && fromIndex !== originalIndex) {
        onReorder(fromIndex, originalIndex);
      }
      setDraggingIndexSafe(null);
      setDragOverIndex(null);
    },
    [onReorder, setDraggingIndexSafe]
  );

  const handleMoveAbove = (targetRuleId: string) => {
    if (!selectedRule || selectedRuleIndex < 0) return;
    const targetIdx = normalizedRules.findIndex((entry) => entry.rule.id === targetRuleId);
    if (targetIdx < 0 || selectedRuleIndex <= targetIdx) return;
    onReorder(selectedRuleIndex, targetIdx);
  };

  // 从检查器中的“抢占明细”等入口选中规则时，清除会隐藏它的筛选。
  const handleSelectRule = (ruleId: string) => {
    setSelectedId(ruleId);
    const entry = normalizedRules.find((item) => item.rule.id === ruleId);
    if (!entry) return;
    const stats = previewStats.get(ruleId);
    const effectiveHits = stats?.effectiveHits ?? 0;
    const shadowedHits = stats?.shadowedHits ?? 0;
    const query = ruleSearch.trim().toLowerCase();

    if (hideDisabled && !entry.rule.enabled) onChangeHideDisabled(false);
    if (onlyWithHits && hasSnapshot && effectiveHits === 0) onChangeOnlyWithHits(false);
    if (statusFilter !== "all") {
      const failsStatusFilter =
        (statusFilter === "enabled" && !entry.rule.enabled) ||
        (statusFilter === "disabled" && entry.rule.enabled) ||
        (statusFilter === "conflict" && (!hasSnapshot || !entry.rule.enabled || shadowedHits === 0)) ||
        (statusFilter === "zero" && (!hasSnapshot || !entry.rule.enabled || effectiveHits !== 0));
      if (failsStatusFilter) setStatusFilter("all");
    }
    if (query && !ruleMatchesSearch(entry.rule, query, panels, containers)) {
      setRuleSearch("");
    }
  };

  const commitName = (): boolean => {
    if (selectedDraft) {
      setNameError(null);
      return true;
    }
    if (!selectedRule) return true;
    const trimmed = nameText.trim();
    const candidate: CategorizationRule = { ...normalizeRuleToDSL(selectedRule), name: trimmed };
    const errs = getRuleFieldErrors(candidate, validationContext, ["name"]);
    if (errs.length > 0) {
      setNameError(errs[0].message);
      return false;
    }
    if (trimmed === (selectedRule.name || "")) {
      setNameError(null);
      setNameText(trimmed);
      return true;
    }
    const ok = onCommitRule(cleanRuleForCommit(candidate), `编辑规则「${selectedRule.name}」`);
    if (!ok) {
      setNameError("规则未更改");
      return false;
    }
    setNameError(null);
    setNameText(trimmed);
    return true;
  };

  const commitColor = (color: string) => {
    setColorOpen(false);
    if (selectedDraft) {
      applyDraftPatch({ color });
      return;
    }
    if (!selectedRule) return;
    if ((selectedRule.color || "") === color) return;
    const candidate: CategorizationRule = { ...normalizeRuleToDSL(selectedRule), color };
    onCommitRule(cleanRuleForCommit(candidate), `编辑规则「${selectedRule.name}」`);
  };

  const cleanedDraft = useMemo(
    () => (normalizedDraft ? cleanRuleForCommit({ ...normalizedDraft, enabled: true }) : null),
    [normalizedDraft]
  );

  const draftValidation = useMemo(
    () => (cleanedDraft ? validateRules([cleanedDraft], validationContext) : null),
    [cleanedDraft, validationContext]
  );

  const draftErrors = useMemo(
    () => (draftValidation?.issues ?? []).filter((issue) => issue.severity === "error"),
    [draftValidation]
  );

  const draftErrorMessages = useMemo(
    () => Array.from(new Set(draftErrors.map((issue) => issue.message))),
    [draftErrors]
  );

  // 合并只要求至少一条有效条件（即没有 rules[0].conditions 错误），不因某条空条件阻断。
  const draftConditionError = useMemo(
    () =>
      draftErrors.some((issue) => issue.path === "rules[0].conditions"),
    [draftErrors]
  );

  const canCreateDraft = Boolean(selectedDraft && cleanedDraft && draftErrors.length === 0);
  const canMergeDraft = Boolean(selectedDraft && cleanedDraft && !draftConditionError && mergeTargetId);

  const handleCreateFromDraft = () => {
    if (!selectedDraft || !cleanedDraft || !canCreateDraft) return;
    const newId = onCreateFromDraft(cleanedDraft);
    if (newId) {
      setSelectedId(newId);
      setMergeTargetId("");
    }
  };

  const handleMergeDraft = () => {
    if (!selectedDraft || !cleanedDraft || !canMergeDraft) return;
    const targetId = mergeTargetId;
    onMergeDraft(targetId, cleanedDraft);
    setSelectedId(targetId);
    setMergeTargetId("");
  };

  const handleDiscardDraft = () => {
    // 合并目标由 draft.id 变化时的 effect 重置；取消确认时保留当前选择。
    onDiscardDraft();
  };

  const mergeOptions = useMemo<UnifiedSelectOption[]>(
    () =>
      normalizedRules.map((entry) => ({
        label: entry.rule.name || "未命名规则",
        value: entry.rule.id,
      })),
    [normalizedRules]
  );

  const activeFilterCount =
    (statusFilter !== "all" ? 1 : 0) + (hideDisabled ? 1 : 0) + (onlyWithHits ? 1 : 0);

  const filterDisabled = (value: StatusFilter): boolean => {
    if (value === "conflict" || value === "zero") return !hasSnapshot;
    if (value === "disabled") return hideDisabled;
    return false;
  };

  const selectedStats = selectedRule ? previewStats.get(selectedRule.id) : undefined;
  const effectiveHits = selectedStats?.effectiveHits ?? 0;
  const potentialHits = selectedStats?.potentialHits ?? 0;
  const shadowedHits = selectedStats?.shadowedHits ?? 0;
  const draftPotentialHits = draftStats?.potentialHits ?? 0;
  const selectedColor = selectedDraft
    ? normalizedDraft?.color || "#3b82f6"
    : selectedRule?.color || "var(--accent)";
  const inspectorRule: CategorizationRule | null = selectedDraft ? normalizedDraft : selectedRule;

  const emptyFilteredHint =
    hideDisabled || onlyWithHits
      ? "尝试调整搜索关键词、状态筛选或规则显示设置。"
      : "尝试调整搜索关键词或状态筛选。";

  return (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: "var(--text-main)",
        backgroundColor: "var(--bg-canvas)",
      }}
    >
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: isNarrow ? "column" : "row",
          overflow: "hidden",
        }}
      >
        <aside aria-label="规则列表" style={isNarrow ? LEFT_PANE_NARROW_STYLE : LEFT_PANE_STYLE}>
          {/* 左头部：标题 + 计数 + 批量菜单 + 搜索筛选 */}
          <header data-left-header="" style={LEFT_HEADER_STYLE}>
            <div style={LEFT_TITLE_ROW_STYLE}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 700, letterSpacing: "0.01em", flexShrink: 0 }}>
                  规则列表
                </span>
                <span
                  title={`显示 ${visibleRules.length} 条，共 ${normalizedRules.length} 条`}
                  style={{
                    ...TINY_MUTED,
                    fontSize: "0.69rem",
                    fontVariantNumeric: "tabular-nums",
                    ...ELLIPSIS,
                  }}
                >
                  {visibleRules.length}/{normalizedRules.length}
                </span>
              </div>
              <Menu.Root
                positioning={{ placement: "bottom-end", gutter: 6 }}
                onSelect={({ value }) => {
                  if (value === "sort") onSortByHits();
                  else if (value === "disable") onDisableZeroHits();
                  else if (value === "reset") onResetDefaultRules();
                }}
              >
                <Menu.Trigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label="规则列表批量操作"
                    title="规则列表批量操作"
                    style={{ width: 28, height: 28, padding: 0, flexShrink: 0 }}
                  >
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </Button>
                </Menu.Trigger>
                <Menu.Positioner>
                  <Menu.Content>
                    <Menu.Item value="sort" disabled={!hasSnapshot}>
                      <span>按命中数排序</span>
                    </Menu.Item>
                    <Menu.Item value="disable" disabled={!hasSnapshot}>
                      <span>停用零匹配规则</span>
                    </Menu.Item>
                    <Menu.Item value="reset" disabled={!hasSnapshot}>
                      <span>恢复默认规则</span>
                    </Menu.Item>
                  </Menu.Content>
                </Menu.Positioner>
              </Menu.Root>
            </div>

            <div style={LEFT_SEARCH_ROW_STYLE}>
              <div style={{ position: "relative", flex: 1, minWidth: 0, display: "flex" }}>
                <Search size={13} aria-hidden="true" style={SEARCH_ICON_STYLE} />
                <Input
                  ref={searchInputRef}
                  type="text"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="搜索名称、条件值或目标..."
                  aria-label="搜索规则名称、条件值或目标"
                  style={{
                    height: 30,
                    fontSize: "0.75rem",
                    paddingLeft: "1.85rem",
                    paddingRight: ruleSearch ? "1.85rem" : "0.6rem",
                  }}
                />
                {ruleSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setRuleSearch("");
                      searchInputRef.current?.focus();
                    }}
                    title="清空搜索"
                    aria-label="清空搜索"
                    style={SEARCH_CLEAR_STYLE}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </div>
              <Popover.Root
                open={filterOpen}
                onOpenChange={(d) => setFilterOpen(d.open)}
                positioning={{ placement: "bottom-start", gutter: 6 }}
                lazyMount
                unmountOnExit
              >
                <Popover.Trigger asChild>
                  <Button
                    type="button"
                    variant={activeFilterCount > 0 ? "subtle" : "outline"}
                    size="xs"
                    aria-label="筛选规则"
                    title="筛选规则"
                    style={{ height: 30, padding: "0 0.55rem", gap: "0.3rem", flexShrink: 0 }}
                  >
                    <ListFilter size={13} aria-hidden="true" />
                    <span>筛选</span>
                    {activeFilterCount > 0 && (
                      <Badge
                        variant="solid"
                        size="sm"
                        style={{
                          padding: "0 0.3rem",
                          minWidth: 16,
                          height: 16,
                          justifyContent: "center",
                          fontSize: "0.6rem",
                          lineHeight: 1,
                        }}
                      >
                        {activeFilterCount}
                      </Badge>
                    )}
                  </Button>
                </Popover.Trigger>
                <Popover.Positioner>
                  <Popover.Content style={{ padding: "0.7rem", width: 234 }}>
                    <div data-filter-popover="" style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                        <span style={{ fontSize: "0.68rem", fontWeight: 600, color: "var(--text-muted)" }}>
                          状态
                        </span>
                        <div
                          role="radiogroup"
                          aria-label="按状态筛选规则"
                          style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}
                        >
                          {STATUS_OPTIONS.map((option) => {
                            const active = statusFilter === option.value;
                            const disabled = filterDisabled(option.value);
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                disabled={disabled}
                                onClick={() => setStatusFilter(option.value)}
                                style={{
                                  padding: "3px 9px",
                                  borderRadius: 9999,
                                  fontSize: "0.72rem",
                                  fontWeight: active ? 600 : 500,
                                  cursor: disabled ? "not-allowed" : "pointer",
                                  opacity: disabled ? 0.5 : 1,
                                  borderWidth: 1,
                                  borderStyle: "solid",
                                  borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                                  backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
                                  color: active ? "var(--accent-text)" : "var(--text-main)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                        <SwitchRow
                          variant="inline"
                          fontSize="0.75rem"
                          label="隐藏已停用"
                          checked={hideDisabled}
                          onChange={onChangeHideDisabled}
                        />
                        <SwitchRow
                          variant="inline"
                          fontSize="0.75rem"
                          label="只看有命中"
                          checked={onlyWithHits}
                          onChange={onChangeOnlyWithHits}
                        />
                      </div>
                    </div>
                  </Popover.Content>
                </Popover.Positioner>
              </Popover.Root>
            </div>
          </header>

          {/* 左列表滚动区：草稿行置顶 + 规则行 */}
          <div ref={scrollRef} style={{ ...SCROLL_STYLE, paddingBottom: "2.5rem" }}>
            {draft && (
              <DraftListRow
                draft={normalizedDraft ?? draft}
                selected={Boolean(selectedDraft)}
                hasSnapshot={hasSnapshot}
                potentialHits={draftPotentialHits}
                onSelect={setSelectedId}
              />
            )}

            {normalizedRules.length === 0 && !draft ? (
              <EmptyState
                bordered
                icon={<Inbox size={24} aria-hidden="true" />}
                style={EMPTY_ART_STYLE}
                title={<EmptyCopy title="还没有分类规则" hint="新建第一条规则后，即可检查条件、命中与抢占情况。" />}
                action={
                  <Button type="button" variant="solid" size="xs" onClick={onCreateDraft}>
                    <Plus size={12} aria-hidden="true" />
                    <span>添加规则</span>
                  </Button>
                }
              />
            ) : normalizedRules.length > 0 && visibleRules.length === 0 ? (
              <EmptyState
                bordered
                icon={<Search size={24} aria-hidden="true" />}
                style={EMPTY_ART_STYLE}
                title={<EmptyCopy title="没有符合条件的规则" hint={emptyFilteredHint} />}
                action={
                  <Button type="button" variant="outline" size="xs" onClick={clearFilters}>
                    <X size={12} aria-hidden="true" />
                    <span>清除筛选</span>
                  </Button>
                }
              />
            ) : (
              visibleRules.map((entry) => {
                const stats = previewStats.get(entry.rule.id);
                const rowShadowedHits = stats?.shadowedHits ?? 0;
                const shadowTooltip =
                  stats?.shadowedBy && stats.shadowedBy.length > 0
                    ? `被更高优先级规则抢占 ${rowShadowedHits} 个标签：${stats.shadowedBy
                        .map((source) => `${source.ruleName} (${source.count})`)
                        .join("、")}`
                    : undefined;
                return (
                  <RuleListRow
                    key={entry.rule.id}
                    rule={entry.rule}
                    originalIndex={entry.originalIndex}
                    selected={selectedRuleEntry?.rule.id === entry.rule.id}
                    hasSnapshot={hasSnapshot}
                    effectiveHits={stats?.effectiveHits ?? 0}
                    potentialHits={stats?.potentialHits ?? 0}
                    shadowedHits={rowShadowedHits}
                    shadowTooltip={shadowTooltip}
                    dragActive={draggingIndex !== null}
                    dragging={draggingIndex === entry.originalIndex}
                    dragOver={dragOverIndex === entry.originalIndex && draggingIndex !== entry.originalIndex}
                    onSelect={setSelectedId}
                    onDragStart={handleRowDragStart}
                    onDragEnd={handleRowDragEnd}
                    onDragOverRow={handleRowDragOver}
                    onDropRow={handleRowDrop}
                    onMoveByKeyboard={moveRuleToAdjacentVisible}
                  />
                );
              })
            )}
          </div>
        </aside>

        <section aria-label="规则检查器" style={RIGHT_PANE_STYLE}>
          {/* 右统一顶栏：颜色 + 名称 + 命中胶囊 + 启用/草稿 + 操作菜单 */}
          <div
            data-right-header=""
            style={{
              ...RIGHT_HEADER_STYLE,
              padding: isNarrow ? "0.45rem 0.75rem" : RIGHT_HEADER_STYLE.padding,
              ...(nameError ? { zIndex: 3 } : null),
            }}
          >
            {inspectorRule && (selectedDraft || selectedRule) && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    flex: "1 1 220px",
                    minWidth: 0,
                  }}
                >
                  <Popover.Root
                    open={colorOpen}
                    onOpenChange={(d) => setColorOpen(d.open)}
                    positioning={{ placement: "bottom-start", gutter: 6 }}
                    lazyMount
                    unmountOnExit
                  >
                    <Popover.Trigger asChild>
                      <button
                        type="button"
                        aria-label={`选择规则颜色（当前 ${selectedColor}）`}
                        title="规则颜色"
                        style={{
                          ...ICON_CENTER,
                          width: 24,
                          height: 28,
                          padding: 0,
                          border: "none",
                          borderRadius: 6,
                          backgroundColor: "transparent",
                          cursor: "pointer",
                          flexShrink: 0,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: 13,
                            height: 13,
                            borderRadius: "50%",
                            backgroundColor: selectedColor,
                            boxShadow: `0 0 0 3px color-mix(in srgb, ${selectedColor} 16%, transparent)`,
                          }}
                        />
                      </button>
                    </Popover.Trigger>
                    <Popover.Positioner>
                      <Popover.Content style={{ padding: "0.55rem" }}>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(3, 24px)",
                            gap: "0.35rem",
                          }}
                        >
                          {RULE_COLOR_SWATCHES.map((color) => {
                            const active = selectedColor === color;
                            return (
                              <button
                                key={color}
                                type="button"
                                aria-label={`颜色 ${color}`}
                                title={color}
                                aria-pressed={active}
                                onClick={() => commitColor(color)}
                                style={{
                                  width: 24,
                                  height: 24,
                                  padding: 0,
                                  borderRadius: "50%",
                                  backgroundColor: color,
                                  borderWidth: 2,
                                  borderStyle: "solid",
                                  borderColor: active ? "var(--text-main)" : "transparent",
                                  cursor: "pointer",
                                }}
                              />
                            );
                          })}
                        </div>
                      </Popover.Content>
                    </Popover.Positioner>
                  </Popover.Root>

                  <div
                    style={{
                      position: "relative",
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    <Input
                      ref={nameInputRef}
                      type="text"
                      value={nameText}
                      onChange={(e) => {
                        const value = e.target.value;
                        setNameText(value);
                        if (selectedDraft) {
                          setNameError(null);
                          applyDraftPatch({ name: value });
                        } else if (nameError) {
                          setNameError(null);
                        }
                      }}
                      onFocus={() => {
                        nameFocusedRef.current = true;
                      }}
                      onBlur={() => {
                        nameFocusedRef.current = false;
                        if (skipNameBlurRef.current) {
                          skipNameBlurRef.current = false;
                          return;
                        }
                        commitName();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitName();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          skipNameBlurRef.current = true;
                          setNameText(selectedName);
                          setNameError(null);
                          e.currentTarget.blur();
                        }
                      }}
                      placeholder={selectedDraft ? "未命名规则" : "请输入规则名称"}
                      aria-label="规则名称"
                      aria-invalid={Boolean(nameError)}
                      title="规则名称"
                      style={{
                        height: 30,
                        fontSize: "0.96rem",
                        fontWeight: 700,
                        letterSpacing: "-0.01em",
                        padding: "0 0.45rem",
                        backgroundColor: "transparent",
                        borderColor: nameError ? "var(--danger-border)" : "transparent",
                        color: selectedRule && !selectedRule.enabled ? "var(--text-muted)" : "var(--text-main)",
                      }}
                    />
                    {nameError && (
                      <span
                        role="alert"
                        style={{
                          position: "absolute",
                          top: "100%",
                          left: 0,
                          marginTop: 4,
                          zIndex: 30,
                          padding: "2px 7px",
                          borderRadius: 5,
                          borderWidth: 1,
                          borderStyle: "solid",
                          borderColor: "var(--danger-border)",
                          backgroundColor: "var(--danger-subtle)",
                          color: "var(--danger)",
                          fontSize: "0.68rem",
                          lineHeight: 1.4,
                          whiteSpace: "nowrap",
                          pointerEvents: "none",
                        }}
                      >
                        {nameError}
                      </span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.4rem",
                    flexWrap: "wrap",
                    flexShrink: 0,
                  }}
                >
                  <div
                    data-hit-stats=""
                    style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap" }}
                  >
                    {selectedDraft ? (
                      <HitStatButton
                        kind="potential"
                        label="潜在"
                        value={draftPotentialHits}
                        disabled={!hasSnapshot}
                        onClick={() => onPreview(selectedDraft.id, "all", true)}
                      />
                    ) : selectedRule ? (
                      <>
                        <HitStatButton
                          kind="effective"
                          label={getRuleEffectiveHitLabel(selectedRule)}
                          value={effectiveHits}
                          disabled={!hasSnapshot}
                          tone={selectedRule.enabled && effectiveHits > 0 ? "accent" : "default"}
                          title={getRuleEffectiveHitTooltip(selectedRule)}
                          onClick={() => onPreview(selectedRule.id, "effective")}
                        />
                        <HitStatButton
                          kind="potential"
                          label="潜在"
                          value={potentialHits}
                          disabled={!hasSnapshot}
                          onClick={() => onPreview(selectedRule.id, "all")}
                        />
                        <HitStatButton
                          kind="shadowed"
                          label="被抢占"
                          value={shadowedHits}
                          disabled={!hasSnapshot}
                          tone={selectedRule.enabled && shadowedHits > 0 ? "warning" : "default"}
                          onClick={() => onPreview(selectedRule.id, "shadowed")}
                        />
                      </>
                    ) : null}
                  </div>

                  <span
                    aria-hidden="true"
                    style={{ width: 1, height: 15, backgroundColor: "var(--border-subtle)", flexShrink: 0 }}
                  />

                  {selectedDraft ? (
                    <Badge variant="subtle" size="sm" style={{ ...DRAFT_BADGE_STYLE, flexShrink: 0 }}>
                      草稿
                    </Badge>
                  ) : selectedRule ? (
                    <span
                      title={selectedRule.enabled ? "停用规则" : "启用规则"}
                      style={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}
                    >
                      <SwitchRow
                        variant="inline"
                        fontSize="0.72rem"
                        label="启用"
                        checked={selectedRule.enabled}
                        onChange={() => onToggle(selectedRule.id)}
                        style={{ padding: 0 }}
                      />
                    </span>
                  ) : null}

                  {selectedRule && (
                    <Menu.Root
                      positioning={{ placement: "bottom-end", gutter: 6 }}
                      onSelect={({ value }) => {
                        if (value === "duplicate") {
                          const result = onDuplicate(selectedRule);
                          if (typeof result === "string") setSelectedId(result);
                        } else if (value === "up") {
                          if (selectedRuleIndex > 0) onReorder(selectedRuleIndex, selectedRuleIndex - 1);
                        } else if (value === "down") {
                          if (selectedRuleIndex >= 0 && selectedRuleIndex < normalizedRules.length - 1) {
                            onReorder(selectedRuleIndex, selectedRuleIndex + 1);
                          }
                        } else if (value === "delete") {
                          onDelete(selectedRule.id);
                        }
                      }}
                    >
                      <Menu.Trigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          aria-label="规则操作"
                          title="规则操作"
                          style={{ width: 28, height: 28, padding: 0, flexShrink: 0 }}
                        >
                          <MoreHorizontal size={16} aria-hidden="true" />
                        </Button>
                      </Menu.Trigger>
                      <Menu.Positioner>
                        <Menu.Content>
                          <Menu.Item value="duplicate">
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                              <Copy size={12} aria-hidden="true" />
                              <span>复制</span>
                            </span>
                          </Menu.Item>
                          <Menu.Item value="up" disabled={selectedRuleIndex <= 0}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                              <ArrowUp size={12} aria-hidden="true" />
                              <span>上移</span>
                            </span>
                          </Menu.Item>
                          <Menu.Item
                            value="down"
                            disabled={selectedRuleIndex < 0 || selectedRuleIndex >= normalizedRules.length - 1}
                          >
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                              <ArrowDown size={12} aria-hidden="true" />
                              <span>下移</span>
                            </span>
                          </Menu.Item>
                          <Menu.Item value="delete">
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", color: "var(--danger)" }}>
                              <Trash2 size={12} aria-hidden="true" />
                              <span>删除</span>
                            </span>
                          </Menu.Item>
                        </Menu.Content>
                      </Menu.Positioner>
                    </Menu.Root>
                  )}
                </div>
              </>
            )}
          </div>

          {inspectorRule && (selectedDraft || selectedRule) ? (
            <>
              <div
                ref={bodyRef}
                style={{
                  ...SCROLL_STYLE,
                  padding: isNarrow ? "0.8rem 0.75rem 1.2rem" : "0.95rem 1.3rem 1.4rem",
                }}
              >
                <div style={BODY_STACK_STYLE}>
                  <RuleInspectorBody
                    rule={inspectorRule}
                    stats={selectedDraft ? draftStats : selectedStats}
                    hasSnapshot={hasSnapshot}
                    panels={panels}
                    containers={containers}
                    defaultMinThreshold={defaultMinThreshold}
                    validationContext={validationContext}
                    rules={rules}
                    isDraft={Boolean(selectedDraft)}
                    draftShadowedCount={draftStats?.shadowedHits ?? 0}
                    crossPanelMerge={crossPanelMerge}
                    createGroupTabs={createGroupTabs}
                    onDraftChange={onDraftChange}
                    onCommitRule={onCommitRule}
                    onPreview={(filter) => {
                      if (selectedDraft) onPreview(selectedDraft.id, filter, true);
                      else if (selectedRule) onPreview(selectedRule.id, filter);
                    }}
                    onSelectRule={handleSelectRule}
                    onMoveAbove={selectedRule ? handleMoveAbove : undefined}
                    onJumpToWorkbench={onJumpToWorkbench}
                  />
                </div>
              </div>

              {selectedDraft && (
                <footer
                  data-draft-footer=""
                  style={{
                    ...DRAFT_FOOTER_STYLE,
                    padding: isNarrow ? "0.65rem 0.75rem 0.75rem" : DRAFT_FOOTER_STYLE.padding,
                  }}
                >
                  <div
                    aria-live="polite"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.15rem",
                      fontSize: "0.7rem",
                      lineHeight: 1.4,
                      color: "var(--danger)",
                      minWidth: 0,
                    }}
                  >
                    {draftErrorMessages.map((message) => (
                      <span key={message} title={message} style={{ overflowWrap: "anywhere" }}>
                        {message}
                      </span>
                    ))}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.45rem" }}>
                    <Button
                      type="button"
                      variant="solid"
                      size="sm"
                      disabled={!canCreateDraft}
                      onClick={handleCreateFromDraft}
                      title={canCreateDraft ? "创建规则" : "请先修正草稿中的错误"}
                    >
                      创建规则
                    </Button>

                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", minWidth: 0 }}>
                      <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                        合并到现有规则
                      </span>
                      <div style={{ width: 170, maxWidth: "100%" }}>
                        <UnifiedSelect
                          value={mergeTargetId}
                          options={mergeOptions}
                          onChange={setMergeTargetId}
                          placeholder="选择现有规则"
                          disabled={mergeOptions.length === 0}
                          controlWidth="170px"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canMergeDraft}
                        onClick={handleMergeDraft}
                        title={!mergeTargetId ? "请选择要合并到的规则" : "将草稿条件合并到所选规则"}
                      >
                        合并
                      </Button>
                    </span>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleDiscardDraft}
                      title="放弃草稿"
                      style={{ marginLeft: "auto", color: "var(--danger)" }}
                    >
                      放弃草稿
                    </Button>
                  </div>
                </footer>
              )}
            </>
          ) : (
            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "1.5rem",
              }}
            >
              <EmptyState
                icon={<PanelRightOpen size={28} aria-hidden="true" />}
                title={
                  normalizedRules.length === 0 && !draft ? (
                    <EmptyCopy
                      wide
                      title="检查器等待第一条规则"
                      hint="从左侧新建或导入规则后，这里会显示完整条件、命中统计与实时试跑。"
                    />
                  ) : (
                    <EmptyCopy
                      wide
                      title="没有可查看的规则"
                      hint="在左侧调整搜索或状态筛选，选中一条规则后查看详情。"
                    />
                  )
                }
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
