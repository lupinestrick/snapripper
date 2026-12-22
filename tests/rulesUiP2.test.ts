import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  UNSPECIFIED_CONTAINER_HINT,
  applyRuleDraftPlan,
  buildRuleTesterInput,
  getRuleTesterContainerHint,
  isRuleEditorDirty,
  planRuleDraftApply,
  prepareConditionOperatorChange,
  rulesUseContainerInput,
} from "../src/components/rules/ruleCommitActions";
import {
  RULE_BATCH_REVIEW_VISIBLE_LIMIT,
  summarizeRuleSortChanges,
} from "../src/components/rules/ruleBatchReview";
import { shouldComputeRuleChatSnapshotContext } from "../src/components/rules/ruleChatGeneration";
import { testTabAgainstRules } from "../src/services/ruleEngine";
import type { CategorizationRule } from "../src/types/sidebery";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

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
    { id: `cond_${id}`, field: "domain", operator: "contains", value: "github.com" },
  ],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
  color: "#3b82f6",
  ...extra,
});

export function runRulesUiP2Tests(): boolean {
  console.log("▶ Running Rules UI P2 (ticket 12) Tests...");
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

  /* ------------------------------------------------------------------ */
  /* COR(54): switching a condition operator to regex validates first    */
  /* ------------------------------------------------------------------ */

  check(() => {
    const context = { panelIds: ["main"], containerIds: ["work"] };
    const rule = makeRule("bad-regex", {
      conditions: [{ id: "c1", field: "urlPath", operator: "contains", value: "[" }],
    });
    const rejected = prepareConditionOperatorChange(rule, 0, "regex", context);
    assert.equal(rejected.nextRule, null, "invalid regex must not produce a committable rule");
    assert.equal(rejected.error, "正则表达式无效");

    const validRule = makeRule("ok-regex", {
      conditions: [{ id: "c1", field: "urlPath", operator: "contains", value: "^/docs" }],
    });
    const accepted = prepareConditionOperatorChange(validRule, 0, "regex", context);
    assert.equal(accepted.error, null);
    assert.equal(accepted.nextRule?.conditions?.[0].operator, "regex");
    assert.equal(accepted.nextRule?.conditions?.[0].value, "^/docs");

    // Leaving regex mode with an invalid pattern must still be allowed.
    const leaveInvalid = prepareConditionOperatorChange(
      { ...rule, conditions: [{ id: "c1", field: "urlPath", operator: "regex", value: "[" }] },
      0,
      "contains",
      context
    );
    assert.equal(leaveInvalid.error, null);
    assert.equal(leaveInvalid.nextRule?.conditions?.[0].operator, "contains");

    // No-op switch returns no change and no error.
    assert.deepEqual(prepareConditionOperatorChange(validRule, 0, "contains", context), {
      nextRule: null,
      error: null,
    });
    const missing = prepareConditionOperatorChange(validRule, 9, "regex", context);
    assert.equal(missing.nextRule, null);
    assert.ok(missing.error);
  }, "switching an operator to regex rejects invalid patterns and accepts valid ones");

  /* ------------------------------------------------------------------ */
  /* COR(55): rule editor dirty check                                    */
  /* ------------------------------------------------------------------ */

  check(() => {
    const initial = makeRule("edit-me", { name: "GitHub" });
    const cleanClone = structuredClone(initial);
    assert.equal(isRuleEditorDirty(initial, cleanClone), false);

    // A brand new rule whose draft gained the auto-generated empty condition is clean.
    const newInitial: Omit<CategorizationRule, "id"> = {
      name: "",
      enabled: true,
      scope: "all",
      targetScopeId: "",
      matchMode: "all",
      conditions: [],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#3b82f6",
    };
    const newDraft: CategorizationRule = {
      id: "draft_1",
      ...newInitial,
      conditions: [{ id: "cond_1", field: "domain", operator: "contains", value: "" }],
    };
    assert.equal(isRuleEditorDirty(newInitial, newDraft), false);

    assert.equal(isRuleEditorDirty(initial, { ...cleanClone, name: "GitHub 2" }), true);
    assert.equal(isRuleEditorDirty(initial, { ...cleanClone, color: "#ef4444" }), true);
    assert.equal(isRuleEditorDirty(initial, { ...cleanClone, minThreshold: 4 }), true);
    assert.equal(
      isRuleEditorDirty(initial, {
        ...cleanClone,
        conditions: [{ id: "cond_edit-me", field: "domain", operator: "contains", value: "gitlab.com" }],
      }),
      true
    );
    assert.equal(
      isRuleEditorDirty(initial, { ...cleanClone, action: { type: "exempt" } }),
      true
    );
    assert.equal(isRuleEditorDirty(initial, { ...cleanClone, enabled: false }), true);
    assert.equal(isRuleEditorDirty(null, cleanClone), false);
    assert.equal(isRuleEditorDirty(initial, null), false);
  }, "isRuleEditorDirty detects unsaved draft edits and ignores untouched normalized drafts");

  /* ------------------------------------------------------------------ */
  /* COR(56): AI draft same-name apply plan + diff                       */
  /* ------------------------------------------------------------------ */

  check(() => {
    const existing = makeRule("rule_github", {
      name: "GitHub",
      conditions: [{ id: "c1", field: "domain", operator: "contains", value: "github.com" }],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#3b82f6",
      enabled: true,
    });
    const overwriteDraft = makeRule("draft_1", {
      name: " github ",
      conditions: [{ id: "d1", field: "domain", operator: "contains", value: "gitlab.com" }],
      action: { type: "exempt" },
      minThreshold: 3,
      color: "#ef4444",
      enabled: false,
    });
    const newDraft = makeRule("draft_2", {
      name: "News",
      conditions: [{ id: "d2", field: "domain", operator: "contains", value: "news.ycombinator.com" }],
    });

    const plan = planRuleDraftApply([existing], [overwriteDraft, newDraft]);
    assert.equal(plan.overwrites.length, 1);
    assert.equal(plan.additions.length, 1);
    const overwrite = plan.overwrites[0];
    assert.equal(overwrite.existingRule.id, "rule_github");
    assert.equal(overwrite.ruleName, "GitHub");
    assert.equal(overwrite.draft.id, "draft_1");
    const changedFields = overwrite.diffs.map((diff) => diff.field);
    for (const field of ["conditions", "action", "minThreshold", "color", "enabled"]) {
      assert.ok(changedFields.includes(field as never), `diff should include ${field}`);
    }
    assert.equal(changedFields.includes("scope"), false, "unchanged fields are not listed");
    const conditionsDiff = overwrite.diffs.find((diff) => diff.field === "conditions");
    assert.ok(conditionsDiff?.before.includes("github.com"));
    assert.ok(conditionsDiff?.after.includes("gitlab.com"));
    assert.equal(plan.additions[0].id, "draft_2");

    const merged = applyRuleDraftPlan([existing], plan, { saveDisabled: false });
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, "rule_github", "existing id is preserved on overwrite");
    assert.equal(merged[0].conditions?.[0].value, "gitlab.com");
    assert.equal(merged[0].action?.type, "exempt");
    assert.equal(merged[0].enabled, false);
    assert.ok(merged[1].id.startsWith("rule_"), "new drafts get a fresh rule id");
    assert.equal(merged[1].name, "News");

    const saveDisabledMerged = applyRuleDraftPlan([existing], plan, { saveDisabled: true });
    assert.equal(saveDisabledMerged.every((rule) => rule.enabled === false), true);

    // Identical draft (same values) produces no field diffs.
    const identical = planRuleDraftApply([existing], [{ ...existing, id: "draft_same" }]);
    assert.equal(identical.overwrites.length, 1);
    assert.equal(identical.overwrites[0].diffs.length, 0);
    assert.equal(planRuleDraftApply([existing], []).overwrites.length, 0);
  }, "same-name AI drafts plan an overwrite with field diffs and preserve existing ids");

  /* ------------------------------------------------------------------ */
  /* PFM(16): rule chat snapshot context skips work while closed          */
  /* ------------------------------------------------------------------ */

  check(() => {
    assert.equal(
      shouldComputeRuleChatSnapshotContext({ isOpen: false, hasSnapshot: true, tabCount: 500 }),
      false
    );
    assert.equal(
      shouldComputeRuleChatSnapshotContext({ isOpen: true, hasSnapshot: true, tabCount: 500 }),
      true
    );
    assert.equal(
      shouldComputeRuleChatSnapshotContext({ isOpen: true, hasSnapshot: false, tabCount: 0 }),
      false
    );
    assert.equal(
      shouldComputeRuleChatSnapshotContext({ isOpen: true, hasSnapshot: true, tabCount: 0 }),
      false
    );
  }, "snapshot context is only computed while the AI rules chat is open with a snapshot");

  /* ------------------------------------------------------------------ */
  /* UX(2): single-rule tester supports panel/container input             */
  /* ------------------------------------------------------------------ */

  check(() => {
    const panelRule = makeRule("panel-rule", {
      scope: "panel",
      targetScopeId: "docs",
      conditions: [{ id: "c1", field: "domain", operator: "contains", value: "github.com" }],
    });
    const containerConditionRule = makeRule("container-rule", {
      conditions: [{ id: "c2", field: "container", operator: "equals", value: "work" }],
    });
    const plainRule = makeRule("plain-rule");

    assert.equal(rulesUseContainerInput([plainRule]), false);
    assert.equal(rulesUseContainerInput([containerConditionRule]), true);
    assert.equal(
      rulesUseContainerInput([makeRule("scope-container", { scope: "container", targetScopeId: "work" })]),
      true
    );

    const panelInput = buildRuleTesterInput({
      url: "https://github.com/docs",
      title: "Docs",
      panelId: "docs",
      containerId: "",
    });
    assert.equal(panelInput.panelId, "docs");
    assert.equal("containerId" in panelInput, false, "empty container stays unspecified");
    assert.equal(testTabAgainstRules(panelInput, [panelRule]).winningRule?.id, "panel-rule");
    const otherPanel = buildRuleTesterInput({
      url: "https://github.com/docs",
      title: "Docs",
      panelId: "main",
    });
    assert.equal(testTabAgainstRules(otherPanel, [panelRule]).winningRule, null);

    const containerInput = buildRuleTesterInput({
      url: "https://github.com/docs",
      panelId: "main",
      containerId: "work",
    });
    assert.equal(testTabAgainstRules(containerInput, [containerConditionRule]).winningRule?.id, "container-rule");
    const noContainerInput = buildRuleTesterInput({ url: "https://github.com/docs", panelId: "main" });
    assert.equal(testTabAgainstRules(noContainerInput, [containerConditionRule]).winningRule, null);

    assert.equal(getRuleTesterContainerHint("", [plainRule]), null);
    assert.equal(getRuleTesterContainerHint("", [containerConditionRule]), UNSPECIFIED_CONTAINER_HINT);
    assert.equal(getRuleTesterContainerHint("work", [containerConditionRule]), null);
    assert.ok(UNSPECIFIED_CONTAINER_HINT.includes("未指定容器"));
  }, "rule tester accepts panel and container inputs and flags an unspecified container");

  /* ------------------------------------------------------------------ */
  /* UI(2): batch review summarizes/limits sort change rows              */
  /* ------------------------------------------------------------------ */

  check(() => {
    const changes = Array.from({ length: 130 }, (_, i) => ({
      tabId: `tab_${i}`,
      title: `Tab ${i}`,
      fromRuleName: i % 3 === 0 ? "Alpha" : "Beta",
      toRuleName: i % 3 === 0 ? "Gamma" : "Alpha",
    }));
    const summary = summarizeRuleSortChanges(changes);
    assert.equal(summary.total, 130);
    assert.equal(summary.visible.length, RULE_BATCH_REVIEW_VISIBLE_LIMIT);
    assert.equal(summary.hiddenCount, 130 - RULE_BATCH_REVIEW_VISIBLE_LIMIT);
    assert.equal(summary.transitions.length, 2);
    assert.equal(summary.transitions[0].fromRuleName, "Alpha");
    assert.equal(summary.transitions[0].toRuleName, "Gamma");
    assert.equal(summary.transitions[0].count, 44);
    assert.equal(summary.transitions[1].count, 86);

    const small = summarizeRuleSortChanges(changes.slice(0, 5));
    assert.equal(small.hiddenCount, 0);
    assert.equal(small.visible.length, 5);
    assert.deepEqual(summarizeRuleSortChanges([], 50), {
      visible: [],
      total: 0,
      hiddenCount: 0,
      transitions: [],
    });
  }, "batch review limits visible rows and aggregates transitions with total/remainder");

  /* ------------------------------------------------------------------ */
  /* Source guards for the UI-only behaviors                             */
  /* ------------------------------------------------------------------ */

  check(() => {
    const inspector = readSource("src/components/rules/RuleInspectorBody.tsx");
    assert.match(inspector, /prepareConditionOperatorChange\(/, "inspector should validate operator switches with the helper");
    assert.match(inspector, /setConditionError\(/, "inspector should surface the rejected regex error");
    assert.match(inspector, /conditionError/, "inspector should render the condition error");
    assert.doesNotMatch(
      inspector,
      /conditions\[\$\{index\}\]\.operator/,
      "operator switch must not validate only the operator field and ignore regex errors"
    );
  }, "RuleInspectorBody validates operator switches before committing and shows errors");

  check(() => {
    const editor = readSource("src/components/rules/RuleEditorModal.tsx");
    assert.match(editor, /isRuleEditorDirty\(/, "editor should compute dirty state from initialRule vs draft");
    assert.match(editor, /confirmAction\(/, "editor should confirm before discarding dirty edits");
    assert.match(editor, /requestClose/, "editor close paths should go through the dirty-checked requestClose");
    assert.match(editor, /onOpenChange=\{\(open\) => \{?\s*if \(!open\) requestClose/, "dialog dismiss should route through requestClose");
  }, "RuleEditorModal confirms closing when there are unsaved changes");

  check(() => {
    const chat = readSource("src/components/rules/AIRulesChatModal.tsx");
    assert.match(chat, /planRuleDraftApply\(/, "AI chat should plan same-name overwrites before applying");
    assert.match(chat, /applyRuleDraftPlan\(/, "AI chat should apply drafts through the shared plan helper");
    assert.match(chat, /pendingApply/, "AI chat should hold overwrites for confirmation");
    assert.match(chat, /确认覆盖/, "AI chat should ask the user to confirm overwriting same-name rules");
    assert.match(chat, /diffs\.map|diffs\.length/, "AI chat should render field diffs for overwritten rules");
    assert.match(chat, /shouldComputeRuleChatSnapshotContext\(/, "AI chat should gate snapshot context computation on isOpen");
  }, "AIRulesChatModal shows overwrite diffs before applying and skips context when closed");

  check(() => {
    const split = readSource("src/components/rules/RulesSplitList.tsx");
    assert.match(split, /const RuleListRow = React\.memo\(/, "RuleListRow should be memoized");
    assert.match(split, /useCallback\(/, "RulesSplitList should stabilize row callbacks with useCallback");
    assert.doesNotMatch(
      split,
      /onMoveByKeyboard=\{\(direction\) =>/,
      "RuleListRow keyboard reorder callback must be stable instead of inline"
    );
    const page = readSource("src/components/rules/RulesPage.tsx");
    assert.match(page, /draggedRuleIdxRef/, "RulesPage should read dragged index from a ref for stable drag callbacks");
    assert.doesNotMatch(
      page,
      /onDragOverIdx=\{\(idx\) =>/,
      "RuleGridCard drag-over callback must be stable instead of inline"
    );
    assert.match(page, /const handleDragOverRuleIdx = useCallback\(/, "RulesPage should memoize the drag-over handler");
  }, "rule list rows and grid cards receive stable callbacks so memoization holds");

  check(() => {
    const inspector = readSource("src/components/rules/RuleInspectorBody.tsx");
    const page = readSource("src/components/rules/RulesPage.tsx");
    for (const [name, source] of [["RuleInspectorBody", inspector], ["RulesPage", page]] as const) {
      assert.match(source, /buildRuleTesterInput\(/, `${name} tester should build panel/container test input`);
      assert.match(source, /getRuleTesterContainerHint\(/, `${name} tester should show the unspecified-container hint`);
      assert.match(source, /测试面板/, `${name} tester should offer a panel selector`);
      assert.match(source, /测试容器/, `${name} tester should offer a container selector`);
      assert.doesNotMatch(
        source,
        /testTabAgainstRules\(\{ url: testUrl, title: testTitle \}/,
        `${name} tester must not ignore panel/container inputs`
      );
    }
  }, "both rule testers select panel/container and pass them to the rule engine");

  check(() => {
    const editor = readSource("src/components/rules/RuleEditorModal.tsx");
    assert.match(editor, /aria-label=\{`颜色 \$\{c\}`\}/, "color swatches need an accessible name");
    assert.match(editor, /aria-pressed=\{draft\.color === c\}/, "color swatches need a pressed/selected state");
    assert.match(editor, /role="radiogroup"/, "match mode control should be a radiogroup");
    assert.match(editor, /role="radio"/, "match mode options should be radios");
    assert.match(editor, /aria-checked=\{/, "match mode radios need checked state");
    assert.match(editor, /aria-label=\{`删除条件 \$\{idx \+ 1\}`\}/, "delete condition buttons need an accessible name");
    assert.match(editor, /htmlFor="rule-editor-name"/, "name label should associate with its input");
    assert.match(editor, /id="rule-editor-name"/, "name input needs an id");
    assert.match(editor, /htmlFor="rule-editor-threshold"/, "threshold label should associate with its input");
    assert.match(editor, /id="rule-editor-threshold"/, "threshold input needs an id");
  }, "RuleEditorModal controls expose accessible names, selected state, and label associations");

  check(() => {
    const modal = readSource("src/components/rules/RuleBatchReviewModal.tsx");
    assert.match(modal, /summarizeRuleSortChanges\(/, "batch review should summarize changes before rendering");
    assert.match(modal, /hiddenCount/, "batch review should show how many change rows were omitted");
    assert.match(modal, /transitions/, "batch review should aggregate transitions by rule pair");
  }, "RuleBatchReviewModal renders a bounded/aggregated list with total and remainder hint");

  console.log(`Rules UI P2 Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
