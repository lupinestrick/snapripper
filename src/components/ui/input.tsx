import React from "react";
import { input, type InputVariantProps } from "@/../styled-system/recipes";

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">,
    InputVariantProps {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ size = "md", className = "", style, ...props }, ref) => {
    const classes = input({ size });
    return (
      <input
        ref={ref}
        className={`${classes} ${className}`}
        style={{
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-btn, 6px)",
          color: "var(--text-main)",
          padding: "0.5rem 0.75rem",
          outline: "none",
          width: "100%",
          fontSize: "0.85rem",
          ...style,
        }}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className = "", style, ...props }, ref) => {
    const classes = input({ size: "md" });
    return (
      <textarea
        ref={ref}
        className={`${classes} ${className}`}
        style={{
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "var(--radius-btn, 6px)",
          color: "var(--text-main)",
          padding: "0.5rem 0.75rem",
          outline: "none",
          width: "100%",
          fontSize: "0.82rem",
          lineHeight: 1.45,
          ...style,
        }}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";
