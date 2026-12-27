"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { cn } from "@/lib/utils";
import { resolveCloseTriggerLabel } from "@/utils/a11y";

const DialogTopmostContext = createContext<boolean>(true);
const DialogPortalContext = createContext<
  React.RefObject<HTMLDivElement | null> | undefined
>(undefined);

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
        <RadixDialog.Root
          open={open}
          onOpenChange={(nextOpen) => {
            if (!nextOpen && !isTopmost) return;
            onOpenChange?.(nextOpen);
          }}
        >
          <RadixDialog.Portal>{children}</RadixDialog.Portal>
        </RadixDialog.Root>
      </DialogPortalContext.Provider>
    </DialogTopmostContext.Provider>
  );
}

const DIALOG_BODY_STYLE_KEYS = new Set<string>([
  "display",
  "flexDirection",
  "flexWrap",
  "alignItems",
  "justifyContent",
  "gap",
  "rowGap",
  "columnGap",
  "padding",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "paddingInline",
  "paddingInlineStart",
  "paddingInlineEnd",
  "paddingBlock",
  "paddingBlockStart",
  "paddingBlockEnd",
  "textAlign",
  "overflow",
  "overflowX",
  "overflowY",
]);

function splitDialogContentStyle(style?: React.CSSProperties): {
  outerStyle: React.CSSProperties;
  bodyStyle: React.CSSProperties;
} {
  const outerStyle: React.CSSProperties = {};
  const bodyStyle: React.CSSProperties = {};
  if (!style) return { outerStyle, bodyStyle };
  for (const [key, value] of Object.entries(style)) {
    if (DIALOG_BODY_STYLE_KEYS.has(key)) {
      (bodyStyle as Record<string, unknown>)[key] = value;
    } else {
      (outerStyle as Record<string, unknown>)[key] = value;
    }
  }
  return { outerStyle, bodyStyle };
}

