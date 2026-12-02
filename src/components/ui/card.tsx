import React from "react";
import { card } from "@/../styled-system/recipes";

export interface CardRootProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: "card" | "surface" | "subtle";
  padding?: string;
}

export const Card = {
  Root: React.forwardRef<HTMLDivElement, CardRootProps>(
    ({ className = "", style, surface = "card", padding = "1.15rem 1.25rem", ...props }, ref) => {
      const classes = card();
      return (
        <div
          ref={ref}
          data-surface={surface}
          className={[classes.root, "sr-card", className].filter(Boolean).join(" ")}
          style={{
            padding,
            ...style,
          }}
          {...props}
        />
      );
    }
  ),
  Header: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = card();
      return (
        <div
          ref={ref}
          className={`${classes.header} ${className}`}
          style={{ marginBottom: "1rem", ...style }}
          {...props}
        />
      );
    }
  ),
  Title: React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = card();
      return (
        <h3
          ref={ref}
          className={`${classes.title} ${className}`}
          style={{ fontSize: "1rem", fontWeight: 600, color: "var(--text-main)", ...style }}
          {...props}
        />
      );
    }
  ),
  Description: React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = card();
      return (
        <p
          ref={ref}
          className={`${classes.description} ${className}`}
          style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "0.25rem", ...style }}
          {...props}
        />
      );
    }
  ),
  Body: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = card();
      return <div ref={ref} className={`${classes.body} ${className}`} style={style} {...props} />;
    }
  ),
  Footer: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ className = "", style, ...props }, ref) => {
      const classes = card();
      return (
        <div
          ref={ref}
          className={`${classes.footer} ${className}`}
          style={{ marginTop: "1.25rem", display: "flex", justifyContent: "flex-end", gap: "0.5rem", ...style }}
          {...props}
        />
      );
    }
  ),
};

Card.Root.displayName = "Card.Root";
Card.Header.displayName = "Card.Header";
Card.Title.displayName = "Card.Title";
Card.Description.displayName = "Card.Description";
Card.Body.displayName = "Card.Body";
Card.Footer.displayName = "Card.Footer";
