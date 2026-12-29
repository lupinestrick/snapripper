"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  CategorizationRule,
  RuleActionType,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
  RuleMatchMode,
  RuleScope,
  SideberyTab,
} from "@/types/sidebery";
import { compileRule, isTabEligibleForRules, isWholeWordConditionSupported, matchTabWithCompiledRule, normalizeRuleToDSL } from "@/services/ruleEngine";
import { validateRules, type RuleValidationContext, type RuleValidationIssue } from "@/services/ruleValidation";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { TARGET_NONE, buildConditionTargetOptions, isRuleEditorDirty } from "./ruleCommitActions";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Input } from "@/components/ui/input";
import { UnifiedSelect, type UnifiedSelectOption } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { X, Plus, Trash2, Check, Eye, Copy, GitMerge } from "lucide-react";

interface RuleEditorModalProps {
  isOpen: boolean;
  initialRule: Omit<CategorizationRule, "id"> | CategorizationRule | null;
  isNew: boolean;
  panels: Record<string, any>;
  containers: Record<string, any>;
  snapshotTabs: SideberyTab[];
  validationContext?: RuleValidationContext;
  existingRules?: CategorizationRule[];
  onClose: () => void;
  onSave: (rule: Omit<CategorizationRule, "id"> | CategorizationRule) => void;
  onMergeIntoExisting?: (targetRuleId: string, incoming: Omit<CategorizationRule, "id">) => void;
}

