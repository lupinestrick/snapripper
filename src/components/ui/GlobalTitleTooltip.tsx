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
  if (
    target.closest(
      '[data-slot="tooltip-trigger"], [data-scope="tooltip"][data-part="trigger"]'
    )
  ) {
    return null;
  }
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

function isModalBackdropActive(): boolean {
  return Boolean(
    document.body.hasAttribute("data-inert") ||
      document.body.hasAttribute("data-scroll-locked") ||
      document.querySelector('[role="dialog"][data-state="open"]')
  );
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
  const [coords, setCoords] = useState<{
    left: number;
    top: number;
    placement: "top" | "bottom";
  } | null>(null);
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
      if (
        isModalBackdropActive() &&
        e.target instanceof Element &&
        !e.target.closest('[role="dialog"]')
      ) {
        hideAndRestore();
        return;
      }
      const host = findTitleHost(e.target);
      if (!host) {
        if (activeHostRef.current) hideAndRestore();
        return;
      }
      if (host === activeHostRef.current) return;

      hideAndRestore();

      const text =
        host.getAttribute("title") ??
        host.getAttribute("data-sr-native-title") ??
        "";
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
      if (
        activeHostRef.current &&
        (e.key === "Escape" || e.key === "Enter" || e.key === " ")
      ) {
        hideAndRestore();
      }
    };

    const bodyObserver = new MutationObserver(() => {
      if (
        isModalBackdropActive() &&
        activeHostRef.current &&
        !activeHostRef.current.closest('[role="dialog"]')
      ) {
        hideAndRestore();
      }
    });
    bodyObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-inert", "data-scroll-locked"],
      childList: true,
    });

    document.addEventListener("pointerover", handlePointerOver, true);
    document.addEventListener("pointerout", handlePointerOut, true);
    document.addEventListener("pointerdown", hideAndRestore, true);
    document.addEventListener("click", hideAndRestore, true);
    document.addEventListener("scroll", hideAndRestore, true);
    window.addEventListener("blur", hideAndRestore);
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      clearTimer();
      bodyObserver.disconnect();
      restoreTitle(activeHostRef.current);
      document.removeEventListener("pointerover", handlePointerOver, true);
      document.removeEventListener("pointerout", handlePointerOut, true);
      document.removeEventListener("pointerdown", hideAndRestore, true);
      document.removeEventListener("click", hideAndRestore, true);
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
    if (
      top < EDGE_MARGIN &&
      anchorRect.bottom + GAP + rect.height <= vh - EDGE_MARGIN
    ) {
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
      data-slot="global-title-tooltip"
      className="sr-tooltip pointer-events-none fixed z-[1500] max-w-[min(320px,calc(100vw-24px))] whitespace-pre-line"
      data-placement={coords?.placement ?? "top"}
      style={{
        left: coords ? `${coords.left}px` : "-9999px",
        top: coords ? `${coords.top}px` : "-9999px",
        visibility: coords ? "visible" : "hidden",
      }}
    >
      {tooltip.text}
    </div>
  );
}
