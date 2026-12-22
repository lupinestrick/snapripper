"use client";

import React from "react";
import { Switch as ArkSwitch } from "@ark-ui/react/switch";
import { switchRecipe } from "@/../styled-system/recipes";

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
  style?: React.CSSProperties;
}

/**
 * 统一样式的切换开关行（基于 Ark UI Switch + Park UI switchRecipe）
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
  style,
}: SwitchRowProps) {
  const isCard = variant === "card";
  const classes = switchRecipe({ size: isCard ? "md" : "sm" });

  return (
    <ArkSwitch.Root
      checked={checked}
      disabled={disabled}
      onCheckedChange={(details) => onChange(details.checked)}
      data-variant={variant}
      className={[classes.root, "sr-switch"].filter(Boolean).join(" ")}
      style={{
        padding: isCard ? "0.6rem 0.8rem" : "0.18rem 0",
        borderRadius: isCard ? "var(--radius-control, 6px)" : undefined,
        backgroundColor: isCard ? "var(--bg-subtle)" : "transparent",
        border: isCard ? "1px solid var(--border-subtle)" : undefined,
        ...style,
      }}
    >
      {/* Ark sets aria-labelledby to the visible label; when a custom ariaLabel is given,
          clear it so the custom name is the accessible name (aria-labelledby="" falls back to aria-label). */}
      <ArkSwitch.HiddenInput aria-label={ariaLabel} aria-labelledby={ariaLabel ? "" : undefined} />
      <ArkSwitch.Label
        className={classes.label}
        style={{
          flex: 1,
          minWidth: 0,
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        <div
          style={{
            fontSize: fontSize || (isCard ? "0.82rem" : "0.76rem"),
            fontWeight: isCard ? 500 : 400,
            color: isCard ? "var(--text-main)" : "var(--text-muted)",
          }}
        >
          {label}
        </div>
        {description && (
          <div
            style={{
              fontSize: "0.71rem",
              color: "var(--text-muted)",
              marginTop: "0.1rem",
              lineHeight: 1.35,
            }}
          >
            {description}
          </div>
        )}
      </ArkSwitch.Label>
      <ArkSwitch.Control className={classes.control}>
        <ArkSwitch.Thumb className={classes.thumb} />
      </ArkSwitch.Control>
    </ArkSwitch.Root>
  );
}
