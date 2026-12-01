import {
  normalizeTagVocabulary,
  chunkTabsForTagging,
  buildTabTaggingPrompt,
  parseTaggingBatchResponse,
  buildClassificationFromTabTags,
  summarizeTabTags,
} from "../src/services/aiTaggingService";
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

  console.log(`AI Batch Tab Tagging Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  const ok = runAiTaggingTests();
  if (!ok) process.exit(1);
}
