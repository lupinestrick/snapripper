import assert from "node:assert/strict";
import {
  buildSnapshotData,
  buildSnapshotDataBackupFilename,
  parseSnapshotDataBackup,
  restoreSnapshotDataBackup,
  serializeSnapshotDataBackup,
  type SnapshotDataSource,
} from "../src/services/snapshotDataBackup";
import { useConfigStore } from "../src/store/useConfigStore";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import type { AIConfig, CustomAIProvider } from "../src/types/ai";
import type { SideberySnapshot } from "../src/types/sidebery";

function makeSnapshot(tabCount: number, titlePrefix: string): SideberySnapshot {
  const tabs = Array.from({ length: tabCount }, (_, index) => ({
    id: String(index + 1),
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title: `${titlePrefix} ${index + 1}`,
    url: `https://example.com/${titlePrefix.toLowerCase()}-${index + 1}`,
    pinned: false,
    customTitle: null,
    customColor: null,
    folded: false,
    isGroup: false,
  }));
  return {
    id: `snapshot-${titlePrefix}`,
    time: 1_700_000_000_000,
    panels: { main: { id: "main", name: "主面板" } },
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

function makeSource(): SnapshotDataSource {
  const rawSnapshot = makeSnapshot(3, "Raw");
  const initialSnapshot = makeSnapshot(4, "Initial");
  return {
    fileName: "sidebery.json",
    rawSnapshot,
    initialSnapshot,
    initialLoadedAt: 1_700_000_000_500,
    aiTabTags: { "1": ["开发技术"], "2": ["文档百科", "待读"] },
    proportionReport: {
      totalAnalyzed: 3,
      excludedCount: 0,
      categories: [
        {
          id: "cat_1",
          name: "开发技术",
          color: "#38bdf8",
          ratio: 100,
          description: "测试分类",
          matchCount: 3,
        },
      ],
    },
    aiChatMessages: [
      { id: "msg_1", sender: "user", timestamp: 1, text: "帮我整理标签页" },
      { id: "msg_2", sender: "assistant", timestamp: 2, text: "好的" },
    ],
    aiChatSessions: [
      {
        id: "chat_1",
        title: "整理会话",
        updatedAt: 2,
        messages: [{ id: "msg_1", sender: "user", timestamp: 1, text: "帮我整理标签页" }],
      },
    ],
    activeChatSessionId: "chat_1",
    ruleChatSessions: [
      {
        id: "rule_1",
        title: "规则会话",
        updatedAt: 3,
        messages: [{ id: "rmsg_1", sender: "user", timestamp: 3, text: "生成规则" }],
        addedRuleKeys: [],
      },
    ],
  };
}

function hasKeyDeep(value: unknown, key: string, seen = new Set<unknown>()): boolean {
  if (value === null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => hasKeyDeep(item, key, seen));
  return Object.entries(value).some(
    ([k, child]) => k === key || hasKeyDeep(child, key, seen)
  );
}

export function runSnapshotDataBackupTests() {
  const source = makeSource();

  // 1. Envelope carries the expected data keys, meta and counts.
  const envelope = buildSnapshotData(source, { now: new Date("2026-12-14T12:00:00Z") });
  assert.equal(envelope.format, "snapripper-snapshot-data");
  assert.equal(envelope.version, 1);
  assert.equal(envelope.exportedAt, "2026-12-14T12:00:00.000Z");
  assert.equal(envelope.fileName, "sidebery.json");
  assert.equal(envelope.tabCount, 3);
  assert.deepEqual(envelope.meta, {
    containsBrowsingData: true,
    tabCount: 3,
    chatSessionCount: 2,
  });

  const expectedDataKeys = [
    "fileName",
    "tabCount",
    "rawSnapshot",
    "initialSnapshot",
    "initialLoadedAt",
    "aiTabTags",
    "proportionReport",
    "aiChatMessages",
    "aiChatSessions",
    "activeChatSessionId",
    "ruleChatSessions",
  ];
  for (const key of expectedDataKeys) {
    assert.ok(key in envelope.data, `payload must include ${key}`);
  }
  assert.deepEqual(Object.keys(envelope.data).sort(), [...expectedDataKeys].sort());

  assert.equal(envelope.data.tabCount, 3);
  assert.equal(envelope.data.rawSnapshot?.windows["1"].tabs.length, 3);
  assert.equal(envelope.data.initialSnapshot?.windows["1"].tabs.length, 4);
  assert.equal(envelope.data.initialLoadedAt, 1_700_000_000_500);
  assert.deepEqual(envelope.data.aiTabTags, source.aiTabTags);
  assert.equal(envelope.data.proportionReport?.categories[0].name, "开发技术");
  assert.equal(envelope.data.aiChatMessages.length, 2);
  assert.equal(envelope.data.aiChatSessions.length, 1);
  assert.equal(envelope.data.activeChatSessionId, "chat_1");
  assert.equal(envelope.data.ruleChatSessions.length, 1);

  // The envelope must not alias live store objects.
  assert.notEqual(envelope.data.rawSnapshot, source.rawSnapshot);
  assert.notEqual(envelope.data.aiChatSessions, source.aiChatSessions);

  // 2. Undo/redo history never enters the package.
  assert.equal(hasKeyDeep(envelope, "undoStack"), false, "envelope must not contain undoStack");
  assert.equal(hasKeyDeep(envelope, "redoStack"), false, "envelope must not contain redoStack");
  const pollutedSource = {
    ...source,
    undoStack: [source.rawSnapshot],
    redoStack: [source.rawSnapshot],
  } as unknown as SnapshotDataSource;
  const polluted = buildSnapshotData(pollutedSource);
  assert.equal(hasKeyDeep(polluted, "undoStack"), false);
  assert.equal(hasKeyDeep(polluted, "redoStack"), false);

  // 3. Serialize → parse round-trip preserves the payload.
  const text = serializeSnapshotDataBackup(envelope);
  const parsed = parseSnapshotDataBackup(text);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error("snapshot-data parse failed");
  assert.equal(parsed.envelope.format, "snapripper-snapshot-data");
  assert.equal(parsed.envelope.version, 1);
  assert.equal(parsed.envelope.tabCount, 3);
  assert.deepEqual(parsed.envelope.meta, envelope.meta);
  assert.deepEqual(
    parsed.envelope.data,
    JSON.parse(JSON.stringify(envelope.data))
  );

  // The declared tabCount is not trusted: it is recomputed from the snapshots.
  const tampered = JSON.parse(text) as Record<string, any>;
  tampered.tabCount = 999;
  tampered.data.tabCount = 999;
  const tamperedParsed = parseSnapshotDataBackup(JSON.stringify(tampered));
  assert.equal(tamperedParsed.ok, true);
  if (!tamperedParsed.ok) throw new Error("tampered parse failed");
  assert.equal(tamperedParsed.envelope.tabCount, 3);
  assert.equal(tamperedParsed.envelope.data.tabCount, 3);

  // 4. Other envelopes, future versions and malformed files are rejected.
  const configEnvelope = JSON.stringify({
    format: "snapripper-config",
    version: 1,
    exportedAt: "2026-12-14T12:00:00.000Z",
    sections: {},
    meta: {},
  });
  const configRejected = parseSnapshotDataBackup(configEnvelope);
  assert.equal(configRejected.ok, false);
  assert.match(configRejected.ok ? "" : configRejected.error, /配置备份/);

  const credentialsEnvelope = JSON.stringify({
    format: "snapripper-credentials",
    version: 1,
    exportedAt: "2026-12-14T12:00:00.000Z",
    algorithm: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: 100000,
    salt: "s",
    iv: "i",
    data: "d",
    meta: { slotCount: 0 },
  });
  assert.equal(parseSnapshotDataBackup(credentialsEnvelope).ok, false);

  const rulesEnvelope = JSON.stringify({
    format: "snapripper-rules",
    version: 1,
    exportedAt: "2026-12-14T12:00:00.000Z",
    settings: { rules: [] },
  });
  assert.equal(parseSnapshotDataBackup(rulesEnvelope).ok, false);

  const future = JSON.parse(text) as Record<string, any>;
  future.version = 999;
  const futureRejected = parseSnapshotDataBackup(JSON.stringify(future));
  assert.equal(futureRejected.ok, false);
  assert.match(futureRejected.ok ? "" : futureRejected.error, /999/);

  assert.equal(parseSnapshotDataBackup("").ok, false);
  assert.equal(parseSnapshotDataBackup("{ not json").ok, false);
  assert.equal(parseSnapshotDataBackup(JSON.stringify({ hello: "world" })).ok, false);

  const missingSnapshot = JSON.parse(text) as Record<string, any>;
  delete missingSnapshot.data.rawSnapshot;
  delete missingSnapshot.data.initialSnapshot;
  assert.equal(parseSnapshotDataBackup(JSON.stringify(missingSnapshot)).ok, false);

  // 5. Restore behavior against the live snapshot store (Node-safe: no DOM
  // needed because cookie sync and persist storage already no-op headlessly).
  const toRestore = buildSnapshotData({ ...source, fileName: "restored.json" });
  const restoreResult = restoreSnapshotDataBackup(toRestore);
  assert.equal(restoreResult.ok, true);

  const after = useSnapshotStore.getState();
  assert.equal(after.fileName, "restored.json");
  assert.equal(after.rawSnapshot?.windows["1"].tabs.length, 3);
  assert.equal(after.rawSnapshot?.windows["1"].tabs[0].title, "Raw 1");
  assert.equal(after.initialSnapshot?.windows["1"].tabs.length, 4, "baseline restored");
  assert.equal(after.initialLoadedAt, 1_700_000_000_500);
  assert.equal(after.rootNodes.length, 3, "rootNodes rebuilt by loadSnapshot");
  assert.equal(after.duplicateUrls.size, 0);
  assert.deepEqual(after.aiTabTags, source.aiTabTags);
  assert.equal(after.proportionReport?.categories[0].name, "开发技术");
  assert.equal(after.aiChatMessages.length, 2);
  assert.equal(after.aiChatSessions.length, 1);
  assert.equal(after.activeChatSessionId, "chat_1");
  assert.deepEqual(after.undoStack, []);
  assert.deepEqual(after.redoStack, []);

  const missingSnapshotsRestore = buildSnapshotData({
    ...source,
    rawSnapshot: null,
    initialSnapshot: null,
  });
  const failedRestore = restoreSnapshotDataBackup(missingSnapshotsRestore);
  assert.equal(failedRestore.ok, false);

  // 6. deleteCustomProvider purges the id from all five per-slot pools.
  const customId = "custom_test_123";
  const keeper: CustomAIProvider = {
    id: "custom_keeper",
    name: "保留供应商",
    type: "openai",
    baseUrl: "https://keeper.example.com/v1",
    model: "keeper-model",
  };
  const doomed: CustomAIProvider = {
    id: customId,
    name: "待删供应商",
    type: "openai",
    baseUrl: "https://doomed.example.com/v1",
    model: "doomed-model",
  };
  const seededConfig: AIConfig = {
    ...useConfigStore.getState().aiConfig,
    provider: "deepseek",
    apiKey: "deepseek-key",
    apiKeys: { deepseek: "deepseek-key", [customId]: "doomed-key", custom_keeper: "keeper-key" },
    baseURLs: {
      deepseek: "https://api.deepseek.com/v1",
      [customId]: "https://doomed.example.com/v1",
      custom_keeper: "https://keeper.example.com/v1",
    },
    models: { deepseek: "deepseek-flash", [customId]: "doomed-model", custom_keeper: "keeper-model" },
    cachedModels: { deepseek: ["deepseek-flash"], [customId]: ["doomed-model"], custom_keeper: ["keeper-model"] },
    pinnedModels: { deepseek: ["deepseek-flash"], [customId]: ["doomed-model"], custom_keeper: ["keeper-model"] },
    customProviders: [keeper, doomed],
  };
  useConfigStore.setState({ aiConfig: seededConfig });
  useConfigStore.getState().deleteCustomProvider(customId);

  const cleaned = useConfigStore.getState().aiConfig;
  assert.equal((cleaned.customProviders || []).some((p) => p.id === customId), false);
  assert.equal(customId in (cleaned.apiKeys || {}), false, "apiKeys slot removed");
  assert.equal(customId in (cleaned.baseURLs || {}), false, "baseURLs slot removed");
  assert.equal(customId in (cleaned.models || {}), false, "models slot removed");
  assert.equal(customId in (cleaned.cachedModels || {}), false, "cachedModels slot removed");
  assert.equal(customId in (cleaned.pinnedModels || {}), false, "pinnedModels slot removed");
  assert.equal(cleaned.apiKeys?.deepseek, "deepseek-key", "other slots untouched");
  assert.equal(cleaned.models?.custom_keeper, "keeper-model", "other custom slots untouched");
  assert.equal(cleaned.provider, "deepseek");

  // Deleting the ACTIVE custom provider still falls back to deepseek and
  // leaves no orphan pools behind.
  useConfigStore.setState({
    aiConfig: {
      ...seededConfig,
      provider: customId,
      apiKey: "doomed-key",
      baseURL: "https://doomed.example.com/v1",
      model: "doomed-model",
    },
  });
  useConfigStore.getState().deleteCustomProvider(customId);
  const fallback = useConfigStore.getState().aiConfig;
  assert.equal(fallback.provider, "custom_keeper");
  assert.equal(fallback.apiKey, "keeper-key");
  assert.equal(customId in (fallback.apiKeys || {}), false);
  assert.equal(customId in (fallback.models || {}), false);

  // 7. Filenames carry kind + version + timestamp.
  const snapshotFileName = buildSnapshotDataBackupFilename(new Date(2026, 11, 14, 9, 5, 7));
  assert.equal(snapshotFileName, "snapripper-snapshot-data-v1-20261214-090507.json");

  console.log("Snapshot data backup envelope, parsing, restore and provider-cleanup tests passed.");
  return true;
}
