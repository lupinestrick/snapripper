"use client";

import React, { useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { UnifiedSelect } from "@/components/ui/select";
import { useConfigStore, WorkbenchPanelLayout, DEFAULT_AI_TAGGING_CONFIG } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { runBatchTabTagging } from "@/services/aiTaggingService";
import { checkAICallLimits } from "@/services/aiService";
import { toast } from "@/store/useFeedbackStore";
import { X, Settings, PanelLeft, PanelTop, ChevronDownSquare, LayoutList, Tag, Loader2, Trash2 } from "lucide-react";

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

export function WorkbenchSettingsModal({ isOpen, onClose }: WorkbenchSettingsModalProps) {
  const {
    uiSettings,
    setUISettings,
    cascadeSelectChildren,
    setCascadeSelectChildren,
    aiTaggingConfig,
    setAITaggingConfig,
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
  } = useConfigStore();

  const { rawSnapshot, rootNodes, aiTabTags, setAiTabTags, clearAiTabTags } = useSnapshotStore();
  const [isTagging, setIsTagging] = useState(false);
  const [taggingProgressText, setTaggingProgressText] = useState("");
  const taggingAbortRef = useRef<AbortController | null>(null);

  const taggingConfig = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;
  const allTabs = useMemo(() => flattenTabTree(rootNodes), [rootNodes]);
  const taggedCount = Object.keys(aiTabTags || {}).length;
  const currentLayout: WorkbenchPanelLayout = uiSettings?.workbenchPanelLayout || "sidebar";
  const currentDensity = uiSettings?.workbenchDensity || "compact";
  const currentUrlDisplay = uiSettings?.workbenchUrlDisplay || "domain";
  const showIndentGuides = uiSettings?.workbenchShowIndentGuides ?? true;
  const dimExempt = uiSettings?.workbenchDimExempt ?? false;
  const showAiTags = uiSettings?.workbenchShowAiTags ?? true;
  const rowActionsMode = uiSettings?.workbenchRowActionsMode || "dynamic";
  const hideEmptyPanels = uiSettings?.hideEmptyPanels ?? false;

  const handleRunBatchTagging = async () => {
    if (isTagging) {
      taggingAbortRef.current?.abort();
      return;
    }
    if (!rawSnapshot || allTabs.length === 0) return;

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    const controller = new AbortController();
    taggingAbortRef.current = controller;
    setIsTagging(true);
    setTaggingProgressText("准备中…");
    try {
      const result = await runBatchTabTagging(
        allTabs,
        { ...aiConfig, callSettings: aiCallSettings },
        taggingConfig,
        {
          signal: controller.signal,
          onUsage: (u) => recordAIUsage(u),
          onProgress: (p) => {
            setTaggingProgressText(`${p.currentBatch}/${p.totalBatches}`);
            setAiTabTags(p.tagsMap);
          },
        }
      );
      setAiTabTags(result.tabTags);
      if (result.failedBatches > 0) {
        toast.warning(`已完成 ${result.taggedCount}/${result.totalEligible} 个标签页打标（${result.failedBatches} 批失败）`);
      } else {
        toast.success(`已完成 ${result.taggedCount} 个标签页的 AI 打标`);
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        toast.info("已中止 AI 打标");
      } else {
        toast.error(`AI 打标失败: ${err?.message || "请求异常"}`);
      }
    } finally {
      taggingAbortRef.current = null;
      setIsTagging(false);
      setTaggingProgressText("");
    }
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
                  <X size={15} />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            {/* Body */}
            <div style={{ padding: "1.1rem", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1.1rem" }}>
              {/* 1. Panel Layout Mode */}
              <div>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.5rem" }}>
                  面板排列方式
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "0.45rem" }}>
                  {LAYOUT_OPTIONS.map((opt) => {
                    const active = currentLayout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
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

              {/* 2. Interface Display Options */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem", display: "flex", flexDirection: "column", gap: "0.7rem" }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)" }}>
                  界面显示
                </div>

                {/* Density */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>列表密度</span>
                  <div style={{ display: "inline-flex", gap: "0.3rem", backgroundColor: "var(--bg-surface)", padding: "0.2rem", borderRadius: "0.55rem", border: "1px solid var(--border-subtle)" }}>
                    {[
                      { id: "compact" as const, label: "紧凑" },
                      { id: "comfortable" as const, label: "舒适" },
                    ].map((opt) => {
                      const active = currentDensity === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setUISettings({ workbenchDensity: opt.id })}
                          style={{
                            padding: "0.22rem 0.6rem",
                            borderRadius: "0.4rem",
                            border: "none",
                            backgroundColor: active ? "var(--accent-subtle)" : "transparent",
                            color: active ? "var(--accent-text)" : "var(--text-muted)",
                            fontSize: "0.73rem",
                            fontWeight: active ? 600 : 500,
                            cursor: "pointer",
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* URL Display */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>网址显示</span>
                  <div style={{ display: "inline-flex", gap: "0.25rem", backgroundColor: "var(--bg-surface)", padding: "0.2rem", borderRadius: "0.55rem", border: "1px solid var(--border-subtle)" }}>
                    {[
                      { id: "domain" as const, label: "仅域名" },
                      { id: "full" as const, label: "完整 URL" },
                      { id: "hidden" as const, label: "隐藏" },
                    ].map((opt) => {
                      const active = currentUrlDisplay === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setUISettings({ workbenchUrlDisplay: opt.id })}
                          style={{
                            padding: "0.22rem 0.55rem",
                            borderRadius: "0.4rem",
                            border: "none",
                            backgroundColor: active ? "var(--accent-subtle)" : "transparent",
                            color: active ? "var(--accent-text)" : "var(--text-muted)",
                            fontSize: "0.73rem",
                            fontWeight: active ? 600 : 500,
                            cursor: "pointer",
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Row Actions Display */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>行尾操作按钮</span>
                  <div style={{ display: "inline-flex", gap: "0.25rem", backgroundColor: "var(--bg-surface)", padding: "0.2rem", borderRadius: "0.55rem", border: "1px solid var(--border-subtle)" }}>
                    {[
                      { id: "show" as const, label: "显示" },
                      { id: "hide" as const, label: "隐藏" },
                      { id: "dynamic" as const, label: "动态" },
                    ].map((opt) => {
                      const active = rowActionsMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setUISettings({ workbenchRowActionsMode: opt.id })}
                          style={{
                            padding: "0.22rem 0.55rem",
                            borderRadius: "0.4rem",
                            border: "none",
                            backgroundColor: active ? "var(--accent-subtle)" : "transparent",
                            color: active ? "var(--accent-text)" : "var(--text-muted)",
                            fontSize: "0.73rem",
                            fontWeight: active ? 600 : 500,
                            cursor: "pointer",
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Display Toggles */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.48rem" }}>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>显示树形缩进引导线</span>
                    <input
                      type="checkbox"
                      checked={showIndentGuides}
                      onChange={(e) => setUISettings({ workbenchShowIndentGuides: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>弱化豁免与置顶标签页</span>
                    <input
                      type="checkbox"
                      checked={dimExempt}
                      onChange={(e) => setUISettings({ workbenchDimExempt: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>行内显示 AI 标签胶囊</span>
                    <input
                      type="checkbox"
                      checked={showAiTags}
                      onChange={(e) => setUISettings({ workbenchShowAiTags: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>隐藏空面板（0 个标签页）</span>
                    <input
                      type="checkbox"
                      checked={hideEmptyPanels}
                      onChange={(e) => setUISettings({ hideEmptyPanels: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                </div>
              </div>

              {/* 3. Interaction */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem" }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.6rem" }}>
                  交互选项
                </div>
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "0.78rem",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <span>勾选父项时联动子项</span>
                  <input
                    type="checkbox"
                    checked={cascadeSelectChildren}
                    onChange={(e) => setCascadeSelectChildren(e.target.checked)}
                    style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                  />
                </label>
              </div>

              {/* 3. AI Tab Tagging Action & Options */}
              <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.9rem", display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontSize: "0.78rem", fontWeight: 600, color: "var(--text-main)" }}>
                    <Tag size={13} style={{ color: "var(--accent)" }} />
                    <span>AI 标签页打标</span>
                  </div>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.74rem", color: taggingConfig.enabled ? "var(--accent-text)" : "var(--text-muted)", cursor: "pointer" }}>
                    <span>{taggingConfig.enabled ? "已启用" : "未启用"}</span>
                    <input
                      type="checkbox"
                      checked={taggingConfig.enabled}
                      onChange={(e) => setAITaggingConfig({ enabled: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                  <Button
                    type="button"
                    size="xs"
                    pill
                    variant={isTagging ? "subtle" : "solid"}
                    disabled={!taggingConfig.enabled || !rawSnapshot || allTabs.length === 0}
                    onClick={handleRunBatchTagging}
                    style={{ fontSize: "0.74rem" }}
                  >
                    {isTagging ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
                    <span>
                      {isTagging
                        ? `打标中 ${taggingProgressText}（点击中止）`
                        : taggedCount > 0
                          ? `重新打标（已标 ${taggedCount} 页）`
                          : "运行 AI 打标"}
                    </span>
                  </Button>
                  {taggedCount > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      pill
                      variant="ghost"
                      onClick={() => {
                        clearAiTabTags();
                        toast.info("已清空 AI 标签");
                      }}
                      style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}
                    >
                      <Trash2 size={12} />
                      <span>清空打标</span>
                    </Button>
                  )}
                </div>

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

                <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", opacity: taggingConfig.enabled ? 1 : 0.6 }}>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>严格锁定固定词表</span>
                    <input
                      type="checkbox"
                      checked={taggingConfig.strictVocabulary}
                      onChange={(e) => setAITaggingConfig({ strictVocabulary: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>跳过置顶与浏览器内部页</span>
                    <input
                      type="checkbox"
                      checked={taggingConfig.skipPinnedAndExempt}
                      onChange={(e) => setAITaggingConfig({ skipPinnedAndExempt: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
                  <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--text-muted)", cursor: "pointer" }}>
                    <span>附带域名与路径辅助判断</span>
                    <input
                      type="checkbox"
                      checked={taggingConfig.includeUrls}
                      onChange={(e) => setAITaggingConfig({ includeUrls: e.target.checked })}
                      style={{ accentColor: "var(--accent-solid)", cursor: "pointer" }}
                    />
                  </label>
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
