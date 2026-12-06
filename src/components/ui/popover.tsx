"use client";

import React from "react";
import { Popover as ArkPopover } from "@ark-ui/react/popover";
import { Portal } from "@ark-ui/react/portal";
import { useDialogPortalContainer } from "@/components/ui/dialog";
import { popover as popoverRecipe } from "@/../styled-system/recipes";

const classes = popoverRecipe();

export const Popover = {
  Root: ArkPopover.Root,
  Trigger: ArkPopover.Trigger,
  Anchor: ArkPopover.Anchor,
  Positioner: ({
    children,
    style,
    ...props
  }: React.ComponentProps<typeof ArkPopover.Positioner>) => {
    const dialogContainer = useDialogPortalContainer();
    return (
      <Portal container={dialogContainer}>
        <ArkPopover.Positioner
          className={classes.positioner}
          style={{ zIndex: 1200, pointerEvents: "auto", ...style }}
          {...props}
        >
          {children}
        </ArkPopover.Positioner>
      </Portal>
    );
  },
  Content: ({
    className = "",
    ...props
  }: React.ComponentProps<typeof ArkPopover.Content>) => (
    <ArkPopover.Content
      className={[classes.content, "sr-popover", className].filter(Boolean).join(" ")}
      {...props}
    />
  ),
  CloseTrigger: ArkPopover.CloseTrigger,
};
