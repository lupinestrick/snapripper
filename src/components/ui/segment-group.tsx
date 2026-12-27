"use client";

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { RadioGroup as RadixRadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";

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
 * 统一分段选择器（基于 Radix UI RadioGroup + 平滑滑动 Indicator）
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
  const rootRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const measureIndicator = useCallback(() => {
    const root = rootRef.current;
    if (!root) {
      setIndicator(null);
      return;
    }
    const activeEl = root.querySelector<HTMLElement>(
      '[data-slot="segment-item"][data-state="checked"]'
    );
    if (!activeEl) {
      setIndicator(null);
      return;
    }
    setIndicator({
      left: activeEl.offsetLeft,
      top: activeEl.offsetTop,
      width: activeEl.offsetWidth,
      height: activeEl.offsetHeight,
    });
  }, []);

  useLayoutEffect(() => {
    measureIndicator();
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureIndicator());
    ro.observe(root);
    return () => ro.disconnect();
  }, [value, options, size, fullWidth, measureIndicator]);

  return (
    <RadixRadioGroup.Root
      ref={rootRef}
      value={value}
      disabled={disabled}
      orientation="horizontal"
      aria-label={ariaLabel}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      data-slot="segment-group"
      data-size={size}
      data-full-width={fullWidth ? "true" : undefined}
      className={cn("sr-segment-group", className)}
      style={style}
    >
      {indicator && (
        <span
          aria-hidden="true"
          data-slot="segment-indicator"
          className="sr-segment-indicator"
          style={
            {
              "--left": `${indicator.left}px`,
              "--top": `${indicator.top}px`,
              "--width": `${indicator.width}px`,
              "--height": `${indicator.height}px`,
            } as React.CSSProperties
          }
        />
      )}
      {options.map((option) => (
        <RadixRadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          data-slot="segment-item"
          className="sr-segment-item"
        >
          <span
            data-slot="segment-item-text"
            className="inline-flex items-center gap-[0.3rem]"
          >
            {option.label}
          </span>
        </RadixRadioGroup.Item>
      ))}
    </RadixRadioGroup.Root>
  );
}
