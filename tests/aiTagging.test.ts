import {
  normalizeTagVocabulary,
  chunkTabsForTagging,
  countUntaggedEligibleTabs,
  buildTabTaggingPrompt,
  buildClusterHintsFromReport,
  buildTagVerificationPrompt,
  collectVerificationCandidates,
  parseTaggingBatchResponse,
  parseTaggingBatchResponseDetailed,
  runBatchTabTagging,
  buildClassificationFromTabTags,
  buildVocabularySuggestionPrompt,
  parseVocabularySuggestionResponse,
  summarizeTabTags,
  pruneTabTagsMap,
} from "../src/services/aiTaggingService";
import {
  buildArchitectTagSignals,
  getTopicTagsForTab,
} from "../src/services/aiArchitectTagAdapter";
import { clusterSnapshotTabs, formatClusterReportForPrompt } from "../src/services/tabClusterEngine";
import { AITaggingConfig } from "../src/types/ai";
import { SideberyTab } from "../src/types/sidebery";

export function runAiTaggingTests(): boolean {
  console.log("▶ Running AI Batch Tab Tagging Tests...");
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, desc: string) {
    if (condition) {
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${desc}`);
      failed++;
    }
  }

  // 1. Vocabulary normalization
  const vocab = normalizeTagVocabulary("#开发技术, AI工具， #开发技术\n待归档；#待读");
  assert(
    vocab.length === 4 && vocab[0] === "开发技术" && vocab[3] === "待读",
    "normalizeTagVocabulary strips #, splits punctuation, and deduplicates"
  );

  // 2. Chunking & exempt filtering
  const baseConfig: AITaggingConfig = {
    enabled: true,
    batchSize: 10,
    maxTagsPerTab: 2,
    vocabulary: ["开发技术", "影音娱乐", "待读"],
    strictVocabulary: true,
    includeUrls: true,
    skipPinnedAndExempt: true,
  };

  const mockTabs: SideberyTab[] = [
    { id: 1, panelId: "main", parentId: -1, lvl: 0, title: "Pinned", url: "https://mail.google.com", pinned: true },
    { id: 2, panelId: "main", parentId: -1, lvl: 0, title: "Settings", url: "about:config" },
    { id: 3, panelId: "main", parentId: -1, lvl: 0, title: "Group", url: "moz-extension://x/group.html", isGroup: true },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: 100 + i,
      panelId: "main",
      parentId: -1,
      lvl: 0,
      title: `Tab ${i}`,
      url: `https://github.com/org/repo-${i}`,
    })),
  ];

  const batches = chunkTabsForTagging(mockTabs, baseConfig);
  assert(
    batches.length === 2 && batches[0].length === 10 && batches[1].length === 2,
    "chunkTabsForTagging skips pinned/exempt/group tabs and splits into configured batches"
  );

  const includeAllBatches = chunkTabsForTagging(mockTabs, { ...baseConfig, skipPinnedAndExempt: false });
  assert(
    includeAllBatches.reduce((s, b) => s + b.length, 0) === 14,
    "chunkTabsForTagging keeps pinned/about tabs when skipPinnedAndExempt is false"
  );

  // 3. Prompt construction
  const { systemPrompt, userPrompt } = buildTabTaggingPrompt(batches[0], baseConfig, baseConfig.vocabulary);
  assert(
    systemPrompt.includes("严格词表约束") && systemPrompt.includes("最多 2 个标签") && userPrompt.includes("github.com"),
    "buildTabTaggingPrompt enforces strict vocabulary, maxTagsPerTab, and URLs when enabled"
  );

  // 4. Parsing with strict vocabulary + think block + unknown ID filtering
  const rawAI = `<think>thinking...</think>
\`\`\`json
[
  { "tabId": "100", "tags": ["#开发技术", "非法自造词", "待读", "影音娱乐"] },
  { "tabId": "999", "tags": ["开发技术"] },
  { "tabId": "101", "tags": ["非法自造词"] }
]
\`\`\``;
  const validIds = new Set(["100", "101"]);
  const parsedStrict = parseTaggingBatchResponse(rawAI, validIds, baseConfig);
  assert(
    JSON.stringify(parsedStrict["100"]) === JSON.stringify(["开发技术", "待读"]) &&
      !parsedStrict["999"] &&
      !parsedStrict["101"],
    "parseTaggingBatchResponse strips think block, drops out-of-vocab tags in strict mode, caps maxTagsPerTab, and rejects unknown IDs"
  );

  const parsedExtendable = parseTaggingBatchResponse(rawAI, validIds, {
    ...baseConfig,
    strictVocabulary: false,
  });
  assert(
    parsedExtendable["101"]?.[0] === "非法自造词",
    "parseTaggingBatchResponse allows new tags when strictVocabulary is false"
  );

  // 5. Tag summary & primary-tag classification map
  const summary = summarizeTabTags({ "100": ["开发技术", "待读"], "101": ["开发技术"] });
  assert(
    summary[0]?.tag === "开发技术" && summary[0]?.count === 2 && summary[1]?.tag === "待读",
    "summarizeTabTags aggregates and sorts tags by frequency"
  );

  const { classificationMap, categoryNames } = buildClassificationFromTabTags(mockTabs, {
    "100": ["开发技术", "待读"],
    "101": ["开发技术"],
    "102": ["影音娱乐"],
  });
  assert(
    classificationMap.get("100") === "开发技术" &&
      classificationMap.get("102") === "影音娱乐" &&
      categoryNames[0] === "开发技术" &&
      categoryNames.length === 2,
    "buildClassificationFromTabTags maps tabs to primary tag and orders categories by size"
  );

  // 6. Option B: Tail rescue & prompt tag signal injection via clusterSnapshotTabs
  const uniqueToken = (n: number) =>
    n
      .toString(26)
      .padStart(4, "a")
      .split("")
      .map((ch) => String.fromCharCode(97 + parseInt(ch, 26)))
      .join("");
  const tailRichTabs: SideberyTab[] = Array.from({ length: 45 }, (_, i) => ({
    id: 1000 + i,
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title: `x${uniqueToken(i)}y`,
    url: `https://site-${uniqueToken(i)}.example.org/p`,
  }));
  const sharedTagMap: Record<string, string[]> = {
    "1040": ["待归档", "开发技术"],
    "1041": ["待归档"],
    "1042": ["待归档"],
    "1000": ["开发技术"],
  };
  const tagEnrichedReport = clusterSnapshotTabs(
    tailRichTabs,
    { main: { id: "main", name: "主面板", color: "toolbar" } },
    "balanced",
    sharedTagMap
  );
  const rescuedCluster = tagEnrichedReport.clusters.find((c) => c.labelHint.includes("🏷️ 待归档"));
  const totalCovered = tagEnrichedReport.clusters.reduce((s, c) => s + c.tabCount, 0);
  const formattedPromptJson = JSON.parse(formatClusterReportForPrompt(tagEnrichedReport));
  assert(
    Boolean(rescuedCluster) &&
      rescuedCluster!.tabCount === 3 &&
      totalCovered === 45 &&
      Array.isArray(formattedPromptJson.aiTagDistribution) &&
      formattedPromptJson.aiTagDistribution.some((s: string) => s.startsWith("待归档")),
    "clusterSnapshotTabs rescues shared-tag tail tabs and injects aiTags & aiTagDistribution into prompt JSON"
  );

  // 7. Incremental chunking & orphan pruning
  const incrementalExisting: Record<string, string[]> = {
    "100": ["开发技术"],
    "101": ["AI工具"],
    "999999": ["开发技术"], // orphan
  };
  const validSet = new Set(mockTabs.filter((t) => !t.isGroup).map((t) => String(t.id)));
  const prunedMap = pruneTabTagsMap(incrementalExisting, validSet);
  const incBatches = chunkTabsForTagging(mockTabs, baseConfig, {
    existingTabTags: prunedMap,
    incremental: true,
  });
  const untaggedCount = countUntaggedEligibleTabs(mockTabs, baseConfig, prunedMap);
  assert(
    !prunedMap["999999"] &&
      prunedMap["100"]?.[0] === "开发技术" &&
      untaggedCount === 10 &&
      incBatches.flat().length === 10 &&
      incBatches.flat().every((t) => t.id !== 100 && t.id !== 101),
    "pruneTabTagsMap drops orphaned tabIds and incremental chunking skips already-tagged tabs"
  );

  // 8. Architect signal adapter strips status tags, enforces gate, and upgrades Step 3.5 topic cohesion
  const smallSnapshotTabs: SideberyTab[] = [
    { id: 2001, panelId: "main", parentId: -1, lvl: 0, title: "alpha-1", url: "https://a1.test/" },
    { id: 2002, panelId: "main", parentId: -1, lvl: 0, title: "beta-2", url: "https://b2.test/" },
    { id: 2003, panelId: "main", parentId: -1, lvl: 0, title: "gamma-3", url: "https://g3.test/" },
    { id: 2004, panelId: "main", parentId: -1, lvl: 0, title: "delta-4", url: "https://d4.test/" },
  ];
  const mixedRawTags: Record<string, string[]> = {
    "2001": ["待归档", "开发技术"],
    "2002": ["待读"],
    "2003": ["开发技术"],
    "2004": ["待读"],
    "8888": ["AI工具"], // orphaned id not in tabs
  };

  const signalsEnabled = buildArchitectTagSignals(
    smallSnapshotTabs,
    mixedRawTags,
    { statusTags: ["待读", "待归档"] },
    { enabled: true }
  );
  const signalsDisabled = buildArchitectTagSignals(
    smallSnapshotTabs,
    mixedRawTags,
    { statusTags: ["待读", "待归档"] },
    { enabled: false }
  );

  assert(
    signalsEnabled.rawTaggedTabCount === 4 &&
      signalsEnabled.taggedTabCount === 2 &&
      signalsEnabled.filteredStatusTagCount === 3 &&
      JSON.stringify(getTopicTagsForTab(signalsEnabled, "2001")) === JSON.stringify(["开发技术"]) &&
      getTopicTagsForTab(signalsEnabled, "2002") === undefined &&
      !signalsEnabled.topicTagsByTab["8888"] &&
      signalsDisabled.taggedTabCount === 0 &&
      getTopicTagsForTab(signalsDisabled, "2001") === undefined &&
      signalsDisabled.rawTaggedTabCount === 4,
    "buildArchitectTagSignals strips status tags, keeps fallback topic tags, excludes orphans, and respects gate"
  );

  const smallTopicReport = clusterSnapshotTabs(
    smallSnapshotTabs,
    { main: { id: "main", name: "主面板", color: "toolbar" } },
    "balanced",
    signalsEnabled.topicTagsByTab
  );
  const topicCluster = smallTopicReport.clusters.find((c) => c.labelHint.includes("🏷️ 开发技术"));
  const statusPollutedCluster = smallTopicReport.clusters.find((c) => c.labelHint.includes("待读"));
  assert(
    Boolean(topicCluster) &&
      topicCluster!.tabCount === 2 &&
      !statusPollutedCluster &&
      smallTopicReport.clusters.reduce((s, c) => s + c.tabCount, 0) === 4,
    "clusterSnapshotTabs merges small-snapshot cross-site pages by topic tag without leaking status tags"
  );

  // 9. Cluster-aware batching, [簇:...] prompt hint injection, and status-aware classification priority
  const interleavedTabs: SideberyTab[] = [
    { id: 3001, panelId: "main", parentId: -1, lvl: 0, title: "Misc A", url: "https://misc-a.test/" },
    { id: 3002, panelId: "main", parentId: -1, lvl: 0, title: "React Hooks", url: "https://react.dev/hooks" },
    { id: 3003, panelId: "main", parentId: -1, lvl: 0, title: "Misc B", url: "https://misc-b.test/" },
    { id: 3004, panelId: "main", parentId: -1, lvl: 0, title: "React State", url: "https://react.dev/state" },
  ];
  const syntheticReport = {
    totalTabs: 4,
    nonExemptCount: 4,
    exemptProtectedCount: 0,
    granularity: "balanced" as const,
    compressionRatio: 50,
    activePanels: [{ id: "main", name: "主面板", count: 4, pct: "100.0%" }],
    treeDepthDistribution: { 0: 4 },
    emptyPanelNames: [],
    clusters: [
      {
        id: "c1",
        labelHint: "📁 react.dev",
        domains: ["react.dev"],
        tabIds: ["3002", "3004"],
        tabCount: 2,
        sampleTitles: ["React Hooks", "React State"],
        keywords: ["react"],
        sourcePanelIds: ["main"],
        sourcePanelNames: ["主面板"],
        cohesionReason: "domain_path" as const,
      },
      {
        id: "c2",
        labelHint: "长尾聚合",
        domains: ["misc-a.test", "misc-b.test"],
        tabIds: ["3001", "3003"],
        tabCount: 2,
        sampleTitles: ["Misc A", "Misc B"],
        keywords: [],
        sourcePanelIds: ["main"],
        sourcePanelNames: ["主面板"],
        cohesionReason: "tail_misc" as const,
      },
    ],
  };
  const clusterOrdered = chunkTabsForTagging(interleavedTabs, baseConfig, {
    clusterReport: syntheticReport,
  }).flat();
  const hints = buildClusterHintsFromReport(syntheticReport, { "3002": "React 文档" });
  const hintedPrompt = buildTabTaggingPrompt(clusterOrdered, baseConfig, baseConfig.vocabulary, {
    clusterHints: hints,
  });
  const classWithStatusFirst = buildClassificationFromTabTags(
    interleavedTabs,
    { "3002": ["待读", "开发技术"] },
    { statusTags: ["待读", "待归档"] }
  );
  assert(
    clusterOrdered.slice(0, 2).every((t) => t.id === 3002 || t.id === 3004) &&
      hints["3002"] === "React 文档" &&
      hints["3004"] === "react.dev" &&
      hintedPrompt.userPrompt.includes("[簇:React 文档]") &&
      hintedPrompt.systemPrompt.includes("[簇:...]") &&
      classWithStatusFirst.classificationMap.get("3002") === "开发技术",
    "cluster-aware chunking groups siblings first, injects cluster hints, and skips status tags for primary classification"
  );

  // 10. Option C verification diagnostics, uncertain flag tolerance, and anti-herd verification prompt
  const optCPrompt = buildTabTaggingPrompt(clusterOrdered, baseConfig, baseConfig.vocabulary, {
    allowUncertainFlag: true,
  });
  const detailedUncertain = parseTaggingBatchResponseDetailed(
    JSON.stringify([
      { tabId: "3001", tags: ["开发技术"], uncertain: true },
      { tabId: "3002", tags: ["开发技术"] },
      { tabId: "3003", tags: [], confidence: 0.4 },
    ]),
    new Set(["3001", "3002", "3003"]),
    baseConfig
  );
  const dominantClusterTabs: SideberyTab[] = [
    { id: "v1", panelId: "main", parentId: -1, lvl: 0, title: "Docs 1", url: "https://docs.example/1" },
    { id: "v2", panelId: "main", parentId: -1, lvl: 0, title: "Docs 2", url: "https://docs.example/2" },
    { id: "v3", panelId: "main", parentId: -1, lvl: 0, title: "Docs 3", url: "https://docs.example/3" },
    { id: "v4", panelId: "main", parentId: -1, lvl: 0, title: "Docs 4", url: "https://docs.example/4" },
    { id: "v5", panelId: "main", parentId: -1, lvl: 0, title: "Uncertain Leaf", url: "https://misc.example/5" },
  ];
  const verifyClusterReport = {
    totalTabs: 5,
    nonExemptCount: 5,
    exemptProtectedCount: 0,
    granularity: "balanced" as const,
    compressionRatio: 60,
    activePanels: [{ id: "main", name: "主面板", count: 5, pct: "100.0%" }],
    treeDepthDistribution: { 0: 5 },
    emptyPanelNames: [],
    clusters: [
      {
        id: "c1",
        labelHint: "📁 docs.example",
        domains: ["docs.example"],
        tabIds: ["v1", "v2", "v3", "v4"],
        tabCount: 4,
        sampleTitles: ["Docs 1", "Docs 2"],
        keywords: ["docs"],
        sourcePanelIds: ["main"],
        sourcePanelNames: ["主面板"],
        cohesionReason: "domain_path" as const,
      },
      {
        id: "c2",
        labelHint: "长尾聚合",
        domains: ["misc.example"],
        tabIds: ["v5"],
        tabCount: 1,
        sampleTitles: ["Uncertain Leaf"],
        keywords: [],
        sourcePanelIds: ["main"],
        sourcePanelNames: ["主面板"],
        cohesionReason: "tail_misc" as const,
      },
    ],
  };
  const candidates = collectVerificationCandidates(
    dominantClusterTabs,
    {
      v1: ["开发技术"],
      v2: ["开发技术"],
      v3: ["开发技术"],
      v4: ["购物比价"],
      v5: ["AI工具"],
    },
    {
      config: baseConfig,
      clusterReport: verifyClusterReport,
      uncertainTabIds: new Set(["v5"]),
    }
  );
  const vPrompt = buildTagVerificationPrompt(candidates, baseConfig, baseConfig.vocabulary);
  assert(
    optCPrompt.systemPrompt.includes('"uncertain": true') &&
      detailedUncertain.uncertainTabIds.has("3001") &&
      detailedUncertain.uncertainTabIds.has("3003") &&
      !detailedUncertain.uncertainTabIds.has("3002") &&
      candidates.map((c) => `${c.tab.id}:${c.reason}`).join(",") === "v4:cluster_conflict,v5:uncertain" &&
      candidates[0]?.clusterDominantTag === "开发技术" &&
      vPrompt.systemPrompt.includes("防从众偏见") &&
      vPrompt.userPrompt.includes("同簇主标签冲突"),
    "Option C parses optional uncertain flags, prioritizes cluster conflicts & uncertain tabs, and includes anti-herd verification rules"
  );

  const vocabPrompt = buildVocabularySuggestionPrompt(verifyClusterReport, baseConfig);
  const vocabPromptWithExclude = buildVocabularySuggestionPrompt(
    verifyClusterReport,
    baseConfig,
    ["AI工具", "前端开发"]
  );
  const parsedVocab = parseVocabularySuggestionResponse(
    `<think>thinking</think>\n\`\`\`json\n["#前端开发", "AI工具", "待读", "前端开发", "文档资料", "视频娱乐"]\n\`\`\``,
    { ...baseConfig, statusTags: ["待读", "待归档"] }
  );
  assert(
    vocabPrompt.systemPrompt.includes("10~15") &&
      vocabPrompt.userPrompt.includes("docs.example") &&
      vocabPromptWithExclude.systemPrompt.includes("AI工具") &&
      vocabPromptWithExclude.systemPrompt.includes("前端开发") &&
      parsedVocab.includes("前端开发") &&
      parsedVocab.includes("AI工具") &&
      !parsedVocab.includes("待读") &&
      parsedVocab.length === 4,
    "buildVocabularySuggestionPrompt and parseVocabularySuggestionResponse normalize, deduplicate, and strip status tags"
  );

  console.log(`AI Batch Tab Tagging Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

export async function runAiTaggingVerificationLoopTest(): Promise<boolean> {
  const verifyTabs: SideberyTab[] = [
    { id: "10", panelId: "main", parentId: -1, lvl: 0, title: "Docs A", url: "https://docs.test/a" },
    { id: "11", panelId: "main", parentId: -1, lvl: 0, title: "Docs B", url: "https://docs.test/b" },
    { id: "12", panelId: "main", parentId: -1, lvl: 0, title: "Docs C", url: "https://docs.test/c" },
    { id: "13", panelId: "main", parentId: -1, lvl: 0, title: "Docs D", url: "https://docs.test/d" },
  ];
  const verifyReport = {
    totalTabs: 4,
    nonExemptCount: 4,
    exemptProtectedCount: 0,
    granularity: "balanced" as const,
    compressionRatio: 75,
    activePanels: [{ id: "main", name: "主面板", count: 4, pct: "100.0%" }],
    treeDepthDistribution: { 0: 4 },
    emptyPanelNames: [],
    clusters: [
      {
        id: "c1",
        labelHint: "📁 docs.test",
        domains: ["docs.test"],
        tabIds: ["10", "11", "12", "13"],
        tabCount: 4,
        sampleTitles: ["Docs A", "Docs B"],
        keywords: ["docs"],
        sourcePanelIds: ["main"],
        sourcePanelNames: ["主面板"],
        cohesionReason: "domain_path" as const,
      },
    ],
  };
  const aiConfig = {
    provider: "openai" as const,
    apiKey: "test-key",
    model: "gpt-test",
    baseURL: "https://mock.invalid/v1",
  };
  const taggingConfig: AITaggingConfig = {
    enabled: true,
    batchSize: 80,
    maxTagsPerTab: 2,
    vocabulary: ["开发技术", "购物比价", "待读"],
    statusTags: ["待读"],
    strictVocabulary: true,
    includeUrls: true,
    skipPinnedAndExempt: true,
    clusterCoupling: true,
    verifyLowConfidenceTags: true,
  };

  let callCount = 0;
  const phasesSeen: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    callCount += 1;
    const payload =
      callCount === 1
        ? [
            { tabId: "10", tags: ["开发技术"] },
            { tabId: "11", tags: ["开发技术"] },
            { tabId: "12", tags: ["开发技术"] },
            { tabId: "13", tags: ["购物比价", "待读"], uncertain: true },
          ]
        : [{ tabId: "13", tags: ["开发技术"] }];
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as any;

  try {
    const withVerify = await runBatchTabTagging(verifyTabs, aiConfig, taggingConfig, {
      clusterReport: verifyReport,
      onProgress: (p) => {
        if (p.phase) phasesSeen.push(p.phase);
      },
    });
    callCount = 0;
    const withoutVerify = await runBatchTabTagging(verifyTabs, aiConfig, {
      ...taggingConfig,
      verifyLowConfidenceTags: false,
    }, { clusterReport: verifyReport });

    const ok =
      withVerify.verifiedTabsCount === 1 &&
      withVerify.correctedTabsCount === 1 &&
      JSON.stringify(withVerify.tabTags["13"]) === JSON.stringify(["开发技术", "待读"]) &&
      phasesSeen.includes("verify") &&
      (withoutVerify.verifiedTabsCount || 0) === 0 &&
      JSON.stringify(withoutVerify.tabTags["13"]) === JSON.stringify(["购物比价", "待读"]);
    if (ok) {
      console.log("  ✅ PASS: Option C end-to-end verification loop corrects conflict, preserves status tags, and respects toggle");
    } else {
      console.error("  ❌ FAIL: Option C verification loop test failed");
    }
    return ok;
  } finally {
    globalThis.fetch = origFetch;
  }
}

if (typeof require !== "undefined" && require.main === module) {
  const ok = runAiTaggingTests();
  if (!ok) process.exit(1);
}
