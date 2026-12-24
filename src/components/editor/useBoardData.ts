"use client";

/**
 * The data the board workbench style needs. Unlike the ledger, the board never
 * reads the global workbench filters: every column is evaluated live against
 * the current snapshot from its own conditions.
 */

import { useCallback, useEffect, useMemo } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import {
  boardFilterColumnKey,
  boardPanelColumnKey,
  buildBoardColumnName,
  collectBoardColumnTabIds,
  collectBoardPanelTabIds,
  countBoardPanelTabs,
  evaluateBoardFilterColumn,
  resolveBoardStaleReasons,
  subtreeForBoardPanel,
} from "@/services/boardColumns";
import { resolveClosedPanels } from "@/services/boardConditions";
import { useBoardContext } from "./useBoardContext";
import { useWorkbenchActions } from "./useWorkbenchActions";
import type { BoardFilterConditions } from "@/types/board";
import type { TabTreeNode } from "@/types/sidebery";

export interface BoardColumnView {
  /** Identity used to bring this column into view. */
  key: string;
  kind: "panel" | "filter";
  /** Filter Column definition id; absent for Panel Columns. */
  id?: string;
  panelId?: string;
  name: string;
  /** The conditions of a Filter Column, for editing it. */
  conditions?: BoardFilterConditions;
  /** The user-supplied name of a Filter Column; absent means the automatic name. */
  customName?: string;
  tree: TabTreeNode[];
  /** Ancestors of hits that stay open inside this column only. */
  forcedExpandedIds?: Set<string>;
  /** Self-matching, non-group tabs. */
  count: number;
  /** Ids of those tabs, for "select this column". */
  tabIds: string[];
  staleReasons: string[];
}

export function useBoardData() {
  const {
    expandedIds,
    toggleExpand,
    expandAll,
    collapseAll,
    selectedIds,
    selectTab,
    clearSelection,
    undoStack,
    undo,
    redoStack,
    redo,
  } = useSnapshotStore();
  const { uiSettings, cascadeSelectChildren, setCascadeSelectChildren, setUISettings } =
    useConfigStore();
  const { rawSnapshot, rootNodes, allTabs, panels, nameContext, staleContext, evalContext } =
    useBoardContext();

  const boardColumns = uiSettings.boardColumns || [];
  const boardClosedPanels = uiSettings.boardClosedPanels || [];

  // A closed Panel Column is remembered by id and name; a mark that matches no
  // panel of the current snapshot is forgotten once a snapshot is loaded.
  const closedMarks = useMemo(
    () => resolveClosedPanels(boardClosedPanels, panels),
    [boardClosedPanels, panels]
  );
  useEffect(() => {
    if (!rawSnapshot) return;
    if (closedMarks.length === boardClosedPanels.length) return;
    setUISettings({ boardClosedPanels: closedMarks });
  }, [rawSnapshot, closedMarks, boardClosedPanels.length, setUISettings]);

  const closedPanelIds = useMemo(
    () => new Set(closedMarks.map((mark) => mark.panelId)),
    [closedMarks]
  );

  const columns = useMemo<BoardColumnView[]>(() => {
    if (!rawSnapshot) return [];
    const out: BoardColumnView[] = [];

    for (const panel of panels) {
      if (closedPanelIds.has(panel.id)) continue;
      out.push({
        key: boardPanelColumnKey(panel.id),
        kind: "panel",
        panelId: panel.id,
        name: panel.name,
        tree: subtreeForBoardPanel(rootNodes, panel.id),
        count: countBoardPanelTabs(rootNodes, panel.id),
        tabIds: collectBoardPanelTabIds(rootNodes, panel.id),
        staleReasons: [],
      });
    }

    for (const column of boardColumns) {
      if (column.closed) continue;
      const content = evaluateBoardFilterColumn(rootNodes, column.conditions, evalContext);
      out.push({
        key: boardFilterColumnKey(column.conditions),
        kind: "filter",
        id: column.id,
        conditions: column.conditions,
        customName: (column.name || "").trim() || undefined,
        name:
          (column.name || "").trim() ||
          buildBoardColumnName(column.conditions, nameContext) ||
          "未命名列",
        tree: content.tree,
        forcedExpandedIds: content.forcedExpandedIds,
        count: content.count,
        tabIds: collectBoardColumnTabIds(allTabs, column.conditions, evalContext),
        staleReasons: resolveBoardStaleReasons(column.conditions, staleContext),
      });
    }
    return out;
  }, [
    rawSnapshot,
    panels,
    closedPanelIds,
    rootNodes,
    boardColumns,
    evalContext,
    nameContext,
    staleContext,
    allTabs,
  ]);

  /** Tabs shown by at least one visible column, counted once. */
  const visibleTabIds = useMemo(() => {
    const ids = new Set<string>();
    for (const column of columns) {
      for (const id of column.tabIds) ids.add(id);
    }
    return ids;
  }, [columns]);

  const shared = useWorkbenchActions(allTabs, selectedIds);

  const selectIds = useCallback((ids: Iterable<string>) => {
    useSnapshotStore.setState({ selectedIds: new Set(ids) });
  }, []);
  const selectAllVisible = useCallback(
    () => useSnapshotStore.setState({ selectedIds: new Set(visibleTabIds) }),
    [visibleTabIds]
  );
  const toggleRow = useCallback((id: string) => selectTab(id, true), [selectTab]);

  return {
    hasSnapshot: Boolean(rawSnapshot),
    allTabs,
    panels,
    columns,
    columnCount: columns.length,
    itemCount: visibleTabIds.size,
    uiSettings,
    expandedIds,
    toggleExpand,
    expandAll,
    collapseAll,
    selectedIds,
    selectedCount: shared.validSelectedIds.size,
    selectTab,
    selectIds,
    selectAllVisible,
    toggleRow,
    clearSelection,
    cascadeSelectChildren,
    setCascadeSelectChildren,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo,
    redo,
    ...shared,
  };
}

export type BoardData = ReturnType<typeof useBoardData>;