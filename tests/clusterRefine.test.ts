import assert from "node:assert/strict";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import { buildRefineRequest, inspectTailCluster, parseRefinePlan, refineMapping, selectRefineTabs } from "../src/services/aiClusterRefineService";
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
  console.log("Cluster refine scope, validation, independent names and opt-in merge tests passed.");
}