"use client";

import { RuleImportModal } from "./RuleImportModal";
import { RuleUndoButton } from "./RuleUndoButton";
import { getRuleValidationContext } from "@/services/ruleValidation";

import React, { useState, useRef, useMemo, useDeferredValue, useCallback } from "react";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { toast } from "@/store/useFeedbackStore";
import { CategorizationRule, RuleActionType } from "@/types/sidebery";
import { flattenTabTree } from "@/services/snapshotParser";
import {
  formatRuleConditionsCompact,
  mergeRuleConditions,
  normalizeRuleToDSL,
  previewRulesOnTabs,
  RulePreviewStats,
} from "@/services/ruleEngine";
import { AIRulesChatModal } from "./AIRulesChatModal";
import { RuleEditorModal } from "./RuleEditorModal";
import { RulesSettingsHopup } from "./RulesSettingsHopup";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { Dialog } from "@/components/ui/dialog";
import { matchTabWithRule } from "@/services/ruleEngine";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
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
  Ban,
  ArrowUp,
  ArrowDown,
  Settings,
  GripVertical,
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
  onDelete: (id: string) => void;
  onJumpToWorkbench: (ruleId: string) => void;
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
  onDelete,
  onJumpToWorkbench,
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
      onClick={() => onToggle(rule.id)}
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
      title="点击启用/停用规则 · 按住左下把手拖动调整优先级"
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
        {/* Top row: color dot + full-width title */}
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
          <span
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
            <Badge
              variant="subtle"
              size="sm"
              onClick={
                displayHits > 0
                  ? (e) => {
                      e.stopPropagation();
                      onJumpToWorkbench(rule.id);
                    }
                  : undefined
              }
              title={displayHits > 0 ? "在工作台筛选命中标签页" : undefined}
              style={{
                fontSize: "0.64rem",
                cursor: displayHits > 0 ? "pointer" : undefined,
                backgroundColor:
                  rule.enabled && displayHits > 0 ? "var(--accent-subtle)" : "var(--bg-subtle)",
                color:
                  rule.enabled && displayHits > 0 ? "var(--accent-text)" : "var(--text-muted)",
                opacity: rule.enabled ? 1 : 0.75,
              }}
            >
              命中 {displayHits}
              {rule.enabled && stats.shadowedHits > 0 ? ` (冲突 ${stats.shadowedHits})` : ""}
            </Badge>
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
        <span
          onMouseDown={(e) => {
            e.stopPropagation();
            onDragReadyChange(originalIndex);
          }}
          onMouseUp={() => onDragReadyChange(null)}
          onClick={(e) => e.stopPropagation()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.25rem",
            fontSize: "0.66rem",
            color: "var(--text-muted)",
            cursor: "grab",
            padding: "2px 4px",
          }}
          title="按住拖动调整优先级"
        >
          <GripVertical size={13} />
          <span>#{originalIndex + 1}</span>
        </span>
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
            <Eye size={13} />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onEdit(rule)}
            style={{ padding: "0.25rem" }}
            title="编辑"
          >
            <Edit3 size={13} />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={() => onDelete(rule.id)}
            style={{ padding: "0.25rem", color: "var(--text-muted)" }}
            title="删除"
          >
            <Trash2 size={13} />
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
    addRule,
    updateRule,
    deleteRule,
    toggleRule,
    reorderRules,
    exportRulesJSON,
    setActivePage,
  } = useConfigStore();

  const { rawSnapshot, rootNodes, setRuleFilter } = useSnapshotStore();
  const panels = rawSnapshot?.panels || {};
  const containers = rawSnapshot?.containers || {};
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [importSource, setImportSource] = useState<{ name: string; json: string } | null>(null);
  const [isAIChatOpen, setIsAIChatOpen] = useState(false);
  const [previewingRule, setPreviewingRule] = useState<CategorizationRule | null>(null);
  const [previewSearch, setPreviewSearch] = useState("");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [draggedRuleIdx, setDraggedRuleIdx] = useState<number | null>(null);
  const [dragOverRuleIdx, setDragOverRuleIdx] = useState<number | null>(null);
  const [dragReadyIdx, setDragReadyIdx] = useState<number | null>(null);
  const [editorState, setEditorState] = useState<{
    isOpen: boolean;
    isNew: boolean;
    rule: Omit<CategorizationRule, "id"> | CategorizationRule | null;
  }>({ isOpen: false, isNew: true, rule: null });

  const allTabs = useMemo(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );

  const deferredRules = useDeferredValue(rulesSettings.rules);

  const previewStats = useMemo(
    () => previewRulesOnTabs(allTabs, deferredRules),
    [allTabs, deferredRules]
  );

  const handleOpenEdit = useCallback(
    (rule: CategorizationRule) => {
      setEditorState({ isOpen: true, isNew: false, rule: normalizeRuleToDSL(rule) });
    },
    []
  );

  const handleJumpToWorkbench = useCallback(
    (ruleId: string) => {
      setRuleFilter(ruleId);
      setActivePage("workbench");
    },
    [setRuleFilter, setActivePage]
  );

  const handleDropRuleAt = useCallback(
    (targetIdx: number) => {
      if (draggedRuleIdx !== null && draggedRuleIdx !== targetIdx) {
        reorderRules(draggedRuleIdx, targetIdx);
      }
      setDraggedRuleIdx(null);
      setDragOverRuleIdx(null);
      setDragReadyIdx(null);
    },
    [draggedRuleIdx, reorderRules]
  );

  const handleDragEnd = useCallback(() => {
    setDraggedRuleIdx(null);
    setDragOverRuleIdx(null);
    setDragReadyIdx(null);
  }, []);

  const totalEffectiveHits = useMemo(() => {
    let sum = 0;
    for (const s of previewStats.values()) sum += s.effectiveHits;
    return sum;
  }, [previewStats]);

  const handleExport = () => {
    const jsonStr = exportRulesJSON();
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `snapripper-rules-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      setImportSource({ name: file.name, json: String(event.target?.result || "") });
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

  const openEditModal = (rule: CategorizationRule) => {
    setEditorState({
      isOpen: true,
      isNew: false,
      rule,
    });
  };

  const handleSaveModal = (saved: Omit<CategorizationRule, "id"> | CategorizationRule) => {
    if (editorState.isNew) {
      addRule(saved as Omit<CategorizationRule, "id">);
    } else if ("id" in saved) {
      updateRule(saved.id, saved);
    }
  };

  const handleMergeIntoExisting = (targetRuleId: string, incoming: Omit<CategorizationRule, "id">) => {
    const target = rulesSettings.rules.find((r) => r.id === targetRuleId);
    if (!target) return;
    const merged = mergeRuleConditions(target, incoming);
    updateRule(targetRuleId, merged);
    toast.success(`已将条件合并到「${target.name}」`);
  };

  const layoutMode = uiSettings?.rulesLayoutMode || "list";
  const hideDisabled = Boolean(uiSettings?.rulesHideDisabled);
  const onlyWithHits = Boolean(uiSettings?.rulesOnlyWithHits);
  const showSampleTitles = Boolean(uiSettings?.rulesShowSampleTitles);

  const visibleRulesWithIndex = useMemo(() => {
    return rulesSettings.rules
      .map((rawRule, originalIndex) => ({ rawRule, originalIndex }))
      .filter(({ rawRule }) => {
        if (hideDisabled && !rawRule.enabled) return false;
        if (onlyWithHits && allTabs.length > 0) {
          const hits = previewStats.get(rawRule.id)?.effectiveHits || 0;
          if (hits === 0) return false;
        }
        return true;
      });
  }, [rulesSettings.rules, hideDisabled, onlyWithHits, allTabs.length, previewStats]);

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
          <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
            {rulesSettings.rules.length} 条规则
            {allTabs.length > 0 && (
              <>
                {" · "}命中 <strong style={{ color: "var(--accent-text)" }}>{totalEffectiveHits}</strong> / {allTabs.length}
              </>
            )}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
          <RuleUndoButton />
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

          <Button variant="solid" size="xs" pill onClick={openCreateModal}>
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

      {/* Scrollable Body */}
      <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        <div
          style={{
            padding: "1.25rem 2rem 70px",
            maxWidth: layoutMode === "grid" ? "100%" : "920px",
            width: "100%",
            margin: "0 auto",
          }}
        >

      {/* Rules List or Grid */}
      {visibleRulesWithIndex.length === 0 ? (
        <EmptyState bordered title="当前筛选条件下暂无规则" />
      ) : layoutMode === "grid" ? (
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
              onToggle={toggleRule}
              onPreview={setPreviewingRule}
              onEdit={handleOpenEdit}
              onDelete={deleteRule}
              onJumpToWorkbench={handleJumpToWorkbench}
              onDragReadyChange={setDragReadyIdx}
              onDragStartIdx={setDraggedRuleIdx}
              onDragOverIdx={(idx) => {
                if (draggedRuleIdx !== null) setDragOverRuleIdx(idx);
              }}
              onDropIdx={handleDropRuleAt}
              onDragEnd={handleDragEnd}
            />
          ))}
        </div>
      ) : (
        <div
          style={{
            borderRadius: "0.9rem",
            border: "1px solid var(--border-card)",
            backgroundColor: "var(--bg-surface)",
            overflow: "hidden",
          }}
        >
          {visibleRulesWithIndex.map(({ rawRule, originalIndex }, idx) => {
            const rule = normalizeRuleToDSL(rawRule);
            const stats = previewStats.get(rule.id);
            const chips = formatRuleConditionsCompact(rule);
            const actionType: RuleActionType = rule.action?.type || "group";
            const isDragTarget = dragOverRuleIdx === originalIndex && draggedRuleIdx !== originalIndex;

            return (
              <div
                key={rule.id}
                draggable={dragReadyIdx === originalIndex}
                onDragStart={(e) => {
                  if (dragReadyIdx !== originalIndex) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", rule.id);
                  setDraggedRuleIdx(originalIndex);
                }}
                onDragOver={(e) => {
                  if (draggedRuleIdx === null) return;
                  e.preventDefault();
                  setDragOverRuleIdx(originalIndex);
                }}
                onDragLeave={() => {
                  if (dragOverRuleIdx === originalIndex) {
                    setDragOverRuleIdx(null);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedRuleIdx !== null && draggedRuleIdx !== originalIndex) {
                    reorderRules(draggedRuleIdx, originalIndex);
                  }
                  setDraggedRuleIdx(null);
                  setDragOverRuleIdx(null);
                  setDragReadyIdx(null);
                }}
                onDragEnd={() => {
                  setDraggedRuleIdx(null);
                  setDragOverRuleIdx(null);
                  setDragReadyIdx(null);
                }}
                style={{
                  padding: "0.8rem 1rem",
                  borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                  borderBottom: isDragTarget ? "2px solid var(--accent-solid)" : "2px solid transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  opacity: draggedRuleIdx === originalIndex ? 0.45 : rule.enabled ? 1 : 0.55,
                  backgroundColor: isDragTarget
                    ? "var(--accent-subtle)"
                    : rule.enabled
                      ? "var(--bg-card)"
                      : "transparent",
                  transition: "background-color 0.12s ease, opacity 0.12s ease",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", minWidth: 0, flex: 1 }}>
                  <span
                    onMouseDown={() => setDragReadyIdx(originalIndex)}
                    onMouseUp={() => setDragReadyIdx(null)}
                    title="按住拖拽调整优先级"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text-muted)",
                      cursor: "grab",
                      padding: "2px",
                      flexShrink: 0,
                    }}
                  >
                    <GripVertical size={15} />
                  </span>

                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={() => toggleRule(rule.id)}
                    style={{ cursor: "pointer", width: 15, height: 15, accentColor: "var(--accent-solid)", flexShrink: 0 }}
                  />

                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      backgroundColor: rule.color || "var(--accent)",
                      flexShrink: 0,
                    }}
                  />

                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.35rem" }}>
                      <span style={{ fontWeight: 600, fontSize: "0.88rem", color: "var(--text-main)" }}>
                        {rule.name}
                      </span>

                      <Badge variant="subtle" size="sm" style={{ fontSize: "0.66rem" }}>
                        {ACTION_LABELS[actionType]}
                      </Badge>

                      <Badge variant="outline" size="sm" style={{ fontSize: "0.65rem" }}>
                        {rule.matchMode === "all" ? "AND" : "OR"}
                      </Badge>

                      {allTabs.length > 0 && stats && (
                        <Badge
                          variant="subtle"
                          size="sm"
                          onClick={
                            (rule.enabled ? stats.effectiveHits : stats.potentialHits) > 0
                              ? () => handleJumpToWorkbench(rule.id)
                              : undefined
                          }
                          title={
                            (rule.enabled ? stats.effectiveHits : stats.potentialHits) > 0
                              ? "在工作台筛选命中标签页"
                              : undefined
                          }
                          style={{
                            fontSize: "0.66rem",
                            cursor:
                              (rule.enabled ? stats.effectiveHits : stats.potentialHits) > 0
                                ? "pointer"
                                : undefined,
                            backgroundColor:
                              rule.enabled && stats.effectiveHits > 0
                                ? "var(--accent-subtle)"
                                : "var(--bg-subtle)",
                            color:
                              rule.enabled && stats.effectiveHits > 0
                                ? "var(--accent-text)"
                                : "var(--text-muted)",
                            opacity: rule.enabled ? 1 : 0.75,
                          }}
                        >
                          命中 {rule.enabled ? stats.effectiveHits : stats.potentialHits}
                          {rule.enabled && stats.shadowedHits > 0 ? ` (冲突 ${stats.shadowedHits})` : ""}
                        </Badge>
                      )}
                    </div>

                    {chips.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem", marginTop: "0.35rem" }}>
                        {chips.slice(0, 4).map((chip, cIdx) => (
                          <span
                            key={cIdx}
                            style={{
                              fontSize: "0.67rem",
                              padding: "1px 6px",
                              borderRadius: "4px",
                              backgroundColor: "var(--bg-subtle)",
                              color: "var(--text-muted)",
                              maxWidth: "280px",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={chip}
                          >
                            {chip}
                          </span>
                        ))}
                        {chips.length > 4 && (
                          <span style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>
                            +{chips.length - 4}
                          </span>
                        )}
                      </div>
                    )}

                    {showSampleTitles && stats && stats.sampleTitles.length > 0 && (
                      <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", marginTop: "0.3rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        示例：{stats.sampleTitles.slice(0, 2).join(" / ")}
                      </div>
                    )}
                  </div>
                </div>

                {/* Priority & Edit/Delete Controls */}
                <div style={{ display: "flex", alignItems: "center", gap: "0.15rem", flexShrink: 0 }}>
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    disabled={originalIndex === 0}
                    onClick={() => reorderRules(originalIndex, originalIndex - 1)}
                    style={{ padding: "0.3rem" }}
                    title="上移优先级"
                  >
                    <ArrowUp size={13} />
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    disabled={originalIndex === rulesSettings.rules.length - 1}
                    onClick={() => reorderRules(originalIndex, originalIndex + 1)}
                    style={{ padding: "0.3rem" }}
                    title="下移优先级"
                  >
                    <ArrowDown size={13} />
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => setPreviewingRule(rule)}
                    style={{ padding: "0.35rem" }}
                    title="查看命中标签"
                  >
                    <Eye size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => openEditModal(rule)}
                    style={{ padding: "0.35rem" }}
                    title="编辑"
                  >
                    <Edit3 size={14} />
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => deleteRule(rule.id)}
                    style={{ padding: "0.35rem", color: "var(--text-muted)" }}
                    title="删除"
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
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
        validationContext={getRuleValidationContext(rawSnapshot)}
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
        </div>
      </div>
      {/* Rule Matched Tabs Hop-up Modal */}
      {previewingRule && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) {
              setPreviewingRule(null);
              setPreviewSearch("");
            }
          }}
        >
          <Dialog.Backdrop style={{ zIndex: 130 }} />
          <Dialog.Positioner style={{ zIndex: 140 }}>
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
                    {previewingRule.name} · 命中标签
                  </Dialog.Title>
                </div>
                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" title="关闭" style={{ width: 28, height: 28, padding: 0 }}>
                    <X size={16} />
                  </Button>
                </Dialog.CloseTrigger>
              </header>

              {(() => {
                const evaluablePreviewRule = { ...previewingRule, enabled: true };
                const allMatched = allTabs.filter((tab) => matchTabWithRule(tab, evaluablePreviewRule));
                const q = previewSearch.trim().toLowerCase();
                const filtered = q
                  ? allMatched.filter(
                      (t) =>
                        (t.title || "").toLowerCase().includes(q) ||
                        (t.url || "").toLowerCase().includes(q)
                    )
                  : allMatched;
                const panelNameMap = new Map<string, string>(
                  Object.values(rawSnapshot?.panels || {}).map((p: any) => [p.id, p.name])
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
                        value={previewSearch}
                        onChange={(e) => setPreviewSearch(e.target.value)}
                        placeholder="按标题或 URL 搜索命中标签..."
                        style={{ flex: 1, fontSize: "0.78rem" }}
                      />
                      <Badge variant="subtle" size="sm">
                        {q ? `${filtered.length} / ${allMatched.length}` : `${allMatched.length} 页`}
                      </Badge>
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
                          {allMatched.length === 0 ? "当前快照中没有命中该规则的标签页" : "没有符合搜索条件的标签页"}
                        </div>
                      ) : (
                        filtered.map((tab, idx) => {
                          let domain = "";
                          try {
                            domain = new URL(tab.url).hostname.replace(/^www\./, "");
                          } catch {
                            domain = "";
                          }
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
                                  <Badge variant="subtle" size="sm" style={{ fontSize: "0.65rem", flexShrink: 0 }}>
                                    {panelLabel}
                                  </Badge>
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

                              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  title="复制 URL"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(tab.url);
                                    toast.success("已复制 URL");
                                  }}
                                  style={{ width: 26, height: 26, padding: 0 }}
                                >
                                  <Copy size={13} />
                                </Button>
                                {domain && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    title={`排除域名 ${domain}`}
                                    onClick={() => {
                                      const nextConditions = [
                                        ...(previewingRule.conditions || []),
                                        {
                                          id: `cond_${Date.now()}`,
                                          field: "domain" as const,
                                          operator: "notContains" as const,
                                          value: domain,
                                        },
                                      ];
                                      const updated: CategorizationRule = {
                                        ...previewingRule,
                                        conditions: nextConditions,
                                      };
                                      updateRule(previewingRule.id, updated);
                                      setPreviewingRule(updated);
                                      toast.success(`已将 ${domain} 加入排除条件`);
                                    }}
                                    style={{ width: 26, height: 26, padding: 0, color: "var(--danger)" }}
                                  >
                                    <Ban size={13} />
                                  </Button>
                                )}
                              </div>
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
    </div>
  );
}
