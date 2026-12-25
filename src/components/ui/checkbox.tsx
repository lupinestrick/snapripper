"use client";

import React from "react";
import { Checkbox as ArkCheckbox } from "@ark-ui/react/checkbox";
import { Check, Minus } from "lucide-react";
import { checkbox as checkboxRecipe } from "@/../styled-system/recipes";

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
 * 统一复选框（基于 Ark UI Checkbox + Park UI checkbox recipe）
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
  const classes = checkboxRecipe({ size });

  return (
    <ArkCheckbox.Root
      checked={indeterminate ? "indeterminate" : checked}
      disabled={disabled}
      onCheckedChange={(details) => onChange(details.checked === true)}
      data-size={size}
      className={[classes.root, "sr-checkbox", className].filter(Boolean).join(" ")}
      style={style}
      onClick={onClick}
    >
      <ArkCheckbox.HiddenInput aria-label={ariaLabel} />
      <ArkCheckbox.Control className={classes.control}>
        <ArkCheckbox.Indicator className={classes.indicator}>
          <Check size={size === "sm" ? 10 : 12} strokeWidth={3} />
        </ArkCheckbox.Indicator>
        <ArkCheckbox.Indicator className={classes.indicator} indeterminate>
          <Minus size={size === "sm" ? 10 : 12} strokeWidth={3} />
        </ArkCheckbox.Indicator>
      </ArkCheckbox.Control>
      {label && <ArkCheckbox.Label className={classes.label}>{label}</ArkCheckbox.Label>}
    </ArkCheckbox.Root>
  );
}
