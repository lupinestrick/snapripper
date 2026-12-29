import {
  parseSnapshot,
  buildTabTree,
  flattenTabTree,
  serializeSnapshot,
  isGroupTab,
} from "../src/services/snapshotParser";
import { MOCK_SIDEBERY_SNAPSHOT } from "../src/utils/mockSnapshot";

export function runSnapshotParserTests() {
  console.log("▶ Running Snapshot Parser Tests...");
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

  const jsonStr = serializeSnapshot(MOCK_SIDEBERY_SNAPSHOT);
  const result = parseSnapshot(jsonStr);
  assert(result.totalTabs > 0, `Parsed snapshot contains ${result.totalTabs} tabs`);
  assert(result.totalWindows === 1, "Parsed snapshot has 1 window");

  const tabs = result.snapshot.windows["1"].tabs;
  const tree = buildTabTree(tabs);
  assert(tree.length > 0, `Built tab tree with ${tree.length} root nodes`);

  const nodeWithChildren = tree.find((n) => n.children.length > 0);
  assert(!!nodeWithChildren, `Found parent node with ${nodeWithChildren?.children.length} children`);

  const flattened = flattenTabTree(tree);
  assert(flattened.length === tabs.length, `Flattened tree has ${flattened.length} tabs, matching original ${tabs.length}`);

  const originalPinned = tabs.filter((t) => t.pinned).length;
  const flattenedPinned = flattened.filter((t) => t.pinned).length;
  assert(originalPinned === flattenedPinned, `Pinned tabs count preserved (${flattenedPinned})`);

  const v5Input = JSON.stringify({
    ver: "5.2.0",
    panels: { main: { id: "main", name: "Main" } },
    sidebar: { nav: ["main"] },
    tabs: [[[{ url: "https://old.example.com", title: "Old Tab", panelId: "main" }]]],
  });
  const parsedV5 = parseSnapshot(v5Input).snapshot;
  const editedV5 = {
    ...parsedV5,
    windows: {
      "1": {
        tabs: [{ id: "1", url: "https://edited.example.com", title: "Edited Tab", panelId: "main", parentId: -1, lvl: 0 }],
      },
    },
  };
  const exportedV5 = JSON.parse(serializeSnapshot(editedV5, true));
  assert(
    Array.isArray(exportedV5.tabs) &&
      exportedV5.tabs[0]?.[0]?.[0]?.url === "https://edited.example.com" &&
      !exportedV5.windows &&
      !exportedV5.rawTabsFormat,
    "serializeSnapshot exports edited v5 tabs and strips internal windows/rawTabsFormat"
  );

  // --- Ticket 14 regressions ---

  // COR(32): ordinary web URLs containing group.html are not group tabs.
  assert(
    isGroupTab({ url: "https://example.com/group.html" }) === false &&
      isGroupTab({ url: "https://example.com/docs/group.html?x=1" }) === false,
    "isGroupTab ignores ordinary web URLs containing group.html"
  );
  assert(
    isGroupTab({ url: "moz-extension://abc/sidebery/group.html#Dev" }) === true &&
      isGroupTab({ url: "about:blank#group" }) === true &&
      isGroupTab({ url: "group:dev" }) === true &&
      isGroupTab({ url: "https://example.com/", isGroup: true }) === true,
    "isGroupTab accepts explicit Sidebery group markers"
  );
  const plainGroupHtmlParsed = parseSnapshot(
    JSON.stringify({
      windows: {
        "1": {
          tabs: [
            { id: 1, panelId: "main", parentId: -1, lvl: 0, title: "Group How-To", url: "https://example.com/group.html" },
          ],
        },
      },
    })
  ).snapshot.windows["1"].tabs[0];
  assert(
    plainGroupHtmlParsed.isGroup === false && plainGroupHtmlParsed.title === "Group How-To",
    "parseSnapshot does not treat ordinary group.html web pages as group tabs"
  );

  // COR(73): duplicate ids keep the first node and warn; parent cycles become roots.
  const dupIdWarnings: string[] = [];
  const dupIdTree = buildTabTree(
    [
      { id: 1, panelId: "main", parentId: -1, lvl: 0, title: "First", url: "https://first.example/" },
      { id: 1, panelId: "main", parentId: -1, lvl: 0, title: "Second", url: "https://second.example/" },
      { id: 2, panelId: "main", parentId: 1, lvl: 1, title: "Child", url: "https://child.example/" },
    ] as any,
    dupIdWarnings
  );
  const dupIdFlat = flattenTabTree(dupIdTree);
  assert(
    dupIdFlat.length === 2 &&
      dupIdFlat.filter((t) => String(t.id) === "1").length === 1 &&
      dupIdFlat.find((t) => String(t.id) === "1")?.url === "https://first.example/" &&
      String(dupIdFlat.find((t) => String(t.id) === "2")?.parentId) === "1" &&
      dupIdWarnings.length >= 1,
    "buildTabTree keeps the first duplicate id, attaches children once, and records a warning"
  );

  const cycleWarnings: string[] = [];
  const cycleTree = buildTabTree(
    [
      { id: 11, panelId: "main", parentId: 11, lvl: 3, title: "Self", url: "https://self.example/" },
      { id: 21, panelId: "main", parentId: 22, lvl: 2, title: "A", url: "https://a.example/" },
      { id: 22, panelId: "main", parentId: 21, lvl: 2, title: "B", url: "https://b.example/" },
      { id: 23, panelId: "main", parentId: 21, lvl: 3, title: "C", url: "https://c.example/" },
      { id: 24, panelId: "main", parentId: 23, lvl: 4, title: "D", url: "https://d.example/" },
    ] as any,
    cycleWarnings
  );
  const cycleFlat = flattenTabTree(cycleTree);
  const selfNode = cycleFlat.find((t) => String(t.id) === "11");
  const aNode = cycleFlat.find((t) => String(t.id) === "21");
  const bNode = cycleFlat.find((t) => String(t.id) === "22");
  const cNode = cycleFlat.find((t) => String(t.id) === "23");
  const dNode = cycleFlat.find((t) => String(t.id) === "24");
  assert(
    cycleFlat.length === 5 &&
      selfNode?.parentId === -1 &&
      selfNode?.lvl === 0 &&
      aNode?.parentId === -1 &&
      aNode?.lvl === 0 &&
      bNode?.parentId === -1 &&
      bNode?.lvl === 0 &&
      String(cNode?.parentId) === "21" &&
      cNode?.lvl === 1 &&
      String(dNode?.parentId) === "23" &&
      dNode?.lvl === 2 &&
      cycleWarnings.length >= 2,
    "buildTabTree promotes self-referencing and ancestor-cycle tabs to roots without dropping tabs"
  );

  // PFM(10): parsed snapshot must not retain the raw v5 nested tabs array.
  const v5Result = parseSnapshot(v5Input);
  assert(
    v5Result.snapshot.rawTabsFormat === true &&
      !Object.prototype.hasOwnProperty.call(v5Result.snapshot, "tabs") &&
      v5Result.snapshot.windows["1"].tabs.length === 1 &&
      v5Result.snapshot.windows["1"].tabs[0].url === "https://old.example.com",
    "parseSnapshot strips raw v5 tabs while keeping normalized windows and rawTabsFormat"
  );
  assert(
    (v5Result.allSnapshots || []).every(
      (s: any) => !Object.prototype.hasOwnProperty.call(s, "tabs")
    ),
    "parseSnapshot does not retain raw v5 tabs in allSnapshots"
  );

  // P0-1: native v5 snapshot without top-level `panels` must not leak `panels` on export,
  // while preserving newly added/renamed panels inside `sidebar.panels` without touching `sidebar.nav`.
  const nativeV5Input = JSON.stringify({
    id: "native-v5",
    time: 1700000000000,
    sidebar: {
      nav: ["search", "p_active", "add_tp"],
      panels: {
        p_active: { id: "p_active", name: "Active", type: 2 },
        p_hidden: { id: "p_hidden", name: "Hidden", type: 2 },
      },
    },
    tabs: [[[{ url: "https://a.example.com", title: "A", panelId: "p_active" }]]],
  });
  const parsedNativeV5 = parseSnapshot(nativeV5Input).snapshot;
  const editedNativeV5 = {
    ...parsedNativeV5,
    panels: {
      ...(parsedNativeV5.panels || {}),
      p_active: { id: "p_active", name: "Active Renamed", type: 2 },
      p_new: { id: "p_new", name: "New Panel", type: 2 },
    },
  };
  const exportedNativeV5 = JSON.parse(serializeSnapshot(editedNativeV5, true));
  assert(
    !Object.prototype.hasOwnProperty.call(exportedNativeV5, "panels") &&
      exportedNativeV5.sidebar?.panels?.p_active?.name === "Active Renamed" &&
      exportedNativeV5.sidebar?.panels?.p_new?.name === "New Panel" &&
      exportedNativeV5.sidebar?.panels?.p_hidden?.name === "Hidden" &&
      JSON.stringify(exportedNativeV5.sidebar?.nav) === JSON.stringify(["search", "p_active", "add_tp"]),
    "serializeSnapshot merges panel edits into sidebar.panels, keeps nav intact, and strips top-level panels for v5"
  );
  assert(
    parsedNativeV5.sidebar?.panels?.p_active?.name === "Active" &&
      !parsedNativeV5.sidebar?.panels?.p_new,
    "serializeSnapshot does not mutate caller snapshot.sidebar.panels"
  );
  const noSidebarV5 = parseSnapshot(
    JSON.stringify({
      ver: "5.2.0",
      panels: { main: { id: "main", name: "Main" } },
      tabs: [[[{ url: "https://no-sidebar.example.com", title: "NS", panelId: "main" }]]],
    })
  ).snapshot;
  const exportedNoSidebarV5 = JSON.parse(serializeSnapshot(noSidebarV5, true));
  assert(
    !Object.prototype.hasOwnProperty.call(exportedNoSidebarV5, "panels") &&
      exportedNoSidebarV5.sidebar?.panels?.main?.name === "Main",
    "serializeSnapshot creates sidebar.panels when missing on v5 export and strips top-level panels"
  );

  console.log(`Snapshot Parser Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  runSnapshotParserTests();
}
