import assert from "node:assert/strict";
import type { AIConfig, CategorySkeletonPreset, ProportionReport } from "../src/types/ai";
import type { SideberyTab } from "../src/types/sidebery";
import type { ClusterReport } from "../src/services/overviewAnalyticsCache";
import { analyzeTabProportions } from "../src/services/aiService";
import {
  buildCategoryMergedSearch,
  buildOverviewAnalysisTabsDigest,
  buildOverviewStructureSummary,
  buildSkeletonPresetFromProportionReport,
  buildTabSearchIndex,
  extractMentionedDomains,
  isProportionReportStale,
  normalizeCategoryKeywords,
  pickBestCategoryKeyword,
  resolveCategoryKeywordMatches,
} from "../src/services/overviewAiAnalysis";

const SAMPLE_TABS: SideberyTab[] = [
  {
    id: 1,
    parentId: -1,
    title: "Rust Docs | contact@alice.dev",
    url: "https://doc.rust-lang.org/book/ch01.html?token=supersecret",
    panelId: "dev",
    pinned: false,
  },
  {
    id: 2,
    parentId: -1,
    title: "Sidebery Issue #42",
    url: "https://github.com/mbnuqw/sidebery/issues/42?session=xyz",
    panelId: "dev",
    pinned: false,
  },
  {
    id: 3,
    parentId: -1,
    title: "Pinned Home",
    url: "https://example.com/pinned",
    panelId: "main",
    pinned: true,
  },
];

const SAMPLE_CLUSTER_REPORT: ClusterReport = {
  totalTabs: 3,
  nonExemptCount: 2,
  exemptProtectedCount: 1,
  granularity: "balanced",
  emptyPanelNames: [],
  activePanels: [{ id: "dev", name: "开发", count: 2, pct: "100%" }],
  compressionRatio: 50,
  treeDepthDistribution: { 0: 3 },
  clusters: [
    {
      id: "c1",
      labelHint: "Rust & GitHub | bob@example.org",
      tabIds: ["1", "2"],
      tabCount: 2,
      domains: ["doc.rust-lang.org", "github.com"],
      sampleTitles: ["Rust Docs"],
      sourcePanelIds: ["dev"],
      sourcePanelNames: ["开发"],
      cohesionReason: "domain_path",
      keywords: ["rust", "sidebery"],
    },
  ],
};

const TEST_AI_CONFIG: AIConfig = {
  provider: "custom",
  type: "openai",
  apiKey: "test-key",
  baseURL: "https://mock.invalid/v1",
  model: "mock-model",
  customProviders: [
    {
      id: "custom",
      name: "Mock",
      type: "openai",
      baseUrl: "https://mock.invalid/v1",
      model: "mock-model",
    },
  ],
};

