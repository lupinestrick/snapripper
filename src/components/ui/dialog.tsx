"use client";

import React, { createContext, useContext, useEffect, useId, useState } from "react";
import { Dialog as ArkDialog } from "@ark-ui/react/dialog";
import { dialog } from "@/../styled-system/recipes";

const DialogTopmostContext = createContext<boolean>(true);

const openDialogStack: string[] = [];
const stackListeners = new Set<() => void>();

function notifyStackListeners() {
  stackListeners.forEach((fn) => fn());
}

function registerOpenDialog(id: string) {
  const idx = openDialogStack.indexOf(id);
  if (idx !== -1) openDialogStack.splice(idx, 1);
  openDialogStack.push(id);
  notifyStackListeners();
}

function unregisterOpenDialog(id: string) {
  const idx = openDialogStack.indexOf(id);
  if (idx !== -1) {
    openDialogStack.splice(idx, 1);
    notifyStackListeners();
  }
}

export interface DialogProps {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

function DialogRoot({ open, onOpenChange, children }: DialogProps) {
  const id = useId();
  const [isTopmost, setIsTopmost] = useState(true);

  useEffect(() => {
    const syncTopmost = () => {
      if (openDialogStack.length === 0) {
        setIsTopmost(true);
      } else {
        setIsTopmost(openDialogStack[openDialogStack.length - 1] === id);
      }
    };
    stackListeners.add(syncTopmost);
    if (open) {
      registerOpenDialog(id);
    } else {
      unregisterOpenDialog(id);
    }
    syncTopmost();
    return () => {
      stackListeners.delete(syncTopmost);
      unregisterOpenDialog(id);
    };
  }, [open, id]);

  return (
    <DialogTopmostContext.Provider value={isTopmost}>
      <ArkDialog.Root
        open={open}
        onOpenChange={(details) => onOpenChange?.(details.open)}
        lazyMount
        unmountOnExit
      >
        {children}
      </ArkDialog.Root>
    </DialogTopmostContext.Provider>
  );
}

export const Dialog = {
  Root: DialogRoot,
  Trigger: ArkDialog.Trigger,
  Backdrop: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = dialog();
      const isTopmost = useContext(DialogTopmostContext);
      return (
        <ArkDialog.Backdrop
          ref={ref}
          className={`${classes.backdrop} sr-dialog-backdrop ${className}`}
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: isTopmost ? "rgba(0, 0, 0, 0.55)" : "transparent",
            backdropFilter: isTopmost ? "blur(4px)" : "none",
            transition: "background-color 0.15s ease, backdrop-filter 0.15s ease",
            zIndex: 100,
            ...style,
          }}
          {...props}
        />
      );
    }
  ),
  Positioner: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = dialog();
      return (
        <ArkDialog.Positioner
          ref={ref}
          className={`${classes.positioner} ${className}`}
          style={{
            position: "fixed",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 101,
            padding: "1rem",
            pointerEvents: "none",
            ...style,
          }}
          {...props}
        />
      );
    }
  ),
  Content: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = dialog();
      return (
        <ArkDialog.Content
          ref={ref}
          className={`${classes.content} sr-dialog-content ${className}`}
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "var(--radius-btn, 8px)",
            boxShadow: "0 20px 40px -10px rgba(0, 0, 0, 0.3)",
            overflow: "hidden",
            color: "var(--text-main)",
            pointerEvents: "auto",
            ...style,
          }}
          {...props}
        />
      );
    }
  ),
  Title: React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = dialog();
      return (
        <ArkDialog.Title
          ref={ref}
          className={`${classes.title} ${className}`}
          style={{ fontSize: "1.05rem", fontWeight: 600, color: "var(--text-main)", ...style }}
          {...props}
        />
      );
    }
  ),
  Description: React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = dialog();
      return (
        <ArkDialog.Description
          ref={ref}
          className={`${classes.description} ${className}`}
          style={{ fontSize: "0.825rem", color: "var(--text-muted)", marginTop: "0.25rem", ...style }}
          {...props}
        />
      );
    }
  ),
  CloseTrigger: ArkDialog.CloseTrigger,
};
