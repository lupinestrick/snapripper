"use client";

import { RuleImportModal } from "./RuleImportModal";
import { RuleUndoButton } from "./RuleUndoButton";
import { getRuleValidationContext, validateRules } from "@/services/ruleValidation";

import React, { useState, useRef, useMemo, useDeferredValue, useCallback, useEffect } from "react";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { CategorizationRule, RuleActionType } from "@/types/sidebery";
import { flattenTabTree } from "@/services/snapshotParser";
import { isBoardWorkbenchStyle, openBoardColumn } from "@/services/boardNavigation";
import {
  formatRuleConditionsCompact,
  normalizeRuleToDSL,
  previewRulesOnTabs,
  RulePreviewStats,
  testTabAgainstRules,
} from "@/services/ruleEngine";
import { AIRulesChatModal } from "./AIRulesChatModal";
import { RuleEditorModal } from "./RuleEditorModal";
import { RulesSettingsHopup } from "./RulesSettingsHopup";
import { RulesSplitList } from "./RulesSplitList";
import { RuleHitHopup, type RuleHitFilter } from "./RuleHitHopup";
import { RuleBatchReviewModal } from "./RuleBatchReviewModal";
import { useRuleBatchActions } from "./useRuleBatchActions";
import {
  TARGET_NONE,
  buildRuleTesterInput,
  cleanRuleForCommit,
  commitRuleAdd,
  commitRuleDelete,
  commitRuleDuplicate,
  commitRuleExcludeDomain,
  commitRuleMergeDraft,
  commitRuleReorder,
  commitRuleReplace,
  commitRuleToggle,
  createRuleDraft,
  getRuleTesterContainerHint,
  isRuleDraftEmpty,
  normalizeRuleDraft,
} from "./ruleCommitActions";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { buildRulesBackupEnvelope, buildRulesBackupFilename, parseBackupJson, serializeRulesBackup } from "@/services/configBackup";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { UnifiedSelect } from "@/components/ui/select";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentGroup } from "@/components/ui/segment-group";
import { SwitchRow } from "@/components/ui/switch";
import {
  Plus,
  Trash2,
  Download,
  Upload,
  Sparkles,
  Edit3,
  Eye,
  X,
  Copy,
  Settings,
  GripVertical,
  Search,
  FlaskConical,
} from "lucide-react";

const ACTION_LABELS: Record<RuleActionType, string> = {
  group: "建组",
  moveToPanel: "移面板",
  groupAndMove: "建组+移面板",
  exempt: "跳过保护",
};

interface RuleGridCardProps {
  rawRule: CategorizationRule;
  originalIndex: number;
  stats?: RulePreviewStats;
  hasTabs: boolean;
  showSampleTitles: boolean;
  isDragReady: boolean;
  isDragging: boolean;
  isDragTarget: boolean;
  onToggle: (id: string) => void;
  onPreview: (rule: CategorizationRule) => void;
  onEdit: (rule: CategorizationRule) => void;
  onDuplicate: (rule: CategorizationRule) => void;
  onDelete: (id: string) => void;
  onJumpToWorkbench: (ruleId: string) => void;
  onMoveByKeyboard: (ruleId: string, direction: -1 | 1) => void;
  onDragReadyChange: (idx: number | null) => void;
  onDragStartIdx: (idx: number) => void;
  onDragOverIdx: (idx: number) => void;
  onDropIdx: (idx: number) => void;
  onDragEnd: () => void;
}

