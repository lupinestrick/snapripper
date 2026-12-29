"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface WholeWordToggleProps {
  pressed: boolean;
  indexNumber: number;
  preventBlurOnMouseDown?: boolean;
  onToggle: () => void;
}

/** Compact pill toggle for enabling ASCII word-boundary matching on title/url contains rules. */
export function WholeWordToggle({
  pressed,
  indexNumber,
  preventBlurOnMouseDown = false,
  onToggle,
}: WholeWordToggleProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      pill
      aria-pressed={pressed}
      aria-label={`条件 ${indexNumber} 整词匹配`}
      title={pressed ? "已开启整词匹配（点击关闭）" : "仅匹配完整英文词边界（点击开启）"}
      onMouseDown={preventBlurOnMouseDown ? (e) => e.preventDefault() : undefined}
      onClick={onToggle}
      className={cn(
        "h-[26px] shrink-0 px-[0.48rem] text-[0.68rem] leading-none",
        pressed
          ? "border-[var(--accent-border)] bg-accent text-accent-foreground hover:bg-accent"
          : "border-[var(--border-subtle)] bg-transparent text-muted-foreground hover:text-foreground"
      )}
    >
      整词
    </Button>
  );
}
