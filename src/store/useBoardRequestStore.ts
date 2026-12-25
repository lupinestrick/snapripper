import { create } from "zustand";

interface BoardRequestState {
  /** Key of the Board Column the board should bring into view. */
  columnKey: string | null;
  /** Bumped on every request so asking for the same column twice still scrolls. */
  nonce: number;
  /** Bumped whenever the board's search result list must close. */
  dismissNonce: number;
  requestColumn: (columnKey: string) => void;
  clearColumnRequest: (nonce?: number) => void;
  dismissSearch: () => void;
}

/**
 * One-shot "bring this Board Column into view" requests. External entry points
 * (overview, rules, merge report) and the column dialog use it to reach a
 * column they just created, restored or located.
 */
export const useBoardRequestStore = create<BoardRequestState>((set) => ({
  columnKey: null,
  nonce: 0,
  dismissNonce: 0,
  requestColumn: (columnKey) => set((state) => ({ columnKey, nonce: state.nonce + 1 })),
  clearColumnRequest: (nonce) =>
    set((state) =>
      nonce === undefined || state.nonce === nonce ? { columnKey: null } : state
    ),
  dismissSearch: () => set((state) => ({ dismissNonce: state.dismissNonce + 1 })),
}));
