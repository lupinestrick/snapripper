"use client";

import React from "react";
import { Menu as ArkMenu } from "@ark-ui/react/menu";
import { Portal } from "@ark-ui/react/portal";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { menu as menuRecipe } from "@/../styled-system/recipes";

const classes = menuRecipe({ size: "sm" });

export const Menu = {
  Root: ArkMenu.Root,
  Trigger: ArkMenu.Trigger,
  Positioner: ({
    children,
    style,
    ...props
  }: React.ComponentProps<typeof ArkMenu.Positioner>) => {
    const dialogContainer = useDialogPortalContainer();
    return (
      <Portal container={dialogContainer}>
        <ArkMenu.Positioner
          className={classes.positioner}
          style={{ zIndex: 1200, pointerEvents: "auto", ...style }}
          {...props}
        >
          {children}
        </ArkMenu.Positioner>
      </Portal>
    );
  },
  Content: ({
    className = "",
    ...props
  }: React.ComponentProps<typeof ArkMenu.Content>) => (
    <ArkMenu.Content
      className={[classes.content, "sr-menu", className].filter(Boolean).join(" ")}
      {...props}
    />
  ),
  Item: ({
    className = "",
    ...props
  }: React.ComponentProps<typeof ArkMenu.Item>) => (
    <ArkMenu.Item
      className={[classes.item, className].filter(Boolean).join(" ")}
      {...props}
    />
  ),
  ItemText: ArkMenu.ItemText,
  ItemGroup: ArkMenu.ItemGroup,
  ItemGroupLabel: ArkMenu.ItemGroupLabel,
  Separator: ArkMenu.Separator,
};
