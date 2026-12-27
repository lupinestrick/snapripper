"use client";

import React, { useId } from "react";
import { Switch as RadixSwitch } from "radix-ui";
import { cn } from "@/lib/utils";

export interface SwitchRowProps {
  label: React.ReactNode;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  /**
   * "card": bordered subtle card row (SettingsPage, AIModelSettingsHopup)
   * "inline": compact borderless row (modals & dense option lists)
   */
  variant?: "card" | "inline";
  fontSize?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 统一样式的切换开关行（基于 Radix UI Switch + Tailwind v4）
 */
export function SwitchRow({
  label,
  description,
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  variant = "card",
  fontSize,
  className,
  style,
}: SwitchRowProps) {
  const isCard = variant === "card";
  const switchId = useId();
  const labelId = useId();

  return (
    <div
      data-slot="switch-row"
      data-variant={variant}
      data-disabled={disabled ? "" : undefined}
      className={cn(
        "sr-switch",
        isCard &&
          "rounded-[var(--radius-control,6px)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-[0.8rem] py-[0.6rem]",
        !isCard && "bg-transparent py-[0.18rem]",
        className
      )}
      style={style}
    >
      <label
        htmlFor={switchId}
        id={labelId}
        className={cn(
          "min-w-0 flex-1",
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        )}
      >
        <div
          className={cn(
            isCard
              ? "text-[0.82rem] font-medium text-[var(--text-main)]"
              : "text-[0.76rem] font-normal text-[var(--text-muted)]"
          )}
          style={fontSize ? { fontSize } : undefined}
        >
          {label}
        </div>
        {description && (
          <div className="mt-[0.1rem] text-[0.71rem] leading-[1.35] text-[var(--text-muted)]">
            {description}
          </div>
        )}
      </label>
      <RadixSwitch.Root
        id={switchId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : labelId}
        data-slot="switch"
        data-variant={variant}
        className="sr-switch-control"
      >
        <RadixSwitch.Thumb
          data-slot="switch-thumb"
          className="sr-switch-thumb"
        />
      </RadixSwitch.Root>
    </div>
  );
}