const RuleGridCard = React.memo(function RuleGridCard({
  rawRule,
  originalIndex,
  stats,
  hasTabs,
  showSampleTitles,
  isDragReady,
  isDragging,
  isDragTarget,
  onToggle,
  onPreview,
  onEdit,
  onDuplicate,
  onDelete,
  onJumpToWorkbench,
  onMoveByKeyboard,
  onDragReadyChange,
  onDragStartIdx,
  onDragOverIdx,
  onDropIdx,
  onDragEnd,
}: RuleGridCardProps) {
  const rule = useMemo(() => normalizeRuleToDSL(rawRule), [rawRule]);
  const chips = useMemo(() => formatRuleConditionsCompact(rule), [rule]);
  const actionType: RuleActionType = rule.action?.type || "group";
  const displayHits = stats ? (rule.enabled ? stats.effectiveHits : stats.potentialHits) : 0;

  return (
    <div
      draggable={isDragReady}
      onDragStart={(e) => {
        if (!isDragReady) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", rule.id);
        onDragStartIdx(originalIndex);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOverIdx(originalIndex);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDropIdx(originalIndex);
      }}
      onDragEnd={onDragEnd}
      title="使用开关启用/停用规则 · 按住左下把手拖动或使用方向键调整优先级"
      style={{
        padding: "0.95rem 0.9rem 0.75rem",
        minHeight: "184px",
        borderRadius: "var(--radius-card, 8px)",
        border: "1px solid",
        boxShadow: "var(--shadow-sm)",
        borderColor: isDragTarget
          ? "var(--accent-solid)"
          : rule.enabled
            ? "var(--accent-border)"
            : "var(--border-subtle)",
        backgroundColor: rule.enabled ? "var(--bg-card)" : "var(--bg-surface)",
        opacity: isDragging ? 0.45 : rule.enabled ? 1 : 0.62,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        gap: "0.7rem",
        cursor: "pointer",
        transition: "border-color 0.12s ease, opacity 0.12s ease",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        {/* Top row: color dot + full-width title + explicit enable switch */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
          <span
            aria-hidden="true"
            style={{
              width: 9,
              height: 9,
              borderRadius: "50%",
              backgroundColor: rule.enabled ? (rule.color || "var(--accent)") : "var(--text-muted)",
              flexShrink: 0,
            }}
          />
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: 600,
              fontSize: "0.85rem",
              color: rule.enabled ? "var(--text-main)" : "var(--text-muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={rule.name}
          >
            {rule.name}
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}>
            <SwitchRow
              variant="inline"
              fontSize="0.66rem"
              label="启用"
              ariaLabel={`启用规则「${rule.name || "未命名规则"}」`}
              checked={rule.enabled}
              onChange={() => onToggle(rule.id)}
              style={{ padding: 0, gap: "0.3rem" }}
            />
          </span>
        </div>

        {/* Badges */}
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.3rem" }}>
          <Badge variant="subtle" size="sm" style={{ fontSize: "0.64rem", opacity: rule.enabled ? 1 : 0.75 }}>
            {ACTION_LABELS[actionType]}
          </Badge>
          <Badge variant="outline" size="sm" style={{ fontSize: "0.63rem", opacity: rule.enabled ? 1 : 0.75 }}>
            {rule.matchMode === "all" ? "AND" : "OR"}
          </Badge>
          {hasTabs && stats && (
            <Button
              variant={rule.enabled && displayHits > 0 ? "subtle" : "outline"}
              size="xs"
              pill
              disabled={displayHits === 0}
              onClick={(e) => {
                e.stopPropagation();
                onJumpToWorkbench(rule.id);
              }}
              title={
                [
                  displayHits > 0 ? "点击在工作台筛选命中标签页" : "",
                  rule.enabled && stats.shadowedBy && stats.shadowedBy.length > 0
                    ? `被高优先级规则抢占：${stats.shadowedBy
                        .map((s) => `${s.ruleName} (${s.count})`)
                        .join("、")}`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
              style={{
                fontSize: "0.64rem",
                minHeight: "auto",
                padding: "0.14rem 0.5rem",
                opacity: rule.enabled ? 1 : 0.75,
              }}
            >
              命中 {displayHits}
              {rule.enabled && stats.shadowedHits > 0 ? ` (被抢占 ${stats.shadowedHits})` : ""}
            </Button>
          )}
        </div>

        {/* Conditions */}
        {chips.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            {chips.slice(0, 3).map((chip, cIdx) => (
              <span
                key={cIdx}
                style={{
                  fontSize: "0.65rem",
                  padding: "1px 6px",
                  borderRadius: "4px",
                  backgroundColor: "var(--bg-subtle)",
                  color: "var(--text-muted)",
                  maxWidth: "100%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={chip}
              >
                {chip}
              </span>
            ))}
            {chips.length > 3 && (
              <span style={{ fontSize: "0.65rem", color: "var(--text-muted)" }}>
                +{chips.length - 3}
              </span>
            )}
          </div>
        )}

        {/* Optional Sample Titles */}
        {showSampleTitles && stats && stats.sampleTitles.length > 0 && (
          <div
            style={{
              fontSize: "0.67rem",
              color: "var(--text-muted)",
              display: "flex",
              flexDirection: "column",
              gap: "0.15rem",
            }}
          >
            {stats.sampleTitles.slice(0, 2).map((title, tIdx) => (
              <div key={tIdx} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                · {title}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Card Footer: Drag Handle + Edit/Delete */}
      <div
        style={{
          paddingTop: "0.45rem",
          borderTop: "1px solid var(--border-subtle)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.25rem",
        }}
      >
        <button
          type="button"
          data-rule-grid-handle={rule.id}
          aria-label={`拖动或使用上下方向键调整规则「${rule.name || "未命名规则"}」优先级`}
          title="按住拖动或使用上下方向键调整优先级"
          onMouseDown={(e) => {
            e.stopPropagation();
            onDragReadyChange(originalIndex);
          }}
          onMouseUp={() => onDragReadyChange(null)}
          onClick={(e) => e.stopPropagation()}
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
            display: "inline-flex",
            alignItems: "center",
            gap: "0.25rem",
            fontSize: "0.66rem",
            color: "var(--text-muted)",
            cursor: "grab",
            padding: "2px 4px",
            background: "transparent",
            border: "none",
            fontFamily: "inherit",
          }}
        >
          <GripVertical size={13} aria-hidden="true" />
          <span>#{originalIndex + 1}</span>
        </button>
        <div
          style={{ display: "flex", alignItems: "center", gap: "0.15rem" }}
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onPreview(rule)}
            style={{ padding: "0.25rem" }}
            title="查看命中标签"
          >
            <Eye size={13} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onDuplicate(rule)}
            style={{ padding: "0.25rem" }}
            title="复制规则"
          >
            <Copy size={13} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onEdit(rule)}
            style={{ padding: "0.25rem" }}
            title="编辑"
          >
            <Edit3 size={13} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onDelete(rule.id)}
            style={{ padding: "0.25rem", color: "var(--text-muted)" }}
            title="删除"
          >
            <Trash2 size={13} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
});

export function RulesPage() {
  const {
    rulesSettings,
    uiSettings,
    setActivePage,
    setUISettings,
    exemptPinned,
    exemptInternalPages,
  } = useConfigStore();

  const {
    rawSnapshot,
    rootNodes,
    setRuleFilter,
    pendingDraftRule,
    setPendingDraftRule,
    ruleDraft,
    setRuleDraft,
  } = useSnapshotStore();
  const panels = rawSnapshot?.panels || {};
  const containers = rawSnapshot?.containers || {};
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingDraftHandlingRef = useRef(false);

  const [importSource, setImportSource] = useState<{ name: string; json: string } | null>(null);
  const [isAIChatOpen, setIsAIChatOpen] = useState(false);
  const [previewState, setPreviewState] = useState<{
    ruleId: string;
    isDraft?: boolean;
    filter: RuleHitFilter;
  } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [ruleSearch, setRuleSearch] = useState("");
  const [ruleFilterMode, setRuleFilterMode] = useState<"all" | "zeroHits" | "shadowed">("all");
  const [isTesterOpen, setIsTesterOpen] = useState(false);
  const [testUrl, setTestUrl] = useState("");
  const [testTitle, setTestTitle] = useState("");
  const [testPanelId, setTestPanelId] = useState("");
  const [testContainerId, setTestContainerId] = useState("");
  const [draggedRuleIdx, setDraggedRuleIdx] = useState<number | null>(null);
  const [dragOverRuleIdx, setDragOverRuleIdx] = useState<number | null>(null);
  const [dragReadyIdx, setDragReadyIdx] = useState<number | null>(null);
  const draggedRuleIdxRef = useRef<number | null>(null);
  const [editorState, setEditorState] = useState<{
    isOpen: boolean;
    isNew: boolean;
    rule: Omit<CategorizationRule, "id"> | CategorizationRule | null;
  }>({ isOpen: false, isNew: true, rule: null });

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );

  const eligibility = useMemo(
    () => ({ exemptPinned, exemptInternalPages }),
    [exemptPinned, exemptInternalPages]
  );

  const validationContext = useMemo(
    () => getRuleValidationContext(rawSnapshot),
    [rawSnapshot]
  );

  const deferredRules = useDeferredValue(rulesSettings.rules);

  const previewStats = useMemo(
    () => previewRulesOnTabs(allTabs, deferredRules, eligibility),
    [allTabs, deferredRules, eligibility]
  );

  const {
    review,
    closeReview,
    confirmReview,
    handleSortByHits,
    handleDisableZeroHits,
    handleResetDefaultRules,
  } = useRuleBatchActions(allTabs);

  const layoutMode = uiSettings?.rulesLayoutMode || "list";
  const hideDisabled = Boolean(uiSettings?.rulesHideDisabled);
  const onlyWithHits = Boolean(uiSettings?.rulesOnlyWithHits);
  const showSampleTitles = Boolean(uiSettings?.rulesShowSampleTitles);
  const crossPanelMerge = rulesSettings.crossPanelMerge ?? true;
  const createGroupTabs = rulesSettings.createGroupTabs ?? true;

  const handlingPendingDraft = (pending: Omit<CategorizationRule, "id">) => {
    const nextDraft = normalizeRuleDraft(pending, rulesSettings.defaultMinThreshold || 2);
    const currentDraft = useSnapshotStore.getState().ruleDraft;
    if (currentDraft && !isRuleDraftEmpty(currentDraft)) {
      return confirmAction({
        title: "替换草稿",
        message: "当前有未完成的草稿，用新草稿替换？",
        confirmLabel: "替换",
        cancelLabel: "取消",
        destructive: true,
      }).then((replace) => {
        if (replace) setRuleDraft(nextDraft);
      });
    }
    setRuleDraft(nextDraft);
    return Promise.resolve();
  };

  const handleOpenEdit = useCallback(
    (rule: CategorizationRule) => {
      setEditorState({ isOpen: true, isNew: false, rule: normalizeRuleToDSL(rule) });
    },
    []
  );

  const handleGridPreview = useCallback((rule: CategorizationRule) => {
    setPreviewState({ ruleId: rule.id, filter: "all" });
  }, []);

  const handleDuplicateRule = useCallback(
    (rule: CategorizationRule) => {
      const copy = commitRuleDuplicate(normalizeRuleToDSL(rule), validationContext);
      if (!copy) {
        toast.warning("规则校验失败，无法复制该规则");
        return;
      }
      toast.success(`已复制规则「${rule.name}」`);
    },
    [validationContext]
  );

  useEffect(() => {
    if (!pendingDraftRule) return;
    if (layoutMode === "grid") {
      setEditorState({
        isOpen: true,
        isNew: true,
        rule: pendingDraftRule,
      });
      setPendingDraftRule(null);
      return;
    }
    if (pendingDraftHandlingRef.current) return;
    pendingDraftHandlingRef.current = true;
    const pending = pendingDraftRule;
    setPendingDraftRule(null);
    void handlingPendingDraft(pending).finally(() => {
      pendingDraftHandlingRef.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDraftRule, layoutMode, setPendingDraftRule]);

  const handleJumpToWorkbench = useCallback(
    (ruleId: string) => {
      // The board ignores the global filters: show this rule's hits as a column instead.
      if (isBoardWorkbenchStyle()) {
        openBoardColumn({ ruleId });
      } else {
        setRuleFilter(ruleId);
      }
      setActivePage("workbench");
      setPreviewState(null);
    },
    [setRuleFilter, setActivePage]
  );

  const handleDragStartRule = useCallback((idx: number) => {
    draggedRuleIdxRef.current = idx;
    setDraggedRuleIdx(idx);
    setDragOverRuleIdx(null);
  }, []);

  const handleDragOverRuleIdx = useCallback((idx: number) => {
    if (draggedRuleIdxRef.current === null) return;
    setDragOverRuleIdx((prev) => (prev === idx ? prev : idx));
  }, []);

  const handleDropRuleAt = useCallback((targetIdx: number) => {
    const fromIdx = draggedRuleIdxRef.current;
    if (fromIdx !== null && fromIdx !== targetIdx) {
      if (!commitRuleReorder(fromIdx, targetIdx)) {
        toast.warning("未调整优先级");
      }
    }
    draggedRuleIdxRef.current = null;
    setDraggedRuleIdx(null);
    setDragOverRuleIdx(null);
    setDragReadyIdx(null);
  }, []);

  const handleDragEnd = useCallback(() => {
    draggedRuleIdxRef.current = null;
    setDraggedRuleIdx(null);
    setDragOverRuleIdx(null);
    setDragReadyIdx(null);
  }, []);

  const totalEffectiveHits = useMemo(() => {
    let sum = 0;
    for (const s of previewStats.values()) sum += s.effectiveHits;
    return sum;
  }, [previewStats]);

  const enabledRuleCount = useMemo(
    () => rulesSettings.rules.filter((rule) => rule.enabled).length,
    [rulesSettings.rules]
  );

  const handleExport = () => {
    const envelope = buildRulesBackupEnvelope(rulesSettings);
    const jsonStr = serializeRulesBackup(envelope);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildRulesBackupFilename();
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5_000_000) {
      toast.error("文件过大，超过 5MB 上限");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const raw = String(event.target?.result || "");
      if (parseBackupJson(raw).kind === "config") {
        toast.warning("这是完整配置备份，请到系统设置导入");
        return;
      }
      setImportSource({ name: file.name, json: raw });
    };
    reader.onerror = () => toast.error("读取规则文件失败");
    reader.readAsText(file);
    e.target.value = "";
  };

  const openCreateModal = () => {
    setEditorState({
      isOpen: true,
      isNew: true,
      rule: {
        name: "",
        enabled: true,
        scope: "all",
        targetScopeId: "",
        matchMode: "all",
        conditions: [],
        action: { type: "group", createGroup: true },
        minThreshold: rulesSettings.defaultMinThreshold || 2,
        color: "#3b82f6",
      },
    });
  };

  const handleSaveModal = (saved: Omit<CategorizationRule, "id"> | CategorizationRule) => {
    const name = (saved.name || "").trim();
    if (editorState.isNew) {
      const created = commitRuleAdd(saved, `创建规则「${name}」`, validationContext);
      if (!created) toast.warning("规则校验失败，未创建规则");
    } else if ("id" in saved) {
      const updated = commitRuleReplace(saved, `编辑规则「${name}」`, validationContext);
      if (!updated) toast.warning("规则校验失败，未保存修改");
    }
  };

  const handleMergeIntoExisting = (targetRuleId: string, incoming: Omit<CategorizationRule, "id">) => {
    const target = rulesSettings.rules.find((r) => r.id === targetRuleId);
    if (!target) return;
    const merged = commitRuleMergeDraft(targetRuleId, incoming, validationContext);
    if (!merged) {
      toast.warning("合并后的规则未通过校验（如条件数量超过上限），未修改规则");
      return;
    }
    toast.success(`已将条件合并到「${target.name}」`);
  };

  /* ------------------------------------------------------------------ */
  /* Split layout callbacks (undoable commits)                           */
  /* ------------------------------------------------------------------ */

  const handleSplitCommitRule = useCallback(
    (nextRule: CategorizationRule, label: string) =>
      commitRuleReplace(nextRule, label, validationContext),
    [validationContext]
  );

  const handleSplitToggle = useCallback((ruleId: string) => {
    commitRuleToggle(ruleId);
  }, []);

  const handleSplitReorder = useCallback((fromIndex: number, toIndex: number) => {
    commitRuleReorder(fromIndex, toIndex);
  }, []);

  const handleGridMoveByKeyboard = useCallback((ruleId: string, direction: -1 | 1) => {
    const rules = useConfigStore.getState().rulesSettings.rules;
    const fromIndex = rules.findIndex((r) => r.id === ruleId);
    if (fromIndex < 0) return;
    const toIndex = fromIndex + direction;
    if (toIndex < 0 || toIndex >= rules.length) return;
    commitRuleReorder(fromIndex, toIndex);
    window.requestAnimationFrame(() => {
      const handle = document.querySelector<HTMLButtonElement>(
        `[data-rule-grid-handle="${ruleId}"]`
      );
      handle?.focus();
    });
  }, []);

  const handleSplitDuplicate = useCallback(
    (rule: CategorizationRule): string | undefined => {
      const copy = commitRuleDuplicate(rule, validationContext);
      if (!copy) {
        toast.warning("规则校验失败，无法复制该规则");
        return undefined;
      }
      toast.success(`已复制规则「${rule.name}」`);
      return copy.id;
    },
    [validationContext]
  );

  const handleDeleteRule = useCallback(async (ruleId: string) => {
    const rule = useConfigStore.getState().rulesSettings.rules.find((r) => r.id === ruleId);
    if (!rule) return;
    const confirmed = await confirmAction({
      title: "删除规则",
      message: `删除规则「${rule.name}」？删除后可用撤销按钮恢复。`,
      confirmLabel: "删除",
      cancelLabel: "取消",
      destructive: true,
    });
    if (!confirmed) return;
    commitRuleDelete(ruleId, `删除规则「${rule.name}」`);
    toast.success(`已删除规则「${rule.name}」`);
  }, []);

  const handleSplitPreview = useCallback(
    (ruleId: string, filter: RuleHitFilter, isDraft?: boolean) => {
      setPreviewState({ ruleId, filter, isDraft });
    },
    []
  );

  const handleSplitCreateDraft = useCallback(async () => {
    const currentDraft = useSnapshotStore.getState().ruleDraft;
    if (currentDraft && !isRuleDraftEmpty(currentDraft)) {
      const confirmed = await confirmAction({
        title: "替换草稿",
        message: "当前有未完成的草稿，用新草稿替换？",
        confirmLabel: "替换",
        cancelLabel: "取消",
        destructive: true,
      });
      if (!confirmed) return;
    }
    setRuleDraft(createRuleDraft(rulesSettings.defaultMinThreshold || 2));
  }, [rulesSettings.defaultMinThreshold, setRuleDraft]);

  const handleSplitDraftChange = useCallback(
    (nextDraft: CategorizationRule) => {
      setRuleDraft(nextDraft);
    },
    [setRuleDraft]
  );

  const handleSplitCreateFromDraft = useCallback(
    (draft: CategorizationRule): string | null => {
      const cleaned = cleanRuleForCommit({ ...draft, enabled: true });
      const validation = validateRules([cleaned], validationContext);
      if (!validation.valid) return null;
      const created = commitRuleAdd(cleaned, `创建规则「${cleaned.name}」`);
      if (created) {
        setRuleDraft(null);
        toast.success(`已创建规则「${created.name}」`);
        return created.id;
      }
      return null;
    },
    [validationContext, setRuleDraft]
  );

  const handleSplitMergeDraft = useCallback(
    (targetRuleId: string, draft: CategorizationRule) => {
      const merged = commitRuleMergeDraft(targetRuleId, draft, validationContext);
      if (merged) {
        setRuleDraft(null);
        toast.success(`已将条件合并到「${merged.name}」`);
      } else {
        toast.warning("合并后的规则未通过校验（如条件数量超过上限），未修改规则");
      }
    },
    [setRuleDraft, validationContext]
  );

  const handleSplitDiscardDraft = useCallback(async () => {
    const currentDraft = useSnapshotStore.getState().ruleDraft;
    if (currentDraft && !isRuleDraftEmpty(currentDraft)) {
      const confirmed = await confirmAction({
        title: "放弃草稿",
        message: "确定放弃当前未完成的草稿？此操作无法撤销。",
        confirmLabel: "放弃草稿",
        cancelLabel: "取消",
        destructive: true,
      });
      if (!confirmed) return;
    }
    setRuleDraft(null);
  }, [setRuleDraft]);

  const previewingRule = previewState
    ? previewState.isDraft
      ? ruleDraft && ruleDraft.id === previewState.ruleId
        ? ruleDraft
        : null
      : rulesSettings.rules.find((r) => r.id === previewState.ruleId) ?? null
    : null;

  const visibleRulesWithIndex = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return rulesSettings.rules
      .map((rawRule, originalIndex) => ({ rawRule, originalIndex }))
      .filter(({ rawRule }) => {
        if (hideDisabled && !rawRule.enabled) return false;
        const stats = previewStats.get(rawRule.id);
        if (onlyWithHits && allTabs.length > 0 && (stats?.effectiveHits || 0) === 0) {
          return false;
        }
        if (ruleFilterMode === "zeroHits" && allTabs.length > 0 && (stats?.effectiveHits || 0) !== 0) {
          return false;
        }
        if (ruleFilterMode === "shadowed" && (!rawRule.enabled || (stats?.shadowedHits || 0) === 0)) {
          return false;
        }
        if (q) {
          const condMatch = (rawRule.conditions || []).some((c) =>
            (c.value || "").toLowerCase().includes(q)
          );
          const nameMatch = (rawRule.name || "").toLowerCase().includes(q);
          const groupMatch = (rawRule.action?.targetPanelName || "").toLowerCase().includes(q);
          const legacyMatch =
            (rawRule.matchDomain || "").toLowerCase().includes(q) ||
            (rawRule.matchKeyword || "").toLowerCase().includes(q);
          if (!condMatch && !nameMatch && !groupMatch && !legacyMatch) return false;
        }
        return true;
      });
  }, [rulesSettings.rules, hideDisabled, onlyWithHits, allTabs.length, previewStats, ruleSearch, ruleFilterMode]);

  const testPanelOptions = useMemo(
    () => Object.entries(panels || {}).map(([id, panel]) => ({ value: id, label: panel?.name || id })),
    [panels]
  );
  const testContainerOptions = useMemo(
    () => Object.entries(containers || {}).map(([id, container]) => ({ value: id, label: container?.name || id })),
    [containers]
  );
  const effectiveTestPanelId =
    testPanelId || (panels?.main ? "main" : testPanelOptions[0]?.value || "");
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
  const ruleTestResult = useMemo(() => {
    if (!isTesterOpen || (!testUrl.trim() && !testTitle.trim())) return null;
    return testTabAgainstRules(testerInput, rulesSettings.rules);
  }, [isTesterOpen, testerInput, testUrl, testTitle, rulesSettings.rules]);
  const testerContainerHint = useMemo(
    () => (isTesterOpen ? getRuleTesterContainerHint(testContainerId, rulesSettings.rules) : null),
    [isTesterOpen, testContainerId, rulesSettings.rules]
  );

  return (
    <div
      style={{
        height: "100%",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: "var(--text-main)",
      }}
    >
      {/* Unified Top Navbar for Rules Management */}
      <div className="sr-page-toolbar"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "0.55rem 1.25rem",
          minHeight: "50px",
          backgroundColor: "var(--bg-surface)",
          borderBottom: "1px solid var(--border-subtle)",
          flexShrink: 0,
          flexWrap: "wrap",
          gap: "0.6rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
          <SidebarDrawerTrigger />
          <h1 style={{ fontSize: "1.05rem", fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>
            规则管理
          </h1>
          {layoutMode === "grid" ? (
            <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
              {rulesSettings.rules.length} 条规则
              {allTabs.length > 0 && (
                <>
                  {" · "}命中 <strong style={{ color: "var(--accent-text)" }}>{totalEffectiveHits}</strong> / {allTabs.length}
                </>
              )}
            </span>
          ) : (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                flexWrap: "wrap",
                fontSize: "0.76rem",
                color: "var(--text-muted)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <span>{rulesSettings.rules.length} 条规则</span>
              <span aria-hidden="true" style={{ opacity: 0.55 }}>·</span>
              <span>{enabledRuleCount} 启用</span>
              <span aria-hidden="true" style={{ opacity: 0.55 }}>·</span>
              {allTabs.length > 0 ? (
                <span>
                  命中 <strong style={{ color: "var(--accent-text)", fontWeight: 700 }}>{totalEffectiveHits}</strong> / {allTabs.length} 标签
                </span>
              ) : (
                <span>未载入快照</span>
              )}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <RuleUndoButton />
          {layoutMode === "grid" && (
            <Button
              variant={isTesterOpen ? "subtle" : "outline"}
              size="xs"
              pill
              onClick={() => setIsTesterOpen((v) => !v)}
              title="单条 URL / 标题规则测试"
            >
              <FlaskConical size={12} />
              <span>测试</span>
            </Button>
          )}
          <Button variant="subtle" size="xs" pill onClick={() => setIsAIChatOpen(true)}>
            <Sparkles size={12} />
            <span>AI 生成</span>
          </Button>

          <Button variant="outline" size="xs" pill onClick={() => fileInputRef.current?.click()}>
            <Upload size={12} />
            <span>导入</span>
          </Button>
          <input ref={fileInputRef} type="file" accept=".json" onChange={handleImport} style={{ display: "none" }} />

          <Button variant="outline" size="xs" pill onClick={handleExport}>
            <Download size={12} />
            <span>导出</span>
          </Button>

          <Button
            variant="solid"
            size="xs"
            pill
            onClick={() => {
              if (layoutMode === "grid") openCreateModal();
              else void handleSplitCreateDraft();
            }}
          >
            <Plus size={12} />
            <span>添加规则</span>
          </Button>

          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => setIsSettingsOpen(true)}
            title="规则管理设置"
            style={{ color: "var(--text-muted)", padding: "0.35rem" }}
          >
            <Settings size={15} />
          </Button>
        </div>
      </div>

      {/* Main Content */}
      {layoutMode === "grid" ? (
        <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
          <div
            style={{
              padding: "1.25rem 2rem 70px",
              maxWidth: "100%",
              width: "100%",
              margin: "0 auto",
            }}
          >
          {/* Search, Filter & Rule Tester Bar */}
          {rulesSettings.rules.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem", marginBottom: "0.85rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                <div style={{ position: "relative", flex: "1 1 220px", maxWidth: "340px" }}>
                  <Search
                    size={13}
                    style={{
                      position: "absolute",
                      left: "0.65rem",
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--text-muted)",
                      pointerEvents: "none",
                    }}
                  />
                  <Input
                    type="text"
                    value={ruleSearch}
                    onChange={(e) => setRuleSearch(e.target.value)}
                    aria-label="搜索规则名称、域名或关键词"
                    placeholder="搜索规则名称、域名或关键词..."
                    style={{ paddingLeft: "1.9rem", fontSize: "0.76rem", height: "30px" }}
                  />
                </div>

                <SegmentGroup
                  value={ruleFilterMode}
                  onChange={setRuleFilterMode}
                  options={[
                    { value: "all", label: "全部" },
                    { value: "zeroHits", label: "0 命中" },
                    { value: "shadowed", label: "被抢占" },
                  ]}
                  size="sm"
                  ariaLabel="规则筛选"
                />
              </div>

              {isTesterOpen && (
                <div
                  style={{
                    padding: "0.75rem 0.9rem",
                    borderRadius: "0.75rem",
                    backgroundColor: "var(--bg-card)",
                    border: "1px solid var(--accent-border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                    <span style={{ fontSize: "0.76rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                      <FlaskConical size={13} style={{ color: "var(--accent)" }} />
                      单条 URL 规则测试（按优先级顺序求值）
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsTesterOpen(false)}
                      aria-label="关闭测试器"
                      title="关闭测试器"
                      style={{ background: "transparent", border: "none", color: "var(--text-muted)", cursor: "pointer", padding: "2px" }}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                  <div data-rule-tester-grid="" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.5rem" }}>
                    <Input
                      type="text"
                      value={testUrl}
                      onChange={(e) => setTestUrl(e.target.value)}
                      placeholder="粘贴测试 URL，例如 https://github.com/vercel/next.js/issues"
                      aria-label="测试 URL"
                      style={{ fontSize: "0.75rem", height: "30px" }}
                    />
                    <Input
                      type="text"
                      value={testTitle}
                      onChange={(e) => setTestTitle(e.target.value)}
                      placeholder="可选：测试标题"
                      aria-label="测试标题"
                      style={{ fontSize: "0.75rem", height: "30px" }}
                    />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "0.5rem" }}>
                    <UnifiedSelect
                      value={effectiveTestPanelId || TARGET_NONE}
                      onChange={(val) => setTestPanelId(val === TARGET_NONE ? "" : val)}
                      options={
                        testPanelOptions.length > 0
                          ? testPanelOptions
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
                        ...testContainerOptions,
                      ]}
                      ariaLabel="测试容器"
                      controlWidth="100%"
                    />
                  </div>
                  {testerContainerHint && (
                    <div role="status" style={{ fontSize: "0.72rem", color: "var(--warning)" }}>
                      {testerContainerHint}
                    </div>
                  )}
                  {ruleTestResult && (
                    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.4rem", fontSize: "0.73rem" }}>
                      {ruleTestResult.winningRule ? (
                        <>
                          <Badge variant="subtle" size="sm" style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" }}>
                            优先命中：#{ruleTestResult.winningIndex + 1} {ruleTestResult.winningRule.name}（
                            {ACTION_LABELS[ruleTestResult.winningRule.action?.type || "group"]}）
                          </Badge>
                          {ruleTestResult.matchedRules.length > 1 && (
                            <span style={{ color: "var(--text-muted)" }}>
                              同时匹配但被抢占：
                              {ruleTestResult.matchedRules
                                .slice(1)
                                .map((m) => `#${m.index + 1} ${m.rule.name}`)
                                .join("、")}
                            </span>
                          )}
                        </>
                      ) : (
                        <span style={{ color: "var(--text-muted)" }}>未命中任何已启用规则</span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}


            {visibleRulesWithIndex.length === 0 ? (
              <EmptyState bordered title="当前筛选条件下暂无规则" />
            ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(215px, 1fr))",
              gap: "0.75rem",
            }}
          >
            {visibleRulesWithIndex.map(({ rawRule, originalIndex }) => (
              <RuleGridCard
                key={rawRule.id}
                rawRule={rawRule}
                originalIndex={originalIndex}
                stats={previewStats.get(rawRule.id)}
                hasTabs={allTabs.length > 0}
                showSampleTitles={showSampleTitles}
                isDragReady={dragReadyIdx === originalIndex}
                isDragging={draggedRuleIdx === originalIndex}
                isDragTarget={dragOverRuleIdx === originalIndex && draggedRuleIdx !== originalIndex}
                onToggle={handleSplitToggle}
                onPreview={handleGridPreview}
                onEdit={handleOpenEdit}
                onDuplicate={handleDuplicateRule}
                onDelete={handleDeleteRule}
                onJumpToWorkbench={handleJumpToWorkbench}
                onMoveByKeyboard={handleGridMoveByKeyboard}
                onDragReadyChange={setDragReadyIdx}
                onDragStartIdx={handleDragStartRule}
                onDragOverIdx={handleDragOverRuleIdx}
                onDropIdx={handleDropRuleAt}
                onDragEnd={handleDragEnd}
              />
            ))}
          </div>
            )}
          </div>
        </div>
      ) : (
        <RulesSplitList
          rules={rulesSettings.rules}
          previewStats={previewStats}
          hasSnapshot={allTabs.length > 0}
          tabs={allTabs}
          panels={rawSnapshot?.panels}
          containers={rawSnapshot?.containers}
          defaultMinThreshold={rulesSettings.defaultMinThreshold || 2}
          validationContext={validationContext}
          eligibility={eligibility}
          crossPanelMerge={crossPanelMerge}
          createGroupTabs={createGroupTabs}
          hideDisabled={hideDisabled}
          onlyWithHits={onlyWithHits}
          onChangeHideDisabled={(value) => setUISettings({ rulesHideDisabled: value })}
          onChangeOnlyWithHits={(value) => setUISettings({ rulesOnlyWithHits: value })}
          draft={ruleDraft}
          onDraftChange={handleSplitDraftChange}
          onCreateDraft={() => {
            void handleSplitCreateDraft();
          }}
          onCreateFromDraft={handleSplitCreateFromDraft}
          onMergeDraft={handleSplitMergeDraft}
          onDiscardDraft={handleSplitDiscardDraft}
          onCommitRule={handleSplitCommitRule}
          onToggle={handleSplitToggle}
          onReorder={handleSplitReorder}
          onDuplicate={handleSplitDuplicate}
          onDelete={handleDeleteRule}
          onPreview={handleSplitPreview}
          onJumpToWorkbench={handleJumpToWorkbench}
          onSortByHits={handleSortByHits}
          onDisableZeroHits={handleDisableZeroHits}
          onResetDefaultRules={handleResetDefaultRules}
        />
      )}

      {importSource && <RuleImportModal source={importSource} onClose={() => setImportSource(null)} />}

      {/* Shared Create/Edit DSL Modal */}
      <RuleEditorModal
        isOpen={editorState.isOpen}
        initialRule={editorState.rule}
        isNew={editorState.isNew}
        panels={panels}
        containers={containers}
        snapshotTabs={allTabs}
        validationContext={validationContext}
        existingRules={rulesSettings.rules}
        onClose={() => setEditorState({ isOpen: false, isNew: true, rule: null })}
        onSave={handleSaveModal}
        onMergeIntoExisting={handleMergeIntoExisting}
      />

      {/* AI Rule Generator Chat Hop-up Modal */}
      <AIRulesChatModal isOpen={isAIChatOpen} onClose={() => setIsAIChatOpen(false)} />

      {/* Rules Settings Hop-up Modal */}
      <RulesSettingsHopup
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        hasSnapshot={allTabs.length > 0}
        tabs={allTabs}
      />

      {/* Rule Matched Tabs Hop-up */}
      {previewState && previewingRule && (
        <RuleHitHopup
          key={`${previewState.ruleId}:${previewState.filter}`}
          rule={previewingRule}
          rules={rulesSettings.rules}
          tabs={allTabs}
          panels={rawSnapshot?.panels}
          eligibility={eligibility}
          isDraft={Boolean(previewState.isDraft)}
          initialFilter={previewState.filter}
          onClose={() => setPreviewState(null)}
          onJumpToWorkbench={previewState.isDraft ? undefined : handleJumpToWorkbench}
          onExcludeDomain={
            previewState.isDraft
              ? undefined
              : (domain) => {
                  const updated = commitRuleExcludeDomain(previewingRule.id, domain);
                  if (updated) toast.success(`已将 ${domain} 加入排除条件`);
                }
          }
        />
      )}

      <RuleBatchReviewModal review={review} onClose={closeReview} onConfirm={confirmReview} />
    </div>
  );
}
