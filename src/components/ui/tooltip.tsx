"use client";

import React from "react";
import { Tooltip as ArkTooltip } from "@ark-ui/react/tooltip";
import { Portal } from "@ark-ui/react/portal";

export function Tooltip({ content, children }: {
  content: React.ReactNode;
  children: React.ReactElement;
}) {
  return (
    <ArkTooltip.Root openDelay={180} closeDelay={80} lazyMount unmountOnExit
      positioning={{ placement: "top", gutter: 8, strategy: "fixed" }}>
      <ArkTooltip.Trigger asChild>{children}</ArkTooltip.Trigger>
      <Portal>
        <ArkTooltip.Positioner style={{ zIndex: 1500 }}>
          <ArkTooltip.Content className="sr-tooltip">{content}</ArkTooltip.Content>
        </ArkTooltip.Positioner>
      </Portal>
    </ArkTooltip.Root>
  );
}