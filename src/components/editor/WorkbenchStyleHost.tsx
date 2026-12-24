"use client";

/**
 * Host for the alternative workbench styles ("表格清单" and "分栏看板").
 *
 * The classic tree is still rendered by the real WorkbenchView; this host takes
 * over for the other two. Each style owns its own data hook: the ledger reads
 * the global filters, the board never does.
 */

import { useCallback, useEffect, useState } from "react";
import type { WorkbenchStyle } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { toast } from "@/store/useFeedbackStore";
import { WorkbenchFilterModal } from "./WorkbenchFilterModal";
import { LedgerWorkbenchView } from "./LedgerWorkbenchView";
import { BoardWorkbenchView } from "./BoardWorkbenchView";
import { useBoardData } from "./useBoardData";
import { useWorkbenchData, useWorkbenchShortcuts } from "./useWorkbenchData";
import "./workbenchViews.css";

function LedgerHost({
  isActive,
  openSettings,
}: {
  isActive: boolean;
  openSettings: () => void;
}) {
  const data = useWorkbenchData();
  useWorkbenchShortcuts(isActive, data.searchRef);

  const [filterOpen, setFilterOpen] = useState(false);
  const openFilter = useCallback(() => setFilterOpen(true), []);

  return (
    <>
      <LedgerWorkbenchView data={data} openFilter={openFilter} openSettings={openSettings} />
      <WorkbenchFilterModal isOpen={filterOpen} onClose={() => setFilterOpen(false)} />
    </>
  );
}

function BoardHost({
  isActive,
  openSettings,
}: {
  isActive: boolean;
  openSettings: () => void;
}) {
  const data = useBoardData();

  // The board keeps selections the global filters would hide; leaving it must
  // trim them once, or batch actions in the next style would touch hidden tabs.
  useEffect(
    () => () => {
      const dropped = useSnapshotStore.getState().pruneSelectionToFilters();
      if (dropped > 0) toast.info(`已按当前筛选取消选中 ${dropped} 个标签页`);
    },
    []
  );

  return <BoardWorkbenchView data={data} isActive={isActive} openSettings={openSettings} />;
}

export function WorkbenchStyleHost({
  style,
  isActive,
  openSettings,
}: {
  style: WorkbenchStyle;
  isActive: boolean;
  openSettings: () => void;
}) {
  return (
    <div className="wb-proto-frame">
      {style === "board" ? (
        <BoardHost isActive={isActive} openSettings={openSettings} />
      ) : (
        <LedgerHost isActive={isActive} openSettings={openSettings} />
      )}
    </div>
  );
}
