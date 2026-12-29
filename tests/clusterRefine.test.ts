import assert from "node:assert/strict";
import type { AITaggingConfig } from "../src/types/ai";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import {
  buildRefineRequest,
  evaluateClusterTagProfile,
  extractClusterTagPatch,
  extractRefinePriors,
  inspectTailCluster,
  isHighPurityClusterForTagInheritance,
  parseRefinePlan,
  refineMapping,
  refineMicroClustersWithAI,
  selectRefineTabs,
  type RefineProgress,
} from "../src/services/aiClusterRefineService";
import { computeSnapshotDiff } from "../src/services/diffEngine";

export function runClusterRefineTests() {
  const tabs = ["alpha", "beta", "private"].map((name, i) => ({ id: name, parentId: -1,
    panelId: i === 2 ? "private" : "work", title: name, url: `https://${name}.test` }));
  assert.deepEqual(selectRefineTabs(tabs, "selected", null, []), []);
  const scoped = selectRefineTabs(tabs, "current", "work", []);
  const report = clusterSnapshotTabs(scoped, {}, "fine");
  assert.equal(report.clusters.length, 2);
  assert.equal(inspectTailCluster(report, report.clusters[0].id, tabs), null);
  const tailParent = { ...report, clusters: [{ ...report.clusters[0], cohesionReason: "tail_misc" as const }] };

  // Shared extractClusterTagPatch: skips tail_misc/group_subtree/excluded (all tabCount >= 2 so purity isn't masking), keeps status tags, skips existing topic tags, respects strictVocabulary
  const tagPatchTabs = [
    { id: "t1", parentId: -1, panelId: "work", title: "A1", url: "https://a.test/1" },
    { id: "t2", parentId: -1, panelId: "work", title: "A2", url: "https://a.test/2" },
    { id: "t3", parentId: -1, panelId: "work", title: "Pinned", url: "https://a.test/3", pinned: true },
    { id: "t4", parentId: -1, panelId: "work", title: "Tail1", url: "https://tail.test/1" },
    { id: "t4b", parentId: -1, panelId: "work", title: "Tail2", url: "https://tail.test/2" },
    { id: "t5", parentId: -1, panelId: "work", title: "Excl1", url: "https://excl.test/1" },
    { id: "t5b", parentId: -1, panelId: "work", title: "Excl2", url: "https://excl.test/2" },
    { id: "t6", parentId: -1, panelId: "work", title: "Grp1", url: "https://grp.test/1" },
    { id: "t6b", parentId: -1, panelId: "work", title: "Grp2", url: "https://grp.test/2" },
  ];
  const tagPatchReport = {
    ...report,
    clusters: [
      { id: "c_ok", labelHint: "A", tabIds: ["t1", "t2", "t3"], tabCount: 3, domains: ["a.test"], sampleTitles: ["A1"], sourcePanelIds: ["work"], sourcePanelNames: ["Work"], cohesionReason: "domain_path" as const, keywords: [] },
      { id: "c_tail", labelHint: "T", tabIds: ["t4", "t4b"], tabCount: 2, domains: ["tail.test"], sampleTitles: ["Tail1"], sourcePanelIds: ["work"], sourcePanelNames: ["Work"], cohesionReason: "tail_misc" as const, keywords: [] },
      { id: "c_excl", labelHint: "E", tabIds: ["t5", "t5b"], tabCount: 2, domains: ["excl.test"], sampleTitles: ["Excl1"], sourcePanelIds: ["work"], sourcePanelNames: ["Work"], cohesionReason: "domain_path" as const, keywords: [] },
      { id: "c_grp", labelHint: "G", tabIds: ["t6", "t6b"], tabCount: 2, domains: ["grp.test"], sampleTitles: ["Grp1"], sourcePanelIds: ["work"], sourcePanelNames: ["Work"], cohesionReason: "group_subtree" as const, keywords: [] },
    ],
  };
  const tagNames = new Map([
    ["c_ok", "#工具"],
    ["c_tail", "杂项"],
    ["c_excl", "排除簇"],
    ["c_grp", "组簇"],
  ]);
  const baseTagConfig: AITaggingConfig = {
    enabled: true,
    vocabulary: [],
    statusTags: ["待读"],
    strictVocabulary: false,
    maxTagsPerTab: 2,
    batchSize: 20,
    includeUrls: true,
    skipPinnedAndExempt: true,
  };
  const patchRes = extractClusterTagPatch(tagPatchReport, tagNames, {
    tabs: tagPatchTabs,
    excludedClusterIds: ["c_excl"],
    existingTabTags: { t1: ["待读"], t2: ["已有主题"] },
    taggingConfig: baseTagConfig,
  });
  assert.deepEqual(patchRes.directTagPatch, { t1: ["工具", "待读"] }, "preserves status tags, skips existing topic tags, pinned, tail_misc, group_subtree, and excluded clusters");
  assert.deepEqual(patchRes.highPurityClusterIds, ["c_ok"]);
  assert.equal(patchRes.directTaggedTabCount, 1);

  const strictBlocked = extractClusterTagPatch(tagPatchReport, tagNames, {
    tabs: tagPatchTabs,
    taggingConfig: {
      ...baseTagConfig,
      vocabulary: ["其他"],
      strictVocabulary: true,
    },
  });
  assert.equal(strictBlocked.directTaggedTabCount, 0, "respects strictVocabulary");
  const local = inspectTailCluster(tailParent, tailParent.clusters[0].id, scoped);
  assert.equal(local?.granularity, "fine");
  assert.deepEqual(local?.clusters.flatMap(c => c.tabIds), tailParent.clusters[0].tabIds);
  assert.equal(inspectTailCluster(tailParent, "missing", scoped), null);
  assert.ok(!JSON.stringify(report.clusters).includes("private"));
  const names = report.clusters.map(c => ({ id: c.id, name: "同名" }));
  const merge = { ids: names.map(n => n.id), name: "共同任务", reason: "测试建议" };
  const parse = (n: unknown[], m: unknown[]) => parseRefinePlan(JSON.stringify({ names: n, merges: m }), report);
  assert.throws(() => parse([{ id: "unknown", name: "X" }], []));
  assert.throws(() => parse([...names, names[0]], []));
  assert.throws(() => parse(names, [merge, merge]));
  assert.equal(parse(names, [{ ...merge, ids: [names[0].id, "unknown"] }]).merges.length, 0);
  const plan = parse(names, [merge]);
  const marked = { ...report, clusters: report.clusters.map(c => ({ ...c, labelHint: "SECRET_LABEL", sampleTitles: ["SECRET_TITLE"] })) };
  for (const refineIncludeTitles of [true, false]) {
    const { content } = buildRefineRequest(marked, { refineIncludeTitles, refineGoal: "names" });
    for (const token of ["SECRET_LABEL", "SECRET_TITLE", '"samples"', '"label"']) assert.equal(content.includes(token), refineIncludeTitles);
    assert.ok(content.includes('"domains"') && content.includes('"panels"'));
  }
  assert.deepEqual(parseRefinePlan(JSON.stringify({ names, merges: [merge, merge] }), report, "names").merges, []);
  const edits = new Map(names.map(n => [n.id, "审核同名"]));
  for (const accepted of [[], [0]]) {
    const { labels, classificationMap } = refineMapping(report, plan, accepted, edits);
    const diff = computeSnapshotDiff({ id: "test", time: 0, windows: { w: { tabs } } }, {
      enableAICategorize: true, enableRules: false, enableDedup: false, scope: "current", currentActivePanelId: "work",
      crossPanelMerge: false, aiClassificationMap: classificationMap, aiCategoryNames: [...labels.keys()], aiCategoryLabels: labels,
    }, { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true });
    const after = diff.newSnapshot.windows.w.tabs;
    assert.equal(after.filter(t => t.isGroup && t.title === (accepted.length ? "共同任务" : "审核同名")).length, accepted.length ? 1 : 2);
    assert.equal(after.find(t => t.id === "private")?.parentId, -1);
  }

  // Two-phase coupling tests: purity detection, tagMixed prompt diagnostics & priors extraction
  const couplingTabs = [
    { id: "d1", panelId: "work", parentId: -1, title: "Tokio Docs", url: "https://docs.rs/tokio" },
    { id: "d2", panelId: "work", parentId: -1, title: "Serde Docs", url: "https://docs.rs/serde" },
    { id: "g1", panelId: "work", parentId: -1, title: "React Repo", url: "https://github.com/facebook/react" },
    { id: "g2", panelId: "work", parentId: -1, title: "Rust Repo", url: "https://github.com/rust-lang/rust" },
    { id: "g3", panelId: "work", parentId: -1, title: "Vite Repo", url: "https://github.com/vitejs/vite" },
    { id: "g4", panelId: "work", parentId: -1, title: "Tokio Repo", url: "https://github.com/tokio-rs/tokio" },
  ];
  const couplingReport = clusterSnapshotTabs(couplingTabs, {}, "balanced");
  const docsCluster = couplingReport.clusters.find(c => c.domains.includes("docs.rs"));
  const ghCluster = couplingReport.clusters.find(c => c.domains.includes("github.com"));
  assert.ok(docsCluster && ghCluster);
  assert.equal(isHighPurityClusterForTagInheritance(docsCluster!), true);
  assert.equal(isHighPurityClusterForTagInheritance(ghCluster!), false, "multi-topic portal hub should not blindly direct-inherit");

  const topicMap = { g1: ["前端框架"], g2: ["编程语言"], g3: ["前端框架"], g4: ["编程语言"] };
  const ghProfile = evaluateClusterTagProfile(ghCluster!, topicMap);
  assert.equal(ghProfile.tagMixed, true);
  const tagAwareReq = buildRefineRequest(
    couplingReport,
    { refineIncludeTitles: true, refineGoal: "names-and-merges" },
    { topicTagsByTab: topicMap }
  );
  assert.ok(tagAwareReq.content.includes('"tagMixed":true'));
  assert.ok(tagAwareReq.system.includes("tagMixed"));

  const couplingPlan = {
    names: new Map([
      [docsCluster!.id, "Rust文档"],
      [ghCluster!.id, "代码仓库"],
    ]),
    merges: [],
  };
  const extendablePriors = extractRefinePriors(couplingReport, couplingPlan, [], undefined, {
    topicTagsByTab: topicMap,
    existingTabTags: { d1: ["待读"] },
    tabs: couplingTabs,
    taggingConfig: {
      enabled: true,
      batchSize: 80,
      maxTagsPerTab: 2,
      vocabulary: ["开发技术"],
      statusTags: ["待读", "待归档"],
      strictVocabulary: false,
      includeUrls: true,
      skipPinnedAndExempt: true,
      clusterCoupling: true,
    },
  });
  assert.deepEqual(extendablePriors.directTagPatch["d1"], ["Rust文档", "待读"]);
  assert.deepEqual(extendablePriors.directTagPatch["d2"], ["Rust文档"]);
  assert.equal(extendablePriors.directTagPatch["g1"], undefined);
  assert.equal(extendablePriors.clusterHintsByTabId["g1"], "代码仓库");
  assert.ok(extendablePriors.anchorVocabulary.includes("Rust文档"));

  const strictPriors = extractRefinePriors(couplingReport, couplingPlan, [], undefined, {
    topicTagsByTab: topicMap,
    existingTabTags: {},
    tabs: couplingTabs,
    taggingConfig: {
      enabled: true,
      batchSize: 80,
      maxTagsPerTab: 2,
      vocabulary: ["开发技术"],
      statusTags: ["待读", "待归档"],
      strictVocabulary: true,
      includeUrls: true,
      skipPinnedAndExempt: true,
      clusterCoupling: true,
    },
  });
  assert.equal(strictPriors.directTaggedTabCount, 0, "strictVocabulary prevents out-of-vocab direct tag writes");
  assert.equal(strictPriors.clusterHintsByTabId["d1"], "Rust文档");

  console.log("Cluster refine scope, validation, independent names and opt-in merge tests passed.");
}

