import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import { extractDomainByMode, applyDomainMergeToTreeNodes } from "../src/services/domainMergeEngine";
import { resolvePipelineRunAction } from "../src/services/processPipelinePlan";
import {
  buildInspectorSearchIndex,
  filterInspectorClusters,
} from "../src/services/clusterInspectorSearch";
import { collectOriginalIds, isNewlyAddedGroupNode } from "../src/services/diffTreeHighlight";
import type { ClusterCompressionReport, TabMicroCluster } from "../src/types/ai";
import type { PanelDiffResult, SideberyTab, TabTreeNode } from "../src/types/sidebery";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function makeCluster(overrides: Partial<TabMicroCluster> & { id: string; tabIds: string[] }): TabMicroCluster {
  return {
    labelHint: overrides.id,
    tabCount: overrides.tabIds.length,
    domains: [],
    sampleTitles: [],
    sourcePanelIds: ["main"],
    sourcePanelNames: ["Main"],
    cohesionReason: "domain_path",
    keywords: [],
    ...overrides,
  };
}

function makeReport(clusters: TabMicroCluster[]): ClusterCompressionReport {
  return {
    totalTabs: clusters.reduce((sum, cluster) => sum + cluster.tabCount, 0),
    nonExemptCount: clusters.reduce((sum, cluster) => sum + cluster.tabCount, 0),
    exemptProtectedCount: 0,
    granularity: "balanced",
    clusters,
    compressionRatio: 0,
    emptyPanelNames: [],
    activePanels: [],
    treeDepthDistribution: {},
  };
}

