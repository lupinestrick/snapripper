import assert from "node:assert/strict";
import {
  ARCHITECT_CONTEXT_PACK_FORMAT,
  ARCHITECT_CONTEXT_PACK_MAX_BYTES,
  applyContextPack,
  buildContextPackFromScheme,
  buildContextPackFromSettings,
  formatContextPackAsMarkdown,
  parseContextPack,
} from "../src/services/architectContextPack";
import { formatCategorySkeletonForPrompt } from "../src/services/aiArchitectIntentAdapter";
import type { ClusterCompressionReport, ReorganizationScheme } from "../src/types/ai";

export function runArchitectContextPackTests(): boolean {
  console.log("▶ Running Architect Context Pack Tests...");

  const report: ClusterCompressionReport = {
    totalTabs: 12,
    nonExemptCount: 12,
    exemptProtectedCount: 0,
    granularity: "balanced",
    compressionRatio: 80,
    emptyPanelNames: [],
    activePanels: [{ id: "work", name: "工作", count: 12, pct: "100%" }],
    treeDepthDistribution: { 0: 12 },
    clusters: [
      {
        id: "c1",
        labelHint: "GitHub 仓库",
        tabIds: ["1", "2", "3", "4"],
        tabCount: 4,
        domains: ["github.com", "gitlab.com"],
        sampleTitles: ["PRIVATE_TITLE_DO_NOT_EXPORT"],
        sourcePanelIds: ["work"],
        sourcePanelNames: ["工作"],
        cohesionReason: "domain_path",
        keywords: ["rust", "cli", "repo"],
      },
      {
        id: "c2",
        labelHint: "文档",
        tabIds: ["5", "6"],
        tabCount: 2,
        domains: ["docs.rs"],
        sampleTitles: ["https://secret.example/token=abc"],
        sourcePanelIds: ["work"],
        sourcePanelNames: ["工作"],
        cohesionReason: "domain_path",
        keywords: ["docs", "api"],
      },
    ],
  };

  const scheme: ReorganizationScheme = {
    id: "s1",
    name: "开发框架方案",
    strategy: "按用途归类",
    categories: [
      {
        name: "开发与代码",
        description: "仓库与技术文档",
        clusterIds: ["c1", "c2"],
        targetPanelName: "Dev",
      },
      {
        name: "社区",
        matchDomains: ["reddit.com"],
        matchKeywords: ["discussion"],
      },
    ],
  };

  const pack = buildContextPackFromScheme(scheme, report, {
    corrections: [
      {
        clusterLabel: "Rust 资料",
        domains: ["docs.rs"],
        targetCategory: "开发与代码",
        timestamp: 1000,
      },
    ],
    taggingConfig: {
      vocabulary: ["Rust", "前端"],
      statusTags: ["待读"],
    },
    clusterPolicy: {
      minClusterSize: 2,
      simThreshold: 0.25,
      maxClusters: 38,
      pathBucketMode: "platform",
      protectGroupSubtrees: true,
      protectTreeSubtrees: true,
    },
    refineGoal: "names-and-merges",
  });

  const serialized = JSON.stringify(pack);
  assert.equal(pack.format, ARCHITECT_CONTEXT_PACK_FORMAT);
  assert.ok(!serialized.includes("PRIVATE_TITLE_DO_NOT_EXPORT"), "must never leak tab titles");
  assert.ok(!serialized.includes("secret.example"), "must never leak raw URLs");
  assert.ok(pack.categories[0].domains?.includes("github.com"), "extracts domains from linked clusterIds");
  assert.ok(pack.categories[0].domains?.includes("docs.rs"), "aggregates all linked cluster domains");
  assert.ok(pack.categories[0].keywords?.includes("rust"), "extracts keywords from linked clusterIds");
  assert.deepEqual(pack.categories[1].domains, ["reddit.com"]);

  // Markdown rendering
  const md = formatContextPackAsMarkdown(pack);
  assert.ok(md.includes("# 开发框架方案"));
  assert.ok(md.includes("github.com"));
  assert.ok(md.includes("Rust 资料"));
  assert.ok(md.includes("待读"));

  // Parse validation: valid, wrong format, invalid JSON, empty, oversized
  const parsedOk = parseContextPack(serialized);
  assert.equal(parsedOk.ok, true);
  assert.equal(parsedOk.pack?.categories.length, 2);

  assert.equal(parseContextPack("{").ok, false);
  assert.equal(parseContextPack(JSON.stringify({ format: "wrong", categories: [{ name: "X" }] })).ok, false);
  assert.equal(parseContextPack(JSON.stringify({ format: ARCHITECT_CONTEXT_PACK_FORMAT, version: 1 })).ok, false);
  assert.equal(
    parseContextPack(JSON.stringify({ format: ARCHITECT_CONTEXT_PACK_FORMAT, padding: "x".repeat(ARCHITECT_CONTEXT_PACK_MAX_BYTES) })).ok,
    false
  );

  // Non-destructive merge & selective checkboxes
  const existingState = {
    skeletonPresets: [{ id: "old", name: "旧骨架", categories: [{ name: "生活" }] }],
    corrections: [
      { clusterLabel: "旧纠偏", domains: ["a.test"], targetCategory: "生活", timestamp: 500 },
      { clusterLabel: "Rust 资料", domains: ["old.rs"], targetCategory: "旧分类", timestamp: 500 },
    ],
    vocabulary: ["生活", "Rust"],
    statusTags: ["待归档"],
  };
  const applied = applyContextPack(
    parsedOk.pack!,
    { categories: true, corrections: true, vocabulary: true, policy: false },
    existingState
  );
  assert.equal(applied.uiPatch.aiArchitectSkeletonPresets?.length, 2, "preserves existing skeleton presets");
  assert.equal(applied.uiPatch.aiArchitectSkeletonDraft, undefined, "clears draft so preset priors take effect");
  assert.equal(applied.uiPatch.aiArchitectCorrections?.length, 2, "deduplicates corrections by clusterLabel");
  assert.equal(applied.uiPatch.aiArchitectCorrections?.[0].targetCategory, "开发与代码", "incoming correction takes precedence");
  assert.deepEqual(applied.taggingPatch.vocabulary, ["生活", "Rust", "前端"]);
  assert.deepEqual(applied.taggingPatch.statusTags, ["待归档", "待读"]);
  assert.equal(applied.uiPatch.clusterPolicy, undefined, "skips policy when unchecked");

  // Skeleton prompt renders domains/keywords priors cleanly
  const promptBlock = formatCategorySkeletonForPrompt(pack.categories)!;
  assert.ok(promptBlock.includes("常见域名: github.com"), "prompt renders domain priors");
  assert.ok(promptBlock.includes("关键词:"), "prompt renders keyword priors");

  // Settings export path preserves manual priors
  const settingsPack = buildContextPackFromSettings("自定义", pack.categories, {});
  assert.equal(settingsPack.categories.length, 2);

  console.log("  ✅ PASS: Architect Context Pack tests passed.\n");
  return true;
}

if (typeof require !== "undefined" && require.main === module) {
  runArchitectContextPackTests();
}
