import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseSnapshotDataBackup,
  restoreSnapshotDataBackup,
  serializeSnapshotDataBackup,
  type SnapshotDataBackupFile,
} from "../src/services/snapshotDataBackup";
import { useSnapshotStore, MAX_SNAPSHOT_HISTORY_STEPS } from "../src/store/useSnapshotStore";
import { useRuleChatSessionsStore } from "../src/store/useRuleChatSessionsStore";
import { createSnapshotPersistStorage } from "../src/store/snapshotPersistStorage";
import {
  migratePersistedAIConfig,
  stripSecretsForConfigPersistence,
  useConfigStore,
} from "../src/store/useConfigStore";
import {
  encryptCredentials,
  validateCredentialBackupPassword,
} from "../src/services/credentialBackup";
import {
  buildFilteredExportSnapshot,
  resolveExportPanelIds,
} from "../src/services/snapshotDataService";
import { buildTabTree } from "../src/services/snapshotParser";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function makeTab(id: string, panelId = "main"): SideberyTab {
  return {
    id,
    panelId,
    parentId: -1,
    lvl: 0,
    title: `Tab ${id}`,
    url: `https://example.com/${id}`,
    pinned: false,
    customTitle: null,
    customColor: null,
    folded: false,
    isGroup: false,
  } as SideberyTab;
}

