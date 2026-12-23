/**
 * Board column definitions kept in the UI settings.
 *
 * A Board Column is a definition that is re-evaluated against the current
 * snapshot on every render, never a frozen result. See
 * docs/adr/0005-board-columns-are-persisted-condition-definitions.md.
 */

/** The saved conditions of a Filter Column; every set field must hold (AND). */
export interface BoardFilterConditions {
  /** Snapshot panel id. Absent means "all panels". */
  panelId?: string;
  /** Text matched against tab title and URL. */
  query?: string;
  ruleId?: string;
  aiTag?: string;
  containerId?: string;
  onlyUnmatched?: boolean;
  onlyPinned?: boolean;
  onlyDuplicates?: boolean;
}

export interface BoardFilterColumn {
  id: string;
  /** User-supplied name. Empty or absent falls back to the automatic name. */
  name?: string;
  /** Hidden columns stay stored so they can be restored or deleted later. */
  closed?: boolean;
  conditions: BoardFilterConditions;
}

/** A Panel Column the user closed, remembered by panel id and name. */
export interface BoardClosedPanel {
  panelId: string;
  panelName: string;
}
