"use client";

import React from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { resolveCloseTriggerLabel } from "@/utils/a11y";

const sheetVariants = cva(
  "fixed z-[100] flex flex-col bg-[var(--bg-sidebar)] shadow-[var(--shadow-dialog)] outline-none transition-transform duration-200 ease-out",
  {
    variants: {
      side: {
        left: "inset-y-0 left-0 h-full border-r border-border data-[state=closed]:-translate-x-full data-[state=open]:translate-x-0",
        right:
          "inset-y-0 right-0 h-full border-l border-border data-[state=closed]:translate-x-full data-[state=open]:translate-x-0",
        top: "inset-x-0 top-0 w-full border-b border-border data-[state=closed]:-translate-y-full data-[state=open]:translate-y-0",
        bottom:
          "inset-x-0 bottom-0 w-full border-t border-border data-[state=closed]:translate-y-full data-[state=open]:translate-y-0",
      },
    },
    defaultVariants: {
      side: "left",
    },
  }
);

function SheetOverlay({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDialog.Overlay>) {
  return (
    <RadixDialog.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "sr-drawer-backdrop fixed inset-0 z-[95] bg-black/45 backdrop-blur-[2px]",
        className
      )}
      {...props}
    />
  );
}

export interface SheetContentProps
  extends React.ComponentPropsWithoutRef<typeof RadixDialog.Content>,
    VariantProps<typeof sheetVariants> {
  showOverlay?: boolean;
  overlayClassName?: string;
}

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  function SheetContent(
    {
      side = "left",
      showOverlay = true,
      overlayClassName,
      className,
      children,
      ...props
    },
    ref
  ) {
    return (
      <RadixDialog.Portal>
        {showOverlay && <SheetOverlay className={overlayClassName} />}
        <RadixDialog.Content
          ref={ref}
          aria-modal={true}
          data-slot="sheet-content"
          data-side={side}
          className={cn(sheetVariants({ side }), className)}
          {...props}
        >
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    );
  }
);

const SheetClose = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof RadixDialog.Close>
>(function SheetClose({ "aria-label": ariaLabel, title, children, ...props }, ref) {
  const resolvedLabel = resolveCloseTriggerLabel(ariaLabel ?? title);
  return (
    <RadixDialog.Close
      ref={ref}
      data-slot="sheet-close"
      aria-label={resolvedLabel}
      title={title}
      {...props}
    >
      {children}
    </RadixDialog.Close>
  );
});

export const Sheet = {
  Root: RadixDialog.Root,
  Trigger: RadixDialog.Trigger,
  Portal: RadixDialog.Portal,
  Overlay: SheetOverlay,
  Content: SheetContent,
  Title: RadixDialog.Title,
  Description: RadixDialog.Description,
  Close: SheetClose,
};
