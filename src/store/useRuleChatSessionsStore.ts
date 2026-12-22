import { create } from "zustand";
import type { CategorizationRule } from "@/types/sidebery";
import type { ThinkingTrace } from "@/types/ai";

export interface RuleChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
  suggestedRules?: Omit<CategorizationRule, "id">[];
  thinkingTrace?: ThinkingTrace;
  validationErrorSummary?: string;
  referencedRuleNames?: string[];
  referencedRulesPayload?: string;
}

export interface RuleChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: RuleChatMessage[];
  addedRuleKeys: string[];
}

/** Single source of truth for the rule-assistant chat localStorage key. */
export const RULE_CHAT_SESSIONS_STORAGE_KEY = "snapripper_rule_chat_sessions_v1";
export const MAX_RULE_CHAT_SESSIONS = 20;

export interface RuleChatStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(storage?: RuleChatStorage | null): RuleChatStorage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRuleChatSessions(
  storage?: RuleChatStorage | null
): RuleChatSession[] {
  const target = resolveStorage(storage);
  if (!target) return [];
  try {
    const raw = target.getItem(RULE_CHAT_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RuleChatSession[]) : [];
  } catch {
    return [];
  }
}

export function writeRuleChatSessions(
  sessions: RuleChatSession[],
  storage?: RuleChatStorage | null
): boolean {
  const target = resolveStorage(storage);
  if (!target) return false;
  try {
    target.setItem(
      RULE_CHAT_SESSIONS_STORAGE_KEY,
      JSON.stringify(sessions.slice(0, MAX_RULE_CHAT_SESSIONS))
    );
    return true;
  } catch {
    return false;
  }
}

interface RuleChatSessionsState {
  sessions: RuleChatSession[];
  /** Bumped when sessions are replaced externally (snapshot-data restore). */
  revision: number;
  hydrated: boolean;
  hydrate: (storage?: RuleChatStorage | null) => void;
  replaceSessions: (sessions: RuleChatSession[], storage?: RuleChatStorage | null) => boolean;
  upsertSession: (session: RuleChatSession, storage?: RuleChatStorage | null) => void;
  updateSession: (
    id: string,
    patch: Partial<RuleChatSession>,
    storage?: RuleChatStorage | null
  ) => void;
  deleteSession: (id: string, storage?: RuleChatStorage | null) => void;
}

export const useRuleChatSessionsStore = create<RuleChatSessionsState>((set, get) => ({
  sessions: [],
  revision: 0,
  hydrated: false,
  hydrate: (storage) => {
    if (get().hydrated) return;
    set({ sessions: readRuleChatSessions(storage), hydrated: true });
  },
  replaceSessions: (sessions, storage) => {
    const next = sessions.slice(0, MAX_RULE_CHAT_SESSIONS);
    set((state) => ({
      sessions: next,
      revision: state.revision + 1,
      hydrated: true,
    }));
    return writeRuleChatSessions(next, storage);
  },
  upsertSession: (session, storage) => {
    const next = [
      session,
      ...get().sessions.filter((existing) => existing.id !== session.id),
    ].slice(0, MAX_RULE_CHAT_SESSIONS);
    set({ sessions: next });
    writeRuleChatSessions(next, storage);
  },
  updateSession: (id, patch, storage) => {
    const next = get().sessions.map((session) =>
      session.id === id ? { ...session, ...patch } : session
    );
    set({ sessions: next });
    writeRuleChatSessions(next, storage);
  },
  deleteSession: (id, storage) => {
    const next = get().sessions.filter((session) => session.id !== id);
    set({ sessions: next });
    writeRuleChatSessions(next, storage);
  },
}));
