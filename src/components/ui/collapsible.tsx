"use client";

import React, { useEffect, useState } from "react";
import { Collapsible as ArkCollapsible } from "@ark-ui/react/collapsible";
import { ChevronDown, ChevronRight } from "lucide-react";
import { collapsible as collapsibleRecipe } from "@/../styled-system/recipes";

export interface CollapsibleSectionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  headerStyle?: React.CSSProperties;
  triggerStyle?: React.CSSProperties;
  contentStyle?: React.CSSProperties;
  showChevron?: boolean;
  chevronPosition?: "left" | "right";
}

/**
 * 统一可折叠区块（基于 Ark UI Collapsible + Park UI collapsible recipe）
 */
export function CollapsibleSection({
  open,
  onOpenChange,
  trigger,
  headerActions,
  children,
  className,
  style,
  headerStyle,
  triggerStyle,
  contentStyle,
  showChevron = true,
  chevronPosition = "right",
}: CollapsibleSectionProps) {
  const classes = collapsibleRecipe();
  const [contentOverflowVisible, setContentOverflowVisible] = useState(false);

  // The grid-row collapse animation needs overflow:hidden while closed or
  // animating, but keeping it afterwards clips absolutely positioned popups
  // (e.g. model dropdowns). Release overflow once the expand transition ends.
  useEffect(() => {
    if (!open) {
      setContentOverflowVisible(false);
      return;
    }
    const timer = setTimeout(() => setContentOverflowVisible(true), 220);
    return () => clearTimeout(timer);
  }, [open]);

  const chevron = showChevron ? (
    open ? (
      <ChevronDown size={16} color="var(--text-muted)" />
    ) : (
      <ChevronRight size={16} color="var(--text-muted)" />
    )
  ) : null;

  return (
    <ArkCollapsible.Root
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
      className={[classes.root, "sr-collapsible", className]
        .filter(Boolean)
        .join(" ")}
      style={{ flexShrink: 0, ...style }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.5rem",
          ...headerStyle,
        }}
      >
        <ArkCollapsible.Trigger
          className={classes.trigger}
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
            width: "100%",
            background: "transparent",
            border: "none",
            padding: 0,
            color: "inherit",
            textAlign: "left",
            cursor: "pointer",
            ...triggerStyle,
          }}
        >
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.55rem",
              flex: 1,
              minWidth: 0,
            }}
          >
            {chevronPosition === "left" && chevron}
            {trigger}
          </span>
          {chevronPosition === "right" && chevron}
        </ArkCollapsible.Trigger>
        {headerActions}
      </div>
      <div
        aria-hidden={!open}
        onTransitionEnd={(e) => {
          if (open && e.propertyName === "grid-template-rows") {
            setContentOverflowVisible(true);
          }
        }}
        style={{
          display: "grid",
          gridTemplateRows: open ? "1fr" : "0fr",
          opacity: open ? 1 : 0,
          visibility: open ? "visible" : "hidden",
          transition:
            "grid-template-rows 180ms ease-out, opacity 140ms ease-out, visibility 180ms",
          pointerEvents: open ? "auto" : "none",
        }}
      >
        <div style={{ overflow: contentOverflowVisible ? "visible" : "hidden", minHeight: 0 }}>
          <div style={contentStyle}>
            {children}
          </div>
        </div>
      </div>
    </ArkCollapsible.Root>
  );
}
