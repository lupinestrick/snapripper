"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";

export interface HorizontalStripProps {
  ariaLabel: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  children: React.ReactNode;
  activeKey?: string | null;
  expandable?: boolean;
  itemCount?: number;
  style?: React.CSSProperties;
}

/**
 * Park UI 风格的横向二级导航条（支持固定首项、左右渐隐滚动箭头与多行展开切换）
 */
export function HorizontalStrip({
  ariaLabel,
  leading,
  trailing,
  children,
  activeKey,
  expandable = true,
  itemCount,
  style,
}: HorizontalStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollerId = useId();
  const [expanded, setExpanded] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const getScrollBehavior = (): ScrollBehavior => {
    if (typeof window === "undefined") return "auto";
    const mode = document.documentElement?.dataset?.motionMode;
    if (mode === "reduced" || mode === "off") return "auto";
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return "auto";
    return "smooth";
  };

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el || expanded) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScroll - el.scrollLeft > 4);
  }, [expanded]);

  useEffect(() => {
    updateScrollState();
    const el = scrollerRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => updateScrollState());
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateScrollState, children]);

  // Keep the active pill smoothly scrolled into view when switching in single-row mode
  useEffect(() => {
    if (expanded) return;
    const el = scrollerRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[data-active="true"]');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: getScrollBehavior(), block: "nearest", inline: "nearest" });
    }
  }, [activeKey, expanded]);

  const scrollByAmount = (delta: number) => {
    scrollerRef.current?.scrollBy({ left: delta, behavior: getScrollBehavior() });
  };

  const hasOverflow = canScrollLeft || canScrollRight;
  const maskImage =
    !expanded && (canScrollLeft || canScrollRight)
      ? `linear-gradient(to right, ${canScrollLeft ? "transparent 0%, black 22px" : "black 0%"}, ${
          canScrollRight ? "black calc(100% - 22px), transparent 100%" : "black 100%"
        })`
      : undefined;

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      data-expanded={expanded ? "true" : "false"}
      className="sr-hstrip"
      style={style}
    >
      {leading && (
        <div
          style={{
            display: "inline-flex",
            alignItems: "stretch",
            gap: "0.25rem",
            flexShrink: 0,
          }}
        >
          {leading}
          <span
            aria-hidden="true"
            style={{
              alignSelf: "center",
              width: "1px",
              height: "15px",
              backgroundColor: "var(--border-subtle)",
              marginInline: "0.15rem",
            }}
          />
        </div>
      )}

      {!expanded && canScrollLeft && (
        <button
          type="button"
          className="sr-hstrip-arrow"
          aria-label="向左滚动"
          onClick={() => scrollByAmount(-220)}
        >
          <ChevronLeft size={13} />
        </button>
      )}

      <div
        id={scrollerId}
        ref={scrollerRef}
        onScroll={updateScrollState}
        className="sr-hstrip-scroller"
        style={
          maskImage
            ? {
                WebkitMaskImage: maskImage,
                maskImage,
              }
            : undefined
        }
      >
        {children}
      </div>

      {!expanded && canScrollRight && (
        <button
          type="button"
          className="sr-hstrip-arrow"
          aria-label="向右滚动"
          onClick={() => scrollByAmount(220)}
        >
          <ChevronRight size={13} />
        </button>
      )}

      {expandable && (hasOverflow || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={scrollerId}
          onClick={() => setExpanded((prev) => !prev)}
          title={expanded ? "收起为单行滚动" : "展开查看全部"}
          style={{
            alignSelf: "center",
            display: "inline-flex",
            alignItems: "center",
            gap: "0.2rem",
            padding: "0.2rem 0.45rem",
            borderRadius: "var(--radius-control, 6px)",
            border: "none",
            backgroundColor: expanded ? "var(--accent-subtle)" : "transparent",
            color: expanded ? "var(--accent-text)" : "var(--text-muted)",
            fontSize: "0.72rem",
            fontWeight: 500,
            cursor: "pointer",
            flexShrink: 0,
            whiteSpace: "nowrap",
          }}
        >
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          <span>{expanded ? "收起" : itemCount ? `全部 ${itemCount}` : "展开"}</span>
        </button>
      )}

      {trailing}
    </div>
  );
}
