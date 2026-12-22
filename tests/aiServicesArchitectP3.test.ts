import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type {
  AICallSettings,
  AIConfig,
  ClusterCompressionReport,
  ReorganizationScheme,
  TabMicroCluster,
} from "../src/types/ai";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";
import { repairSchemesIfNeeded } from "../src/services/schemeRepairService";
import { applySchemeToSnapshot } from "../src/services/aiArchitectEngine";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import { parseRefinePlan } from "../src/services/aiClusterRefineService";
import {
  getOrderedModelsForSlot,
  isActiveModel,
  resolveModel,
  TEST_AI_CONNECTION_TIMEOUT_MS,
  testAIConnection,
  truncateChatTurns,
} from "../src/services/aiService";
import { scoreScheme } from "../src/services/schemeQuality";
import { resolveLaunchpadScope } from "../src/services/aiArchitectPageLogic";
import { isNearScrollBottom, isThinkingTimerActive } from "../src/utils/thinkingTraceFollow";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

const baseCallSettings: AICallSettings = {
  preset: "balanced",
  temperature: 0.5,
  maxTokens: undefined,
  maxContextTokens: 65536,
  reasoningEffort: "auto",
  timeoutSeconds: 120,
  maxHistoryTurns: 6,
  minIntervalSeconds: 0,
  dailyCallLimit: 0,
  dailyTokenLimit: 0,
  lightweightBatchMode: true,
};

const openAiConfig: AIConfig = {
  provider: "custom",
  type: "openai",
  baseURL: "https://example.test/v1",
  apiKey: "test-key",
  model: "test-model",
  callSettings: baseCallSettings,
};

function makeCluster(id: string, tabIds: string[]): TabMicroCluster {
  return {
    id,
    labelHint: id,
    tabIds,
    tabCount: tabIds.length,
    domains: [`${id}.test`],
    sampleTitles: [],
    sourcePanelIds: ["main"],
    sourcePanelNames: ["主面板"],
    cohesionReason: "domain_path",
    keywords: [],
  };
}

function makeReport(clusters: TabMicroCluster[], totalTabs?: number): ClusterCompressionReport {
  const covered = clusters.reduce((sum, c) => sum + c.tabCount, 0);
  return {
    totalTabs: totalTabs ?? covered,
    nonExemptCount: covered,
    exemptProtectedCount: 0,
    granularity: "balanced",
    clusters,
    compressionRatio: 0,
    emptyPanelNames: [],
    activePanels: [],
    treeDepthDistribution: {},
  };
}

function jsonChatResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

function hangingFetch() {
  return ((_input: any, init: any) =>
    new Promise<Response>((_resolve, reject) => {
      const signal: AbortSignal | undefined = init?.signal;
      const fail = () => reject(new DOMException("Aborted", "AbortError"));
      if (signal?.aborted) fail();
      else signal?.addEventListener("abort", fail, { once: true });
    })) as any;
}

