"use client";

import React from "react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "outline" | "solid" | "subtle" | "ghost";
  size?: "xs" | "sm" | "md" | "lg";
  pill?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "outline",
      size = "xs",
      pill = false,
      className = "",
      style,
      onMouseEnter,
      onMouseLeave,
      children,
      ...props
    },
    ref
  ) => {
    // Hover/focus states are handled in CSS, including keyboard and touch input.

    // Theme-driven button styles:
    let bg = "var(--btn-outline-bg)";
    let borderColor = "var(--btn-outline-border)";
    let color = "var(--text-muted)";

    if (variant === "solid") {
      bg = "var(--accent-solid)";
      borderColor = "var(--accent-solid)";
      color = "var(--accent-fg, #ffffff)";
    } else if (variant === "subtle") {
      bg = "var(--accent-subtle)";
      borderColor = "var(--accent-border)";
      color = "var(--accent-text)";
    } else if (variant === "ghost") {
      bg = "transparent";
      borderColor = "transparent";
      color = "var(--text-muted)";
    } else {
      // "outline" - standard Park-UI / Workbench button style
      bg = "var(--btn-outline-bg)";
      borderColor = "var(--btn-outline-border)";
      color = "var(--text-muted)";
    }

    const padding =
      size === "xs"
        ? "0.3rem 0.75rem"
        : size === "sm"
        ? "0.35rem 0.85rem"
        : size === "lg"
        ? "0.55rem 1.25rem"
        : "0.4rem 1rem";

    const fontSize =
      size === "xs"
        ? "0.75rem"
        : size === "sm"
        ? "0.8rem"
        : size === "lg"
        ? "0.9rem"
        : "0.85rem";

    // Avoid React 19 warning about mixing shorthand (border) and non-shorthand (borderColor),
    // and strip undefined keys from caller style so conditional `undefined` never clears base tokens.
    const cleanStyle = style
      ? (Object.fromEntries(
          Object.entries(style).filter(([, v]) => v !== undefined)
        ) as React.CSSProperties)
      : undefined;

    const borderStyleProps = cleanStyle?.border
      ? {}
      : {
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor,
        };

    return (
      <button
        ref={ref}
        className={`sr-btn ${className}`}
        data-variant={variant}
        data-size={size}
        aria-label={props["aria-label"] || (typeof children !== "string" ? props.title : undefined)}
        style={{
          borderRadius: pill ? "9999px" : "var(--radius-control, 6px)",
          padding,
          fontSize,
          fontWeight: 500,
          backgroundColor: bg,
          ...borderStyleProps,
          color,
          boxShadow:
            variant === "outline"
              ? "var(--shadow-sm)"
              : variant === "solid"
                ? "0 1px 2px color-mix(in srgb, var(--accent-solid) 24%, transparent)"
                : "none",
          outline: "none",
          cursor: props.disabled ? "not-allowed" : "pointer",
          opacity: props.disabled ? 0.5 : 1,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "0.35rem",
          transition: "background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease, opacity 0.12s ease, transform 0.1s ease",
          ...cleanStyle,
        }}
        onMouseEnter={(e) => {
          onMouseEnter?.(e);
        }}
        onMouseLeave={(e) => {
          onMouseLeave?.(e);
        }}
        {...props}
      >
        {children}
      </button>
    );
  }
);

Button.displayName = "Button";
