import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CLUSTER_POLICY_PRESETS,
  applyGranularityPreset,
  matchClusterPolicyPreset,
  normalizeClusterPolicy,
} from "../src/types/ai";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import {
  buildTagGroupingPhase1Report,
  buildTagGroupingRefineOptions,
  buildRefineFingerprint,
  isInspectorRefineResultCurrent,
} from "../src/services/processRefineSession";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";
import { buildTabTree } from "../src/services/snapshotParser";
import { filterTreeWithMatchCount } from "../src/services/treeOperations";
import {
  collectTreeSearchMatchIds,
  estimateChangesGroupHeight,
  filterTreeByMatchIds,
  getDiffTreeLayout,
} from "../src/services/diffTreeSearch";
import { computeOverviewHeavyAnalytics } from "../src/services/overviewAnalyticsCache";
import {
  flattenVisibleTree,
  getRowScrollTopToReveal,
  getTreeKeyNavigation,
  resolveActiveRowId,
} from "../src/components/editor/treeViewLogic";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

export function runWorkbenchProcessP2Tests(): boolean {
  console.log("▶ Running Workbench & Process UI P2 (ticket 15) Tests...");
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
  /* COR(58): granularity presets preserve structural protection         */
  /* ------------------------------------------------------------------ */

  check(() => {
    const custom = normalizeClusterPolicy({
      ...CLUSTER_POLICY_PRESETS.balanced,
      protectGroupSubtrees: false,
      protectTreeSubtrees: false,
    });
    const coarse = applyGranularityPreset(custom, "coarse");
    assert.equal(coarse.maxClusters, CLUSTER_POLICY_PRESETS.coarse.maxClusters, "coarse preset parameters applied");
    assert.equal(coarse.pathBucketMode, "domain");
    assert.equal(coarse.protectGroupSubtrees, false, "protectGroupSubtrees is preserved");
    assert.equal(coarse.protectTreeSubtrees, false, "protectTreeSubtrees is preserved");

    const fine = applyGranularityPreset(undefined, "fine");
    assert.deepEqual(fine, normalizeClusterPolicy(CLUSTER_POLICY_PRESETS.fine));

    const preserved = normalizeClusterPolicy({
      ...CLUSTER_POLICY_PRESETS.balanced,
      protectTreeSubtrees: false,
    });
    assert.equal(
      matchClusterPolicyPreset(preserved),
      "balanced",
      "structural protection flags are orthogonal to preset detection"
    );
    assert.equal(
      matchClusterPolicyPreset(normalizeClusterPolicy({ ...CLUSTER_POLICY_PRESETS.fine, protectGroupSubtrees: false })),
      "fine"
    );
  }, "applyGranularityPreset keeps structural protection flags and matchClusterPolicyPreset ignores them");

  check(() => {
    const processPage = readSource("src/components/process/ProcessPage.tsx");
    assert.match(processPage, /applyGranularityPreset\(/, "ProcessPage granularity switch uses shared preset helper");
    assert.doesNotMatch(
      processPage,
      /setUISettings\(\{\s*clusterPolicy:\s*\{\s*\.\.\.CLUSTER_POLICY_PRESETS\[g\]\s*\}\s*\}\)/,
      "ProcessPage must not overwrite the whole policy with a hardcoded preset"
    );
    const clusterSettings = readSource("src/components/cluster/ClusterSettingsModal.tsx");
    assert.match(clusterSettings, /applyGranularityPreset\(/, "ClusterSettingsModal preset switch uses shared helper");
    assert.match(
      clusterSettings,
      /props\.onChangeClusterCoupling\(true\)/,
      "reset defaults resets the tag coupling switch"
    );
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    assert.match(aiPage, /applyGranularityPreset\(/, "AIPage granularity switch uses shared helper");
  }, "all granularity entry points share the preset helper and reset restores coupling");

  /* ------------------------------------------------------------------ */
  /* COR(60): tags synced on apply roll back with undo                   */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tab = (id: string, title: string, parentId: string | number = -1): SideberyTab => ({
      id,
      panelId: "main",
      parentId,
      lvl: parentId === -1 ? 0 : 1,
      title,
      url: `https://example.com/${id}`,
    });
    const makeSnapshot = (tabs: SideberyTab[]): SideberySnapshot =>
      ({
        id: "ticket15-undo-tags",
        time: 1_700_000_000_000,
        panels: { main: { id: "main", name: "Main" } },
        windows: { "1": { tabs } },
      }) as unknown as SideberySnapshot;

    const store = useSnapshotStore.getState();
    store.clearAllCache();
    store.loadSnapshot(
      JSON.stringify(makeSnapshot([tab("t1", "One"), tab("t2", "Two")])),
      "tags.json"
    );
    useSnapshotStore.setState({ aiTabTags: { t1: ["Old"] }, aiTagFilter: null });

    const nextSnapshot = makeSnapshot([
      tab("t1", "One"),
      tab("t2", "Two"),
      tab("group_1", "Group"),
    ]);
    useSnapshotStore.getState().applySnapshotUpdate(nextSnapshot, "apply", { t2: ["Synced"] });

    const afterApply = useSnapshotStore.getState();
    assert.deepEqual(afterApply.aiTabTags, { t1: ["Old"], t2: ["Synced"] }, "apply merges synced tags atomically");
    assert.equal(afterApply.rawSnapshot, nextSnapshot);

    useSnapshotStore.getState().undo();
    const afterUndo = useSnapshotStore.getState();
    assert.notEqual(afterUndo.rawSnapshot, nextSnapshot, "undo restores the previous snapshot");
    assert.deepEqual(afterUndo.aiTabTags, { t1: ["Old"] }, "undo rolls back tags synced during apply");

    useSnapshotStore.getState().redo();
    const afterRedo = useSnapshotStore.getState();
    assert.equal(afterRedo.rawSnapshot, nextSnapshot, "redo restores the applied snapshot");
    assert.deepEqual(afterRedo.aiTabTags, { t1: ["Old"], t2: ["Synced"] }, "redo restores synced tags");
    useSnapshotStore.getState().clearAllCache();
  }, "applySnapshotUpdate merges synced tags and undo/redo roll them back together with the snapshot");

  check(() => {
    const processPage = readSource("src/components/process/ProcessPage.tsx");
    const applyStart = processPage.indexOf("const handleConfirmApply = () =>");
    const applyBlock = processPage.slice(applyStart, applyStart + 1400);
    assert.match(
      applyBlock,
      /applySnapshotUpdate\(diffResults\.newSnapshot,\s*"执行处理中心变更",\s*tagPatch\)/,
      "ProcessPage passes the synced tag patch into applySnapshotUpdate"
    );
    assert.doesNotMatch(
      applyBlock,
      /mergeAiTabTags\(tagPatch\)/,
      "ProcessPage no longer writes synced tags outside the undo history"
    );
  }, "ProcessPage applies synced tags through the undo-aware store action");

  /* ------------------------------------------------------------------ */
  /* COR(57): AI tag grouping phase 1 honours scope/policy/priors        */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tab = (id: string, panelId: string, title: string, url: string): SideberyTab => ({
      id,
      panelId,
      parentId: -1,
      lvl: 0,
      title,
      url,
    });
    const scopedTabs = [
      tab("a1", "a", "Alpha guide", "https://alpha.example/1"),
      tab("a2", "a", "Beta guide", "https://beta.example/1"),
      tab("a3", "a", "Docs one", "https://docs.rs/one"),
      tab("a4", "a", "Docs two", "https://docs.rs/two"),
    ];
    const panels = {
      a: { id: "a", name: "Panel A" },
      b: { id: "b", name: "Panel B" },
    };

    assert.equal(
      buildTagGroupingPhase1Report({
        tabs: scopedTabs,
        panels,
        granularity: "balanced",
        couplingEnabled: false,
      }),
      null,
      "coupling disabled skips phase 1"
    );

    const defaultReport = buildTagGroupingPhase1Report({
      tabs: scopedTabs,
      panels,
      granularity: "balanced",
      couplingEnabled: true,
    });
    assert.ok(defaultReport, "coupling enabled builds a report");
    assert.equal(defaultReport!.nonExemptCount, scopedTabs.length, "report counts scoped tabs only");
    const scopedIds = new Set(scopedTabs.map((t) => String(t.id)));
    assert.ok(
      defaultReport!.clusters.every((c) => c.tabIds.every((id) => scopedIds.has(String(id)))),
      "no cluster references tabs outside the process scope"
    );
    assert.deepEqual(
      defaultReport!.activePanels.map((p) => p.id),
      ["a"],
      "panels outside the process scope are not represented"
    );

    // User clustering policy: raising minClusterSize to 3 dissolves the 2-tab docs.rs cluster.
    const policyReport = buildTagGroupingPhase1Report({
      tabs: scopedTabs,
      panels,
      granularity: "balanced",
      couplingEnabled: true,
      clusterPolicy: { ...CLUSTER_POLICY_PRESETS.balanced, minClusterSize: 3 },
    });
    assert.ok(policyReport);
    const defaultMultiTab = defaultReport!.clusters.filter((c) => c.tabCount > 1);
    const policyMultiTab = policyReport!.clusters.filter((c) => c.tabCount > 1);
    assert.ok(
      defaultMultiTab.length > policyMultiTab.length,
      "custom minClusterSize from the user policy changes phase 1 clustering"
    );

    // Topic tag priors: two unmatched cross-domain tabs with the same topic tag cluster together.
    const tagReport = buildTagGroupingPhase1Report({
      tabs: scopedTabs,
      panels,
      granularity: "balanced",
      couplingEnabled: true,
      topicTagsByTab: { a1: ["AI"], a2: ["AI"] },
    });
    const topicCluster = tagReport!.clusters.find((c) => c.cohesionReason === "semantic_topic");
    assert.ok(topicCluster, "topic tag priors create a semantic_topic cluster");
    assert.deepEqual([...topicCluster!.tabIds].sort(), ["a1", "a2"]);
    assert.ok(topicCluster!.aiTags?.some((t) => t.includes("AI")), "cluster carries the coupled tag summary");

    const options = buildTagGroupingRefineOptions({
      topicTagsByTab: { a1: ["AI"] },
      includeTailClusters: false,
      protectHubDomains: false,
    });
    assert.deepEqual(options, {
      topicTagsByTab: { a1: ["AI"] },
      includeTailClusters: false,
      protectHubDomains: false,
    });
  }, "AI tag grouping phase 1 uses scoped tabs, clustering policy, tag priors and hub protection");

  check(() => {
    const processPage = readSource("src/components/process/ProcessPage.tsx");
    const start = processPage.indexOf("const handleRunAITagGrouping = async () =>");
    const block = processPage.slice(start, start + 7000);
    assert.match(block, /buildTagGroupingPhase1Report\(/, "ProcessPage uses the scoped phase 1 report builder");
    assert.match(block, /const targetTabs = scopedTabs/, "phase 1 uses scopedTabs instead of all tabs");
    assert.match(block, /tabs:\s*targetTabs/, "report, tagging and classification receive the scoped tabs");
    assert.match(block, /topicTagsByTab:\s*effectiveTopicTags/, "refine call receives scoped topic tag priors");
    assert.match(block, /buildTagGroupingRefineOptions\(/, "refine/prior options use the shared helper");
    assert.match(block, /protectHubDomains/, "hub domain protection is forwarded to priors");
    assert.doesNotMatch(block, /flattenTabTree\(rootNodes\)/, "tag grouping no longer expands all tabs");
  }, "ProcessPage wires AI tag grouping to scoped tabs and priors");

  /* ------------------------------------------------------------------ */
  /* COR(59): inspector AI refine discards stale results and can abort   */
  /* ------------------------------------------------------------------ */

  check(() => {
    const snapshot = {
      id: "inspector-refine",
      time: 1,
      panels: { a: { id: "a", name: "A" } },
      windows: { "1": { tabs: [] } },
    } as unknown as SideberySnapshot;
    const expected = buildRefineFingerprint({
      baseSnapshot: snapshot,
      scopeKey: '["all",["a"]]',
      granularity: "balanced",
      tabIds: ["1", "2"],
    });
    assert.equal(
      isInspectorRefineResultCurrent(expected, {
        baseSnapshot: snapshot,
        scopeKey: '["all",["a"]]',
        granularity: "balanced",
        tabIds: ["2", "1"],
      }),
      true,
      "same snapshot/scope/granularity/tabs accepts the result"
    );
    assert.equal(
      isInspectorRefineResultCurrent(expected, {
        baseSnapshot: { ...snapshot },
        scopeKey: '["all",["a"]]',
        granularity: "balanced",
        tabIds: ["1", "2"],
      }),
      false,
      "snapshot change discards the result"
    );
    assert.equal(
      isInspectorRefineResultCurrent(expected, {
        baseSnapshot: snapshot,
        scopeKey: '["selected",["a"]]',
        granularity: "balanced",
        tabIds: ["1", "2"],
      }),
      false,
      "scope change discards the result"
    );
    assert.equal(
      isInspectorRefineResultCurrent(expected, {
        baseSnapshot: snapshot,
        scopeKey: '["all",["a"]]',
        granularity: "fine",
        tabIds: ["1", "2"],
      }),
      false,
      "granularity change discards the result"
    );
    assert.equal(
      isInspectorRefineResultCurrent(expected, {
        baseSnapshot: null,
        scopeKey: '["all",["a"]]',
        granularity: "balanced",
        tabIds: ["1", "2"],
      }),
      false,
      "missing snapshot discards the result"
    );
  }, "inspector refine result validity rejects snapshot, scope and granularity changes");

  check(() => {
    const controller = readSource("src/components/cluster/useClusterRefineController.ts");
    const processPage = readSource("src/components/process/ProcessPage.tsx");
    assert.match(controller, /AbortController\(/, "shared refine controller uses an AbortController");
    assert.match(controller, /refineControllerRef/, "shared refine controller tracks its controller");
    assert.match(controller, /signal:\s*controller\.signal/, "refine request receives the abort signal");
    assert.match(controller, /isInspectorRefineResultCurrent\(/, "refine result is validated against the live fingerprint");
    assert.match(controller, /已放弃本次 AI 精炼结果/, "stale result warns the user");
    const cancelStart = controller.indexOf("const cancelRefine");
    const cancelBlock = controller.slice(cancelStart, cancelStart + 200);
    assert.match(cancelBlock, /\.abort\(\)/, "cancel aborts the in-flight refine request");
    assert.match(processPage, /onCancelAIRefine=\{cancelAIRefine\}/, "inspector receives the cancel handler");
    const micro = readSource("src/components/cluster/MicroClusterInspectorModal.tsx");
    assert.match(micro, /onCancelAIRefine/, "inspector modal exposes cancel prop");
    assert.match(micro, /取消精炼/, "inspector modal renders a cancel refine control");
    assert.match(micro, /disabled=\{isRefining\}/, "granularity switch is disabled while refining");
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    assert.match(aiPage, /useClusterRefineController\(/, "AIPage shares useClusterRefineController");
    assert.match(aiPage, /refineProgress=\{architectClusterRefine\.refineProgress\}/, "AIPage passes refineProgress");
    assert.match(aiPage, /onCancelAIRefine=\{architectClusterRefine\.cancelRefine\}/, "AIPage passes cancel handler");
  }, "inspector AI refine validates staleness, passes abort signal and supports cancel");

  /* ------------------------------------------------------------------ */
  /* COR(61)(62)(63): destructive confirmations and abort availability    */
  /* ------------------------------------------------------------------ */

  check(() => {
    const batchBar = readSource("src/components/editor/BatchBar.tsx");
    assert.match(batchBar, /confirmAction/, "BatchBar imports confirmAction");
    const deleteStart = batchBar.indexOf("const handleDeleteSelected");
    assert.ok(deleteStart >= 0, "BatchBar defines a delete confirmation handler");
    const deleteBlock = batchBar.slice(deleteStart, deleteStart + 800);
    assert.match(deleteBlock, /confirmAction\(/, "batch delete asks for confirmation");
    assert.match(deleteBlock, /destructive:\s*true/, "batch delete confirmation is destructive");
    assert.match(deleteBlock, /validSelectedIds\.size/, "confirmation message mentions the selected count");
    assert.match(deleteBlock, /deleteSelected\(\)/, "confirmed delete invokes deleteSelected");
    assert.match(batchBar, /onClick=\{handleDeleteSelected\}/, "delete button uses the confirmation handler");
    assert.doesNotMatch(batchBar, /onClick=\{deleteSelected\}/, "delete button no longer deletes immediately");
  }, "BatchBar confirms destructive batch deletion with the selected count");

  check(() => {
    const settings = readSource("src/components/editor/WorkbenchSettingsModal.tsx");
    assert.match(settings, /confirmAction/, "WorkbenchSettingsModal imports confirmAction");
    const clearStart = settings.indexOf("const handleClearAiTabTags");
    assert.ok(clearStart >= 0, "WorkbenchSettingsModal defines a clear-tags handler");
    const clearBlock = settings.slice(clearStart, clearStart + 900);
    assert.match(clearBlock, /confirmAction\(/, "clear AI tags asks for confirmation");
    assert.match(clearBlock, /destructive:\s*true/, "clear AI tags confirmation is destructive");
    assert.match(clearBlock, /clearAiTabTags\(\)/, "confirmed clear empties AI tags");
    const clearButtonStart = settings.indexOf("清空打标");
    const clearButtonBlock = settings.slice(Math.max(0, clearButtonStart - 700), clearButtonStart);
    assert.match(clearButtonBlock, /disabled=\{isTagging\}/, "clear tags is disabled while tagging is running");
    assert.match(
      settings,
      /disabled=\{\(!isTagging && !taggingConfig\.enabled\) \|\| !rawSnapshot \|\| allTabs\.length === 0\}/,
      "tagging toggle button stays clickable for abort while tagging is running"
    );

    const filterModal = readSource("src/components/editor/WorkbenchFilterModal.tsx");
    assert.match(filterModal, /confirmAction/, "WorkbenchFilterModal imports confirmAction");
    assert.match(filterModal, /handleClearAiTags/, "WorkbenchFilterModal uses a confirmation handler for clear tags");
    assert.match(filterModal, /aiTaggingTask\.isRunning/, "WorkbenchFilterModal disables clear tags while tagging runs");
    assert.match(filterModal, /disabled=\{[^}]*aiTaggingTask\.isRunning/, "clear tags button is disabled during tagging");
  }, "clear AI tags confirms and is disabled during tagging; abort stays clickable after disabling tagging");

  check(() => {
    const settingsPage = readSource("src/components/settings/SettingsPage.tsx");
    const clearStart = settingsPage.indexOf("const handleClearSettingsAiTabTags");
    assert.ok(clearStart >= 0, "SettingsPage defines a clear-tags confirmation handler");
    const clearBlock = settingsPage.slice(clearStart, clearStart + 700);
    assert.match(clearBlock, /if \(settingsIsTagging\) return;/, "clear AI tags handler guards against running tagging");
    assert.match(clearBlock, /confirmAction\(/, "SettingsPage clear AI tags asks for confirmation");
    assert.match(clearBlock, /destructive:\s*true/, "SettingsPage clear AI tags confirmation is destructive");
    assert.match(clearBlock, /settingsTaggedCount/, "SettingsPage clear confirmation mentions the tagged-tab count");
    assert.match(clearBlock, /此操作不可撤销/, "SettingsPage clear confirmation explains irreversibility");
    assert.match(clearBlock, /clearSettingsAiTabTags\(\)/, "confirmed clear empties AI tags");

    const clearButtonStart = settingsPage.indexOf("清空打标");
    const clearButtonBlock = settingsPage.slice(Math.max(0, clearButtonStart - 500), clearButtonStart);
    assert.match(clearButtonBlock, /onClick=\{handleClearSettingsAiTabTags\}/, "clear button uses the confirmation handler");
    assert.match(clearButtonBlock, /disabled=\{settingsIsTagging\}/, "clear tags is disabled while tagging is running");
    assert.doesNotMatch(
      settingsPage,
      /onClick=\{\(\) => \{\s*clearSettingsAiTabTags\(\)/,
      "clear tags is no longer invoked immediately"
    );

    assert.match(
      settingsPage,
      /disabled=\{\(!settingsIsTagging && !taggingConfig\.enabled\) \|\| !taggingSnapshot \|\| taggingAllTabs\.length === 0\}/,
      "settings tagging toggle button stays clickable for abort while tagging is running"
    );
    assert.match(
      settingsPage,
      /title=\{!settingsIsTagging && !taggingConfig\.enabled \? "请先在右上角开启 AI 标签页打标" : undefined\}/,
      "settings tagging button tooltip only prompts to enable when not tagging"
    );
  }, "SettingsPage clear AI tags confirms and is disabled during tagging; abort stays clickable after disabling tagging");

  /* ------------------------------------------------------------------ */
  /* PFM(9): debounced search + single-pass filter/match/expand          */
  /* ------------------------------------------------------------------ */

  check(() => {
    const groupUrl = "moz-extension://x/sidebery/group.html#g";
    const tabs: SideberyTab[] = [
      { id: "root", panelId: "p1", parentId: -1, lvl: 0, title: "Root Group", url: groupUrl, isGroup: true },
      { id: "mid", panelId: "p1", parentId: "root", lvl: 1, title: "Mid Group", url: groupUrl, isGroup: true },
      { id: "deep", panelId: "p1", parentId: "mid", lvl: 2, title: "Deep Match", url: "https://example.com/deep" },
      { id: "other", panelId: "p1", parentId: -1, lvl: 0, title: "Other", url: "https://other.example/page" },
    ] as SideberyTab[];
    const tree = buildTabTree(tabs);

    const filtered = filterTreeWithMatchCount(tree, "Deep Match", { panelId: "p1" });
    assert.equal(filtered.matchCount, 1, "matchCount counts only self-matching tabs");
    assert.deepEqual(
      [...filtered.forcedExpandedIds].sort(),
      ["mid", "root"],
      "single traversal returns ancestor ids that must be force-expanded"
    );

    const unfiltered = filterTreeWithMatchCount(tree, "", { panelId: "p1" });
    assert.equal(unfiltered.matchCount, 4, "empty query matches every tab in one traversal");
    assert.equal(unfiltered.tree[0], tree[0], "unchanged subtrees reuse original node references");
    assert.deepEqual(
      [...unfiltered.forcedExpandedIds].sort(),
      ["mid", "root"],
      "ancestors with matching descendants are reported in the same traversal"
    );
  }, "filterTreeWithMatchCount computes matches and forced ancestors in a single pass");

  check(() => {
    const searchFilter = readSource("src/components/editor/SearchFilter.tsx");
    assert.match(searchFilter, /const SEARCH_DEBOUNCE_MS = 1[0-9]{2}/, "search debounce delay is defined");
    assert.match(searchFilter, /useState\(searchQuery\)/, "search input keeps a local draft value");
    assert.match(searchFilter, /setTimeout\(/, "search commits are debounced with a timer");
    assert.match(searchFilter, /value=\{draftSearchQuery\}/, "input renders the local draft value");

    const workbench = readSource("src/components/editor/WorkbenchView.tsx");
    assert.match(workbench, /forcedExpandedIds=\{/, "WorkbenchView forwards the single-pass forced expansion ids");
    assert.match(workbench, /filteredResult\.forcedExpandedIds/, "WorkbenchView reuses filterTreeWithMatchCount output");
    const treeView = readSource("src/components/editor/TabTreeView.tsx");
    assert.match(treeView, /providedForcedExpandedIds/, "TabTreeView accepts precomputed forced expansion ids");
  }, "search input debounces and workbench reuses single-pass filter results without re-evaluating predicates");

  /* ------------------------------------------------------------------ */
  /* PFM(18) + UI(3): Diff tree search precompute, stable height, narrow */
  /* ------------------------------------------------------------------ */

  check(() => {
    const groupUrl = "moz-extension://x/sidebery/group.html#g";
    const tabs: SideberyTab[] = [
      { id: "root", panelId: "p1", parentId: -1, lvl: 0, title: "Root Group", url: groupUrl, isGroup: true },
      { id: "mid", panelId: "p1", parentId: "root", lvl: 1, title: "Mid Group", url: groupUrl, isGroup: true },
      { id: "deep", panelId: "p1", parentId: "mid", lvl: 2, title: "Deep Match", url: "https://example.com/deep" },
      { id: "other", panelId: "p1", parentId: -1, lvl: 0, title: "Other", url: "https://other.example/page" },
    ] as SideberyTab[];
    const tree = buildTabTree(tabs);

    assert.equal(collectTreeSearchMatchIds(tree, ""), null, "empty query disables filtering");
    const matchIds = collectTreeSearchMatchIds(tree, "deep match");
    assert.ok(matchIds);
    assert.deepEqual([...matchIds!].sort(), ["deep", "mid", "root"], "ancestors of a match are included");
    assert.deepEqual(
      filterTreeByMatchIds(tree, matchIds).map((n) => n.id),
      ["root"],
      "top-level filter keeps only nodes whose subtree matches"
    );
    assert.equal(
      filterTreeByMatchIds(tree, matchIds)[0].children[0].children[0].id,
      "deep",
      "nested filtering is driven by the precomputed id set"
    );

    const narrow = getDiffTreeLayout(true);
    assert.equal(narrow.stacked, true);
    assert.equal(narrow.gridTemplateColumns, "minmax(0, 1fr)", "narrow diff stacks trees in a single column");
    const wide = getDiffTreeLayout(false);
    assert.equal(wide.stacked, false);
    assert.equal(wide.gridTemplateColumns, "minmax(0, 1fr) minmax(0, 1fr)", "wide diff keeps two columns");
    assert.equal(estimateChangesGroupHeight(tree[0]), 44 + Math.min(tree[0].children.length * 24, 260));
  }, "diff tree search precomputes match ids and narrow layout stacks columns");

  check(() => {
    for (const file of ["src/components/process/DiffHopupModal.tsx", "src/components/ai/AIDiffModal.tsx"]) {
      const src = readSource(file);
      assert.match(src, /collectTreeSearchMatchIds\(/, `${file} precomputes search match ids`);
      assert.match(src, /filterTreeByMatchIds\(/, `${file} filters tree levels by precomputed ids`);
      assert.doesNotMatch(src, /function nodeMatchesSearch/, `${file} no longer recursively scans subtrees per level`);
      assert.match(src, /useState\(false\);\s*$/m.test(src) ? /const \[expandAllTree, setExpandAllTree\] = useState\(false\)/ : /const \[expandAllTree, setExpandAllTree\] = useState\(false\)/, `${file} defaults tree to collapsed instead of mounting every node`);
      assert.doesNotMatch(src, /setCollapsed\(!expandAll\)/, `${file} no longer syncs expandAll via per-node effects`);
      assert.match(src, /getDiffTreeLayout\(isNarrowScreen\)/, `${file} stacks diff trees on narrow screens`);
      assert.match(src, /estimateHeight=\{estimateChangesGroupHeight\}/, `${file} uses a stable module-level height estimator`);
    }
    const aiDiff = readSource("src/components/ai/AIDiffModal.tsx");
    assert.match(aiDiff, /estimateHeight=\{estimateNewPanelHeight\}/, "AIDiffModal panel masonry uses a stable estimator");
  }, "DiffHopupModal and AIDiffModal precompute search, default collapsed, stabilize heights and stack on narrow screens");

  /* ------------------------------------------------------------------ */
  /* PFM(19): Overview analytics cached per snapshot reference & deferred */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs: SideberyTab[] = [
      { id: "t1", panelId: "main", parentId: -1, lvl: 0, title: "Example One", url: "https://example.com/a" },
      { id: "t2", panelId: "main", parentId: -1, lvl: 0, title: "Example Two", url: "https://example.com/b" },
    ] as SideberyTab[];
    const makeSnap = (id: string): SideberySnapshot =>
      ({
        id,
        time: 1_700_000_000_000,
        panels: { main: { id: "main", name: "Main" } },
        windows: { "1": { tabs } },
      }) as unknown as SideberySnapshot;
    const rootNodes = buildTabTree(tabs);
    const snapA = makeSnap("overview-a");
    const params = {
      rawSnapshot: snapA,
      initialSnapshot: snapA,
      activeWindowId: "1",
      rootNodes,
      tabs,
      rules: [],
      exemptPinned: true,
      exemptInternalPages: true,
    };
    const first = computeOverviewHeavyAnalytics(params);
    const second = computeOverviewHeavyAnalytics(params);
    assert.equal(first.clusterReport, second.clusterReport, "cluster report cached for identical snapshot refs");
    assert.equal(first.baselineDiff, second.baselineDiff, "baseline diff cached for identical snapshot refs");
    assert.equal(first.ruleEligibleCount, 2, "rule eligibility computed from tabs");
    assert.equal(first.unmatchedRuleCount, 2, "unmatched count reflects missing rules");

    const snapB = makeSnap("overview-b");
    const third = computeOverviewHeavyAnalytics({ ...params, rawSnapshot: snapB, initialSnapshot: snapB });
    assert.notEqual(third.clusterReport, first.clusterReport, "new snapshot ref recomputes cluster report");
    assert.notEqual(third.baselineDiff, first.baselineDiff, "new snapshot ref recomputes baseline diff");

    const overview = readSource("src/components/layout/OverviewHopup.tsx");
    assert.match(overview, /computeOverviewHeavyAnalytics\(/, "OverviewHopup delegates heavy analytics to cached helper");
    assert.match(overview, /setTimeout\(/, "heavy analytics deferred past first paint");
    assert.match(overview, /startTransition\(/, "heavy analytics state update wrapped in startTransition");
    assert.doesNotMatch(overview, /clusterSnapshotTabs\(allTabs/, "no synchronous clustering in render memo");
    assert.doesNotMatch(overview, /previewRulesOnTabs\(allTabs/, "no synchronous rule preview in render memo");
    assert.doesNotMatch(overview, /compareSnapshotsBaseline\(initialSnapshot/, "no synchronous baseline diff in render memo");
  }, "OverviewHopup caches heavy analytics by snapshot ref and defers computation");

  /* ------------------------------------------------------------------ */
  /* A11Y(8): tree roving tabindex, arrow/Home/End navigation, focus     */
  /* ------------------------------------------------------------------ */

  check(() => {
    const groupUrl = "moz-extension://x/sidebery/group.html#g";
    const tabs: SideberyTab[] = [
      { id: "root", panelId: "p1", parentId: -1, lvl: 0, title: "Root", url: groupUrl, isGroup: true },
      { id: "mid", panelId: "p1", parentId: "root", lvl: 1, title: "Mid", url: groupUrl, isGroup: true },
      { id: "deep", panelId: "p1", parentId: "mid", lvl: 2, title: "Deep", url: "https://example.com/deep" },
      { id: "other", panelId: "p1", parentId: -1, lvl: 0, title: "Other", url: "https://other.example/" },
    ] as SideberyTab[];
    const tree = buildTabTree(tabs);
    const expanded = flattenVisibleTree(tree, new Set(["root", "mid"]));
    assert.deepEqual(expanded.map((i) => i.node.id), ["root", "mid", "deep", "other"]);
    const collapsed = flattenVisibleTree(tree, new Set());

    assert.equal(resolveActiveRowId(expanded, null), "root", "falls back to first row");
    assert.equal(resolveActiveRowId(expanded, "mid"), "mid", "keeps existing active row");
    assert.equal(resolveActiveRowId(expanded, "gone"), "root", "falls back when active row disappears");
    assert.equal(resolveActiveRowId([], "x"), null);

    assert.deepEqual(getTreeKeyNavigation(expanded, "root", "ArrowDown"), { nextActiveId: "mid" });
    assert.equal(getTreeKeyNavigation(expanded, "root", "ArrowUp"), null, "ArrowUp on first row is a no-op");
    assert.deepEqual(getTreeKeyNavigation(expanded, "deep", "ArrowUp"), { nextActiveId: "mid" });
    assert.deepEqual(getTreeKeyNavigation(expanded, "deep", "Home"), { nextActiveId: "root" });
    assert.deepEqual(getTreeKeyNavigation(expanded, "root", "End"), { nextActiveId: "other" });
    assert.deepEqual(getTreeKeyNavigation(expanded, "root", "ArrowLeft"), { collapseId: "root" });
    assert.deepEqual(getTreeKeyNavigation(expanded, "deep", "ArrowLeft"), { nextActiveId: "mid" });
    assert.deepEqual(getTreeKeyNavigation(expanded, "mid", "ArrowRight"), { nextActiveId: "deep" });
    assert.deepEqual(getTreeKeyNavigation(collapsed, "root", "ArrowRight"), { expandId: "root" });
    assert.equal(getTreeKeyNavigation(collapsed, "other", "ArrowRight"), null, "leaf ArrowRight is a no-op");

    assert.equal(getRowScrollTopToReveal(0, 32, 0, 320), null, "visible row needs no scroll");
    assert.equal(getRowScrollTopToReveal(10, 32, 0, 320), 32, "row below viewport scrolls into view");
    assert.equal(getRowScrollTopToReveal(0, 32, 100, 320), 0, "row above viewport scrolls to top");

    const treeView = readSource("src/components/editor/TabTreeView.tsx");
    assert.match(treeView, /resolveActiveRowId\(/, "TabTreeView resolves roving active row");
    assert.match(treeView, /getTreeKeyNavigation\(/, "TabTreeView uses shared tree keyboard helper");
    assert.match(treeView, /tabIndex=\{isActive \? 0 : -1\}/, "only the active row is in the tab order");
    assert.match(treeView, /aria-activedescendant=/, "container exposes aria-activedescendant");
    assert.match(treeView, /pendingFocusIdRef/, "pending focus restored after virtual window changes");
    assert.doesNotMatch(treeView, /tabIndex=\{0\}/, "no row hardcodes tabIndex 0");
  }, "tree view implements roving tabindex, arrow/Home/End navigation and focus restoration");

  /* ------------------------------------------------------------------ */
  /* A11Y(13): toggle buttons expose aria-pressed                        */
  /* ------------------------------------------------------------------ */

  check(() => {
    const settings = readSource("src/components/editor/WorkbenchSettingsModal.tsx");
    assert.match(settings, /aria-pressed=\{active\}/, "layout option buttons expose pressed state");

    const snapshot = readSource("src/components/layout/SnapshotFileHopupModal.tsx");
    assert.match(snapshot, /aria-pressed=\{scopeMode === "all"\}/, "export scope all button exposes pressed state");
    assert.match(snapshot, /aria-pressed=\{scopeMode === "selected"\}/, "export scope selected button exposes pressed state");
    assert.match(snapshot, /aria-pressed=\{comparePanelFilter === "all"\}/, "compare panel filter exposes pressed state");

    const processPage = readSource("src/components/process/ProcessPage.tsx");
    assert.match(processPage, /aria-pressed=\{selected\}/, "pipeline preset cards expose pressed state");

    const diffHopup = readSource("src/components/process/DiffHopupModal.tsx");
    assert.match(diffHopup, /aria-pressed=\{viewMode === "changes"\}/, "diff view button exposes pressed state");
    assert.match(diffHopup, /aria-pressed=\{viewMode === "tree"\}/, "diff tree view button exposes pressed state");
    assert.match(diffHopup, /aria-pressed=\{clusterGranularity === g\.id\}/, "granularity chips expose pressed state");

    const aiDiff = readSource("src/components/ai/AIDiffModal.tsx");
    assert.match(aiDiff, /aria-pressed=\{isActive\}/, "AI diff panel strip buttons expose pressed state");

    const inspector = readSource("src/components/cluster/MicroClusterInspectorModal.tsx");
    assert.match(inspector, /aria-pressed=\{active\}/, "inspector filter pills expose pressed state");

    const workbench = readSource("src/components/editor/WorkbenchView.tsx");
    assert.match(workbench, /aria-pressed=\{!panelFilter\}/, "horizontal strip all item exposes pressed state");
    assert.match(workbench, /aria-pressed=\{panelFilter === p\.id\}/, "horizontal strip panel item exposes pressed state");
    assert.match(workbench, /aria-pressed=\{active\}/, "vertical panel rail item exposes pressed state");

    const diffSettings = readSource("src/components/process/DiffSettingsModal.tsx");
    assert.match(diffSettings, /aria-pressed=\{localMatchMode === mode\.id\}/, "domain match mode buttons expose pressed state");
    assert.match(diffSettings, /aria-pressed=\{localScope === opt\.id\}/, "scope buttons expose pressed state");
  }, "toggle/select buttons across workbench and process UI expose aria-pressed");

  /* ------------------------------------------------------------------ */
  /* A11Y(12): remaining form controls have accessible names             */
  /* ------------------------------------------------------------------ */

  check(() => {
    const snapshot = readSource("src/components/layout/SnapshotFileHopupModal.tsx");
    assert.match(snapshot, /aria-label="过滤变更标签"/, "snapshot compare filter input has accessible name");
    assert.match(snapshot, /aria-label="粘贴 Sidebery 快照 JSON 内容"/, "snapshot paste textarea has accessible name");
    assert.match(snapshot, /htmlFor="snapshot-export-base-name"/, "export filename label is associated");
    assert.match(snapshot, /id="snapshot-export-base-name"/, "export filename input has matching id");
    assert.match(snapshot, /aria-label="导出文件名称"/, "export filename input has accessible name");

    const diffHopup = readSource("src/components/process/DiffHopupModal.tsx");
    assert.match(diffHopup, /aria-label="搜索标签标题、域名或新建分组"/, "diff search input has accessible name");

    const aiDiff = readSource("src/components/ai/AIDiffModal.tsx");
    assert.match(aiDiff, /aria-label=\{strategy === "panel" && viewMode === "changes" \? "搜索新建面板名、标签标题或来源面板" : "搜索标签标题、域名或新建分类"\}/, "AI diff search input has accessible name");

    const inspector = readSource("src/components/cluster/MicroClusterInspectorModal.tsx");
    assert.match(inspector, /aria-label="搜索簇 ID、名称、域名或标题"/, "inspector search input has accessible name");
    assert.match(inspector, /aria-label="清空搜索"/, "inspector clear icon button has accessible name");
    assert.match(inspector, /aria-label="簇名称"/, "inspector rename input has accessible name");

    const diffSettings = readSource("src/components/process/DiffSettingsModal.tsx");
    assert.match(diffSettings, /aria-label="自定义正则提取规则"/, "custom regex input has accessible name");
    assert.match(diffSettings, /aria-label="同域名成组阈值"/, "domain threshold input has accessible name");

    const rulesPage = readSource("src/components/rules/RulesPage.tsx");
    assert.match(rulesPage, /aria-label="搜索规则名称、域名或关键词"/, "rule search input has accessible name");
    assert.match(rulesPage, /aria-label="测试 URL"/, "rule tester URL input has accessible name");
    assert.match(rulesPage, /aria-label="测试标题"/, "rule tester title input has accessible name");
  }, "remaining workbench/process/rules form controls have accessible names");

  /* ------------------------------------------------------------------ */
  /* UI(4) + UI(5): Bento adaptive bottom grid, BatchBar toolbar layout  */
  /* ------------------------------------------------------------------ */

  check(() => {
    const bento = readSource("src/components/process/ProcessBentoView.tsx");
    assert.match(
      bento,
      /grid-cols-1 gap-4 lg:grid-cols-\[280px_1fr\]/,
      "Command Rail view uses a responsive 1-column to 2-pane split layout"
    );

    const batchBar = readSource("src/components/editor/BatchBar.tsx");
    assert.match(batchBar, /role="toolbar"/, "batch bar exposes toolbar role");
    assert.match(batchBar, /aria-label="批量操作"/, "batch bar has accessible name");
    assert.match(batchBar, /\babsolute\b/, "batch bar is positioned within the main canvas");
    assert.match(batchBar, /max-w-\[calc\(100%-1\.5rem\)\]/, "batch bar constrained to container width");
    assert.match(batchBar, /\bflex-wrap\b/, "batch bar wraps on narrow widths");
    assert.match(batchBar, /\bjustify-center\b/, "batch bar items stay centered when wrapped");
    assert.match(batchBar, /aria-label="取消选择"/, "cancel selection button has accessible name");

    const workbench = readSource("src/components/editor/WorkbenchView.tsx");
    assert.match(workbench, /className="[^"]*\brelative\b[^"]*"[\s\S]{0,400}<TabTreeView/, "main canvas is positioning context for BatchBar");
  }, "Bento bottom row adapts to card count and BatchBar is a wrapping accessible toolbar");

  console.log(`Workbench & Process UI P2 Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
