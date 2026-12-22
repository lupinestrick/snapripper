import assert from "node:assert/strict";
import {
  RULE_COLOR_SWATCHES,
  cleanRuleForCommit,
  commitRuleAdd,
  commitRuleDelete,
  commitRuleDuplicate,
  commitRuleExcludeDomain,
  commitRuleMergeDraft,
  commitRuleReorder,
  commitRuleReplace,
  commitRuleSet,
  commitRuleToggle,
  createEmptyRuleCondition,
  createRuleDraft,
  createRuleId,
  getRuleFieldErrors,
  isRuleDraftEmpty,
  normalizeRuleDraft,
} from "../src/components/rules/ruleCommitActions";
import { useConfigStore } from "../src/store/useConfigStore";
import { useRulesUndoStore } from "../src/store/useRulesUndoStore";
import type {
  CategorizationRule,
  RuleActionType,
  RuleConditionField,
  RuleConditionOperator,
  RulesSettings,
} from "../src/types/sidebery";

const makeRule = (
  id: string,
  extra: Partial<CategorizationRule> = {}
): CategorizationRule => ({
  id,
  name: id,
  enabled: true,
  scope: "all",
  matchMode: "all",
  conditions: [
    { id: `cond_${id}`, field: "domain", operator: "contains", value: "example.com" },
  ],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
  color: "#3b82f6",
  ...extra,
});

const validationContext = { panelIds: ["main", "work"], containerIds: ["personal"] };

