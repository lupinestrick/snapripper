/**
 * Keyboard behavior shared by the custom combobox/listbox dropdowns in the
 * settings and add-provider forms (Arrow keys, Home/End, Enter, Escape).
 */

export type ListboxKeyAction =
  | { type: "open"; index: number }
  | { type: "close" }
  | { type: "move"; index: number }
  | { type: "select"; index: number }
  | { type: "none" };

export interface ListboxKeyState {
  isOpen: boolean;
  count: number;
  activeIndex: number;
}

export function resolveListboxKeyAction(key: string, state: ListboxKeyState): ListboxKeyAction {
  const { isOpen, count, activeIndex } = state;

  if (key === "Escape") {
    return isOpen ? { type: "close" } : { type: "none" };
  }

  if (key === "ArrowDown") {
    if (count <= 0) return { type: "none" };
    if (!isOpen) return { type: "open", index: 0 };
    const current = activeIndex < 0 || activeIndex >= count ? -1 : activeIndex;
    return { type: "move", index: (current + 1) % count };
  }

  if (key === "ArrowUp") {
    if (count <= 0) return { type: "none" };
    if (!isOpen) return { type: "open", index: count - 1 };
    const current = activeIndex < 0 || activeIndex >= count ? count : activeIndex;
    return { type: "move", index: (current - 1 + count) % count };
  }

  if (key === "Home") {
    if (count <= 0) return { type: "none" };
    return isOpen ? { type: "move", index: 0 } : { type: "open", index: 0 };
  }

  if (key === "End") {
    if (count <= 0) return { type: "none" };
    return isOpen ? { type: "move", index: count - 1 } : { type: "open", index: count - 1 };
  }

  if (key === "Enter") {
    if (!isOpen || count <= 0) return { type: "none" };
    if (activeIndex < 0 || activeIndex >= count) return { type: "none" };
    return { type: "select", index: activeIndex };
  }

  return { type: "none" };
}
