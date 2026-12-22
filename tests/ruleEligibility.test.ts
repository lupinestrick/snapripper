import assert from "node:assert/strict";
import {
  applyRulesToTreeNodes,
  buildUnmatchedSnapshotContext,
  buildWorkbenchRulePredicate,
  collectRuleHitDetails,
  compileRule,
  compileRules,
  isTabEligibleForRules,
  isTabUnmatchedByRules,
  matchTabWithCompiledRule,
  matchTabWithRule,
  previewRulesOnTabs,
} from "../src/services/ruleEngine";
import { planDisableZeroHitRules, planRulesSort } from "../src/services/ruleOperations";
import { buildTabTree } from "../src/services/snapshotParser";
import type { CategorizationRule, RulesSettings, SideberyTab } from "../src/types/sidebery";

const makeTab = (id: string, url: string, extra: Partial<SideberyTab> = {}): SideberyTab => ({
  id,
  url,
  title: id,
  panelId: "main",
  parentId: -1,
  ...extra,
});

const makeRule = (id: string, extra: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id,
  name: id,
  enabled: true,
  scope: "all",
  matchDomain: "github.com",
  minThreshold: 2,
  ...extra,
});

export function runRuleEligibilityTests(): boolean {
  // --- isTabEligibleForRules: defaults & switches off ---
  const normalTab = makeTab("normal", "https://github.com/normal");
  const pinnedTab = makeTab("pinned", "https://github.com/pinned", { pinned: true });
  const internalTab = makeTab("internal", "about:blank");
  const groupTab = makeTab("group", "moz-extension://abc/sidebery/group.html#group");

  assert.equal(isTabEligibleForRules(normalTab), true, "普通网页默认可参与规则");
  assert.equal(isTabEligibleForRules(pinnedTab), false, "置顶页默认不参与规则");
  assert.equal(
    isTabEligibleForRules(pinnedTab, { exemptPinned: false }),
    true,
    "关闭豁免置顶页后置顶页可参与规则"
  );
  assert.equal(isTabEligibleForRules(internalTab), false, "内部页面默认不参与规则");
  assert.equal(
    isTabEligibleForRules(internalTab, { exemptInternalPages: false }),
    true,
    "关闭豁免内部页后内部页可参与规则"
  );
  assert.equal(isTabEligibleForRules(groupTab), false, "分组标签永不参与规则");
  assert.equal(
    isTabEligibleForRules(groupTab, { exemptPinned: false, exemptInternalPages: false }),
    false,
    "即使关闭两项豁免，分组标签仍不参与规则"
  );
  assert.equal(
    isTabEligibleForRules(makeTab("pinned-internal", "about:blank", { pinned: true }), {
      exemptPinned: false,
    }),
    true,
    "置顶页优先按置顶豁免开关判断"
  );

  // --- previewRulesOnTabs: eligibility options & cache isolation ---
  const sharedTabs = [normalTab, pinnedTab, internalTab];
  const ghRule = makeRule("gh");
  const aboutRule = makeRule("about", {
    matchDomain: undefined,
    matchMode: "all",
    conditions: [{ id: "c_about", field: "url", operator: "startsWith", value: "about:" }],
  });

  const defaultStats = previewRulesOnTabs(sharedTabs, [ghRule]);
  assert.equal(defaultStats.get("gh")?.potentialHits, 1, "默认选项跳过置顶页");
  assert.equal(defaultStats.get("gh")?.effectiveHits, 1);

  const pinnedStats = previewRulesOnTabs(sharedTabs, [ghRule], { exemptPinned: false });
  assert.equal(pinnedStats.get("gh")?.potentialHits, 2, "exemptPinned: false 时置顶页计入命中");
  assert.equal(pinnedStats.get("gh")?.effectiveHits, 2);

  const defaultStatsAgain = previewRulesOnTabs(sharedTabs, [ghRule]);
  assert.equal(
    defaultStatsAgain.get("gh")?.potentialHits,
    1,
    "同一 tabs 数组不同选项的预览缓存互不污染"
  );

  const defaultAbout = previewRulesOnTabs(sharedTabs, [aboutRule]);
  assert.equal(defaultAbout.get("about")?.potentialHits, 0, "默认选项跳过内部页");
  const internalStats = previewRulesOnTabs(sharedTabs, [aboutRule], {
    exemptInternalPages: false,
  });
  assert.equal(internalStats.get("about")?.potentialHits, 1, "关闭内部页豁免后内部页计入命中");

  // --- collectRuleHitDetails: effective / shadowed / disabled / draft + excludedMatches ---
  const hitTabs = [
    makeTab("t1", "https://github.com/a"),
    makeTab("t2", "https://github.com/b"),
    makeTab("t3", "https://github.com/c", { pinned: true }),
    makeTab("t4", "about:blank"),
  ];
  const highRule = makeRule("high");
  const anyRule = makeRule("target", {
    matchDomain: undefined,
    matchMode: "any",
    conditions: [
      { id: "c_dom", field: "domain", operator: "contains", value: "github.com" },
      { id: "c_url", field: "url", operator: "startsWith", value: "about:" },
    ],
  });

  const effectiveDetails = collectRuleHitDetails(hitTabs, [anyRule, highRule], anyRule);
  assert.deepEqual(
    effectiveDetails.rows.map((row) => [row.tab.id, row.status]),
    [
      ["t1", "effective"],
      ["t2", "effective"],
    ],
    "高优先级目标规则命中标记为生效"
  );
  assert.equal(effectiveDetails.excludedMatches, 2, "置顶页与内部页计入 excludedMatches");

  const shadowedDetails = collectRuleHitDetails(hitTabs, [highRule, anyRule], anyRule);
  assert.deepEqual(
    shadowedDetails.rows.map((row) => [row.tab.id, row.status]),
    [
      ["t1", "shadowed"],
      ["t2", "shadowed"],
    ],
    "被更高优先级规则认领时标记为被抢占"
  );
  assert.equal(shadowedDetails.rows[0].ownerRuleId, "high");
  assert.equal(shadowedDetails.rows[0].ownerRuleName, "high");
  assert.equal(shadowedDetails.excludedMatches, 2);

  const disabledDetails = collectRuleHitDetails(
    hitTabs,
    [anyRule, highRule],
    { ...anyRule, enabled: false }
  );
  assert.deepEqual(
    disabledDetails.rows.map((row) => row.status),
    ["disabled", "disabled"],
    "停用规则命中标记为已停用"
  );
  assert.equal(disabledDetails.excludedMatches, 2);

  const draftDetails = collectRuleHitDetails(hitTabs, [highRule, anyRule], anyRule, {}, { draft: true });
  assert.deepEqual(
    draftDetails.rows.map((row) => row.status),
    ["draft", "draft"],
    "草稿命中标记为未创建"
  );
  assert.equal(draftDetails.excludedMatches, 2);

  const pinnedIncludedDetails = collectRuleHitDetails(
    hitTabs,
    [highRule, anyRule],
    anyRule,
    { exemptPinned: false }
  );
  assert.deepEqual(
    pinnedIncludedDetails.rows.map((row) => [row.tab.id, row.status]),
    [
      ["t1", "shadowed"],
      ["t2", "shadowed"],
      ["t3", "shadowed"],
    ],
    "关闭置顶豁免后置顶命中进入明细"
  );
  assert.equal(pinnedIncludedDetails.excludedMatches, 1);

  // --- buildWorkbenchRulePredicate / isTabUnmatchedByRules ---
  const pinnedGh = makeTab("pinned-gh", "https://github.com/pinned", { pinned: true });
  const predicateTabs = [normalTab, pinnedGh];
  const rulePredicate = buildWorkbenchRulePredicate([ghRule], { ruleId: "gh" })!;
  assert.equal(rulePredicate(normalTab), true);
  assert.equal(rulePredicate(pinnedGh), false, "默认规则筛选排除置顶页");
  const pinnedRulePredicate = buildWorkbenchRulePredicate([ghRule], {
    ruleId: "gh",
    eligibility: { exemptPinned: false },
  })!;
  assert.equal(pinnedRulePredicate(pinnedGh), true, "关闭置顶豁免后规则筛选包含置顶页");

  const internalPredicate = buildWorkbenchRulePredicate([aboutRule], { ruleId: "about" })!;
  assert.equal(internalPredicate(internalTab), false, "默认规则筛选排除内部页");
  const internalRulePredicate = buildWorkbenchRulePredicate([aboutRule], {
    ruleId: "about",
    eligibility: { exemptInternalPages: false },
  })!;
  assert.equal(internalRulePredicate(internalTab), true, "关闭内部页豁免后规则筛选包含内部页");

  const unmatchedPinned = makeTab("pinned-other", "https://pinned-only.test/a", { pinned: true });
  const otherTab = makeTab("other", "https://other-unmatched.test/a");
  const unmatchedPredicate = buildWorkbenchRulePredicate([ghRule], { onlyUnmatched: true })!;
  assert.equal(unmatchedPredicate(otherTab), true);
  assert.equal(unmatchedPredicate(pinnedGh), false, "仅未命中筛选默认排除置顶页");
  assert.equal(unmatchedPredicate(unmatchedPinned), false, "仅未命中筛选默认排除未匹配的置顶页");
  const unmatchedPinnedPredicate = buildWorkbenchRulePredicate([ghRule], {
    onlyUnmatched: true,
    eligibility: { exemptPinned: false },
  })!;
  assert.equal(
    unmatchedPinnedPredicate(unmatchedPinned),
    true,
    "仅未命中筛选在关闭置顶豁免后包含置顶未命中页"
  );
  assert.equal(isTabUnmatchedByRules(internalTab, [ghRule]), false);
  assert.equal(
    isTabUnmatchedByRules(internalTab, [ghRule], { exemptInternalPages: false }),
    true,
    "isTabUnmatchedByRules 遵循内部页豁免选项"
  );

  const defaultContext = buildUnmatchedSnapshotContext([pinnedGh, otherTab], [ghRule]);
  assert.equal(defaultContext.eligibleCount, 1, "未命中上下文默认排除置顶页");
  const pinnedContext = buildUnmatchedSnapshotContext(
    [pinnedGh, otherTab],
    [ghRule],
    {},
    {},
    { exemptPinned: false }
  );
  assert.equal(pinnedContext.eligibleCount, 2, "未命中上下文遵循置顶豁免选项");
  assert.equal(pinnedContext.unmatchedCount, 1, "已命中的置顶页不计入未命中");

  // --- applyRulesToTreeNodes: eligibility options ---
  const baseSettings: RulesSettings = {
    rules: [ghRule],
    defaultMinThreshold: 2,
    treatExistingGroupsAsUnit: true,
  };
  const treeTabs = [
    makeTab("p1", "https://github.com/pinned-1", { pinned: true }),
    makeTab("n1", "https://github.com/normal-1"),
  ];
  const treeNodes = buildTabTree(treeTabs);
  const defaultApplied = applyRulesToTreeNodes(treeNodes, baseSettings);
  assert.equal(defaultApplied.groupsCreated, 0, "默认选项下置顶页不参与建组（仅 1 个普通页）");
  assert.equal(defaultApplied.matchedCount, 1);
  const pinnedApplied = applyRulesToTreeNodes(
    treeNodes,
    baseSettings,
    "moz-extension://sidebery-placeholder",
    undefined,
    { exemptPinned: false }
  );
  assert.equal(pinnedApplied.groupsCreated, 1, "关闭置顶豁免后置顶页与普通页一起建组");
  const pinnedGroup = pinnedApplied.newNodes.find((n) => n.isGroup);
  assert.equal(pinnedGroup?.children.length, 2, "建组包含置顶页与普通页");

  const internalSettings: RulesSettings = {
    rules: [aboutRule],
    defaultMinThreshold: 2,
    treatExistingGroupsAsUnit: true,
  };
  const internalTree = buildTabTree([
    makeTab("i1", "about:blank"),
    makeTab("i2", "about:config"),
  ]);
  const defaultInternalApplied = applyRulesToTreeNodes(internalTree, internalSettings);
  assert.equal(defaultInternalApplied.groupsCreated, 0, "默认选项下内部页不参与建组");
  assert.equal(defaultInternalApplied.matchedCount, 0);
  const internalApplied = applyRulesToTreeNodes(
    internalTree,
    internalSettings,
    "moz-extension://sidebery-placeholder",
    undefined,
    { exemptInternalPages: false }
  );
  assert.equal(internalApplied.groupsCreated, 1, "关闭内部页豁免后内部页参与建组");
  assert.equal(internalApplied.newNodes.find((n) => n.isGroup)?.children.length, 2);

  // --- allowGroupNodes / treatExistingGroupsAsUnit ---
  const realGroupTab = makeTab("real-group", "moz-extension://abc/sidebery/group.html#g", { isGroup: true });
  assert.equal(isTabEligibleForRules(realGroupTab), false, "默认分组标签不参与规则");
  assert.equal(
    isTabEligibleForRules(realGroupTab, { allowGroupNodes: true }),
    true,
    "allowGroupNodes 开启后分组标签可参与规则（不受合成 moz-extension URL 豁免影响）"
  );
  assert.equal(
    isTabEligibleForRules(makeTab("pinned-group", "moz-extension://abc/sidebery/group.html#p", { isGroup: true, pinned: true }), {
      allowGroupNodes: true,
    }),
    false,
    "分组标签开启 allowGroupNodes 后仍遵循置顶豁免"
  );
  const panelRule = makeRule("panel-all", {
    matchDomain: undefined,
    matchMode: "any",
    conditions: [{ id: "c_panel", field: "panel", operator: "equals", value: "main" }],
  });
  const groupPlusNormal = buildTabTree([realGroupTab, makeTab("normal-g", "https://github.com/g")]);
  const unitSettings: RulesSettings = {
    rules: [panelRule],
    defaultMinThreshold: 2,
    treatExistingGroupsAsUnit: true,
  };
  const asUnitApplied = applyRulesToTreeNodes(groupPlusNormal, unitSettings);
  assert.equal(asUnitApplied.groupsCreated, 0, "作为整体时分组标签不参与规则建组");
  assert.equal(asUnitApplied.matchedCount, 1, "作为整体时只有普通标签参与规则匹配");
  const splitApplied = applyRulesToTreeNodes(groupPlusNormal, {
    ...unitSettings,
    treatExistingGroupsAsUnit: false,
  });
  assert.equal(splitApplied.groupsCreated, 1, "关闭作为整体后分组标签与普通标签一起参与规则建组");
  assert.equal(splitApplied.matchedCount, 2, "关闭作为整体后分组标签计入规则命中");
  const splitGroup = splitApplied.newNodes.find((n) => n.id.startsWith("group_rule_"));
  assert.deepEqual(
    splitGroup?.children.map((c) => String(c.id)),
    ["real-group", "normal-g"],
    "规则建组包含原有分组标签与普通标签"
  );

  // --- applyRulesToTreeNodes: below-threshold matches keep original order ---
  const belowOrderApplied = applyRulesToTreeNodes(
    buildTabTree([
      makeTab("gh-first", "https://github.com/1"),
      makeTab("plain-second", "https://plain.test/2"),
    ]),
    baseSettings
  );
  assert.deepEqual(
    belowOrderApplied.newNodes.map((n) => String(n.id)),
    ["gh-first", "plain-second"],
    "低于阈值的规则命中保持原有相对顺序"
  );

  // --- ruleOperations: eligibility options ---
  const pinnedOnlyRule = makeRule("pinned-only", { matchDomain: "pinned-only.test" });
  const pinnedOnlyTab = makeTab("pinned-only-tab", "https://pinned-only.test/a", { pinned: true });
  assert.equal(
    planDisableZeroHitRules([pinnedOnlyTab], [pinnedOnlyRule]).candidates.length,
    0,
    "默认选项不因置顶页跳过而误停用规则"
  );
  assert.equal(
    planDisableZeroHitRules([pinnedOnlyTab], [pinnedOnlyRule], { exemptPinned: false }).candidates
      .length,
    0,
    "关闭置顶豁免后仍不误停用命中置顶页的规则"
  );

  const sortTabs = [
    makeTab("docs", "https://github.com/docs", { pinned: true }),
    makeTab("issues", "https://github.com/issues"),
    makeTab("repo", "https://github.com/repo"),
  ];
  const narrowRule = makeRule("narrow", {
    matchDomain: undefined,
    matchMode: "all",
    conditions: [
      { id: "c_dom", field: "domain", operator: "equals", value: "github.com" },
      { id: "c_path", field: "urlPath", operator: "equals", value: "/docs" },
    ],
  });
  const broadRule = makeRule("broad");
  const defaultSort = planRulesSort(sortTabs, [narrowRule, broadRule]);
  assert.deepEqual(defaultSort.rules.map((r) => r.id), ["broad", "narrow"]);
  assert.equal(defaultSort.changes.length, 0, "默认选项排序不包含置顶页归属变化");
  const pinnedSort = planRulesSort(sortTabs, [narrowRule, broadRule], { exemptPinned: false });
  assert.deepEqual(pinnedSort.rules.map((r) => r.id), ["broad", "narrow"]);
  assert.equal(pinnedSort.changes.length, 1, "关闭置顶豁免后排序包含置顶页归属变化");
  assert.equal(pinnedSort.changes[0].tabId, "docs");
  assert.equal(pinnedSort.changes[0].fromRuleId, "narrow");
  assert.equal(pinnedSort.changes[0].toRuleId, "broad");

  // --- compiled rules: behavior matches matchTabWithRule ---
  const compiledRegexRule = makeRule("compiled-re", {
    matchDomain: undefined,
    matchMode: "all",
    conditions: [
      { id: "c_re", field: "urlPath", operator: "regex", value: "^/docs" },
      { id: "c_dom", field: "domain", operator: "equals", value: "github.com" },
    ],
  });
  const compiledRegex = compileRule(compiledRegexRule);
  const compiledTabs = [
    makeTab("cdocs", "https://github.com/docs"),
    makeTab("cissues", "https://github.com/issues"),
    makeTab("cother", "https://other.test/docs"),
  ];
  assert.deepEqual(
    compiledTabs.map((tab) => matchTabWithCompiledRule(tab, compiledRegex)),
    compiledTabs.map((tab) => matchTabWithRule(tab, compiledRegexRule)),
    "matchTabWithCompiledRule 与 matchTabWithRule 行为一致"
  );
  assert.deepEqual(
    compiledTabs.map((tab) => matchTabWithCompiledRule(tab, compiledRegex)),
    [true, false, false]
  );
  const disabledCompiledRule = makeRule("compiled-disabled", {
    enabled: false,
    matchDomain: "github.com",
  });
  assert.equal(matchTabWithCompiledRule(compiledTabs[0], compileRule(disabledCompiledRule)), false);
  assert.equal(
    matchTabWithCompiledRule(compiledTabs[0], compileRule(disabledCompiledRule, { forceEnabled: true })),
    true,
    "forceEnabled 编译变体忽略规则停用状态"
  );
  const invalidRegexRule = makeRule("compiled-bad-re", {
    matchDomain: undefined,
    matchMode: "all",
    conditions: [{ id: "c_bad", field: "url", operator: "regex", value: "[" }],
  });
  assert.equal(matchTabWithCompiledRule(compiledTabs[0], compileRule(invalidRegexRule)), false);
  assert.equal(matchTabWithRule(compiledTabs[0], invalidRegexRule), false);
  assert.deepEqual(
    compileRules([compiledRegexRule, disabledCompiledRule]).map((c) => c.rule.id),
    ["compiled-re", "compiled-disabled"],
    "compileRules 保持规则顺序"
  );

  // --- hot path reuse: regex compiled once per rule, not per tab ---
  const OriginalRegExp = globalThis.RegExp;
  let regexConstructions = 0;
  class CountingRegExp extends OriginalRegExp {
    constructor(pattern: string | RegExp, flags?: string) {
      super(pattern, flags);
      regexConstructions += 1;
    }
  }
  (globalThis as unknown as { RegExp: typeof RegExp }).RegExp = CountingRegExp as unknown as typeof RegExp;
  try {
    const manyTabs = Array.from({ length: 300 }, (_, i) =>
      makeTab(`many-${i}`, `https://github.com/docs/${i}`)
    );
    const freshRegexRule = makeRule("fresh-re", {
      matchDomain: undefined,
      matchMode: "all",
      conditions: [
        { id: "fresh-re-path", field: "urlPath", operator: "regex", value: "^/docs" },
        { id: "fresh-re-title", field: "title", operator: "regex", value: "^many-\\d+$" },
      ],
    });
    const freshStats = previewRulesOnTabs(manyTabs, [freshRegexRule]);
    assert.equal(freshStats.get("fresh-re")?.potentialHits, 300);
    assert.ok(
      regexConstructions <= 4,
      `previewRulesOnTabs 不应逐标签重编译正则（构造次数 ${regexConstructions}）`
    );

    regexConstructions = 0;
    const freshDetails = collectRuleHitDetails(manyTabs, [freshRegexRule], freshRegexRule);
    assert.equal(freshDetails.rows.length, 300);
    assert.ok(
      regexConstructions <= 4,
      `collectRuleHitDetails 不应逐标签重编译正则（构造次数 ${regexConstructions}）`
    );

    regexConstructions = 0;
    const directRule = makeRule("direct-re", {
      matchDomain: undefined,
      matchMode: "all",
      conditions: [{ id: "direct-re-path", field: "urlPath", operator: "regex", value: "^/docs" }],
    });
    for (const tab of manyTabs) {
      assert.equal(matchTabWithRule(tab, directRule), true);
    }
    assert.ok(
      regexConstructions <= 2,
      `matchTabWithRule 重复调用复用已编译正则（构造次数 ${regexConstructions}）`
    );

    regexConstructions = 0;
    const predicateRule = makeRule("predicate-re", {
      matchDomain: undefined,
      matchMode: "all",
      conditions: [{ id: "predicate-re-path", field: "urlPath", operator: "regex", value: "^/docs" }],
    });
    const predicate = buildWorkbenchRulePredicate([predicateRule], { onlyUnmatched: true })!;
    for (const tab of manyTabs) {
      assert.equal(predicate(tab), false);
    }
    assert.ok(
      regexConstructions <= 2,
      `仅未命中筛选不应逐标签重编译正则（构造次数 ${regexConstructions}）`
    );

    // Rule properties are read during compilation, not once per tab.
    let rulePropertyReads = 0;
    const getterRule = makeRule("getter-re", {
      matchDomain: undefined,
      matchMode: "all",
      conditions: [{ id: "getter-re-path", field: "urlPath", operator: "regex", value: "^/docs" }],
    });
    Object.defineProperty(getterRule, "matchDomain", {
      enumerable: true,
      configurable: true,
      get() {
        rulePropertyReads += 1;
        return "github.com";
      },
    });
    const getterStats = previewRulesOnTabs(
      Array.from({ length: 300 }, (_, i) => makeTab(`getter-tab-${i}`, `https://github.com/docs/${i}`)),
      [getterRule]
    );
    assert.equal(getterStats.get("getter-re")?.potentialHits, 300);
    assert.ok(
      rulePropertyReads <= 2,
      `规则标准化不应逐标签重复执行（属性读取次数 ${rulePropertyReads}）`
    );
  } finally {
    (globalThis as unknown as { RegExp: typeof RegExp }).RegExp = OriginalRegExp;
  }

  console.log("Rule eligibility engine tests passed.");
  return true;
}
