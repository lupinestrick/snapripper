"use client";

/**
 * What every Board Column is evaluated against: the loaded snapshot, the Panel
 * Columns in board order, and the name / stale / evaluation contexts derived
 * from it. The board and the column dialog both read the snapshot through here.
 */

import { useMemo } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { flattenTabTree } from "@/services/snapshotParser";
import {
  createBoardNameContext,
  createBoardStaleContext,
  resolveBoardPanels,
  type BoardEvalContext,
  type BoardNameContext,
  type BoardPanelEntry,
  type BoardStaleContext,
} from "@/services/boardColumns";
import type {
  CategorizationRule,
  SideberyContainer,
  SideberySnapshot,
  SideberyTab,
  TabTreeNode,
} from "@/types/sidebery";

export interface BoardContext {
  rawSnapshot: SideberySnapshot | null;
  rootNodes: TabTreeNode[];
  allTabs: SideberyTab[];
  panels: BoardPanelEntry[];
  containers: Record<string, SideberyContainer>;
  rules: CategorizationRule[];
  aiTabTags: Record<string, string[]>;
  nameContext: BoardNameContext;
  staleContext: BoardStaleContext;
  evalContext: BoardEvalContext;
}

export function useBoardContext(): BoardContext {
  const { rawSnapshot, rootNodes, aiTabTags, duplicateUrls } = useSnapshotStore();
  const { rulesSettings, exemptPinned, exemptInternalPages } = useConfigStore();

  const allTabs = useMemo<SideberyTab[]>(
    () => (rawSnapshot ? flattenTabTree(rootNodes) : []),
    [rawSnapshot, rootNodes]
  );
  const panels = useMemo<BoardPanelEntry[]>(
    () => resolveBoardPanels(rawSnapshot, allTabs),
    [rawSnapshot, allTabs]
  );
  const containers = useMemo<Record<string, SideberyContainer>>(
    () => rawSnapshot?.containers || {},
    [rawSnapshot]
  );
  const rules = rulesSettings.rules;

  const nameContext = useMemo(
    () => createBoardNameContext({ panels, rules, containers }),
    [panels, rules, containers]
  );
  const staleContext = useMemo(
    () => createBoardStaleContext({ panels, rules, containers, aiTabTags }),
    [panels, rules, containers, aiTabTags]
  );
  const evalContext = useMemo<BoardEvalContext>(
    () => ({
      rules,
      eligibility: { exemptPinned, exemptInternalPages },
      aiTabTags,
      duplicateUrls,
    }),
    [rules, exemptPinned, exemptInternalPages, aiTabTags, duplicateUrls]
  );

  return {
    rawSnapshot,
    rootNodes,
    allTabs,
    panels,
    containers,
    rules,
    aiTabTags,
    nameContext,
    staleContext,
    evalContext,
  };
}