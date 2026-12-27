"use client";

import React, { createContext, useContext } from "react";
import { DropdownMenu as RadixDropdownMenu } from "radix-ui";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Side = "top" | "right" | "bottom" | "left";
type Align = "start" | "center" | "end";

interface PositioningConfig {
  placement?: string;
  gutter?: number;
  offset?: { mainAxis?: number; crossAxis?: number };
}

interface MenuContextValue {
  side: Side;
  align: Align;
  sideOffset: number;
  onSelect?: (details: { value: string }) => void;
}

interface MenuPositionerContextValue {
  style?: React.CSSProperties;
}

const MenuContext = createContext<MenuContextValue>({
  side: "bottom",
  align: "start",
  sideOffset: 4,
});

const MenuPositionerContext = createContext<MenuPositionerContextValue>({});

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

export interface MenuRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (details: { open: boolean }) => void;
  onSelect?: (details: { value: string }) => void;
  positioning?: PositioningConfig;
  lazyMount?: boolean;
  unmountOnExit?: boolean;
  children: React.ReactNode;
}

function MenuRoot({
  open,
  defaultOpen,
  onOpenChange,
  onSelect,
  positioning,
  children,
}: MenuRootProps) {
  const { side, align } = parsePlacement(positioning?.placement);
  const sideOffset = positioning?.gutter ?? positioning?.offset?.mainAxis ?? 4;

  return (
    <MenuContext.Provider value={{ side, align, sideOffset, onSelect }}>
      <RadixDropdownMenu.Root
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={(nextOpen) => onOpenChange?.({ open: nextOpen })}
      >
        {children}
      </RadixDropdownMenu.Root>
    </MenuContext.Provider>
  );
}

export interface MenuPositionerProps {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}

function MenuPositioner({ children, style }: MenuPositionerProps) {
  const dialogContainer = useDialogPortalContainer();
  return (
    <MenuPositionerContext.Provider value={{ style }}>
      <RadixDropdownMenu.Portal
        container={dialogContainer?.current ?? undefined}
      >
        {children}
      </RadixDropdownMenu.Portal>
    </MenuPositionerContext.Provider>
  );
}

export interface MenuContentProps
  extends React.ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content> {}

const MenuContent = React.forwardRef<HTMLDivElement, MenuContentProps>(
  ({ className, style, side, align, sideOffset, ...props }, ref) => {
    const menuCtx = useContext(MenuContext);
    const posCtx = useContext(MenuPositionerContext);
    const mergedZ = style?.zIndex ?? posCtx.style?.zIndex ?? 1200;

    return (
      <RadixDropdownMenu.Content
        ref={ref}
        side={side ?? menuCtx.side}
        align={align ?? menuCtx.align}
        sideOffset={sideOffset ?? menuCtx.sideOffset}
        collisionPadding={8}
        data-slot="dropdown-menu-content"
        data-z={String(mergedZ)}
        className={cn("sr-menu", className)}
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
MenuContent.displayName = "Menu.Content";

export interface MenuItemProps
  extends Omit<
    React.ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item>,
    "onSelect"
  > {
  value?: string;
  onSelect?: (event: Event) => void;
}

const MenuItem = React.forwardRef<HTMLDivElement, MenuItemProps>(
  ({ className, value, onSelect, ...props }, ref) => {
    const menuCtx = useContext(MenuContext);
    return (
      <RadixDropdownMenu.Item
        ref={ref}
        data-slot="dropdown-menu-item"
        data-value={value}
        className={cn("sr-menu-item", className)}
        onSelect={(event) => {
          onSelect?.(event);
          if (value !== undefined) {
            menuCtx.onSelect?.({ value });
          }
        }}
        {...props}
      />
    );
  }
);
MenuItem.displayName = "Menu.Item";

const MenuItemText = React.forwardRef<
  HTMLSpanElement,
  React.HTMLAttributes<HTMLSpanElement>
>(({ className, ...props }, ref) => (
  <span ref={ref} data-slot="dropdown-menu-item-text" className={className} {...props} />
));
MenuItemText.displayName = "Menu.ItemText";

export const Menu = {
  Root: MenuRoot,
  Trigger: RadixDropdownMenu.Trigger,
  Positioner: MenuPositioner,
  Content: MenuContent,
  Item: MenuItem,
  ItemText: MenuItemText,
  ItemGroup: RadixDropdownMenu.Group,
  ItemGroupLabel: RadixDropdownMenu.Label,
  Separator: RadixDropdownMenu.Separator,
};