export function runRuleSplitCommitTests(): boolean {
  // --- RULE_COLOR_SWATCHES ---
  assert.deepEqual(RULE_COLOR_SWATCHES, [
    "#3b82f6",
    "#10b981",
    "#ef4444",
    "#06b6d4",
    "#8b5cf6",
    "#f59e0b",
    "#ec4899",
    "#64748b",
    "#f97316",
  ]);

  // --- createRuleId / createEmptyRuleCondition / createRuleDraft ---
  const uuidId = createRuleId();
  assert.ok(uuidId.startsWith("rule_"));
  assert.notEqual(uuidId, createRuleId());
  assert.ok(createRuleId("draft").startsWith("draft_"));
  assert.ok(createRuleId("cond").startsWith("cond_"));

  const emptyCond = createEmptyRuleCondition();
  assert.ok(emptyCond.id.startsWith("cond_"));
  assert.equal(emptyCond.field, "domain");
  assert.equal(emptyCond.operator, "contains");
  assert.equal(emptyCond.value, "");

  const freshDraft = createRuleDraft(3);
  assert.ok(freshDraft.id.startsWith("draft_"));
  assert.equal(freshDraft.name, "");
  assert.equal(freshDraft.enabled, true);
  assert.equal(freshDraft.scope, "all");
  assert.equal(freshDraft.targetScopeId, "");
  assert.equal(freshDraft.matchMode, "all");
  assert.equal(freshDraft.conditions?.length, 1);
  assert.equal(freshDraft.conditions?.[0].value, "");
  assert.deepEqual(freshDraft.action, { type: "group", createGroup: true });
  assert.equal(freshDraft.minThreshold, 3);
  assert.equal(freshDraft.color, "#3b82f6");
  assert.equal(createRuleDraft(0).minThreshold, 2, "defaultMinThreshold 0 回退为 2");

  // --- normalizeRuleDraft ---
  const normalizedFresh = normalizeRuleDraft(freshDraft, 2);
  assert.equal(normalizedFresh.id, freshDraft.id);
  assert.equal(normalizedFresh.matchMode, "all");
  assert.equal(normalizedFresh.minThreshold, 3);

  const normalizedEmpty = normalizeRuleDraft({} as Omit<CategorizationRule, "id">, 2);
  assert.ok(normalizedEmpty.id.startsWith("draft_"));
  assert.equal(normalizedEmpty.name, "");
  assert.equal(normalizedEmpty.enabled, true);
  assert.equal(normalizedEmpty.scope, "all");
  assert.equal(normalizedEmpty.targetScopeId, "");
  assert.equal(normalizedEmpty.matchMode, "all");
  assert.equal(normalizedEmpty.conditions?.length, 1);
  assert.equal(normalizedEmpty.action?.type, "group");
  assert.equal(normalizedEmpty.minThreshold, 2);
  assert.equal(normalizedEmpty.color, "#3b82f6");

  const legacyDraft = normalizeRuleDraft(
    {
      name: "GitHub",
      enabled: false,
      scope: "all",
      matchDomain: "github.com",
      matchKeyword: "docs",
      minThreshold: 4,
      color: "#ef4444",
    },
    2
  );
  assert.ok(legacyDraft.id.startsWith("draft_"));
  assert.equal(legacyDraft.conditions?.length, 2);
  assert.deepEqual(
    legacyDraft.conditions?.map((c) => [c.field, c.operator, c.value]),
    [
      ["domain", "contains", "github.com"],
      ["title", "contains", "docs"],
    ]
  );
  assert.equal(legacyDraft.matchMode, "any", "旧版规则保持原有 any 语义");
  assert.equal(legacyDraft.enabled, false);
  assert.equal(legacyDraft.minThreshold, 4);
  assert.equal(legacyDraft.color, "#ef4444");

  const normalizedNoThreshold = normalizeRuleDraft(
    { id: "pending_1", name: "x", enabled: true, scope: "all", minThreshold: 0 },
    5
  );
  assert.equal(normalizedNoThreshold.id, "pending_1");
  assert.equal(normalizedNoThreshold.minThreshold, 5);

  const emptyConditionsDraft = normalizeRuleDraft(
    {
      id: "d2",
      name: "d2",
      enabled: true,
      scope: "all",
      matchMode: "all",
      conditions: [],
      minThreshold: 2,
    },
    2
  );
  assert.equal(emptyConditionsDraft.conditions?.length, 1, "无条件的草稿补一条空条件");
  assert.equal(emptyConditionsDraft.matchMode, "all");

  const panelDraft = normalizeRuleDraft(
    {
      id: "d3",
      name: "d3",
      enabled: true,
      scope: "panel",
      targetScopeId: "work",
      matchMode: "all",
      conditions: [{ id: "c1", field: "title", operator: "contains", value: "foo" }],
      action: { type: "moveToPanel", targetPanelId: "work" },
      minThreshold: 2,
    },
    2
  );
  assert.equal(panelDraft.scope, "panel");
  assert.equal(panelDraft.targetScopeId, "work");
  assert.equal(panelDraft.action?.targetPanelId, "work");

  // --- isRuleDraftEmpty ---
  assert.equal(isRuleDraftEmpty(createRuleDraft(2)), true);
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), minThreshold: 9, color: "#ef4444" }),
    true,
    "仅阈值/颜色变化仍视为空草稿"
  );
  assert.equal(isRuleDraftEmpty({ ...createRuleDraft(2), name: "   " }), true);
  assert.equal(isRuleDraftEmpty({ ...createRuleDraft(2), name: "GitHub" }), false);
  assert.equal(
    isRuleDraftEmpty({
      ...createRuleDraft(2),
      conditions: [{ id: "c", field: "domain", operator: "contains", value: "   " }],
    }),
    true
  );
  assert.equal(
    isRuleDraftEmpty({
      ...createRuleDraft(2),
      conditions: [{ id: "c", field: "domain", operator: "contains", value: "github.com" }],
    }),
    false
  );
  assert.equal(isRuleDraftEmpty({ ...createRuleDraft(2), matchMode: "any" }), false);
  assert.equal(isRuleDraftEmpty({ ...createRuleDraft(2), scope: "panel" }), false);
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), scope: "all", targetScopeId: "work" }),
    false
  );
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), action: { type: "moveToPanel", targetPanelId: "work" } }),
    false
  );
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), action: { type: "groupAndMove", targetPanelId: "work" } }),
    false
  );
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), action: { type: "group", targetPanelId: "work" } }),
    false
  );
  assert.equal(
    isRuleDraftEmpty({ ...createRuleDraft(2), action: { type: "exempt" } }),
    false
  );
  assert.equal(
    isRuleDraftEmpty({
      ...createRuleDraft(2),
      matchDomain: "github.com",
      conditions: [],
    }),
    false,
    "旧版 matchDomain 被标准化后视为非空"
  );

  // --- cleanRuleForCommit ---
  const cleanedLegacy = cleanRuleForCommit({
    id: "legacy",
    name: "  Legacy Rule  ",
    enabled: true,
    scope: "all",
    matchDomain: "github.com,example.com",
    matchKeyword: " docs ",
    minThreshold: 2,
  });
  assert.equal(cleanedLegacy.name, "Legacy Rule");
  assert.equal("matchDomain" in cleanedLegacy, false, "提交时清除 matchDomain");
  assert.equal("matchKeyword" in cleanedLegacy, false, "提交时清除 matchKeyword");
  assert.deepEqual(
    cleanedLegacy.conditions?.map((c) => [c.field, c.operator, c.value]),
    [
      ["domain", "contains", "github.com,example.com"],
      ["title", "contains", "docs"],
    ]
  );
  assert.equal(cleanedLegacy.action?.type, "group");
  assert.equal(cleanedLegacy.action?.createGroup, true);

  const cleanedGroupMove = cleanRuleForCommit({
    ...makeRule("gm"),
    action: { type: "groupAndMove", targetPanelId: "work", targetPanelName: " Work " },
  });
  assert.equal(cleanedGroupMove.action?.createGroup, true);
  assert.equal(cleanedGroupMove.action?.targetPanelId, "work");
  assert.equal(cleanedGroupMove.action?.targetPanelName, " Work ");

  const cleanedMove = cleanRuleForCommit({
    ...makeRule("mv"),
    action: { type: "moveToPanel", targetPanelId: "work" },
  });
  assert.equal(cleanedMove.action?.createGroup, false);
  assert.equal(cleanedMove.action?.targetPanelId, "work");

  const cleanedExempt = cleanRuleForCommit({
    ...makeRule("ex"),
    action: { type: "exempt" },
  });
  assert.equal(cleanedExempt.action?.type, "exempt");
  assert.equal(cleanedExempt.action?.createGroup, false);

  // --- getRuleFieldErrors ---
  const noName = cleanRuleForCommit({ ...makeRule("n"), name: "   " });
  assert.equal(
    getRuleFieldErrors(noName, validationContext, ["name"]).length,
    1
  );
  assert.equal(
    getRuleFieldErrors(noName, validationContext, ["name"])[0].message,
    "请输入规则名称"
  );
  assert.equal(getRuleFieldErrors(noName, validationContext, ["conditions"]).length, 0);
  assert.equal(getRuleFieldErrors(noName, validationContext, ["scope"]).length, 0);

  const badValueRule = makeRule("bv", {
    conditions: [
      { id: "c1", field: "domain", operator: "contains", value: "example.com" },
      { id: "c2", field: "title", operator: "contains", value: "  " },
    ],
  });
  assert.equal(getRuleFieldErrors(badValueRule, validationContext, ["conditions[1]"]).length, 1);
  assert.equal(
    getRuleFieldErrors(badValueRule, validationContext, ["conditions[1].value"]).length,
    1
  );
  assert.equal(getRuleFieldErrors(badValueRule, validationContext, ["conditions[0]"]).length, 0);
  assert.equal(
    getRuleFieldErrors(badValueRule, validationContext, ["conditions[0]"]).some((i) =>
      i.path.includes("conditions[1]")
    ),
    false
  );
  assert.equal(
    getRuleFieldErrors(badValueRule, validationContext, ["conditions"]).length,
    1,
    "conditions 前缀匹配索引子路径"
  );
  assert.equal(getRuleFieldErrors(badValueRule, validationContext, ["name"]).length, 0);

  const badFieldRule = makeRule("bf", {
    conditions: [
      { id: "c1", field: "bogus" as RuleConditionField, operator: "contains", value: "x" },
    ],
  });
  const fieldErrors = getRuleFieldErrors(badFieldRule, validationContext, ["conditions[0]"]);
  assert.equal(fieldErrors.length, 1);
  assert.equal(fieldErrors[0].path, "rules[0].conditions[0].field");

  const badOperatorRule = makeRule("bo", {
    conditions: [
      { id: "c1", field: "domain", operator: "bogus" as RuleConditionOperator, value: "x" },
    ],
  });
  assert.ok(
    getRuleFieldErrors(badOperatorRule, validationContext, ["conditions[0]"]).some(
      (i) => i.path === "rules[0].conditions[0].operator"
    )
  );

  const noConditionRule = cleanRuleForCommit({
    id: "nc",
    name: "No Condition",
    enabled: true,
    scope: "all",
    matchMode: "all",
    conditions: [],
    minThreshold: 2,
  });
  const noConditionErrors = getRuleFieldErrors(noConditionRule, validationContext, ["conditions"]);
  assert.equal(noConditionErrors.length, 1);
  assert.equal(noConditionErrors[0].path, "rules[0].conditions");

  const badActionRule = makeRule("ba", { action: { type: "moveToPanel", targetPanelId: "missing" } });
  const actionErrors = getRuleFieldErrors(badActionRule, validationContext, ["action"]);
  assert.equal(actionErrors.length, 1);
  assert.equal(actionErrors[0].path, "rules[0].action.targetPanelId");
  assert.equal(
    getRuleFieldErrors(badActionRule, validationContext, ["action.targetPanelId"]).length,
    1
  );
  assert.equal(getRuleFieldErrors(badActionRule, validationContext, ["scope"]).length, 0);

  const invalidActionType = makeRule("iat", {
    action: { type: "bogus" as RuleActionType },
  });
  const invalidActionErrors = getRuleFieldErrors(invalidActionType, validationContext, ["action"]);
  assert.equal(invalidActionErrors.length, 1);
  assert.equal(invalidActionErrors[0].path, "rules[0].action");

  const badThreshold = makeRule("bt", { minThreshold: 0 });
  assert.equal(getRuleFieldErrors(badThreshold, validationContext, ["minThreshold"]).length, 1);
  assert.equal(getRuleFieldErrors(badThreshold, validationContext, ["minThreshold"])[0].message, "最低成组数量必须是正整数");
  const bigThreshold = makeRule("bt2", { minThreshold: 101 });
  assert.equal(
    getRuleFieldErrors(bigThreshold, validationContext, ["minThreshold"])[0].message,
    "最低成组数量不能超过 100"
  );

  const panelScopeMissing = makeRule("psm", { scope: "panel", targetScopeId: "" });
  assert.ok(
    getRuleFieldErrors(panelScopeMissing, validationContext, ["targetScopeId"]).some(
      (i) => i.path === "rules[0].targetScopeId"
    )
  );
  assert.equal(getRuleFieldErrors(panelScopeMissing, validationContext, ["scope"]).length, 0);

  const badScope = makeRule("bs", { scope: "window" as CategorizationRule["scope"] });
  assert.equal(getRuleFieldErrors(badScope, validationContext, ["scope"]).length, 1);

  const warningOnly = makeRule("wo", { action: { type: "moveToPanel", targetPanelId: "future" } });
  assert.deepEqual(
    getRuleFieldErrors(warningOnly, {}, ["action"]),
    [],
    "警告不阻塞提交"
  );

  const badColor = makeRule("bc", { color: "red" });
  assert.equal(getRuleFieldErrors(badColor, validationContext, ["color"]).length, 1);

  const legacyForCommit = {
    id: "legacy-ok",
    name: "Legacy OK",
    enabled: true,
    scope: "all" as const,
    matchDomain: "github.com",
    minThreshold: 2,
  };
  assert.equal(
    getRuleFieldErrors(legacyForCommit, validationContext, ["name", "conditions"]).length,
    0,
    "清理后的旧版规则通过校验"
  );

  // --- Commit helpers: state changes, undo, labels, no-ops ---
  const alpha = makeRule("alpha", { name: "Alpha" });
  const beta = makeRule("beta", { name: "Beta", enabled: false });
  const gamma = makeRule("gamma", { name: "Gamma" });
  const baseSettings: RulesSettings = {
    rules: [alpha, beta, gamma],
    defaultMinThreshold: 2,
    treatExistingGroupsAsUnit: true,
  };
  const originalSettings = useConfigStore.getState().rulesSettings;
  const originalUndoEntry = useRulesUndoStore.getState().entry;
  const resetBase = () => {
    useConfigStore.setState({ rulesSettings: structuredClone(baseSettings) });
    useRulesUndoStore.setState({ entry: null });
  };
  const currentRules = () => useConfigStore.getState().rulesSettings.rules;
  const currentLabel = () => useRulesUndoStore.getState().entry?.label;

  try {
    // commitRuleReplace
    resetBase();
    const nextAlpha = { ...alpha, name: "Alpha 2", color: "#10b981" };
    assert.equal(commitRuleReplace(nextAlpha, "编辑规则「Alpha」"), true);
    assert.deepEqual(currentRules()[0], nextAlpha);
    assert.deepEqual(currentRules().slice(1), baseSettings.rules.slice(1));
    assert.equal(currentLabel(), "编辑规则「Alpha」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules(), baseSettings.rules);
    assert.equal(currentLabel(), undefined);

    resetBase();
    assert.equal(commitRuleReplace({ ...alpha }, "noop"), false, "内容相同返回 false");
    assert.equal(useRulesUndoStore.getState().entry, null, "无变更不写入撤销记录");
    assert.equal(commitRuleReplace({ ...alpha, id: "missing" }, "missing"), false);
    assert.equal(useRulesUndoStore.getState().entry, null);
    assert.equal(commitRuleReplace(null as unknown as CategorizationRule, "null"), false);

    // commitRuleAdd
    resetBase();
    const generated = commitRuleAdd(
      {
        name: "Delta",
        enabled: true,
        scope: "all",
        matchMode: "all",
        conditions: [{ id: "cd", field: "domain", operator: "equals", value: "delta.test" }],
        action: { type: "group", createGroup: true },
        minThreshold: 2,
      },
      "创建规则「Delta」"
    );
    assert.ok(generated);
    assert.ok(generated!.id.startsWith("rule_"), "缺省 id 自动生成");
    assert.equal(generated!.name, "Delta");
    assert.equal(currentRules().length, 4);
    assert.equal(currentRules()[3].id, generated!.id);
    assert.equal(currentLabel(), "创建规则「Delta」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);

    resetBase();
    const explicit = commitRuleAdd(
      { ...makeRule("custom_id", { name: "Custom" }), id: "custom_id" },
      "创建规则「Custom」"
    );
    assert.equal(explicit?.id, "custom_id");
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma", "custom_id"]);
    assert.equal(useRulesUndoStore.getState().undo(), true);

    resetBase();
    assert.equal(commitRuleAdd({ ...alpha, id: "alpha" }, "dup"), null, "重复 id 不添加");
    assert.equal(useRulesUndoStore.getState().entry, null);
    assert.equal(currentRules().length, 3);
    assert.equal(commitRuleAdd(null as unknown as CategorizationRule, "null"), null);

    // commitRuleDelete
    resetBase();
    assert.equal(commitRuleDelete("beta", "删除规则「Beta」"), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "gamma"]);
    assert.equal(currentLabel(), "删除规则「Beta」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);

    resetBase();
    assert.equal(commitRuleDelete("missing", "删除规则「?」"), false);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // commitRuleToggle
    resetBase();
    assert.equal(commitRuleToggle("alpha"), true);
    assert.equal(currentRules()[0].enabled, false);
    assert.equal(currentLabel(), "停用规则「Alpha」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.equal(currentRules()[0].enabled, true);

    resetBase();
    assert.equal(commitRuleToggle("beta"), true);
    assert.equal(currentRules()[1].enabled, true);
    assert.equal(currentLabel(), "启用规则「Beta」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.equal(currentRules()[1].enabled, false);

    resetBase();
    assert.equal(commitRuleToggle("missing"), false);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // commitRuleReorder
    resetBase();
    assert.equal(commitRuleReorder(0, 2), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["beta", "gamma", "alpha"]);
    assert.equal(currentLabel(), "调整「Alpha」优先级");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);

    resetBase();
    assert.equal(commitRuleReorder(2, 0), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["gamma", "alpha", "beta"]);
    assert.equal(currentLabel(), "调整「Gamma」优先级");
    assert.equal(useRulesUndoStore.getState().undo(), true);

    resetBase();
    assert.equal(commitRuleReorder(1, 1), false, "同位置无操作");
    assert.equal(commitRuleReorder(-1, 0), false);
    assert.equal(commitRuleReorder(0, 3), false);
    assert.equal(commitRuleReorder(0, 99), false);
    assert.equal(commitRuleReorder(0.5, 1), false);
    assert.equal(useRulesUndoStore.getState().entry, null);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);

    // commitRuleDuplicate
    resetBase();
    const copy = commitRuleDuplicate(alpha);
    assert.ok(copy);
    assert.notEqual(copy!.id, alpha.id);
    assert.ok(copy!.id.startsWith("rule_"));
    assert.equal(copy!.name, "Alpha (副本)");
    assert.equal(copy!.conditions?.[0].value, "example.com");
    assert.notEqual(copy!.conditions, alpha.conditions, "复制条件数组避免共享引用");
    assert.notEqual(copy!.conditions?.[0], alpha.conditions?.[0], "复制条件对象避免共享引用");
    assert.equal(currentRules().length, 4);
    assert.equal(currentRules()[3].id, copy!.id);
    assert.equal(alpha.name, "Alpha", "原规则不被修改");
    assert.equal(alpha.conditions?.[0].value, "example.com");
    assert.equal(currentLabel(), "复制规则「Alpha」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);

    resetBase();
    assert.equal(commitRuleDuplicate(null as unknown as CategorizationRule), null);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // commitRuleMergeDraft
    resetBase();
    const mergeDraft = createRuleDraft(2);
    mergeDraft.name = "Draft News";
    mergeDraft.conditions = [
      { id: "d1", field: "domain", operator: "contains", value: "example.com" },
      { id: "d2", field: "title", operator: "contains", value: "News" },
      { id: "d3", field: "title", operator: "contains", value: "   " },
    ];
    const mergedBeta = commitRuleMergeDraft("beta", mergeDraft);
    assert.ok(mergedBeta);
    assert.equal(mergedBeta!.id, "beta");
    assert.equal(mergedBeta!.name, "Beta", "目标规则其他字段不变");
    assert.equal(mergedBeta!.enabled, false);
    assert.equal(mergedBeta!.minThreshold, 2);
    assert.equal(mergedBeta!.color, "#3b82f6");
    assert.deepEqual(
      mergedBeta!.conditions?.map((c) => [c.field, c.operator, c.value]),
      [
        ["domain", "contains", "example.com"],
        ["title", "contains", "News"],
      ],
      "仅合并新增且非空的条件"
    );
    assert.deepEqual(currentRules()[1], mergedBeta);
    assert.equal(currentLabel(), "合并草稿到「Beta」");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);
    assert.deepEqual(currentRules()[1].conditions, beta.conditions);

    resetBase();
    assert.equal(commitRuleMergeDraft("missing", mergeDraft), null);
    assert.equal(useRulesUndoStore.getState().entry, null);

    resetBase();
    const legacyTarget: CategorizationRule = {
      id: "legacy_target",
      name: "Legacy Target",
      enabled: true,
      scope: "all",
      matchDomain: "github.com",
      minThreshold: 2,
    };
    useConfigStore.setState({
      rulesSettings: { ...baseSettings, rules: [legacyTarget] },
    });
    const mergedLegacy = commitRuleMergeDraft("legacy_target", mergeDraft);
    assert.ok(mergedLegacy);
    assert.equal("matchDomain" in mergedLegacy!, false, "合并结果清理旧版字段");
    assert.deepEqual(
      mergedLegacy!.conditions?.map((c) => [c.field, c.operator, c.value]),
      [
        ["domain", "contains", "github.com"],
        ["domain", "contains", "example.com"],
        ["title", "contains", "News"],
      ]
    );

    resetBase();
    assert.equal(
      commitRuleMergeDraft("alpha", { ...createRuleDraft(2), conditions: [{ id: "x", field: "domain", operator: "contains", value: "example.com" }] }),
      null,
      "没有新增条件时不提交"
    );
    assert.equal(useRulesUndoStore.getState().entry, null);

    // commitRuleExcludeDomain
    resetBase();
    const excluded = commitRuleExcludeDomain("alpha", "ads.example.com");
    assert.ok(excluded);
    assert.equal(excluded!.id, "alpha");
    assert.equal(excluded!.name, "Alpha");
    assert.equal(excluded!.conditions?.length, 2);
    const newCond = excluded!.conditions![1];
    assert.ok(newCond.id.startsWith("cond_"));
    assert.equal(newCond.field, "domain");
    assert.equal(newCond.operator, "notContains");
    assert.equal(newCond.value, "ads.example.com");
    assert.deepEqual(excluded!.conditions![0], alpha.conditions![0]);
    assert.equal(excluded!.scope, "all");
    assert.equal(excluded!.action?.type, "group");
    assert.equal(currentLabel(), "排除域名 ads.example.com");
    assert.deepEqual(currentRules()[0], excluded);
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules()[0], alpha);

    resetBase();
    const trimmedDomain = commitRuleExcludeDomain("alpha", "  ads.example.com  ");
    assert.equal(trimmedDomain?.conditions?.[1].value, "ads.example.com");
    assert.equal(currentLabel(), "排除域名 ads.example.com");
    assert.equal(useRulesUndoStore.getState().undo(), true);

    resetBase();
    useConfigStore.setState({
      rulesSettings: {
        ...baseSettings,
        rules: [
          {
            ...alpha,
            conditions: [
              { id: "c0", field: "domain", operator: "notContains", value: "ads.example.com" },
            ],
          },
          { ...gamma, matchMode: "any" },
          {
            ...beta,
            conditions: [
              { id: "c1", field: "domain", operator: "notEquals", value: "bad.example.com" },
            ],
          },
          {
            id: "legacy_exclude",
            name: "Legacy Exclude",
            enabled: true,
            scope: "all",
            matchMode: "all",
            matchDomain: "github.com",
            minThreshold: 2,
          },
        ],
      },
    });
    assert.equal(commitRuleExcludeDomain("alpha", "ADS.EXAMPLE.COM"), null, "已存在相同排除条件时不重复添加");
    assert.equal(commitRuleExcludeDomain("beta", "bad.example.com"), null, "notEquals 同样视为已排除");
    assert.equal(commitRuleExcludeDomain("gamma", "ads.example.com"), null, "OR 模式规则禁止排除域名");
    assert.equal(commitRuleExcludeDomain("missing", "ads.example.com"), null);
    assert.equal(commitRuleExcludeDomain("alpha", "   "), null, "空域名不提交");
    assert.equal(useRulesUndoStore.getState().entry, null);

    const legacyExcluded = commitRuleExcludeDomain("legacy_exclude", "bad.com");
    assert.ok(legacyExcluded, "matchMode all 的旧版规则可排除域名");
    assert.equal("matchDomain" in legacyExcluded!, false);
    assert.equal(legacyExcluded!.conditions?.[0].value, "github.com");
    assert.equal(legacyExcluded!.conditions?.[1].operator, "notContains");
    assert.equal(legacyExcluded!.conditions?.[1].value, "bad.com");

    const excludeAgain = commitRuleExcludeDomain("legacy_exclude", "other.com");
    assert.ok(excludeAgain);
    assert.equal(excludeAgain!.conditions?.length, 3);
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.equal(
      useConfigStore.getState().rulesSettings.rules.find((r) => r.id === "legacy_exclude")?.conditions?.length,
      2,
      "排除域名单步撤销"
    );

    // Legacy rule without matchMode defaults to legacy "any" and is blocked for exclude-domain.
    useConfigStore.setState({
      rulesSettings: {
        ...baseSettings,
        rules: [
          {
            id: "legacy_any",
            name: "Legacy Any",
            enabled: true,
            scope: "all",
            matchDomain: "github.com",
            minThreshold: 2,
          },
        ],
      },
    });
    useRulesUndoStore.setState({ entry: null });
    assert.equal(commitRuleExcludeDomain("legacy_any", "bad.com"), null);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // --- COR(10): every rule write validates before entering the undo stack ---
    const conditionsOf = (count: number, prefix: string): CategorizationRule["conditions"] =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}_c${i}`,
        field: "domain" as const,
        operator: "contains" as const,
        value: `${prefix}${i}.test`,
      }));
    const fiftyConditions = conditionsOf(50, "full");
    const fiftyOneConditions = conditionsOf(51, "over");

    // Merging past the 50-condition limit is rejected (no write, no undo entry).
    resetBase();
    const fullRule = makeRule("full", { name: "Full", conditions: fiftyConditions });
    useConfigStore.setState({ rulesSettings: { ...baseSettings, rules: [fullRule] } });
    useRulesUndoStore.setState({ entry: null });
    const extraDraft = createRuleDraft(2);
    extraDraft.conditions = [
      { id: "extra", field: "title", operator: "contains", value: "Extra" },
    ];
    assert.equal(
      commitRuleMergeDraft("full", extraDraft),
      null,
      "合并后超过 50 条条件必须被拒绝"
    );
    assert.equal(currentRules()[0].conditions?.length, 50);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // Editing/adding/duplicating invalid rules is rejected.
    resetBase();
    assert.equal(
      commitRuleReplace(
        makeRule("alpha", { name: "Alpha", conditions: fiftyOneConditions }),
        "编辑规则「Alpha」"
      ),
      false
    );
    assert.equal(commitRuleReplace({ ...alpha, name: "   " }, "编辑规则「Alpha」"), false);
    assert.deepEqual(currentRules(), baseSettings.rules);
    assert.equal(useRulesUndoStore.getState().entry, null);

    resetBase();
    assert.equal(
      commitRuleAdd(
        makeRule("too_many", { name: "Too Many", conditions: fiftyOneConditions }),
        "创建规则「Too Many」"
      ),
      null
    );
    assert.equal(currentRules().length, 3);
    assert.equal(useRulesUndoStore.getState().entry, null);

    resetBase();
    const longNameRule = makeRule("long", { name: "a".repeat(200) });
    useConfigStore.setState({ rulesSettings: { ...baseSettings, rules: [longNameRule] } });
    useRulesUndoStore.setState({ entry: null });
    assert.equal(commitRuleDuplicate(longNameRule), null, "复制后名称超长必须被拒绝");
    assert.equal(currentRules().length, 1);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // Excluding a domain cannot push a rule past the 50-condition limit.
    resetBase();
    useConfigStore.setState({ rulesSettings: { ...baseSettings, rules: [fullRule] } });
    useRulesUndoStore.setState({ entry: null });
    assert.equal(commitRuleExcludeDomain("full", "ads.example.com"), null);
    assert.equal(currentRules()[0].conditions?.length, 50);
    assert.equal(useRulesUndoStore.getState().entry, null);

    // Batch commit rejects an invalid ruleset and applies valid ones undoably.
    resetBase();
    const invalidRule = makeRule("invalid", { name: "Invalid", conditions: fiftyOneConditions });
    assert.equal(
      commitRuleSet([...baseSettings.rules, invalidRule], "批量操作"),
      false,
      "包含非法规则的批量写入必须被阻止"
    );
    assert.deepEqual(currentRules(), baseSettings.rules);
    assert.equal(useRulesUndoStore.getState().entry, null);

    assert.equal(commitRuleSet([gamma, alpha, beta], "按命中数排序"), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["gamma", "alpha", "beta"]);
    assert.equal(currentLabel(), "按命中数排序");
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(currentRules().map((r) => r.id), ["alpha", "beta", "gamma"]);
    assert.equal(commitRuleSet([alpha, beta, gamma], "noop"), false, "无变更不写入撤销记录");
    assert.equal(useRulesUndoStore.getState().entry, null);
  } finally {
    useConfigStore.setState({ rulesSettings: originalSettings });
    useRulesUndoStore.setState({ entry: originalUndoEntry });
  }

  console.log("Rule split commit actions tests passed.");
  return true;
}