export async function runOverviewAiAnalysisTests(): Promise<boolean> {
  console.log("▶ Running Overview AI Analysis Tests...");

  // 1. Structure summary omits URLs and masks emails when redact is enabled
  const structure = buildOverviewStructureSummary(
    {
      totalTabs: 3,
      organizableCount: 2,
      pinnedCount: 1,
      exemptCount: 1,
      groupCount: 0,
      duplicateTabCount: 1,
      emptyPanelCount: 1,
      panelRows: [{ id: "dev", name: "开发 bob@test.io", count: 2, pct: 67 }],
      containerRows: [{ id: "firefox-default", name: "默认容器", count: 3, pct: 100 }],
      ruleCount: 4,
      ruleMatchedTotal: 1,
      ruleEligibleCount: 2,
      ruleCoveragePct: 50,
      unmatchedRuleCount: 1,
      taggedTabCount: 1,
      clusterReport: SAMPLE_CLUSTER_REPORT,
    },
    true
  );
  assert.ok(structure.includes("非组豁免 1（含固定 1）"), "avoids double-counting pinned tabs in summary");
  assert.ok(structure.includes("规则覆盖：现有规则 4 条"), "includes rule coverage");
  assert.ok(structure.includes("重复 URL 标签 1"), "includes duplicate count");
  assert.ok(structure.includes("空面板 1"), "includes empty panel count");
  assert.ok(!structure.includes("bob@test.io"), "masks email in panel names");
  assert.ok(!structure.includes("supersecret"), "never includes raw URL query tokens");

  // 2. Aggregated digest omits raw per-tab URLs and masks emails in titles & cluster labels
  const digest = buildOverviewAnalysisTabsDigest(SAMPLE_TABS, SAMPLE_CLUSTER_REPORT, true);
  assert.ok(!digest.includes("https://"), "digest never emits raw per-tab URLs");
  assert.ok(!digest.includes("supersecret"), "digest never emits query secrets");
  assert.ok(!digest.includes("contact@alice.dev"), "digest masks email in sample titles");
  assert.ok(!digest.includes("bob@example.org"), "digest masks email in cluster labels");
  const parsedDigest = JSON.parse(digest);
  assert.equal(parsedDigest.totalAnalyzed, 2, "excludes pinned/exempt tabs");
  assert.equal(parsedDigest.microClusters.length, 1, "includes micro-cluster summary");

  // 3. Staleness detection checks fingerprint and non-exempt count
  const baseReport: ProportionReport = {
    totalAnalyzed: 2,
    excludedCount: 1,
    categories: [{ id: "c1", name: "开发", color: "#3b82f6", ratio: 100, description: "", matchCount: 0 }],
    snapshotFingerprint: "fp_a",
    generatedAt: 1000,
  };
  assert.equal(isProportionReportStale(baseReport, "fp_a", 2), false);
  assert.equal(isProportionReportStale(baseReport, "fp_b", 2), true, "flags fingerprint mismatch");
  assert.equal(isProportionReportStale(baseReport, "fp_a", 3), true, "flags analyzed count mismatch");
  assert.equal(isProportionReportStale({ ...baseReport, snapshotFingerprint: undefined }, "fp_b", 2), false, "legacy report without fingerprint matches by count");
  assert.equal(isProportionReportStale(null, "fp_a", 2), false);

  // 4. Skeleton preset conversion disambiguates colliding names and preserves keywords
  const existingPresets: CategorySkeletonPreset[] = [
    { id: "p1", name: "快照 AI 分析骨架", categories: [] },
  ];
  const preset = buildSkeletonPresetFromProportionReport(
    {
      ...baseReport,
      categories: [
        {
          id: "c1",
          name: "🛠 开发文档",
          color: "#3b82f6",
          ratio: 100,
          description: "Rust 与 GitHub 页面",
          keywords: ["Rust", "rust", "GitHub", "k4", "k5", "k6"],
          matchCount: 0,
        },
      ],
    },
    existingPresets
  );
  assert.equal(preset.name, "快照 AI 分析骨架 (2)", "disambiguates colliding preset names");
  assert.deepEqual(preset.categories[0].keywords, ["rust", "github", "k4", "k5", "k6"], "dedupes, lowercases, and caps keywords at 5");
  assert.deepEqual(
    normalizeCategoryKeywords([" Rust ", "", "rust", "GitHub"]),
    ["Rust", "GitHub"],
    "normalizeCategoryKeywords trims, removes blanks, and dedupes case-insensitively while preserving display casing"
  );

  // 4b. Keyword hit verification & domain boundary fallback from description
  assert.deepEqual(
    extractMentionedDomains(
      "来自 example.com、sub.github.com、x.com 和 other file: 的文档",
      ["x.com", "example.com", "github.com", "other", "file:"]
    ),
    ["x.com", "example.com"],
    "domain boundary keeps standalone x.com, blocks sub.github.com→github.com, and filters ignored/protocol tokens"
  );
  const searchIdx = buildTabSearchIndex(SAMPLE_TABS);
  const matches = resolveCategoryKeywordMatches(
    {
      description: "包含 github.com 议题页与抽象说明",
      keywords: ["抽象概念词", "Rust"],
    },
    searchIdx
  );
  assert.deepEqual(
    matches,
    [
      { keyword: "github.com", hits: 1 },
      { keyword: "抽象概念词", hits: 0 },
      { keyword: "Rust", hits: 1 },
    ],
    "merges description-mentioned real domains with keywords and counts live hits"
  );
  assert.deepEqual(
    pickBestCategoryKeyword([
      { keyword: "抽象概念词", hits: 0 },
      { keyword: "github.com", hits: 1 },
      { keyword: "doc.rust-lang.org", hits: 1 },
    ]),
    { keyword: "github.com", hits: 1 },
    "skips 0-hit terms and preserves first tie"
  );
  assert.equal(pickBestCategoryKeyword([{ keyword: "无命中", hits: 0 }]), null);

  // Merged category search computes union hits without double-counting overlapping terms
  const merged = buildCategoryMergedSearch(
    [
      { keyword: "github.com", hits: 1 },
      { keyword: "Rust", hits: 1 },
      { keyword: "抽象概念词", hits: 0 },
    ],
    searchIdx
  );
  assert.deepEqual(
    merged,
    { query: "/Rust|github\\.com/i", hits: 2 },
    "merges valid terms into regex OR query and counts unique tab hits"
  );
  assert.equal(buildCategoryMergedSearch([{ keyword: "无命中", hits: 0 }], searchIdx), null);

  // 5. analyzeTabProportions supports {{structureSummary}}, observations cap, snapshotFingerprint, and AbortSignal
  const originalFetch = globalThis.fetch;
  let capturedPrompt = "";
  try {
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      const body = JSON.parse(String(init?.body || "{}"));
      capturedPrompt = body.messages?.[1]?.content || "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  categories: [
                    { name: "🛠 开发", ratio: 60, description: "Rust 与 GitHub", keywords: ["rust", "github"] },
                    { name: "📦 其他", ratio: 40, description: "其余站点", keywords: ["misc"] },
                  ],
                  observations: ["观察 1", "观察 2", "观察 3", "观察 4", "观察 5", ""],
                  suggestedAction: "保持 dev 面板结构",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;

    const result = await analyzeTabProportions(
      SAMPLE_TABS,
      TEST_AI_CONFIG,
      undefined,
      "摘要：{{tabsSummary}}\n结构：{{structureSummary}}",
      {
        tabsSummaryOverride: digest,
        structureSummary: structure,
        snapshotFingerprint: "fp_live",
      }
    );
    assert.ok(capturedPrompt.includes("规则覆盖：现有规则 4 条"), "injects {{structureSummary}} placeholder");
    assert.ok(!capturedPrompt.includes("supersecret"), "uses tabsSummaryOverride without raw URLs");
    assert.equal(result.observations?.length, 4, "caps observations at 4 and drops blanks");
    assert.equal(result.snapshotFingerprint, "fp_live", "attaches snapshotFingerprint");
    assert.ok(typeof result.generatedAt === "number", "attaches generatedAt");

    // Verify single-pass replacement prevents cross-placeholder substitution and `$&` expansion,
    // and missing suggestedAction stays undefined (neutral) rather than forcing a directive fallback.
    let usageForwarded = false;
    const neutralResult = await analyzeTabProportions(
      SAMPLE_TABS,
      TEST_AI_CONFIG,
      undefined,
      "旧模板 {{tabsSummary}} {{structureSummary}}",
      {
        tabsSummaryOverride: "title={{structureSummary}} price=$&",
        structureSummary: "UNIQUE_STRUCT_MARKER",
        onUsage: () => {
          usageForwarded = true;
        },
      }
    );
    assert.ok(capturedPrompt.includes("title={{structureSummary}} price=$&"), "single-pass replace avoids cross-placeholder and $& expansion");
    assert.ok(capturedPrompt.includes("UNIQUE_STRUCT_MARKER"), "replaces real {{structureSummary}} placeholder");
    assert.equal(usageForwarded, true, "forwards onUsage callback when response includes usage or skips cleanly");
    assert.equal(neutralResult.suggestedAction, "保持 dev 面板结构", "preserves model suggestedAction");

    // Verify fallback append when custom prompt omits {{structureSummary}}
    await analyzeTabProportions(
      SAMPLE_TABS,
      TEST_AI_CONFIG,
      undefined,
      "旧模板 {{tabsSummary}}",
      {
        tabsSummaryOverride: digest,
        structureSummary: "UNIQUE_STRUCT_MARKER",
      }
    );
    assert.ok(capturedPrompt.includes("UNIQUE_STRUCT_MARKER"), "appends structureSummary when placeholder is absent");

    // Verify empty suggestedAction stays undefined rather than forcing a directive default
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  categories: [{ name: "开发", ratio: 100, description: "dev", keywords: ["rust"] }],
                  suggestedAction: "   ",
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;
    const omittedAction = await analyzeTabProportions(SAMPLE_TABS, TEST_AI_CONFIG, undefined, undefined, {
      tabsSummaryOverride: digest,
      structureSummary: structure,
    });
    assert.equal(omittedAction.suggestedAction, undefined, "blank suggestedAction stays undefined");

    // Verify analyzeTabProportions backfills real domains mentioned in description into keywords
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  categories: [
                    {
                      name: "开发",
                      ratio: 100,
                      description: "来自 github.com 的问题页与 doc.rust-lang.org 文档",
                      keywords: ["抽象开发词"],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;
    const backfilled = await analyzeTabProportions(SAMPLE_TABS, TEST_AI_CONFIG, undefined, undefined, {
      tabsSummaryOverride: digest,
      structureSummary: structure,
    });
    assert.ok(
      backfilled.categories[0].keywords?.includes("github.com") &&
        backfilled.categories[0].keywords?.includes("doc.rust-lang.org"),
      "backfills real snapshot domains mentioned in description ahead of model keywords"
    );

    // Verify AbortSignal stops the request
    const abortController = new AbortController();
    abortController.abort();
    await assert.rejects(
      () =>
        analyzeTabProportions(SAMPLE_TABS, TEST_AI_CONFIG, undefined, undefined, {
          signal: abortController.signal,
          tabsSummaryOverride: digest,
          structureSummary: structure,
        }),
      (err: unknown) => err instanceof Error && err.name === "AbortError"
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("Overview AI Analysis Tests Completed: all assertions passed.");
  return true;
}
