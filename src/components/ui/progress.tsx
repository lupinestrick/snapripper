"use client";

import React from "react";
import { Progress as RadixProgress } from "radix-ui";
import { cn } from "@/lib/utils";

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
 * 统一进度条（基于 Radix UI Progress + Tailwind v4）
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
  const isIndeterminate = value === null || value === undefined;
  const clampedPct = isIndeterminate
    ? 42
    : Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));

  const rangeStyle: React.CSSProperties = {
    width: `${clampedPct}%`,
    ...(tone === "danger"
      ? { backgroundColor: "var(--danger)" }
      : tone === "warning"
        ? { backgroundColor: "var(--warning)" }
        : {}),
  };

  return (
    <div
      data-slot="progress-wrapper"
      data-size={size}
      className={cn("sr-progress", className)}
      style={style}
    >
      {(label || valueText) && (
        <div className="sr-progress-head">
          {label && <span data-slot="progress-label">{label}</span>}
          {valueText && <span data-slot="progress-value">{valueText}</span>}
        </div>
      )}
      <RadixProgress.Root
        value={isIndeterminate ? null : value}
        max={max}
        data-slot="progress"
        data-size={size}
        className="sr-progress-track"
        style={height !== undefined ? { height } : undefined}
      >
        <RadixProgress.Indicator
          data-slot="progress-indicator"
          data-state={isIndeterminate ? "indeterminate" : undefined}
          className="sr-progress-range"
          style={rangeStyle}
        />
      </RadixProgress.Root>
    </div>
  );
}
