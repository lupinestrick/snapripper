"use client";

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Tabs as RadixTabs } from "radix-ui";
import { cn } from "@/lib/utils";

export interface TabOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  disabled?: boolean;
}

export interface UnifiedTabsProps<T extends string = string> {
  value: T;
  onChange: (value: NoInfer<T>) => void;
  items: readonly TabOption<NoInfer<T>>[];
  size?: "sm" | "md" | "lg";
  className?: string;
  listClassName?: string;
  listStyle?: React.CSSProperties;
  triggerStyle?: React.CSSProperties;
}

/**
 * 统一页签导航栏（基于 Radix UI Tabs + 平滑滑动 Indicator）
 */
export function UnifiedTabs<T extends string = string>({
  value,
  onChange,
  items,
  size = "md",
  className,
  listClassName,
  listStyle,
  triggerStyle,
}: UnifiedTabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{
    left: number;
    width: number;
  } | null>(null);

  const measureIndicator = useCallback(() => {
    const list = listRef.current;
    if (!list) {
      setIndicator(null);
      return;
    }
    const activeEl = list.querySelector<HTMLElement>(
      '[data-slot="tabs-trigger"][data-state="active"]'
    );
    if (!activeEl) {
      setIndicator(null);
      return;
    }
    setIndicator({
      left: activeEl.offsetLeft,
      width: activeEl.offsetWidth,
    });
  }, []);

  useLayoutEffect(() => {
    measureIndicator();
    const list = listRef.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureIndicator());
    ro.observe(list);
    return () => ro.disconnect();
  }, [value, items, size, measureIndicator]);

  return (
    <RadixTabs.Root
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
      data-slot="tabs"
      data-size={size}
      className={cn("sr-tabs", className)}
    >
      <RadixTabs.List
        ref={listRef}
        data-slot="tabs-list"
        className={cn("sr-tabs-list", listClassName)}
        style={listStyle}
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            data-slot="tabs-trigger"
            className="sr-tabs-trigger"
            style={triggerStyle}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </RadixTabs.Trigger>
        ))}
        {indicator && (
          <span
            aria-hidden="true"
            data-slot="tabs-indicator"
            className="sr-tabs-indicator"
            style={
              {
                "--left": `${indicator.left}px`,
                "--width": `${indicator.width}px`,
              } as React.CSSProperties
            }
          />
        )}
      </RadixTabs.List>
    </RadixTabs.Root>
  );
}
