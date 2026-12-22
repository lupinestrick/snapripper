"use client";

import React, { useState } from "react";
import { Trash2, Pin, PinOff, FolderInput, FolderPlus, Tag, Loader2, X, BookmarkPlus } from "lucide-react";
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
  const isTagging = aiTaggingTask.isRunning;

  const panels = rawSnapshot?.panels ? (Object.values(rawSnapshot.panels) as any[]) : [];
  const taggingCfg = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;

  // Only tabs that still exist in the current tree are actionable, so stale or
  // hidden selection ids never drive batch actions or the selection count.
  const validSelectedIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const t of flattenTabTree(rootNodes)) {
      const id = String(t.id);
      if (selectedIds.has(id)) ids.add(id);
    }
    return ids;
  }, [rootNodes, selectedIds]);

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
    const allTabs = flattenTabTree(rootNodes);
    const targetTabs = allTabs.filter((t) => validSelectedIds.has(String(t.id)));
    if (targetTabs.length === 0) return;

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    try {
      const result = await startGlobalAiTagging({
        tabs: targetTabs,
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

  if (validSelectedIds.size === 0) return null;

  return (
    <div
      className="sr-float-bar-in"
      role="toolbar"
      aria-label="批量操作"
      style={{
        position: "absolute",
        bottom: "1rem",
        left: "50%",
        transform: "translateX(-50%)",
        maxWidth: "calc(100% - 1.5rem)",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-card)",
        boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.3)",
        borderRadius: "1rem",
        padding: "0.35rem 0.85rem",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.4rem",
        zIndex: 50,
      }}
    >
      <div style={{ fontSize: "0.76rem", fontWeight: 600, color: "var(--accent)", padding: "0 0.25rem" }}>
         {validSelectedIds.size}
      </div>

      <div style={{ height: "1rem", width: "1px", backgroundColor: "var(--border-subtle)" }} />

      <Button
        size="xs"
        pill
        onClick={handleDeleteSelected}
        style={{
          backgroundColor: "var(--danger-subtle)",
          color: "var(--danger)",
          borderColor: "var(--danger-border)",
        }}
      >
        <Trash2 size={12} aria-hidden="true" />
        <span>删除</span>
      </Button>

      <Button
        size="xs"
        pill
        onClick={() => markSelectedPinned(true)}
        style={{
          backgroundColor: "var(--warning-subtle)",
          color: "var(--warning)",
          borderColor: "var(--warning-border)",
        }}
      >
        <Pin size={12} aria-hidden="true" />
        <span>固定</span>
      </Button>

      <Button size="xs" pill onClick={() => markSelectedPinned(false)}>
        <PinOff size={12} aria-hidden="true" />
        <span>解固</span>
      </Button>

      {panels.length > 0 && (
        <Menu.Root
          positioning={{ placement: "top-start", gutter: 8 }}
          onSelect={({ value }) => moveSelectedToPanel(value)}
        >
          <Menu.Trigger asChild>
            <Button size="xs" pill style={{ color: "var(--accent)" }}>
              <FolderInput size={12} aria-hidden="true" />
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
          <Button size="xs" pill>
            <FolderPlus size={12} aria-hidden="true" />
            <span>建为分组</span>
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

      {taggingCfg.enabled && (
        <Button
          size="xs"
          pill
          disabled={isTagging}
          onClick={handleTagSelected}
          style={{ color: "var(--accent)" }}
        >
          {isTagging ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Tag size={12} aria-hidden="true" />}
          <span>{isTagging ? "打标中…" : "AI 打标"}</span>
        </Button>
      )}

      <Button
        size="xs"
        pill
        onClick={() => {
          const allTabs = flattenTabTree(rootNodes);
          const picked = allTabs.filter((t) => validSelectedIds.has(String(t.id)));
          const draft = buildDraftRuleFromTabs(picked);
          setPendingDraftRule(draft);
          setActivePage("rules");
        }}
        title="从当前选中标签页提炼并创建规则"
      >
        <BookmarkPlus size={12} aria-hidden="true" />
        <span>存为规则</span>
      </Button>

      <Tooltip content="取消选择">
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={clearSelection}
          aria-label="取消选择"
          title="取消选择"
          style={{ width: "24px", height: "24px", padding: 0, color: "var(--text-muted)" }}
        >
          <X size={13} aria-hidden="true" />
        </Button>
      </Tooltip>
    </div>
  );
}
