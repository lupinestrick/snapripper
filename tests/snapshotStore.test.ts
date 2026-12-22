import assert from "node:assert/strict";
import {
  parseTaggingBatchResponseDetailed,
  runBatchTabTagging,
} from "../src/services/aiTaggingService";
import { restoreSnapshotDataBackup } from "../src/services/snapshotDataBackup";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import type { AIConfig, AITaggingConfig } from "../src/types/ai";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";

function makeTab(id: string, title: string, extra: Partial<SideberyTab> = {}): SideberyTab {
  return {
    id,
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title,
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
    id: "snapshot-store-test",
    time: 1_700_000_000_000,
    panels: { main: { id: "main", name: "Main" } },
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

function loadTabs(tabs: SideberyTab[], fileName = "store-test.json") {
  useSnapshotStore.getState().loadSnapshot(JSON.stringify(makeSnapshot(tabs)), fileName);
}

const aiConfig = {
  provider: "openai",
  apiKey: "test-key",
  model: "gpt-test",
  baseURL: "https://mock.invalid/v1",
} as AIConfig;

function taggingConfig(extra: Partial<AITaggingConfig> = {}): AITaggingConfig {
  return {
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
    ...extra,
  };
}

function chatResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

async function waitFor(condition: () => boolean, timeoutMs = 2000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export async function runSnapshotStoreTests(): Promise<boolean> {
  console.log("▶ Running Snapshot Store, AI Tagging Clear & Invalidation Tests...");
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

  const originalFetch = globalThis.fetch;

  // COR(5): parser exposes explicit empty tag results separately from uncovered tabs.
  await check(() => {
    const parsed = parseTaggingBatchResponseDetailed(
      JSON.stringify([
        { tabId: "1", tags: [] },
        { tabId: "2", tags: ["开发"] },
      ]),
      new Set(["1", "2", "3"]),
      taggingConfig()
    );
    assert.ok(parsed.emptyTabIds.has("1"), "explicit empty tags are recorded");
    assert.equal(parsed.emptyTabIds.has("2"), false, "tagged tab is not in emptyTabIds");
    assert.equal(parsed.emptyTabIds.has("3"), false, "omitted tab is not treated as explicit empty");
    assert.ok(parsed.coveredTabIds.has("1"), "explicit empty tab is still covered");
    assert.deepEqual(parsed.tags["2"], ["开发"]);
  }, "parseTaggingBatchResponseDetailed exposes explicit empty tab ids");

  // COR(5): full re-tag clears previously stored tags when the model returns tags: [].
  await check(async () => {
    try {
      loadTabs([makeTab("1", "Tab 1"), makeTab("2", "Tab 2")]);
      useSnapshotStore.setState({ aiTabTags: { "1": ["旧标签"], "2": ["旧标签"] } });
      globalThis.fetch = (async () =>
        chatResponse([
          { tabId: "1", tags: [] },
          { tabId: "2", tags: ["开发"] },
        ])) as any;

      const result = await useSnapshotStore.getState().startGlobalAiTagging({
        aiConfig,
        taggingConfig: taggingConfig(),
        mode: "full",
        source: "workbench",
      });
      assert.ok(result, "tagging result returned");
      const tags = useSnapshotStore.getState().aiTabTags;
      assert.equal(tags["1"], undefined, "explicit empty result clears stale tags in store");
      assert.deepEqual(tags["2"], ["开发"], "non-empty result still writes tags");
    } finally {
      globalThis.fetch = originalFetch;
      useSnapshotStore.getState().clearAllCache();
    }
  }, "full re-tag removes old tags for explicit empty results");

  // COR(5): verification returning tags: [] clears old topic tags while preserving status tags.
  await check(async () => {
    try {
      const tabs = [makeTab("10", "Docs A"), makeTab("11", "Docs B")];
      let call = 0;
      globalThis.fetch = (async () => {
        call += 1;
        if (call === 1) {
          return chatResponse([
            { tabId: "10", tags: ["旧标签"], uncertain: true },
            { tabId: "11", tags: ["旧标签", "待读"], uncertain: true },
          ]);
        }
        return chatResponse([
          { tabId: "10", tags: [] },
          { tabId: "11", tags: [] },
        ]);
      }) as any;

      const result = await runBatchTabTagging(
        tabs,
        aiConfig,
        taggingConfig({ verifyLowConfidenceTags: true })
      );
      assert.equal(call, 2, "verification pass ran");
      assert.deepEqual(result.tabTags["10"], [], "explicit empty verify result clears old topic tags");
      assert.deepEqual(result.tabTags["11"], ["待读"], "status tag survives explicit empty verify result");
      assert.equal(result.correctedTabsCount, 2, "both cleared tabs count as corrected");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }, "verification explicit empty result clears stale tags");

  // COR(23): loading, resetting, restoring and clearing abort in-flight AI chat and tagging.
  await check(async () => {
    try {
      loadTabs([makeTab("1", "Tab 1")]);
      const chatController = new AbortController();
      useSnapshotStore.getState().beginAiGeneration("chat_1", chatController, "生成中");
      assert.ok(useSnapshotStore.getState().generatingAiSessions["chat_1"], "generation registered");

      loadTabs([makeTab("1", "Tab 1")], "second.json");
      assert.equal(chatController.signal.aborted, true, "loadSnapshot aborts in-flight AI chat generation");
      assert.deepEqual(useSnapshotStore.getState().generatingAiSessions, {}, "loadSnapshot clears generating sessions");

      const resetController = new AbortController();
      useSnapshotStore.getState().beginAiGeneration("chat_2", resetController, "生成中");
      assert.equal(useSnapshotStore.getState().resetToInitialSnapshot(), true);
      assert.equal(resetController.signal.aborted, true, "resetToInitialSnapshot aborts in-flight AI chat generation");
      assert.deepEqual(useSnapshotStore.getState().generatingAiSessions, {});

      const restoreController = new AbortController();
      useSnapshotStore.getState().beginAiGeneration("chat_3", restoreController, "生成中");
      const envelope: any = {
        format: "snapripper-snapshot-data",
        version: 1,
        exportedAt: new Date().toISOString(),
        fileName: "restore.json",
        tabCount: 1,
        meta: { containsBrowsingData: true, tabCount: 1, chatSessionCount: 0 },
        data: {
          fileName: "restore.json",
          tabCount: 1,
          rawSnapshot: makeSnapshot([makeTab("1", "Restored")]),
          initialSnapshot: null,
          initialLoadedAt: null,
          aiTabTags: {},
          proportionReport: null,
          aiChatMessages: [],
          aiChatSessions: [],
          activeChatSessionId: null,
          ruleChatSessions: [],
        },
      };
      const restored = restoreSnapshotDataBackup(envelope);
      assert.equal(restored.ok, true, "restore succeeded");
      assert.equal(restoreController.signal.aborted, true, "restoreSnapshotDataBackup aborts in-flight AI chat generation");

      const clearController = new AbortController();
      useSnapshotStore.getState().beginAiGeneration("chat_4", clearController, "生成中");
      useSnapshotStore.getState().clearAllCache();
      assert.equal(clearController.signal.aborted, true, "clearAllCache aborts in-flight AI chat generation");
    } finally {
      useSnapshotStore.getState().clearAllCache();
    }
  }, "load/reset/restore/clear abort in-flight AI chat generation");

  // COR(24): undo/redo restore snapshot and AI tag state together; reset preserves pruned tags.
  await check(() => {
    try {
      loadTabs([makeTab("1", "Tab 1"), makeTab("2", "Tab 2")]);
      useSnapshotStore.setState({ aiTabTags: { "1": ["A"], "2": ["B"] } });
      useSnapshotStore.getState().selectTab("1");
      useSnapshotStore.getState().deleteSelected();
      assert.deepEqual(useSnapshotStore.getState().aiTabTags, { "2": ["B"] }, "deleted tab tags pruned");

      useSnapshotStore.getState().undo();
      assert.equal(useSnapshotStore.getState().rawSnapshot?.windows["1"].tabs.length, 2, "undo restores tab");
      assert.deepEqual(
        useSnapshotStore.getState().aiTabTags,
        { "1": ["A"], "2": ["B"] },
        "undo restores the AI tags pruned by delete"
      );

      useSnapshotStore.getState().redo();
      assert.equal(useSnapshotStore.getState().rawSnapshot?.windows["1"].tabs.length, 1, "redo removes tab again");
      assert.deepEqual(useSnapshotStore.getState().aiTabTags, { "2": ["B"] }, "redo re-applies pruned tags");

      loadTabs([makeTab("1", "Tab 1"), makeTab("2", "Tab 2")]);
      useSnapshotStore.setState({
        aiTabTags: { "1": ["A"], "2": ["B"], "999": ["Ghost"] },
        proportionReport: { totalAnalyzed: 1, excludedCount: 0, categories: [] } as any,
      });
      assert.equal(useSnapshotStore.getState().resetToInitialSnapshot(), true);
      assert.deepEqual(
        useSnapshotStore.getState().aiTabTags,
        { "1": ["A"], "2": ["B"] },
        "resetToInitialSnapshot keeps tags for valid tabs and prunes stale ones instead of clearing"
      );
      assert.equal(useSnapshotStore.getState().proportionReport, null, "reset clears stale proportion report");
    } finally {
      useSnapshotStore.getState().clearAllCache();
    }
  }, "undo/redo restore AI tags and reset prunes rather than clears tags");

  // COR(25): snapshot mutations during tagging abort the task, bump epoch and drop stale progress/results.
  await check(async () => {
    try {
      const mutations: Array<{ name: string; removesTab1: boolean; mutate: () => void }> = [
        {
          name: "deleteSelected",
          removesTab1: true,
          mutate: () => {
            useSnapshotStore.getState().selectTab("1");
            useSnapshotStore.getState().deleteSelected();
          },
        },
        {
          name: "markSelectedPinned",
          removesTab1: false,
          mutate: () => {
            useSnapshotStore.getState().selectTab("1");
            useSnapshotStore.getState().markSelectedPinned(true);
          },
        },
        {
          name: "moveSelectedToPanel",
          removesTab1: false,
          mutate: () => {
            useSnapshotStore.getState().selectTab("1");
            useSnapshotStore.getState().moveSelectedToPanel("p2");
          },
        },
        {
          name: "applySnapshotUpdate",
          removesTab1: true,
          mutate: () => {
            useSnapshotStore
              .getState()
              .applySnapshotUpdate(makeSnapshot([makeTab("2", "Tab 2")]), "diff");
          },
        },
        {
          name: "loadSnapshot",
          removesTab1: true,
          mutate: () => {
            loadTabs([makeTab("2", "Tab 2")], "replacement.json");
          },
        },
      ];

      for (const { name, removesTab1, mutate } of mutations) {
        loadTabs([makeTab("1", "Tab 1"), makeTab("2", "Tab 2")]);
        useSnapshotStore.setState({
          aiTabTags: { "1": ["旧标签"], "2": ["旧标签"] },
          activePanelId: null,
          panelFilter: null,
        });

        let capturedSignal: AbortSignal | undefined;
        let resolveFetch!: (res: Response) => void;
        const pendingFetch = new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
        globalThis.fetch = (async (_input: any, init: any) => {
          capturedSignal = init?.signal;
          return pendingFetch;
        }) as any;

        const taggingPromise = useSnapshotStore.getState().startGlobalAiTagging({
          aiConfig,
          taggingConfig: taggingConfig(),
          mode: "full",
          source: "workbench",
        });
        await waitFor(() => capturedSignal !== undefined);
        assert.equal(useSnapshotStore.getState().aiTaggingTask.isRunning, true, `${name}: tagging started`);

        mutate();

        assert.equal(capturedSignal?.aborted, true, `${name}: in-flight tagging request aborted`);
        assert.equal(
          useSnapshotStore.getState().aiTaggingTask.isRunning,
          false,
          `${name}: tagging task state invalidated`
        );

        resolveFetch(
          chatResponse([
            { tabId: "1", tags: ["Stale"] },
            { tabId: "2", tags: ["Stale"] },
          ])
        );
        const result = await taggingPromise;
        assert.equal(result, null, `${name}: stale tagging result discarded`);
        const tags = useSnapshotStore.getState().aiTabTags;
        assert.equal(
          Object.values(tags).some((list) => list.includes("Stale")),
          false,
          `${name}: stale tags are not written back`
        );
        assert.equal(tags["1"] === undefined, removesTab1, `${name}: deleted/replaced tab never receives old tags`);
        if (!removesTab1) {
          assert.deepEqual(tags["1"], ["旧标签"], `${name}: existing valid tags are preserved`);
        }
        globalThis.fetch = originalFetch;
      }
    } finally {
      globalThis.fetch = originalFetch;
      useSnapshotStore.getState().clearAllCache();
    }
  }, "snapshot mutations during tagging abort, bump epoch and discard stale results");

  console.log(`Snapshot Store Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
