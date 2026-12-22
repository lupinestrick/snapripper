import { get as idbGet, set as idbSet, del as idbDel } from "idb-keyval";
import type { StateStorage } from "zustand/middleware";

/**
 * IndexedDB-backed zustand StateStorage for large snapshots.
 *
 * COR(47): writes and the one-time localStorage migration used to swallow
 * errors silently, and the migration deleted the localStorage copy even when
 * the IndexedDB write failed. This factory makes the failure behaviour
 * explicit and injectable so it can be regression-tested:
 *
 * - a failed IndexedDB write falls back to localStorage and reports the error;
 * - the legacy localStorage copy is removed only after IndexedDB confirms it;
 * - read/write/remove failures are surfaced through `onError`.
 */
export interface SnapshotIdbLike {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<unknown>;
  del: (key: string) => Promise<unknown>;
}

export interface SnapshotLocalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SnapshotPersistEnvironment {
  idb?: SnapshotIdbLike | null;
  localStorage?: SnapshotLocalStorageLike | null;
}

export interface SnapshotPersistStorage extends StateStorage {
  /** Immediately flush any pending debounced write (tests / teardown). */
  flush: () => Promise<void>;
}

export interface CreateSnapshotPersistStorageOptions {
  getEnvironment?: () => SnapshotPersistEnvironment;
  onError?: (message: string, error?: unknown) => void;
  debounceMs?: number;
}

function defaultEnvironment(): SnapshotPersistEnvironment {
  if (typeof window === "undefined") return { idb: null, localStorage: null };
  return {
    idb:
      typeof indexedDB !== "undefined"
        ? { get: idbGet, set: idbSet, del: idbDel }
        : null,
    localStorage: window.localStorage,
  };
}

export function createSnapshotPersistStorage(
  options: CreateSnapshotPersistStorageOptions = {}
): SnapshotPersistStorage {
  const getEnvironment = options.getEnvironment ?? defaultEnvironment;
  const onError = options.onError ?? (() => {});
  const debounceMs = options.debounceMs ?? 300;
  const pending = new Map<string, { value: string; timer: ReturnType<typeof setTimeout> }>();

  const flushWrite = async (name: string, value: string): Promise<boolean> => {
    const env = getEnvironment();
    if (env.idb) {
      try {
        await env.idb.set(name, value);
        return true;
      } catch (error) {
        onError("快照保存到 IndexedDB 失败，已降级写入 localStorage", error);
      }
    }
    if (env.localStorage) {
      try {
        env.localStorage.setItem(name, value);
        return true;
      } catch (error) {
        onError("快照保存失败：IndexedDB 与 localStorage 均不可用", error);
        return false;
      }
    }
    onError("快照保存失败：当前环境没有可用的持久化存储");
    return false;
  };

  return {
    getItem: async (name) => {
      const pendingWrite = pending.get(name);
      if (pendingWrite) return pendingWrite.value;
      const env = getEnvironment();
      if (env.idb) {
        try {
          const value = await env.idb.get(name);
          if (value != null) return String(value);
        } catch (error) {
          onError("读取 IndexedDB 快照失败", error);
        }
      }
      if (env.localStorage) {
        try {
          const legacy = env.localStorage.getItem(name);
          if (legacy != null) {
            if (env.idb) {
              try {
                await env.idb.set(name, legacy);
                // Only delete the legacy copy after IndexedDB confirmed it.
                env.localStorage.removeItem(name);
              } catch (error) {
                onError(
                  "迁移 localStorage 快照到 IndexedDB 失败，已保留原数据",
                  error
                );
              }
            }
            return legacy;
          }
        } catch (error) {
          onError("读取 localStorage 快照失败", error);
        }
      }
      return null;
    },
    setItem: (name, value) => {
      const previous = pending.get(name);
      if (previous) clearTimeout(previous.timer);
      const timer = setTimeout(() => {
        pending.delete(name);
        void flushWrite(name, value);
      }, debounceMs);
      pending.set(name, { value, timer });
    },
    removeItem: async (name) => {
      const previous = pending.get(name);
      if (previous) {
        clearTimeout(previous.timer);
        pending.delete(name);
      }
      const env = getEnvironment();
      if (env.idb) {
        try {
          await env.idb.del(name);
        } catch (error) {
          onError("删除 IndexedDB 快照失败", error);
        }
      }
      if (env.localStorage) {
        try {
          env.localStorage.removeItem(name);
        } catch (error) {
          onError("删除 localStorage 快照失败", error);
        }
      }
    },
    flush: async () => {
      const entries = Array.from(pending.entries());
      pending.clear();
      for (const [, entry] of entries) clearTimeout(entry.timer);
      for (const [name, entry] of entries) {
        await flushWrite(name, entry.value);
      }
    },
  };
}
