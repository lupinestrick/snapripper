"use client";

import React, { createContext, useContext } from "react";
import { Popover as RadixPopover } from "radix-ui";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Side = "top" | "right" | "bottom" | "left";
type Align = "start" | "center" | "end";

interface PopoverPositioningConfig {
  placement?: string;
  gutter?: number;
  offset?: { mainAxis?: number; crossAxis?: number };
  getAnchorRect?: () => DOMRect | null;
}

interface PopoverContextValue {
  side: Side;
  align: Align;
  sideOffset: number;
}

interface PopoverPositionerContextValue {
  style?: React.CSSProperties;
}

const PopoverContext = createContext<PopoverContextValue>({
  side: "bottom",
  align: "start",
  sideOffset: 6,
});

const PopoverPositionerContext = createContext<PopoverPositionerContextValue>(
  {}
);

function parsePlacement(placement?: string): { side: Side; align: Align } {
  if (!placement) return { side: "bottom", align: "start" };
  const [rawSide, rawAlign] = placement.split("-");
  const side: Side =
    rawSide === "top" ||
    rawSide === "right" ||
    rawSide === "bottom" ||
    rawSide === "left"
      ? rawSide
      : "bottom";
  const align: Align =
    rawAlign === "start" || rawAlign === "end" ? rawAlign : "center";
  return { side, align };
}

export interface PopoverRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (details: { open: boolean }) => void;
  positioning?: PopoverPositioningConfig;
  lazyMount?: boolean;
  unmountOnExit?: boolean;
  modal?: boolean;
  children: React.ReactNode;
}

function PopoverRoot({
  open,
  defaultOpen,
  onOpenChange,
  positioning,
  modal = false,
  children,
}: PopoverRootProps) {
  const { side, align } = parsePlacement(positioning?.placement);
  const sideOffset = positioning?.gutter ?? positioning?.offset?.mainAxis ?? 6;
  const virtualRect = positioning?.getAnchorRect?.() ?? null;

  return (
    <PopoverContext.Provider value={{ side, align, sideOffset }}>
      <RadixPopover.Root
        open={open}
        defaultOpen={defaultOpen}
        modal={modal}
        onOpenChange={(nextOpen) => onOpenChange?.({ open: nextOpen })}
      >
        {virtualRect && (
          <RadixPopover.Anchor asChild>
            <span
              aria-hidden="true"
              className="pointer-events-none fixed"
              style={{
                left: virtualRect.left,
                top: virtualRect.top,
                width: Math.max(1, virtualRect.width),
                height: Math.max(1, virtualRect.height),
              }}
            />
          </RadixPopover.Anchor>
        )}
        {children}
      </RadixPopover.Root>
    </PopoverContext.Provider>
  );
}

export interface PopoverPositionerProps {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}

function PopoverPositioner({ children, style }: PopoverPositionerProps) {
  const dialogContainer = useDialogPortalContainer();
  return (
    <PopoverPositionerContext.Provider value={{ style }}>
      <RadixPopover.Portal container={dialogContainer?.current ?? undefined}>
        {children}
      </RadixPopover.Portal>
    </PopoverPositionerContext.Provider>
  );
}

export interface PopoverContentProps
  extends React.ComponentPropsWithoutRef<typeof RadixPopover.Content> {}

const PopoverContent = React.forwardRef<HTMLDivElement, PopoverContentProps>(
  ({ className, style, side, align, sideOffset, ...props }, ref) => {
    const popoverCtx = useContext(PopoverContext);
    const posCtx = useContext(PopoverPositionerContext);
    const mergedZ = style?.zIndex ?? posCtx.style?.zIndex ?? 1200;

    return (
      <RadixPopover.Content
        ref={ref}
        side={side ?? popoverCtx.side}
        align={align ?? popoverCtx.align}
        sideOffset={sideOffset ?? popoverCtx.sideOffset}
        collisionPadding={8}
        data-slot="popover-content"
        data-z={String(mergedZ)}
        className={cn("sr-popover", className)}
        style={{
          zIndex: mergedZ,
          pointerEvents: "auto",
          ...posCtx.style,
          ...style,
        }}
        {...props}
      />
    );
  }
);
PopoverContent.displayName = "Popover.Content";

export const Popover = {
  Root: PopoverRoot,
  Trigger: RadixPopover.Trigger,
  Anchor: RadixPopover.Anchor,
  Positioner: PopoverPositioner,
  Content: PopoverContent,
  CloseTrigger: RadixPopover.Close,
};
