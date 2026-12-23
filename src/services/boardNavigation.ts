import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useBoardRequestStore } from "@/store/useBoardRequestStore";
import { toast } from "@/store/useFeedbackStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { resolveBoardPanels } from "@/services/boardColumns";
import {
  boardConditionsKey,
  boardFilterColumnKey,
  boardPanelColumnKey,
  hasBoardConditions,
  isPanelOnlyConditions,
  normalizeBoardConditions,
} from "@/services/boardConditions";
import type { BoardFilterColumn, BoardFilterConditions } from "@/types/board";

export { isBoardWorkbenchStyle } from "./boardStyle";

/**
 * - saved: a new column was added or an existing one updated
 * - located: an existing column with the same conditions was brought into view
 * - conflict: editing would duplicate another column
 * - panel-only: editing would leave a condition set that is just a Panel Column
 * - invalid: no conditions, or a panel that no longer exists
 */
export type BoardColumnSaveStatus =
  | "saved"
  | "located"
  | "conflict"
  | "panel-only"
  | "invalid";

function request(columnKey: string): void {
  useBoardRequestStore.getState().requestColumn(columnKey);
}

/** An open column with exactly these conditions and name; no name means the automatic one. */
function openColumn(
  column: BoardFilterColumn,
  conditions: BoardFilterConditions,
  name: string
): BoardFilterColumn {
  return { id: column.id, conditions, ...(name ? { name } : {}) };
}

/**
 * Save a Board Column definition and bring the column into view. Without an
 * `id` an existing column with the same conditions is located (and restored if
 * closed) instead of duplicated; with an `id` a collision with another column
 * is refused. A condition set that is only "panel = X" is that panel's Panel
 * Column, never a Filter Column.
 */
export function saveBoardColumn(input: {
  id?: string;
  conditions: BoardFilterConditions;
  name?: string;
}): BoardColumnSaveStatus {
  const next = normalizeBoardConditions(input.conditions);
  if (!hasBoardConditions(next)) return "invalid";

  const config = useConfigStore.getState();
  const snapshot = useSnapshotStore.getState();
  const panels = resolveBoardPanels(snapshot.rawSnapshot, flattenTabTree(snapshot.rootNodes));
  const columns = config.uiSettings?.boardColumns || [];
  const marks = config.uiSettings?.boardClosedPanels || [];
  const name = (input.name || "").trim();

  if (isPanelOnlyConditions(next)) {
    if (input.id) return "panel-only";
    const panel = panels.find((entry) => entry.id === next.panelId);
    if (!panel) return "invalid";
    if (marks.some((mark) => mark.panelId === panel.id)) {
      config.setUISettings({
        boardClosedPanels: marks.filter((mark) => mark.panelId !== panel.id),
      });
    }
    request(boardPanelColumnKey(panel.id));
    return "located";
  }

  const key = boardConditionsKey(next);
  const existing = columns.find((column) => boardConditionsKey(column.conditions) === key);
  if (existing && existing.id !== input.id) {
    if (input.id) return "conflict";
    if (existing.closed) {
      config.setUISettings({
        boardColumns: columns.map((column) =>
          column.id === existing.id
            ? openColumn(column, column.conditions, column.name || "")
            : column
        ),
      });
    }
    request(boardFilterColumnKey(next));
    return "located";
  }

  if (input.id) {
    config.setUISettings({
      boardColumns: columns.map((column) =>
        column.id === input.id ? openColumn(column, next, name) : column
      ),
    });
    request(boardFilterColumnKey(next));
    return "saved";
  }

  const id = `col_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;
  config.setUISettings({
    boardColumns: [...columns, { id, conditions: next, ...(name ? { name } : {}) }],
  });
  request(boardFilterColumnKey(next));
  return "saved";
}

/**
 * External entry points use this in the board style: locate, restore or create
 * the column these conditions describe. Returns false when nothing could be
 * shown (no conditions at all, or a panel that no longer exists).
 */
export function openBoardColumn(conditions: BoardFilterConditions): boolean {
  const next = normalizeBoardConditions(conditions);
  if (!hasBoardConditions(next)) return false;
  const status = saveBoardColumn({ conditions: next });
  if (status === "invalid") {
    toast.warning("该面板已不存在，未添加列");
    return false;
  }
  useBoardRequestStore.getState().dismissSearch();
  return true;
}

/** Close or restore a Filter Column; a closed column keeps its definition and its place. */
export function setBoardColumnClosed(id: string, closed: boolean): void {
  const config = useConfigStore.getState();
  const columns = config.uiSettings?.boardColumns || [];
  config.setUISettings({
    boardColumns: columns.map((column) =>
      column.id === id
        ? closed
          ? { ...column, closed: true }
          : openColumn(column, column.conditions, column.name || "")
        : column
    ),
  });
}

/** Forget a Filter Column definition for good. */
export function deleteBoardColumn(id: string): void {
  const config = useConfigStore.getState();
  const columns = config.uiSettings?.boardColumns || [];
  config.setUISettings({ boardColumns: columns.filter((column) => column.id !== id) });
}

/** Close or restore a Panel Column; a closed panel is remembered by id and name. */
export function setBoardPanelClosed(panelId: string, panelName: string, closed: boolean): void {
  const config = useConfigStore.getState();
  const marks = config.uiSettings?.boardClosedPanels || [];
  const next = closed
    ? marks.some((mark) => mark.panelId === panelId)
      ? marks
      : [...marks, { panelId, panelName }]
    : marks.filter((mark) => mark.panelId !== panelId);
  config.setUISettings({ boardClosedPanels: next });
}