function shuffleTabs(tabs: SideberyTab[], seed: number): SideberyTab[] {
  const copy = [...tabs];
  let state = seed >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((state / 2 ** 32) * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function runProcessClusteringDiffP3Tests(): boolean {
  console.log("▶ Running Process, Clustering & Diff P3 (ticket 22) Tests...");
  let passed = 0;
  let failed = 0;

  function check(fn: () => void, desc: string) {
    try {
      fn();
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  /* ------------------------------------------------------------------ */
  /* COR(79): presets follow the active cluster mode                     */
  /* ------------------------------------------------------------------ */

  check(() => {
    const clusterSteps = { enableLocalCluster: true };
    const plainSteps = { enableLocalCluster: false };
    assert.equal(
      resolvePipelineRunAction(clusterSteps, "ai"),
      "ai-refine",
      "clustering pipeline in AI mode launches AI refine instead of local clustering"
    );
    assert.equal(
      resolvePipelineRunAction(clusterSteps, "local"),
      "local-diff",
      "clustering pipeline in local mode keeps local diff computation"
    );
    assert.equal(
      resolvePipelineRunAction(plainSteps, "ai"),
      "local-diff",
      "pipelines without clustering still run local diff in AI mode"
    );

    const processPage = readSource("src/components/process/ProcessPage.tsx");
    assert.match(
      processPage,
      /onRunPreset=\{\(preset\)\s*=>\s*runPipeline\(preset\.steps\)\}/,
      "Bento preset buttons route through runPipeline so cluster mode is honored"
    );
    assert.doesNotMatch(
      processPage,
      /onRunPreset=\{\(preset\)\s*=>\s*runDiffComputation\(preset\.steps\)\}/,
      "Bento preset buttons must not bypass runPipeline"
    );
    const modeHandler = processPage.match(/const handleClusterModeChange = [\s\S]{0,220}?\};/);
    assert.ok(modeHandler, "ProcessPage defines a shared cluster mode change handler");
    assert.match(modeHandler![0], /setClusterMode\(mode\)/, "mode handler updates cluster mode");
    assert.match(modeHandler![0], /setActivePresetId\(null\)/, "mode handler clears the stale preset selection");
    assert.match(
      processPage,
      /onChangeClusterMode=\{handleClusterModeChange\}/,
      "Bento cluster mode switch uses the shared handler"
    );
    assert.match(
      processPage,
      /resolvePipelineRunAction\(steps,\s*clusterMode\)/,
      "runPipeline routes via the shared action resolver"
    );
  }, "Bento presets respect AI cluster mode and mode switches clear the active preset");

  /* ------------------------------------------------------------------ */
  /* COR(89): diff tree new-group highlight uses original id set         */
  /* ------------------------------------------------------------------ */

  check(() => {
    const groupTab = (id: string, panelId = "main"): SideberyTab => ({
      id,
      panelId,
      parentId: -1,
      lvl: 0,
      title: id,
      url: `moz-extension://test/group.html#${id}`,
      isGroup: true,
    });
    const panelDiffs: PanelDiffResult[] = [
      {
        panelId: "main",
        panelName: "Main",
        beforeTabs: [groupTab("group_existing")],
        afterTabs: [groupTab("group_existing"), groupTab("group_new")],
        beforeTree: [],
        afterTree: [],
        addedGroupsCount: 1,
        dedupedCount: 0,
      },
    ];
    const originalIds = collectOriginalIds(panelDiffs);
    assert.equal(originalIds.has("group_existing"), true);
    assert.equal(originalIds.has("group_new"), false);
    assert.equal(
      isNewlyAddedGroupNode({ id: "group_existing", isGroup: true }, false, originalIds),
      false,
      "an existing group_ id must not be highlighted as newly added"
    );
    assert.equal(
      isNewlyAddedGroupNode({ id: "group_new", isGroup: true }, false, originalIds),
      true,
      "a group id absent from the original tabs is newly added"
    );
    assert.equal(
      isNewlyAddedGroupNode({ id: "group_new", isGroup: true }, true, originalIds),
      false,
      "before-tree nodes are never marked newly added"
    );

    const diffHopup = readSource("src/components/process/DiffHopupModal.tsx");
    assert.match(diffHopup, /collectOriginalIds\(/, "DiffHopupModal derives original ids from panelDiffs");
    assert.match(diffHopup, /isNewlyAddedGroupNode\(/, "DiffHopupModal uses the shared new-group predicate");
    assert.doesNotMatch(
      diffHopup,
      /startsWith\("group_"\)/,
      "new-group detection must not rely on the group_ id prefix"
    );
  }, "Diff tree highlights new groups by original id set instead of id prefix");

  /* ------------------------------------------------------------------ */
  /* COR(90) + UX(10): micro-cluster inspector spinner, clear button,    */
  /* search across all cluster tab titles                                */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs: SideberyTab[] = [
      { id: "t1", panelId: "main", parentId: -1, lvl: 0, title: "First title", url: "https://docs.example/a" },
      { id: "t2", panelId: "main", parentId: -1, lvl: 0, title: "Second title", url: "https://docs.example/b" },
      { id: "t3", panelId: "main", parentId: -1, lvl: 0, title: "Third title", url: "https://docs.example/c" },
      { id: "t4", panelId: "main", parentId: -1, lvl: 0, title: "Fourth title", url: "https://docs.example/d" },
      { id: "t5", panelId: "main", parentId: -1, lvl: 0, title: "Hidden fifth unique-topic", url: "https://docs.example/e" },
      { id: "t6", panelId: "main", parentId: -1, lvl: 0, title: "Sixth", url: "https://docs.example/only-in-url" },
    ];
    const tabById = new Map(tabs.map((tab) => [String(tab.id), tab]));
    const cluster = makeCluster({
      id: "c1",
      labelHint: "Docs",
      tabIds: tabs.map((tab) => String(tab.id)),
      domains: ["docs.example"],
      // sampleTitles is capped at 4 by the cluster engine; t5/t6 titles only exist on the tabs.
      sampleTitles: tabs.slice(0, 4).map((tab) => tab.title),
    });
    const other = makeCluster({ id: "c2", labelHint: "Other", tabIds: ["t9"], domains: ["other.example"] });
    const report = makeReport([cluster, other]);

    const baseInput = {
      report,
      filterMode: "all" as const,
      refineNames: new Map<string, string>(),
      manualNames: new Map<string, string>(),
      excludedClusterIds: [] as string[],
      tabById,
    };

    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "unique-topic" }).map((c) => c.id),
      ["c1"],
      "search matches titles of tabs beyond the sampleTitles preview"
    );
    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "only-in-url" }).map((c) => c.id),
      ["c1"],
      "search matches tab urls of tabs beyond the sampleTitles preview"
    );
    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "first title" }).map((c) => c.id),
      ["c1"],
      "sample titles still match"
    );
    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "docs.example" }).map((c) => c.id),
      ["c1"],
      "domains still match"
    );
    assert.deepEqual(
      filterInspectorClusters({
        ...baseInput,
        searchQuery: "renamed",
        manualNames: new Map([["c1", "Renamed Cluster"]]),
      }).map((c) => c.id),
      ["c1"],
      "manual cluster names still match"
    );
    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "no-such-cluster" }),
      [],
      "unmatched queries return no clusters"
    );

    // Precomputed index produces the same filtering result.
    const index = buildInspectorSearchIndex(report.clusters, tabById);
    assert.deepEqual(
      filterInspectorClusters({ ...baseInput, searchQuery: "unique-topic", searchIndex: index }).map((c) => c.id),
      ["c1"],
      "precomputed search index matches all tab titles"
    );

    const micro = readSource("src/components/process/MicroClusterInspectorModal.tsx");
    assert.match(micro, /className="animate-spin"/, "inspector loading icon uses the defined animate-spin class");
    assert.doesNotMatch(micro, /sr-spin/, "inspector no longer references the undefined sr-spin class");
    assert.match(micro, /filterInspectorClusters\(/, "inspector uses the shared cluster search filter");
    assert.match(micro, /buildInspectorSearchIndex\(/, "inspector precomputes the search haystack");
    assert.match(micro, /ref=\{searchInputRef\}/, "inspector search input is referenced for focus restore");
    const clearIndex = micro.indexOf('aria-label="清空搜索"');
    assert.ok(clearIndex >= 0, "inspector clear search button exists");
    const clearStart = micro.lastIndexOf("<button", clearIndex);
    const clearEnd = micro.indexOf("</button>", clearIndex);
    assert.ok(clearStart >= 0 && clearEnd > clearIndex, "inspector clear search button block is found");
    const clearBlock = micro.slice(clearStart, clearEnd + "</button>".length);
    assert.match(clearBlock, /setSearchQuery\(""\)/, "clear button resets the query");
    assert.match(clearBlock, /searchInputRef\.current\?\.focus\(\)/, "clear button returns focus to the search input");
  }, "Micro-cluster inspector spinner, clear focus restore and full-title search work");

  /* ------------------------------------------------------------------ */
  /* PFM(23): precomputed stable cluster keys keep ordering stable       */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs: SideberyTab[] = [
      { id: "10", panelId: "main", parentId: -1, lvl: 0, title: "Tokio docs", url: "https://docs.rs/tokio" },
      { id: "2", panelId: "main", parentId: -1, lvl: 0, title: "Serde docs", url: "https://docs.rs/serde" },
      { id: "9", panelId: "main", parentId: -1, lvl: 0, title: "React learn", url: "https://react.dev/learn" },
      { id: "1", panelId: "main", parentId: -1, lvl: 0, title: "React reference", url: "https://react.dev/reference" },
      { id: "b", panelId: "main", parentId: -1, lvl: 0, title: "Orchid greenhouse", url: "https://site-a.test/orchid" },
      { id: "a", panelId: "main", parentId: -1, lvl: 0, title: "Orchid nebula", url: "https://site-b.test/orchid" },
      { id: "z", panelId: "main", parentId: -1, lvl: 0, title: "Compiler syntax guide", url: "https://compiler.test/syntax" },
      { id: "y", panelId: "main", parentId: -1, lvl: 0, title: "Compiler syntax reference", url: "https://syntax.test/compiler" },
    ];
    const shape = (ordered: SideberyTab[]) =>
      JSON.stringify(
        clusterSnapshotTabs(ordered, { main: { id: "main", name: "Main" } }, "balanced").clusters.map((cluster) => ({
          id: cluster.id,
          tabIds: [...cluster.tabIds].sort(),
          reason: cluster.cohesionReason,
        }))
      );
    const baseline = shape(tabs);
    for (const seed of [1, 7, 17, 42, 7919]) {
      assert.equal(shape(shuffleTabs(tabs, seed)), baseline, `cluster ordering stays stable for permutation ${seed}`);
    }

    const clusterEngine = readSource("src/services/tabClusterEngine.ts");
    assert.doesNotMatch(
      clusterEngine,
      /localeCompare\(stableClusterKey/,
      "stable cluster keys are precomputed before sorting instead of recomputed in comparators"
    );
    assert.ok(
      (clusterEngine.match(/stableClusterKey\(/g) || []).length <= 4,
      "stableClusterKey is only called from the precompute helpers"
    );
  }, "stable cluster keys are precomputed and clustering stays deterministic across root orders");

  /* ------------------------------------------------------------------ */
  /* PFM(26): custom domain regex + node domain key caching              */
  /* ------------------------------------------------------------------ */

  check(() => {
    const pattern = "^https?:\\/\\/cache-check-22\\.example\\/([a-z]+)";
    const OriginalRegExp = globalThis.RegExp;
    let constructed = 0;
    class CountingRegExp extends OriginalRegExp {
      constructor(pattern: string | RegExp, flags?: string) {
        super(pattern, flags);
        constructed++;
      }
    }
    (globalThis as unknown as { RegExp: typeof RegExp }).RegExp = CountingRegExp as unknown as typeof RegExp;
    try {
      assert.equal(
        extractDomainByMode("https://cache-check-22.example/docs/one", "custom", pattern),
        "docs"
      );
      assert.equal(
        extractDomainByMode("https://cache-check-22.example/api/two", "custom", pattern),
        "api"
      );
      assert.equal(
        extractDomainByMode("https://cache-check-22.example/docs/three", "custom", pattern),
        "docs"
      );
    } finally {
      (globalThis as unknown as { RegExp: typeof RegExp }).RegExp = OriginalRegExp;
    }
    assert.equal(constructed, 1, "custom domain regex is compiled once and reused across calls");

    const nodes: TabTreeNode[] = ["https://cache-check-22.example/docs/a", "https://cache-check-22.example/docs/b", "https://cache-check-22.example/api/c"]
      .map((url, index) => {
        const tab: SideberyTab = {
          id: `node-${index}`,
          panelId: "main",
          parentId: -1,
          lvl: 0,
          title: url,
          url,
        };
        return { id: String(tab.id), tab, children: [], depth: 0 };
      });
    const result = applyDomainMergeToTreeNodes(nodes, {
      matchMode: "custom",
      customPattern: pattern,
      minThreshold: 2,
    }, {});
    assert.equal(result.groupsCreated, 1, "custom pattern groups matching nodes");
    assert.equal(result.mergedTabsCount, 2, "only the matching bucket is merged");
    assert.equal(result.newNodes.length, 2, "one group replaces the two matching nodes and keeps the rest");
    assert.equal(result.newNodes[0].children.length, 2);

    const engine = readSource("src/services/domainMergeEngine.ts");
    const fnStart = engine.indexOf("export function applyDomainMergeToTreeNodes");
    assert.ok(fnStart >= 0);
    const body = engine.slice(fnStart);
    assert.equal(
      (body.match(/extractDomainByMode\(/g) || []).length,
      1,
      "applyDomainMergeToTreeNodes extracts each node's domain key once and reuses it"
    );
  }, "custom domain regex and node domain keys are cached");

  /* ------------------------------------------------------------------ */
  /* UI(12): OverviewHopup dialog surface uses theme tokens only         */
  /* ------------------------------------------------------------------ */

  check(() => {
    const overview = readSource("src/components/layout/OverviewHopup.tsx");
    assert.doesNotMatch(overview, /boxShadow:/, "OverviewHopup no longer hardcodes dialog shadows");
    assert.doesNotMatch(overview, /borderRadius:\s*"1rem"/, "OverviewHopup no longer hardcodes dialog radius");
    const globals = readSource("src/app/globals.css");
    assert.match(
      globals,
      /\.sr-dialog-content\s*\{[\s\S]*?border-radius:\s*var\(--radius-dialog,\s*12px\)\s*!important;[\s\S]*?box-shadow:\s*var\(--shadow-dialog\)\s*!important;/,
      "dialog surface tokens stay enforced by sr-dialog-content"
    );
  }, "OverviewHopup dialog surface relies on theme token styles");

  console.log(`Process, Clustering & Diff P3 Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
