import assert from "node:assert/strict";
import {
  buildDraftRuleFromTabs,
  matchTabWithRule,
  parseAIRulesFromResponse,
  previewRulesOnTabs,
  testTabAgainstRules,
} from "../src/services/ruleEngine";
import type { CategorizationRule, RulesSettings, SideberyTab } from "../src/types/sidebery";

const tab = (id: string, url: string): SideberyTab => ({ id, url, title: id, panelId: "main", parentId: -1 });
const tabs = [tab("docs", "https://github.com/docs"), tab("issues", "https://github.com/issues"),
  tab("repo", "https://github.com/repo"), tab("other", "https://other.test")];
const rule = (id: string, extra: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id, name: id, enabled: true, scope: "all", matchDomain: "github.com", minThreshold: 2, ...extra,
});
const context = { panelIds: ["main", "docs"], containerIds: ["work"] };

export async function runRuleReliabilityTests() {
  const first = rule("first");
  const shadow = rule("shadow");
  const stats = previewRulesOnTabs(tabs, [first, shadow]);
  assert.equal(stats.get("shadow")?.effectiveHits, 0);
  assert.equal(stats.get("shadow")?.shadowedHits, 3);
  assert.equal(stats.get("shadow")?.potentialHits, 3, "被遮蔽的规则仍保留其全部条件匹配数");

  const { validateRules, parseRulesImport, prepareRulesImport, getRuleValidationContext } = await import("../src/services/ruleValidation");
  const { planDisableZeroHitRules, planRulesSort } = await import("../src/services/ruleOperations");
  const { useConfigStore } = await import("../src/store/useConfigStore");
  const { useRulesUndoStore } = await import("../src/store/useRulesUndoStore");
  assert.equal(validateRules([first], context).valid, true, "旧版 matchDomain 规则保持兼容");
  const dsl = rule("dsl", { matchDomain: undefined, matchMode: "all", conditions: [
    { id: "c1", field: "urlPath", operator: "regex", value: "^/docs" },
  ], action: { type: "groupAndMove", targetPanelId: "docs" } });
  assert.equal(validateRules([dsl], context).valid, true);
  assert.equal(matchTabWithRule(tabs[0], validateRules([dsl], context).rules[0]), true);
  const badInputs: unknown[] = [null, {}, [null], [{ ...first, id: 1 }], [{ ...first, name: " " }],
    [{ ...first, enabled: "true" }], [{ ...first, enabled: null }],
    [{ ...first, scope: ["all"] }], [{ ...first, minThreshold: null }],
    [{ ...dsl, conditions: [{ field: ["url"], operator: "contains", value: "a" }] }],
    [{ ...first, action: { type: ["group"] } }], [{ ...first, scope: "window" }],
    [{ ...first, scope: "panel", targetScopeId: "" }],
    [{ ...first, scope: "panel", targetScopeId: "missing" }],
    [{ ...first, scope: "container", targetScopeId: "missing" }],
    [{ ...first, minThreshold: 0 }], [{ ...first, minThreshold: 1.5 }],
    [{ ...first, action: { type: "delete" } }],
    [{ ...first, action: { type: "moveToPanel" } }],
    [{ ...first, action: { type: "moveToPanel", targetPanelId: "missing" } }],
    [{ ...dsl, conditions: [{ field: "unknown", operator: "contains", value: "a" }] }],
    [{ ...dsl, conditions: [{ field: "url", operator: "unknown", value: "a" }] }],
    [{ ...dsl, conditions: [{ field: "url", operator: "regex", value: "[" }] }],
    [{ ...dsl, conditions: [{ field: "url", operator: "contains", value: 1 }] }],
    [{ ...dsl, conditions: [null] }], [{ ...dsl, conditions: [] }], [first, first],
  ];
  for (const input of badInputs) assert.equal(validateRules(input, context).valid, false, "非法规则必须被拒绝: " + JSON.stringify(input));
  const unknownTargets = validateRules([{ ...first, action: { type: "moveToPanel", targetPanelId: "future" } }]);
  assert.equal(unknownTargets.valid, true, "未加载快照时不误判目标不存在");
  assert.ok(unknownTargets.issues.some(i => i.severity === "warning"));
  const snapshotContext = getRuleValidationContext({ id: "snapshot", time: 0, windows: { w: { tabs } } });
  assert.ok(snapshotContext.panelIds?.includes("main"), "面板 ID 包含只有标签、没有元数据的面板");
  assert.equal(getRuleValidationContext(null).panelIds, undefined);

  const settings: RulesSettings = { rules: [first], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true, crossPanelMerge: false };
  const imported = { rules: [first, rule("new")], defaultMinThreshold: 3, treatExistingGroupsAsUnit: false };
  const parsed = parseRulesImport(JSON.stringify(imported), context);
  assert.equal(parsed.valid, true);
  assert.equal(parseRulesImport("null", context).valid, false);
  assert.equal(parseRulesImport("{broken", context).valid, false);
  assert.equal(parseRulesImport(JSON.stringify({ ...imported, rules: [first, first] }), context).valid, false);
  assert.equal(parseRulesImport(JSON.stringify({ ...imported, defaultMinThreshold: -1 }), context).valid, false);
  assert.equal(parseRulesImport(JSON.stringify({ ...imported, treatExistingGroupsAsUnit: "yes" }), context).valid, false);
  assert.equal(parseRulesImport(JSON.stringify({ rules: [{ name: "no id", matchDomain: "github.com" }] }), context).valid, false);
  const merged = prepareRulesImport(settings, parsed.settings!, "merge");
  assert.deepEqual(merged.settings.rules.map(r => r.id), ["first", "new"]);
  assert.equal(merged.skippedCount, 1);
  assert.equal(merged.settings.defaultMinThreshold, 2, "合并保留当前全局设置及规则优先级");
  const replaced = prepareRulesImport(settings, parsed.settings!, "replace");
  assert.equal(replaced.settings.defaultMinThreshold, 3);
  assert.equal(replaced.settings.treatExistingGroupsAsUnit, false);
  assert.equal(replaced.settings.crossPanelMerge, false, "未提供的可选全局设置不被清掉");
  assert.equal(parseRulesImport(JSON.stringify({ rules: [] })).valid, true, "明确替换为空规则集合法");

  const zero = rule("zero", { matchDomain: "absent.test" });
  const disabled = rule("disabled", { enabled: false });
  const batch = planDisableZeroHitRules(tabs, [first, shadow, zero, disabled]);
  assert.deepEqual(batch.candidates.map(r => r.id), ["zero"]);
  assert.deepEqual(batch.shadowedRules.map(r => r.id), ["shadow"]);
  assert.equal(batch.rules.find(r => r.id === "shadow")?.enabled, true);
  assert.equal(batch.rules.find(r => r.id === "zero")?.enabled, false);
  assert.equal(zero.enabled, true, "规划不修改原规则");
  assert.equal(planDisableZeroHitRules([], [first]).candidates.length, 0, "没有可评估标签时不批量停用");
  const pinnedOnly = rule("pinned-only", { matchDomain: "pinned.test" });
  const pinnedTab = { ...tab("pinned", "https://pinned.test"), pinned: true };
  assert.equal(planDisableZeroHitRules([...tabs, pinnedTab], [pinnedOnly]).candidates.length, 0, "不因预览跳过置顶页而误停用仍有匹配的规则");
  const narrow = rule("narrow", { matchDomain: undefined, matchMode: "all", conditions: [
    { id: "dom", field: "domain", operator: "equals", value: "github.com" },
    { id: "path", field: "urlPath", operator: "equals", value: "/docs" },
  ] });
  const sortPlan = planRulesSort(tabs, [narrow, first]);
  assert.deepEqual(sortPlan.rules.map(r => r.id), ["first", "narrow"]);
  assert.equal(sortPlan.changes.length, 1);
  assert.equal(sortPlan.changes[0].tabId, "docs");
  assert.equal(sortPlan.changes[0].fromRuleId, "narrow");
  assert.equal(sortPlan.changes[0].toRuleId, "first");
  assert.equal(planRulesSort(tabs, [first, shadow]).changes.length, 0);

  assert.deepEqual(parseAIRulesFromResponse("没有可靠规则。\n\n\u0060\u0060\u0060json\n[]\n\u0060\u0060\u0060").rules, [], "合法空 AI 草案不是解析失败");
  assert.equal(parseAIRulesFromResponse("建议如下：" + JSON.stringify([first])).rules?.length, 1, "兼容未带代码围栏的规则数组");
  assert.equal(parseAIRulesFromResponse(JSON.stringify([{ ...dsl, conditions: [{ field: "url", operator: "regex", value: "[" }] }]), context).rules, undefined);
  assert.ok(parseAIRulesFromResponse(JSON.stringify([{ ...dsl, conditions: [{ field: "url", operator: "regex", value: "[" }] }]), context).validationIssues?.length);
  assert.equal(parseAIRulesFromResponse(JSON.stringify([{ ...first, action: { type: "moveToPanel", targetPanelId: "missing" } }]), context).rules, undefined);

  const original = useConfigStore.getState().rulesSettings;
  const originalUndo = useRulesUndoStore.getState().entry;
  try {
    useConfigStore.setState({ rulesSettings: settings });
    assert.equal(useConfigStore.getState().importRulesJSON(JSON.stringify({ rules: [null] })), false);
    assert.deepEqual(useConfigStore.getState().rulesSettings, settings, "导入失败不覆盖原配置");
    assert.equal(useConfigStore.getState().importRulesJSON(JSON.stringify(imported), "merge", context), true);
    assert.deepEqual(useConfigStore.getState().rulesSettings.rules.map(r => r.id), ["first", "new"]);
    useConfigStore.setState({ rulesSettings: settings });
    const undo = useRulesUndoStore.getState();
    assert.equal(undo.applyChange({ ...settings, rules: [zero] }, "测试停用"), true);
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(useConfigStore.getState().rulesSettings, settings);
    assert.equal(useRulesUndoStore.getState().undo(), false, "仅撤销一次");
    const beforeOptions: RulesSettings = { rules: [first], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true };
    useConfigStore.setState({ rulesSettings: beforeOptions });
    undo.applyChange({ ...beforeOptions, createGroupTabs: false, crossPanelMerge: true }, "测试设置恢复");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(useConfigStore.getState().rulesSettings, beforeOptions, "撤销也移除本次新增的可选设置");
    useConfigStore.setState({ rulesSettings: settings });
    undo.applyChange({ ...settings, rules: [zero] }, "测试排序");
    useConfigStore.getState().setRulesSettings({ rules: [shadow] });
    assert.equal(useRulesUndoStore.getState().undo(), false, "不覆盖后续编辑");
    assert.deepEqual(useConfigStore.getState().rulesSettings.rules, [shadow]);
  } finally {
    useConfigStore.setState({ rulesSettings: original });
    useRulesUndoStore.setState({ entry: originalUndo });
  }
  // Option A + B enhancements: shadowedBy diagnostics, notStartsWith, testTabAgainstRules, buildDraftRuleFromTabs
  assert.deepEqual(stats.get("shadow")?.shadowedBy, [{ ruleId: "first", ruleName: "first", count: 3 }]);

  const negRule = rule("neg", {
    matchDomain: undefined,
    matchMode: "all",
    conditions: [
      { id: "c1", field: "domain", operator: "equals", value: "github.com" },
      { id: "c2", field: "urlPath", operator: "notStartsWith", value: "/issues" },
    ],
  });
  assert.equal(matchTabWithRule(tab("repo", "https://github.com/repo"), negRule), true);
  assert.equal(matchTabWithRule(tab("issues", "https://github.com/issues"), negRule), false);

  const testRes = testTabAgainstRules({ url: "https://github.com/issues", title: "Issues" }, [first, shadow]);
  assert.equal(testRes.winningRule?.id, "first");
  assert.equal(testRes.winningIndex, 0);
  assert.equal(testRes.matchedRules.length, 2);

  const draft = buildDraftRuleFromTabs(tabs.slice(0, 3), "GitHub 沉淀");
  assert.equal(draft.name, "GitHub 沉淀");
  assert.equal(draft.conditions?.[0]?.field, "domain");
  assert.equal(draft.conditions?.[0]?.value, "github.com");

  console.log("Rule validation, import modes, safe batch actions, priority changes and undo tests passed.");
}