export async function runClusterRefineStreamingTests(): Promise<boolean> {
  const tabs = ["alpha", "beta"].map((name) => ({
    id: name,
    parentId: -1,
    panelId: "work",
    title: name,
    url: `https://${name}.test`,
  }));
  const report = clusterSnapshotTabs(tabs, {}, "fine");
  const prevFetch = globalThis.fetch;
  try {
    const events: RefineProgress[] = [];
    const sseChunks = [
      'data: {"choices":[{"delta":{"reasoning_content":"先分析两个微簇主题"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"names\\":[{\\"id\\":\\""}}]}\n\n',
      `data: {"choices":[{"delta":{"content":"${report.clusters[0].id}\\",\\"name\\":\\"流式名称\\"}],\\"merges\\":[]}"}}]}\n\n`,
      "data: [DONE]\n\n",
    ];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      assert.equal(JSON.parse(String(init?.body || "{}")).stream, true);
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          for (const chunk of sseChunks) controller.enqueue(enc.encode(chunk));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;

    const plan = await refineMicroClustersWithAI(
      {
        provider: "openai",
        baseURL: "https://api.example.test/v1",
        apiKey: "test-key",
        model: "gpt-4o-mini",
        type: "openai",
      },
      report,
      { refineGoal: "names", refineIncludeTitles: true },
      {
        onProgress: (p) => events.push(p),
      }
    );
    assert.equal(plan.names.get(report.clusters[0].id), "流式名称");
    const phases = events.map((e) => e.phase);
    assert.equal(phases[0], "preparing");
    const thinkingIdx = phases.indexOf("thinking");
    const generatingIdx = phases.indexOf("generating");
    assert.ok(thinkingIdx > 0 && generatingIdx > thinkingIdx, "thinking strictly precedes generating");
    assert.equal(phases[phases.length - 1], "parsing");
    assert.equal(events[events.length - 1].reasoningChars, "先分析两个微簇主题".length);
    assert.equal(events[events.length - 1].contentChars, `{"names":[{"id":"${report.clusters[0].id}","name":"流式名称"}],"merges":[]}`.length);
    assert.equal(events[0].clusterCount, report.clusters.length);

    // Omitting onProgress must NOT force stream: true
    let capturedStreamFlag: unknown = "unset";
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedStreamFlag = JSON.parse(String(init?.body || "{}")).stream;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ names: [{ id: report.clusters[0].id, name: "非流式" }], merges: [] }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as typeof fetch;
    await refineMicroClustersWithAI(
      {
        provider: "openai",
        baseURL: "https://api.example.test/v1",
        apiKey: "test-key",
        model: "gpt-4o-mini",
        type: "openai",
      },
      report,
      { refineGoal: "names", refineIncludeTitles: true }
    );
    assert.notEqual(capturedStreamFlag, true, "omitting onProgress does not force streaming");

    // Pre-aborted AbortSignal rejects with AbortError without emitting preparing
    const abortedEvents: RefineProgress[] = [];
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        refineMicroClustersWithAI(
          {
            provider: "openai",
            baseURL: "https://api.example.test/v1",
            apiKey: "test-key",
            model: "gpt-4o-mini",
            type: "openai",
          },
          report,
          { refineGoal: "names", refineIncludeTitles: true },
          { signal: controller.signal, onProgress: (p) => abortedEvents.push(p) }
        ),
      (err: unknown) => (err as { name?: string })?.name === "AbortError"
    );
    assert.equal(abortedEvents.length, 0, "pre-aborted call emits no progress events");

    console.log("Cluster refine streaming progress & abort tests passed.");
    return true;
  } finally {
    globalThis.fetch = prevFetch;
  }
}