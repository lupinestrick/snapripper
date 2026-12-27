"use client";

import React, { useId } from "react";
import { Checkbox as RadixCheckbox } from "radix-ui";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: React.ReactNode;
  size?: "sm" | "md";
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent<HTMLLabelElement>) => void;
}

/**
 * 统一复选框（基于 Radix UI Checkbox + Tailwind v4）
 */
export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  size = "sm",
  disabled = false,
  ariaLabel,
  className,
  style,
  onClick,
}: CheckboxProps) {
  const inputId = useId();

  return (
    <label
      htmlFor={inputId}
      data-slot="checkbox-wrapper"
      data-size={size}
      data-disabled={disabled ? "" : undefined}
      className={cn("sr-checkbox", className)}
      style={style}
      onClick={onClick}
    >
      <RadixCheckbox.Root
        id={inputId}
        checked={indeterminate ? "indeterminate" : checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onCheckedChange={(next) => onChange(next === true)}
        data-slot="checkbox"
        data-size={size}
        className="sr-checkbox-control"
      >
        <RadixCheckbox.Indicator
          data-slot="checkbox-indicator"
          className="sr-checkbox-indicator"
        >
          {indeterminate ? (
            <Minus size={size === "sm" ? 10 : 12} strokeWidth={3} />
          ) : (
            <Check size={size === "sm" ? 10 : 12} strokeWidth={3} />
          )}
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      {label && (
        <span data-slot="checkbox-label" className="sr-checkbox-label">
          {label}
        </span>
      )}
    </label>
  );
}
