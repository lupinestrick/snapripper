import { buildTabTree, flattenTabTree } from "../src/services/snapshotParser";
import {
  filterTree,
  filterTreeWithMatchCount,
  buildTreeFilterPredicate,
  getDuplicateUrlSet,
  batchDeleteNodes,
  batchUpdatePanel,
  reorganizeTreeIntoCategories,
  deduplicateTreeNodes,
  pruneEmptyGroups,
} from "../src/services/treeOperations";
import {
  isExemptUrl,
  parseCustomExemptPatterns,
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

  const duplicates = getDuplicateUrlSet(tabs);
  assert(duplicates.size >= 2, `Detected ${duplicates.size} duplicate URLs`);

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

  console.log(`Tree Operations Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  runTreeOperationsTests();
}
