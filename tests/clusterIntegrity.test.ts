import assert from "node:assert/strict";
import type { AIChatMessage, ReorganizationScheme } from "../src/types/ai";
import type { SideberyTab } from "../src/types/sidebery";
import {
  clusterSnapshotTabs,
  detectFrequentSiteSuffixes,
  formatClusterReportForPrompt,
  localMicroClusters,
  scopeClusterReport,
  tokenizeTabText,
} from "../src/services/tabClusterEngine";
import { applyClusterSplit, expandLocalSummary, reportForScheme } from "../src/services/schemeClusterSplit";
import { inspectTailCluster } from "../src/services/aiClusterRefineService";
import { applySchemeToSnapshot } from "../src/services/aiArchitectEngine";
import { validateScheme } from "../src/services/schemeQuality";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import { measure, exampleTabs, examples } from "./clusterStability";

export function runClusterIntegrityTests() {
  const tab = (id: string, parentId: string | number = -1, panelId = "work"): SideberyTab => ({ id, parentId,
    panelId, title: `title${id}`, url: `https://host${id}.test/` });
  const tabs = [tab("1"), tab("2", "1")];
  const base = clusterSnapshotTabs(tabs);
  const parent = base.clusters[0];
  const ruleOnly = { name: "规则型分类", matchDomains: ["example.net"], color: "#123456" };
  const a: ReorganizationScheme = { id: "a", name: "A", strategy: "demo", excludedTabIds: ["2"],
    categories: [{ name: "原分类", clusterIds: [parent.id] }, ruleOnly] };
  const b = { ...a, id: "b", name: "B" };
  const c = { ...a, id: "c", name: "C" };
  const message: AIChatMessage = { id: "m", sender: "assistant", timestamp: 1, text: "", clusterReport: base, schemes: [a,b,c] };
  const items = tabs.map((t,i) => ({ cluster: { ...parent, id: `${parent.id}_s${i+1}`, tabCount: 1, tabIds: [String(t.id)] }, targetCategory: `目标${i}` }));
  const split = applyClusterSplit(a, base, parent.id, items);
  assert.ok(split.scheme.categories.includes(ruleOnly));
  assert.deepEqual(split.scheme.excludedTabIds, ["2"]);
  assert.throws(() => applyClusterSplit(a, base, parent.id, items.slice(0,1)));
  assert.throws(() => applyClusterSplit(a, base, parent.id, [items[0],items[0]]));
  const snapshot = { id: "s", time: 1, windows: { w: { tabs } } };
  const state = useSnapshotStore.getState();
  try {
    useSnapshotStore.setState({ aiChatMessages: [message], activeChatSessionId: "history",
      aiChatSessions: [{ id: "history", updatedAt: 1, title: "history", messages: [message] }] });
    state.updateSchemeInChat(message.id, split.scheme, split.report);
    const saved: AIChatMessage = JSON.parse(JSON.stringify(useSnapshotStore.getState().aiChatSessions[0].messages[0]));
    for (const scheme of saved.schemes!) {
      const report = reportForScheme(saved, scheme.id)!;
      assert.ok(validateScheme(scheme, report).ok);
      assert.deepEqual(report, scheme.id === "a" ? split.report : base);
      const preview = applySchemeToSnapshot(snapshot, scheme, { clusterReport: report });
      assert.equal(preview.classificationMap["1"], scheme.id === "a" ? "目标0" : "原分类");
      assert.equal(preview.classificationMap["2"], undefined);
    }
  } finally { useSnapshotStore.setState(state); }

  // Enough equal-size locked trees to overflow. Include a native group across two panels.
  const forest = Array.from({ length: 26 }, (_,i) => [tab(`p${i}`), tab(`q${i}`,`p${i}`, i === 25 ? "study" : "work")]).flat();
  forest[50].isGroup = true;
  const report = clusterSnapshotTabs(forest, undefined, "coarse");
  const tail = report.clusters.find(g => g.members?.some(m => m.tabIds.includes("p25")))!;
  assert.deepEqual(new Set(tail.sourcePanelIds), new Set(["work","study"]));
  const scoped = scopeClusterReport(report, ["study"], new Map(forest.map(t => [String(t.id),t])));
  assert.ok(!localMicroClusters(scoped).some(c => c.tabIds.includes("q25")));
  assert.ok(scoped.clusters.every(c => !c.sourcePanelIds.includes("study")));
  const scopedPreview = applySchemeToSnapshot({ ...snapshot, windows: { w: { tabs: forest } } },
    { ...a, categories: [{ name: "fallback", matchDomains: ["hostq25.test"] }] }, { clusterReport: scoped });
  assert.equal(scopedPreview.classificationMap.q25, undefined);
  const detail = inspectTailCluster(report, tail.id, forest)!;
  assert.deepEqual(detail.clusters, tail.members);
  assert.equal(detail.clusters[0].cohesionReason, "group_subtree");
  assert.equal(inspectTailCluster(report, tail.id, forest.filter(t => t.panelId !== "study")), null);
  const leaves = localMicroClusters(report);
  assert.equal(leaves.length, 26);
  assert.deepEqual(leaves.flatMap(g => g.tabIds).sort(), forest.map(t => String(t.id)).sort());
  assert.ok(report.clusters.length < leaves.length);
  const manyPanels = forest.map(t => ({ ...t, panelId: String(t.id) }));
  const bounded = clusterSnapshotTabs(manyPanels, undefined, "coarse");
  assert.ok(bounded.clusters.length <= 20);
  assert.deepEqual(localMicroClusters(bounded).flatMap(c => c.tabIds).sort(), manyPanels.map(t => String(t.id)).sort());
  const digest = formatClusterReportForPrompt(report);
  assert.ok(!digest.includes('"members"') && !digest.includes('"tabIds"') && !digest.includes('local_'));
  const excluded = { ...a, categories: [ruleOnly], excludedClusterIds: [tail.id], excludedTabIds: ["q25"] };
  const opened = expandLocalSummary(excluded, report, tail.id);
  assert.deepEqual(opened.scheme.excludedClusterIds, tail.members!.map(m => m.id));
  assert.deepEqual(opened.scheme.excludedTabIds, ["q25"]);
  assert.deepEqual(opened.scheme.categories, [ruleOnly]);
  const mapped = { ...a, excludedTabIds: ["q25"], categories: [{name:"原组",clusterIds:[tail.id]}] };
  const expanded = expandLocalSummary(mapped, report, tail.id);
  for (const [scheme, r] of [[mapped, report],[expanded.scheme, expanded.report]] as const) {
    const result = applySchemeToSnapshot({ ...snapshot, windows: { w: { tabs: forest } } }, scheme, { clusterReport: r });
    assert.equal(result.classificationMap["p25"], "原组");
    assert.equal(result.classificationMap["q25"], undefined);
  }
  const withCompetingRule = { ...mapped, excludedTabIds: [], categories: [...mapped.categories, {name: "其他", matchDomains: ["hostq25.test"]}] };
  const kept = applySchemeToSnapshot({ ...snapshot, windows: { w: { tabs: forest } } }, withCompetingRule, { clusterReport: report });
  assert.equal(kept.classificationMap.q25, "原组", "长尾内的原生组不因局部域名兜底被拆开");
  for (const granularity of ["coarse","balanced","fine"] as const) {
    const result = measure(exampleTabs, granularity, examples);
    assert.equal(result.minPairJaccard, 1); assert.equal(result.labelFailures, 0);
    assert.equal(measure(forest, granularity).minPairJaccard, 1);
  }
  // Deterministic ids: reversing the input order must not change id→tabIds.
  const orderedTabs = [
    ...Array.from({ length: 4 }, (_, i) => tab(`a${i}`)),
    ...Array.from({ length: 4 }, (_, i) => tab(`b${i}`)),
  ];
  const forward = clusterSnapshotTabs(orderedTabs);
  const reversed = clusterSnapshotTabs([...orderedTabs].reverse());
  const idMap = (r: typeof forward) =>
    Object.fromEntries(
      r.clusters.map((c) => [c.id, [...c.tabIds].map(String).sort().join("|")])
    );
  assert.deepEqual(
    idMap(forward),
    idMap(reversed),
    "cluster ids are stable across input order"
  );

  // P1-1: Auto-detect frequent trailing site suffixes per domain (ignoring rare suffixes)
  const suffixTabs: SideberyTab[] = [
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `ds${i}`,
      parentId: -1,
      panelId: "p1",
      title: `Work Title ${i} | ExampleShop - R18`,
      url: `https://shop.example/work/${i}`,
    })),
    {
      id: "ds_other",
      parentId: -1,
      panelId: "p1",
      title: "Special Page | RareTag",
      url: "https://shop.example/special",
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `small${i}`,
      parentId: -1,
      panelId: "p1",
      title: `Item ${i} | SmallSite`,
      url: `https://small.example/item/${i}`,
    })),
  ];
  const detected = detectFrequentSiteSuffixes(suffixTabs);
  assert.deepEqual([...(detected.get("shop.example") || [])], ["exampleshop - r18"]);
  assert.equal(detected.has("small.example"), false, "domains with < 5 tabs do not trigger suffix stripping");

  // P1-2: Japanese katakana retention (including trailing chōonpu), particle split, template suffix cleanup
  const jpTokens = tokenizeTabText("頽廃のシスター [エロトランス] アンノウンヒプノ");
  assert.ok(jpTokens.includes("シスター"), "keeps katakana word with trailing ー intact");
  assert.ok(jpTokens.includes("エロトランス") && jpTokens.includes("アンノウンヒプノ"), "keeps contiguous katakana words intact");
  assert.ok(jpTokens.includes("頽廃"), "splits trailing Japanese particle の off kanji noun");
  const discuzTokens = tokenizeTabText("VAM 专区 - ZodGame论坛 - Powered by Discuz!");
  assert.ok(!discuzTokens.includes("discuz") && !discuzTokens.includes("powered"), "strips Powered by template suffix");

  // P1-3: Adaptive maxClusters for large snapshots (>= 300) vs explicit override
  const largeTabs: SideberyTab[] = Array.from({ length: 500 }, (_, i) => [
    { id: `lgp${i}`, parentId: -1, panelId: "main", title: `RootTopic${i}`, url: `https://site${i}.example/root` },
    { id: `lgc${i}`, parentId: `lgp${i}`, panelId: "main", title: `ChildTopic${i}`, url: `https://site${i}.example/child` },
  ]).flat();
  const adaptiveCoarse = clusterSnapshotTabs(largeTabs, undefined, "coarse");
  assert.ok(
    adaptiveCoarse.clusters.length > 20 && adaptiveCoarse.clusters.length <= 36,
    `adaptive coarse scales above 20 and stays <= 36 (got ${adaptiveCoarse.clusters.length})`
  );
  const explicitSmall = clusterSnapshotTabs(largeTabs, undefined, "coarse", undefined, { maxClusters: 15 });
  assert.ok(explicitSmall.clusters.length <= 15, "explicit policy.maxClusters overrides adaptive scaling");

  // P1-4: Lossless domain_path rescue inside tailPool (flat 1-level members & full tab recovery)
  const rescueTabs: SideberyTab[] = [
    ...Array.from({ length: 20 }, (_, i) => [tab(`grp${i}`), tab(`gc${i}`, `grp${i}`)]).flat(),
    { id: "rd1", parentId: -1, panelId: "work", title: "Alpha", url: "https://rescue.example/a" },
    { id: "rd2", parentId: -1, panelId: "work", title: "Beta", url: "https://rescue.example/b" },
    { id: "rd3", parentId: -1, panelId: "work", title: "Gamma", url: "https://rescue.example/c" },
    { id: "iso1", parentId: -1, panelId: "work", title: "Solo", url: "https://solo.example/x" },
  ];
  const rescuedReport = clusterSnapshotTabs(rescueTabs, undefined, "coarse");
  assert.ok(rescuedReport.clusters.length <= 20, "small snapshot coarse remains <= 20");
  assert.deepEqual(
    localMicroClusters(rescuedReport).flatMap((c) => c.tabIds).sort(),
    rescueTabs.map((t) => String(t.id)).sort(),
    "domain rescue keeps localMicroClusters lossless"
  );
  assert.ok(
    rescuedReport.clusters.every((c) => !c.members || c.members.every((m) => !m.members)),
    "summary members stay strictly 1-level deep"
  );

  console.log("Microcluster split isolation, saved reports, tail provenance, exclusion and stability tests passed.");
}