export async function runAiServicesArchitectP3Tests(): Promise<boolean> {
  /* ------------------------------------------------------------------ */
  /* COR(77): scheme repair only merges broken schemes without regressions */
  /* ------------------------------------------------------------------ */
  {
    const report = makeReport([makeCluster("c1", ["1", "2"]), makeCluster("c2", ["3"])]);
    const cleanScheme: ReorganizationScheme = {
      id: "clean",
      name: "完整方案",
      strategy: "test",
      categories: [{ name: "全部", clusterIds: ["c1", "c2"] }],
    };
    const brokenScheme: ReorganizationScheme = {
      id: "broken",
      name: "待修复方案",
      strategy: "test",
      categories: [{ name: "坏", clusterIds: ["ghost"] }],
    };

    const originalFetch = globalThis.fetch;
    try {
      // Repair fixes the broken scheme but also returns a corrupted clean scheme.
      const repairReply = JSON.stringify([
        {
          id: "broken",
          name: "待修复方案",
          strategy: "test",
          categories: [{ name: "坏", clusterIds: ["c1", "c2"] }],
        },
        {
          id: "clean",
          name: "完整方案",
          strategy: "test",
          categories: [{ name: "全部", clusterIds: ["ghost2"] }],
        },
      ]);
      globalThis.fetch = (async () =>
        jsonChatResponse("```json\n" + repairReply + "\n```")) as any;

      const result = await repairSchemesIfNeeded(openAiConfig, report, [cleanScheme, brokenScheme]);
      assert.equal(result.repaired, true, "repair fixes the broken scheme");
      assert.equal(result.schemes[0], cleanScheme, "scheme without errors keeps the original object");
      assert.deepEqual(
        result.schemes[1].categories[0].clusterIds,
        ["c1", "c2"],
        "broken scheme receives the repaired cluster mapping"
      );
      assert.equal(result.errorsAfter, 0, "clean scheme is never corrupted by repair output");

      // Repair candidate that increases errors for the broken scheme must be rejected.
      const regressedReply = JSON.stringify([
        {
          id: "broken",
          name: "待修复方案",
          strategy: "test",
          categories: [{ name: "坏", clusterIds: ["ghostA", "ghostB"] }],
        },
      ]);
      globalThis.fetch = (async () =>
        jsonChatResponse("```json\n" + regressedReply + "\n```")) as any;

      const regressed = await repairSchemesIfNeeded(openAiConfig, report, [cleanScheme, brokenScheme]);
      assert.equal(regressed.repaired, false, "repair that increases errors is rejected");
      assert.equal(regressed.schemes[0], cleanScheme, "clean scheme stays untouched");
      assert.equal(regressed.schemes[1], brokenScheme, "broken scheme keeps original object on regression");
      assert.equal(regressed.errorsAfter, regressed.errorsBefore);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  /* ------------------------------------------------------------------ */
  /* COR(85): applySchemeToSnapshot summary excludes exempt/header tabs  */
  /* ------------------------------------------------------------------ */
  {
    const tabs: SideberyTab[] = [
      { id: "t1", url: "https://a.test", title: "A", panelId: "main", parentId: -1, lvl: 0 },
      { id: "t2", url: "https://b.test", title: "B", panelId: "main", parentId: -1, lvl: 0 },
      { id: "t3", url: "https://c.test", title: "C", panelId: "main", parentId: "grp_1", lvl: 1 },
      { id: "p1", url: "https://p.test", title: "Pinned", panelId: "main", parentId: -1, lvl: 0, pinned: true },
      { id: "i1", url: "about:config", title: "Config", panelId: "main", parentId: -1, lvl: 0 },
      {
        id: "grp_1",
        url: "moz-extension://test/sidebery/group.html#Group",
        title: "Group",
        isGroup: true,
        panelId: "main",
        parentId: -1,
        lvl: 0,
      },
    ];
    const snapshot: SideberySnapshot = {
      id: "snap_summary",
      time: Date.now(),
      extensionBaseUrl: "moz-extension://test",
      panels: { main: { id: "main", name: "主面板" } },
      windows: { "1": { tabs } },
    };
    const report = makeReport(
      [makeCluster("c1", ["t1", "t2"]), makeCluster("c2", ["grp_1", "t3"])],
      tabs.length
    );
    const scheme: ReorganizationScheme = {
      id: "s_summary",
      name: "摘要方案",
      strategy: "test",
      categories: [{ name: "A", clusterIds: ["c1"] }],
    };

    const applied = applySchemeToSnapshot(snapshot, scheme, {
      targetMode: "tree",
      clusterReport: report,
    });
    assert.equal(applied.summary.total, 6, "total still counts every tab in the snapshot");
    assert.equal(applied.summary.headerCount, 1, "group header tabs are reported separately");
    assert.equal(applied.summary.exemptCount, 2, "pinned and internal tabs are reported as exempt");
    assert.equal(applied.summary.eligibleCount, 3, "eligible count covers non-exempt non-header tabs");
    assert.equal(applied.summary.categorizedCount, 2);
    assert.equal(
      applied.summary.uncategorizedCount,
      1,
      "uncategorized only counts eligible tabs not covered by the scheme"
    );
    assert.equal(applied.classificationMap["p1"], undefined);
    assert.equal(applied.classificationMap["i1"], undefined);
  }

  /* ------------------------------------------------------------------ */
  /* COR(86): parseRefinePlan tries multiple fenced blocks from the end  */
  /* ------------------------------------------------------------------ */
  {
    const refineReport = clusterSnapshotTabs(
      [
        { id: "a", panelId: "main", parentId: -1, lvl: 0, title: "Tokio", url: "https://tokio.rs" },
        { id: "b", panelId: "main", parentId: -1, lvl: 0, title: "Tokio docs", url: "https://docs.rs/tokio" },
      ],
      {},
      "fine"
    );
    const clusterId = refineReport.clusters[0].id;
    const firstBlock = JSON.stringify({ names: [{ id: clusterId, name: "示例命名" }], merges: [] });
    const lastBlock = JSON.stringify({ names: [{ id: clusterId, name: "正式命名" }], merges: [] });
    const multiBlock = `输入示例：\n\`\`\`json\n${firstBlock}\n\`\`\`\n结果如下：\n\`\`\`json\n${lastBlock}\n\`\`\``;
    const plan = parseRefinePlan(multiBlock, refineReport, "names");
    assert.equal(plan.names.get(clusterId), "正式命名", "last fenced block wins when reply contains several blocks");

    const brokenLast = `结果：\n\`\`\`json\n${firstBlock}\n\`\`\`\n\`\`\`json\n{not json}\n\`\`\``;
    const fallbackPlan = parseRefinePlan(brokenLast, refineReport, "names");
    assert.equal(fallbackPlan.names.get(clusterId), "示例命名", "earlier parseable block is used when the last is invalid");

    assert.throws(
      () => parseRefinePlan("```json\n{\"foo\":1}\n```", refineReport, "names"),
      /精炼结果格式无效/,
      "a parsed block with the wrong shape still reports a format error"
    );
  }

  /* ------------------------------------------------------------------ */
  /* COR(87): active/ordered models share resolveModel slot source       */
  /* ------------------------------------------------------------------ */
  {
    const config: AIConfig = {
      provider: "custom",
      type: "openai",
      baseURL: "https://example.test/v1",
      apiKey: "test-key",
      model: "stale-model",
      models: { custom_openai: "slot-model" },
      pinnedModels: { custom_openai: ["pinned-model"] },
      cachedModels: {},
      callSettings: baseCallSettings,
    };
    assert.equal(resolveModel(config), "slot-model");
    assert.equal(isActiveModel(config, "slot-model"), true, "slot model is active");
    assert.equal(isActiveModel(config, "stale-model"), false, "legacy config.model is not active when slot model exists");
    const ordered = getOrderedModelsForSlot(config);
    assert.equal(ordered[0], "pinned-model", "pinned models stay first");
    assert.ok(ordered.includes("slot-model"), "ordered list includes the slot model");
    assert.ok(!ordered.includes("stale-model"), "ordered list does not surface the stale model");
  }

  /* ------------------------------------------------------------------ */
  /* PFM(27): connection test uses short timeout and accepts abort signal */
  /* ------------------------------------------------------------------ */
  {
    assert.ok(TEST_AI_CONNECTION_TIMEOUT_MS > 0 && TEST_AI_CONNECTION_TIMEOUT_MS < 30_000,
      "connection test timeout is much shorter than heavy requests");
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = hangingFetch();
      const startedTimeout = Date.now();
      const timedOut = await testAIConnection(openAiConfig, { timeoutMs: 40 });
      assert.equal(timedOut.success, false, "connection test reports failure on timeout");
      assert.ok(timedOut.message.includes("超时"), "timeout failure message mentions timeout");
      assert.ok(Date.now() - startedTimeout < 3000, "connection test stops shortly after its timeout");

      const controller = new AbortController();
      const startedAbort = Date.now();
      setTimeout(() => controller.abort(), 20);
      const aborted = await testAIConnection(openAiConfig, {
        signal: controller.signal,
        timeoutMs: 10_000,
      });
      assert.equal(aborted.success, false, "external abort cancels the connection test");
      assert.ok(aborted.message.includes("取消"), "cancelled connection test says it was cancelled");
      assert.ok(Date.now() - startedAbort < 3000, "abort stops the connection test promptly");

      let capturedBody: any = null;
      globalThis.fetch = (async (_url: any, init: any) => {
        capturedBody = JSON.parse(String(init?.body || "{}"));
        return jsonChatResponse("OK");
      }) as any;
      const ok = await testAIConnection(openAiConfig);
      assert.equal(ok.success, true, "successful connection test returns success");
      assert.equal(capturedBody?.temperature, 0.1, "connection test uses light task settings");
    } finally {
      globalThis.fetch = originalFetch;
    }

    const hopupSource = readSource("src/components/ai/AIModelSettingsHopup.tsx");
    const settingsSource = readSource("src/components/settings/SettingsPage.tsx");
    for (const [label, source] of [
      ["hopup", hopupSource],
      ["settings", settingsSource],
    ] as const) {
      assert.match(source, /testAIConnection\([\s\S]{0,120}signal:/, `${label} forwards an abort signal to connection test`);
      assert.match(source, /controller\.abort\(\)/, `${label} cancels in-flight connection test`);
    }
  }

  /* ------------------------------------------------------------------ */
  /* PFM(28): token truncation, scheme scoring, launchpad scope          */
  /* ------------------------------------------------------------------ */
  {
    // truncateChatTurns keeps the same budget-driven slice without O(n^2) shifting.
    const chunk = (idx: number) => "中".repeat(999) + String(idx);
    const turns = Array.from({ length: 9 }, (_, idx) => ({
      role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: chunk(idx),
    }));
    turns.push({ role: "user", content: "ok" });
    const trimmed = truncateChatTurns(turns, 10, 8192, "");
    assert.equal(trimmed.length, 8, "keeps 8 history messages that fit the budget, drops leading assistant");
    assert.equal(trimmed[trimmed.length - 1].content, "ok");
    assert.equal(trimmed[0].role, "user");
    assert.deepEqual(
      trimmed.slice(0, -1).map((t) => t.content),
      [2, 3, 4, 5, 6, 7, 8].map(chunk),
      "kept history messages are the trailing ones within budget"
    );

    // scoreScheme unassigned count uses set membership and keeps the same results.
    const clusters = Array.from({ length: 1000 }, (_, idx) => makeCluster(`c${idx}`, [String(idx + 1)]));
    const largeReport = makeReport(clusters);
    const halfScheme: ReorganizationScheme = {
      id: "half",
      name: "半数",
      strategy: "test",
      categories: [{ name: "A", clusterIds: clusters.slice(0, 500).map((c) => c.id) }],
    };
    const quality = scoreScheme(halfScheme, largeReport);
    assert.equal(quality.unassignedClusters, 500, "unassigned cluster count matches uncovered clusters");
    assert.equal(quality.coveragePct, 50, "coverage percent matches covered tabs");
    assert.equal(quality.unknownClusterIds.length, 0);

    // launchpad scope derives facts from the already-scoped report.
    const allTabs: SideberyTab[] = [
      { id: "a1", url: "https://dup.test/x", title: "dup 1", panelId: "work", parentId: -1, lvl: 0 },
      { id: "a2", url: "https://dup.test/x", title: "dup 2", panelId: "work", parentId: -1, lvl: 0 },
      { id: "a3", url: "https://unique.test/a", title: "unique", panelId: "work", parentId: -1, lvl: 0 },
      { id: "p1", url: "https://private.test/a", title: "private", panelId: "private", parentId: -1, lvl: 0 },
    ];
    const scopedReport: ClusterCompressionReport = {
      ...makeReport([makeCluster("c1", ["a1", "a2"]), makeCluster("c2", ["a3"])]),
      activePanels: [{ id: "work", name: "工作", count: 3, pct: "100%" }],
      excludedPanelIds: ["private"],
    };
    const scope = resolveLaunchpadScope({
      scopedReport,
      allTabs,
      excludedPanelIds: ["private"],
      settledAiTabTags: { a1: ["主题"], a2: [], p1: ["私有"] },
      topicTagsByTab: { a1: ["主题"], a3: ["其他"], p1: ["私有"] },
    });
    assert.equal(scope.pageCount, 3);
    assert.equal(scope.rawTaggedCount, 1, "raw tag count ignores empty tags and out-of-scope tabs");
    assert.equal(scope.taggedCount, 2, "topic tag count ignores out-of-scope tabs");
    assert.deepEqual(scope.facts, [
      { label: "微簇", value: 2 },
      { label: "有效页", value: 3 },
      { label: "散页", value: 1 },
      { label: "重复页", value: 2 },
    ]);

    const aiPageSource = readSource("src/components/ai/AIPage.tsx");
    const launchpadBlock = aiPageSource.slice(
      aiPageSource.indexOf("const launchpadScope = useMemo("),
      aiPageSource.indexOf("const hasNoProvider")
    );
    assert.match(launchpadBlock, /resolveLaunchpadScope\(/, "AIPage derives launchpad scope via shared helper");
    assert.doesNotMatch(
      launchpadBlock,
      /scopeClusterReport\(/,
      "launchpad scope reuses scopedClusterReport instead of re-scoping the report"
    );
  }

  /* ------------------------------------------------------------------ */
  /* UX(8): live thinking trace follow scroll and timer gating           */
  /* ------------------------------------------------------------------ */
  {
    assert.equal(
      isNearScrollBottom({ scrollHeight: 500, scrollTop: 200, clientHeight: 240 }),
      false,
      "scrolled-up reasoning is not near bottom"
    );
    assert.equal(
      isNearScrollBottom({ scrollHeight: 500, scrollTop: 240, clientHeight: 240 }),
      true,
      "within 40px of bottom counts as near bottom"
    );
    assert.equal(
      isNearScrollBottom({ scrollHeight: 500, scrollTop: 220, clientHeight: 240 }),
      false,
      "exactly 40px away is not auto-followed"
    );
    assert.equal(isThinkingTimerActive(true, true), true);
    assert.equal(isThinkingTimerActive(true, false), false, "collapsed live trace does not tick");
    assert.equal(isThinkingTimerActive(false, true), false);

    const traceSource = readSource("src/components/ai/ThinkingTraceView.tsx");
    assert.match(traceSource, /onScroll=\{handleReasoningScroll\}/, "reasoning pane tracks user scroll position");
    assert.match(traceSource, /followLiveRef\.current/, "auto-scroll respects user scroll intent");
    assert.match(traceSource, /isNearScrollBottom\(/, "auto-scroll uses near-bottom threshold helper");
    assert.match(traceSource, /isThinkingTimerActive\(isLive, expanded\)/, "live timer only runs when expanded");
  }

  console.log("AI services & architect P3 regression tests passed.");
  return true;
}
