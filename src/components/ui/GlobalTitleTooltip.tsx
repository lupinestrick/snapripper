"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

interface TooltipState {
  text: string;
  anchorRect: DOMRect;
}

const SHOW_DELAY_MS = 220;
const EDGE_MARGIN = 10;
const GAP = 8;

function findTitleHost(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  let el: Element | null = target;
  while (el && el !== document.body) {
    if (el instanceof HTMLElement) {
      const title = el.getAttribute("title");
      if (title && title.trim().length > 0) return el;
      const stashed = el.getAttribute("data-sr-native-title");
      if (stashed && stashed.trim().length > 0) return el;
    }
    el = el.parentElement;
  }
  return null;
}

function restoreTitle(el: HTMLElement | null) {
  if (!el) return;
  const stashed = el.getAttribute("data-sr-native-title");
  if (stashed !== null) {
    if (!el.hasAttribute("title")) {
      el.setAttribute("title", stashed);
    }
    el.removeAttribute("data-sr-native-title");
  }
}

export function GlobalTitleTooltip() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; placement: "top" | "bottom" } | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const activeHostRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hideAndRestore = () => {
      clearTimer();
      restoreTitle(activeHostRef.current);
      activeHostRef.current = null;
      setTooltip(null);
      setCoords(null);
    };

    const handlePointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const host = findTitleHost(e.target);
      if (!host) {
        if (activeHostRef.current) hideAndRestore();
        return;
      }
      if (host === activeHostRef.current) return;

      hideAndRestore();

      const text = host.getAttribute("title") ?? host.getAttribute("data-sr-native-title") ?? "";
      if (!text.trim()) return;

      // Stash native title immediately so the OS tooltip never appears.
      if (host.hasAttribute("title")) {
        host.setAttribute("data-sr-native-title", text);
        host.removeAttribute("title");
      }
      activeHostRef.current = host;

      timerRef.current = window.setTimeout(() => {
        if (activeHostRef.current !== host || !host.isConnected) return;
        const rect = host.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        setTooltip({ text, anchorRect: rect });
      }, SHOW_DELAY_MS);
    };

    const handlePointerOut = (e: PointerEvent) => {
      const host = activeHostRef.current;
      if (!host) return;
      const related = e.relatedTarget as Node | null;
      if (related && host.contains(related)) return;
      hideAndRestore();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeHostRef.current) {
        hideAndRestore();
      }
    };

    document.addEventListener("pointerover", handlePointerOver, true);
    document.addEventListener("pointerout", handlePointerOut, true);
    document.addEventListener("pointerdown", hideAndRestore, true);
    document.addEventListener("scroll", hideAndRestore, true);
    window.addEventListener("blur", hideAndRestore);
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      clearTimer();
      restoreTitle(activeHostRef.current);
      document.removeEventListener("pointerover", handlePointerOver, true);
      document.removeEventListener("pointerout", handlePointerOut, true);
      document.removeEventListener("pointerdown", hideAndRestore, true);
      document.removeEventListener("scroll", hideAndRestore, true);
      window.removeEventListener("blur", hideAndRestore);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip || !bubbleRef.current) return;
    const rect = bubbleRef.current.getBoundingClientRect();
    const { anchorRect } = tooltip;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchorRect.left + anchorRect.width / 2 - rect.width / 2;
    left = Math.max(EDGE_MARGIN, Math.min(left, vw - rect.width - EDGE_MARGIN));

    let placement: "top" | "bottom" = "top";
    let top = anchorRect.top - rect.height - GAP;
    if (top < EDGE_MARGIN && anchorRect.bottom + GAP + rect.height <= vh - EDGE_MARGIN) {
      placement = "bottom";
      top = anchorRect.bottom + GAP;
    } else if (top < EDGE_MARGIN) {
      top = EDGE_MARGIN;
    }

    setCoords({ left, top, placement });
  }, [tooltip]);

  if (!tooltip) return null;

  return (
    <div
      ref={bubbleRef}
      role="tooltip"
      className="sr-tooltip"
      data-placement={coords?.placement ?? "top"}
      style={{
        position: "fixed",
        left: coords ? `${coords.left}px` : "-9999px",
        top: coords ? `${coords.top}px` : "-9999px",
        maxWidth: "min(320px, calc(100vw - 24px))",
        whiteSpace: "pre-line",
        zIndex: 1500,
        pointerEvents: "none",
        visibility: coords ? "visible" : "hidden",
      }}
    >
      {tooltip.text}
    </div>
  );
}
