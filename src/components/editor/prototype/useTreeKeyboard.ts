"use client";

/**
 * Container-level tree keyboard navigation shared by the ledger and board styles.
 *
 * The scroll container takes focus and remembers one active row; arrow keys
 * move it, Space/Enter toggle its selection. Keeping focus on the container
 * means virtualized rows never need to be focused individually.
 */

import { useCallback, useMemo, useState, type FocusEvent, type KeyboardEvent } from "react";
import { getTreeKeyNavigation, resolveActiveRowId, type FlatTreeItem } from "../treeViewLogic";

const NAV_KEYS = ["ArrowDown", "ArrowUp", "Home", "End", "ArrowLeft", "ArrowRight"];

export function useTreeKeyboard(
  items: FlatTreeItem[],
  reveal: (index: number) => void,
  onToggleExpand: (id: string) => void,
  onToggleSelect: (id: string) => void
) {
  const [wantedId, setActiveId] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);

  const activeId = useMemo(() => resolveActiveRowId(items, wantedId), [items, wantedId]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const isContainer = e.target === e.currentTarget;

      if (!NAV_KEYS.includes(e.key)) {
        if (e.key === " " || e.key === "Enter") {
          // Only when the container itself has focus; a focused button keeps its own meaning.
          if (isContainer && activeId) {
            e.preventDefault();
            onToggleSelect(activeId);
          }
          return;
        }
        return;
      }

      // Arrow keys belong to the focused tree, handled or not; window-level shortcuts never see them.
      e.stopPropagation();
      if (!activeId) return;

      const action = getTreeKeyNavigation(items, activeId, e.key);
      if (!action) return;
      e.preventDefault();
      if (action.expandId) onToggleExpand(action.expandId);
      if (action.collapseId) onToggleExpand(action.collapseId);
      if (action.nextActiveId) {
        setActiveId(action.nextActiveId);
        const next = items.findIndex((row) => row.node.id === action.nextActiveId);
        if (next !== -1) reveal(next);
      }
    },
    [items, activeId, onToggleExpand, onToggleSelect, reveal]
  );

  const onFocus = useCallback(() => setIsFocused(true), []);
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    const next = e.relatedTarget as Node | null;
    if (!next || !e.currentTarget.contains(next)) setIsFocused(false);
  }, []);

  /** True for the row that arrow keys would act on next (only shown while focused). */
  const isActiveRow = useCallback(
    (id: string) => isFocused && id === activeId,
    [isFocused, activeId]
  );

  return { activeId, setActiveId, isActiveRow, onKeyDown, onFocus, onBlur };
}
