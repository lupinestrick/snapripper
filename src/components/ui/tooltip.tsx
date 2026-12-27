"use client";

import React from "react";
import { Tooltip as RadixTooltip } from "radix-ui";

export function Tooltip({
  content,
  children,
}: {
  content: React.ReactNode;
  children: React.ReactElement;
}) {
  return (
    <RadixTooltip.Provider delayDuration={160} skipDelayDuration={60}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild data-slot="tooltip-trigger">
          {children}
        </RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side="top"
            sideOffset={8}
            collisionPadding={10}
            data-slot="tooltip-content"
            className="sr-tooltip z-[1500]"
          >
            {content}
            <RadixTooltip.Arrow
              width={10}
              height={5}
              className="sr-tooltip-arrow"
            />
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
