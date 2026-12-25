"use client";

import React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { UnifiedSelect } from "@/components/ui/select";
import { SegmentGroup } from "@/components/ui/segment-group";
import { SwitchRow } from "@/components/ui/switch";
import { ProgressBar } from "@/components/ui/progress";
import { useConfigStore, WorkbenchPanelLayout, WorkbenchStyle } from "@/store/useConfigStore";
import { useGlobalAiTaggingRunner } from "@/hooks/useGlobalAiTaggingRunner";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import {
  X,
  Settings,
  PanelLeft,
  PanelTop,
  ChevronDownSquare,
  LayoutList,
  ListTree,
  Table2,
  Kanban,
  Tag,
  Loader2,
  Trash2,
} from "lucide-react";

interface WorkbenchSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const LAYOUT_OPTIONS: {
  id: WorkbenchPanelLayout;
  label: string;
  icon: React.ReactNode;
}[] = [
  { id: "vertical", label: "纵向排布", icon: <PanelLeft size={14} /> },
  { id: "horizontal", label: "横向排布", icon: <PanelTop size={14} /> },
  { id: "dropdown", label: "下拉菜单", icon: <ChevronDownSquare size={14} /> },
  { id: "sidebar", label: "插入导航栏", icon: <LayoutList size={14} /> },
];

const STYLE_OPTIONS: {
  id: WorkbenchStyle;
  label: string;
  hint: string;
  icon: React.ReactNode;
}[] = [
  { id: "classic", label: "经典树形", hint: "单列树 + 侧栏面板", icon: <ListTree size={16} /> },
  { id: "ledger", label: "表格清单", hint: "密集表格 + 面板页签", icon: <Table2 size={16} /> },
  { id: "board", label: "分栏看板", hint: "面板列 + 筛选列", icon: <Kanban size={16} /> },
];

