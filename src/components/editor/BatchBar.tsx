"use client";

import React, { useState } from "react";
import { Trash2, Pin, PinOff, FolderInput, FolderPlus, Tag, Loader2, X, BookmarkPlus, MoreHorizontal, ChevronDown } from "lucide-react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore, DEFAULT_AI_TAGGING_CONFIG } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { buildDraftRuleFromTabs } from "@/services/ruleEngine";
import { checkAICallLimits } from "@/services/aiService";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Menu } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";

export function BatchBar() {
  const {
    selectedIds,
    clearSelection,
    deleteSelected,
    markSelectedPinned,
    moveSelectedToPanel,
    groupSelectedTabs,
    rootNodes,
    rawSnapshot,
    aiTaggingTask,
    startGlobalAiTagging,
    setPendingDraftRule,
  } = useSnapshotStore();

  const {
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
    aiTaggingConfig,
    setActivePage,
  } = useConfigStore();

  const [groupOpen, setGroupOpen] = useState(false);
  const [groupTitle, setGroupTitle] = useState("新建分组");
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const [isCompact, setIsCompact] = useState(false);
  const isTagging = aiTaggingTask.isRunning;

  const panels = rawSnapshot?.panels ? (Object.values(rawSnapshot.panels) as any[]) : [];
  const taggingCfg = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;

  // Only tabs that still exist in the current tree are actionable, so stale or
  // hidden selection ids never drive batch actions or the selection count.
  const { validSelectedIds, validSelectedTabs, pinState } = React.useMemo(() => {
    const ids = new Set<string>();
    const tabs = [];
    let pinnedCount = 0;
    for (const t of flattenTabTree(rootNodes)) {
      const id = String(t.id);
      if (selectedIds.has(id)) {
        ids.add(id);
        tabs.push(t);
        if (t.pinned) pinnedCount++;
      }
    }
    const state: "all-pinned" | "none-pinned" | "mixed" =
      tabs.length > 0 && pinnedCount === tabs.length
        ? "all-pinned"
        : pinnedCount === 0
          ? "none-pinned"
          : "mixed";
    return { validSelectedIds: ids, validSelectedTabs: tabs, pinState: state };
  }, [rootNodes, selectedIds]);

  const hasVisibleSelection = validSelectedIds.size > 0;

  React.useEffect(() => {
    if (!hasVisibleSelection) return;
    const parent = barRef.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const threshold = taggingCfg.enabled ? 640 : 560;
    const update = () => {
      setIsCompact(parent.clientWidth > 0 && parent.clientWidth < threshold);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [taggingCfg.enabled, hasVisibleSelection]);

  const handleConfirmGroup = () => {
    const groupedCount = groupSelectedTabs(groupTitle);
    if (groupedCount <= 0) {
      toast.warning("没有可创建分组的标签页（置顶标签不可分组）");
      return;
    }
    setGroupOpen(false);
    setGroupTitle("新建分组");
    toast.success("已创建分组");
  };

  const handleDeleteSelected = async () => {
    const count = validSelectedIds.size;
    if (count === 0) return;
    const confirmed = await confirmAction({
      title: "删除选中标签页",
      message: `确定要删除选中的 ${count} 个标签页吗？`,
      confirmLabel: "删除",
      destructive: true,
    });
    if (!confirmed) return;
    deleteSelected();
    toast.success(`已删除 ${count} 个标签页`);
  };

  const handleTagSelected = async () => {
    if (isTagging || !rawSnapshot) return;
    if (validSelectedTabs.length === 0) return;

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    try {
      const result = await startGlobalAiTagging({
        tabs: validSelectedTabs,
        aiConfig: { ...aiConfig, callSettings: aiCallSettings },
        taggingConfig: taggingCfg,
        incremental: false,
        mode: "selected",
        source: "batch",
        onUsage: (u) => recordAIUsage(u),
      });
      if (!result) return;
      if (result.failedBatches > 0) {
        toast.warning(`已为 ${result.taggedCount}/${result.totalEligible} 个选中标签页打标（部分失败）`);
      } else {
        toast.success(`已为 ${result.taggedCount} 个选中标签页打标`);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        toast.error(`AI 打标失败: ${err?.message || "请求异常"}`);
      }
    }
  };

  const handleSaveAsRule = () => {
    const draft = buildDraftRuleFromTabs(validSelectedTabs);
    setPendingDraftRule(draft);
    setActivePage("rules");
  };

  if (validSelectedIds.size === 0) return null;

  return (
    <div
      ref={barRef}
      className="sr-float-bar-in sr-batch-bar"
      role="toolbar"
      aria-label="批量操作"
      style={{
        position: "absolute",
        bottom: "1rem",
        left: "50%",
        transform: "translateX(-50%)",
        maxWidth: "calc(100% - 1.5rem)",
        backgroundColor: "color-mix(in srgb, var(--bg-surface) 92%, transparent)",
        backdropFilter: "blur(12px)",
        border: "1px solid var(--border-subtle)",
        boxShadow: "0 12px 28px -8px color-mix(in srgb, var(--text-main) 18%, transparent), 0 0 0 1px color-mix(in srgb, var(--text-main) 4%, transparent)",
        borderRadius: "9999px",
        padding: "0.3rem 0.5rem 0.3rem 0.85rem",
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "center",
        alignItems: "center",
        gap: "0.15rem",
        overflowX: "auto",
        scrollbarWidth: "none",
        zIndex: 50,
      }}
    >
      <div
        style={{
          fontSize: "0.75rem",
          fontWeight: 600,
          color: "var(--accent-text)",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          paddingRight: "0.4rem",
          flexShrink: 0,
        }}
      >
        已选 {validSelectedIds.size}
      </div>

      <div style={{ height: "0.95rem", width: "1px", backgroundColor: "var(--border-subtle)", margin: "0 0.2rem", flexShrink: 0 }} />

      <Button
        variant="ghost"
        size="xs"
        pill
        onClick={handleDeleteSelected}
        style={{ color: "var(--danger)", flexShrink: 0 }}
      >
        <Trash2 size={13} aria-hidden="true" />
        <span>删除</span>
      </Button>

      {pinState === "mixed" ? (
        <Menu.Root
          positioning={{ placement: "top", gutter: 8 }}
          onSelect={({ value }) => markSelectedPinned(value === "pin")}
        >
          <Menu.Trigger asChild>
            <Button variant="ghost" size="xs" pill style={{ color: "var(--warning)", flexShrink: 0 }}>
              <Pin size={13} aria-hidden="true" />
              <span>固定</span>
              <ChevronDown size={11} aria-hidden="true" style={{ opacity: 0.7 }} />
            </Button>
          </Menu.Trigger>
          <Menu.Positioner>
            <Menu.Content>
              <Menu.Item value="pin">
                <Pin size={13} aria-hidden="true" />
                <span>固定所选</span>
              </Menu.Item>
              <Menu.Item value="unpin">
                <PinOff size={13} aria-hidden="true" />
                <span>取消固定所选</span>
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Menu.Root>
      ) : pinState === "all-pinned" ? (
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={() => markSelectedPinned(false)}
          style={{ color: "var(--text-main)", flexShrink: 0 }}
        >
          <PinOff size={13} aria-hidden="true" />
          <span>解固</span>
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={() => markSelectedPinned(true)}
          style={{ color: "var(--warning)", flexShrink: 0 }}
        >
          <Pin size={13} aria-hidden="true" />
          <span>固定</span>
        </Button>
      )}

      {panels.length > 0 && (
        <Menu.Root
          positioning={{ placement: "top-start", gutter: 8 }}
          onSelect={({ value }) => moveSelectedToPanel(value)}
        >
          <Menu.Trigger asChild>
            <Button variant="ghost" size="xs" pill style={{ color: "var(--text-main)", flexShrink: 0 }}>
              <FolderInput size={13} aria-hidden="true" />
              <span>移至</span>
            </Button>
          </Menu.Trigger>
          <Menu.Positioner>
            <Menu.Content>
              {panels.map((p) => (
                <Menu.Item key={p.id} value={p.id}>
                  <span>{p.name || p.id}</span>
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Positioner>
        </Menu.Root>
      )}

      <Popover.Root
        open={groupOpen}
        onOpenChange={(d) => setGroupOpen(d.open)}
        positioning={{ placement: "top", gutter: 8 }}
      >
        <Popover.Trigger asChild>
          <Button variant="ghost" size="xs" pill style={{ color: "var(--text-main)", flexShrink: 0 }}>
            <FolderPlus size={13} aria-hidden="true" />
            <span>建组</span>
          </Button>
        </Popover.Trigger>
        <Popover.Positioner>
          <Popover.Content style={{ width: "220px", padding: "0.65rem" }}>
            <div style={{ fontSize: "0.74rem", fontWeight: 600, marginBottom: "0.4rem", color: "var(--text-main)" }}>
              分组名称
            </div>
            <div style={{ display: "flex", gap: "0.35rem" }}>
              <Input
                type="text"
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmGroup();
                  }
                }}
                placeholder="输入分组名…"
                aria-label="分组名称"
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "0.28rem 0.5rem",
                  borderRadius: "0.4rem",
                  fontSize: "0.75rem",
                }}
              />
              <Button size="xs" variant="solid" onClick={handleConfirmGroup}>
                确定
              </Button>
            </div>
          </Popover.Content>
        </Popover.Positioner>
      </Popover.Root>

      {!isCompact ? (
        <>
          <div style={{ height: "0.95rem", width: "1px", backgroundColor: "var(--border-subtle)", margin: "0 0.15rem", flexShrink: 0 }} />
          {taggingCfg.enabled && (
            <Button
              variant="ghost"
              size="xs"
              pill
              disabled={isTagging}
              onClick={handleTagSelected}
              style={{ color: "var(--accent-text)", flexShrink: 0 }}
            >
              {isTagging ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Tag size={13} aria-hidden="true" />
              )}
              <span>{isTagging ? "打标中…" : "AI 打标"}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="xs"
            pill
            onClick={handleSaveAsRule}
            title="从当前选中标签页提炼并创建规则"
            style={{ color: "var(--text-main)", flexShrink: 0 }}
          >
            <BookmarkPlus size={13} aria-hidden="true" />
            <span>存为规则</span>
          </Button>
        </>
      ) : (
        <Menu.Root
          positioning={{ placement: "top-end", gutter: 8 }}
          onSelect={({ value }) => {
            if (value === "tag") void handleTagSelected();
            if (value === "rule") handleSaveAsRule();
          }}
        >
          <Menu.Trigger asChild>
            <Button
              variant="ghost"
              size="xs"
              pill
              aria-label="更多操作"
              title={isTagging ? "AI 打标进行中…" : "更多操作"}
              style={{
                width: "26px",
                height: "26px",
                padding: 0,
                color: isTagging ? "var(--accent-text)" : "var(--text-muted)",
                flexShrink: 0,
              }}
            >
              {isTagging ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <MoreHorizontal size={14} aria-hidden="true" />
              )}
            </Button>
          </Menu.Trigger>
          <Menu.Positioner>
            <Menu.Content>
              {taggingCfg.enabled && (
                <Menu.Item value="tag" disabled={isTagging}>
                  {isTagging ? (
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Tag size={13} aria-hidden="true" />
                  )}
                  <span>{isTagging ? "AI 打标中…" : "AI 打标"}</span>
                </Menu.Item>
              )}
              <Menu.Item value="rule">
                <BookmarkPlus size={13} aria-hidden="true" />
                <span>存为规则</span>
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Menu.Root>
      )}

      <div style={{ height: "0.95rem", width: "1px", backgroundColor: "var(--border-subtle)", margin: "0 0.2rem", flexShrink: 0 }} />

      <Tooltip content="取消选择">
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={clearSelection}
          aria-label="取消选择"
          style={{ width: "26px", height: "26px", padding: 0, color: "var(--text-muted)", flexShrink: 0 }}
        >
          <X size={13} aria-hidden="true" />
        </Button>
      </Tooltip>
    </div>
  );
}
