export const DEFAULT_CLOSE_LABEL = "关闭";

/**
 * Resolves the accessible name for dialog close triggers.
 * An explicit non-empty label from the caller always wins; otherwise falls back to "关闭".
 */
export function resolveCloseTriggerLabel(ariaLabel?: string | null): string {
  const trimmed = typeof ariaLabel === "string" ? ariaLabel.trim() : "";
  return trimmed.length > 0 ? trimmed : DEFAULT_CLOSE_LABEL;
}

/**
 * Returns the focusable elements inside a container in DOM order.
 * Hidden, disabled, aria-hidden, and tabindex=-1 elements are skipped.
 */
export function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
  ].join(",");
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.tabIndex < 0) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    return el.getClientRects().length > 0;
  });
}

/**
 * Computes the next index inside a focus trap for Tab / Shift+Tab.
 * currentIndex === -1 means focus is currently outside the trap.
 */
export function computeFocusTrapIndex(currentIndex: number, count: number, shiftKey: boolean): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return shiftKey ? count - 1 : 0;
  }
  const delta = shiftKey ? -1 : 1;
  return (currentIndex + delta + count) % count;
}

/**
 * Traps Tab / Shift+Tab focus inside the given container, wrapping at both edges.
 * If focus is outside the container, moves it to the first (or last) focusable element.
 */
export function trapFocusKeyDown(container: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== "Tab") return;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    return;
  }
  const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
  const currentIndex = active ? focusables.indexOf(active) : -1;
  const naturalNext = currentIndex + (event.shiftKey ? -1 : 1);
  const nextIndex = computeFocusTrapIndex(currentIndex, focusables.length, event.shiftKey);
  if (nextIndex < 0) {
    event.preventDefault();
    return;
  }
  if (currentIndex !== -1 && nextIndex === naturalNext) return;
  event.preventDefault();
  focusables[nextIndex]?.focus();
}

export interface RowKeyEventLike {
  key: string;
  target?: unknown;
  currentTarget?: unknown;
}

export function isRowActivationKey(key: string): boolean {
  return key === "Enter" || key === " ";
}

/**
 * True only when Enter/Space was pressed on the row itself, not on a nested control
 * (button, input, checkbox, ...) whose own keyboard behavior must not be hijacked.
 */
export function shouldHandleRowKeyActivation(event: RowKeyEventLike): boolean {
  if (!isRowActivationKey(event.key)) return false;
  return event.target === event.currentTarget;
}
