import { buildTabTree, flattenTabTree } from "../src/services/snapshotParser";
import {
  filterTree,
  getDuplicateUrlSet,
  batchDeleteNodes,
  reorganizeTreeIntoCategories,
} from "../src/services/treeOperations";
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

  console.log(`Tree Operations Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}

if (typeof require !== "undefined" && require.main === module) {
  runTreeOperationsTests();
}
