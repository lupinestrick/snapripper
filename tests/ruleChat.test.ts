import assert from "node:assert/strict";
import { createRuleChatGenerationController } from "../src/components/rules/ruleChatGeneration";
import {
  MAX_RULE_CHAT_SESSIONS,
  RULE_CHAT_SESSIONS_STORAGE_KEY,
  readRuleChatSessions,
  useRuleChatSessionsStore,
  writeRuleChatSessions,
  type RuleChatSession,
  type RuleChatStorage,
} from "../src/store/useRuleChatSessionsStore";
import {
  RULE_CHAT_SESSIONS_STORAGE_KEY as BACKUP_RULE_CHAT_SESSIONS_STORAGE_KEY,
  buildSnapshotData,
  restoreSnapshotDataBackup,
} from "../src/services/snapshotDataBackup";
import type { SideberySnapshot } from "../src/types/sidebery";

function makeRuleChatSession(id: string, title = id): RuleChatSession {
  return {
    id,
    title,
    updatedAt: 1_700_000_000_000,
    messages: [
      { id: `${id}_msg`, sender: "user", text: "生成规则" },
      { id: `${id}_reply`, sender: "assistant", text: "好的" },
    ],
    addedRuleKeys: [],
  };
}

function makeMemoryStorage(): { storage: RuleChatStorage; dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    storage: {
      getItem: (key) => (map.has(key) ? map.get(key)! : null),
      setItem: (key, value) => {
        map.set(key, value);
      },
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeSnapshot(): SideberySnapshot {
  return {
    id: "rule-chat-snapshot",
    time: 1_700_000_000_000,
    panels: { main: { id: "main", name: "Main" } },
    windows: {
      "1": {
        tabs: [
          {
            id: "1",
            panelId: "main",
            parentId: -1,
            lvl: 0,
            title: "Example",
            url: "https://example.com/",
            pinned: false,
            customTitle: null,
            customColor: null,
            folded: false,
            isGroup: false,
          },
        ],
      },
    },
  } as unknown as SideberySnapshot;
}

export function runRuleChatTests(): boolean {
  // COR(9): stopping, switching or deleting a session during generation must
  // reset generating state so the next send is not blocked.
  const gen = createRuleChatGenerationController();
  assert.equal(gen.isGenerating(), false);
  assert.equal(gen.stop(), false, "stop while idle is a no-op");

  const first = gen.start();
  assert.equal(gen.isGenerating(), true);
  assert.equal(first.signal.aborted, false);

  assert.equal(gen.stop(), true, "stop aborts the active generation");
  assert.equal(gen.isGenerating(), false, "stop resets generating state");
  assert.equal(first.signal.aborted, true, "stop aborts the in-flight request");
  assert.equal(
    gen.settle(first),
    false,
    "a stale request settling after stop must not clobber the reset state"
  );

  // Immediately send again after stop.
  const second = gen.start();
  assert.equal(gen.isGenerating(), true);
  assert.equal(gen.settle(second), true, "the active request settles and clears state");
  assert.equal(gen.isGenerating(), false);

  // Switching / deleting the active session during generation aborts and
  // resets; a new generation can start right away.
  const third = gen.start();
  gen.stop();
  assert.equal(gen.isGenerating(), false);
  assert.equal(third.signal.aborted, true);
  const fourth = gen.start();
  assert.equal(gen.isGenerating(), true);
  assert.equal(gen.settle(fourth), true);

  // Starting a new generation while one is active aborts the old one and
  // only the new controller can settle the state.
  const oldController = gen.start();
  const newController = gen.start();
  assert.equal(oldController.signal.aborted, true, "superseded request is aborted");
  assert.equal(gen.settle(oldController), false, "stale settle is ignored");
  assert.equal(gen.isGenerating(), true, "new generation stays active");
  assert.equal(gen.settle(newController), true);
  assert.equal(gen.isGenerating(), false);

  // COR(26): the rule chat storage key has a single shared export.
  assert.equal(
    BACKUP_RULE_CHAT_SESSIONS_STORAGE_KEY,
    RULE_CHAT_SESSIONS_STORAGE_KEY,
    "backup service and rule chat store must share the storage key constant"
  );
  assert.equal(RULE_CHAT_SESSIONS_STORAGE_KEY, "snapripper_rule_chat_sessions_v1");

  // Storage read/write round-trip with the shared key and the 20-session cap.
  const { storage, dump } = makeMemoryStorage();
  const sessions = Array.from({ length: 25 }, (_, i) => makeRuleChatSession(`s${i}`));
  assert.equal(writeRuleChatSessions(sessions, storage), true);
  assert.deepEqual(Object.keys(dump()), [RULE_CHAT_SESSIONS_STORAGE_KEY]);
  const loaded = readRuleChatSessions(storage);
  assert.equal(loaded.length, MAX_RULE_CHAT_SESSIONS);
  assert.deepEqual(loaded.map((s) => s.id), sessions.slice(0, 20).map((s) => s.id));
  storage.setItem(RULE_CHAT_SESSIONS_STORAGE_KEY, "{broken");
  assert.deepEqual(readRuleChatSessions(storage), []);

  // Store: hydrate, upsert/update/delete persist, replaceSessions bumps revision.
  const originalStoreState = useRuleChatSessionsStore.getState();
  try {
    useRuleChatSessionsStore.setState({ sessions: [], revision: 0, hydrated: false });
    const oldSession = makeRuleChatSession("old", "旧会话");
    const { storage: hydrateStorage } = makeMemoryStorage();
    writeRuleChatSessions([oldSession], hydrateStorage);
    useRuleChatSessionsStore.getState().hydrate(hydrateStorage);
    assert.deepEqual(
      useRuleChatSessionsStore.getState().sessions.map((s) => s.id),
      ["old"]
    );
    assert.equal(useRuleChatSessionsStore.getState().hydrated, true);

    const fresh = makeRuleChatSession("fresh", "新会话");
    useRuleChatSessionsStore.getState().upsertSession(fresh, storage);
    assert.deepEqual(
      useRuleChatSessionsStore.getState().sessions.map((s) => s.id),
      ["fresh", "old"]
    );
    assert.deepEqual(readRuleChatSessions(storage).map((s) => s.id), ["fresh", "old"]);

    useRuleChatSessionsStore.getState().updateSession("old", { title: "改名" }, storage);
    assert.equal(
      useRuleChatSessionsStore.getState().sessions.find((s) => s.id === "old")?.title,
      "改名"
    );
    useRuleChatSessionsStore.getState().deleteSession("fresh", storage);
    assert.deepEqual(
      useRuleChatSessionsStore.getState().sessions.map((s) => s.id),
      ["old"]
    );
    assert.deepEqual(readRuleChatSessions(storage).map((s) => s.id), ["old"]);

    // COR(26): restoring snapshot data replaces the live store (mounted modal
    // reloads) and a later autosave keeps the restored sessions.
    useRuleChatSessionsStore.setState({
      sessions: [makeRuleChatSession("stale", "旧状态")],
      revision: 0,
      hydrated: true,
    });
    const restoredSession = makeRuleChatSession("restored", "恢复的会话");
    const envelope = buildSnapshotData({
      fileName: "restore.json",
      rawSnapshot: makeSnapshot(),
      initialSnapshot: makeSnapshot(),
      initialLoadedAt: 1_700_000_000_500,
      aiTabTags: {},
      proportionReport: null,
      aiChatMessages: [],
      aiChatSessions: [],
      activeChatSessionId: null,
      ruleChatSessions: [restoredSession],
    });
    const restoreResult = restoreSnapshotDataBackup(envelope);
    assert.equal(restoreResult.ok, true);
    const restoredState = useRuleChatSessionsStore.getState();
    assert.deepEqual(restoredState.sessions, [restoredSession]);
    assert.equal(restoredState.revision, 1, "revision bumps so the mounted modal reloads");

    const nextSession = makeRuleChatSession("next", "恢复后新对话");
    restoredState.upsertSession(nextSession, storage);
    assert.deepEqual(
      useRuleChatSessionsStore.getState().sessions.map((s) => s.id),
      ["next", "restored"]
    );
    assert.deepEqual(readRuleChatSessions(storage).map((s) => s.id), ["next", "restored"]);
  } finally {
    useRuleChatSessionsStore.setState({
      sessions: originalStoreState.sessions,
      revision: originalStoreState.revision,
      hydrated: originalStoreState.hydrated,
    });
  }

  console.log("Rule chat generation and session store tests passed.");
  return true;
}
