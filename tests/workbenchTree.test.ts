import assert from "node:assert/strict";
import { buildTabTree } from "../src/services/snapshotParser";
import {
  buildTreeFilterPredicate,
  collectAncestorIdsWithMatchingDescendants,
  filterTreeWithMatchCount,
} from "../src/services/treeOperations";
import { flattenVisibleTree, isRowLevelKeyTarget } from "../src/components/editor/treeViewLogic";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";

function tab(partial: Partial<SideberyTab> & { id: string; title: string; url: string }): SideberyTab {
  return {
    panelId: "p1",
    parentId: -1,
    lvl: 0,
    ...partial,
  } as SideberyTab;
}

function makeSnapshot(tabs: SideberyTab[], panels?: SideberySnapshot["panels"]): SideberySnapshot {
  return {
    id: "snapshot-test",
    time: 1_700_000_000_000,
    panels: panels || {
      p1: { id: "p1", name: "Panel 1" },
      p2: { id: "p2", name: "Panel 2" },
    },
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

export function runWorkbenchTreeTests(): boolean {
  console.log("▶ Running Workbench Tree Expansion, Selection & Keyboard Tests...");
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

  // COR(15): search/filter hits deep in a collapsed tree must be revealed by
  // force-expanding the ancestor chain, and visible matching rows must match
  // the reported match count.
  check(() => {
    const groupUrl = "moz-extension://x/sidebery/group.html#g";
    const tabs: SideberyTab[] = [
      tab({ id: "root", title: "Root Group", url: groupUrl, isGroup: true }),
      tab({ id: "mid", title: "Mid Group", url: groupUrl, isGroup: true, parentId: "root", lvl: 1 }),
      tab({ id: "deep", title: "Deep Match", url: "https://example.com/deep", parentId: "mid", lvl: 2 }),
      tab({ id: "other", title: "Other", url: "https://other.example/page" }),
    ];
    const tree = buildTabTree(tabs);
    const options = { panelId: "p1" };
    const filtered = filterTreeWithMatchCount(tree, "Deep Match", options);
    assert.equal(filtered.matchCount, 1, "matchCount counts only self-matching tabs");

    const matches = buildTreeFilterPredicate("Deep Match", options);
    const forced = collectAncestorIdsWithMatchingDescendants(filtered.tree, matches);
    assert.deepEqual([...forced].sort(), ["mid", "root"], "ancestor chain of a deep hit is force-expanded");

    const flat = flattenVisibleTree(filtered.tree, new Set<string>(), forced);
    const visibleIds = flat.map((item) => item.node.id);
    assert.ok(visibleIds.includes("deep"), "deep matched row is visible even when expandedIds is empty");
    const visibleMatches = flat.filter((item) => matches(item.node.tab)).length;
    assert.equal(visibleMatches, filtered.matchCount, "visible matching rows equal the reported match count");

    // Without an active filter, ancestors stay collapsed.
    const collapsed = flattenVisibleTree(tree, new Set<string>());
    assert.deepEqual(collapsed.map((item) => item.node.id), ["root", "other"], "unfiltered collapsed tree hides descendants");
  }, "filter hits deep in collapsed tree auto-expand ancestors and match count");

  // COR(16): changing panel/search/filter prunes selection to visible tabs and
  // batch mutations never touch hidden tabs.
  check(() => {
    const store = useSnapshotStore.getState();
    store.clearAllCache();
    store.loadSnapshot(
      JSON.stringify(
        makeSnapshot([
          tab({ id: "1", title: "Alpha", url: "https://alpha.example/", panelId: "p1" }),
          tab({ id: "2", title: "Beta", url: "https://beta.example/", panelId: "p1" }),
          tab({ id: "3", title: "Gamma", url: "https://gamma.example/", panelId: "p2" }),
        ])
      ),
      "selection.json"
    );

    useSnapshotStore.getState().selectTab("3");
    assert.ok(useSnapshotStore.getState().selectedIds.has("3"));
    useSnapshotStore.getState().setActivePanelId("p1");
    assert.equal(useSnapshotStore.getState().selectedIds.has("3"), false, "panel switch drops selections outside the panel");
    useSnapshotStore.getState().deleteSelected();
    const tabsAfterDelete = useSnapshotStore.getState().rawSnapshot!.windows["1"].tabs;
    assert.ok(tabsAfterDelete.some((t) => String(t.id) === "3"), "hidden tab is not deleted by batch delete");

    useSnapshotStore.getState().setActivePanelId(null);
    useSnapshotStore.getState().selectTab("2");
    useSnapshotStore.getState().selectTab("3", true);
    useSnapshotStore.getState().setSearchQuery("Beta");
    assert.deepEqual([...useSnapshotStore.getState().selectedIds], ["2"], "search prunes selection to visible hits");
    useSnapshotStore.getState().setSearchQuery("");

    useSnapshotStore.getState().selectTab("1");
    useSnapshotStore.getState().selectTab("3", true);
    useSnapshotStore.getState().setActivePanelId("p2");
    assert.deepEqual([...useSnapshotStore.getState().selectedIds], ["3"], "panel switch keeps only visible selections");

    useSnapshotStore.getState().setActivePanelId(null);
    useSnapshotStore.setState({ aiTabTags: { "1": ["TagA"], "3": ["TagB"] } });
    useSnapshotStore.getState().selectTab("1");
    useSnapshotStore.getState().selectTab("3", true);
    useSnapshotStore.getState().setAiTagFilter("TagB");
    assert.deepEqual([...useSnapshotStore.getState().selectedIds], ["3"], "AI tag filter prunes selection to visible hits");
    useSnapshotStore.getState().setAiTagFilter(null);
    useSnapshotStore.getState().clearAllCache();
  }, "filter changes prune selection and batch actions ignore hidden tabs");

  // A11Y(3): row-level Enter/Space/Arrow handlers only fire for the row itself.
  check(() => {
    const row = { tagName: "DIV" };
    const expandButton = { tagName: "BUTTON" };
    const checkboxInput = { tagName: "INPUT" };
    assert.equal(isRowLevelKeyTarget(row, row), true, "row itself is handled by the row key handler");
    assert.equal(isRowLevelKeyTarget(expandButton, row), false, "expand button keydown is not hijacked by the row");
    assert.equal(isRowLevelKeyTarget(checkboxInput, row), false, "checkbox input keydown is not hijacked by the row");
  }, "row-level keyboard handler ignores events from nested controls");

  console.log(`Workbench Tree Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
