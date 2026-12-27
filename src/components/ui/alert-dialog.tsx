"use client";

import React from "react";
import { AlertDialog as RadixAlertDialog } from "radix-ui";
import { cn } from "@/lib/utils";
import { resolveCloseTriggerLabel } from "@/utils/a11y";

const AlertDialogOverlay = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Overlay>
>(function AlertDialogOverlay({ className, ...props }, ref) {
  return (
    <RadixAlertDialog.Overlay
      ref={ref}
      data-slot="alert-dialog-overlay"
      className={cn(
        "sr-dialog-backdrop fixed inset-0 z-[1340]",
        className
      )}
      {...props}
    />
  );
});

const AlertDialogContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Content>
>(function AlertDialogContent({ className, ...props }, ref) {
  return (
    <RadixAlertDialog.Content
      ref={ref}
      aria-modal={true}
      data-slot="alert-dialog-content"
      className={cn(
        "sr-dialog-content w-[92vw] max-w-[400px] overflow-hidden rounded-[0.95rem] border border-[var(--border-card)] bg-[var(--bg-card)] text-[var(--text-main)] shadow-[0_20px_44px_rgba(0,0,0,0.45)] outline-none",
        className
      )}
      {...props}
    />
  );
});

const AlertDialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Title>
>(function AlertDialogTitle({ className, ...props }, ref) {
  return (
    <RadixAlertDialog.Title
      ref={ref}
      data-slot="alert-dialog-title"
      className={cn("text-[0.9rem] font-semibold", className)}
      {...props}
    />
  );
});

const AlertDialogDescription = React.forwardRef<
  HTMLParagraphElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Description>
>(function AlertDialogDescription({ className, ...props }, ref) {
  return (
    <RadixAlertDialog.Description
      ref={ref}
      data-slot="alert-dialog-description"
      className={cn(
        "m-0 text-[0.82rem] leading-[1.55] text-[var(--text-muted)]",
        className
      )}
      {...props}
    />
  );
});

const AlertDialogCancel = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Cancel>
>(function AlertDialogCancel({ "aria-label": ariaLabel, ...props }, ref) {
  return (
    <RadixAlertDialog.Cancel
      ref={ref}
      data-slot="alert-dialog-cancel"
      aria-label={ariaLabel}
      {...props}
    />
  );
});

const AlertDialogAction = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Action>
>(function AlertDialogAction(props, ref) {
  return (
    <RadixAlertDialog.Action
      ref={ref}
      data-slot="alert-dialog-action"
      {...props}
    />
  );
});

const AlertDialogClose = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof RadixAlertDialog.Cancel>
>(function AlertDialogClose({ "aria-label": ariaLabel, title, ...props }, ref) {
  return (
    <RadixAlertDialog.Cancel
      ref={ref}
      data-slot="alert-dialog-close"
      aria-label={resolveCloseTriggerLabel(ariaLabel ?? title)}
      title={title}
      {...props}
    />
  );
});

export const AlertDialog = {
  Root: RadixAlertDialog.Root,
  Trigger: RadixAlertDialog.Trigger,
  Portal: RadixAlertDialog.Portal,
  Overlay: AlertDialogOverlay,
  Content: AlertDialogContent,
  Title: AlertDialogTitle,
  Description: AlertDialogDescription,
  Action: AlertDialogAction,
  Cancel: AlertDialogCancel,
  Close: AlertDialogClose,
};