export const Dialog = {
  Root: DialogRoot,
  Trigger: RadixDialog.Trigger,
  Backdrop: React.forwardRef<
    HTMLDivElement,
    React.HTMLAttributes<HTMLDivElement>
  >(({ className, style, ...props }, ref) => {
    const isTopmost = useContext(DialogTopmostContext);
    return (
      <RadixDialog.Overlay
        ref={ref}
        data-slot="dialog-overlay"
        data-topmost={isTopmost ? "true" : "false"}
        className={cn("sr-dialog-backdrop", className)}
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
  }),
  Positioner: React.forwardRef<
    HTMLDivElement,
    React.HTMLAttributes<HTMLDivElement>
  >(({ className, style, ...props }, ref) => {
    const isTopmost = useContext(DialogTopmostContext);
    return (
      <div
        ref={ref}
        data-slot="dialog-positioner"
        data-topmost={isTopmost ? "true" : "false"}
        className={cn("sr-dialog-positioner", className)}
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
  }),
  Content: React.forwardRef<
    HTMLDivElement,
    React.ComponentPropsWithoutRef<typeof RadixDialog.Content>
  >(
    (
      {
        className,
        style,
        children,
        onEscapeKeyDown,
        onPointerDownOutside,
        onInteractOutside,
        ...props
      },
      ref
    ) => {
      const isTopmost = useContext(DialogTopmostContext);
      const portalContainerRef = useContext(DialogPortalContext);
      const internalRef = useRef<HTMLDivElement | null>(null);
      const lastHeightRef = useRef<number | null>(null);
      const targetHeightRef = useRef<number | null>(null);
      const isAnimatingRef = useRef(false);
      const timerRef = useRef<number | null>(null);
      const rafRef = useRef<number | null>(null);

      const { outerStyle, bodyStyle } = splitDialogContentStyle(style);

      const setRefs = (node: HTMLDivElement | null) => {
        internalRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref)
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      };

      // Smoothly animate Dialog height changes via ResizeObserver (skip reduced/off motion modes and explicit heights)
      useEffect(() => {
        const el = internalRef.current;
        if (
          !el ||
          style?.height !== undefined ||
          typeof ResizeObserver === "undefined"
        ) {
          return;
        }

        const isReducedMotion = () => {
          if (typeof window === "undefined") return true;
          const mode = document.documentElement?.dataset?.motionMode;
          if (mode === "reduced" || mode === "off") return true;
          return Boolean(
            window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
          );
        };

        const measureHeight = (entry?: ResizeObserverEntry) =>
          entry?.borderBoxSize?.[0]?.blockSize ??
          el.getBoundingClientRect().height;

        const animateHeight = (fromHeight: number, toHeight: number) => {
          isAnimatingRef.current = true;
          targetHeightRef.current = toHeight;
          if (timerRef.current) window.clearTimeout(timerRef.current);
          if (rafRef.current) window.cancelAnimationFrame(rafRef.current);

          el.style.transition = "none";
          el.style.height = `${fromHeight}px`;
          rafRef.current = window.requestAnimationFrame(() => {
            rafRef.current = null;
            if (!internalRef.current) return;
            internalRef.current.style.transition =
              "height 230ms cubic-bezier(0.22, 1, 0.36, 1)";
            internalRef.current.style.height = `${toHeight}px`;
          });

          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            const node = internalRef.current;
            if (!node) return;
            const prevTarget = targetHeightRef.current;
            node.style.height = "";
            node.style.transition = "";
            const settledHeight = measureHeight();
            if (
              prevTarget !== null &&
              Math.abs(settledHeight - prevTarget) > 2 &&
              !isReducedMotion()
            ) {
              animateHeight(prevTarget, settledHeight);
              return;
            }
            isAnimatingRef.current = false;
            targetHeightRef.current = null;
            lastHeightRef.current = settledHeight;
          }, 250);
        };

        lastHeightRef.current = measureHeight();

        const ro = new ResizeObserver((entries) => {
          const entry = entries[0];
          if (!entry) return;
          const nextHeight = measureHeight(entry);
          if (isAnimatingRef.current || isReducedMotion()) {
            if (!isAnimatingRef.current) lastHeightRef.current = nextHeight;
            return;
          }
          const prevHeight = lastHeightRef.current;
          if (
            prevHeight !== null &&
            prevHeight > 0 &&
            Math.abs(nextHeight - prevHeight) > 2
          ) {
            animateHeight(prevHeight, nextHeight);
          } else {
            lastHeightRef.current = nextHeight;
          }
        });

        ro.observe(el);
        return () => {
          ro.disconnect();
          if (timerRef.current) window.clearTimeout(timerRef.current);
          if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
        };
      }, [style?.height]);

      return (
        <RadixDialog.Content
          ref={setRefs}
          data-slot="dialog-content"
          className={cn("sr-dialog-content outline-none", className)}
          onEscapeKeyDown={(e) => {
            if (!isTopmost) {
              e.preventDefault();
              return;
            }
            onEscapeKeyDown?.(e);
          }}
          onPointerDownOutside={(e) => {
            if (!isTopmost) {
              e.preventDefault();
              return;
            }
            onPointerDownOutside?.(e);
          }}
          onInteractOutside={(e) => {
            if (!isTopmost) {
              e.preventDefault();
              return;
            }
            onInteractOutside?.(e);
          }}
          style={{
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "var(--radius-dialog, 12px)",
            boxShadow: "var(--shadow-dialog)",
            color: "var(--text-main)",
            pointerEvents: "auto",
            ...outerStyle,
            position: outerStyle.position ?? "relative",
            display: "flex",
            flexDirection: "column",
            overflow: "visible",
          }}
          {...props}
        >
          <div
            data-slot="dialog-body"
            className="sr-dialog-body"
            style={{
              flex: "1 1 auto",
              minHeight: 0,
              maxHeight: "100%",
              width: "100%",
              overflow: "hidden",
              borderRadius: "inherit",
              ...bodyStyle,
            }}
          >
            {children}
          </div>
          <div
            ref={portalContainerRef}
            data-slot="dialog-portal"
            className="sr-dialog-portal h-0 w-0 shrink-0"
          />
        </RadixDialog.Content>
      );
    }
  ),
  Title: React.forwardRef<
    HTMLHeadingElement,
    React.HTMLAttributes<HTMLHeadingElement>
  >(({ className, style, ...props }, ref) => (
    <RadixDialog.Title
      ref={ref}
      data-slot="dialog-title"
      className={cn("text-[1.05rem] font-semibold text-[var(--text-main)]", className)}
      style={style}
      {...props}
    />
  )),
  Description: React.forwardRef<
    HTMLParagraphElement,
    React.HTMLAttributes<HTMLParagraphElement>
  >(({ className, style, ...props }, ref) => (
    <RadixDialog.Description
      ref={ref}
      data-slot="dialog-description"
      className={cn("mt-1 text-[0.825rem] text-[var(--text-muted)]", className)}
      style={style}
      {...props}
    />
  )),
  CloseTrigger: React.forwardRef<
    HTMLButtonElement,
    React.ComponentPropsWithoutRef<typeof RadixDialog.Close>
  >(({ "aria-label": ariaLabel, ...props }, ref) => (
    <RadixDialog.Close
      ref={ref}
      data-slot="dialog-close"
      aria-label={resolveCloseTriggerLabel(ariaLabel)}
      {...props}
    />
  )),
};
