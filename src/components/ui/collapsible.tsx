"use client";

import React, { useEffect, useState } from "react";
import { Collapsible as RadixCollapsible } from "radix-ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CollapsibleSectionProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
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
 * 统一可折叠区块（基于 Radix UI Collapsible + Tailwind v4）
 */
export function CollapsibleSection({
  open: controlledOpen,
  defaultOpen = false,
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
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const handleOpenChange = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const [contentOverflowVisible, setContentOverflowVisible] = useState(defaultOpen);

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
    <RadixCollapsible.Root
      open={open}
      onOpenChange={handleOpenChange}
      data-slot="collapsible"
      className={cn("sr-collapsible shrink-0", className)}
      style={style}
    >
      <div
        className="flex items-center justify-between gap-2"
        style={headerStyle}
      >
        <RadixCollapsible.Trigger
          data-slot="collapsible-trigger"
          className="flex w-full flex-1 cursor-pointer items-center justify-between gap-2 border-0 bg-transparent p-0 text-left text-inherit"
          style={triggerStyle}
        >
          <span className="flex min-w-0 flex-1 items-center gap-[0.55rem]">
            {chevronPosition === "left" && chevron}
            {trigger}
          </span>
          {chevronPosition === "right" && chevron}
        </RadixCollapsible.Trigger>
        {headerActions}
      </div>
      <div
        aria-hidden={!open}
        data-slot="collapsible-content"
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
        <div
          style={{
            overflow: contentOverflowVisible ? "visible" : "hidden",
            minHeight: 0,
          }}
        >
          <div style={contentStyle}>{children}</div>
        </div>
      </div>
    </RadixCollapsible.Root>
  );
}
