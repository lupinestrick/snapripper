import React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const inputVariants = cva(
  "w-full rounded-[var(--radius-btn,6px)] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-main)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[3px] focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      size: {
        xs: "px-2 py-1 text-[0.75rem]",
        sm: "px-2.5 py-1.5 text-[0.8rem]",
        md: "px-3 py-2 text-[0.85rem]",
        lg: "px-3.5 py-2.5 text-[0.9rem]",
      },
    },
    defaultVariants: {
      size: "md",
    },
  }
);

export type InputVariantProps = VariantProps<typeof inputVariants>;

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">,
    InputVariantProps {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ size = "md", className, ...props }, ref) => (
    <input
      ref={ref}
      data-slot="input"
      className={cn(inputVariants({ size }), className)}
      {...props}
    />
  )
);
Input.displayName = "Input";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      data-slot="textarea"
      className={cn(inputVariants({ size: "md" }), "text-[0.82rem] leading-[1.45]", className)}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";
