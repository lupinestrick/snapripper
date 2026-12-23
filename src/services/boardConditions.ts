import type { BoardClosedPanel, BoardFilterColumn, BoardFilterConditions } from "@/types/board";

/**
 * Identity and storage shape of a Board Column's conditions. Kept free of
 * heavy imports so the config backup validator can use it without pulling in
 * the rule engine.
 */

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * Canonical form of a column's conditions: trimmed, with empty and false
 * fields dropped so "all panels" and "no panel picked" are the same thing.
 */
export function normalizeBoardConditions(
  conditions: BoardFilterConditions | null | undefined
): BoardFilterConditions {
  const out: BoardFilterConditions = {};
  if (!conditions) return out;
  const panelId = text(conditions.panelId);
  if (panelId) out.panelId = panelId;
  const query = text(conditions.query);
  if (query) out.query = query;
  const ruleId = text(conditions.ruleId);
  if (ruleId) out.ruleId = ruleId;
  const aiTag = text(conditions.aiTag);
  if (aiTag) out.aiTag = aiTag;
  const containerId = text(conditions.containerId);
  if (containerId) out.containerId = containerId;
  if (conditions.onlyUnmatched) out.onlyUnmatched = true;
  if (conditions.onlyPinned) out.onlyPinned = true;
  if (conditions.onlyDuplicates) out.onlyDuplicates = true;
  return out;
}

/** Identity of a column's conditions; two columns with the same key are the same column. */
export function boardConditionsKey(conditions: BoardFilterConditions | null | undefined): string {
  const n = normalizeBoardConditions(conditions);
  return JSON.stringify([
    n.panelId ?? "",
    (n.query ?? "").toLowerCase(),
    n.ruleId ?? "",
    n.aiTag ?? "",
    n.containerId ?? "",
    n.onlyUnmatched ? 1 : 0,
    n.onlyPinned ? 1 : 0,
    n.onlyDuplicates ? 1 : 0,
  ]);
}

export function boardConditionsEqual(
  a: BoardFilterConditions | null | undefined,
  b: BoardFilterConditions | null | undefined
): boolean {
  return boardConditionsKey(a) === boardConditionsKey(b);
}

export function hasBoardConditions(conditions: BoardFilterConditions | null | undefined): boolean {
  return Object.keys(normalizeBoardConditions(conditions)).length > 0;
}

/** A column whose only condition is one panel is that panel's Panel Column, not a Filter Column. */
export function isPanelOnlyConditions(conditions: BoardFilterConditions | null | undefined): boolean {
  const n = normalizeBoardConditions(conditions);
  return Boolean(n.panelId) && Object.keys(n).length === 1;
}

/** Key of the Panel Column of one panel. */
export function boardPanelColumnKey(panelId: string): string {
  return `panel:${panelId}`;
}

/** Key of a Filter Column's conditions. */
export function boardFilterColumnKey(conditions: BoardFilterConditions): string {
  return `filter:${boardConditionsKey(conditions)}`;
}

const STRING_FIELDS = ["panelId", "query", "ruleId", "aiTag", "containerId"] as const;
const BOOLEAN_FIELDS = ["onlyUnmatched", "onlyPinned", "onlyDuplicates"] as const;

/** Read a stored condition object; null when a field carries the wrong type. */
function parseConditions(value: unknown): BoardFilterConditions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  for (const field of STRING_FIELDS) {
    const item = raw[field];
    if (item !== undefined && item !== null && typeof item !== "string") return null;
  }
  for (const field of BOOLEAN_FIELDS) {
    const item = raw[field];
    if (item !== undefined && item !== null && typeof item !== "boolean") return null;
  }
  return normalizeBoardConditions(raw as BoardFilterConditions);
}

export interface ParsedBoardColumns {
  columns: BoardFilterColumn[];
  /** Entries the board could never show. */
  dropped: number;
}

/**
 * Read stored Filter Column definitions. Null means the value is not a list at
 * all, so the caller keeps what it already has; otherwise every definition the
 * board could never show is dropped and counted.
 */
export function parseBoardColumns(value: unknown): ParsedBoardColumns | null {
  if (!Array.isArray(value)) return null;
  const columns: BoardFilterColumn[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  let dropped = 0;

  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      dropped += 1;
      continue;
    }
    const raw = entry as Record<string, unknown>;
    const id = text(raw.id);
    if (!id || ids.has(id)) {
      dropped += 1;
      continue;
    }
    if (raw.name !== undefined && raw.name !== null && typeof raw.name !== "string") {
      dropped += 1;
      continue;
    }
    if (raw.closed !== undefined && raw.closed !== null && typeof raw.closed !== "boolean") {
      dropped += 1;
      continue;
    }
    const conditions = parseConditions(raw.conditions);
    if (!conditions || !hasBoardConditions(conditions) || isPanelOnlyConditions(conditions)) {
      dropped += 1;
      continue;
    }
    const key = boardConditionsKey(conditions);
    if (keys.has(key)) {
      dropped += 1;
      continue;
    }
    ids.add(id);
    keys.add(key);
    const name = text(raw.name);
    columns.push({
      id,
      ...(name ? { name } : {}),
      ...(raw.closed === true ? { closed: true } : {}),
      conditions,
    });
  }

  return { columns, dropped };
}

export interface ParsedBoardClosedPanels {
  panels: BoardClosedPanel[];
  dropped: number;
}

/** Read the stored closed Panel Column marks; null when the value is not a list. */
export function parseBoardClosedPanels(value: unknown): ParsedBoardClosedPanels | null {
  if (!Array.isArray(value)) return null;
  const panels: BoardClosedPanel[] = [];
  const seen = new Set<string>();
  let dropped = 0;

  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      dropped += 1;
      continue;
    }
    const raw = entry as Record<string, unknown>;
    const panelId = text(raw.panelId);
    if (!panelId || seen.has(panelId)) {
      dropped += 1;
      continue;
    }
    if (raw.panelName !== undefined && raw.panelName !== null && typeof raw.panelName !== "string") {
      dropped += 1;
      continue;
    }
    seen.add(panelId);
    panels.push({ panelId, panelName: text(raw.panelName) || panelId });
  }

  return { panels, dropped };
}

/**
 * Closed Panel Column marks that still match a panel of the current snapshot
 * by id and name. A mark that matches nothing is dropped.
 */
export function resolveClosedPanels(
  marks: readonly BoardClosedPanel[],
  panels: readonly { id: string; name: string }[]
): BoardClosedPanel[] {
  const names = new Map(panels.map((panel) => [panel.id, panel.name]));
  return marks
    .filter((mark) => names.get(mark.panelId) === mark.panelName)
    .map((mark) => ({ panelId: mark.panelId, panelName: mark.panelName }));
}
