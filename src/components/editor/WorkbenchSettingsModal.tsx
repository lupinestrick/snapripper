"use client";

import React from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { UnifiedSelect } from "@/components/ui/select";
import { SegmentGroup } from "@/components/ui/segment-group";
import { SwitchRow } from "@/components/ui/switch";
import { ProgressBar } from "@/components/ui/progress";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { cn } from "@/lib/utils";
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
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        {isOpen && (
          <Dialog.Content
            className="w-[92vw] max-w-[460px] max-h-[85vh] rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_40px_rgba(0,0,0,0.45)]"
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.8rem]">
              <div className="flex items-center gap-[0.45rem]">
                <Settings size={15} className="text-[var(--accent)]" />
                <Dialog.Title className="text-[0.9rem] font-semibold">工作台设置</Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={onClose}
                  className="p-1 text-muted-foreground"
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            {/* Body */}
            <div className="flex min-h-0 flex-1 flex-col gap-[1.1rem] overflow-y-auto p-[1.1rem]">
              {/* 1. Workbench Style */}
              <div>
                <div className="mb-2 text-[0.78rem] font-semibold text-foreground">
                  工作台风格
                </div>
                <div className="grid grid-cols-3 gap-[0.45rem]">
                  {STYLE_OPTIONS.map((opt) => {
                    const active = currentStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        title={opt.hint}
                        onClick={() => setUISettings({ workbenchStyle: opt.id })}
                        className={cn(
                          "flex cursor-pointer flex-col items-center justify-center gap-[0.3rem] rounded-[0.65rem] border px-[0.4rem] py-[0.6rem] text-[0.75rem] transition-all duration-150",
                          active
                            ? "border-primary bg-accent font-semibold text-accent-foreground"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-muted-foreground"
                        )}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                        <span className="text-[0.66rem] font-normal opacity-80">{opt.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Panel Layout Mode (classic style only) */}
              <div
                className={cn(
                  "border-t border-[var(--border-subtle)] pt-[0.9rem]",
                  currentStyle === "classic" ? "opacity-100" : "opacity-50"
                )}
              >
                <div className="mb-2 text-[0.78rem] font-semibold text-foreground">
                  面板排列方式
                  {currentStyle !== "classic" && (
                    <span className="ml-[0.4rem] text-[0.68rem] font-normal text-muted-foreground">
                      仅经典树形生效
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-[0.45rem]">
                  {LAYOUT_OPTIONS.map((opt) => {
                    const active = currentLayout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setUISettings({ workbenchPanelLayout: opt.id })}
                        className={cn(
                          "flex cursor-pointer flex-col items-center justify-center gap-[0.35rem] rounded-[0.65rem] border px-[0.4rem] py-[0.6rem] text-[0.75rem] transition-all duration-150",
                          active
                            ? "border-primary bg-accent font-semibold text-accent-foreground"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-muted-foreground"
                        )}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Interface Display Options */}
              <div className="flex flex-col gap-[0.7rem] border-t border-[var(--border-subtle)] pt-[0.9rem]">
                <div className="text-[0.78rem] font-semibold text-foreground">
                  界面显示
                </div>

                {/* Density */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.76rem] text-muted-foreground">列表密度</span>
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.76rem] text-muted-foreground">网址显示</span>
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.76rem] text-muted-foreground">行尾操作按钮</span>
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
                <div className="flex flex-col gap-[0.4rem]">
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
              <div className="border-t border-[var(--border-subtle)] pt-[0.9rem]">
                <div className="mb-[0.6rem] text-[0.78rem] font-semibold text-foreground">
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
              <div className="flex flex-col gap-[0.65rem] border-t border-[var(--border-subtle)] pt-[0.9rem]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-[0.35rem] text-[0.78rem] font-semibold text-foreground">
                    <Tag size={13} className="text-[var(--accent)]" />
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

                <div className="flex flex-wrap items-center gap-[0.45rem]">
                  <Button
                    type="button"
                    size="xs"
                    pill
                    variant={isTagging ? "subtle" : "solid"}
                    disabled={(!isTagging && !taggingConfig.enabled) || !rawSnapshot || allTabs.length === 0}
                    onClick={() => handleRunBatchTagging(!isTagging && taggedCount > 0 && untaggedCount > 0)}
                    className="text-[0.74rem]"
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
                      className="text-[0.72rem]"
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
                      className="text-[0.72rem] text-muted-foreground"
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
                  className={cn(
                    "flex flex-col gap-[0.55rem]",
                    taggingConfig.enabled ? "opacity-100" : "opacity-60"
                  )}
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

                <div
                  className={cn(
                    "flex flex-col gap-[0.4rem]",
                    taggingConfig.enabled ? "opacity-100" : "opacity-60"
                  )}
                >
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
            <div className="flex shrink-0 justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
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
