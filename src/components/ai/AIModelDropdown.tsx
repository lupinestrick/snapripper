"use client";

import React, { useMemo, useState } from "react";
import { useConfigStore, DEFAULT_AI_DROPDOWN_SETTINGS } from "@/store/useConfigStore";
import { getAPIKeySlot, getOrderedModelsForSlot, getProviderMeta, isActiveModel } from "@/services/aiService";
import { Popover } from "@/components/ui/popover";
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
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.3rem",
            padding: compact ? "0.32rem 0.65rem" : "0.25rem 0.55rem",
            borderRadius: compact ? "0.55rem" : "8px",
            backgroundColor: compact
              ? "var(--bg-surface)"
              : open
                ? "var(--bg-subtle)"
                : "transparent",
            border: compact ? "1px solid var(--border-subtle)" : "none",
            color: "var(--text-main)",
            fontSize: compact ? "0.78rem" : "0.84rem",
            fontWeight: 600,
            cursor: "pointer",
            whiteSpace: "nowrap",
            maxWidth: "100%",
            minWidth: 0,
            overflow: "hidden",
          }}
          title="切换供应商与模型"
        >
          <span style={{ flexShrink: 0 }}>{hasProviders ? currentProviderDef.name : "未添加供应商"}</span>
          {hasProviders && (
            <span
              style={{
                fontSize: compact ? "0.72rem" : "0.74rem",
                color: "var(--text-muted)",
                fontWeight: 400,
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              ({aiConfig.model || currentProviderDef.model})
            </span>
          )}
          <ChevronDown
            size={13}
            style={{
              color: "var(--text-muted)",
              flexShrink: 0,
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.15s ease",
            }}
          />
        </button>
      </Popover.Trigger>

      <Popover.Positioner style={{ zIndex: 1300 }}>
        <Popover.Content
          style={{
            width: "300px",
            maxWidth: "88vw",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
          }}
        >
          {/* Providers Switcher */}
          <div
            style={{
              padding: "0.6rem 0.7rem",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "0.35rem",
            }}
          >
            <span style={{ fontSize: "0.68rem", fontWeight: 600, color: "var(--text-muted)" }}>
              供应商
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
              {!hasProviders ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings?.();
                  }}
                  style={{
                    padding: "4px 10px",
                    borderRadius: "9999px",
                    fontSize: "0.72rem",
                    border: "1px dashed var(--accent-border)",
                    backgroundColor: "var(--accent-subtle)",
                    color: "var(--accent-text)",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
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
                    style={{
                      padding: "2px 8px",
                      borderRadius: "9999px",
                      fontSize: "0.7rem",
                      border: "1px solid",
                      borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                      backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
                      color: active ? "var(--accent-text)" : "var(--text-main)",
                      fontWeight: active ? 600 : 400,
                      cursor: "pointer",
                    }}
                  >
                    {pMeta.name}
                  </button>
                );
              })
              )}
            </div>
          </div>

          {/* Models List (Pinned first) */}
          <div
            style={{
              padding: "0.45rem 0.5rem",
              maxHeight: "230px",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "0.15rem",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.68rem",
                fontWeight: 600,
                color: "var(--text-muted)",
                padding: "0.15rem 0.3rem",
              }}
            >
              <span>模型 ({dropdownModels.length})</span>
            </div>

            {dropdownModels.map((m) => {
              const isSelected = isActiveModel(aiConfig, m);
              const isPinned = pinnedSet.has(m);
              return (
                <div
                  key={m}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.35rem",
                    padding: "0.35rem 0.45rem",
                    borderRadius: "0.45rem",
                    backgroundColor: isSelected ? "var(--accent-subtle)" : "transparent",
                    color: isSelected ? "var(--accent-text)" : "var(--text-main)",
                    fontSize: "0.75rem",
                  }}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`选择模型 ${m}`}
                    onClick={() => {
                      selectAIModel(m);
                      setOpen(false);
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      alignItems: "center",
                      gap: "0.3rem",
                      background: "transparent",
                      border: "none",
                      color: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      textAlign: "left",
                      font: "inherit",
                    }}
                  >
                    {isPinned && <Pin size={11} aria-hidden="true" style={{ color: "var(--accent)", flexShrink: 0 }} />}
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                      }}
                    >
                      {m}
                    </span>
                  </button>

                  <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePinnedModel(currentSlot, m);
                      }}
                      aria-label={isPinned ? `取消置顶模型 ${m}` : `置顶模型 ${m}`}
                      aria-pressed={isPinned}
                      title={isPinned ? "取消置顶" : "置顶模型"}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: isPinned ? "var(--accent)" : "var(--text-muted)",
                        cursor: "pointer",
                        padding: "2px",
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      <Pin size={11} aria-hidden="true" />
                    </button>
                    {isSelected && <Check size={12} aria-hidden="true" style={{ color: "var(--accent)" }} />}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Optional Bottom Settings Trigger */}
          {onOpenSettings && (
            <div
              style={{
                padding: "0.45rem 0.6rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-card)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "0.35rem",
                  padding: "0.35rem 0.5rem",
                  borderRadius: "0.45rem",
                  border: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                  color: "var(--text-main)",
                  fontSize: "0.74rem",
                  fontWeight: 500,
                  cursor: "pointer",
                }}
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