export function WorkbenchSettingsModal({ isOpen, onClose }: WorkbenchSettingsModalProps) {
  const {
    uiSettings,
    setUISettings,
    cascadeSelectChildren,
    setCascadeSelectChildren,
  } = useConfigStore();

  const {
    taggingConfig,
    setAITaggingConfig,
    rawSnapshot,
    allTabs,
    taggedCount,
    untaggedCount,
    aiTaggingTask,
    isTagging,
    progressText: taggingProgressText,
    progressPct: taggingProgressPct,
    runBatchTagging: handleRunBatchTagging,
    clearAiTabTags,
  } = useGlobalAiTaggingRunner("workbench", isOpen);
  const currentStyle: WorkbenchStyle = uiSettings?.workbenchStyle || "classic";
  const currentLayout: WorkbenchPanelLayout = uiSettings?.workbenchPanelLayout || "sidebar";
  const currentDensity = uiSettings?.workbenchDensity || "compact";
  const currentUrlDisplay = uiSettings?.workbenchUrlDisplay || "domain";
  const showIndentGuides = uiSettings?.workbenchShowIndentGuides ?? true;
  const dimExempt = uiSettings?.workbenchDimExempt ?? false;
  const showAiTags = uiSettings?.workbenchShowAiTags ?? true;
  const rowActionsMode = uiSettings?.workbenchRowActionsMode || "dynamic";
  const hideEmptyPanels = uiSettings?.hideEmptyPanels ?? false;

  const handleClearAiTabTags = async () => {
    if (isTagging) return;
    const count = taggedCount;
    const confirmed = await confirmAction({
      title: "清空 AI 标签",
      message: `确定要清空全部 ${count} 个标签页的 AI 标签吗？此操作不可撤销。`,
      confirmLabel: "清空",
      destructive: true,
    });
    if (!confirmed) return;
    clearAiTabTags();
    toast.info("已清空 AI 标签");
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        {isOpen && (
          <Dialog.Content
            style={{
              maxWidth: "460px",
              width: "92vw",
              maxHeight: "85vh",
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
                padding: "0.8rem 1.15rem",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: "var(--bg-surface)",
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <Settings size={15} style={{ color: "var(--accent)" }} />
                <Dialog.Title style={{ fontSize: "0.9rem", fontWeight: 600 }}>工作台设置</Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={onClose}
                  style={{ color: "var(--text-muted)", padding: "4px" }}
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            {/* Body */}
            <div style={{ flex: 1, minHeight: 0, padding: "1.1rem", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1.1rem" }}>
              {/* 1. Workbench Style */}
              <div>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.5rem" }}>
                  工作台风格
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.45rem" }}>
                  {STYLE_OPTIONS.map((opt) => {
                    const active = currentStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        title={opt.hint}
                        onClick={() => setUISettings({ workbenchStyle: opt.id })}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: "0.3rem",
                          padding: "0.6rem 0.4rem",
                          borderRadius: "0.65rem",
                          border: "1px solid",
                          borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)",
                          backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                          color: active ? "var(--accent-text)" : "var(--text-muted)",
                          fontSize: "0.75rem",
                          fontWeight: active ? 600 : 500,
                          cursor: "pointer",
                          transition: "all 0.12s ease",
                        }}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                        <span style={{ fontSize: "0.66rem", fontWeight: 400, opacity: 0.8 }}>{opt.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Panel Layout Mode (classic style only) */}
              <div
                style={{
                  borderTop: "1px solid var(--border-subtle)",
                  paddingTop: "0.9rem",
                  opacity: currentStyle === "classic" ? 1 : 0.5,
                }}
              >
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.5rem" }}>
                  面板排列方式
                  {currentStyle !== "classic" && (
                    <span style={{ fontSize: "0.68rem", fontWeight: 400, color: "var(--text-muted)", marginLeft: "0.4rem" }}>
                      仅经典树形生效
                    </span>
                  )}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: "0.45rem" }}>
                  {LAYOUT_OPTIONS.map((opt) => {
                    const active = currentLayout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setUISettings({ workbenchPanelLayout: opt.id })}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: "0.35rem",
                          padding: "0.6rem 0.4rem",
                          borderRadius: "0.65rem",
                          border: "1px solid",
                          borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)",
                          backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                          color: active ? "var(--accent-text)" : "var(--text-muted)",
                          fontSize: "0.75rem",
                          fontWeight: active ? 600 : 500,
                          cursor: "pointer",
                          transition: "all 0.12s ease",
                        }}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Interface Display Options */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)" }}>
                  界面显示
                </div>

                {/* Density */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>列表密度</span>
                  <SegmentGroup
                    size="sm"
                    ariaLabel="列表密度"
                    value={currentDensity}
                    onChange={(val) => setUISettings({ workbenchDensity: val })}
                    options={[
                      { value: "compact", label: "紧凑" },
                      { value: "comfortable", label: "舒适" },
                    ]}
                  />
                </div>

                {/* URL Display */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>网址显示</span>
                  <SegmentGroup
                    size="sm"
                    ariaLabel="网址显示"
                    value={currentUrlDisplay}
                    onChange={(val) => setUISettings({ workbenchUrlDisplay: val })}
                    options={[
                      { value: "domain", label: "仅域名" },
                      { value: "full", label: "完整 URL" },
                      { value: "hidden", label: "隐藏" },
                    ]}
                  />
                </div>

                {/* Row Actions Display */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>行尾操作按钮</span>
                  <SegmentGroup
                    size="sm"
                    ariaLabel="行尾操作按钮"
                    value={rowActionsMode}
                    onChange={(val) => setUISettings({ workbenchRowActionsMode: val })}
                    options={[
                      { value: "show", label: "显示" },
                      { value: "hide", label: "隐藏" },
                      { value: "dynamic", label: "动态" },
                    ]}
                  />
                </div>

                {/* Display Toggles */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                  <SwitchRow
                    variant="inline"
                    label="显示树形缩进引导线"
                    checked={showIndentGuides}
                    onChange={(v) => setUISettings({ workbenchShowIndentGuides: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    label="弱化豁免与置顶标签页"
                    checked={dimExempt}
                    onChange={(v) => setUISettings({ workbenchDimExempt: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    label="行内显示 AI 标签胶囊"
                    checked={showAiTags}
                    onChange={(v) => setUISettings({ workbenchShowAiTags: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    label="隐藏空面板（0 个标签页）"
                    checked={hideEmptyPanels}
                    onChange={(v) => setUISettings({ hideEmptyPanels: v })}
                  />
                </div>
              </div>

              {/* 4. Interaction */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem" }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.6rem" }}>
                  交互选项
                </div>
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="勾选父项时联动子项"
                  checked={cascadeSelectChildren}
                  onChange={setCascadeSelectChildren}
                />
              </div>

              {/* 5. AI Tab Tagging Action & Options */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem", display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)" }}>
                    <Tag size={13} style={{ color: "var(--accent)" }} />
                    <span>AI 标签页打标</span>
                  </div>
                  <SwitchRow
                    variant="inline"
                    fontSize="0.74rem"
                    label={taggingConfig.enabled ? "已启用" : "未启用"}
                    checked={taggingConfig.enabled}
                    onChange={(v) => setAITaggingConfig({ enabled: v })}
                  />
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                  <Button
                    type="button"
                    size="xs"
                    pill
                    variant={isTagging ? "subtle" : "solid"}
                    disabled={(!isTagging && !taggingConfig.enabled) || !rawSnapshot || allTabs.length === 0}
                    onClick={() => handleRunBatchTagging(!isTagging && taggedCount > 0 && untaggedCount > 0)}
                    style={{ fontSize: "0.74rem" }}
                  >
                    {isTagging ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
                    <span>
                      {isTagging
                        ? aiTaggingTask.phase === "verify"
                          ? `复核中 ${taggingProgressText}（点击中止）`
                          : `打标中 ${taggingProgressText}（点击中止）`
                        : taggedCount > 0 && untaggedCount > 0
                          ? `增量补标 (${untaggedCount})`
                          : taggedCount > 0
                            ? `重新打标（已标 ${taggedCount} 页）`
                            : "运行 AI 打标"}
                    </span>
                  </Button>
                  {!isTagging && taggedCount > 0 && untaggedCount > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      pill
                      variant="outline"
                      disabled={!taggingConfig.enabled || !rawSnapshot || allTabs.length === 0}
                      onClick={() => handleRunBatchTagging(false)}
                      style={{ fontSize: "0.72rem" }}
                    >
                      全量重标
                    </Button>
                  )}
                  {taggedCount > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      pill
                      variant="ghost"
                      disabled={isTagging}
                      onClick={handleClearAiTabTags}
                      style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}
                    >
                      <Trash2 size={12} />
                      <span>清空打标</span>
                    </Button>
                  )}
                </div>

                {isTagging && (
                  <ProgressBar
                    size="sm"
                    value={taggingProgressPct}
                    label={
                      aiTaggingTask.phase === "verify"
                        ? `自检复核中 (${aiTaggingTask.verifyCandidatesCount || 0} 疑难页)`
                        : "批处理打标中"
                    }
                    valueText={taggingProgressText}
                  />
                )}

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                    opacity: taggingConfig.enabled ? 1 : 0.6,
                  }}
                >
                  <UnifiedSelect
                    label="每批处理页数"
                    value={String(taggingConfig.batchSize)}
                    onChange={(val) => setAITaggingConfig({ batchSize: Number(val) })}
                    options={[40, 60, 80, 100, 120, 160, 200].map((n) => ({
                      label: `${n} 页 / 批`,
                      value: String(n),
                    }))}
                  />

                  <UnifiedSelect
                    label="每页最多标签数"
                    value={String(taggingConfig.maxTagsPerTab)}
                    onChange={(val) => setAITaggingConfig({ maxTagsPerTab: Number(val) })}
                    options={[
                      { label: "1 个（仅主标签）", value: "1" },
                      { label: "2 个（推荐）", value: "2" },
                      { label: "3 个（多维标签）", value: "3" },
                    ]}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", opacity: taggingConfig.enabled ? 1 : 0.6 }}>
                  <SwitchRow
                    variant="inline"
                    fontSize="0.75rem"
                    label="严格锁定固定词表"
                    checked={taggingConfig.strictVocabulary}
                    onChange={(v) => setAITaggingConfig({ strictVocabulary: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    fontSize="0.75rem"
                    label="跳过置顶与浏览器内部页"
                    checked={taggingConfig.skipPinnedAndExempt}
                    onChange={(v) => setAITaggingConfig({ skipPinnedAndExempt: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    fontSize="0.75rem"
                    label="附带域名与路径辅助判断"
                    checked={taggingConfig.includeUrls}
                    onChange={(v) => setAITaggingConfig({ includeUrls: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    fontSize="0.75rem"
                    label="微簇双向协同（按簇分批并共享语境）"
                    checked={taggingConfig.clusterCoupling ?? true}
                    onChange={(v) => setAITaggingConfig({ clusterCoupling: v })}
                  />
                  <SwitchRow
                    variant="inline"
                    fontSize="0.75rem"
                    label="低置信与簇冲突自检复核"
                    checked={Boolean(taggingConfig.verifyLowConfidenceTags)}
                    onChange={(v) => setAITaggingConfig({ verifyLowConfidenceTags: v })}
                  />
                </div>
              </div>
            </div>

            {/* Footer */}
            <div
              style={{
                padding: "0.75rem 1.15rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                justifyContent: "flex-end",
                flexShrink: 0,
              }}
            >
              <Button variant="solid" size="xs" pill onClick={onClose}>
                完成
              </Button>
            </div>
          </Dialog.Content>
        )}
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
