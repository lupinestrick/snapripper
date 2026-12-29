import { buildTabTree } from "../src/services/snapshotParser";
import {
  buildFilteredExportSnapshot,
  computeSnapshotComposition,
  computeSnapshotHealth,
  estimateJsonBytes,
} from "../src/services/snapshotDataService";
import { getDuplicateUrlSet } from "../src/services/treeOperations";
import type { SideberySnapshot, SideberyTab } from "../src/types/sidebery";

export function runSnapshotDataServiceTests() {
  console.log("▶ Running Snapshot Data Service Tests...");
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

  // COR(35): health and composition use the same normalized, deduplicable URL rules.
  const dupTabs: SideberyTab[] = [
    { id: "1", panelId: "main", parentId: -1, lvl: 0, title: "A", url: "https://dup.example/page" },
    { id: "2", panelId: "main", parentId: -1, lvl: 0, title: "A hash", url: "https://dup.example/page#section" },
    { id: "3", panelId: "main", parentId: -1, lvl: 0, title: "Pinned", url: "https://pin.example/", pinned: true },
    { id: "4", panelId: "main", parentId: -1, lvl: 0, title: "Pinned dup", url: "https://pin.example/#x", pinned: true },
  ];
  const dupSnapshot = {
    id: "s",
    time: 1,
    panels: { main: { id: "main", name: "主面板" } },
    windows: { "1": { tabs: dupTabs } },
  } as SideberySnapshot;
  const dupSet = getDuplicateUrlSet(dupTabs);
  const health = computeSnapshotHealth(dupSnapshot, buildTabTree(dupTabs), dupSet, "1");
  assert(
    dupSet.size === 1 &&
      dupSet.has("https://dup.example/page") &&
      health.duplicateTabCount === 2 &&
      health.exemptPinnedCount === 2,
    "computeSnapshotHealth counts hash-normalized duplicates and ignores pinned duplicates"
  );
  const composition = computeSnapshotComposition(dupTabs, dupSet);
  assert(
    composition.duplicateTabCount === 2 && composition.exemptCount === 2,
    "computeSnapshotComposition matches the normalized duplicate URL set"
  );

  // COR(36): panel filtering promotes children instead of leaving dangling parentId.
  const exportTabs: SideberyTab[] = [
    { id: "p1", panelId: "p1", parentId: -1, lvl: 0, title: "P1", url: "https://p1.example/" },
    { id: "c1", panelId: "p1", parentId: "p1", lvl: 1, title: "C1", url: "https://c1.example/" },
    { id: "p2", panelId: "p2", parentId: -1, lvl: 0, title: "P2", url: "https://p2.example/" },
    { id: "c2", panelId: "p1", parentId: "p2", lvl: 1, title: "C2 cross-panel", url: "https://c2.example/" },
  ];
  const exportSnapshot = {
    id: "exp",
    time: 1,
    panels: { p1: { id: "p1", name: "P1" }, p2: { id: "p2", name: "P2" } },
    windows: { "1": { tabs: exportTabs } },
  } as SideberySnapshot;
  const exportTree = buildTabTree(exportTabs);
  const panelFiltered = buildFilteredExportSnapshot(exportSnapshot, exportTree, { panelIds: ["p1"] });
  const panelIds = panelFiltered.tabs.map((t) => String(t.id));
  const promoted = panelFiltered.tabs.find((t) => String(t.id) === "c2");
  assert(
    !panelIds.includes("p2") &&
      panelIds.includes("c2") &&
      promoted?.parentId === -1 &&
      promoted?.lvl === 0 &&
      panelFiltered.tabs.every((t) => t.parentId === -1 || panelIds.includes(String(t.parentId))),
    "buildFilteredExportSnapshot promotes children of panel-filtered parents and removes dangling parentId"
  );

  // COR(36) + COR(74) export side: dedup keeps unique subtree and cleans parentId.
  const dedupTabs: SideberyTab[] = [
    { id: "d1", panelId: "p1", parentId: -1, lvl: 0, title: "Dup1", url: "https://dup.example/x" },
    { id: "d2", panelId: "p1", parentId: -1, lvl: 0, title: "Dup2", url: "https://dup.example/x#hash" },
    { id: "d3", panelId: "p1", parentId: "d2", lvl: 1, title: "Unique", url: "https://unique.example/y" },
  ];
  const dedupSnapshot = {
    id: "dedup",
    time: 1,
    panels: { p1: { id: "p1", name: "P1" } },
    windows: { "1": { tabs: dedupTabs } },
  } as SideberySnapshot;
  const dedupExport = buildFilteredExportSnapshot(dedupSnapshot, buildTabTree(dedupTabs), {
    dedupUrls: true,
  });
  const dedupIds = dedupExport.tabs.map((t) => String(t.id));
  const uniqueChild = dedupExport.tabs.find((t) => String(t.id) === "d3");
  assert(
    dedupIds.includes("d1") &&
      !dedupIds.includes("d2") &&
      dedupIds.includes("d3") &&
      dedupExport.removedDuplicateCount === 1 &&
      uniqueChild?.parentId === -1 &&
      uniqueChild?.lvl === 0 &&
      dedupExport.tabs.every((t) => t.parentId === -1 || dedupIds.includes(String(t.parentId))),
    "buildFilteredExportSnapshot deduplicates on the tree, keeps unique subtrees, and cleans parentId"
  );

  // PFM(20): health estimates size from compact UTF-8 JSON, not pretty output.
  const encoder = new TextEncoder();
  const compactBytes = encoder.encode(JSON.stringify(dupSnapshot)).length;
  const prettyBytes = encoder.encode(JSON.stringify(dupSnapshot, null, 2)).length;
  assert(
    health.estimatedJsonBytes === compactBytes && health.estimatedJsonBytes < prettyBytes,
    "computeSnapshotHealth estimates size from compact JSON bytes instead of pretty-printed output"
  );
  assert(
    estimateJsonBytes({ a: "中文" }) === encoder.encode(JSON.stringify({ a: "中文" })).length,
    "estimateJsonBytes counts UTF-8 bytes of compact JSON"
  );

  // P2: panelStats marks whether each panel appears in sidebar.nav
  const navSnap: SideberySnapshot = {
    id: "nav-test",
    time: 1,
    panels: {
      p_vis: { id: "p_vis", name: "Visible" },
      p_hid: { id: "p_hid", name: "Hidden" },
    },
    sidebar: { nav: ["search", "p_vis", "add_tp"] },
    windows: {
      "1": { tabs: [{ id: "t1", panelId: "p_vis", parentId: -1, lvl: 0, title: "A", url: "https://a.example" }] },
    },
  };
  const navHealth = computeSnapshotHealth(navSnap, buildTabTree(navSnap.windows["1"].tabs), new Set());
  assert(
    navHealth.panelStats.find((p) => p.id === "p_vis")?.inNav === true &&
      navHealth.panelStats.find((p) => p.id === "p_hid")?.inNav === false,
    "computeSnapshotHealth marks panels outside sidebar.nav with inNav=false"
  );

  console.log(`Snapshot Data Service Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  runSnapshotDataServiceTests();
}
