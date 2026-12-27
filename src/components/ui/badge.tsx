import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[var(--radius-control,6px)] border font-semibold tabular-nums",
  {
    variants: {
      variant: {
        subtle:
          "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)]",
        solid:
          "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-fg)]",
        outline:
          "border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)]",
      },
      size: {
        sm: "px-[0.48rem] py-[0.12rem] text-[0.7rem]",
        md: "px-[0.58rem] py-[0.18rem] text-[0.75rem]",
        lg: "px-[0.8rem] py-[0.28rem] text-[0.85rem]",
      },
    },
    defaultVariants: {
      variant: "subtle",
      size: "md",
    },
  }
);

export type BadgeVariantProps = VariantProps<typeof badgeVariants>;

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    BadgeVariantProps {}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ variant = "subtle", size = "md", className, style, ...props }, ref) => {
    const cleanStyle = style
      ? (Object.fromEntries(
          Object.entries(style).filter(([, v]) => v !== undefined)
        ) as React.CSSProperties)
      : undefined;

    return (
      <span
        ref={ref}
        data-slot="badge"
        className={cn(badgeVariants({ variant, size }), className)}
        style={cleanStyle}
        {...props}
      />
    );
  }
);
Badge.displayName = "Badge";
