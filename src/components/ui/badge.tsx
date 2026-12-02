import React from "react";
import { badge, type BadgeVariantProps } from "@/../styled-system/recipes";

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    BadgeVariantProps {}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ variant = "subtle", size = "md", className = "", style, ...props }, ref) => {
    const classes = badge({ variant, size });

    let bg = "var(--accent-subtle)";
    let borderColor = "var(--accent-border)";
    let color = "var(--accent-text)";

    if (variant === "solid") {
      bg = "var(--accent-solid)";
      borderColor = "var(--accent-solid)";
      color = "var(--accent-fg, #ffffff)";
    } else if (variant === "outline") {
      bg = "transparent";
      borderColor = "var(--border-subtle)";
      color = "var(--text-muted)";
    }

    const padding =
      size === "sm"
        ? "0.12rem 0.48rem"
        : size === "lg"
        ? "0.28rem 0.8rem"
        : "0.18rem 0.58rem";

    const fontSize =
      size === "sm"
        ? "0.7rem"
        : size === "lg"
        ? "0.85rem"
        : "0.75rem";

    const borderStyleProps = style?.border
      ? {}
      : {
          borderWidth: "1px",
          borderStyle: "solid",
          borderColor,
        };

    return (
      <span
        ref={ref}
        className={`${classes} ${className}`}
        style={{
          borderRadius: "var(--radius-control, 6px)",
          display: "inline-flex",
          alignItems: "center",
          gap: "0.25rem",
          fontWeight: 600,
          fontVariantNumeric: "tabular-nums",
          backgroundColor: bg,
          ...borderStyleProps,
          color,
          padding,
          fontSize,
          ...style,
        }}
        {...props}
      />
    );
  }
);
Badge.displayName = "Badge";
