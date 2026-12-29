import assert from "node:assert/strict";
import {
  boardConditionsEqual,
  boardConditionsKey,
  boardStaleMessage,
  buildBoardColumnName,
  countBoardPanelTabs,
  createBoardNameContext,
  createBoardStaleContext,
  evaluateBoardFilterColumn,
  hasBoardConditions,
  isPanelOnlyConditions,
  resolveBoardPanels,
  resolveBoardStaleReasons,
  searchBoardTabs,
  subtreeForBoardPanel,
} from "../src/services/boardColumns";
import {
  parseBoardColumns,
  parseBoardClosedPanels,
  resolveClosedPanels,
} from "../src/services/boardConditions";
import { applyConfigSections, extractConfigSections } from "../src/services/configBackup";
import { useConfigStore } from "../src/store/useConfigStore";
import type { ConfigBackupSource } from "../src/types/backup";
import { buildTabTree } from "../src/services/snapshotParser";
import type { CategorizationRule, SideberySnapshot, SideberyTab } from "../src/types/sidebery";

const GROUP_URL = "moz-extension://x/sidebery/group.html#g";

function tab(partial: Partial<SideberyTab> & { id: string; title: string; url: string }): SideberyTab {
  return {
    panelId: "p1",
    parentId: -1,
    lvl: 0,
    ...partial,
  } as SideberyTab;
}

function rule(id: string, name: string, enabled = true): CategorizationRule {
  return {
    id,
    name,
    enabled,
    scope: "all",
    matchMode: "any",
    minThreshold: 2,
    conditions: [{ id: `${id}_c`, field: "domain", operator: "contains", value: "react.dev" }],
    action: { type: "group", createGroup: true },
  } as CategorizationRule;
}

function snapshot(
  tabs: SideberyTab[],
  panels: SideberySnapshot["panels"],
  nav?: string[]
): SideberySnapshot {
  return {
    id: "board-test",
    time: 1_700_000_000_000,
    panels,
    sidebar: nav ? { nav } : undefined,
    windows: { "1": { tabs } },
  } as unknown as SideberySnapshot;
}

const evalContext = {
  rules: [],
  eligibility: { exemptPinned: false, exemptInternalPages: false },
  aiTabTags: {},
  duplicateUrls: new Set<string>(),
};

