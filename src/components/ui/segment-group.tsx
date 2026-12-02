"use client";

import React from "react";
import { SegmentGroup as ArkSegmentGroup } from "@ark-ui/react/segment-group";
import { segmentGroup as segmentGroupRecipe } from "@/../styled-system/recipes";

export interface SegmentOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentGroupProps<T extends string = string> {
  value: T;
  onChange: (value: NoInfer<T>) => void;
  options: readonly SegmentOption<NoInfer<T>>[];
  size?: "sm" | "md";
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

/**
 * 统一分段选择器（基于 Ark UI SegmentGroup + Park UI segmentGroup recipe）
 */
export function SegmentGroup<T extends string = string>({
  value,
  onChange,
  options,
  size = "md",
  fullWidth = false,
  disabled = false,
  className,
  style,
  ariaLabel,
}: SegmentGroupProps<T>) {
  const classes = segmentGroupRecipe({ size });

  return (
    <ArkSegmentGroup.Root
      value={value}
      disabled={disabled}
      orientation="horizontal"
      aria-label={ariaLabel}
      onValueChange={(details) => {
        if (details.value) {
          onChange(details.value as T);
        }
      }}
      data-size={size}
      data-full-width={fullWidth ? "true" : undefined}
      className={[classes.root, "sr-segment-group", className]
        .filter(Boolean)
        .join(" ")}
      style={style}
    >
      <ArkSegmentGroup.Indicator className={classes.indicator} />
      {options.map((option) => (
        <ArkSegmentGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={classes.item}
        >
          <ArkSegmentGroup.ItemHiddenInput />
          <ArkSegmentGroup.ItemText
            className={classes.itemText}
            style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
          >
            {option.label}
          </ArkSegmentGroup.ItemText>
        </ArkSegmentGroup.Item>
      ))}
    </ArkSegmentGroup.Root>
  );
}
