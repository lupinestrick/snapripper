"use client";

import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva(
  "rounded-[0.6rem] border px-3 py-2 text-[0.78rem] leading-[1.45]",
  {
    variants: {
      variant: {
        default:
          "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-main)]",
        destructive:
          "border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[var(--danger)]",
        warning:
          "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]",
        success:
          "border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success,var(--accent))]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof alertVariants> {}

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  function Alert({ className, variant = "default", role, ...props }, ref) {
    const resolvedRole =
      role ?? (variant === "destructive" ? "alert" : "status");
    return (
      <div
        ref={ref}
        role={resolvedRole}
        data-slot="alert"
        data-variant={variant}
        className={cn(alertVariants({ variant }), className)}
        {...props}
      />
    );
  }
);
