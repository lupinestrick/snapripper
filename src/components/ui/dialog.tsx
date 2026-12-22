"use client";

import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Dialog as ArkDialog } from "@ark-ui/react/dialog";
import { Portal } from "@ark-ui/react/portal";
import { dialog } from "@/../styled-system/recipes";
import { resolveCloseTriggerLabel } from "@/utils/a11y";

const DialogTopmostContext = createContext<boolean>(true);
const DialogPortalContext = createContext<React.RefObject<HTMLDivElement | null> | undefined>(undefined);

export function useDialogPortalContainer() {
  return useContext(DialogPortalContext);
}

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
  const portalContainerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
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
      <DialogPortalContext.Provider value={portalContainerRef}>
        <ArkDialog.Root
          open={open}
          onOpenChange={(details) => {
            if (!details.open && !isTopmost) return;
            onOpenChange?.(details.open);
          }}
          closeOnInteractOutside={isTopmost}
          closeOnEscape={isTopmost}
          lazyMount
          unmountOnExit
        >
          <Portal>{children}</Portal>
        </ArkDialog.Root>
      </DialogPortalContext.Provider>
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
          data-topmost={isTopmost ? "true" : "false"}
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
      const isTopmost = useContext(DialogTopmostContext);
      return (
        <ArkDialog.Positioner
          ref={ref}
          data-topmost={isTopmost ? "true" : "false"}
          className={`${classes.positioner} sr-dialog-positioner ${className}`}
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
    ({ className = "", style, children, ...props }, ref) => {
      const classes = dialog();
      const portalContainerRef = useContext(DialogPortalContext);
      const internalRef = useRef<HTMLDivElement | null>(null);
      const lastHeightRef = useRef<number | null>(null);
      const isAnimatingRef = useRef(false);
      const timerRef = useRef<number | null>(null);

      const setRefs = (node: HTMLDivElement | null) => {
        internalRef.current = node;
        if (portalContainerRef) portalContainerRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      };

      // Smoothly animate Dialog height changes via ResizeObserver (skip reduced/off motion modes and explicit heights)
      useEffect(() => {
        const el = internalRef.current;
        if (!el || style?.height !== undefined || typeof ResizeObserver === "undefined") return;

        const isReducedMotion = () => {
          if (typeof window === "undefined") return true;
          const mode = document.documentElement?.dataset?.motionMode;
          if (mode === "reduced" || mode === "off") return true;
          return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
        };

        lastHeightRef.current = el.getBoundingClientRect().height;

        const ro = new ResizeObserver((entries) => {
          const entry = entries[0];
          if (!entry || isAnimatingRef.current || isReducedMotion()) {
            if (entry) lastHeightRef.current = entry.contentRect.height;
            return;
          }
          const prevHeight = lastHeightRef.current;
          const nextHeight = entry.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height;
          if (prevHeight !== null && prevHeight > 0 && Math.abs(nextHeight - prevHeight) > 2) {
            isAnimatingRef.current = true;
            if (timerRef.current) window.clearTimeout(timerRef.current);

            el.style.transition = "none";
            el.style.height = `${prevHeight}px`;
            requestAnimationFrame(() => {
              if (!internalRef.current) return;
              internalRef.current.style.transition = "height 230ms cubic-bezier(0.22, 1, 0.36, 1)";
              internalRef.current.style.height = `${nextHeight}px`;
            });

            timerRef.current = window.setTimeout(() => {
              if (!internalRef.current) return;
              internalRef.current.style.height = "";
              internalRef.current.style.transition = "";
              isAnimatingRef.current = false;
              lastHeightRef.current = internalRef.current.getBoundingClientRect().height;
            }, 250);
          } else {
            lastHeightRef.current = nextHeight;
          }
        });

        ro.observe(el);
        return () => {
          ro.disconnect();
          if (timerRef.current) window.clearTimeout(timerRef.current);
        };
      }, [style?.height]);

      return (
        <ArkDialog.Content
          ref={setRefs}
          className={`${classes.content} sr-dialog-content ${className}`}
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "var(--radius-dialog, 12px)",
            boxShadow: "var(--shadow-dialog)",
            overflow: "hidden",
            color: "var(--text-main)",
            pointerEvents: "auto",
            ...style,
          }}
          {...props}
        >
          {children}
        </ArkDialog.Content>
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
  CloseTrigger: React.forwardRef<
    HTMLButtonElement,
    React.ComponentPropsWithoutRef<typeof ArkDialog.CloseTrigger>
  >(({ "aria-label": ariaLabel, ...props }, ref) => (
    <ArkDialog.CloseTrigger
      ref={ref}
      aria-label={resolveCloseTriggerLabel(ariaLabel)}
      {...props}
    />
  )),
};
