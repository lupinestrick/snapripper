import assert from "node:assert/strict";
import { clusterSnapshotTabs } from "../src/services/tabClusterEngine";
import { refineCandidates } from "../src/services/aiClusterRefineService";
import { computeSnapshotDiff } from "../src/services/diffEngine";
import {
  applyClusterOverrides,
  buildLocalClusterOverrides,
  reconcileClusterOverrides,
  type ClusterOverrides,
} from "../src/services/clusterOverrides";
import {
  buildProcessScopeKey,
  getSnapshotPanelIds,
  resolveProcessScope,
} from "../src/services/processScope";
import {
  buildRefineFingerprint,
  isRefineSessionValid,
  planSyncAndTagRemaining,
} from "../src/services/processRefineSession";
import { createDiffSettingsDraft } from "../src/services/processSettingsDraft";
import { RulesSettings, SideberySnapshot, SideberyTab } from "../src/types/sidebery";

function makeTabs(): SideberyTab[] {
  return [
    { id: "a1", panelId: "a", parentId: -1, lvl: 0, title: "Tokio docs", url: "https://docs.rs/tokio" },
    { id: "a2", panelId: "a", parentId: -1, lvl: 0, title: "Serde docs", url: "https://docs.rs/serde" },
    { id: "b1", panelId: "a", parentId: -1, lvl: 0, title: "React docs", url: "https://react.dev/learn" },
    { id: "b2", panelId: "a", parentId: -1, lvl: 0, title: "React docs", url: "https://react.dev/reference" },
  ];
}

function makeSnapshot(tabs: SideberyTab[] = makeTabs()): SideberySnapshot {
  return {
    id: "process-ticket-03",
    time: 1,
    panels: { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } },
    windows: { "1": { tabs } },
  };
}

const emptyRules: RulesSettings = { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true };

