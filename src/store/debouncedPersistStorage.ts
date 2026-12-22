import type { PersistStorage, StorageValue } from "zustand/middleware";

export interface SyncKeyValueStorage {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

export interface DebouncedPersistStorage<S> extends PersistStorage<S> {
  /** Immediately write any pending value (used by tests / teardown). */
  flush: () => void;
  /** Drop any pending value without writing it. */
  dispose: () => void;
}

/**
 * PersistStorage wrapper that debounces serialization + backing writes.
 * Zustand's default JSON storage serializes the entire config on every `set`;
 * holding the pending StorageValue and coalescing writes keeps rapid config
 * updates from blocking the main thread with repeated stringify/localStorage
 * calls. Reads still see the latest pending value so hydration and tests never
 * observe a stale snapshot.
 */
export function createDebouncedPersistStorage<S>(
  getBacking: () => SyncKeyValueStorage | undefined,
  delayMs = 400
): DebouncedPersistStorage<S> {
  let pending: { name: string; value: StorageValue<S> } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const writePending = () => {
    timer = null;
    if (!pending) return;
    const { name, value } = pending;
    pending = null;
    const backing = getBacking();
    if (!backing) return;
    try {
      backing.setItem(name, JSON.stringify(value));
    } catch {
      // Storage quota / privacy mode failures must not break config updates.
    }
  };

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    writePending();
  };

  return {
    getItem: (name) => {
      if (pending && pending.name === name) return pending.value;
      const backing = getBacking();
      if (!backing) return null;
      try {
        const raw = backing.getItem(name);
        if (!raw) return null;
        return JSON.parse(raw) as StorageValue<S>;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending = { name, value };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(writePending, delayMs);
    },
    removeItem: (name) => {
      if (pending && pending.name === name) {
        pending = null;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
      }
      const backing = getBacking();
      if (!backing) return;
      try {
        backing.removeItem(name);
      } catch {
        // ignore
      }
    },
    flush,
    dispose: () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
    },
  };
}