const COLOR_SWATCHES = [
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

function createEmptyCondition(): RuleCondition {
  return {
    id: `cond_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    field: "domain",
    operator: "contains",
    value: "",
  };
}

export function RuleEditorModal({
  isOpen,
  initialRule,
  isNew,
  panels,
  containers,
  snapshotTabs,
  validationContext,
  existingRules,
  onClose,
  onSave,
  onMergeIntoExisting,
}: RuleEditorModalProps) {
  const [validationIssues, setValidationIssues] = useState<RuleValidationIssue[]>([]);
  const [draft, setDraft] = useState<CategorizationRule | null>(null);
  const [showAllMatchesModal, setShowAllMatchesModal] = useState(false);
  const [matchSearch, setMatchSearch] = useState("");
  const [mergeTargetId, setMergeTargetId] = useState<string>("");
  const [isNarrowLayout, setIsNarrowLayout] = useState(false);
  const confirmingCloseRef = useRef(false);

  // Narrow stacked condition rows: field/operator on one row, full-width value below,
  // matching RuleInspectorBody's breakpoint so the value input is never squeezed.
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 560px)");
    const sync = () => setIsNarrowLayout(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!isOpen || !initialRule) return;
    const base: CategorizationRule = {
      id: "id" in initialRule ? initialRule.id : `draft_${Date.now()}`,
      ...initialRule,
    };
    const normalized = normalizeRuleToDSL(base);
    if (!normalized.conditions || normalized.conditions.length === 0) {
      normalized.conditions = [createEmptyCondition()];
    }
    setDraft(normalized);
    setValidationIssues([]);
    setMergeTargetId("");
  }, [isOpen, initialRule]);

  // Compile once per matching-relevant draft change; non-matching fields (name, colour) do not rescan.
  const compiledLiveRule = useMemo(
    () => (draft ? compileRule(draft, { forceEnabled: true }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      draft?.conditions,
      draft?.matchMode,
      draft?.scope,
      draft?.targetScopeId,
      draft?.matchDomain,
      draft?.matchKeyword,
    ]
  );

  const liveMatches = useMemo(() => {
    if (!compiledLiveRule || snapshotTabs.length === 0) return [];
    return snapshotTabs.filter(
      (t) => isTabEligibleForRules(t) && matchTabWithCompiledRule(t, compiledLiveRule)
    );
  }, [compiledLiveRule, snapshotTabs]);

  const panelOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(panels || {}).map(([id, p]: [string, any]) => ({ value: id, label: p?.name || id })),
    [panels]
  );
  const containerOptions = useMemo<UnifiedSelectOption[]>(
    () => Object.entries(containers || {}).map(([id, c]: [string, any]) => ({ value: id, label: c?.name || id })),
    [containers]
  );

  if (!isOpen || !draft) return null;

  const conditions = draft.conditions || [];
  const actionType: RuleActionType = draft.action?.type || "group";

  const requestClose = () => {
    if (confirmingCloseRef.current) return;
    if (!isRuleEditorDirty(initialRule, draft)) {
      onClose();
      return;
    }
    confirmingCloseRef.current = true;
    void confirmAction({
      title: "放弃未保存的修改",
      message: "当前规则有未保存的修改，关闭后将丢失。确定放弃修改？",
      confirmLabel: "放弃修改",
      cancelLabel: "继续编辑",
      destructive: true,
    }).then((confirmed) => {
      confirmingCloseRef.current = false;
      if (confirmed) onClose();
    });
  };

  const handleUpdateCondition = (idx: number, partial: Partial<RuleCondition>) => {
    const next = conditions.map((c, i) => {
      if (i !== idx) return c;
      const merged: RuleCondition = { ...c, ...partial };
      if (partial.field && partial.field !== c.field) {
        if (partial.field === "panel" || partial.field === "container") {
          const validOptions = partial.field === "container" ? containerOptions : panelOptions;
          if (!validOptions.some((opt) => opt.value === merged.value)) {
            merged.value = "";
          }
        }
      }
      if (!isWholeWordConditionSupported(merged.field, merged.operator)) {
        delete merged.wholeWord;
      }
      return merged;
    });
    setDraft({ ...draft, conditions: next });
  };

  const handleRemoveCondition = (idx: number) => {
    const next = conditions.filter((_, i) => i !== idx);
    setDraft({
      ...draft,
      conditions: next.length > 0 ? next : [createEmptyCondition()],
    });
  };

  const handleAddCondition = () => {
    setDraft({
      ...draft,
      conditions: [...conditions, createEmptyCondition()],
    });
  };

  const handleSubmit = () => {
    const validConditions = conditions.filter((c) => c.value.trim().length > 0);

    const cleaned: CategorizationRule = {
      ...draft,
      name: draft.name.trim(),
      conditions: validConditions,
      // 同步清掉旧版字符串字段，避免旧值干扰新条件修改
      matchDomain: undefined,
      matchKeyword: undefined,
      action: {
        ...draft.action,
        type: actionType,
        createGroup: actionType === "group" || actionType === "groupAndMove",
      },
    };

    const validation = validateRules([cleaned], validationContext);
    setValidationIssues(validation.issues);
    if (!validation.valid) { toast.warning(validation.issues.find(issue => issue.severity === "error")?.message || "规则校验失败"); return; }
    const validated = validation.rules[0];

    if (isNew) {
      const { id: _ignore, ...withoutId } = validated;
      if (mergeTargetId && onMergeIntoExisting) {
        onMergeIntoExisting(mergeTargetId, withoutId);
      } else {
        onSave(withoutId);
      }
    } else {
      onSave(validated);
    }
    onClose();
  };

  return (
    <>
    <Dialog.Root open={isOpen} onOpenChange={(open) => { if (!open) requestClose(); }}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        <Dialog.Content
          className="max-h-[88vh] w-[94vw] max-w-[620px] rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_40px_rgba(0,0,0,0.45)]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.2rem] py-[0.8rem]">
            <Dialog.Title className="text-[0.95rem] font-semibold">
              {isNew ? "新建规则" : "编辑规则"}
            </Dialog.Title>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={requestClose} className="p-1">
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Body */}
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-[1.2rem] py-[1.1rem]">
            {validationIssues.some(issue => issue.severity === "error") && <div role="alert" className="text-[0.78rem] text-[var(--danger)]">
              {validationIssues.filter(issue => issue.severity === "error").map((issue, i) => <div key={i}>{issue.path}：{issue.message}</div>)}
            </div>}
            {/* Name + Color + Threshold */}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
              <div>
                <label htmlFor="rule-editor-name" className="mb-[0.3rem] block text-[0.75rem] text-muted-foreground">
                  规则 / 分组名称
                </label>
                <Input
                  id="rule-editor-name"
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="例如: 💻 前端研发"
                />
              </div>

              {actionType !== "moveToPanel" && actionType !== "exempt" && (
                <div>
                  <label htmlFor="rule-editor-threshold" className="mb-[0.3rem] block text-[0.75rem] text-muted-foreground">
                    成组阈值
                  </label>
                  <Input
                    id="rule-editor-threshold"
                    type="number"
                    min={1}
                    max={30}
                    value={draft.minThreshold}
                    onChange={(e) =>
                      setDraft({ ...draft, minThreshold: Math.max(1, parseInt(e.target.value) || 1) })
                    }
                    className="w-[76px] text-center"
                  />
                </div>
              )}
            </div>

            {/* Color Swatches + Scope */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-[0.35rem]">
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`颜色 ${c}`}
                    title={c}
                    aria-pressed={draft.color === c}
                    onClick={() => setDraft({ ...draft, color: c })}
                    className={cn(
                      "h-[18px] w-[18px] cursor-pointer rounded-full border-2",
                      draft.color === c ? "border-foreground" : "border-transparent"
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-[0.4rem]">
                <UnifiedSelect
                  value={draft.scope}
                  onChange={(val) =>
                    setDraft({
                      ...draft,
                      scope: val as RuleScope,
                      targetScopeId: "",
                    })
                  }
                  controlWidth="120px"
                  options={[
                    { value: "all", label: "全局范围" },
                    { value: "panel", label: "限定面板" },
                    { value: "container", label: "限定容器" },
                  ]}
                />

                {draft.scope === "panel" && (
                  <UnifiedSelect
                    value={draft.targetScopeId || "__none__"}
                    onChange={(val) => setDraft({ ...draft, targetScopeId: val === "__none__" ? "" : val })}
                    controlWidth="160px"
                    options={[
                      { value: "__none__", label: "选择面板..." },
                      ...Object.entries(panels).map(([id, p]: [string, any]) => ({
                        value: id,
                        label: p.name || id,
                      })),
                    ]}
                  />
                )}

                {draft.scope === "container" && (
                  <UnifiedSelect
                    value={draft.targetScopeId || "__none__"}
                    onChange={(val) => setDraft({ ...draft, targetScopeId: val === "__none__" ? "" : val })}
                    controlWidth="160px"
                    options={[
                      { value: "__none__", label: "选择容器..." },
                      ...Object.entries(containers).map(([id, c]: [string, any]) => ({
                        value: id,
                        label: c.name || id,
                      })),
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Condition Group DSL */}
            <div className="flex flex-col gap-[0.6rem] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-[0.85rem]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.78rem] font-semibold">匹配条件 (When)</span>
                <div role="radiogroup" aria-label="条件匹配模式" className="flex items-center gap-1">
                  {(["all", "any"] as RuleMatchMode[]).map((mode) => {
                    const checked = (draft.matchMode || "all") === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => setDraft({ ...draft, matchMode: mode })}
                        className={cn(
                          "cursor-pointer rounded-full border px-2 py-[2px] text-[0.7rem]",
                          checked
                            ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                            : "border-[var(--border-subtle)] bg-transparent text-muted-foreground"
                        )}
                      >
                        {mode === "all" ? "满足全部 (AND)" : "满足任一 (OR)"}
                      </button>
                    );
                  })}
                </div>
              </div>

              {conditions.map((cond, idx) => (
                <div
                  key={cond.id}
                  data-condition-row=""
                  className="grid items-center gap-[0.4rem]"
                  style={{
                    gridTemplateColumns: isNarrowLayout
                      ? "minmax(0, 1fr) minmax(0, 1fr) auto"
                      : "102px 94px 1fr 28px",
                    gridTemplateAreas: isNarrowLayout ? '"field op remove" "value value value"' : undefined,
                  }}
                >
                  <div className="min-w-0" style={isNarrowLayout ? { gridArea: "field" } : undefined}>
                  <UnifiedSelect
                    value={cond.field}
                    onChange={(val) =>
                      handleUpdateCondition(idx, { field: val as RuleConditionField })
                    }
                    controlWidth="100%"
                    ariaLabel={`条件 ${idx + 1} 字段`}
                    options={[
                      { value: "domain", label: "域名" },
                      { value: "urlPath", label: "路径" },
                      { value: "title", label: "标题" },
                      { value: "url", label: "完整 URL" },
                      { value: "panel", label: "来源面板" },
                      { value: "container", label: "所属容器" },
                    ]}
                  />
                  </div>

                  <div className="min-w-0" style={isNarrowLayout ? { gridArea: "op" } : undefined}>
                  <UnifiedSelect
                    value={cond.operator}
                    onChange={(val) =>
                      handleUpdateCondition(idx, {
                        operator: val as RuleConditionOperator,
                      })
                    }
                    controlWidth="100%"
                    ariaLabel={`条件 ${idx + 1} 操作符`}
                    options={[
                      { value: "contains", label: "包含" },
                      { value: "equals", label: "等于" },
                      { value: "startsWith", label: "开头为" },
                      { value: "regex", label: "正则" },
                      { value: "notContains", label: "不包含" },
                      { value: "notEquals", label: "不等于" },
                      { value: "notStartsWith", label: "不以...开头" },
                    ]}
                  />
                  </div>

                  <div
                    className="flex min-w-0 items-center gap-[0.35rem]"
                    style={isNarrowLayout ? { gridArea: "value" } : undefined}
                  >
                  <div className="min-w-0 flex-1">
                  {(cond.field === "panel" || cond.field === "container") && cond.operator !== "regex" ? (
                    <UnifiedSelect
                      value={cond.value || TARGET_NONE}
                      onChange={(val) =>
                        handleUpdateCondition(idx, { value: val === TARGET_NONE ? "" : val })
                      }
                      controlWidth="100%"
                      ariaLabel={`条件 ${idx + 1} 的值`}
                      options={buildConditionTargetOptions(
                        cond.field,
                        cond.field === "container" ? containerOptions : panelOptions,
                        cond.value,
                        panels,
                        containers
                      )}
                    />
                  ) : (
                    <Input
                      type="text"
                      value={cond.value}
                      onChange={(e) => handleUpdateCondition(idx, { value: e.target.value })}
                      aria-label={`条件 ${idx + 1} 的值`}
                      placeholder={
                        cond.operator === "regex"
                          ? "正则表达式"
                          : "值（多值用逗号分隔）"
                      }
                      className="px-[0.55rem] py-[0.32rem] text-[0.76rem]"
                    />
                  )}
                  </div>
                  {isWholeWordConditionSupported(cond.field, cond.operator) && (
                    <button
                      type="button"
                      aria-pressed={Boolean(cond.wholeWord)}
                      aria-label={`条件 ${idx + 1} 整词匹配`}
                      title={cond.wholeWord ? "已开启整词匹配（点击关闭）" : "仅匹配完整英文词边界（点击开启）"}
                      onClick={() =>
                        handleUpdateCondition(idx, { wholeWord: cond.wholeWord ? undefined : true })
                      }
                      className={cn(
                        "h-[26px] shrink-0 cursor-pointer rounded-full border px-[0.48rem] text-[0.68rem] leading-none transition-colors",
                        cond.wholeWord
                          ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                          : "border-[var(--border-subtle)] bg-transparent text-muted-foreground hover:text-foreground"
                      )}
                    >
                      整词
                    </button>
                  )}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    pill
                    aria-label={`删除条件 ${idx + 1}`}
                    title="删除条件"
                    onClick={() => handleRemoveCondition(idx)}
                    className="p-1 text-muted-foreground"
                    style={isNarrowLayout ? { gridArea: "remove", justifySelf: "end" } : undefined}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </Button>
                </div>
              ))}

              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  onClick={handleAddCondition}
                  className="text-[0.72rem]"
                >
                  <Plus size={12} />
                  <span>添加条件</span>
                </Button>
              </div>
            </div>

            {/* Action Selector */}
            <div className="flex flex-col gap-[0.55rem] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-[0.85rem]">
              <span className="text-[0.78rem] font-semibold">执行动作 (Then)</span>
              <div className="flex flex-wrap items-center gap-2">
                <UnifiedSelect
                  value={actionType}
                  onChange={(val) =>
                    setDraft({
                      ...draft,
                      action: {
                        ...draft.action,
                        type: val as RuleActionType,
                      },
                    })
                  }
                  controlWidth="185px"
                  options={[
                    { value: "group", label: "自动建折叠组" },
                    { value: "groupAndMove", label: "建组并移至指定面板" },
                    { value: "moveToPanel", label: "仅移至指定面板" },
                    { value: "exempt", label: "跳过保护（不归类）" },
                  ]}
                />

                {(actionType === "moveToPanel" || actionType === "groupAndMove") && (
                  <UnifiedSelect
                    value={draft.action?.targetPanelId || "__none__"}
                    onChange={(val) => {
                      const pid = val === "__none__" ? "" : val;
                      setDraft({
                        ...draft,
                        action: {
                          ...draft.action,
                          type: actionType,
                          targetPanelId: pid,
                          targetPanelName: panels[pid]?.name || pid,
                        },
                      });
                    }}
                    controlWidth="180px"
                    options={[
                      { value: "__none__", label: "选择目标面板..." },
                      ...Object.entries(panels).map(([id, p]: [string, any]) => ({
                        value: id,
                        label: p.name || id,
                      })),
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Live Match Preview */}
            {snapshotTabs.length > 0 && (
              <div className="rounded-[0.65rem] border border-dashed border-border bg-[var(--bg-surface)] px-[0.85rem] py-[0.65rem] text-[0.74rem] text-muted-foreground">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    当前快照预计命中{" "}
                    <strong className={liveMatches.length > 0 ? "text-accent-foreground" : "text-foreground"}>
                      {liveMatches.length}
                    </strong>{" "}
                    个标签
                  </div>
                  {liveMatches.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setShowAllMatchesModal(true)}
                      className="h-[22px] px-[0.4rem] text-[0.72rem] text-accent-foreground"
                    >
                      查看全部
                    </Button>
                  )}
                </div>
                {liveMatches.length > 0 && (
                  <div className="mt-[0.3rem] overflow-hidden text-ellipsis whitespace-nowrap">
                    样本：{liveMatches.slice(0, 3).map((t) => t.title || t.url).join(" · ")}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.2rem] py-3">
            <div className="flex min-w-0 max-w-[230px] flex-1 items-center gap-[0.45rem]">
              {isNew && existingRules && existingRules.length > 0 && onMergeIntoExisting && (
                <UnifiedSelect
                  value={mergeTargetId}
                  onChange={setMergeTargetId}
                  controlWidth="100%"
                  options={[
                    { value: "", label: "保存为新规则" },
                    ...existingRules.map((r) => ({
                      value: r.id,
                      label: `合并到：${r.name || r.id}`,
                    })),
                  ]}
                />
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" pill onClick={requestClose}>
                取消
              </Button>
              <Button variant="solid" size="xs" pill onClick={handleSubmit}>
                {mergeTargetId ? <GitMerge size={13} /> : <Check size={13} />}
                <span>{mergeTargetId ? "合并到规则" : "保存"}</span>
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>

    {showAllMatchesModal && (
      <Dialog.Root
        open
        onOpenChange={(open) => {
          if (!open) {
            setShowAllMatchesModal(false);
            setMatchSearch("");
          }
        }}
      >
        <Dialog.Backdrop style={{ zIndex: 130 }} />
        <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 140 }}>
          <Dialog.Content
            className="max-h-[82vh] w-[min(600px,92vw)] rounded-2xl border border-border bg-card shadow-[0_20px_44px_rgba(0,0,0,0.45)]"
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            <header className="flex items-center justify-between gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.9rem]">
              <div className="flex min-w-0 items-center gap-[0.55rem]">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[0.55rem] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
                  <Eye size={14} />
                </div>
                <Dialog.Title className="m-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.95rem] font-bold text-foreground">
                  {draft?.name || "当前规则"} · 预计命中标签
                </Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" title="关闭" className="h-7 w-7 p-0">
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </header>

            {(() => {
              const q = matchSearch.trim().toLowerCase();
              const filtered = q
                ? liveMatches.filter(
                    (t) =>
                      (t.title || "").toLowerCase().includes(q) ||
                      (t.url || "").toLowerCase().includes(q)
                  )
                : liveMatches;
              const panelNameMap = new Map<string, string>(
                Object.values(panels || {}).map((p: any) => [p.id, p.name])
              );

              return (
                <>
                  <div className="flex items-center gap-[0.6rem] border-b border-[var(--border-subtle)] bg-card px-5 py-3">
                    <Input
                      type="text"
                      size="sm"
                      value={matchSearch}
                      onChange={(e) => setMatchSearch(e.target.value)}
                      placeholder="按标题或 URL 搜索命中标签..."
                      className="flex-1 text-[0.78rem]"
                    />
                    <span className="shrink-0 text-[0.72rem] text-muted-foreground">
                      {q ? `${filtered.length} / ${liveMatches.length}` : `${liveMatches.length} 页`}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2 overflow-y-auto px-5 py-4">
                    {filtered.length === 0 ? (
                      <div className="py-6 text-center text-[0.8rem] text-muted-foreground">
                        没有符合搜索条件的标签页
                      </div>
                    ) : (
                      filtered.map((tab, idx) => {
                        const panelLabel = panelNameMap.get(tab.panelId) || tab.panelId || "默认";
                        return (
                          <div
                            key={`${tab.id}_${idx}`}
                            className="flex items-center justify-between gap-3 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.65rem]"
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-[0.2rem]">
                              <div className="flex min-w-0 items-center gap-[0.45rem]">
                                <span
                                  title={tab.title || "(无标题)"}
                                  className="overflow-hidden text-ellipsis whitespace-nowrap text-[0.8rem] font-semibold text-foreground"
                                >
                                  {tab.title || "(无标题)"}
                                </span>
                                <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-card px-[0.4rem] py-[0.1rem] text-[0.65rem] text-muted-foreground">
                                  {panelLabel}
                                </span>
                              </div>
                              <div
                                title={tab.url}
                                className="overflow-hidden text-ellipsis whitespace-nowrap text-[0.72rem] text-muted-foreground"
                              >
                                {tab.url}
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              title="复制 URL"
                              onClick={() => {
                                navigator.clipboard?.writeText(tab.url);
                              }}
                              className="h-[26px] w-[26px] shrink-0 p-0"
                            >
                              <Copy size={13} />
                            </Button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              );
            })()}
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
    )}
    </>
  );
}