export function runProcessPageTests() {
  const tabs = makeTabs();
  const report = clusterSnapshotTabs(tabs, {}, "balanced");
  const docsCluster = report.clusters.find((c) => c.domains.includes("docs.rs"));
  const reactCluster = report.clusters.find((c) => c.domains.includes("react.dev"));
  assert.ok(docsCluster && reactCluster, "fixture clusters exist");

  // COR(11): inspector overrides drive one filtered report for KPI, refine count and local clustering.
  const overrides: ClusterOverrides = {
    refineNames: new Map([[docsCluster!.id, "AI 文档"]]),
    manualNames: new Map([[docsCluster!.id, "Rust 文档"]]),
    excludedClusterIds: [reactCluster!.id],
  };
  const effective = applyClusterOverrides(report, overrides);
  assert.ok(effective);
  assert.equal(effective!.clusters.length, 1);
  assert.equal(effective!.clusters[0].labelHint, "Rust 文档", "manual rename wins over AI rename");
  assert.equal(effective!.nonExemptCount, 2, "excluded cluster tabs leave the filtered report count");
  assert.equal(effective!.compressionRatio, 50, "filtered report recomputes compression ratio");
  assert.equal(refineCandidates(effective!).length, 1, "refine candidates exclude excluded clusters");

  const aiOnly = applyClusterOverrides(report, { refineNames: overrides.refineNames, manualNames: new Map(), excludedClusterIds: [] });
  assert.equal(aiOnly!.clusters.find((c) => c.id === docsCluster!.id)?.labelHint, "AI 文档");

  const localOverrides = buildLocalClusterOverrides(report, overrides);
  assert.deepEqual([...localOverrides.excludedClusterTabIds].sort(), ["b1", "b2"]);
  assert.equal(localOverrides.clusterLabelByTabId.a1, "Rust 文档");
  assert.equal(localOverrides.clusterLabelByTabId.a2, "Rust 文档");
  assert.equal(localOverrides.clusterLabelByTabId.b1, undefined);

  const localDiff = computeSnapshotDiff(makeSnapshot(), {
    enableDedup: false,
    enableRules: false,
    enableAICategorize: false,
    enableLocalCluster: true,
    clusterGranularity: "balanced",
    crossPanelMerge: false,
    createGroupTabs: true,
    preserveSubtrees: true,
    ...localOverrides,
  }, emptyRules);
  const after = localDiff.newSnapshot.windows["1"].tabs;
  const renamedHeader = after.find((t) => t.isGroup && t.title === "Rust 文档");
  assert.ok(renamedHeader, "renamed cluster label becomes the diff group title");
  assert.equal(after.filter((t) => t.parentId === renamedHeader!.id).length, 2);
  assert.equal(after.find((t) => t.id === "b1")?.parentId, -1, "excluded cluster tabs stay ungrouped");
  assert.equal(after.find((t) => t.id === "b2")?.parentId, -1, "excluded cluster tabs stay ungrouped");
  assert.equal(after.filter((t) => t.isGroup).length, 1, "only the non-excluded cluster is grouped");

  // COR(17): cluster overrides survive tag batches / granularity switches for clusters that still exist.
  const sameSnapshot = makeSnapshot();
  const swappedIds = {
    ...report,
    clusters: [
      { ...reactCluster!, id: docsCluster!.id },
      { ...docsCluster!, id: reactCluster!.id },
    ],
  };
  const remapped = reconcileClusterOverrides({
    previous: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report },
    next: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report: swappedIds },
    overrides,
  });
  assert.equal(remapped.manualNames.get(reactCluster!.id), "Rust 文档", "rename follows the surviving cluster tab set");
  assert.deepEqual(remapped.excludedClusterIds, [docsCluster!.id], "exclusion follows the surviving cluster tab set");
  assert.equal(remapped.refineNames.get(reactCluster!.id), "AI 文档");
  const tagBatch = reconcileClusterOverrides({
    previous: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report },
    next: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report: { ...report, clusters: report.clusters.map((c) => ({ ...c })) } },
    overrides,
  });
  assert.equal(tagBatch.manualNames.get(docsCluster!.id), "Rust 文档", "background tag batch keeps manual rename");
  assert.deepEqual(tagBatch.excludedClusterIds, [reactCluster!.id], "background tag batch keeps exclusion");

  const granularityReport = { ...report, clusters: [docsCluster!] };
  const afterGranularity = reconcileClusterOverrides({
    previous: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report },
    next: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report: granularityReport },
    overrides,
  });
  assert.equal(afterGranularity.manualNames.get(docsCluster!.id), "Rust 文档", "surviving cluster keeps its rename after granularity change");
  assert.deepEqual(afterGranularity.excludedClusterIds, [], "removed clusters drop their exclusion");

  const newSnapshot = reconcileClusterOverrides({
    previous: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report },
    next: { snapshot: makeSnapshot(), scopeKey: '["all",["a","b"]]', report },
    overrides,
  });
  assert.equal(newSnapshot.manualNames.size, 0, "switching snapshot resets manual names");
  assert.deepEqual(newSnapshot.excludedClusterIds, [], "switching snapshot resets exclusions");

  const scopeChanged = reconcileClusterOverrides({
    previous: { snapshot: sameSnapshot, scopeKey: '["all",["a","b"]]', report },
    next: { snapshot: sameSnapshot, scopeKey: '["selected",["a"]]', report },
    overrides,
  });
  assert.equal(scopeChanged.manualNames.size, 0, "changing scope resets overrides");

  // COR(12): empty or stale panel scopes never fall back to all panels or the first panel.
  const snapshot = makeSnapshot();
  assert.deepEqual(getSnapshotPanelIds(snapshot).sort(), ["a", "b"]);
  const emptySelected = resolveProcessScope({
    processScope: "selected",
    selectedPanelIds: [],
    activePanelId: "a",
    availablePanelIds: ["a", "b"],
  });
  assert.equal(emptySelected.isEmpty, true);
  assert.deepEqual(emptySelected.panelIds, []);
  assert.deepEqual(emptySelected.selectedPanelIds, []);

  const staleSelected = resolveProcessScope({
    processScope: "selected",
    selectedPanelIds: ["gone", "b", "b"],
    activePanelId: "a",
    availablePanelIds: ["a", "b"],
  });
  assert.deepEqual(staleSelected.selectedPanelIds, ["b"]);
  assert.equal(staleSelected.isEmpty, false);
  assert.deepEqual(staleSelected.panelIds, ["b"]);
  assert.equal(
    buildProcessScopeKey(staleSelected),
    buildProcessScopeKey(resolveProcessScope({
      processScope: "selected",
      selectedPanelIds: ["b"],
      activePanelId: "a",
      availablePanelIds: ["a", "b"],
    })),
    "stale panel ids do not change the scope key"
  );

  const missingCurrent = resolveProcessScope({
    processScope: "current",
    selectedPanelIds: [],
    activePanelId: null,
    availablePanelIds: ["a", "b"],
  });
  assert.equal(missingCurrent.isEmpty, true);
  assert.equal(missingCurrent.currentActivePanelId, null);
  assert.deepEqual(missingCurrent.panelIds, [], "current scope without an active panel never falls back to the first panel");

  const staleCurrent = resolveProcessScope({
    processScope: "current",
    selectedPanelIds: [],
    activePanelId: "gone",
    availablePanelIds: ["a", "b"],
  });
  assert.equal(staleCurrent.isEmpty, true);
  assert.equal(staleCurrent.currentActivePanelId, null);

  const allScope = resolveProcessScope({
    processScope: "all",
    selectedPanelIds: ["gone"],
    activePanelId: null,
    availablePanelIds: ["a", "b"],
  });
  assert.equal(allScope.isEmpty, false);
  assert.deepEqual(allScope.selectedPanelIds, []);

  const noPanelsScope = resolveProcessScope({
    processScope: "all",
    selectedPanelIds: [],
    activePanelId: null,
    availablePanelIds: [],
  });
  assert.equal(noPanelsScope.isEmpty, true, "a snapshot with no panels has an empty scope");

  const emptyScopeDiff = computeSnapshotDiff(snapshot, {
    enableDedup: true,
    enableRules: true,
    enableAICategorize: false,
    enableLocalCluster: true,
    scope: emptySelected.processScope,
    targetPanelIds: emptySelected.selectedPanelIds,
    currentActivePanelId: emptySelected.currentActivePanelId ?? undefined,
  }, emptyRules);
  assert.equal(JSON.stringify(emptyScopeDiff.newSnapshot), JSON.stringify(snapshot), "empty selected scope executes as an exact no-op");

  // COR(13): reviewed refine session survives tag sync and only the explicit write path applies tags.
  const fingerprint = buildRefineFingerprint({
    baseSnapshot: snapshot,
    scopeKey: '["all",["a","b"]]',
    granularity: "balanced",
    tabIds: tabs.map((t) => t.id),
  });
  const afterTagSync = buildRefineFingerprint({
    baseSnapshot: snapshot,
    scopeKey: '["all",["a","b"]]',
    granularity: "balanced",
    tabIds: ["b2", "a1", "b1", "a2"],
  });
  assert.equal(isRefineSessionValid(fingerprint, afterTagSync), true, "tag writes that leave scope and tabs unchanged keep the session valid");
  assert.equal(
    isRefineSessionValid(fingerprint, buildRefineFingerprint({ baseSnapshot: makeSnapshot(), scopeKey: '["all",["a","b"]]', granularity: "balanced", tabIds: tabs.map((t) => t.id) })),
    false,
    "a different snapshot invalidates the session"
  );
  assert.equal(
    isRefineSessionValid(fingerprint, buildRefineFingerprint({ baseSnapshot: snapshot, scopeKey: '["all",["a","b"]]', granularity: "fine", tabIds: tabs.map((t) => t.id) })),
    false,
    "a granularity change invalidates the session"
  );
  assert.equal(
    isRefineSessionValid(fingerprint, buildRefineFingerprint({ baseSnapshot: snapshot, scopeKey: '["all",["a","b"]]', granularity: "balanced", tabIds: ["a1", "a2"] })),
    false,
    "a changed tab set invalidates the session"
  );
  assert.equal(
    isRefineSessionValid(fingerprint, buildRefineFingerprint({ baseSnapshot: snapshot, scopeKey: '["selected",["a"]]', granularity: "balanced", tabIds: tabs.map((t) => t.id) })),
    false,
    "a scope change invalidates the session"
  );

  const directPatch = { a1: ["Rust 文档"], a2: ["Rust 文档"] };
  const blockedSync = planSyncAndTagRemaining({
    directTagPatch: directPatch,
    directTaggedTabCount: 2,
    remainingCount: 2,
    limitOk: false,
    limitReason: "已触发限制",
  });
  assert.equal(blockedSync.kind, "blocked");
  assert.equal(blockedSync.kind === "blocked" ? blockedSync.message : "", "已触发限制");

  const noRemainingSync = planSyncAndTagRemaining({
    directTagPatch: directPatch,
    directTaggedTabCount: 2,
    remainingCount: 0,
    limitOk: true,
  });
  assert.equal(noRemainingSync.kind, "noop", "no remaining tabs leaves direct tag patch unwritten");

  const readySync = planSyncAndTagRemaining({
    directTagPatch: directPatch,
    directTaggedTabCount: 2,
    remainingCount: 2,
    limitOk: true,
  });
  assert.equal(readySync.kind, "tag");
  if (readySync.kind === "tag") {
    assert.deepEqual(readySync.directTagPatch, directPatch);
    assert.equal(readySync.remainingCount, 2);
  }
  const noDirectSync = planSyncAndTagRemaining({
    directTagPatch: null,
    directTaggedTabCount: 0,
    remainingCount: 2,
    limitOk: true,
  });
  assert.equal(noDirectSync.kind, "tag");
  if (noDirectSync.kind === "tag") assert.equal(noDirectSync.directTagPatch, null);

  // COR(14): Diff settings drafts are built from current store values every time the dialog opens.
  const source = {
    processScope: "selected" as const,
    selectedProcessPanelIds: ["a", "stale"],
    domainMergeConfig: { matchMode: "suffix" as const, customPattern: "", minThreshold: 3 },
    exemptPinned: true,
    exemptInternalPages: false,
    preserveSubtrees: true,
    cascadeSelectChildren: false,
    rulesSettings: { treatExistingGroupsAsUnit: false, crossPanelMerge: false, createGroupTabs: false },
    crossPanelMerge: true,
    createGroupTabs: true,
    activePanelId: "a",
    panels: [{ id: "a" }, { id: "b" }],
  };
  const draft = createDiffSettingsDraft(source);
  assert.deepEqual(draft.selectedProcessPanelIds, ["a"], "stale panel ids are dropped from the draft");
  assert.equal(draft.crossPanelMerge, true, "draft reflects the current top-level toggle, not a stale rules copy");
  assert.equal(draft.createGroupTabs, true, "draft reflects the current top-level toggle, not a stale rules copy");
  assert.equal(draft.treatExistingGroupsAsUnit, false);
  assert.equal(draft.domainMatchMode, "suffix");
  assert.equal(draft.domainMinThreshold, 3);
  assert.equal(draft.exemptInternalPages, false);
  assert.equal(draft.cascadeSelectChildren, false);

  const emptySelectionDraft = createDiffSettingsDraft({
    ...source,
    processScope: "selected",
    selectedProcessPanelIds: [],
  });
  assert.deepEqual(emptySelectionDraft.selectedProcessPanelIds, [], "empty selected panels stay empty instead of defaulting to the active panel");

  const noPanelMetaDraft = createDiffSettingsDraft({ ...source, panels: [] });
  assert.deepEqual(noPanelMetaDraft.selectedProcessPanelIds, ["a", "stale"], "missing panel metadata does not drop saved selections");

  const reopened = createDiffSettingsDraft({
    ...source,
    crossPanelMerge: false,
    createGroupTabs: false,
    domainMergeConfig: { matchMode: "full", customPattern: "", minThreshold: 2 },
  });
  assert.equal(reopened.crossPanelMerge, false, "reopening picks up external toggle changes");
  assert.equal(reopened.createGroupTabs, false);
  assert.equal(reopened.domainMatchMode, "full");

  console.log("Process page scope, cluster override, refine session and settings draft tests passed.");
}
