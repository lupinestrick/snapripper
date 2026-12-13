"use client";

import React from "react";
import { Progress as ArkProgress } from "@ark-ui/react/progress";
import { progress as progressRecipe } from "@/../styled-system/recipes";

export interface ProgressBarProps {
  value: number | null;
  max?: number;
  label?: React.ReactNode;
  valueText?: React.ReactNode;
  size?: "sm" | "md";
  /** Semantic color for the bar; defaults to the accent color. */
  tone?: "accent" | "warning" | "danger";
  /** Optional track height override (e.g. "5px"). */
  height?: number | string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 统一进度条（基于 Ark UI Progress + Park UI progress recipe）
 */
export function ProgressBar({
  value,
  max = 100,
  label,
  valueText,
  size = "sm",
  tone = "accent",
  height,
  className,
  style,
}: ProgressBarProps) {
  const classes = progressRecipe({ size });
  const rangeStyle =
    tone === "danger"
      ? { backgroundColor: "var(--danger)" }
      : tone === "warning"
        ? { backgroundColor: "var(--warning)" }
        : undefined;

  return (
    <ArkProgress.Root
      value={value}
      min={0}
      max={max}
      data-size={size}
      className={[classes.root, "sr-progress", className].filter(Boolean).join(" ")}
      style={style}
    >
      {(label || valueText) && (
        <div className="sr-progress-head">
          {label && <ArkProgress.Label className={classes.label}>{label}</ArkProgress.Label>}
          {valueText && (
            <ArkProgress.ValueText className={classes.valueText}>
              {valueText}
            </ArkProgress.ValueText>
          )}
        </div>
      )}
      <ArkProgress.Track
        className={classes.track}
        style={height !== undefined ? { height } : undefined}
      >
        <ArkProgress.Range className={classes.range} style={rangeStyle} />
      </ArkProgress.Track>
    </ArkProgress.Root>
  );
}
