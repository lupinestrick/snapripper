"use client";

import React, { useMemo, useState } from "react";
import { useConfigStore, DEFAULT_AI_DROPDOWN_SETTINGS } from "@/store/useConfigStore";
import { getAPIKeySlot, getOrderedModelsForSlot, getProviderMeta, isActiveModel } from "@/services/aiService";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Check, ChevronDown, Pin, SlidersHorizontal } from "lucide-react";

interface AIModelDropdownProps {
  placement?: "bottom-start" | "bottom-end";
  compact?: boolean;
  onOpenSettings?: () => void;
}

/**
 * 可复用的供应商与置顶模型下拉选择器（供 AI 架构师与规则助手共用）
 */
export function AIModelDropdown({
  placement = "bottom-start",
  compact = false,
  onOpenSettings,
}: AIModelDropdownProps) {
  const {
    aiConfig,
    aiDropdownSettings,
    togglePinnedModel,
    selectAIModel,
    switchAIProvider,
  } = useConfigStore();

  const [open, setOpen] = useState(false);

  const currentProviderDef = getProviderMeta(aiConfig, aiConfig.provider);
  const dropdownCfg = aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS;
  const allProviderKeys = useMemo(
    () => (aiConfig.customProviders || []).map((c) => c.id),
    [aiConfig.customProviders]
  );
  const hasProviders = allProviderKeys.length > 0;
  const visibleProviders = dropdownCfg.visibleProviders?.length
    ? dropdownCfg.visibleProviders.filter((id) => allProviderKeys.includes(id))
    : allProviderKeys;
  const currentSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
  const pinnedModels = aiConfig.pinnedModels?.[currentSlot] || [];
  const pinnedSet = useMemo(() => new Set(pinnedModels), [pinnedModels]);
  const dropdownModels = useMemo(() => getOrderedModelsForSlot(aiConfig), [aiConfig]);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      positioning={{ placement, gutter: 6 }}
      lazyMount
      unmountOnExit
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-[0.3rem] overflow-hidden whitespace-nowrap font-semibold text-foreground",
            compact
              ? "rounded-[0.55rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.65rem] py-[0.32rem] text-[0.78rem]"
              : cn(
                  "rounded-lg border-0 px-[0.55rem] py-1 text-[0.84rem]",
                  open ? "bg-muted" : "bg-transparent"
                )
          )}
          title="切换供应商与模型"
        >
          <span className="shrink-0">{hasProviders ? currentProviderDef.name : "未添加供应商"}</span>
          {hasProviders && (
            <span
              className={cn(
                "overflow-hidden text-ellipsis font-normal text-muted-foreground",
                compact ? "text-[0.72rem]" : "text-[0.74rem]"
              )}
            >
              ({aiConfig.model || currentProviderDef.model})
            </span>
          )}
          <ChevronDown
            size={13}
            className={cn(
              "shrink-0 text-muted-foreground transition-transform duration-150 ease-in-out",
              open ? "rotate-180" : "rotate-0"
            )}
          />
        </button>
      </Popover.Trigger>

      <Popover.Positioner style={{ zIndex: 1300 }}>
        <Popover.Content className="flex w-[300px] max-w-[88vw] flex-col overflow-hidden">
          {/* Providers Switcher */}
          <div className="flex flex-col gap-[0.35rem] border-b border-[var(--border-subtle)] px-[0.7rem] py-[0.6rem]">
            <span className="text-[0.68rem] font-semibold text-muted-foreground">
              供应商
            </span>
            <div className="flex flex-wrap gap-1">
              {!hasProviders ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings?.();
                  }}
                  className="cursor-pointer rounded-full border border-dashed border-[var(--accent-border)] bg-accent px-2.5 py-1 text-[0.72rem] font-semibold text-accent-foreground"
                >
                  + 前往添加供应商
                </button>
              ) : (
                visibleProviders.map((pKey) => {
                const active = aiConfig.provider === pKey;
                const pMeta = getProviderMeta(aiConfig, pKey);
                return (
                  <button
                    key={pKey}
                    type="button"
                    onClick={() => switchAIProvider(pKey)}
                    className={cn(
                      "cursor-pointer rounded-full border px-2 py-0.5 text-[0.7rem]",
                      active
                        ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
                        : "border-[var(--border-subtle)] bg-card font-normal text-foreground"
                    )}
                  >
                    {pMeta.name}
                  </button>
                );
              })
              )}
            </div>
          </div>

          {/* Models List (Pinned first) */}
          <div className="flex max-h-[230px] flex-col gap-[0.15rem] overflow-y-auto px-2 py-[0.45rem]">
            <div className="flex items-center justify-between px-[0.3rem] py-[0.15rem] text-[0.68rem] font-semibold text-muted-foreground">
              <span>模型 ({dropdownModels.length})</span>
            </div>

            {dropdownModels.map((m) => {
              const isSelected = isActiveModel(aiConfig, m);
              const isPinned = pinnedSet.has(m);
              return (
                <div
                  key={m}
                  className={cn(
                    "flex items-center justify-between gap-[0.35rem] rounded-[0.45rem] px-[0.45rem] py-[0.35rem] text-xs",
                    isSelected
                      ? "bg-accent text-accent-foreground"
                      : "bg-transparent text-foreground"
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`选择模型 ${m}`}
                    onClick={() => {
                      selectAIModel(m);
                      setOpen(false);
                    }}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-[0.3rem] border-0 bg-transparent p-0 text-left font-[inherit] text-[inherit]"
                  >
                    {isPinned && <Pin size={11} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />}
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap font-[ui-monospace,SFMono-Regular,Menlo,monospace]">
                      {m}
                    </span>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePinnedModel(currentSlot, m);
                      }}
                      aria-label={isPinned ? `取消置顶模型 ${m}` : `置顶模型 ${m}`}
                      aria-pressed={isPinned}
                      title={isPinned ? "取消置顶" : "置顶模型"}
                      className={cn(
                        "flex cursor-pointer items-center border-0 bg-transparent p-0.5",
                        isPinned ? "text-[var(--accent)]" : "text-muted-foreground"
                      )}
                    >
                      <Pin size={11} aria-hidden="true" />
                    </button>
                    {isSelected && <Check size={12} aria-hidden="true" className="text-[var(--accent)]" />}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Optional Bottom Settings Trigger */}
          {onOpenSettings && (
            <div className="border-t border-[var(--border-subtle)] bg-card px-[0.6rem] py-[0.45rem]">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                className="flex w-full cursor-pointer items-center justify-center gap-[0.35rem] rounded-[0.45rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-[0.35rem] text-[0.74rem] font-medium text-foreground"
              >
                <SlidersHorizontal size={12} />
                <span>设置</span>
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Positioner>
    </Popover.Root>
  );
}