function makeSnapshot(tabs: SideberyTab[]): SideberySnapshot {
  return {
    id: "state-config-backup-test",
    time: 1_700_000_000_000,
    panels: {
      main: { id: "main", name: "Main" },
      p2: { id: "p2", name: "Second" },
    },
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

function makeMalformedSnapshotDataEnvelope(): SnapshotDataBackupFile {
  return {
    format: "snapripper-snapshot-data",
    version: 1,
    exportedAt: "2026-12-22T00:00:00.000Z",
    fileName: "malformed.json",
    tabCount: 1,
    meta: { containsBrowsingData: true, tabCount: 1, chatSessionCount: 0 },
    data: {
      fileName: "malformed.json",
      tabCount: 1,
      rawSnapshot: makeSnapshot([makeTab("1")]),
      initialSnapshot: null,
      initialLoadedAt: null,
      aiTabTags: {},
      proportionReport: null,
      aiChatMessages: [
        { id: "ok", sender: "user", timestamp: 1, text: "hello" },
        { id: "no-text", sender: "user", timestamp: 2 },
        { id: "bad-sender", sender: "alien", timestamp: 3, text: "x" },
        { id: 5, sender: "user", timestamp: 4, text: "x" },
        { id: "bad-time", sender: "user", timestamp: "soon", text: "x" },
        "not-an-object",
      ],
      aiChatSessions: [
        {
          id: "s1",
          title: "valid",
          updatedAt: 1,
          messages: [
            { id: "m1", sender: "assistant", timestamp: 1, text: "hi" },
            { id: "m2", sender: "user", timestamp: 2 },
          ],
        },
        { id: "", title: "missing id", updatedAt: 1, messages: [] },
        { id: "s2", title: "messages not array", updatedAt: 1, messages: "nope" },
      ],
      activeChatSessionId: "missing-session",
      ruleChatSessions: [
        {
          id: "r1",
          title: "valid rule chat",
          updatedAt: 1,
          messages: [
            { id: "rm1", sender: "user", timestamp: 1, text: "rule" },
            { id: "rm2", sender: "system", timestamp: 2, text: "not allowed in rule chat" },
          ],
          addedRuleKeys: ["k1", 2],
        },
        { id: "r2", title: "bad messages", updatedAt: 1, messages: "nope" },
        { id: "", title: "missing id", updatedAt: 1, messages: [] },
      ],
    },
  } as unknown as SnapshotDataBackupFile;
}

export async function runStateConfigBackupTests(): Promise<boolean> {
  console.log("▶ Running State, Config & Backup P2 Tests (ticket 13)...");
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
  /* COR(29): snapshot-data restore normalizes chat schema               */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const raw = JSON.stringify(makeMalformedSnapshotDataEnvelope());
    const parsed = parseSnapshotDataBackup(raw);
    assert.equal(parsed.ok, true, "malformed chat entries do not reject the whole package");
    if (!parsed.ok) throw new Error("parse failed");
    const data = parsed.envelope.data;
    assert.equal(data.aiChatMessages.length, 1, "only schema-valid messages survive");
    assert.equal(data.aiChatMessages[0].id, "ok");
    assert.equal(data.aiChatSessions.length, 1, "sessions with invalid structure are dropped");
    assert.equal(data.aiChatSessions[0].id, "s1");
    assert.equal(data.aiChatSessions[0].messages.length, 1, "invalid session messages are dropped");
    assert.equal(data.activeChatSessionId, null, "dangling active session is cleared");
    assert.equal(data.ruleChatSessions.length, 1, "invalid rule-chat sessions are dropped");
    const ruleSession = data.ruleChatSessions[0] as any;
    assert.equal(ruleSession.id, "r1");
    assert.equal(ruleSession.messages.length, 1, "invalid rule-chat messages are dropped");
    assert.deepEqual(ruleSession.addedRuleKeys, ["k1"], "non-string addedRuleKeys are dropped");
    assert.ok(
      Array.isArray(parsed.warnings) && parsed.warnings.length > 0,
      "parse surfaces warnings for dropped entries"
    );
  }, "parseSnapshotDataBackup drops malformed messages/sessions and records warnings");

  await check(() => {
    const envelope = makeMalformedSnapshotDataEnvelope();
    const result = restoreSnapshotDataBackup(envelope);
    assert.equal(result.ok, true, "restore still succeeds with malformed chat entries");
    assert.ok(
      result.warnings.some((w) => w.includes("丢弃") || w.includes("畸形") || w.includes("非法")),
      `expected a warning about dropped entries, got ${JSON.stringify(result.warnings)}`
    );
    const state = useSnapshotStore.getState();
    assert.equal(state.aiChatMessages.length, 1);
    assert.equal(state.aiChatSessions.length, 1);
    assert.equal(state.aiChatSessions[0].messages.length, 1);
    assert.equal(state.activeChatSessionId, null);
    assert.equal(useRuleChatSessionsStore.getState().sessions.length, 1);
    assert.equal(useRuleChatSessionsStore.getState().sessions[0].messages.length, 1);
    // A valid package round-trips without spurious warnings.
    const valid: SnapshotDataBackupFile = {
      ...envelope,
      data: {
        ...envelope.data,
        aiChatMessages: [{ id: "msg_1", sender: "user", timestamp: 1, text: "hi" }],
        aiChatSessions: [
          {
            id: "chat_1",
            title: "ok",
            updatedAt: 1,
            messages: [{ id: "msg_1", sender: "user", timestamp: 1, text: "hi" }],
          },
        ],
        activeChatSessionId: "chat_1",
        ruleChatSessions: [
          {
            id: "rule_1",
            title: "ok",
            updatedAt: 1,
            messages: [{ id: "r1", sender: "user", timestamp: 1, text: "rule" }],
            addedRuleKeys: [],
          },
        ],
      },
    };
    const validRestore = restoreSnapshotDataBackup(valid);
    assert.equal(validRestore.ok, true);
    assert.deepEqual(
      validRestore.warnings.filter((w) => !w.includes("本地存储")),
      [],
      "valid data restores without chat normalization warnings"
    );
    assert.equal(useSnapshotStore.getState().activeChatSessionId, "chat_1");
    useSnapshotStore.getState().clearAllCache();
  }, "restoreSnapshotDataBackup filters malformed chat data and warns");

  /* ------------------------------------------------------------------ */
  /* COR(45): config migration keeps keys for legacy builtins/custom      */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const migrated = migratePersistedAIConfig({
      provider: "deepseek",
      type: "openai",
      apiKey: "sk-legacy-deepseek",
      baseURL: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      apiKeys: { deepseek: "sk-legacy-deepseek" },
      baseURLs: { deepseek: "https://api.deepseek.com/v1" },
      models: { deepseek: "deepseek-chat" },
      cachedModels: { deepseek: ["deepseek-chat", "deepseek-reasoner"] },
      pinnedModels: { deepseek: ["deepseek-chat"] },
      customProviders: [
        {
          id: "custom_same_url",
          name: "Existing custom",
          type: "openai",
          baseUrl: "https://api.deepseek.com/v1",
          model: "existing-model",
        },
      ],
    });
    assert.equal(migrated.provider, "custom_same_url", "provider resolves to matching custom provider");
    assert.equal(migrated.apiKey, "sk-legacy-deepseek", "legacy key is copied to the custom slot");
    assert.equal(migrated.apiKeys.custom_same_url, "sk-legacy-deepseek");
    assert.equal(migrated.baseURLs.custom_same_url, "https://api.deepseek.com/v1");
    assert.equal(migrated.models.custom_same_url, "deepseek-chat");
    assert.deepEqual(migrated.cachedModels.custom_same_url, ["deepseek-chat", "deepseek-reasoner"]);
    assert.deepEqual(migrated.pinnedModels.custom_same_url, ["deepseek-chat"]);

    // Existing target slot values win over legacy copies.
    const keepTarget = migratePersistedAIConfig({
      provider: "deepseek",
      type: "openai",
      apiKeys: { deepseek: "sk-legacy", custom_same_url: "sk-target" },
      models: { deepseek: "legacy-model", custom_same_url: "target-model" },
      customProviders: [
        {
          id: "custom_same_url",
          name: "Existing custom",
          type: "openai",
          baseUrl: "https://api.deepseek.com/v1",
          model: "existing-model",
        },
      ],
    });
    assert.equal(keepTarget.apiKey, "sk-target", "non-empty target slot is preserved");
    assert.equal(keepTarget.models.custom_same_url, "target-model");
  }, "config migration copies legacy builtin slot data when a matching custom provider exists");

  await check(() => {
    const migrated = migratePersistedAIConfig({
      provider: "custom",
      type: "anthropic",
      apiKey: "sk-legacy-custom",
      baseURL: "https://proxy.example.com/v1",
      model: "claude-custom",
      apiKeys: { custom_anthropic: "sk-legacy-custom" },
      baseURLs: { custom_anthropic: "https://proxy.example.com/v1" },
      models: { custom_anthropic: "claude-custom" },
      customProviders: [],
    });
    assert.equal(migrated.provider, "custom", "legacy provider='custom' is preserved");
    assert.equal(migrated.type, "anthropic");
    assert.equal(migrated.apiKey, "sk-legacy-custom");
    assert.equal(migrated.apiKeys.custom_anthropic, "sk-legacy-custom");
    assert.equal(migrated.baseURL, "https://proxy.example.com/v1");
    assert.equal(migrated.model, "claude-custom");
    assert.equal(migrated.customProviders.length, 1, "a legacy custom provider is synthesized");
    assert.equal(migrated.customProviders[0].baseUrl, "https://proxy.example.com/v1");
    assert.equal(migrated.customProviders[0].type, "anthropic");
    assert.equal(migrated.customProviders[0].model, "claude-custom");

    // Global fields only (no slot maps) still recover the custom configuration.
    const globalOnly = migratePersistedAIConfig({
      provider: "custom",
      type: "openai",
      apiKey: "sk-global-custom",
      baseURL: "https://gateway.example.com/v1",
      model: "gpt-custom",
      customProviders: [],
    });
    assert.equal(globalOnly.provider, "custom");
    assert.equal(globalOnly.apiKey, "sk-global-custom");
    assert.equal(globalOnly.apiKeys.custom_openai, "sk-global-custom");
    assert.equal(globalOnly.baseURL, "https://gateway.example.com/v1");
    assert.equal(globalOnly.model, "gpt-custom");
    assert.equal(globalOnly.customProviders.length, 1);
  }, "config migration preserves provider='custom' when customProviders is empty");

  /* ------------------------------------------------------------------ */
  /* SEC(5): secrets are stripped from persisted config                  */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const state = {
      aiConfig: {
        provider: "deepseek",
        baseURL: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        apiKey: "sk-global-secret",
        apiKeys: { deepseek: "sk-global-secret", openai: "sk-other-secret" },
      },
    };
    const stripped = stripSecretsForConfigPersistence(state);
    assert.equal(stripped.aiConfig.apiKey, "", "global apiKey is not persisted");
    assert.deepEqual(stripped.aiConfig.apiKeys, {}, "slot key pool is not persisted");
    assert.equal(stripped.aiConfig.model, "deepseek-chat", "non-secret fields survive");
    assert.equal(stripped.aiConfig.provider, "deepseek");
    assert.equal(state.aiConfig.apiKey, "sk-global-secret", "input state is not mutated");

    const source = readSource("src/store/useConfigStore.ts");
    assert.doesNotMatch(
      source,
      /partialize:\s*\(state\)\s*=>\s*stripSecretsForConfigPersistence\(/,
      "local config persist keeps apiKey/apiKeys across refreshes"
    );
  }, "stripSecretsForConfigPersistence removes secrets while local store persists apiKey and apiKeys");

  /* ------------------------------------------------------------------ */
  /* SEC(7): credential backup password strength + file size guard       */
  /* ------------------------------------------------------------------ */

  await check(async () => {
    assert.match(validateCredentialBackupPassword("") || "", /请输入/);
    assert.ok(validateCredentialBackupPassword("a"), "single character password rejected");
    assert.ok(validateCredentialBackupPassword("short1"), "password under 8 chars rejected");
    assert.ok(validateCredentialBackupPassword("abcdefgh"), "single character class rejected");
    assert.equal(validateCredentialBackupPassword("correct-horse-battery"), null);
    assert.equal(validateCredentialBackupPassword("Abcd1234"), null);

    await assert.rejects(
      () => encryptCredentials({ apiKey: "sk-secret", apiKeys: {} }, "a"),
      /密码/
    );
    await assert.rejects(
      () => encryptCredentials({ apiKey: "sk-secret", apiKeys: {} }, "abcdefgh"),
      /密码/
    );
  }, "credential backup enforces a minimum password strength");

  await check(() => {
    const credentialModal = readSource("src/components/settings/CredentialBackupModal.tsx");
    const sizeCheckIndex = credentialModal.indexOf("file.size > CREDENTIALS_MAX_FILE_SIZE");
    const readIndex = credentialModal.indexOf("file.text()");
    assert.ok(sizeCheckIndex >= 0, "credential import checks file.size before reading");
    assert.ok(readIndex >= 0, "credential import reads file text");
    assert.ok(
      sizeCheckIndex < readIndex,
      "credential import validates size before calling file.text()"
    );
    assert.match(
      credentialModal,
      /validateCredentialBackupPassword/,
      "credential modal uses the shared password validator"
    );

    const configImportModal = readSource("src/components/settings/ConfigImportModal.tsx");
    const configSizeCheck = configImportModal.indexOf("file.size > CONFIG_BACKUP_MAX_FILE_SIZE");
    const configRead = configImportModal.indexOf("file.text()");
    assert.ok(configSizeCheck >= 0, "config import checks file.size before reading");
    assert.ok(configSizeCheck < configRead, "config import validates size before calling file.text()");
  }, "import modals check file size before reading files");

  /* ------------------------------------------------------------------ */
  /* COR(69): export panel selection helper                              */
  /* ------------------------------------------------------------------ */

  await check(() => {
    assert.equal(resolveExportPanelIds("all", ["stale"], ["main", "p2"]), null);
    assert.deepEqual(resolveExportPanelIds("selected", ["stale", "p2"], ["main", "p2"]), ["p2"]);
    assert.deepEqual(resolveExportPanelIds("selected", ["main", "p2"], ["main", "p2"]), ["main", "p2"]);
    assert.deepEqual(resolveExportPanelIds("selected", [], ["main", "p2"]), []);

    const snapshot = makeSnapshot([makeTab("1", "main"), makeTab("2", "p2")]);
    const tree = buildTabTree(snapshot.windows["1"].tabs);
    const all = buildFilteredExportSnapshot(snapshot, tree, { activeWindowId: "1", panelIds: null });
    assert.equal(all.tabs.length, 2);
    const none = buildFilteredExportSnapshot(snapshot, tree, { activeWindowId: "1", panelIds: [] });
    assert.equal(none.tabs.length, 0, "empty selected panel list exports no tabs");
    const onlyP2 = buildFilteredExportSnapshot(snapshot, tree, { activeWindowId: "1", panelIds: ["p2"] });
    assert.deepEqual(onlyP2.tabs.map((t) => t.id), ["2"]);
  }, "export panel selection intersects stale ids and treats empty selection as none");

  /* ------------------------------------------------------------------ */
  /* Source guards for component-only fixes                              */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const modal = readSource("src/components/layout/SnapshotFileHopupModal.tsx");
    assert.match(
      modal,
      /window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/,
      "snapshot export delays object URL revocation"
    );
    assert.equal(
      modal.includes("URL.revokeObjectURL(url);"),
      false,
      "snapshot export must not revoke the object URL synchronously"
    );
    const report = readSource("src/components/ai/AIMergeReportModal.tsx");
    const delayedCount = (report.match(/window\.setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/g) || []).length;
    assert.equal(delayedCount, 2, "both merge-report downloads delay object URL revocation");
    assert.equal(report.includes("URL.revokeObjectURL(url);"), false);
  }, "export downloads release object URLs after a delay (COR68)");

  await check(() => {
    const modal = readSource("src/components/layout/SnapshotFileHopupModal.tsx");
    assert.match(modal, /resolveExportPanelIds\(/, "export preview intersects selected panel ids");
    assert.match(modal, /setScopeMode\("all"\)/, "opening/snapshot change resets export scope");
    assert.match(modal, /setSelectedPanelIds\(\[\]\)/, "opening/snapshot change resets selected panels");
    assert.match(modal, /setDedupOnExport\(false\)/, "opening/snapshot change resets dedup option");
    assert.match(modal, /setCompactJson\(false\)/, "opening/snapshot change resets compact option");
  }, "snapshot file modal resets export scope state with modal/snapshot (COR69)");

  await check(() => {
    const configModal = readSource("src/components/settings/ConfigImportModal.tsx");
    const ruleImport = configModal.slice(configModal.indexOf("<RuleImportModal"));
    assert.match(
      ruleImport,
      /source=\{\{\s*name:\s*activeSource\.fileName,\s*json:\s*activeSource\.raw\s*\}\}/,
      "RuleImportModal receives the currently selected file (activeSource)"
    );
    assert.doesNotMatch(
      ruleImport,
      /source\.fileName|source\.raw/,
      "RuleImportModal must not use the original source prop"
    );
  }, "config import rule modal uses the replaced file source (COR65)");

  await check(() => {
    const diffModal = readSource("src/components/ai/AIDiffModal.tsx");
    assert.doesNotMatch(diffModal, /selectedMode/, "dead selectedMode state is removed");
    const applyBlock = diffModal.slice(diffModal.indexOf("const handleDirectApply"));
    assert.match(
      applyBlock.slice(0, 1200),
      /setAiProcessedCache\(null\)/,
      "direct apply clears the AI processed cache"
    );
    assert.match(
      applyBlock.slice(0, 1200),
      /setCrossPanelMerge\(/,
      "direct apply writes the chosen strategy back to global config"
    );
    const processPage = readSource("src/components/process/ProcessPage.tsx");
    const confirmBlock = processPage.slice(processPage.indexOf("const handleConfirmApply"));
    assert.match(
      confirmBlock.slice(0, 1600),
      /setAiProcessedCache\(null\)/,
      "process page apply clears the AI processed cache"
    );
  }, "AI diff/process apply clears cache and writes strategy intent (COR44/COR70)");

  await check(() => {
    const storeSource = readSource("src/store/useSnapshotStore.ts");
    const start = storeSource.indexOf("updateProcessedTreeTarget:");
    const end = storeSource.indexOf("clearAllCache:", start);
    assert.ok(start >= 0 && end > start, "updateProcessedTreeTarget block found");
    const updateTarget = storeSource.slice(start, end);
    assert.doesNotMatch(
      updateTarget,
      /setRulesSettings\(/,
      "preview strategy switch must not write back global crossPanelMerge"
    );
    assert.doesNotMatch(updateTarget, /setCrossPanelMerge\(/);
  }, "updateProcessedTreeTarget does not persist preview strategy (COR44)");

  /* ------------------------------------------------------------------ */
  /* COR(46): async chat updates target the originating session          */
  /* ------------------------------------------------------------------ */

  await check(() => {
    const snapshot = makeSnapshot([makeTab("1")]);
    const schemeA = {
      id: "scheme_1",
      name: "A",
      strategy: "test",
      categories: [],
    } as any;
    const schemeB = { ...schemeA, name: "B" } as any;
    const outline = { categories: [{ name: "Cat", expectedThemes: [] }] };
    useSnapshotStore.setState({
      rawSnapshot: snapshot,
      rootNodes: buildTabTree(snapshot.windows["1"].tabs),
      aiChatMessages: [
        { id: "msg_a", sender: "assistant", timestamp: 1, text: "a", schemes: [schemeA] },
      ],
      aiChatSessions: [
        {
          id: "session_a",
          title: "A",
          updatedAt: 1,
          messages: [
            { id: "msg_a", sender: "assistant", timestamp: 1, text: "a", schemes: [schemeA] },
          ],
        },
        {
          id: "session_b",
          title: "B",
          updatedAt: 1,
          messages: [
            { id: "msg_b", sender: "assistant", timestamp: 1, text: "b", schemes: [schemeA] },
          ],
        },
      ],
      activeChatSessionId: "session_a",
    });

    // Async result for session B arrives after the user switched to session A.
    useSnapshotStore.getState().updateSchemeInChat("msg_b", schemeB, undefined, "session_b");
    let state = useSnapshotStore.getState();
    const sessionB = state.aiChatSessions.find((s) => s.id === "session_b")!;
    assert.equal(
      sessionB.messages[0].schemes?.[0].name,
      "B",
      "target session receives the async scheme update"
    );
    assert.equal(
      state.aiChatMessages[0].schemes?.[0].name,
      "A",
      "active session view is untouched when updating another session"
    );
    assert.equal(
      state.aiChatSessions.find((s) => s.id === "session_a")!.messages[0].schemes?.[0].name,
      "A",
      "active session storage is untouched"
    );

    useSnapshotStore.getState().updateOutlineInChat("msg_b", outline, "session_b");
    state = useSnapshotStore.getState();
    assert.deepEqual(
      state.aiChatSessions.find((s) => s.id === "session_b")!.messages[0].outline,
      outline,
      "target session receives the async outline update"
    );
    assert.equal(state.aiChatMessages[0].outline, undefined, "active view outline untouched");

    // Without an explicit target (or with the active session), behavior is unchanged.
    useSnapshotStore.getState().updateSchemeInChat("msg_a", { ...schemeA, name: "A2" } as any);
    state = useSnapshotStore.getState();
    assert.equal(state.aiChatMessages[0].schemes?.[0].name, "A2");
    assert.equal(
      state.aiChatSessions.find((s) => s.id === "session_a")!.messages[0].schemes?.[0].name,
      "A2"
    );
    useSnapshotStore.getState().clearAllCache();
  }, "updateSchemeInChat/updateOutlineInChat write to the target session");

  /* ------------------------------------------------------------------ */
  /* COR(47): snapshot persistence failure handling                      */
  /* ------------------------------------------------------------------ */

  await check(async () => {
    const errors: Array<{ message: string; error: unknown }> = [];
    const localStore = new Map<string, string>([["snap-key", "legacy-snapshot"]]);
    const fakeLocal = {
      getItem: (key: string) => localStore.get(key) ?? null,
      setItem: (key: string, value: string) => {
        localStore.set(key, value);
      },
      removeItem: (key: string) => {
        localStore.delete(key);
      },
    };
    const failingIdb = {
      get: async () => undefined,
      set: async () => {
        throw new Error("QuotaExceeded");
      },
      del: async () => {
        throw new Error("QuotaExceeded");
      },
    };
    const storage = createSnapshotPersistStorage({
      getEnvironment: () => ({ idb: failingIdb, localStorage: fakeLocal }),
      onError: (message, error) => errors.push({ message, error }),
      debounceMs: 1000,
    });

    // Migration: IDB write fails -> localStorage copy must remain and error is surfaced.
    const loaded = await storage.getItem("snap-key");
    assert.equal(loaded, "legacy-snapshot");
    assert.equal(localStore.get("snap-key"), "legacy-snapshot", "legacy copy is not deleted on failed migration");
    assert.ok(errors.some((e) => e.message.includes("迁移")), "migration failure is reported");

    // Write: IDB fails -> falls back to localStorage and reports the error.
    errors.length = 0;
    await storage.setItem("snap-key", "new-snapshot");
    await storage.flush();
    assert.equal(localStore.get("snap-key"), "new-snapshot", "failed IDB write degrades to localStorage");
    assert.ok(errors.some((e) => e.message.includes("IndexedDB")), "IDB write failure is reported");

    // Successful migration removes the legacy localStorage copy.
    errors.length = 0;
    const idbStore = new Map<string, string>();
    const okIdb = {
      get: async (key: string) => idbStore.get(key),
      set: async (key: string, value: unknown) => {
        idbStore.set(key, String(value));
      },
      del: async (key: string) => {
        idbStore.delete(key);
      },
    };
    const localStore2 = new Map<string, string>([["snap-key", "legacy"]]);
    const fakeLocal2 = {
      getItem: (key: string) => localStore2.get(key) ?? null,
      setItem: (key: string, value: string) => {
        localStore2.set(key, value);
      },
      removeItem: (key: string) => {
        localStore2.delete(key);
      },
    };
    const okStorage = createSnapshotPersistStorage({
      getEnvironment: () => ({ idb: okIdb, localStorage: fakeLocal2 }),
      onError: (message, error) => errors.push({ message, error }),
    });
    assert.equal(await okStorage.getItem("snap-key"), "legacy");
    assert.equal(idbStore.get("snap-key"), "legacy", "migrated copy written to IndexedDB");
    assert.equal(localStore2.has("snap-key"), false, "legacy copy removed only after IDB success");
    assert.deepEqual(errors, [], "no errors reported on successful migration");

    // Both stores unavailable: failure is reported instead of swallowed.
    const brokenStorage = createSnapshotPersistStorage({
      getEnvironment: () => ({
        idb: failingIdb,
        localStorage: {
          getItem: () => null,
          setItem: () => {
            throw new Error("blocked");
          },
          removeItem: () => {},
        },
      }),
      onError: (message) => errors.push({ message, error: undefined }),
    });
    await brokenStorage.setItem("snap-key", "lost");
    await brokenStorage.flush();
    assert.ok(errors.length > 0, "double failure is reported");
  }, "snapshot persistence preserves legacy data and surfaces IndexedDB failures");

  /* ------------------------------------------------------------------ */
  /* COR(48): undo/redo stack limit shared with persistence              */
  /* ------------------------------------------------------------------ */

  await check(() => {
    assert.equal(MAX_SNAPSHOT_HISTORY_STEPS, 5);
    useSnapshotStore.getState().clearAllCache();
    const baseTabs = Array.from({ length: 10 }, (_, i) => makeTab(String(i + 1)));
    useSnapshotStore.getState().loadSnapshot(JSON.stringify(makeSnapshot(baseTabs)), "history.json");
    for (let i = 0; i < 8; i += 1) {
      useSnapshotStore
        .getState()
        .applySnapshotUpdate(makeSnapshot(baseTabs.slice(0, 9 - i)), `edit-${i}`);
    }
    const state = useSnapshotStore.getState();
    assert.equal(state.undoStack.length, 5, "in-memory undo stack is capped at MAX_SNAPSHOT_HISTORY_STEPS");
    const persistOptions = useSnapshotStore.persist.getOptions();
    const persisted = persistOptions.partialize!(state) as any;
    assert.equal(persisted.undoStack.length, 5, "persisted undo stack uses the same cap");
    let undoCount = 0;
    while (useSnapshotStore.getState().undoStack.length > 0 && undoCount < 20) {
      useSnapshotStore.getState().undo();
      undoCount += 1;
    }
    assert.equal(undoCount, 5, "only the retained history steps can be undone");
    assert.equal(useSnapshotStore.getState().redoStack.length, 5, "redo stack is capped too");
    useSnapshotStore.getState().clearAllCache();
  }, "undo/redo memory and persisted stacks share one limit");

  /* ------------------------------------------------------------------ */
  /* COR(49): filter state consistency on load and rehydrate             */
  /* ------------------------------------------------------------------ */

  await check(() => {
    useSnapshotStore.getState().clearAllCache();
    useSnapshotStore.getState().loadSnapshot(JSON.stringify(makeSnapshot([makeTab("1")])), "filters.json");
    useSnapshotStore.setState({ panelFilter: "main", containerFilter: "firefox-default", activePanelId: "main" });
    useSnapshotStore.getState().loadSnapshot(JSON.stringify(makeSnapshot([makeTab("2")])), "filters2.json");
    const afterLoad = useSnapshotStore.getState();
    assert.equal(afterLoad.panelFilter, null, "loadSnapshot resets panelFilter");
    assert.equal(afterLoad.containerFilter, null, "loadSnapshot resets containerFilter");
    assert.equal(afterLoad.activePanelId, null);

    const persistOptions = useSnapshotStore.persist.getOptions();
    const snapshot = makeSnapshot([makeTab("1", "main"), makeTab("2", "p2")]);
    const basePersisted = {
      rawSnapshot: snapshot,
      activeWindowId: "1",
      activePanelId: "p2",
      containerFilter: "stale-container",
    };
    const merged = persistOptions.merge!(
      basePersisted as any,
      useSnapshotStore.getState()
    ) as any;
    assert.equal(merged.panelFilter, "p2", "rehydrate rebuilds panelFilter from activePanelId");
    assert.equal(merged.activePanelId, "p2");
    assert.equal(merged.containerFilter, null, "rehydrate clears containerFilter");

    const withPanelFilter = persistOptions.merge!(
      { ...basePersisted, activePanelId: "main", panelFilter: "p2" } as any,
      useSnapshotStore.getState()
    ) as any;
    assert.equal(withPanelFilter.panelFilter, "p2", "persisted panelFilter is honored");
    assert.equal(withPanelFilter.activePanelId, "p2", "activePanelId stays in sync");

    const stale = persistOptions.merge!(
      { ...basePersisted, activePanelId: "ghost", panelFilter: "ghost" } as any,
      useSnapshotStore.getState()
    ) as any;
    assert.equal(stale.panelFilter, null, "stale persisted panel id is discarded");
    assert.equal(stale.activePanelId, null);

    const partial = persistOptions.partialize!(useSnapshotStore.getState()) as any;
    assert.ok("panelFilter" in partial, "panelFilter is included in persisted state");
    useSnapshotStore.getState().clearAllCache();
  }, "panelFilter persists and containerFilter resets on load/rehydrate");

  await check(() => {
    // Independent WCAG 2.x contrast reference (not imported from app code).
    const parseHex = (hex: string): [number, number, number] => {
      const v = hex.trim().toLowerCase();
      assert.match(v, /^#[0-9a-f]{6}$/, `expected hex color, got ${hex}`);
      return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
    };
    const linear = (c: number) => {
      const n = c / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    };
    const lum = (hex: string) => {
      const [r, g, b] = parseHex(hex);
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };
    const ratio = (a: string, b: string) => {
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const mix = (fg: string, bg: string, fgRatio: number) => {
      const f = parseHex(fg);
      const b = parseHex(bg);
      return (
        "#" +
        f
          .map((v, i) => Math.round(v * fgRatio + b[i] * (1 - fgRatio)))
          .map((v) => v.toString(16).padStart(2, "0"))
          .join("")
      );
    };

    const css = readSource("src/app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = new Map<string, Record<string, string>>();
    const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = rulePattern.exec(css)) !== null) {
      const themeMatch = m[1].trim().match(/^(?::root,\s*)?(?::root)?\[data-theme="([^"]+)"\]$/);
      if (!themeMatch) continue;
      const vars: Record<string, string> = {};
      const schemeMatch = m[2].match(/color-scheme\s*:\s*([\w-]+)/);
      if (schemeMatch) vars["color-scheme"] = schemeMatch[1];
      const varPattern = /(--[\w-]+)\s*:\s*([^;]+);/g;
      let v: RegExpExecArray | null;
      while ((v = varPattern.exec(m[2])) !== null) vars[v[1]] = v[2].trim();
      blocks.set(themeMatch[1], { ...(blocks.get(themeMatch[1]) || {}), ...vars });
    }

    const lightThemes = [...blocks.entries()].filter(([, vars]) => vars["color-scheme"] === "light");
    assert.ok(lightThemes.length >= 1, "found light theme token blocks");
    assert.ok(blocks.has("park-light"), "park-light theme block exists");
    const resolve = (vars: Record<string, string>, raw: string): string => {
      let value = raw;
      for (let i = 0; i < 6; i += 1) {
        const next = value.match(/^var\(\s*(--[\w-]+)\s*\)$/);
        if (!next) return value;
        const target = vars[next[1]];
        assert.ok(target, `unresolved CSS var ${next[1]}`);
        value = target;
      }
      return value;
    };
    for (const [themeId, vars] of lightThemes) {
      const card = resolve(vars, vars["--bg-card"]);
      assert.ok(card, `${themeId} has --bg-card`);
      for (const semantic of ["danger", "warning", "success"]) {
        const color = resolve(vars, vars[`--${semantic}`]);
        assert.ok(color, `${themeId} has --${semantic}`);
        const subtle = mix(color, card, 0.12);
        const onCard = ratio(color, card);
        const onSubtle = ratio(color, subtle);
        assert.ok(
          onCard >= 4.5,
          `${themeId} --${semantic} ${color} on --bg-card ${card} is ${onCard.toFixed(2)}:1`
        );
        assert.ok(
          onSubtle >= 4.5,
          `${themeId} --${semantic} ${color} on --${semantic}-subtle ${subtle} is ${onSubtle.toFixed(2)}:1`
        );
      }
    }

    const modalSource = readSource("src/components/settings/ConfigImportModal.tsx");
    assert.match(modalSource, /backgroundColor:\s*"var\(--danger-subtle\)"[\s\S]{0,120}color:\s*"var\(--danger\)"/);
    assert.match(modalSource, /backgroundColor:\s*"var\(--warning-subtle\)"[\s\S]{0,120}color:\s*"var\(--warning\)"/);
    assert.match(modalSource, /color:\s*"var\(--success, var\(--accent\)\)"/);
    const feedbackSource = readSource("src/components/ui/FeedbackHost.tsx");
    assert.match(feedbackSource, /toast\.success|success:/);
  }, "import validation error/warning/success hints meet 4.5:1 in light themes (A11Y9)");

  await check(() => {
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    const calls = aiPage.match(/update(?:Scheme|Outline)InChat\(/g) || [];
    assert.ok(calls.length > 0, "AIPage updates chat schemes/outlines");
    assert.match(aiPage, /originSessionId/, "AIPage captures the originating session id");
  }, "AIPage passes originating session id for async scheme/outline updates (COR46)");

  console.log(`State/Config/Backup Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
