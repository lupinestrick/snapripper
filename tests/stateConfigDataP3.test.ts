import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compareSnapshotsBaseline } from "../src/services/snapshotDataService";
import { buildConfigData } from "../src/services/configBackup";
import { applyImportedConfig } from "../src/store/configBackupActions";
import { getTodayAIUsage, useConfigStore } from "../src/store/useConfigStore";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import { useRulesUndoStore } from "../src/store/useRulesUndoStore";
import {
  RULE_CHAT_SESSIONS_STORAGE_KEY,
  useRuleChatSessionsStore,
  writeRuleChatSessions,
} from "../src/store/useRuleChatSessionsStore";
import {
  CONFIG_STORAGE_KEY,
  SESSION_MODELS_CACHE_KEY,
  SNAPSHOT_STORAGE_KEY,
} from "../src/constants/storageKeys";
import {
  createPolicySnapshotStorage,
  DEFAULT_DATA_PERSISTENCE_SETTINGS,
  isPersistedSnapshotExpired,
  normalizeDataPersistenceSettings,
  shouldClearDurableSnapshot,
} from "../src/store/snapshotPersistencePolicy";
import type { SnapshotPersistStorage, SnapshotLocalStorageLike } from "../src/store/snapshotPersistStorage";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";
import type { AIConfig, AITaggingConfig } from "../src/types/ai";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function makeTab(id: string, extra: Partial<SideberyTab> = {}): SideberyTab {
  return {
    id,
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title: `Tab ${id}`,
    url: `https://example.com/${id}`,
    pinned: false,
    customTitle: null,
    customColor: null,
    folded: false,
    isGroup: false,
    ...extra,
  } as SideberyTab;
}

