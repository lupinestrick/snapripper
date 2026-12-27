"use client";

import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "sr-btn inline-flex items-center justify-center gap-[0.35rem] border font-medium cursor-pointer transition-[background-color,border-color,color,box-shadow,opacity,transform] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        outline:
          "border-[var(--btn-outline-border)] bg-[var(--btn-outline-bg)] text-[var(--text-muted)] shadow-[var(--shadow-sm)]",
        solid:
          "border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-fg)] shadow-[0_1px_2px_color-mix(in_srgb,var(--accent-solid)_24%,transparent)]",
        subtle:
          "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent-text)] shadow-none",
        ghost:
          "border-transparent bg-transparent text-[var(--text-muted)] shadow-none",
      },
      size: {
        xs: "px-[0.75rem] py-[0.3rem] text-[0.75rem]",
        sm: "px-[0.85rem] py-[0.35rem] text-[0.8rem]",
        md: "px-[1rem] py-[0.4rem] text-[0.85rem]",
        lg: "px-[1.25rem] py-[0.55rem] text-[0.9rem]",
      },
      pill: {
        true: "rounded-full",
        false: "rounded-[var(--radius-control,6px)]",
      },
    },
    defaultVariants: {
      variant: "outline",
      size: "xs",
      pill: false,
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "outline",
      size = "xs",
      pill = false,
      asChild = false,
      className,
      style,
      children,
      ...props
    },
    ref
  ) => {
    // Strip undefined keys from caller style so conditional `undefined` never clears base tokens.
    const cleanStyle = style
      ? (Object.fromEntries(
          Object.entries(style).filter(([, v]) => v !== undefined)
        ) as React.CSSProperties)
      : undefined;

    const Comp = asChild ? Slot.Root : "button";

    return (
      <Comp
        ref={ref}
        data-slot="button"
        data-variant={variant}
        data-size={size}
        aria-label={
          props["aria-label"] ||
          (typeof children !== "string" ? props.title : undefined)
        }
        className={cn(buttonVariants({ variant, size, pill }), className)}
        style={cleanStyle}
        {...props}
      >
        {children}
      </Comp>
    );
  }
);

Button.displayName = "Button";
