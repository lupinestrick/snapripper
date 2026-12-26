import assert from "node:assert/strict";
import {
  AI_EVIDENCE_POLICY,
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_PROPORTION_ANALYSIS_PROMPT,
  DEFAULT_RULES_GENERATOR_PROMPT,
  DEFAULT_AI_ARCHITECT_PROMPT,
  DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT,
  DEFAULT_ARCHITECT_OUTLINE_PROMPT,
  DEFAULT_ARCHITECT_REFINEMENT_PROMPT,
  DEFAULT_CLUSTER_REFINE_PROMPT,
  DEFAULT_TAB_TAGGING_PROMPT,
} from "../src/constants/aiPrompts";
import {
  buildContextAwarePromptHints,
  buildSchemeFollowUpChips,
  buildSchemeStateDigest,
  normalizeSchemes,
  sendArchitectChatRequest,
  sendArchitectDiagnosisRequest,
  splitClusterWithAI,
} from "../src/services/aiArchitectEngine";
import {
  checkAICallLimits,
  generateRulesFromCategories,
  resolveCallSettings,
  sendAIConversationRequest,
} from "../src/services/aiService";
import {
  buildTabTaggingPrompt,
  parseTaggingBatchResponseDetailed,
  runBatchTabTagging,
} from "../src/services/aiTaggingService";
import type { AIConfig, AITaggingConfig, ClusterCompressionReport, ReorganizationScheme } from "../src/types/ai";
import type { SideberyTab } from "../src/types/sidebery";

const config: AIConfig = {
  provider: "custom", type: "openai", baseURL: "https://example.test/v1", apiKey: "test", model: "test-model",
};
const report: ClusterCompressionReport = {
  totalTabs: 5, nonExemptCount: 5, exemptProtectedCount: 0, granularity: "balanced",
  compressionRatio: 80, emptyPanelNames: [], activePanels: [], treeDepthDistribution: {},
  clusters: ["c1", "c2", "c3", "c4"].map((id, i) => ({
    id, labelHint: id, tabIds: i === 0 ? ["1", "2"] : [String(i + 2)], tabCount: i === 0 ? 2 : 1,
    domains: ["example.test"], sampleTitles: ["页面主题"], sourcePanelIds: ["main"],
    sourcePanelNames: ["主面板"], cohesionReason: "domain_path", keywords: [], aiTags: ["待读"],
  })),
};
const scheme: ReorganizationScheme = {
  id: "s1", name: "保留方案", strategy: "按主题整理", tags: ["保守"], granularity: "fine",
  targetMode: "panel", pros: ["少改动"], cons: ["仍需确认"],
  excludedClusterIds: ["c2"], excludedTabIds: ["4"],
  categories: [{ name: "文档", description: "现有文档", clusterIds: ["c1"],
    matchDomains: ["example.test"], matchKeywords: ["docs"], targetPanelId: "docs",
    targetPanelName: "文档面板", color: "#123456", createGroup: false, estimatedCount: 2 }],
};

