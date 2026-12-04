import { create } from "zustand";
import type { RulesSettings } from "@/types/sidebery";
import { useConfigStore } from "./useConfigStore";

interface RulesUndoEntry {
  before: RulesSettings;
  after: RulesSettings;
  label: string;
}

interface RulesUndoState {
  entry: RulesUndoEntry | null;
  applyChange: (settings: RulesSettings, label: string) => boolean;
  undo: () => boolean;
}

// Session-only: undo must never restore stale settings over a later edit.
export const useRulesUndoStore = create<RulesUndoState>((set, get) => ({
  entry: null,
  applyChange: (settings, label) => {
    const before = useConfigStore.getState().rulesSettings;
    if (JSON.stringify(before) === JSON.stringify(settings)) return false;
    const entry = structuredClone({ before, after: settings, label });
    useConfigStore.setState({ rulesSettings: structuredClone(settings) });
    set({ entry });
    return true;
  },
  undo: () => {
    const entry = get().entry;
    if (!entry) return false;
    set({ entry: null });
    if (JSON.stringify(useConfigStore.getState().rulesSettings) !== JSON.stringify(entry.after)) return false;
    useConfigStore.setState({ rulesSettings: entry.before });
    return true;
  },
}));
