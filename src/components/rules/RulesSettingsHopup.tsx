"use client";

import React from "react";
import type { SideberyTab } from "@/types/sidebery";
import { RuleUndoButton } from "./RuleUndoButton";
import { RuleBatchReviewModal } from "./RuleBatchReviewModal";
import { useRuleBatchActions } from "./useRuleBatchActions";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useConfigStore, RulesLayoutMode } from "@/store/useConfigStore";
import {
  X,
  SlidersHorizontal,
  Columns2,
  LayoutGrid,
  ArrowDownWideNarrow,
  EyeOff,
  RotateCcw,
} from "lucide-react";

interface RulesSettingsHopupProps {
  isOpen: boolean;
  onClose: () => void;
  hasSnapshot: boolean;
  tabs: SideberyTab[];
}

export function RulesSettingsHopup({
  isOpen,
  onClose,
  hasSnapshot,
  tabs,
}: RulesSettingsHopupProps) {
  const {
    uiSettings,
    setUISettings,
    rulesSettings,
    setRulesSettings,
    exemptPinned,
    setExemptPinned,
    exemptInternalPages,
    setExemptInternalPages,
  } = useConfigStore();

  const {
    review,
    closeReview,
    confirmReview,
    handleSortByHits,
    handleDisableZeroHits,
    handleResetDefaultRules,
  } = useRuleBatchActions(tabs);

  if (!isOpen) return null;

  const closeSettings = () => { closeReview(); onClose(); };

  const currentLayout: RulesLayoutMode = uiSettings?.rulesLayoutMode || "list";

  return (
    <>
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && closeSettings()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        <Dialog.Content
          className="max-h-[86vh] w-[92vw] max-w-[460px] rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_40px_rgba(0,0,0,0.45)]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.8rem]">
            <div className="flex items-center gap-[0.45rem]">
              <SlidersHorizontal size={15} className="text-[var(--accent)]" />
              <Dialog.Title className="text-[0.9rem] font-semibold">规则管理设置</Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={closeSettings} className="p-1">
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Body */}
          <div className="flex flex-col gap-[1.05rem] overflow-y-auto px-[1.15rem] py-[1.05rem]">
            {/* 1. Layout & Display */}
            <div>
              <div className="mb-[0.45rem] text-[0.78rem] font-semibold">
                卡片与显示布局
              </div>
              <div className="mb-[0.6rem] grid grid-cols-2 gap-[0.45rem]">
                {(
                  [
                    { id: "list" as RulesLayoutMode, label: "双栏主从", icon: <Columns2 size={14} /> },
                    { id: "grid" as RulesLayoutMode, label: "多列卡片", icon: <LayoutGrid size={14} /> },
                  ] as const
                ).map((opt) => {
                  const active = currentLayout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setUISettings({ rulesLayoutMode: opt.id })}
                      className={cn(
                        "flex cursor-pointer items-center justify-center gap-[0.4rem] rounded-[0.6rem] border px-[0.6rem] py-[0.55rem] text-[0.76rem]",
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

              <div className="flex flex-col gap-[0.4rem]">
                {[
                  {
                    label: "隐藏已禁用规则",
                    checked: Boolean(uiSettings?.rulesHideDisabled),
                    onChange: (v: boolean) => setUISettings({ rulesHideDisabled: v }),
                  },
                  {
                    label: "仅显示当前快照有命中的规则",
                    checked: Boolean(uiSettings?.rulesOnlyWithHits),
                    onChange: (v: boolean) => setUISettings({ rulesOnlyWithHits: v }),
                  },
                  {
                    label: "显示命中标签示例标题",
                    checked: Boolean(uiSettings?.rulesShowSampleTitles),
                    onChange: (v: boolean) => setUISettings({ rulesShowSampleTitles: v }),
                  },
                ].map((item) => (
                  <SwitchRow
                    key={item.label}
                    variant="inline"
                    fontSize="0.76rem"
                    label={item.label}
                    checked={item.checked}
                    onChange={item.onChange}
                  />
                ))}
              </div>
            </div>

            {/* 2. Engine Global Parameters */}
            <div className="border-t border-[var(--border-subtle)] pt-[0.9rem]">
              <div className="mb-2 text-[0.78rem] font-semibold">
                规则引擎参数
              </div>

              <div className="flex flex-col gap-[0.45rem]">
                <div className="flex items-center justify-between rounded-[0.5rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.65rem] py-[0.45rem] text-[0.76rem]">
                  <span>默认最小成组阈值</span>
                  <Input
                    type="number"
                    min={1}
                    max={20}
                    size="sm"
                    value={rulesSettings.defaultMinThreshold}
                    onChange={(e) =>
                      setRulesSettings({ defaultMinThreshold: Math.max(1, parseInt(e.target.value, 10) || 1) })
                    }
                    className="w-[58px] p-[0.18rem] text-center text-[0.74rem]"
                  />
                </div>

                {[
                  {
                    label: "保留已有 Group 为整体",
                    checked: rulesSettings.treatExistingGroupsAsUnit,
                    onChange: (v: boolean) => setRulesSettings({ treatExistingGroupsAsUnit: v }),
                  },
                  {
                    label: "跳过已固定标签 (Pinned)",
                    checked: exemptPinned,
                    onChange: (v: boolean) => setExemptPinned(v),
                  },
                  {
                    label: "跳过浏览器内部页面",
                    checked: exemptInternalPages,
                    onChange: (v: boolean) => setExemptInternalPages(v),
                  },
                ].map((item) => (
                  <SwitchRow
                    key={item.label}
                    variant="inline"
                    fontSize="0.76rem"
                    label={item.label}
                    checked={item.checked}
                    onChange={item.onChange}
                  />
                ))}
              </div>
            </div>

            {/* 3. Quick Batch Tools */}
            <div className="border-t border-[var(--border-subtle)] pt-[0.9rem]">
              <div className="mb-2 text-[0.78rem] font-semibold">
                快捷批量管理
              </div>
              <div className="flex flex-wrap gap-[0.4rem]">
                <RuleUndoButton />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  disabled={!hasSnapshot}
                  onClick={handleSortByHits}
                  aria-label="按命中数排序"
                  title="按当前快照命中数量从高到低重排优先级"
                >
                  <ArrowDownWideNarrow size={12} />
                  <span>按命中数排序</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  disabled={!hasSnapshot}
                  onClick={handleDisableZeroHits}
                  aria-label="停用零匹配规则"
                  title="仅停用完全无匹配的规则，不停用被前置规则遮蔽的规则"
                >
                  <EyeOff size={12} />
                  <span>停用零匹配规则</span>
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={handleResetDefaultRules}
                  className="text-muted-foreground"
                >
                  <RotateCcw size={12} />
                  <span>恢复默认规则</span>
                </Button>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.7rem]">
            <Button variant="solid" size="xs" pill onClick={closeSettings}>
              完成
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
    <RuleBatchReviewModal review={review} onClose={closeReview} onConfirm={confirmReview} />
    </>
  );
}
