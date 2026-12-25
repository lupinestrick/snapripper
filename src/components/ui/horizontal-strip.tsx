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
  const stripRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollerId = useId();
  const [expanded, setExpanded] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollTimerRef = useRef<number | null>(null);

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

  const updateIndicator = useCallback(() => {
    const strip = stripRef.current;
    const scroller = scrollerRef.current;
    if (!strip || expanded) {
      setIndicator(null);
      return;
    }
    const activeEl = strip.querySelector<HTMLElement>('.sr-hstrip-item[data-active="true"]');
    if (!activeEl) {
      setIndicator(null);
      return;
    }
    const stripRect = strip.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    if (activeRect.width <= 0) {
      setIndicator(null);
      return;
    }
    const boundsRect = scroller && scroller.contains(activeEl) ? scroller.getBoundingClientRect() : stripRect;
    const clipLeft = Math.max(activeRect.left, boundsRect.left);
    const clipRight = Math.min(activeRect.right, boundsRect.right);
    if (clipRight <= clipLeft) {
      setIndicator(null);
      return;
    }
    setIndicator({ left: clipLeft - stripRect.left, width: clipRight - clipLeft });
  }, [expanded]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    updateScrollState();
    updateIndicator();
    const el = scrollerRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => {
      updateScrollState();
      updateIndicator();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateScrollState, updateIndicator, children]);

  // Keep the active pill smoothly scrolled into view when switching in single-row mode
  useEffect(() => {
    if (expanded) {
      setIndicator(null);
      return;
    }
    const el = scrollerRef.current;
    if (el) {
      const activeEl = el.querySelector<HTMLElement>('[data-active="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: getScrollBehavior(), block: "nearest", inline: "nearest" });
      }
    }
    const raf = window.requestAnimationFrame(() => updateIndicator());
    return () => window.cancelAnimationFrame(raf);
  }, [activeKey, expanded, updateIndicator]);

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
      ref={stripRef}
      role="region"
      aria-label={ariaLabel}
      data-expanded={expanded ? "true" : "false"}
      data-has-indicator={indicator ? "true" : "false"}
      className="sr-hstrip"
      style={style}
    >
      {indicator && !expanded && (
        <span
          aria-hidden="true"
          className="sr-hstrip-indicator"
          data-scrolling={isScrolling ? "true" : "false"}
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
          }}
        />
      )}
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
        onScroll={() => {
          setIsScrolling(true);
          if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
          scrollTimerRef.current = window.setTimeout(() => {
            setIsScrolling(false);
            scrollTimerRef.current = null;
          }, 120);
          updateScrollState();
          updateIndicator();
        }}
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
