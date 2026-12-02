"use client";

import React from "react";
import { Tabs as ArkTabs } from "@ark-ui/react/tabs";
import { tabs as tabsRecipe } from "@/../styled-system/recipes";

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
 * 统一页签导航栏（基于 Ark UI Tabs + Park UI line tabs recipe）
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
  const classes = tabsRecipe({ variant: "line", size });

  return (
    <ArkTabs.Root
      value={value}
      onValueChange={(details) => {
        if (details.value) {
          onChange(details.value as T);
        }
      }}
      className={[classes.root, "sr-tabs", className].filter(Boolean).join(" ")}
    >
      <ArkTabs.List
        className={[classes.list, listClassName].filter(Boolean).join(" ")}
        style={listStyle}
      >
        {items.map((item) => (
          <ArkTabs.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className={classes.trigger}
            style={triggerStyle}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </ArkTabs.Trigger>
        ))}
        <ArkTabs.Indicator className={classes.indicator} />
      </ArkTabs.List>
    </ArkTabs.Root>
  );
}