export async function runAiPromptPolicyTests() {
  assert.equal(typeof AI_EVIDENCE_POLICY, "string", "共享证据边界必须存在");
  for (const prompt of [DEFAULT_PROPORTION_ANALYSIS_PROMPT, DEFAULT_RULES_GENERATOR_PROMPT,
    DEFAULT_AI_ARCHITECT_PROMPT, DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT, DEFAULT_ARCHITECT_OUTLINE_PROMPT,
    DEFAULT_ARCHITECT_REFINEMENT_PROMPT, DEFAULT_CLUSTER_REFINE_PROMPT, DEFAULT_TAB_TAGGING_PROMPT]) {
    assert.ok(prompt.includes(AI_EVIDENCE_POLICY), "所有默认提示词共享证据边界");
  }
  assert.equal(BUILTIN_PROMPT_PRESETS.length, 3, "内置扩展预设应包含 3 套互补策略");
  for (const preset of BUILTIN_PROMPT_PRESETS) {
    assert.ok(preset.prompts.architectOutlinePrompt, `${preset.id} 缺少 architectOutlinePrompt`);
    assert.ok(preset.prompts.clusterRefinePrompt, `${preset.id} 缺少 clusterRefinePrompt`);
    assert.ok(preset.prompts.tabTaggingPrompt, `${preset.id} 缺少 tabTaggingPrompt`);
    for (const [slot, prompt] of Object.entries(preset.prompts)) {
      assert.ok(prompt.includes(AI_EVIDENCE_POLICY), `${preset.id}.${slot} 必须包含共享证据边界`);
    }
    const outlineJsonMatch = preset.prompts.architectOutlinePrompt?.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(outlineJsonMatch && Array.isArray(JSON.parse(outlineJsonMatch[1]).categories), `${preset.id} 大纲提示词必须包含合法 categories 示例`);
    const diagJsonMatch = preset.prompts.architectDiagnosisPrompt?.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(diagJsonMatch, `${preset.id} 诊断提示词必须包含完整的 JSON 示例块`);
    const diagExample = JSON.parse(diagJsonMatch[1]);
    assert.ok(Array.isArray(diagExample.questions) && diagExample.questions.length === 3, `${preset.id} 诊断示例须包含 Q1/Q2/Q3 多题`);
    assert.ok(Array.isArray(diagExample.suggestedSkeleton) && diagExample.suggestedSkeleton.length > 0, `${preset.id} 诊断示例须包含 suggestedSkeleton`);
    const rulesJsonMatch = preset.prompts.rulesGeneratorPrompt.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(rulesJsonMatch && Array.isArray(JSON.parse(rulesJsonMatch[1])), `${preset.id} 规则提示词必须包含合法 JSON 数组示例`);
    const archJsonMatch = preset.prompts.architectPrompt?.match(/```json\r?\n([\s\S]*?)\r?\n```/);
    assert.ok(archJsonMatch && Array.isArray(JSON.parse(archJsonMatch[1])), `${preset.id} 架构师提示词必须包含合法 JSON 数组示例`);
    assert.ok(preset.prompts.architectRefinementPrompt?.includes("excludedTabIds"), `${preset.id} 微调提示词必须保护 excludedTabIds`);
    assert.ok(preset.prompts.architectRefinementPrompt?.includes("matchDomains"), `${preset.id} 微调提示词必须保留既有分类元数据`);
  }
  assert.ok(DEFAULT_PROPORTION_ANALYSIS_PROMPT.includes("软偏好"));
  assert.ok(!DEFAULT_PROPORTION_ANALYSIS_PROMPT.includes("从「消费状态与整理动作」视角"));

  const taggingConfig: AITaggingConfig = { enabled: true, batchSize: 80, maxTagsPerTab: 2,
    vocabulary: ["待读"], strictVocabulary: true, includeUrls: true, skipPinnedAndExempt: true };
  const tagging = buildTabTaggingPrompt([{ id: "1", panelId: "main", parentId: -1, url: "https://example.test", title: "文档" }], taggingConfig, taggingConfig.vocabulary);
  assert.ok(tagging.systemPrompt.includes(AI_EVIDENCE_POLICY));
  assert.ok(tagging.systemPrompt.includes("tags: []"), "无证据时可返回空标签");

  const [digest] = JSON.parse(buildSchemeStateDigest([scheme], report));
  for (const key of ["strategy", "tags", "granularity", "pros", "cons", "excludedClusterIds", "excludedTabIds"] as const) {
    assert.deepEqual(digest[key], scheme[key], "微调状态保留方案元数据: " + key);
  }
  assert.deepEqual(digest.categories, scheme.categories, "微调状态保留完整分类元数据");
  assert.deepEqual(digest.unassignedClusterIds, ["c4"], "排除簇及全部标签被排除的簇不算未分配");
  const normalized = normalizeSchemes([scheme])[0];
  assert.equal(normalized.categories[0].estimatedCount, 2);
  for (const value of [-1, "2", NaN, Infinity]) {
    assert.equal(normalizeSchemes([{ ...scheme, categories: [{ name: "A", estimatedCount: value }] }])[0].categories[0].estimatedCount, undefined);
  }
  const closedReport = { ...report, clusters: report.clusters.slice(0, 3) };
  assert.ok(!buildSchemeFollowUpChips(scheme, closedReport).some(c => c.label.includes("未分配")), "显式排除不触发补全建议");
  assert.ok(buildSchemeFollowUpChips(scheme, report).some(c => c.label.includes("未分配")));
  const hints = buildContextAwarePromptHints({ ...report, activePanels: Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: "面板", count: 1, pct: "20%" })) });
  assert.ok(!hints.includes("优先评估跨面板主题归并"));
  assert.ok(!hints.includes("可结合消费状态"));

  const originalFetch = globalThis.fetch;
  const requests: Record<string, any>[] = [];
  let responseText = "[]";
  let rejectSystemOnce = false;
  globalThis.fetch = async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)));
    if (rejectSystemOnce) {
      rejectSystemOnce = false;
      return new Response(JSON.stringify({ error: { message: "system role is not supported" } }), { status: 400 });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: responseText } }], content: [{ type: "text", text: responseText }],
      candidates: [{ content: { parts: [{ text: responseText }] } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const lastSystem = () => requests[requests.length - 1].messages[0].content as string;
  try {
    for (const protocol of ["openai", "anthropic", "gemini"] as const) {
      await sendAIConversationRequest({ ...config, type: protocol }, "自定义提示词", [{ role: "user", content: "分析页面" }]);
      const body = requests[requests.length - 1];
      const system = protocol === "anthropic" ? body.system : protocol === "gemini" ? body.systemInstruction.parts[0].text : body.messages[0].content;
      assert.ok(system.includes("自定义提示词") && system.includes(AI_EVIDENCE_POLICY), protocol + " 请求附加公共证据边界");
    }
    await sendAIConversationRequest({ ...config, model: "o1-mini" }, "自定义提示词", [{ role: "user", content: "分析页面" }]);
    assert.ok(lastSystem().includes(AI_EVIDENCE_POLICY), "无 system 消息的推理模型也附加边界");
    await sendAIConversationRequest(config, AI_EVIDENCE_POLICY, [{ role: "user", content: "分析页面" }]);
    assert.equal(lastSystem().split(AI_EVIDENCE_POLICY).length - 1, 1, "避免重复附加同一公共边界");

    const requestsBeforeRetry = requests.length;
    rejectSystemOnce = true;
    await sendAIConversationRequest(config, "自定义兼容提示词", [{ role: "user", content: "保留用户请求" }]);
    assert.equal(requests.length, requestsBeforeRetry + 2, "不支持 system 角色时只降级重试一次");
    assert.equal(requests[requests.length - 1].messages[0].role, "user");
    for (const text of [AI_EVIDENCE_POLICY, "自定义兼容提示词", "保留用户请求"]) {
      assert.ok(lastSystem().includes(text), "兼容性降级请求保留提示词、证据边界和用户输入");
    }

    responseText = JSON.stringify([scheme]);
    await sendArchitectChatRequest(config, [{ role: "user", content: "只重命名文档分类" }], report, undefined, {
      mode: "refine", activeSchemes: [scheme], categoryBudget: "compact",
    });
    assert.ok(!lastSystem().includes("【分类数量偏好】"), "微调不注入全局分类数量偏好");
    assert.ok(lastSystem().includes('"estimatedCount": 2') && lastSystem().includes('"excludedTabIds"'));
    for (const categoryBudget of ["compact", "detailed"] as const) {
      await sendArchitectChatRequest(config, [{ role: "user", content: "生成方案" }], report, undefined, { categoryBudget });
      assert.ok(lastSystem().includes("软偏好"), "分类数量不是硬性要求");
    }
    const stateBeforeRefinement = JSON.stringify(scheme);
    for (const categoryBudget of ["compact", "detailed"] as const) {
      await sendArchitectChatRequest(config, [{ role: "user", content: "只改分类名" }], report, undefined, {
        mode: "refine", activeSchemes: [scheme], categoryBudget, customRefinementPrompt: "自定义微调",
      });
      assert.ok(lastSystem().includes("自定义微调") && lastSystem().includes(AI_EVIDENCE_POLICY));
      assert.ok(!lastSystem().includes("【分类数量偏好】"), "自定义微调也不注入数量偏好");
    }
    assert.equal(JSON.stringify(scheme), stateBeforeRefinement, "构造微调请求不修改原方案");

    responseText = "[]";
    await sendArchitectDiagnosisRequest(config, report, { customSystemPrompt: "自定义诊断" });
    assert.ok(lastSystem().includes("自定义诊断") && lastSystem().includes(AI_EVIDENCE_POLICY));

    const tabs = [{ id: "1", title: "文档", url: "https://example.test/docs" }, { id: "2", title: "其他页面", url: "https://other.test" }];
    assert.deepEqual(await splitClusterWithAI(config, report.clusters[0], tabs, ["首个分类"]), [], "空拆分响应不替换原簇");
    assert.ok(lastSystem().includes("[]"), "提示词允许不拆分");
    responseText = JSON.stringify([{ tabIds: ["unknown"] }, { labelHint: "文档", tabIds: ["1", "unknown"] }]);
    const split = await splitClusterWithAI(config, report.clusters[0], tabs, ["首个分类"]);
    assert.equal(split.length, 2);
    assert.equal(new Set(split.map(item => item.cluster.id)).size, 2, "跳过无效提案后余簇也必须有唯一 ID");
    assert.deepEqual(split.flatMap(s => s.cluster.tabIds).sort(), ["1", "2"], "拆分不丢失标签、不引入未知 ID");
    assert.ok(split.every(s => s.targetCategory === "未分类"), "缺失目标和剩余标签不塞进首个分类");
    responseText = JSON.stringify([{ labelHint: "文档", targetCategory: "文档", tabIds: ["1", "2"] }]);
    assert.equal((await splitClusterWithAI(config, report.clusters[0], tabs, ["首个分类"]))[0].targetCategory, "文档");

    responseText = JSON.stringify([{ labelHint: "未知", tabIds: ["unknown"] }]);
    assert.deepEqual(await splitClusterWithAI(config, report.clusters[0], tabs, ["首个分类"]), [], "全为未知 ID 的拆分不替换原簇");
    responseText = JSON.stringify([
      { labelHint: "文档", targetCategory: "文档", tabIds: ["1", "1", "unknown"] },
      { labelHint: "其他", targetCategory: "其他", tabIds: ["1", "2", "2"] },
    ]);
    const deduplicatedSplit = await splitClusterWithAI(config, report.clusters[0], tabs, ["首个分类"]);
    assert.deepEqual(deduplicatedSplit.flatMap(s => s.cluster.tabIds).sort(), ["1", "2"], "拆分结果在同一子簇及跨子簇中均不得重复计入标签");
    assert.ok(deduplicatedSplit.every(s => s.cluster.tabCount === 1), "拆分计数以唯一标签为准");

    const categories = [{ id: "docs", name: "文档", description: "文档主题", matchCount: 5, ratio: 100, keywords: ["docs"], color: "#123456" }];
    for (const response of [[], { rules: [] }]) {
      responseText = JSON.stringify(response);
      assert.deepEqual(await generateRulesFromCategories(categories, config), [], "合法空规则不触发合成兜底");
    }
    assert.ok(!requests[requests.length - 1].messages[1].content.includes("5-10"), "不强迫编造域名和关键词");
    responseText = JSON.stringify([{ name: "文档", matchDomain: "example.test", matchKeyword: "docs" }]);
    assert.equal((await generateRulesFromCategories(categories, config))[0].matchDomain, "example.test");
    responseText = "{}";
    const fallback = await generateRulesFromCategories(categories, config);
    assert.equal(fallback.length, 1, "无效结构保留既有本地兜底");
    assert.equal(fallback[0].matchKeyword, "docs");
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Tagging: batch coverage, failure accounting and cancel propagation.
  const taggingRunConfig: AITaggingConfig = {
    enabled: true,
    batchSize: 10,
    maxTagsPerTab: 2,
    vocabulary: ["开发", "待读"],
    strictVocabulary: false,
    includeUrls: false,
    skipPinnedAndExempt: true,
  };
  const validIds = new Set(["1", "2"]);
  const objectKeyed = parseTaggingBatchResponseDetailed(
    JSON.stringify({ "1": ["开发"], "2": ["待读"] }),
    validIds,
    taggingRunConfig
  );
  assert.ok(
    objectKeyed.coveredTabIds.size === 2 &&
      objectKeyed.tags["1"]?.[0] === "开发",
    "object-keyed tagging response is accepted"
  );
  const snakeCase = parseTaggingBatchResponseDetailed(
    JSON.stringify([{ tab_id: "1", tags: ["开发", null, 3] }]),
    validIds,
    taggingRunConfig
  );
  assert.ok(
    snakeCase.coveredTabIds.has("1") &&
      snakeCase.tags["1"]?.length === 1 &&
      snakeCase.tags["1"][0] === "开发",
    "snake_case tab_id and non-string tags are handled"
  );

  const makeTabs = (count: number): SideberyTab[] =>
    Array.from({ length: count }, (_, i) => ({
      id: String(i + 1),
      panelId: "main",
      parentId: -1,
      lvl: 0,
      title: `tab ${i + 1}`,
      url: `https://example.test/${i + 1}`,
    }));
  const taggingTabs = makeTabs(20);
  let scenario: "full" | "partial" | "empty" | "abort" = "full";
  let taggingCall = 0;
  let abortController: AbortController | null = null;
  const taggingFetch = async (_input: any, init: any) => {
    taggingCall++;
    const body = JSON.parse(String(init?.body || "{}"));
    const userText = body.messages?.at(-1)?.content || "";
    const ids = Array.from(userText.matchAll(/\[([^\]]+)\]/g))
      .map((m) => m[1])
      .filter((id) => /^\d+$/.test(id));
    if (scenario === "abort") {
      abortController?.abort();
      throw new DOMException("Aborted", "AbortError");
    }
    const responseIds =
      scenario === "full"
        ? ids
        : scenario === "partial"
          ? taggingCall === 1
            ? ids
            : ids.slice(0, 5)
          : scenario === "empty"
            ? taggingCall === 1
              ? ids
              : []
            : [];
    const content = JSON.stringify(
      responseIds.map((id) => ({ tabId: id, tags: ["开发"] }))
    );
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
  const taggingFetchOriginal = globalThis.fetch;
  globalThis.fetch = taggingFetch as any;
  try {
    scenario = "full";
    taggingCall = 0;
    const full = await runBatchTabTagging(taggingTabs, config, taggingRunConfig);
    assert.ok(
      full.completedTabs === 20 &&
        full.failedBatches === 0 &&
        full.uncoveredTabs === 0 &&
        full.taggedCount === 20,
      "full tagging run reports every tab as completed"
    );

    scenario = "partial";
    taggingCall = 0;
    const partial = await runBatchTabTagging(taggingTabs, config, taggingRunConfig);
    assert.ok(
      partial.completedTabs === 15 &&
        partial.uncoveredTabs === 5 &&
        partial.failedBatches === 0,
      "partial batches are reported as uncovered, not failed"
    );

    scenario = "empty";
    taggingCall = 0;
    const failed = await runBatchTabTagging(taggingTabs, config, taggingRunConfig);
    assert.ok(
      failed.completedTabs === 10 &&
        failed.failedBatches === 1 &&
        failed.failedTabs === 10,
      "a batch with no returned tab ids is counted as failed, not completed"
    );

    scenario = "abort";
    taggingCall = 0;
    abortController = new AbortController();
    let aborted = false;
    try {
      await runBatchTabTagging(taggingTabs, config, taggingRunConfig, {
        signal: abortController.signal,
      });
    } catch (err: any) {
      aborted = err?.name === "AbortError";
    }
    assert.ok(aborted, "user abort propagates as AbortError from batch tagging");
  } finally {
    globalThis.fetch = taggingFetchOriginal;
  }

  // Call parameters & guardrails: lightweight batch downgrade, dailyTokenLimit, and 429 backoff.
  const deepConfig: AIConfig = {
    ...config,
    callSettings: {
      preset: "deep",
      temperature: 0.35,
      maxTokens: 16384,
      maxContextTokens: 131072,
      reasoningEffort: "high",
      timeoutSeconds: 120,
      maxHistoryTurns: 12,
      minIntervalSeconds: 0,
      dailyCallLimit: 0,
      dailyTokenLimit: 5000,
      lightweightBatchMode: true,
    },
  };
  const heavyResolved = resolveCallSettings(deepConfig, "heavy");
  const lightResolved = resolveCallSettings(deepConfig, "light");
  const optOutResolved = resolveCallSettings(
    { ...deepConfig, callSettings: { ...deepConfig.callSettings!, lightweightBatchMode: false } },
    "light"
  );
  assert.ok(
    heavyResolved.reasoningEffort === "high" &&
      heavyResolved.temperature === 0.35 &&
      lightResolved.reasoningEffort === "low" &&
      lightResolved.temperature === 0.1 &&
      lightResolved.maxHistoryTurns === 0 &&
      optOutResolved.reasoningEffort === "high",
    "resolveCallSettings applies lightweight overrides for batch tasks unless opted out"
  );

  const now = new Date(2026, 11, 18, 10, 0, 0).getTime();
  const todayStr = "2026-12-18";
  const overTokenLimit = checkAICallLimits(
    deepConfig.callSettings!,
    { date: todayStr, callsToday: 1, totalCalls: 1, promptTokensToday: 3000, completionTokensToday: 2500 },
    now
  );
  const newDayOk = checkAICallLimits(
    deepConfig.callSettings!,
    { date: "2026-12-17", callsToday: 99, totalCalls: 99, promptTokensToday: 99999, completionTokensToday: 0 },
    now
  );
  assert.ok(
    !overTokenLimit.ok &&
      overTokenLimit.reason?.includes("Token") &&
      newDayOk.ok,
    "checkAICallLimits enforces dailyTokenLimit per local day"
  );

  let backoffAttempt = 0;
  let capturedLightBody: any = null;
  const origFetchRetry = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    backoffAttempt += 1;
    capturedLightBody = JSON.parse(String(init?.body || "{}"));
    if (backoffAttempt === 1) {
      return new Response(JSON.stringify({ error: { message: "rate limit" } }), {
        status: 429,
        headers: { "Retry-After": "1", "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as any;
  try {
    const recovered = await sendAIConversationRequest(deepConfig, "sys", [{ role: "user", content: "hi" }], {
      taskKind: "light",
    });
    assert.equal(recovered, "ok", "429 transient error automatically retries and recovers");
    assert.equal(backoffAttempt, 2);
    assert.equal(capturedLightBody?.reasoning_effort, "low", "light task request uses downgraded reasoning_effort");
    assert.equal(capturedLightBody?.temperature, 0.1, "light task request uses downgraded temperature");
  } finally {
    globalThis.fetch = origFetchRetry;
  }

  // 422 generic parameter rejection retries with minimal { model, messages }
  let compatAttempts = 0;
  let secondCompatBody: any = null;
  globalThis.fetch = (async (_url: any, init: any) => {
    compatAttempts += 1;
    const parsedBody = JSON.parse(String(init?.body || "{}"));
    if (compatAttempts === 1) {
      return new Response(JSON.stringify({ error: { message: "extra inputs are not permitted" } }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      });
    }
    secondCompatBody = parsedBody;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "compat-ok" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as any;
  try {
    const recovered = await sendAIConversationRequest(deepConfig, "sys", [{ role: "user", content: "hi" }]);
    assert.equal(recovered, "compat-ok", "422 unknown-parameter error retries with minimal body");
    assert.equal(compatAttempts, 2);
    assert.equal(secondCompatBody?.temperature, undefined, "minimal retry strips temperature");
    assert.equal(secondCompatBody?.reasoning_effort, undefined, "minimal retry strips reasoning_effort");
  } finally {
    globalThis.fetch = origFetchRetry;
  }

  // stream: true rejected -> retries with stream: false
  let streamAttempts = 0;
  let secondStreamBody: any = null;
  globalThis.fetch = (async (_url: any, init: any) => {
    streamAttempts += 1;
    const parsedBody = JSON.parse(String(init?.body || "{}"));
    if (streamAttempts === 1) {
      return new Response(JSON.stringify({ error: { message: "streaming is not supported for this model" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    secondStreamBody = parsedBody;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "non-stream-ok" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as any;
  try {
    const recovered = await sendAIConversationRequest(deepConfig, "sys", [{ role: "user", content: "hi" }], {
      stream: true,
    });
    assert.equal(recovered, "non-stream-ok", "stream failure falls back to non-streaming request");
    assert.equal(streamAttempts, 2);
    assert.equal(secondStreamBody?.stream, undefined, "fallback request omits stream flag");
  } finally {
    globalThis.fetch = origFetchRetry;
  }

  // Final error includes endpoint URL for third-party gateway debugging
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: "bad gateway" } }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    })) as any;
  try {
    let thrownMsg = "";
    try {
      await sendAIConversationRequest(
        { ...deepConfig, baseURL: "https://relay.example.test/v1" },
        "sys",
        [{ role: "user", content: "hi" }]
      );
    } catch (err: any) {
      thrownMsg = String(err?.message || "");
    }
    assert.ok(
      thrownMsg.includes("https://relay.example.test/v1/chat/completions"),
      "thrown error message includes resolved endpoint URL"
    );
  } finally {
    globalThis.fetch = origFetchRetry;
  }

  console.log("AI prompt policy, protocol boundaries, refinement metadata and conservative fallback tests passed.");
}
