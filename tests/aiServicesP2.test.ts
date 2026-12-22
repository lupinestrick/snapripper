import assert from "node:assert/strict";
import type {
  AICallSettings,
  AIConfig,
  AITaggingConfig,
  ClusterCompressionReport,
} from "../src/types/ai";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";
import {
  checkAICallLimits,
  estimateApproxTokens,
  fitSystemPromptToBudget,
  sendAIConversationRequest,
  truncateChatTurns,
} from "../src/services/aiService";
import {
  applySchemeToSnapshot,
  extractGrillRoundFromResponse,
  extractOutlineFromResponse,
  getFallbackSchemes,
  sendArchitectDiagnosisRequest,
  sendArchitectOutlineRequest,
} from "../src/services/aiArchitectEngine";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import { parseRefinePlan } from "../src/services/aiClusterRefineService";
import { runBatchTabTagging } from "../src/services/aiTaggingService";
import { cleanUrlForAI } from "../src/utils/urlHelper";

const baseCallSettings: AICallSettings = {
  preset: "balanced",
  temperature: 0.2,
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

function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function makeTabs(count: number): SideberyTab[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title: `tab ${i + 1}`,
    url: `https://example.test/${i + 1}`,
  }));
}

function makeClusterReport(
  clusters: Array<{
    id: string;
    tabIds: string[];
    reason?: "domain_path" | "tail_misc" | "semantic_topic";
    domains?: string[];
  }>
): ClusterCompressionReport {
  const total = clusters.reduce((sum, c) => sum + c.tabIds.length, 0);
  return {
    totalTabs: total,
    nonExemptCount: total,
    exemptProtectedCount: 0,
    granularity: "balanced",
    compressionRatio: 0,
    emptyPanelNames: [],
    activePanels: [],
    treeDepthDistribution: {},
    clusters: clusters.map((c) => ({
      id: c.id,
      labelHint: c.id,
      tabIds: c.tabIds,
      tabCount: c.tabIds.length,
      domains: c.domains || [`${c.id}.example`],
      sampleTitles: [],
      sourcePanelIds: ["main"],
      sourcePanelNames: ["主面板"],
      cohesionReason: c.reason || "domain_path",
      keywords: [],
    })),
  };
}

