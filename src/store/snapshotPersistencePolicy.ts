import type { SnapshotPersistStorage, SnapshotLocalStorageLike } from "./snapshotPersistStorage";

/**
 * COR(82): privacy controls for the plaintext snapshot / AI-chat persistence.
 *
 * Snapshots and AI chat histories are persisted by the snapshot store. Two
 * user-facing controls keep browsing data from living indefinitely in the
 * browser profile:
 * - `mode: "session-only"` keeps the data in `sessionStorage` (cleared when the
 *   browser session ends) instead of durable IndexedDB/localStorage;
 * - `retentionDays > 0` auto-expires a persisted snapshot on the next read once
 *   it is older than the configured number of days (`0` = keep until cleared).
 */
export type DataPersistenceMode = "persistent" | "session-only";

export interface DataPersistenceSettings {
  mode: DataPersistenceMode;
  /** 0 = never auto-expire; otherwise expire persisted snapshots older than N days. */
  retentionDays: number;
}

export const DEFAULT_DATA_PERSISTENCE_SETTINGS: DataPersistenceSettings = {
  mode: "persistent",
  retentionDays: 0,
};

export function normalizeDataPersistenceSettings(
  raw?: Partial<DataPersistenceSettings> | null
): DataPersistenceSettings {
  const mode: DataPersistenceMode =
    raw?.mode === "session-only" ? "session-only" : "persistent";
  const parsedDays = Number(raw?.retentionDays);
  const retentionDays =
    Number.isFinite(parsedDays) && parsedDays > 0 ? Math.floor(parsedDays) : 0;
  return { mode, retentionDays };
}

export function isPersistedSnapshotExpired(
  persistedAt: unknown,
  retentionDays: number,
  nowMs: number = Date.now()
): boolean {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) return false;
  if (typeof persistedAt !== "number" || !Number.isFinite(persistedAt) || persistedAt <= 0) {
    // Legacy entries without a timestamp cannot be aged; keep them until the
    // next write stamps `persistedAt`.
    return false;
  }
  return nowMs - persistedAt > retentionDays * 24 * 60 * 60 * 1000;
}

export function shouldClearDurableSnapshot(
  previous: DataPersistenceSettings,
  next: DataPersistenceSettings
): boolean {
  return next.mode === "session-only" && previous.mode !== "session-only";
}

export interface PolicySnapshotStorageOptions {
  inner: SnapshotPersistStorage;
  getPolicy: () => DataPersistenceSettings;
  getSessionStorage?: () => SnapshotLocalStorageLike | null;
  now?: () => number;
}

function defaultSessionStorage(): SnapshotLocalStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function createPolicySnapshotStorage(
  options: PolicySnapshotStorageOptions
): SnapshotPersistStorage {
  const { inner, getPolicy } = options;
  const getSessionStorage = options.getSessionStorage ?? defaultSessionStorage;
  const now = options.now ?? (() => Date.now());

  const safeSession = (): SnapshotLocalStorageLike | null => {
    try {
      return getSessionStorage();
    } catch {
      return null;
    }
  };

  const readRaw = async (name: string): Promise<string | null> => {
    const policy = getPolicy();
    if (policy.mode === "session-only") {
      const session = safeSession();
      if (!session) return null;
      try {
        return session.getItem(name);
      } catch {
        return null;
      }
    }
    try {
      return await inner.getItem(name);
    } catch {
      return null;
    }
  };

  const removeRaw = async (name: string): Promise<void> => {
    const session = safeSession();
    if (session) {
      try {
        session.removeItem(name);
      } catch {
        // ignore
      }
    }
    try {
      await inner.removeItem?.(name);
    } catch {
      // ignore
    }
  };

  const isExpired = (raw: string | null): boolean => {
    if (raw == null) return false;
    const retentionDays = getPolicy().retentionDays;
    if (retentionDays <= 0) return false;
    try {
      const parsed = JSON.parse(raw) as { state?: { persistedAt?: unknown } };
      return isPersistedSnapshotExpired(parsed?.state?.persistedAt, retentionDays, now());
    } catch {
      return false;
    }
  };

  return {
    getItem: async (name) => {
      const raw = await readRaw(name);
      if (raw != null && isExpired(raw)) {
        await removeRaw(name);
        return null;
      }
      return raw;
    },
    setItem: async (name, value) => {
      const policy = getPolicy();
      if (policy.mode === "session-only") {
        const session = safeSession();
        if (!session) return;
        try {
          session.setItem(name, value);
        } catch {
          // sessionStorage quota / privacy mode: fall back to in-memory state.
        }
        return;
      }
      await inner.setItem(name, value);
    },
    removeItem: async (name) => {
      await removeRaw(name);
    },
    flush: () => inner.flush(),
  };
}
