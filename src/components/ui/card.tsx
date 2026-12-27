import React from "react";
import { cn } from "@/lib/utils";

export interface CardRootProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: "card" | "surface" | "subtle";
  padding?: string;
}

export const Card = {
  Root: React.forwardRef<HTMLDivElement, CardRootProps>(
    (
      {
        className,
        style,
        surface = "card",
        padding = "1.15rem 1.25rem",
        ...props
      },
      ref
    ) => (
      <div
        ref={ref}
        data-slot="card"
        data-surface={surface}
        className={cn("sr-card", className)}
        style={{ padding, ...style }}
        {...props}
      />
    )
  ),
  Header: React.forwardRef<
    HTMLDivElement,
    React.HTMLAttributes<HTMLDivElement>
  >(({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-header"
      className={cn("mb-4", className)}
      {...props}
    />
  )),
  Title: React.forwardRef<
    HTMLHeadingElement,
    React.HTMLAttributes<HTMLHeadingElement>
  >(({ className, ...props }, ref) => (
    <h3
      ref={ref}
      data-slot="card-title"
      className={cn("text-[1rem] font-semibold text-[var(--text-main)]", className)}
      {...props}
    />
  )),
  Description: React.forwardRef<
    HTMLParagraphElement,
    React.HTMLAttributes<HTMLParagraphElement>
  >(({ className, ...props }, ref) => (
    <p
      ref={ref}
      data-slot="card-description"
      className={cn("mt-1 text-[0.8rem] text-[var(--text-muted)]", className)}
      {...props}
    />
  )),
  Body: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className, ...props }, ref) => (
      <div ref={ref} data-slot="card-content" className={cn(className)} {...props} />
    )
  ),
  Footer: React.forwardRef<
    HTMLDivElement,
    React.HTMLAttributes<HTMLDivElement>
  >(({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-footer"
      className={cn("mt-5 flex justify-end gap-2", className)}
      {...props}
    />
  )),
};

Card.Root.displayName = "Card.Root";
Card.Header.displayName = "Card.Header";
Card.Title.displayName = "Card.Title";
Card.Description.displayName = "Card.Description";
Card.Body.displayName = "Card.Body";
Card.Footer.displayName = "Card.Footer";
