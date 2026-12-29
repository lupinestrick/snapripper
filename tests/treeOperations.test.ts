import { buildTabTree, flattenTabTree } from "../src/services/snapshotParser";
import {
  filterTree,
  filterTreeWithMatchCount,
  buildTreeFilterPredicate,
  getDuplicateUrlSet,
  getTabDedupKey,
  isTabInDuplicateSet,
  normalizeUrlForDedup,
  batchDeleteNodes,
  batchUpdatePanel,
  reorganizeTreeIntoCategories,
  reorganizeTabsIntoPanels,
  deduplicateTreeNodes,
  pruneEmptyGroups,
} from "../src/services/treeOperations";
import {
  cleanUrlForAI,
  extractDomain,
  getRedactSensitiveForAI,
  isExemptUrl,
  parseCustomExemptPatterns,
  redactSensitiveTextForAI,
  setRedactSensitiveForAI,
} from "../src/utils/urlHelper";
import { buildWorkbenchRulePredicate } from "../src/services/ruleEngine";
import { DEFAULT_RULES } from "../src/constants/rulePresets";
import { MOCK_SIDEBERY_SNAPSHOT } from "../src/utils/mockSnapshot";

export function runTreeOperationsTests() {
  console.log("▶ Running Tree Operations Tests...");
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

  const tabs = MOCK_SIDEBERY_SNAPSHOT.windows["1"].tabs;
  const tree = buildTabTree(tabs);

  // MOCK_SIDEBERY_SNAPSHOT places its 2 duplicate URLs in different containers (firefox-container-1 vs default).
  const crossContainerDuplicates = getDuplicateUrlSet(tabs, { respectContainer: false });
  assert(crossContainerDuplicates.size >= 2, `Detected ${crossContainerDuplicates.size} cross-container duplicate URLs`);
  assert(getDuplicateUrlSet(tabs).size === 0, "Container-aware default treats different containers as distinct");

  const rootToDelete = tree.find((n) => n.children.length > 0);
  if (rootToDelete) {
    const childrenCount = rootToDelete.children.length;
    const initialRootCount = tree.length;
    const deleteSet = new Set([rootToDelete.id]);
    const afterDelete = batchDeleteNodes(tree, deleteSet, false);

    assert(
      afterDelete.length === initialRootCount - 1 + childrenCount,
      "Deleted root node promoted its children to root level"
    );
  }

  const classificationMap = new Map<string, string>();
  classificationMap.set("201", "前端开发");
  classificationMap.set("204", "前端开发");
  classificationMap.set("301", "AI研究");

  const categories = ["前端开发", "AI研究"];
  const categorizedTree = reorganizeTreeIntoCategories(tree, classificationMap, categories);

  const devHeader = categorizedTree.find((n) => n.categoryName === "前端开发");
  assert(!!devHeader, "Found '前端开发' category header node");

  if (devHeader) {
    const node201 = devHeader.children.find((c) => String(c.tab.id) === "201");
    assert(!!node201, "Node 201 placed inside '前端开发' category");
    assert(
      (node201?.children.length ?? 0) >= 2,
      `Subtree intact! Node 201 retained its ${node201?.children.length} children under category header`
    );
  }

  const pinnedFiltered = filterTree(tree, "", { showOnlyPinned: true });
  assert(
    pinnedFiltered.length > 0 && pinnedFiltered.every((n) => !!n.tab.pinned),
    "filterTree with showOnlyPinned returns only pinned tabs"
  );

  const devRulePredicate = buildWorkbenchRulePredicate(DEFAULT_RULES, { ruleId: "rule_dev" });
  const devRuleFiltered = flattenTabTree(filterTree(tree, "", { tabPredicate: devRulePredicate }));
  assert(
    devRuleFiltered.length > 0 && devRuleFiltered.some((t) => t.url.includes("github.com")),
    "filterTree with buildWorkbenchRulePredicate(ruleId) matches target rule tabs"
  );

  const devOnlyRules = DEFAULT_RULES.filter((r) => r.id === "rule_dev");
  const unmatchedPredicate = buildWorkbenchRulePredicate(devOnlyRules, { onlyUnmatched: true });
  const unmatchedTree = filterTree(tree, "", { tabPredicate: unmatchedPredicate });
  const unmatchedFlattened = flattenTabTree(unmatchedTree);
  const directUnmatchedHits = unmatchedFlattened.filter((t) => unmatchedPredicate!(t));
  assert(
    directUnmatchedHits.length > 0 &&
      directUnmatchedHits.some((t) => t.url.includes("bilibili.com")) &&
      directUnmatchedHits.every((t) => !t.pinned && !t.url.includes("github.com") && !t.url.startsWith("about:")),
    "filterTree with buildWorkbenchRulePredicate(onlyUnmatched) excludes matched, exempt, and pinned tabs"
  );

  // selectAll must not select ancestors that filterTree keeps only for structure.
  const structuralTabs: any[] = [
    { id: 9001, panelId: "main", parentId: -1, lvl: 0, title: "Parent", url: "https://parent.example/" },
    { id: 9002, panelId: "dev", parentId: 9001, lvl: 1, title: "Child", url: "https://child.example/" },
  ];
  const structuralTree = buildTabTree(structuralTabs);
  const panelPredicate = buildTreeFilterPredicate("", { panelId: "dev" });
  const visibleTree = filterTree(structuralTree, "", { panelId: "dev" });
  const visibleFlat = flattenTabTree(visibleTree);
  assert(
    visibleFlat.some((t) => String(t.id) === "9001"),
    "filterTree keeps unmatched ancestor for structure"
  );

  const selectedIds = new Set<string>();
  (function collect(nodes: typeof structuralTree) {
    for (const n of nodes) {
      if (panelPredicate(n.tab)) selectedIds.add(n.id);
      if (n.children.length > 0) collect(n.children);
    }
  })(structuralTree);
  assert(
    !selectedIds.has("9001") && selectedIds.has("9002"),
    "selectAll predicate excludes structural ancestors and keeps matching descendants"
  );

  const searchPredicate = buildTreeFilterPredicate("child");
  assert(
    !searchPredicate(structuralTabs[0]) && searchPredicate(structuralTabs[1]),
    "buildTreeFilterPredicate applies search to the tab itself"
  );

  // Generated header IDs must be unique across repeated / per-panel runs and
  // must never collide with existing tab IDs.
  const runA = reorganizeTreeIntoCategories(tree, classificationMap, categories);
  const runB = reorganizeTreeIntoCategories(tree, classificationMap, categories);
  const generatedHeaderIds = [...runA, ...runB]
    .filter((n) => n.isCategoryHeader)
    .map((n) => n.id);
  assert(
    new Set(generatedHeaderIds).size === generatedHeaderIds.length,
    "Generated category header IDs stay unique across repeated runs"
  );

  const originalIds = new Set(flattenTabTree(tree).map((t) => String(t.id)));
  assert(
    generatedHeaderIds.every((id) => !originalIds.has(id)),
    "Generated header IDs never collide with existing tab IDs"
  );

  const nonGroupTree = reorganizeTreeIntoCategories(tree, classificationMap, categories, {
    createGroupTab: false,
  });
  const nonGroupHeader = nonGroupTree.find((n) => n.categoryName === "前端开发");
  assert(
    !!nonGroupHeader && nonGroupHeader.id.startsWith("cat_header_"),
    "Non-group category headers use a prefixed, collision-safe ID"
  );
  const uncategorizedHeader = nonGroupTree.find((n) => n.categoryName === "未分类");
  assert(
    !!uncategorizedHeader && uncategorizedHeader.id.startsWith("cat_uncat_"),
    "Uncategorized header uses a prefixed, collision-safe ID"
  );

  // --- Tree semantics: preserved units stay out of categories ---
  const groupTabs: any[] = [
    {
      id: 8001,
      panelId: "main",
      parentId: -1,
      lvl: 0,
      title: "Group A",
      url: "moz-extension://abc/sidebery/group.html#Group%20A",
      isGroup: true,
    },
    { id: 8002, panelId: "main", parentId: 8001, lvl: 1, title: "Child", url: "https://example.com/a" },
    { id: 8003, panelId: "main", parentId: -1, lvl: 0, title: "Loose", url: "https://example.com/b" },
  ];
  const groupTree = buildTabTree(groupTabs);
  const groupMap = new Map<string, string>([
    ["8002", "CatA"],
    ["8003", "CatA"],
  ]);

  const organized = reorganizeTreeIntoCategories(groupTree, groupMap, ["CatA"], {
    createGroupTab: true,
  });
  const catHeader = organized.find((n) => n.categoryName === "CatA");
  const groupUnderCat = catHeader?.children.find((c) => String(c.id) === "8001");
  assert(
    !!groupUnderCat,
    "Group root is categorized when its descendants agree on a category"
  );
  assert(
    !!groupUnderCat && groupUnderCat.children.some((c) => String(c.id) === "8002"),
    "Group subtree remains intact under the category header"
  );

  const preserved = reorganizeTreeIntoCategories(groupTree, groupMap, ["CatA"], {
    createGroupTab: true,
    preserveTabIds: new Set(["8002"]),
  });
  const preservedGroup = preserved.find((n) => String(n.id) === "8001");
  assert(
    !!preservedGroup &&
      !preserved.some(
        (n) =>
          n.categoryName === "CatA" &&
          n.children.some((c) => String(c.id) === "8001")
      ),
    "preserveTabIds keeps a unit out of category headers"
  );
  assert(
    preservedGroup?.tab.panelId === "main" &&
      preservedGroup?.tab.parentId === -1 &&
      preservedGroup?.tab.lvl === 0,
    "Preserved unit keeps its original panel/parent/lvl"
  );

  const metaOrganized = reorganizeTreeIntoCategories(groupTree, groupMap, ["CatA"], {
    createGroupTab: true,
    categoryMeta: new Map([
      ["CatA", { targetPanelId: "panel_x", color: "#123456", createGroup: false }],
    ]),
  });
  const metaHeader = metaOrganized.find((n) => n.categoryName === "CatA");
  assert(
    metaHeader?.tab.panelId === "panel_x" &&
      metaHeader?.isGroup === false &&
      metaHeader?.tab.customColor === "#123456",
    "categoryMeta applies targetPanelId/color/createGroup"
  );

  // Nested descendant panelId & lvl propagation when a group moves across panels
  const metaGroupNode = metaHeader?.children.find((c) => String(c.id) === "8001");
  const metaGrandChild = metaGroupNode?.children.find((c) => String(c.id) === "8002");
  assert(
    metaGroupNode?.tab.panelId === "panel_x" &&
      metaGroupNode?.tab.lvl === 1 &&
      metaGrandChild?.tab.panelId === "panel_x" &&
      metaGrandChild?.tab.lvl === 2 &&
      String(metaGrandChild?.tab.parentId) === "8001",
    "reorganizeTreeIntoCategories recursively updates panelId and lvl on deep descendants"
  );

  // Duplicate category names must merge into one bucket/header; iterating raw
  // names would build two headers over the same children and duplicate tab ids.
  const duplicateCategoryTree = reorganizeTreeIntoCategories(
    tree,
    classificationMap,
    ["前端开发", "前端开发"]
  );
  const duplicateCategoryIds = flattenTabTree(duplicateCategoryTree).map((t) =>
    String(t.id)
  );
  assert(
    new Set(duplicateCategoryIds).size === duplicateCategoryIds.length,
    "Duplicate category names do not duplicate tab ids"
  );
  assert(
    duplicateCategoryTree.filter((n) => n.categoryName === "前端开发").length === 1,
    "Duplicate category names produce a single header"
  );

  // Custom exempt patterns (domain, IP prefix, URL path prefix)
  const parsedPatterns = parseCustomExemptPatterns("localhost\n192.168., github.com/my-org，localhost");
  assert(
    parsedPatterns.length === 3 &&
      parsedPatterns.includes("localhost") &&
      parsedPatterns.includes("192.168.") &&
      parsedPatterns.includes("github.com/my-org"),
    "parseCustomExemptPatterns splits newlines/commas and deduplicates"
  );
  assert(
    isExemptUrl("http://localhost:3000/app", false, parsedPatterns) === true &&
      isExemptUrl("http://192.168.1.10/admin", false, parsedPatterns) === true &&
      isExemptUrl("https://github.com/my-org/repo", false, parsedPatterns) === true &&
      isExemptUrl("https://github.com/other/repo", false, parsedPatterns) === false,
    "isExemptUrl matches custom domains, prefixes, and path prefixes"
  );
  assert(
    isExemptUrl("file:///C:/Users/test/doc.pdf", false) === true &&
      isExemptUrl("FILE:///C:/Users/test/doc.pdf", false) === true &&
      isExemptUrl("data:text/html,<h1>Hi</h1>", false) === true &&
      isExemptUrl("blob:https://example.com/uuid", false) === true &&
      extractDomain("file:///C:/Users/test/doc.pdf") === "file:" &&
      extractDomain("FILE:///C:/Users/test/doc.pdf") === "file:" &&
      extractDomain("data:text/html,<h1>Hi</h1>") === "data:" &&
      extractDomain("blob:https://example.com/uuid") === "blob:",
    "file:, data:, and blob: URLs are exempted and return bare protocol domains"
  );

  // Dedup retention strategies (first, last, deepest) and empty group pruning
  const dedupFixtureTabs = [
    { id: 1001, title: "Dup A", url: "https://example.com/a", panelId: "main", parentId: -1, lvl: 0 },
    { id: 1002, title: "Group", url: "about:blank", panelId: "main", parentId: -1, lvl: 0, isGroup: true },
    { id: 1003, title: "Dup A Deep", url: "https://example.com/a", panelId: "main", parentId: 1002, lvl: 1 },
    { id: 1004, title: "Unique", url: "https://example.com/b", panelId: "main", parentId: -1, lvl: 0 },
  ];
  const dedupFixtureTree = buildTabTree(dedupFixtureTabs);

  const dedupFirst = deduplicateTreeNodes(dedupFixtureTree, { keepStrategy: "first" });
  const firstIds = flattenTabTree(dedupFirst.newNodes).map((t) => t.id);
  assert(
    firstIds.includes(1001) && !firstIds.includes(1003) && firstIds.includes(1002),
    "dedup keepStrategy=first keeps earliest tab and leaves group when autoCleanEmptyGroups is off"
  );

  const dedupFirstPruned = deduplicateTreeNodes(dedupFixtureTree, {
    keepStrategy: "first",
    autoCleanEmptyGroups: true,
  });
  const firstPrunedIds = flattenTabTree(dedupFirstPruned.newNodes).map((t) => t.id);
  assert(
    !firstPrunedIds.includes(1002) && firstPrunedIds.includes(1001) && firstPrunedIds.includes(1004),
    "dedup autoCleanEmptyGroups removes empty isGroup parent"
  );

  const dedupLast = deduplicateTreeNodes(dedupFixtureTree, { keepStrategy: "last" });
  const lastIds = flattenTabTree(dedupLast.newNodes).map((t) => t.id);
  assert(
    !lastIds.includes(1001) && lastIds.includes(1003),
    "dedup keepStrategy=last keeps latest occurrence"
  );

  const dedupDeepestFixture = buildTabTree([
    { id: 2001, title: "Group", url: "about:blank", panelId: "main", parentId: -1, lvl: 0, isGroup: true },
    { id: 2002, title: "Dup Deep", url: "https://example.com/d", panelId: "main", parentId: 2001, lvl: 1 },
    { id: 2003, title: "Dup Root", url: "https://example.com/d", panelId: "main", parentId: -1, lvl: 0 },
  ]);
  const dedupDeepest = deduplicateTreeNodes(dedupDeepestFixture, { keepStrategy: "deepest" });
  const deepestIds = flattenTabTree(dedupDeepest.newNodes).map((t) => t.id);
  assert(
    deepestIds.includes(2002) && !deepestIds.includes(2003),
    "dedup keepStrategy=deepest keeps nested/grouped tab over root duplicate"
  );

  const emptyGroupTree = buildTabTree([
    { id: 3001, title: "Empty Group", url: "about:blank", panelId: "main", parentId: -1, lvl: 0, isGroup: true },
    { id: 3002, title: "Leaf", url: "https://example.com/leaf", panelId: "main", parentId: -1, lvl: 0 },
  ]);
  const pruned = pruneEmptyGroups(emptyGroupTree);
  assert(
    pruned.removedGroupsCount === 1 && pruned.newNodes.length === 1 && pruned.newNodes[0].id === "3002",
    "pruneEmptyGroups drops empty isGroup nodes and preserves leaf tabs"
  );

  const panelMoveFixture = buildTabTree([
    { id: 4001, title: "Parent", url: "https://example.com/parent", panelId: "main", parentId: -1, lvl: 0 },
    { id: 4002, title: "Child", url: "https://example.com/child", panelId: "main", parentId: 4001, lvl: 1 },
    { id: 4003, title: "Grandchild", url: "https://example.com/gc", panelId: "main", parentId: 4002, lvl: 2 },
  ]);
  const movedTabs = flattenTabTree(batchUpdatePanel(panelMoveFixture, new Set(["4001"]), "work"));
  assert(
    movedTabs.every((t) => t.panelId === "work"),
    "batchUpdatePanel propagates targetPanelId to all descendants"
  );

  // Workbench filtering and match counting must share one predicate evaluation per tab.
  let predicateCalls = 0;
  const countingPredicate = (t: { id: string | number }) => {
    predicateCalls += 1;
    return String(t.id) !== "201";
  };
  const counted = filterTreeWithMatchCount(tree, "", {
    tabPredicate: countingPredicate as (tab: any) => boolean,
  });
  const allTabCount = flattenTabTree(tree).length;
  assert(
    predicateCalls === allTabCount,
    `filterTreeWithMatchCount evaluates tabPredicate once per tab (${predicateCalls}/${allTabCount})`
  );
  assert(
    counted.matchCount === flattenTabTree(counted.tree).filter((t) => String(t.id) !== "201").length,
    "filterTreeWithMatchCount counts only self-matching tabs"
  );
  assert(
    counted.matchCount === flattenTabTree(tree).filter((t) => String(t.id) !== "201").length,
    "filterTreeWithMatchCount agrees with filterTree"
  );

  // --- Ticket 14 regressions ---

  // COR(31): preserved nodes stay in their original position, interleaved with
  // category headers, and only branches hitting preserveTabIds are protected.
  const interleaveTree = buildTabTree([
    { id: 9101, panelId: "main", parentId: -1, lvl: 0, title: "A", url: "https://a.example/" },
    { id: 9102, panelId: "main", parentId: -1, lvl: 0, title: "Pinned", url: "https://pin.example/", pinned: true },
    { id: 9103, panelId: "main", parentId: -1, lvl: 0, title: "B", url: "https://b.example/" },
  ]);
  const interleaved = reorganizeTreeIntoCategories(
    interleaveTree,
    new Map([["9101", "CatA"], ["9103", "CatB"]]),
    ["CatA", "CatB"]
  );
  assert(
    interleaved.length === 3 &&
      interleaved[0].categoryName === "CatA" &&
      String(interleaved[1].id) === "9102" &&
      interleaved[2].categoryName === "CatB",
    "reorganizeTreeIntoCategories interleaves preserved nodes with category headers in original order"
  );

  const partialTree = buildTabTree([
    { id: 9201, panelId: "main", parentId: -1, lvl: 0, title: "Root", url: "https://root.example/" },
    { id: 9202, panelId: "main", parentId: 9201, lvl: 1, title: "Keep", url: "https://keep.example/" },
    { id: 9203, panelId: "main", parentId: 9201, lvl: 1, title: "Move", url: "https://move.example/" },
  ]);
  const partialResult = reorganizeTreeIntoCategories(
    partialTree,
    new Map([["9203", "CatA"]]),
    ["CatA"],
    { preserveTabIds: new Set(["9202"]) }
  );
  const keptRoot = partialResult.find((n) => String(n.id) === "9201");
  const partialHeader = partialResult.find((n) => n.categoryName === "CatA");
  const partialIds = flattenTabTree(partialResult).map((t) => String(t.id));
  assert(
    !!keptRoot &&
      keptRoot.children.length === 1 &&
      String(keptRoot.children[0].id) === "9202" &&
      !!partialHeader &&
      partialHeader.children.length === 1 &&
      String(partialHeader.children[0].id) === "9203" &&
      ["9201", "9202", "9203"].every((id) => partialIds.includes(id)),
    "reorganizeTreeIntoCategories protects only the preserved branch and categorizes sibling branches"
  );

  // COR(35): duplicate URL detection normalizes hashes and skips pinned/exempt tabs.
  const hashTabs: any[] = [
    { id: 9301, panelId: "main", parentId: -1, lvl: 0, title: "A", url: "https://dup.example/page" },
    { id: 9302, panelId: "main", parentId: -1, lvl: 0, title: "A hash", url: "https://dup.example/page#section" },
    { id: 9303, panelId: "main", parentId: -1, lvl: 0, title: "Pinned A", url: "https://dup.example/page", pinned: true },
    { id: 9304, panelId: "main", parentId: -1, lvl: 0, title: "Pinned A2", url: "https://dup.example/page#x", pinned: true },
  ];
  const hashDupSet = getDuplicateUrlSet(hashTabs);
  assert(
    hashDupSet.size === 1 && hashDupSet.has("https://dup.example/page"),
    "getDuplicateUrlSet normalizes URL hashes and returns normalized duplicate keys"
  );
  const pinnedOnlyDupSet = getDuplicateUrlSet(hashTabs.filter((t) => t.pinned));
  assert(pinnedOnlyDupSet.size === 0, "getDuplicateUrlSet ignores pinned tabs");
  const mixedPinnedDupSet = getDuplicateUrlSet([
    { id: 1, panelId: "main", parentId: -1, title: "P", url: "https://mixed.example/", pinned: true },
    { id: 2, panelId: "main", parentId: -1, title: "N", url: "https://mixed.example/" },
  ] as any);
  assert(mixedPinnedDupSet.size === 0, "getDuplicateUrlSet treats pinned tabs as non-deduplicable");
  const hashTree = buildTabTree(hashTabs);
  const hashFiltered = flattenTabTree(
    filterTree(hashTree, "", { showOnlyDuplicates: true, duplicateUrls: hashDupSet })
  );
  assert(
    hashFiltered.some((t) => String(t.id) === "9301") &&
      hashFiltered.some((t) => String(t.id) === "9302") &&
      !hashFiltered.some((t) => String(t.id) === "9303") &&
      !hashFiltered.some((t) => String(t.id) === "9304"),
    "filterTree showOnlyDuplicates matches hash-normalized duplicates and excludes pinned tabs"
  );
  const hashDedup = deduplicateTreeNodes(hashTree, { keepStrategy: "first" });
  const hashDedupIds = flattenTabTree(hashDedup.newNodes).map((t) => String(t.id));
  assert(
    hashDedupIds.includes("9301") &&
      !hashDedupIds.includes("9302") &&
      hashDedupIds.includes("9303") &&
      hashDedupIds.includes("9304") &&
      hashDedup.removedCount === 1,
    "deduplicateTreeNodes strips hashes and keeps pinned duplicates"
  );

  // COR(37): panel reorganization reuses/updates panels by category name and
  // fixes descendant levels recursively after cross-panel cleanup.
  const panelReuse = reorganizeTabsIntoPanels(
    [
      { id: "t1", panelId: "main", parentId: -1, lvl: 0, title: "Dev", url: "https://dev.example/" },
      { id: "t2", panelId: "main", parentId: -1, lvl: 0, title: "Design", url: "https://design.example/" },
    ],
    new Map([["t1", "开发"], ["t2", "设计"]]),
    [
      { id: "c1", name: "开发", panelName: "开发技术", color: "#ff0000" },
      { id: "c2", name: "设计", color: "#00ff00" },
      { id: "c3", name: "开发", panelName: "开发技术", color: "#ff0000" },
    ],
    { panel_cat_1: { id: "panel_cat_1", name: "开发", color: "blue" } }
  );
  const devPanel = Object.values(panelReuse.panels).find((p) => p.name === "开发技术");
  const designPanel = Object.values(panelReuse.panels).find((p) => p.name === "设计");
  assert(
    devPanel?.id === "panel_cat_1" &&
      devPanel?.color === "#ff0000" &&
      !!designPanel &&
      designPanel.id !== "panel_cat_1" &&
      designPanel.color === "#00ff00" &&
      panelReuse.tabs.find((t) => t.id === "t1")?.panelId === devPanel.id &&
      panelReuse.tabs.find((t) => t.id === "t2")?.panelId === designPanel.id,
    "reorganizeTabsIntoPanels reuses existing panel, updates name/color, and ignores duplicate categories"
  );
  assert(
    Object.keys(panelReuse.panels).length === 2,
    "reorganizeTabsIntoPanels creates no extra empty panels"
  );
  const panelReordered = reorganizeTabsIntoPanels(
    [
      { id: "t2", panelId: "main", parentId: -1, lvl: 0, title: "Design", url: "https://design.example/" },
      { id: "t1", panelId: "main", parentId: -1, lvl: 0, title: "Dev", url: "https://dev.example/" },
    ],
    new Map([["t1", "开发"], ["t2", "设计"]]),
    [
      { id: "c2", name: "设计", color: "#00ff00" },
      { id: "c1", name: "开发", panelName: "开发技术", color: "#ff0000" },
    ],
    panelReuse.panels
  );
  assert(
    panelReordered.tabs.find((t) => t.id === "t1")?.panelId ===
      panelReuse.tabs.find((t) => t.id === "t1")?.panelId &&
      panelReordered.tabs.find((t) => t.id === "t2")?.panelId ===
        panelReuse.tabs.find((t) => t.id === "t2")?.panelId,
    "reorganizeTabsIntoPanels keeps panel ids stable by category name across reordered runs"
  );

  const panelDepth = reorganizeTabsIntoPanels(
    [
      { id: "p", panelId: "main", parentId: -1, lvl: 0, title: "P", url: "https://p.example/" },
      { id: "c", panelId: "main", parentId: "p", lvl: 1, title: "C", url: "https://c.example/" },
      { id: "g", panelId: "main", parentId: "c", lvl: 2, title: "G", url: "https://g.example/" },
      { id: "h", panelId: "main", parentId: "g", lvl: 3, title: "H", url: "https://h.example/" },
    ],
    new Map([["g", "Cat"], ["h", "Cat"]]),
    [{ id: "cat", name: "Cat" }],
    {}
  );
  const gTab = panelDepth.tabs.find((t) => t.id === "g");
  const hTab = panelDepth.tabs.find((t) => t.id === "h");
  assert(
    gTab?.panelId === hTab?.panelId &&
      gTab?.parentId === -1 &&
      gTab?.lvl === 0 &&
      hTab?.parentId === "g" &&
      hTab?.lvl === 1,
    "reorganizeTabsIntoPanels recursively fixes lvl for descendants after cross-panel cleanup"
  );

  // COR(74): removing a duplicate parent keeps its unique subtree and counts
  // every discarded node.
  const dupParentTree = buildTabTree([
    { id: 9401, panelId: "main", parentId: -1, lvl: 0, title: "Dup1", url: "https://dup-parent.example/" },
    { id: 9402, panelId: "main", parentId: -1, lvl: 0, title: "Dup2", url: "https://dup-parent.example/" },
    { id: 9403, panelId: "main", parentId: 9402, lvl: 1, title: "Unique Child", url: "https://unique-child.example/" },
    { id: 9404, panelId: "main", parentId: 9402, lvl: 1, title: "Dup Child", url: "https://dup-parent.example/#x" },
  ]);
  const dupParentResult = deduplicateTreeNodes(dupParentTree, { keepStrategy: "first" });
  const dupParentFlat = flattenTabTree(dupParentResult.newNodes);
  const dupParentIds = dupParentFlat.map((t) => String(t.id));
  const promotedChild = dupParentFlat.find((t) => String(t.id) === "9403");
  assert(
    dupParentIds.includes("9401") &&
      !dupParentIds.includes("9402") &&
      dupParentIds.includes("9403") &&
      !dupParentIds.includes("9404") &&
      dupParentResult.removedCount === 2,
    "deduplicateTreeNodes preserves unique subtree of a removed duplicate parent and counts all removed nodes"
  );
  assert(
    promotedChild?.parentId === -1 && promotedChild?.lvl === 0,
    "deduplicateTreeNodes promotes unique children of a removed duplicate parent to its level"
  );

  // P2: normalizeUrlForDedup normalizes host case, www., and trailing slash while preserving query params
  assert(
    normalizeUrlForDedup("https://WWW.DLsite.com/work/RJ123.html/#top") ===
      normalizeUrlForDedup("https://dlsite.com/work/RJ123.html") &&
      normalizeUrlForDedup("https://dlpsgame.com/?s=idol+master") !==
        normalizeUrlForDedup("https://dlpsgame.com/?s=Bloodborne") &&
      normalizeUrlForDedup("https://example.com/") === normalizeUrlForDedup("https://example.com"),
    "normalizeUrlForDedup strips hash/www/trailing slash while preserving query parameters"
  );

  // P2: Container-aware deduplication (default respectContainer=true) vs forced cross-container dedup
  const containerTabs = [
    { id: "ct1", panelId: "main", parentId: -1, lvl: 0, title: "Mail", url: "https://mail.example.com/", containerId: "firefox-container-1" },
    { id: "ct2", panelId: "main", parentId: -1, lvl: 0, title: "Mail", url: "https://mail.example.com/", containerId: "firefox-container-2" },
    { id: "ct3", panelId: "main", parentId: -1, lvl: 0, title: "Mail", url: "https://www.mail.example.com/#inbox", containerId: "firefox-container-1" },
  ];
  const containerDupSet = getDuplicateUrlSet(containerTabs);
  assert(
    isTabInDuplicateSet(containerTabs[0], containerDupSet) &&
      isTabInDuplicateSet(containerTabs[2], containerDupSet) &&
      !isTabInDuplicateSet(containerTabs[1], containerDupSet) &&
      getTabDedupKey(containerTabs[0]) !== getTabDedupKey(containerTabs[1]),
    "getDuplicateUrlSet and isTabInDuplicateSet respect container boundaries by default"
  );
  const keepContainerDedup = deduplicateTreeNodes(buildTabTree(containerTabs));
  assert(
    keepContainerDedup.removedCount === 1 && keepContainerDedup.newNodes.length === 2,
    "deduplicateTreeNodes preserves same URL across different containers by default"
  );
  const crossContainerDedup = deduplicateTreeNodes(buildTabTree(containerTabs), { respectContainer: false });
  assert(
    crossContainerDedup.removedCount === 2 && crossContainerDedup.newNodes.length === 1,
    "deduplicateTreeNodes supports respectContainer=false for forced cross-container dedup"
  );

  // P2: Optional AI privacy redaction (enabled by default, toggleable)
  const prevRedact = getRedactSensitiveForAI();
  try {
    setRedactSensitiveForAI(true);
    const redactedUrl = cleanUrlForAI("https://pan.baidu.com/s/1abc?pwd=secret123&utm_source=x&page=2");
    assert(
      redactedUrl.includes("pwd=***") &&
        !redactedUrl.includes("secret123") &&
        redactedUrl.includes("page=2") &&
        !redactedUrl.includes("utm_source"),
      "cleanUrlForAI masks sensitive query param values as literal *** while preserving safe params and dropping tracking"
    );
    const malformedRedacted = cleanUrlForAI("/relative/share?pwd=abc123&u=a@example.com");
    assert(
      malformedRedacted.includes("pwd=***") &&
        !malformedRedacted.includes("abc123") &&
        !malformedRedacted.includes("a@example.com"),
      "cleanUrlForAI catch branch also masks sensitive query params and emails"
    );
    assert(
      redactSensitiveTextForAI("Inbox | uniconkln@proton.me | Proton Mail") === "Inbox | un***@proton.me | Proton Mail",
      "redactSensitiveTextForAI masks email addresses when enabled"
    );
    setRedactSensitiveForAI(false);
    assert(
      cleanUrlForAI("https://pan.baidu.com/s/1abc?pwd=secret123").includes("secret123") &&
        redactSensitiveTextForAI("Inbox | uniconkln@proton.me").includes("uniconkln@proton.me"),
      "AI privacy redaction can be disabled cleanly"
    );
  } finally {
    setRedactSensitiveForAI(prevRedact);
  }

  console.log(`Tree Operations Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  runTreeOperationsTests();
}
