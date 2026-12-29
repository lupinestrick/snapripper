"use client";

import React, { useId, useMemo } from "react";
import { Select as RadixSelect } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

// Radix Select.Item forbids empty string values; encode "" transparently.
const EMPTY_VALUE_SENTINEL = "__sr_empty__";
const encodeValue = (v: string) => (v === "" ? EMPTY_VALUE_SENTINEL : v);
const decodeValue = (v: string) => (v === EMPTY_VALUE_SENTINEL ? "" : v);

export interface UnifiedSelectOption {
  label: string;
  value: string;
}

interface UnifiedSelectProps {
  label?: string;
  value: string;
  options: UnifiedSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  controlWidth?: string;
  stackVertical?: boolean;
  /** Optional action rendered under the label (e.g. "clear tags"). */
  labelAction?: React.ReactNode;
  /** Max height for the dropdown content. */
  contentMaxHeight?: string;
  className?: string;
}

/**
 * 统一样式的 Radix UI 下拉选择器（复用 .sr-container-select 主题样式）
 */
export function UnifiedSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  disabled,
  controlWidth,
  stackVertical,
  labelAction,
  contentMaxHeight,
  className,
}: UnifiedSelectProps) {
  const dialogContainer = useDialogPortalContainer();
  const labelId = useId();
  const hasEmptyOption = useMemo(
    () => options.some((opt) => opt.value === ""),
    [options]
  );

  const rootValue =
    value === "" ? (hasEmptyOption ? EMPTY_VALUE_SENTINEL : "") : value;

  return (
    <div
      data-slot="select-field"
      data-stacked={stackVertical ? "true" : undefined}
      className={cn(
        "sr-container-select",
        stackVertical && "flex-col items-stretch gap-[0.35rem]",
        className
      )}
    >
      {labelAction ? (
        <div className="flex flex-col items-start gap-[0.15rem]">
          {label && (
            <span id={labelId} data-slot="select-label" className="sr-select-label">
              {label}
            </span>
          )}
          {labelAction}
        </div>
      ) : (
        label && (
          <span id={labelId} data-slot="select-label" className="sr-select-label">
            {label}
          </span>
        )
      )}

      <div
        data-slot="select-control"
        className="sr-select-control"
        style={
          stackVertical
            ? { width: "100%" }
            : controlWidth
              ? { width: controlWidth }
              : undefined
        }
      >
        <RadixSelect.Root
          value={rootValue}
          disabled={disabled}
          onValueChange={(next) => {
            onChange(decodeValue(next));
          }}
        >
          <RadixSelect.Trigger
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            aria-labelledby={!ariaLabel && label ? labelId : undefined}
            data-slot="select-trigger"
            className="sr-select-trigger"
          >
            <RadixSelect.Value placeholder={placeholder || label} />
            <RadixSelect.Icon
              data-slot="select-indicator"
              className="sr-select-indicator"
            >
              <ChevronDown size={14} aria-hidden="true" />
            </RadixSelect.Icon>
          </RadixSelect.Trigger>

          <RadixSelect.Portal
            container={dialogContainer?.current ?? undefined}
          >
            <RadixSelect.Content
              position="popper"
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={8}
              data-slot="select-content"
              className="sr-container-select-positioner sr-select-content"
              style={{
                zIndex: 1300,
                minWidth: "var(--radix-select-trigger-width)",
                maxHeight:
                  contentMaxHeight ||
                  "min(220px, var(--radix-select-content-available-height, 220px))",
              }}
            >
              <RadixSelect.Viewport className="p-1">
                {options.map((item) => (
                  <RadixSelect.Item
                    key={item.value}
                    value={encodeValue(item.value)}
                    data-slot="select-item"
                    className="sr-select-item"
                  >
                    <RadixSelect.ItemText className="sr-select-item-text">
                      {item.label}
                    </RadixSelect.ItemText>
                    <RadixSelect.ItemIndicator
                      data-slot="select-item-indicator"
                      className="sr-select-item-indicator"
                    >
                      <Check size={14} aria-hidden="true" />
                    </RadixSelect.ItemIndicator>
                  </RadixSelect.Item>
                ))}
              </RadixSelect.Viewport>
            </RadixSelect.Content>
          </RadixSelect.Portal>
        </RadixSelect.Root>
      </div>
    </div>
  );
}
