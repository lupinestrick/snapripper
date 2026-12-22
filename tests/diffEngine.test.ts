import { computeSnapshotDiff, ProcessingOptions } from "../src/services/diffEngine";
import { summarizeDiff } from "../src/services/diffSummary";
import { CategorizationRule, RulesSettings, SideberySnapshot, SideberyTab } from "../src/types/sidebery";

export function runDiffEngineTests(): boolean {
  let passed = 0;
  let failed = 0;
  function assert(condition: boolean, message: string) {
    console[condition ? "log" : "error"](`  ${condition ? "PASS" : "FAIL"}: ${message}`);
    condition ? passed++ : failed++;
  }
  const tab = (id: string, panelId: string, url: string, parentId: string | number = -1): SideberyTab =>
    ({ id, panelId, url, parentId, title: id, lvl: parentId === -1 ? 0 : 1 });
  const snapshot = (tabs: SideberyTab[]): SideberySnapshot => ({
    id: "diff-regression", time: 1,
    panels: { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } },
    windows: { "1": { tabs }, "2": { tabs: [tab("other-window", "a", "https://other.test")] } },
  });
  const settings: RulesSettings = { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true };
  const base: ProcessingOptions = {
    enableDedup: false, enableRules: false, enableAICategorize: false,
    enableDomainMerge: true, domainMergeConfig: { matchMode: "full", customPattern: "", minThreshold: 2 },
    crossPanelMerge: true, preserveSubtrees: true,
  };
  const input = snapshot([
    tab("parent", "a", "https://keep.test"), tab("child", "a", "https://example.com/1", "parent"),
    tab("peer1", "b", "https://example.com/2"), tab("peer2", "b", "https://example.com/3"),
  ]);
  const original = JSON.stringify(input);
  const result = computeSnapshotDiff(input, base, settings);
  const tabs = result.newSnapshot.windows["1"].tabs;
  assert(tabs.find(t => t.id === "child")?.parentId === "parent" && tabs.find(t => t.id === "child")?.panelId === "a", "Domain merging never extracts a child from its protected subtree");
  assert(JSON.stringify(input) === original, "Diff computation does not mutate the input snapshot");
  assert(result.newSnapshot.windows["2"] === input.windows["2"], "Other windows remain untouched");

  const loose = snapshot([tab("one", "a", "https://example.com/1"), tab("two", "b", "https://example.com/2"), tab("three", "b", "https://example.com/3")]);
  const moved = computeSnapshotDiff(loose, base, settings);
  const counts = summarizeDiff(moved.panelDiffs);
  assert(counts.moved === 1 && counts.added === 1 && counts.removed === 0 && counts.reparented === 2 && counts.total === 4, "Diff summary counts each moved entity once and distinguishes hierarchy changes");
  const noChange = computeSnapshotDiff(loose, { ...base, enableDomainMerge: false }, settings);
  assert(summarizeDiff(noChange.panelDiffs).total === 0 && summarizeDiff([]).total === 0, "Unchanged and empty previews have no applicable changes");
  assert(moved.panelDiffs.find(p => p.panelId === "a")?.beforeTabs.some(t => t.id === "one") === true && moved.panelDiffs.find(p => p.panelId === "a")?.afterTabs.length === 0, "Diff retains the original source panel even when migration empties it");
  assert(!moved.panelDiffs.find(p => p.panelId === "b")?.beforeTabs.some(t => t.id === "one") && moved.panelDiffs.find(p => p.panelId === "b")?.afterTabs.some(t => t.id === "one"), "Diff exposes cross-panel incoming tabs against the original baseline");

  for (const scope of [{ scope: "selected" as const, targetPanelIds: [] }, { scope: "current" as const }]) {
    const empty = computeSnapshotDiff(loose, { ...base, ...scope, enableDedup: true }, settings);
    assert(JSON.stringify(empty.newSnapshot) === JSON.stringify(loose), `Unspecified ${scope.scope} scope is an exact no-op`);
  }
  const rule = (id: string, type: CategorizationRule["action"]["type"], targetPanelId?: string): CategorizationRule => ({
    id, name: id, enabled: true, scope: "all", matchDomain: "example.com", minThreshold: 2, action: { type, targetPanelId },
  });
  const protectedResult = computeSnapshotDiff(loose, { ...base, enableRules: true, enableLocalCluster: true }, {
    ...settings, rules: [rule("protect", "exempt"), rule("later", "groupAndMove", "b")],
  });
  assert(JSON.stringify(protectedResult.newSnapshot) === JSON.stringify(loose), "First-match exempt survives later rules and all subsequent clustering stages");
  const priority = computeSnapshotDiff(loose, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [rule("first", "moveToPanel", "a"), rule("second", "moveToPanel", "b")],
  });
  assert(priority.newSnapshot.windows["1"].tabs.every(t => t.panelId === "a"), "Only the first matching move rule executes");

  const subtree = snapshot([tab("root", "a", "https://example.com/root"), tab("nested", "a", "https://nested.test", "root"), tab("grandchild", "a", "https://nested.test/deep", "nested")]);
  const treeMove = computeSnapshotDiff(subtree, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [{ ...rule("move-tree", "moveToPanel", "b"), scope: "panel", targetScopeId: "a" }],
  });
  assert(treeMove.newSnapshot.windows["1"].tabs.every(t => t.panelId === "b"), "Panel-scoped rule moves every descendant with the root");
  assert(treeMove.newSnapshot.windows["1"].tabs.find(t => t.id === "grandchild")?.lvl === 2 && treeMove.newSnapshot.windows["1"].tabs.find(t => t.id === "nested")?.parentId === "root", "Moving a subtree preserves parent links and recomputes depth");
  const localMove = computeSnapshotDiff(subtree, { ...base, enableDomainMerge: false, enableRules: true, crossPanelMerge: false }, {
    ...settings, rules: [rule("explicit-move", "moveToPanel", "b")],
  });
  assert(localMove.newSnapshot.windows["1"].tabs.every(t => t.panelId === "b"), "Explicit move actions work even when automatic cross-panel merging is disabled");

  const group = snapshot([{ ...tab("group", "a", "moz-extension://test/sidebery/group.html#saved"), isGroup: true }, tab("member", "a", "https://example.com/1", "group"), ...loose.windows["1"].tabs]);
  const grouped = computeSnapshotDiff(group, { ...base, enableRules: true, enableLocalCluster: true }, { ...settings, rules: [rule("group-rule", "group")] });
  assert(grouped.newSnapshot.windows["1"].tabs.find(t => t.id === "member")?.parentId === "group" && grouped.newSnapshot.windows["1"].tabs.find(t => t.id === "member")?.panelId === "a", "Native Group members remain attached in a combined pipeline");
  const childMap = new Map([["child", "Topic"], ["peer1", "Topic"], ["peer2", "Topic"]]);
  for (const mode of ["ai", "local"] as const) {
    const processed = computeSnapshotDiff(input, {
      ...base, enableDomainMerge: false, enableLocalCluster: mode === "local",
      enableAICategorize: mode === "ai", aiClassificationMap: childMap, aiCategoryNames: ["Topic"],
    }, settings);
    assert(processed.newSnapshot.windows["1"].tabs.find(t => t.id === "child")?.parentId === "parent", `${mode} clustering cannot extract a protected child`);
  }
  const duplicateParents = snapshot([
    tab("first-root", "a", "https://same.test"), tab("first-child", "a", "https://one.test", "first-root"),
    tab("second-root", "a", "https://same.test"), tab("second-child", "a", "https://two.test", "second-root"),
  ]);
  const dedup = computeSnapshotDiff(duplicateParents, { ...base, enableDomainMerge: false, enableDedup: true }, settings);
  assert(dedup.newSnapshot.windows["1"].tabs.length === 4, "Dedup cannot silently remove a protected duplicate parent and its descendants");
  const descendantExempt = computeSnapshotDiff(subtree, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [{ ...rule("child-protection", "exempt"), matchDomain: "nested.test" }, rule("move-parent", "moveToPanel", "b")],
  });
  assert(descendantExempt.newSnapshot.windows["1"].tabs.every(t => t.panelId === "a"), "An exempt descendant protects the complete movement unit");
  const scopeMove = computeSnapshotDiff(loose, { ...base, enableDomainMerge: false, enableRules: true, scope: "current", currentActivePanelId: "a" }, {
    ...settings, rules: [rule("scope-move", "moveToPanel", "b")],
  });
  assert(scopeMove.newSnapshot.windows["1"].tabs.find(t => t.id === "one")?.panelId === "b" && scopeMove.newSnapshot.windows["1"].tabs.length === 3, "Explicit targets may receive scoped units without processing unrelated destination tabs");
  const combined = computeSnapshotDiff(loose, {
    ...base, enableLocalCluster: true, enableAICategorize: true,
    aiClassificationMap: new Map([["one", "AI Topic"], ["two", "AI Topic"], ["three", "AI Topic"]]),
    aiCategoryNames: ["AI Topic"],
  }, settings);
  const combinedTabs = combined.newSnapshot.windows["1"].tabs;
  const aiHeader = combinedTabs.find(t => t.title === "AI Topic");
  assert(Boolean(aiHeader) && combinedTabs.filter(t => t.parentId === aiHeader?.id).length === 3, "Combined pipeline preserves AI category ownership during domain and local clustering");
  const groupedMove = computeSnapshotDiff(subtree, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [{ ...rule("group-tree", "groupAndMove", "b"), minThreshold: 1, scope: "panel", targetScopeId: "a" }],
  });
  const groupedTabs = groupedMove.newSnapshot.windows["1"].tabs;
  assert(groupedTabs.length === 4 && groupedTabs.every(t => t.panelId === "b") && groupedTabs.find(t => t.id === "grandchild")?.lvl === 3, "Group-and-move uses original scope decisions and preserves deep descendants");
  assert(groupedMove.totalGroupsCreated === 1 && groupedMove.panelDiffs.find(p => p.panelId === "b")?.addedGroupsCount === 1, "Group counts match the final destination diff");
  const insufficient = computeSnapshotDiff(snapshot([tab("only", "a", "https://example.com")]), { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [rule("under-threshold", "group"), rule("fallback-move", "moveToPanel", "b")],
  });
  assert(insufficient.newSnapshot.windows["1"].tabs[0].panelId === "a" && insufficient.totalGroupsCreated === 0, "A first match below threshold is not reassigned to a later rule");

  // Two domain_path clusters can share the same labelHint. They must remain
  // separate groups and must never duplicate tab ids.
  const sameLabelTabs: SideberyTab[] = [
    { id: "sl-a1", panelId: "a", url: "https://github.com/openwrt/build", title: "openwrt firmware build", parentId: -1, lvl: 0 },
    { id: "sl-a2", panelId: "a", url: "https://github.com/openwrt/release", title: "openwrt firmware build", parentId: -1, lvl: 0 },
    { id: "sl-b1", panelId: "a", url: "https://github.com/foo/build", title: "openwrt firmware build", parentId: -1, lvl: 0 },
    { id: "sl-b2", panelId: "a", url: "https://github.com/foo/release", title: "openwrt firmware build", parentId: -1, lvl: 0 },
  ];
  const sameLabelResult = computeSnapshotDiff(
    snapshot(sameLabelTabs),
    { ...base, enableDomainMerge: false, enableLocalCluster: true, clusterGranularity: "balanced" },
    settings
  );
  const sameLabelIds = sameLabelResult.newSnapshot.windows["1"].tabs.map((t) => String(t.id));
  assert(
    new Set(sameLabelIds).size === sameLabelIds.length,
    "Same-label local clusters do not duplicate tab ids"
  );
  assert(
    sameLabelResult.newSnapshot.windows["1"].tabs.filter((t) => t.isGroup).length >= 2,
    "Same-label local clusters remain separate groups"
  );

  // Below-threshold rule matches must not be hoisted as ruleOwned or reorder tabs.
  const belowThresholdRule: CategorizationRule = {
    id: "below", name: "below", enabled: true, scope: "all", matchDomain: "below.test", minThreshold: 2,
    action: { type: "group", createGroup: true },
  };
  const moveRule: CategorizationRule = { ...rule("move-one", "moveToPanel", "b"), matchDomain: "move.test" };
  const ordering = computeSnapshotDiff(snapshot([
    tab("first", "a", "https://plain.test/1"),
    tab("below-hit", "a", "https://below.test/1"),
    tab("mover", "a", "https://move.test/1"),
    tab("last", "a", "https://plain.test/2"),
  ]), { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [belowThresholdRule, moveRule],
  });
  const orderIds = ordering.newSnapshot.windows["1"].tabs.map(t => t.id);
  assert(
    orderIds.indexOf("first") < orderIds.indexOf("below-hit") && orderIds.indexOf("below-hit") < orderIds.indexOf("last"),
    "Below-threshold rule hits stay in their original order instead of being hoisted as ruleOwned"
  );
  assert(ordering.totalGroupsCreated === 0, "Below-threshold rule does not create a group");

  // treatExistingGroupsAsUnit=false lets group tabs participate in rules like normal tabs.
  const groupUnitSnap = snapshot([
    { ...tab("grp", "a", "moz-extension://test/sidebery/group.html#saved"), isGroup: true },
    tab("member", "a", "https://example.com/1", "grp"),
    tab("peer", "a", "https://example.com/2"),
  ]);
  const panelRule: CategorizationRule = {
    id: "panel-match", name: "panel-match", enabled: true, scope: "all", matchMode: "any",
    conditions: [{ id: "c_panel", field: "panel", operator: "equals", value: "a" }],
    minThreshold: 2, action: { type: "group", createGroup: true },
  };
  const groupAsUnit = computeSnapshotDiff(groupUnitSnap, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [panelRule], treatExistingGroupsAsUnit: true,
  });
  assert(groupAsUnit.totalGroupsCreated === 0, "Group tabs stay an indivisible unit when treatExistingGroupsAsUnit=true");
  assert(groupAsUnit.newSnapshot.windows["1"].tabs.find(t => t.id === "grp")?.parentId === -1, "Existing group root keeps its place when treated as a unit");
  const groupSplit = computeSnapshotDiff(groupUnitSnap, { ...base, enableDomainMerge: false, enableRules: true }, {
    ...settings, rules: [panelRule], treatExistingGroupsAsUnit: false,
  });
  const splitHeader = groupSplit.newSnapshot.windows["1"].tabs.find(t => String(t.id).startsWith("group_rule_panel-match"));
  assert(groupSplit.totalGroupsCreated === 1 && Boolean(splitHeader), "Group tabs participate in rule grouping when treatExistingGroupsAsUnit=false");
  assert(
    groupSplit.newSnapshot.windows["1"].tabs.find(t => t.id === "grp")?.parentId === splitHeader?.id &&
    groupSplit.newSnapshot.windows["1"].tabs.find(t => t.id === "peer")?.parentId === splitHeader?.id,
    "Rule-created group contains both the existing group tab and the normal tab"
  );

  console.log(`Diff Engine Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}