function makeSnapshot(tabs: SideberyTab[]): SideberySnapshot {
  return {
    id: "p3-test",
    time: 1_700_000_000_000,
    panels: { main: { id: "main", name: "Main" } },
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

function makeFakeLocalStorage(initial: Record<string, string> = {}): SnapshotLocalStorageLike & {
  map: Map<string, string>;
} {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function makeFakeStateStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage: SnapshotPersistStorage = {
    getItem: async (key: string) => map.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: async (key: string) => {
      map.delete(key);
    },
    flush: async () => {},
  };
  return { map, storage };
}

export async function runStateConfigDataP3Tests(): Promise<boolean> {
  console.log("▶ Running State, Config & Data P3 Tests (ticket 23)...");
  let passed = 0;
  let failed = 0;

  async function check(fn: () => void | Promise<void>, desc: string) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  /* ------------------------------------------------------------------ */
  /* COR(75): baseline comparison detects parentId-only changes          */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const baseTabs = [
      makeTab("g1", { isGroup: true, title: "G1" }),
      makeTab("g2", { isGroup: true, title: "G2" }),
      makeTab("t1", { parentId: "g1", lvl: 1 }),
    ];
    const initial = makeSnapshot(baseTabs);
    const movedParent = makeSnapshot([
      makeTab("g1", { isGroup: true, title: "G1" }),
      makeTab("g2", { isGroup: true, title: "G2" }),
      makeTab("t1", { parentId: "g2", lvl: 1 }),
    ]);
    const result = compareSnapshotsBaseline(initial, movedParent, "1");
    assert.equal(result.hasChanges, true, "re-parenting a tab under another same-level parent is a change");
    assert.equal(result.removedCount, 0);
    assert.equal(result.movedInCount, 0);

    // Same content, same ids: no change.
    const unchanged = compareSnapshotsBaseline(initial, makeSnapshot(baseTabs), "1");
    assert.equal(unchanged.hasChanges, false);

    // String vs numeric ids / parentIds are treated as equal.
    const stringTabs = [
      makeTab("1", { isGroup: true, title: "G1" }),
      makeTab("2", { isGroup: true, title: "G2" }),
      makeTab("3", { parentId: "1", lvl: 1 }),
    ];
    const numericTabs = [
      makeTab(1 as unknown as string, { isGroup: true, title: "G1" }),
      makeTab(2 as unknown as string, { isGroup: true, title: "G2" }),
      makeTab(3 as unknown as string, { parentId: 1 as unknown as string, lvl: 1 }),
    ];
    const stringVsNumber = compareSnapshotsBaseline(
      makeSnapshot(stringTabs),
      makeSnapshot(numericTabs),
      "1"
    );
    assert.equal(
      stringVsNumber.hasChanges,
      false,
      "id and parentId comparisons are normalized to strings"
    );
    assert.equal(stringVsNumber.removedCount, 0, "numeric ids are not counted as removed");
    assert.equal(stringVsNumber.movedInCount, 0, "numeric ids are not counted as moved in");
  }, "compareSnapshotsBaseline includes parentId and compares ids as strings (COR75)");

  /* ------------------------------------------------------------------ */
  /* COR(78): config import validates all sections before writing        */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const configBefore = useConfigStore.getState();
    const prevTheme = configBefore.theme;
    const prevRules = configBefore.rulesSettings;
    const prevUi = configBefore.uiSettings;
    const prevUndo = useRulesUndoStore.getState().entry;
    try {
      useConfigStore.setState({
        theme: "park-light",
        rulesSettings: {
          ...prevRules,
          rules: [
            {
              id: "keep",
              name: "Keep",
              enabled: true,
              scope: "all",
              matchDomain: "github.com",
              minThreshold: 2,
            },
          ],
        },
      });
      const envelope = buildConfigData(useConfigStore.getState() as any);
      envelope.sections.appearance = {
        ...(envelope.sections.appearance as any),
        theme: "park-dark",
      };
      envelope.sections.ui = {
        ...(envelope.sections.ui as any),
        workbenchDensity: "comfortable",
      };
      envelope.sections.rules = {
        ...(envelope.sections.rules as any),
        rules: [
          {
            id: "bad",
            name: "Bad",
            enabled: true,
            scope: "all",
            matchDomain: "github.com",
            minThreshold: 9999,
          },
        ],
      };

      const result = applyImportedConfig(envelope, { mode: "replace" });
      assert.equal(result.ok, false, "import reports failure when rules are invalid");
      assert.ok(result.errors.length > 0, "rule validation error is returned");
      assert.deepEqual(result.applied, [], "nothing is reported as applied on failure");
      assert.equal(result.rulesChanged, false, "rules were not written");
      assert.equal(useConfigStore.getState().theme, "park-light", "appearance was not partially applied");
      assert.notEqual(
        useConfigStore.getState().uiSettings.workbenchDensity,
        "comfortable",
        "ui section was not partially applied"
      );
      assert.deepEqual(
        useConfigStore.getState().rulesSettings.rules.map((r) => r.id),
        ["keep"],
        "existing rules remain untouched"
      );

      // A valid envelope still applies every section.
      const validEnvelope = buildConfigData(useConfigStore.getState() as any);
      validEnvelope.sections.appearance = {
        ...(validEnvelope.sections.appearance as any),
        theme: "park-dark",
      };
      const okResult = applyImportedConfig(validEnvelope, { mode: "replace" });
      assert.equal(okResult.ok, true);
      assert.equal(useConfigStore.getState().theme, "park-dark");
    } finally {
      useConfigStore.setState({ theme: prevTheme, rulesSettings: prevRules, uiSettings: prevUi });
      useRulesUndoStore.setState({ entry: prevUndo });
    }
  }, "applyImportedConfig writes nothing when any section fails validation (COR78)");

  /* ------------------------------------------------------------------ */
  /* COR(81): clearAllCache clears rule-chat localStorage; keys central  */
  /* ------------------------------------------------------------------ */

  await check(async () => {
    assert.equal(SNAPSHOT_STORAGE_KEY, "snapripper-snapshot-storage");
    assert.equal(CONFIG_STORAGE_KEY, "snapripper_config_storage_v9");
    assert.equal(RULE_CHAT_SESSIONS_STORAGE_KEY, "snapripper_rule_chat_sessions_v1");
    assert.equal(SESSION_MODELS_CACHE_KEY, "snapripper-add-provider-models-cache");
    assert.equal(useSnapshotStore.persist.getOptions().name, SNAPSHOT_STORAGE_KEY);
    assert.equal(useConfigStore.persist.getOptions().name, CONFIG_STORAGE_KEY);

    const fakeLocal = makeFakeLocalStorage();
    const fakeSession = makeFakeLocalStorage();
    const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {
      localStorage: fakeLocal,
      sessionStorage: fakeSession,
    };
    try {
      writeRuleChatSessions(
        [
          {
            id: "rule_chat_1",
            title: "规则对话",
            updatedAt: 1,
            messages: [{ id: "m1", sender: "user", text: "hi" }],
            addedRuleKeys: [],
          },
        ],
        fakeLocal
      );
      useRuleChatSessionsStore.setState({
        sessions: [
          {
            id: "rule_chat_1",
            title: "规则对话",
            updatedAt: 1,
            messages: [{ id: "m1", sender: "user", text: "hi" }],
            addedRuleKeys: [],
          },
        ],
        hydrated: true,
      });
      fakeLocal.setItem(SNAPSHOT_STORAGE_KEY, "{}");
      fakeSession.setItem(SNAPSHOT_STORAGE_KEY, "{}");

      useSnapshotStore.getState().clearAllCache();
      // removeItem is async through the storage wrapper; wait a tick.
      await new Promise((resolve) => setTimeout(resolve, 10));

      assert.equal(
        fakeLocal.getItem(RULE_CHAT_SESSIONS_STORAGE_KEY),
        null,
        "rule-assistant chat localStorage key is removed"
      );
      assert.deepEqual(
        useRuleChatSessionsStore.getState().sessions,
        [],
        "in-memory rule-assistant chat sessions are cleared"
      );
      assert.equal(fakeLocal.getItem(SNAPSHOT_STORAGE_KEY), null, "durable snapshot copy is removed");
      assert.equal(fakeSession.getItem(SNAPSHOT_STORAGE_KEY), null, "session snapshot copy is removed");
    } finally {
      if (hadWindow) (globalThis as any).window = prevWindow;
      else delete (globalThis as any).window;
    }
  }, "clearAllCache removes rule-chat localStorage and storage keys are centralized (COR81)");

  /* ------------------------------------------------------------------ */
  /* COR(82): persistence privacy controls (session-only / expiry)       */
  /* ------------------------------------------------------------------ */

  await check(async () => {
    const inner = makeFakeStateStorage();
    const session = makeFakeLocalStorage();
    let policy = { mode: "persistent" as "persistent" | "session-only", retentionDays: 0 };
    const nowMs = 1_700_000_000_000;
    const storage = createPolicySnapshotStorage({
      inner: inner.storage,
      getPolicy: () => policy,
      getSessionStorage: () => session,
      now: () => nowMs,
    });
    const key = "snap-key";
    const value = JSON.stringify({ state: { persistedAt: nowMs, rawSnapshot: null }, version: 0 });

    // Persistent mode writes to durable storage only.
    await storage.setItem(key, value);
    assert.equal(inner.map.get(key), value, "persistent mode writes to IndexedDB storage");
    assert.equal(session.getItem(key), null, "persistent mode does not write sessionStorage");
    assert.equal(await storage.getItem(key), value);

    // Session-only mode writes to sessionStorage only and reads from it.
    policy = { mode: "session-only", retentionDays: 0 };
    inner.map.delete(key);
    await storage.setItem(key, value);
    assert.equal(session.getItem(key), value, "session-only mode writes to sessionStorage");
    assert.equal(inner.map.has(key), false, "session-only mode does not touch durable storage");
    assert.equal(await storage.getItem(key), value, "session-only mode reads from sessionStorage");

    // Switching back to persistent reads durable storage, not the session copy.
    policy = { mode: "persistent", retentionDays: 0 };
    assert.equal(await storage.getItem(key), null, "persistent mode ignores sessionStorage");

    // Auto-expiry removes stale persisted data on read.
    const day = 24 * 60 * 60 * 1000;
    policy = { mode: "persistent", retentionDays: 7 };
    inner.map.set(
      key,
      JSON.stringify({ state: { persistedAt: nowMs - 8 * day }, version: 0 })
    );
    assert.equal(await storage.getItem(key), null, "expired snapshot is discarded");
    assert.equal(inner.map.has(key), false, "expired snapshot is removed from storage");

    inner.map.set(
      key,
      JSON.stringify({ state: { persistedAt: nowMs - 2 * day }, version: 0 })
    );
    assert.ok(await storage.getItem(key), "snapshot within retention window is kept");

    // Retention disabled never expires.
    policy = { mode: "persistent", retentionDays: 0 };
    inner.map.set(key, JSON.stringify({ state: { persistedAt: 1 }, version: 0 }));
    assert.ok(await storage.getItem(key), "retentionDays=0 keeps old data");

    // removeItem clears both copies.
    session.setItem(key, value);
    await storage.removeItem(key);
    assert.equal(session.getItem(key), null);
    assert.equal(inner.map.has(key), false);

    // Policy helpers.
    assert.deepEqual(DEFAULT_DATA_PERSISTENCE_SETTINGS, { mode: "persistent", retentionDays: 0 });
    assert.deepEqual(normalizeDataPersistenceSettings({ mode: "session-only", retentionDays: 7 }), {
      mode: "session-only",
      retentionDays: 7,
    });
    assert.deepEqual(normalizeDataPersistenceSettings({ mode: "bogus" as any, retentionDays: -3 }), {
      mode: "persistent",
      retentionDays: 0,
    });
    assert.equal(isPersistedSnapshotExpired(nowMs - day, 1, nowMs), false);
    assert.equal(isPersistedSnapshotExpired(nowMs - 2 * day, 1, nowMs), true);
    assert.equal(shouldClearDurableSnapshot(
      { mode: "persistent", retentionDays: 0 },
      { mode: "session-only", retentionDays: 0 }
    ), true);
    assert.equal(shouldClearDurableSnapshot(
      { mode: "session-only", retentionDays: 0 },
      { mode: "session-only", retentionDays: 0 }
    ), false);

    // Snapshot store persists a timestamp and strips it on rehydrate.
    const partial = useSnapshotStore.persist.getOptions().partialize!(
      useSnapshotStore.getState()
    ) as any;
    assert.equal(typeof partial.persistedAt, "number", "persisted state carries persistedAt");
    const merged = useSnapshotStore.persist.getOptions().merge!(
      { persistedAt: 123, rawSnapshot: null, activeWindowId: "1" } as any,
      useSnapshotStore.getState()
    ) as any;
    assert.equal("persistedAt" in merged, false, "persistedAt does not leak into live state");

    // UI exposes controls and explains storage location/contents.
    const settingsSource = readSource("src/components/settings/SettingsPage.tsx");
    assert.match(settingsSource, /持久化方式/);
    assert.match(settingsSource, /自动过期/);
    assert.match(settingsSource, /仅本次会话/);
    assert.match(settingsSource, /IndexedDB \/ localStorage/);
    assert.match(settingsSource, /clearPersistedSnapshotStorage\(\)/);
  }, "snapshot persistence supports session-only, auto-expiry and explicit storage notice (COR82)");

  /* ------------------------------------------------------------------ */
  /* COR(88): AI usage reads are normalized across midnight              */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const now = new Date(2026, 11, 22, 9, 0, 0);
    const yesterday = getTodayAIUsage(
      {
        date: "2026-12-21",
        callsToday: 12,
        totalCalls: 40,
        promptTokensToday: 1000,
        completionTokensToday: 500,
        lastCallAt: 123,
      },
      now
    );
    assert.equal(yesterday.date, "2026-12-22");
    assert.equal(yesterday.callsToday, 0, "yesterday's call count is not shown today");
    assert.equal(yesterday.promptTokensToday, 0);
    assert.equal(yesterday.completionTokensToday, 0);
    assert.equal(yesterday.totalCalls, 40, "lifetime total is preserved");

    const todayStats = {
      date: "2026-12-22",
      callsToday: 3,
      totalCalls: 40,
      promptTokensToday: 10,
      completionTokensToday: 20,
    };
    assert.equal(getTodayAIUsage(todayStats, now), todayStats, "same-day stats pass through");

    const empty = getTodayAIUsage(undefined, now);
    assert.equal(empty.callsToday, 0);
    assert.equal(empty.date, "2026-12-22");

    const panelSource = readSource("src/components/ai/AICallLimitsPanel.tsx");
    assert.match(panelSource, /getTodayAIUsage\(/, "limits panel reads usage through today selector");
    assert.doesNotMatch(
      panelSource,
      /aiUsageStats \|\| DEFAULT_AI_USAGE_STATS/,
      "limits panel no longer falls back to raw persisted stats"
    );
    const settingsSource = readSource("src/components/settings/SettingsPage.tsx");
    assert.match(settingsSource, /getTodayAIUsage\(/, "settings header reads usage through today selector");
    assert.doesNotMatch(
      settingsSource,
      /aiUsageStats \|\| DEFAULT_AI_USAGE_STATS/,
      "settings header no longer shows raw persisted stats"
    );
  }, "getTodayAIUsage zeroes yesterday's counts and UI uses it (COR88)");

  /* ------------------------------------------------------------------ */
  /* COR(92): stale tagging task cleanup must not reset a new task       */
  /* ------------------------------------------------------------------ */

  const originalFetch = globalThis.fetch;
  await check(async () => {
    const waitFor = async (cond: () => boolean, timeoutMs = 2000) => {
      const started = Date.now();
      while (!cond()) {
        if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for condition");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    const chatResponse = (content: unknown) =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const aiConfig = {
      provider: "openai",
      apiKey: "test-key",
      model: "gpt-test",
      baseURL: "https://mock.invalid/v1",
    } as AIConfig;
    const taggingConfig = {
      enabled: true,
      batchSize: 80,
      maxTagsPerTab: 2,
      vocabulary: ["开发", "待读"],
      statusTags: ["待读"],
      strictVocabulary: false,
      includeUrls: true,
      skipPinnedAndExempt: true,
      clusterCoupling: false,
      verifyLowConfidenceTags: false,
    } as AITaggingConfig;

    try {
      useSnapshotStore.getState().clearAllCache();
      useSnapshotStore
        .getState()
        .loadSnapshot(
          JSON.stringify(makeSnapshot([makeTab("1", { title: "Tab 1" }), makeTab("2", { title: "Tab 2" })])),
          "tag-race.json"
        );
      let resolveA!: (res: Response) => void;
      let resolveB!: (res: Response) => void;
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        if (calls === 1) return new Promise<Response>((resolve) => { resolveA = resolve; });
        return new Promise<Response>((resolve) => { resolveB = resolve; });
      }) as any;

      const taskA = useSnapshotStore.getState().startGlobalAiTagging({
        aiConfig,
        taggingConfig,
        mode: "full",
        source: "workbench",
      });
      await waitFor(() => calls === 1);
      assert.equal(useSnapshotStore.getState().aiTaggingTask.isRunning, true);

      // Snapshot mutation aborts A, bumps the epoch and clears the task state.
      useSnapshotStore.getState().selectTab("1");
      useSnapshotStore.getState().markSelectedPinned(true);
      assert.equal(useSnapshotStore.getState().aiTaggingTask.isRunning, false);

      const taskB = useSnapshotStore.getState().startGlobalAiTagging({
        aiConfig,
        taggingConfig,
        mode: "full",
        source: "workbench",
      });
      await waitFor(() => calls === 2);
      assert.equal(useSnapshotStore.getState().aiTaggingTask.isRunning, true, "task B is running");

      // Stale task A settles only after B started.
      resolveA(chatResponse([{ tabId: "1", tags: ["Stale"] }, { tabId: "2", tags: ["Stale"] }]));
      const resultA = await taskA;
      assert.equal(resultA, null, "stale task A result is discarded");
      assert.equal(
        useSnapshotStore.getState().aiTaggingTask.isRunning,
        true,
        "task A's finally must not reset task B's running state"
      );

      resolveB(chatResponse([{ tabId: "1", tags: ["新标签"] }, { tabId: "2", tags: ["新标签"] }]));
      const resultB = await taskB;
      assert.ok(resultB, "task B completes normally");
      assert.equal(useSnapshotStore.getState().aiTaggingTask.isRunning, false);
      assert.ok(
        Object.values(useSnapshotStore.getState().aiTabTags).every((tags) => !tags.includes("Stale")),
        "stale tags are not written back"
      );
    } finally {
      globalThis.fetch = originalFetch;
      useSnapshotStore.getState().clearAllCache();
    }
  }, "stale tagging task cleanup only resets state when epoch and controller match (COR92)");

  console.log(`State/Config/Data P3 Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