export function runBoardColumnsTests(): boolean {
  console.log("▶ Running Workbench Board Column Tests...");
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

  // Two columns are the same column when their conditions normalise to the
  // same thing: trimmed search text, case-insensitive, "all panels" == unset.
  check(() => {
    assert.equal(boardConditionsKey({ query: "  GitHub " }), boardConditionsKey({ query: "github" }));
    assert.equal(boardConditionsKey({ panelId: "  " }), boardConditionsKey({}));
    assert.equal(
      boardConditionsEqual({ onlyPinned: true, onlyDuplicates: false }, { onlyPinned: true }),
      true,
      "false flags are dropped"
    );
    assert.equal(boardConditionsKey({ ruleId: "r1" }) === boardConditionsKey({ ruleId: "r2" }), false);
    assert.equal(hasBoardConditions({ query: "   " }), false, "blank text is not a condition");
    assert.equal(hasBoardConditions({ onlyDuplicates: true }), true);
    assert.equal(isPanelOnlyConditions({ panelId: "p1" }), true);
    assert.equal(isPanelOnlyConditions({ panelId: "p1", onlyPinned: true }), false);
  }, "column conditions normalise to one identity");

  // Panel Columns follow sidebar.nav, then panels missing from nav, then panel
  // ids that only tabs refer to.
  check(() => {
    const tabs = [tab({ id: "1", title: "A", url: "https://a.example/", panelId: "p9" })];
    const snap = snapshot(
      tabs,
      {
        p1: { id: "p1", name: "One" },
        p2: { id: "p2", name: "Two" },
        p3: { id: "p3", name: "Three" },
      },
      ["search", "p3", "p1"]
    );
    assert.deepEqual(
      resolveBoardPanels(snap, tabs).map((p) => [p.id, p.name]),
      [
        ["p3", "Three"],
        ["p1", "One"],
        ["p2", "Two"],
        ["p9", "p9"],
      ],
      "nav order first, then object key order, then tab-only ids named by id"
    );
    assert.deepEqual(resolveBoardPanels(null, tabs), []);
  }, "panel columns follow nav, then object order, then tab-only ids");

  // The automatic name lists every condition in a fixed order and falls back
  // to the cited object's id once that object is gone.
  check(() => {
    const context = createBoardNameContext({
      panels: [{ id: "p1", name: "工作" }],
      rules: [rule("r1", "React 规则")],
      containers: { c1: { id: "c1", name: "工作容器", color: "blue", icon: "" } },
    });
    assert.equal(
      buildBoardColumnName(
        {
          panelId: "p1",
          query: "hooks",
          ruleId: "r1",
          aiTag: "待读",
          containerId: "c1",
          onlyUnmatched: true,
          onlyPinned: true,
          onlyDuplicates: true,
        },
        context
      ),
      "面板：工作 · 搜索：hooks · 规则：React 规则 · #待读 · 容器：工作容器 · 仅未命中 · 仅置顶 · 仅重复"
    );
    assert.equal(
      buildBoardColumnName({ ruleId: "gone", panelId: "gone" }, context),
      "面板：gone · 规则：gone",
      "missing objects fall back to their id"
    );
    assert.equal(buildBoardColumnName({}, context), "");
  }, "automatic column name has a fixed order and falls back to ids");

  // A Filter Column goes stale only when something it cites is really gone:
  // a disabled rule still exists, and a panel id only tabs refer to exists.
  check(() => {
    const context = createBoardStaleContext({
      panels: [
        { id: "p1", name: "One" },
        { id: "p9", name: "p9" },
      ],
      rules: [rule("r1", "Kept", false)],
      containers: { c1: { id: "c1", name: "C", color: "blue", icon: "" } },
      aiTabTags: { "1": ["待读"] },
    });
    assert.deepEqual(
      resolveBoardStaleReasons(
        { panelId: "p9", ruleId: "r1", aiTag: "待读", containerId: "c1" },
        context
      ),
      [],
      "disabled rule, tab-only panel and live tag are not stale"
    );
    assert.deepEqual(
      resolveBoardStaleReasons({ ruleId: "r2", aiTag: "旧标签", containerId: "c2" }, context),
      ["规则「r2」", "AI 标签「#旧标签」", "容器「c2」"],
      "stale reasons keep a fixed order"
    );
    assert.equal(
      boardStaleMessage(["规则「r2」", "容器「c2」"]),
      "引用的 规则「r2」、容器「c2」 已不存在"
    );
  }, "a column is stale only when a cited object is really gone");

  // A Filter Column counts only tabs that match on their own merits: group
  // tabs never count, and ancestors kept for structure are force-expanded.
  check(() => {
    const tabs: SideberyTab[] = [
      tab({ id: "g1", title: "React Group", url: GROUP_URL, isGroup: true }),
      tab({ id: "a", title: "React docs", url: "https://react.dev/a", parentId: "g1", lvl: 1 }),
      tab({ id: "b", title: "Vue", url: "https://vuejs.org/" }),
      tab({ id: "c", title: "React Native", url: "https://reactnative.dev/", panelId: "p2" }),
    ];
    const content = evaluateBoardFilterColumn(buildTabTree(tabs), { query: "react" }, evalContext);
    assert.equal(content.count, 2, "group header and structural ancestors are not counted");
    assert.deepEqual(
      content.tree.map((n) => n.id),
      ["g1", "c"]
    );
    assert.equal(content.forcedExpandedIds.has("g1"), true, "ancestor of a hit stays open");
  }, "filter column counts self-matching tabs only");

  // A Panel Column shows that panel's tabs and nothing else.
  check(() => {
    const tabs: SideberyTab[] = [
      tab({ id: "g1", title: "Group", url: GROUP_URL, isGroup: true }),
      tab({ id: "a", title: "A", url: "https://a.example/", parentId: "g1", lvl: 1 }),
      tab({ id: "b", title: "B", url: "https://b.example/", panelId: "p2" }),
    ];
    const tree = subtreeForBoardPanel(buildTabTree(tabs), "p1");
    assert.deepEqual(
      tree.map((n) => n.id),
      ["g1"]
    );
    assert.deepEqual(
      tree[0].children.map((n) => n.id),
      ["a"]
    );
    assert.equal(countBoardPanelTabs(tree, "p1"), 1, "group headers do not count");
    assert.equal(countBoardPanelTabs(tree, "p2"), 0);
  }, "panel column keeps one panel and counts its tabs without groups");

  // The search box looks at the whole tree, tabs only, in panel column order.
  check(() => {
    const tabs: SideberyTab[] = [
      tab({ id: "t1", title: "alpha one", url: "https://one.example/", panelId: "p2" }),
      tab({ id: "g", title: "alpha group", url: GROUP_URL, isGroup: true }),
      tab({ id: "t2", title: "alpha two", url: "https://two.example/", panelId: "p1" }),
      tab({ id: "t3", title: "beta", url: "https://three.example/alpha", panelId: "p1" }),
    ];
    const snap = snapshot(
      tabs,
      {
        p1: { id: "p1", name: "One" },
        p2: { id: "p2", name: "Two" },
      },
      ["p1", "p2"]
    );
    const panels = resolveBoardPanels(snap, tabs);

    const all = searchBoardTabs(tabs, "ALPHA", panels);
    assert.deepEqual(
      all.results.map((r) => r.id),
      ["t2", "t3", "t1"],
      "panel order, then tree order"
    );
    assert.equal(all.total, 3, "group tabs never appear in results");
    assert.equal(all.results[0].panelName, "One");

    const limited = searchBoardTabs(tabs, "alpha", panels, 2);
    assert.equal(limited.results.length, 2);
    assert.equal(limited.total, 3, "the total is reported even when rows are capped");

    assert.deepEqual(searchBoardTabs(tabs, "   ", panels), { results: [], total: 0, error: null });
  }, "board search covers the whole tree in panel order and reports its total");

  // Stored column definitions are read back exactly, or not at all: a definition
  // the board could never show is dropped rather than shown as something else.
  check(() => {
    const parsed = parseBoardColumns([
      { id: "c1", name: " 我的列 ", closed: true, conditions: { panelId: "p1", query: "  react ", onlyPinned: true } },
      { id: "", conditions: { query: "x" } },
      { id: "c2" },
      "nope",
      { id: "c3", conditions: { onlyPinned: "yes" } },
      { id: "c1", conditions: { query: "other" } },
      { id: "c4", conditions: { query: "x" } },
      { id: "c5", conditions: { query: "x" } },
      { id: "c6", conditions: { panelId: "p1" } },
      { id: "c7", conditions: {} },
    ]);
    assert.deepEqual(parsed, {
      columns: [
        { id: "c1", name: "我的列", closed: true, conditions: { panelId: "p1", query: "react", onlyPinned: true } },
        { id: "c4", conditions: { query: "x" } },
      ],
      dropped: 8,
    });
    assert.deepEqual(parseBoardColumns([]), { columns: [], dropped: 0 });
    assert.equal(parseBoardColumns("nope"), null, "a wrong top-level type is not a list of columns");
    assert.equal(parseBoardColumns(undefined), null);
  }, "stored filter columns are read back exactly or dropped");

  // A closed Panel Column is remembered by panel id and name.
  check(() => {
    const parsed = parseBoardClosedPanels([
      { panelId: "p1", panelName: "One" },
      { panelId: "p2" },
      { panelId: "p1", panelName: "Dup" },
      { panelId: "  " },
      { panelId: "p3", panelName: 5 },
      null,
    ]);
    assert.deepEqual(parsed, {
      panels: [
        { panelId: "p1", panelName: "One" },
        { panelId: "p2", panelName: "p2" },
      ],
      dropped: 4,
    });
    assert.equal(parseBoardClosedPanels({}), null);

    assert.deepEqual(
      resolveClosedPanels(parsed!.panels, [
        { id: "p1", name: "One" },
        { id: "p2", name: "Two" },
        { id: "p3", name: "Three" },
      ]),
      [{ panelId: "p1", panelName: "One" }],
      "a mark survives only while id and name both match"
    );
  }, "closed panel marks are remembered by panel id and name");

  // Board column definitions ride along with the ui section of a config backup.
  check(() => {
    const base = useConfigStore.getState() as ConfigBackupSource;
    const localColumns = [{ id: "local", conditions: { query: "local" } }];
    const localPanels = [{ panelId: "p1", panelName: "One" }];
    const local: ConfigBackupSource = {
      ...base,
      uiSettings: { ...base.uiSettings, boardColumns: localColumns, boardClosedPanels: localPanels },
    };
    const incoming: ConfigBackupSource = {
      ...base,
      uiSettings: {
        ...base.uiSettings,
        boardColumns: [{ id: "incoming", conditions: { query: "incoming" } }],
        boardClosedPanels: [],
      },
    };

    const exported = extractConfigSections(incoming);
    assert.deepEqual(exported.ui.boardColumns, incoming.uiSettings.boardColumns, "export carries the definitions");
    assert.deepEqual(exported.ui.boardClosedPanels, []);

    const replaced = applyConfigSections(local, {
      ui: { boardColumns: exported.ui.boardColumns, boardClosedPanels: [] },
    });
    assert.deepEqual(
      replaced.patch.uiSettings?.boardColumns,
      [{ id: "incoming", conditions: { query: "incoming" } }],
      "a valid array replaces the stored definitions wholesale"
    );
    assert.deepEqual(replaced.patch.uiSettings?.boardClosedPanels, []);

    const broken = applyConfigSections(local, {
      ui: { workbenchDensity: "comfortable", boardColumns: "nope", boardClosedPanels: 7 },
    });
    assert.equal(broken.patch.uiSettings?.workbenchDensity, "comfortable");
    assert.deepEqual(
      broken.patch.uiSettings?.boardColumns,
      localColumns,
      "a wrong top-level type keeps the local definitions"
    );
    assert.deepEqual(broken.patch.uiSettings?.boardClosedPanels, localPanels);
    assert.ok(broken.warnings.some((w) => w.includes("ui.boardColumns")));
    assert.ok(broken.warnings.some((w) => w.includes("ui.boardClosedPanels")));

    const partial = applyConfigSections(local, {
      ui: { boardColumns: [{ id: "ok", conditions: { query: "q" } }, { id: "", conditions: {} }] },
    });
    assert.deepEqual(
      partial.patch.uiSettings?.boardColumns,
      [{ id: "ok", conditions: { query: "q" } }],
      "unusable entries are dropped"
    );
    assert.ok(partial.warnings.some((w) => w.includes("ui.boardColumns")));

    const absent = applyConfigSections(local, { ui: { workbenchDensity: "comfortable" } });
    assert.deepEqual(
      absent.patch.uiSettings?.boardColumns,
      localColumns,
      "a backup without the key leaves them untouched"
    );
    assert.deepEqual(absent.patch.uiSettings?.boardClosedPanels, localPanels);
  }, "board column definitions survive config backup export and import");

  console.log(`Workbench Board Column Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
