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
import { compileRule, isTabEligibleForRules, matchTabWithCompiledRule, normalizeRuleToDSL } from "@/services/ruleEngine";
import { validateRules, type RuleValidationContext, type RuleValidationIssue } from "@/services/ruleValidation";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { TARGET_NONE, buildConditionTargetOptions, isRuleEditorDirty } from "./ruleCommitActions";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Input } from "@/components/ui/input";
import { UnifiedSelect, type UnifiedSelectOption } from "@/components/ui/select";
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
      const merged = { ...c, ...partial };
      if (partial.field && partial.field !== c.field) {
        if (partial.field === "panel" || partial.field === "container") {
          const validOptions = partial.field === "container" ? containerOptions : panelOptions;
          if (!validOptions.some((opt) => opt.value === merged.value)) {
            merged.value = "";
          }
        }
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
          style={{
            maxWidth: "620px",
            width: "94vw",
            maxHeight: "88vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 40px rgba(0,0,0,0.45)",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "0.8rem 1.2rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600 }}>
              {isNew ? "新建规则" : "编辑规则"}
            </Dialog.Title>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={requestClose} style={{ padding: "4px" }}>
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Body */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "1.1rem 1.2rem",
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            {validationIssues.some(issue => issue.severity === "error") && <div role="alert" style={{ color: "var(--danger, #b45309)", fontSize: "0.78rem" }}>
              {validationIssues.filter(issue => issue.severity === "error").map((issue, i) => <div key={i}>{issue.path}：{issue.message}</div>)}
            </div>}
            {/* Name + Color + Threshold */}
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: "0.75rem", alignItems: "end" }}>
              <div>
                <label htmlFor="rule-editor-name" style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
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
                  <label htmlFor="rule-editor-threshold" style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.3rem" }}>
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
                    style={{ width: "76px", textAlign: "center" }}
                  />
                </div>
              )}
            </div>

            {/* Color Swatches + Scope */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.75rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`颜色 ${c}`}
                    title={c}
                    aria-pressed={draft.color === c}
                    onClick={() => setDraft({ ...draft, color: c })}
                    style={{
                      width: "18px",
                      height: "18px",
                      borderRadius: "50%",
                      backgroundColor: c,
                      border: draft.color === c ? "2px solid var(--text-main)" : "2px solid transparent",
                      cursor: "pointer",
                    }}
                  />
                ))}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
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
            <div
              style={{
                padding: "0.85rem",
                borderRadius: "0.75rem",
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: "0.6rem",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>匹配条件 (When)</span>
                <div role="radiogroup" aria-label="条件匹配模式" style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                  {(["all", "any"] as RuleMatchMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={(draft.matchMode || "all") === mode}
                      onClick={() => setDraft({ ...draft, matchMode: mode })}
                      style={{
                        padding: "2px 8px",
                        borderRadius: "9999px",
                        fontSize: "0.7rem",
                        border: "1px solid",
                        borderColor:
                          (draft.matchMode || "all") === mode
                            ? "var(--accent-border)"
                            : "var(--border-subtle)",
                        backgroundColor:
                          (draft.matchMode || "all") === mode
                            ? "var(--accent-subtle)"
                            : "transparent",
                        color:
                          (draft.matchMode || "all") === mode
                            ? "var(--accent-text)"
                            : "var(--text-muted)",
                        cursor: "pointer",
                      }}
                    >
                      {mode === "all" ? "满足全部 (AND)" : "满足任一 (OR)"}
                    </button>
                  ))}
                </div>
              </div>

              {conditions.map((cond, idx) => (
                <div
                  key={cond.id}
                  data-condition-row=""
                  style={{
                    display: "grid",
                    gridTemplateColumns: isNarrowLayout
                      ? "minmax(0, 1fr) minmax(0, 1fr) auto"
                      : "102px 94px 1fr 28px",
                    gridTemplateAreas: isNarrowLayout ? '"field op remove" "value value value"' : undefined,
                    gap: "0.4rem",
                    alignItems: "center",
                  }}
                >
                  <div style={isNarrowLayout ? { gridArea: "field", minWidth: 0 } : { minWidth: 0 }}>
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

                  <div style={isNarrowLayout ? { gridArea: "op", minWidth: 0 } : { minWidth: 0 }}>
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

                  <div style={isNarrowLayout ? { gridArea: "value", minWidth: 0 } : { minWidth: 0 }}>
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
                      style={{ fontSize: "0.76rem", padding: "0.32rem 0.55rem" }}
                    />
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
                    style={{
                      padding: "4px",
                      color: "var(--text-muted)",
                      ...(isNarrowLayout ? { gridArea: "remove", justifySelf: "end" } : {}),
                    }}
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
                  style={{ fontSize: "0.72rem" }}
                >
                  <Plus size={12} />
                  <span>添加条件</span>
                </Button>
              </div>
            </div>

            {/* Action Selector */}
            <div
              style={{
                padding: "0.85rem",
                borderRadius: "0.75rem",
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: "0.55rem",
              }}
            >
              <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>执行动作 (Then)</span>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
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
              <div
                style={{
                  padding: "0.65rem 0.85rem",
                  borderRadius: "0.65rem",
                  backgroundColor: "var(--bg-surface)",
                  border: "1px dashed var(--border-card)",
                  fontSize: "0.74rem",
                  color: "var(--text-muted)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                  <div>
                    当前快照预计命中{" "}
                    <strong style={{ color: liveMatches.length > 0 ? "var(--accent-text)" : "var(--text-main)" }}>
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
                      style={{ fontSize: "0.72rem", color: "var(--accent-text)", padding: "0 0.4rem", height: "22px" }}
                    >
                      查看全部
                    </Button>
                  )}
                </div>
                {liveMatches.length > 0 && (
                  <div
                    style={{
                      marginTop: "0.3rem",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    样本：{liveMatches.slice(0, 3).map((t) => t.title || t.url).join(" · ")}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            style={{
              padding: "0.75rem 1.2rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.5rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flex: 1, minWidth: 0, maxWidth: "230px" }}>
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
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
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
            style={{
              width: "min(600px, 92vw)",
              maxHeight: "82vh",
              borderRadius: "1rem",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid var(--border-card)",
              backgroundColor: "var(--bg-card)",
              boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
            }}
          >
            <header
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.65rem",
                padding: "0.9rem 1.25rem",
                background: "var(--bg-surface)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", minWidth: 0 }}>
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "0.55rem",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                    color: "var(--accent)",
                    flexShrink: 0,
                  }}
                >
                  <Eye size={14} />
                </div>
                <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 700, color: "var(--text-main)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {draft?.name || "当前规则"} · 预计命中标签
                </Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" title="关闭" style={{ width: 28, height: 28, padding: 0 }}>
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
                  <div
                    style={{
                      padding: "0.75rem 1.25rem",
                      borderBottom: "1px solid var(--border-subtle)",
                      display: "flex",
                      alignItems: "center",
                      gap: "0.6rem",
                      backgroundColor: "var(--bg-card)",
                    }}
                  >
                    <Input
                      type="text"
                      size="sm"
                      value={matchSearch}
                      onChange={(e) => setMatchSearch(e.target.value)}
                      placeholder="按标题或 URL 搜索命中标签..."
                      style={{ flex: 1, fontSize: "0.78rem" }}
                    />
                    <span style={{ fontSize: "0.72rem", color: "var(--text-muted)", flexShrink: 0 }}>
                      {q ? `${filtered.length} / ${liveMatches.length}` : `${liveMatches.length} 页`}
                    </span>
                  </div>

                  <div
                    style={{
                      padding: "1rem 1.25rem",
                      overflowY: "auto",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                    }}
                  >
                    {filtered.length === 0 ? (
                      <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", textAlign: "center", padding: "1.5rem 0" }}>
                        没有符合搜索条件的标签页
                      </div>
                    ) : (
                      filtered.map((tab, idx) => {
                        const panelLabel = panelNameMap.get(tab.panelId) || tab.panelId || "默认";
                        return (
                          <div
                            key={`${tab.id}_${idx}`}
                            style={{
                              padding: "0.65rem 0.85rem",
                              borderRadius: "0.65rem",
                              border: "1px solid var(--border-subtle)",
                              backgroundColor: "var(--bg-surface)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: "0.75rem",
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
                                <span
                                  title={tab.title || "(无标题)"}
                                  style={{
                                    fontSize: "0.8rem",
                                    fontWeight: 600,
                                    color: "var(--text-main)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {tab.title || "(无标题)"}
                                </span>
                                <span
                                  style={{
                                    fontSize: "0.65rem",
                                    padding: "0.1rem 0.4rem",
                                    borderRadius: "9999px",
                                    backgroundColor: "var(--bg-card)",
                                    border: "1px solid var(--border-subtle)",
                                    color: "var(--text-muted)",
                                    flexShrink: 0,
                                  }}
                                >
                                  {panelLabel}
                                </span>
                              </div>
                              <div
                                title={tab.url}
                                style={{
                                  fontSize: "0.72rem",
                                  color: "var(--text-muted)",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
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
                              style={{ width: 26, height: 26, padding: 0, flexShrink: 0 }}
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