export async function runAiServicesP2Tests(): Promise<boolean> {
  const originalFetch = globalThis.fetch;

  // COR(28): streaming usage is reported exactly once per request.
  try {
    const usageCalls: Array<{ promptTokens: number; completionTokens: number }> = [];
    globalThis.fetch = (async () =>
      sseResponse([
        'data: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":0}}}\n\n',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}\n\n',
        'data: {"type":"message_delta","usage":{"input_tokens":10,"output_tokens":25}}\n\n',
        "data: [DONE]\n\n",
      ])) as any;
    const anthropicText = await sendAIConversationRequest(
      { ...openAiConfig, type: "anthropic" },
      "sys",
      [{ role: "user", content: "hi" }],
      { stream: true, onUsage: (u) => usageCalls.push(u) }
    );
    assert.equal(anthropicText, "hi");
    assert.equal(usageCalls.length, 1, "Anthropic streaming reports usage once");
    assert.deepEqual(usageCalls[0], { promptTokens: 10, completionTokens: 25 });

    usageCalls.length = 0;
    globalThis.fetch = (async () =>
      sseResponse([
        'data: {"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":2},"candidates":[{"content":{"parts":[{"text":"a"}]}}]}\n\n',
        'data: {"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":9},"candidates":[{"content":{"parts":[{"text":"b"}]}}]}\n\n',
      ])) as any;
    const geminiText = await sendAIConversationRequest(
      { ...openAiConfig, type: "gemini" },
      "sys",
      [{ role: "user", content: "hi" }],
      { stream: true, onUsage: (u) => usageCalls.push(u) }
    );
    assert.equal(geminiText, "ab");
    assert.equal(usageCalls.length, 1, "Gemini streaming reports usage once");
    assert.deepEqual(usageCalls[0], { promptTokens: 7, completionTokens: 9 });

    usageCalls.length = 0;
    globalThis.fetch = (async () =>
      sseResponse([
        'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":6}}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":4,"completion_tokens":6}}\n\n',
        "data: [DONE]\n\n",
      ])) as any;
    const openAiText = await sendAIConversationRequest(
      openAiConfig,
      "sys",
      [{ role: "user", content: "hi" }],
      { stream: true, onUsage: (u) => usageCalls.push(u) }
    );
    assert.equal(openAiText, "hi");
    assert.equal(usageCalls.length, 1, "OpenAI streaming reports usage once");
    assert.deepEqual(usageCalls[0], { promptTokens: 4, completionTokens: 6 });
  } finally {
    globalThis.fetch = originalFetch;
  }

  // COR(33): cleanUrlForAI removes only tracking params and preserves the rest.
  assert.equal(
    cleanUrlForAI("https://www.youtube.com/watch?v=abc123&utm_source=share&fbclid=xyz"),
    "youtube.com/watch?v=abc123",
    "cleanUrlForAI keeps v while removing tracking params"
  );
  assert.equal(
    cleanUrlForAI("https://example.com/item?id=42&utm_medium=email&gclid=1"),
    "example.com/item?id=42",
    "cleanUrlForAI keeps id while removing tracking params"
  );
  assert.equal(
    cleanUrlForAI("https://example.com/search?q=rust&spm=abc&ref=home"),
    "example.com/search?q=rust",
    "cleanUrlForAI keeps q while removing tracking params"
  );
  assert.equal(
    cleanUrlForAI("https://example.com/docs/guide?utm_campaign=x"),
    "example.com/docs/guide",
    "cleanUrlForAI omits ? when no params remain"
  );

  // COR(41): tagging runner re-checks daily call/token limits before every batch and verification.
  {
    const taggingConfig: AITaggingConfig = {
      enabled: true,
      batchSize: 10,
      maxTagsPerTab: 2,
      vocabulary: ["开发"],
      strictVocabulary: false,
      includeUrls: false,
      skipPinnedAndExempt: true,
    };
    const taggingTabs = makeTabs(20);
    let fetchCalls = 0;
    const progressTags: Array<Record<string, string[]>> = [];
    globalThis.fetch = (async (_input: any, init: any) => {
      fetchCalls++;
      const body = JSON.parse(String(init?.body || "{}"));
      const userText = String(body.messages?.at(-1)?.content || "");
      const ids = Array.from(userText.matchAll(/\[([^\]]+)\]/g))
        .map((m) => m[1])
        .filter((id) => /^\d+$/.test(id));
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify(ids.map((id) => ({ tabId: id, tags: ["开发"] }))),
            },
          },
        ],
        usage: { prompt_tokens: 8, completion_tokens: 5 },
      });
    }) as any;
    try {
      let limitErr: any = null;
      try {
        await runBatchTabTagging(
          taggingTabs,
          { ...openAiConfig, callSettings: { ...baseCallSettings, dailyCallLimit: 1 } },
          taggingConfig,
          { onProgress: (p) => progressTags.push(p.tagsMap) }
        );
      } catch (err: any) {
        limitErr = err;
      }
      assert.ok(limitErr, "batch tagging aborts when dailyCallLimit is reached mid-run");
      assert.equal(fetchCalls, 1, "only one batch request is sent when dailyCallLimit=1");
      assert.ok(
        String(limitErr?.message || "").includes("调用上限"),
        "limit abort carries a clear daily call limit message"
      );
      assert.ok(
        progressTags.some((map) => Object.keys(map).length === 10),
        "completed first batch tags are preserved in progress before aborting"
      );

      fetchCalls = 0;
      let tokenErr: any = null;
      try {
        await runBatchTabTagging(
          taggingTabs,
          { ...openAiConfig, callSettings: { ...baseCallSettings, dailyTokenLimit: 10 } },
          taggingConfig
        );
      } catch (err: any) {
        tokenErr = err;
      }
      assert.ok(tokenErr, "batch tagging aborts when dailyTokenLimit is reached mid-run");
      assert.equal(fetchCalls, 1, "only one batch request is sent when dailyTokenLimit is exceeded");
      assert.ok(String(tokenErr?.message || "").includes("Token"), "token limit abort message mentions Token");

      // Baseline usage already at limit blocks even the first batch.
      fetchCalls = 0;
      let baselineErr: any = null;
      try {
        await runBatchTabTagging(
          taggingTabs,
          { ...openAiConfig, callSettings: { ...baseCallSettings, dailyCallLimit: 2 } },
          taggingConfig,
          {
            getUsageStats: () => ({
              date: todayKey(),
              callsToday: 2,
              totalCalls: 2,
              promptTokensToday: 0,
              completionTokensToday: 0,
            }),
          }
        );
      } catch (err: any) {
        baselineErr = err;
      }
      assert.ok(baselineErr, "existing daily usage from config store counts toward the limit");
      assert.equal(fetchCalls, 0, "no request is sent when baseline usage already reached the limit");
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Verification phase also checks the limit before starting.
    let verifyFetchCalls = 0;
    globalThis.fetch = (async (_input: any, init: any) => {
      verifyFetchCalls++;
      const body = JSON.parse(String(init?.body || "{}"));
      const userText = String(body.messages?.at(-1)?.content || "");
      const ids = Array.from(userText.matchAll(/\[([^\]]+)\]/g))
        .map((m) => m[1])
        .filter((id) => /^\d+$/.test(id));
      return jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify(ids.map((id) => ({ tabId: id, tags: [] }))),
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    }) as any;
    try {
      let verifyErr: any = null;
      try {
        await runBatchTabTagging(
          makeTabs(5),
          { ...openAiConfig, callSettings: { ...baseCallSettings, dailyCallLimit: 1 } },
          { ...taggingConfig, batchSize: 10, verifyLowConfidenceTags: true },
          {
            clusterReport: makeClusterReport([
              { id: "c1", tabIds: ["1", "2", "3", "4", "5"] },
            ]),
          }
        );
      } catch (err: any) {
        verifyErr = err;
      }
      assert.ok(verifyErr, "verification phase aborts when daily limit is already reached");
      assert.equal(verifyFetchCalls, 1, "no verification request is sent after hitting the daily limit");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  // COR(42): diagnosis/outline/refine fall back to readable text or a retry hint without throwing.
  {
    const plainReport = makeClusterReport([{ id: "c1", tabIds: ["1", "2"] }]);
    globalThis.fetch = (async () =>
      jsonResponse({
        choices: [
          { message: { content: "这是一段自然语言的大纲建议，没有 JSON 代码块。" } },
        ],
      })) as any;
    try {
      const outlineParsed = extractOutlineFromResponse("这是一段自然语言的大纲建议，没有 JSON 代码块。");
      assert.equal(outlineParsed.outline, undefined);
      assert.ok(outlineParsed.cleanedText.includes("自然语言"), "outline fallback keeps readable text");

      const outlineResult = await sendArchitectOutlineRequest(
        openAiConfig,
        plainReport,
        "整理一下",
        {}
      );
      assert.ok(outlineResult.text.includes("自然语言"), "outline request degrades to plain text");
      assert.equal(outlineResult.outline, undefined);

      const diagResult = await sendArchitectDiagnosisRequest(openAiConfig, plainReport, {});
      assert.ok(diagResult.text.includes("自然语言"), "diagnosis request degrades to plain text");
      assert.ok(diagResult.grillRound, "diagnosis still returns a grillRound object");

      const grillParsed = extractGrillRoundFromResponse("请告诉我你的整理偏好。", 1);
      assert.ok(grillParsed.cleanedText.includes("整理偏好"), "grill fallback keeps readable text");

      // Empty unparseable reply produces a retry hint instead of a misleading success message.
      globalThis.fetch = (async () =>
        jsonResponse({ choices: [{ message: { content: "" } }] })) as any;
      const emptyOutline = await sendArchitectOutlineRequest(openAiConfig, plainReport, "整理一下", {});
      assert.ok(emptyOutline.text.includes("重试"), "empty unparseable outline reply shows retry hint");
      const emptyDiag = await sendArchitectDiagnosisRequest(openAiConfig, plainReport, {});
      assert.ok(emptyDiag.text.includes("重试"), "empty unparseable diagnosis reply shows retry hint");
    } finally {
      globalThis.fetch = originalFetch;
    }

    const refineReport = clusterSnapshotTabs(
      [
        { id: "a", panelId: "main", parentId: -1, lvl: 0, title: "Tokio", url: "https://tokio.rs" },
        { id: "b", panelId: "main", parentId: -1, lvl: 0, title: "Tokio docs", url: "https://docs.rs/tokio" },
      ],
      {},
      "fine"
    );
    const fallbackPlan = parseRefinePlan("抱歉，我暂时无法输出 JSON 命名结果。", refineReport);
    assert.equal(fallbackPlan.names.size, 0, "non-JSON refine reply yields no names");
    assert.equal(fallbackPlan.merges.length, 0, "non-JSON refine reply yields no merges");
    assert.ok(
      typeof fallbackPlan.notice === "string" && fallbackPlan.notice.includes("重试"),
      "non-JSON refine reply carries a retry notice"
    );
  }

  // COR(43): JSON repair never corrupts string literals.
  {
    const { repairJSONString } = await import("../src/services/aiService");
    const valid = JSON.stringify({
      url: "https://example.com/a//b",
      note: "A//B /* not a comment */ ... 加载中...",
      escaped: 'say "hi" // keep',
      list: [1, 2, 3],
    });
    const repairedValid = repairJSONString(valid);
    assert.deepEqual(
      JSON.parse(repairedValid),
      JSON.parse(valid),
      "repairJSONString preserves valid JSON string literal contents"
    );

    const sloppy = `{
      "url": "https://example.com/a//b", // trailing comment
      "note": "keep /* this */ and ...",
      /* block comment */
      "list": [1, 2,],
    }`;
    const parsedSloppy = JSON.parse(repairJSONString(sloppy));
    assert.equal(parsedSloppy.url, "https://example.com/a//b");
    assert.equal(parsedSloppy.note, "keep /* this */ and ...");
    assert.deepEqual(parsedSloppy.list, [1, 2]);

    const curlyValid = JSON.stringify({ note: "中文 \u201D // keep /* keep */ ..." });
    assert.deepEqual(
      JSON.parse(repairJSONString(curlyValid)),
      JSON.parse(curlyValid),
      "curly quote inside a valid JSON string does not end the string early"
    );
    const commaBeforeComment = `{ "a": [1, 2, // trailing\n], "b": 1, /* x */ }`;
    assert.deepEqual(
      JSON.parse(repairJSONString(commaBeforeComment)),
      { a: [1, 2], b: 1 },
      "trailing comma followed by a comment is still removed"
    );
  }

  // COR(71): reasoning budget retry keeps reasoning off; only low/medium/high downgrade.
  {
    const attemptBodies: any[] = [];
    const makeRetryFetch = () => {
      attemptBodies.length = 0;
      let attempt = 0;
      return (async (_url: any, init: any) => {
        attempt++;
        attemptBodies.push(JSON.parse(String(init?.body || "{}")));
        if (attempt === 1) {
          return jsonResponse(
            { error: { message: "budget on reasoning tokens count toward max_tokens" } },
            400
          );
        }
        return jsonResponse({ choices: [{ message: { content: "ok" } }] });
      }) as any;
    };
    try {
      globalThis.fetch = makeRetryFetch();
      await sendAIConversationRequest(
        { ...openAiConfig, callSettings: { ...baseCallSettings, reasoningEffort: "off" } },
        "sys",
        [{ role: "user", content: "hi" }]
      );
      assert.equal(attemptBodies.length, 2, "reasoning budget error triggers one retry");
      assert.equal(attemptBodies[0].reasoning_effort, "none", "off maps to none on first attempt");
      assert.equal(attemptBodies[1].reasoning_effort, "none", "off stays disabled on retry");

      globalThis.fetch = makeRetryFetch();
      await sendAIConversationRequest(
        { ...openAiConfig, callSettings: { ...baseCallSettings, reasoningEffort: "medium" } },
        "sys",
        [{ role: "user", content: "hi" }]
      );
      assert.equal(attemptBodies[0].reasoning_effort, "medium", "medium sent on first attempt");
      assert.equal(attemptBodies[1].reasoning_effort, "low", "medium downgrades to low on retry");

      globalThis.fetch = makeRetryFetch();
      await sendAIConversationRequest(
        { ...openAiConfig, callSettings: { ...baseCallSettings, reasoningEffort: "high" } },
        "sys",
        [{ role: "user", content: "hi" }]
      );
      assert.equal(attemptBodies[1].reasoning_effort, "low", "high downgrades to low on retry");
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  // COR(72): clustering and scheme application honor user exemption toggles.
  {
    const tabs: SideberyTab[] = [
      { id: "p1", panelId: "main", parentId: -1, lvl: 0, title: "Pinned docs", url: "https://docs.example/a", pinned: true },
      { id: "i1", panelId: "main", parentId: -1, lvl: 0, title: "Firefox Config", url: "about:config" },
      { id: "n1", panelId: "main", parentId: -1, lvl: 0, title: "News", url: "https://news.example/b" },
    ];
    const defaultReport = clusterSnapshotTabs(tabs, {}, "balanced");
    assert.equal(defaultReport.exemptProtectedCount, 2, "default clustering exempts pinned and internal tabs");
    assert.equal(defaultReport.nonExemptCount, 1);
    const allIncludedReport = clusterSnapshotTabs(tabs, {}, "balanced", undefined, undefined, {
      exemptPinned: false,
      exemptInternalPages: false,
    });
    assert.equal(allIncludedReport.exemptProtectedCount, 0, "exemption toggles off include pinned/internal tabs");
    assert.equal(allIncludedReport.nonExemptCount, 3);
    const clusteredIds = new Set(allIncludedReport.clusters.flatMap((c) => c.tabIds));
    assert.ok(
      clusteredIds.has("p1") && clusteredIds.has("i1") && clusteredIds.has("n1"),
      "clustering covers pinned and internal tabs when both exemptions are disabled"
    );

    const snapshot: SideberySnapshot = {
      id: "snap_exempt",
      time: 1,
      panels: { main: { id: "main", name: "主面板" } },
      windows: { "1": { tabs } },
    };
    const scheme = {
      id: "s_exempt",
      name: "Exemption scheme",
      strategy: "test",
      categories: [
        { name: "Docs", matchDomains: ["docs.example"] },
        { name: "Config", matchKeywords: ["config"] },
      ],
    };
    const defaultApplied = applySchemeToSnapshot(snapshot, scheme, { targetMode: "tree" });
    assert.equal(defaultApplied.classificationMap["p1"], undefined, "pinned tab exempt by default");
    assert.equal(defaultApplied.classificationMap["i1"], undefined, "internal tab exempt by default");
    const permissiveApplied = applySchemeToSnapshot(snapshot, scheme, {
      targetMode: "tree",
      exemptPinned: false,
      exemptInternalPages: false,
    });
    assert.equal(permissiveApplied.classificationMap["p1"], "Docs", "pinned tab classified when exemptPinned=false");
    assert.equal(permissiveApplied.classificationMap["i1"], "Config", "internal tab classified when exemptInternalPages=false");
  }

  // PFM(12): CJK-aware token estimation and explicit budgets for system prompt and last input.
  {
    assert.ok(estimateApproxTokens("中文测试内容") >= 6, "CJK text estimates ~1 token per char");
    assert.ok(estimateApproxTokens("中文测试内容") <= 12, "CJK estimate stays reasonable");
    assert.ok(estimateApproxTokens("hello world") <= 5, "Latin text estimates ~0.3 token per char");
    assert.ok(
      estimateApproxTokens("中文中文中文中文") > estimateApproxTokens("abcdabcd") * 2,
      "CJK is estimated much higher than Latin for equal length"
    );

    const smallSystem = "短提示";
    assert.equal(fitSystemPromptToBudget(smallSystem, 8192), smallSystem, "small system prompt is unchanged");
    const hugeSystem = fitSystemPromptToBudget("中".repeat(50000), 8192);
    assert.ok(
      estimateApproxTokens(hugeSystem) <= Math.floor(8192 * 0.3),
      "system prompt is truncated to its explicit budget"
    );

    const hugeInput = "中".repeat(50000);
    const capped = truncateChatTurns(
      [{ role: "user", content: hugeInput }],
      6,
      8192,
      "sys"
    );
    assert.equal(capped.length, 1);
    assert.ok(capped[0].content.length < hugeInput.length, "last user input is capped by a hard limit");
    assert.ok(
      estimateApproxTokens(capped[0].content) <= Math.floor(8192 * 0.5),
      "last user input stays within half of maxContextTokens"
    );

    const historyTurns = [
      { role: "user" as const, content: "历".repeat(20000) },
      { role: "assistant" as const, content: "回".repeat(20000) },
      { role: "user" as const, content: "最后一个问题" },
    ];
    const trimmed = truncateChatTurns(historyTurns, 6, 8192, "系统提示");
    assert.ok(trimmed.length < historyTurns.length, "history is trimmed to fit remaining context budget");
    assert.equal(trimmed[trimmed.length - 1].content, "最后一个问题");

    let capturedBody: any = null;
    globalThis.fetch = (async (_url: any, init: any) => {
      capturedBody = JSON.parse(String(init?.body || "{}"));
      return jsonResponse({ choices: [{ message: { content: "ok" } }] });
    }) as any;
    try {
      await sendAIConversationRequest(
        { ...openAiConfig, callSettings: { ...baseCallSettings, maxContextTokens: 8192 } },
        "系统".repeat(20000),
        [{ role: "user", content: "用户".repeat(30000) }]
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
    const systemContent = String(capturedBody.messages[0].content || "");
    const userContent = String(capturedBody.messages.at(-1).content || "");
    assert.ok(
      estimateApproxTokens(systemContent) <= Math.floor(8192 * 0.3),
      "request system prompt is bounded by the system budget"
    );
    assert.ok(
      estimateApproxTokens(userContent) <= Math.floor(8192 * 0.5),
      "request last user input is bounded by the input budget"
    );
    assert.ok(
      estimateApproxTokens(systemContent) + estimateApproxTokens(userContent) <= 8192,
      "system prompt and turns together stay within maxContextTokens"
    );
  }

  // UX(3): fallback scheme copy stays neutral and does not imply cleanup/shutdown.
  {
    const report = makeClusterReport([
      { id: "c1", tabIds: ["1", "2"], reason: "domain_path", domains: ["github.com"] },
      { id: "c_tail", tabIds: ["3"], reason: "tail_misc", domains: ["misc.example"] },
    ]);
    const schemes = getFallbackSchemes([], report, "balanced");
    const texts = schemes.flatMap((s) => [
      s.name,
      s.strategy || "",
      ...(s.tags || []),
      ...(s.pros || []),
      ...(s.cons || []),
      ...s.categories.flatMap((c) => [c.name, c.description || ""]),
    ]);
    for (const forbidden of ["断舍离", "待清", "待关闭", "待筛选", "释放内存", "清理", "关闭"]) {
      assert.ok(
        !texts.some((t) => t.includes(forbidden)),
        `fallback scheme copy must not imply cleanup/shutdown (found "${forbidden}")`
      );
    }
  }

  // Existing checkAICallLimits sanity (kept to guard the shared helper used by tagging).
  assert.equal(checkAICallLimits({ ...baseCallSettings, dailyCallLimit: 1 }, {
    date: todayKey(),
    callsToday: 1,
    totalCalls: 1,
    promptTokensToday: 0,
    completionTokensToday: 0,
  }).ok, false);

  console.log("AI services & architect engine P2 regression tests passed.");
  return true;
}
