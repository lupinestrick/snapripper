import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  applyRulesToTreeNodes,
  collectRuleHitDetails,
  getRuleEffectiveHitLabel,
  getRuleEffectiveHitTooltip,
  getRuleHitStatusLabel,
  matchTabWithRule,
  parseAIRulesFromResponse,
  previewRulesOnTabs,
  testTabAgainstRules,
} from "../src/services/ruleEngine";
import { pickFallbackRuleId } from "../src/components/rules/ruleCommitActions";
import { buildTabTree } from "../src/services/snapshotParser";
import { copyTextToClipboard } from "../src/utils/clipboard";
import type {
  CategorizationRule,
  RulesSettings,
  SideberyTab,
} from "../src/types/sidebery";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

const makeTab = (id: string, url: string, extra: Partial<SideberyTab> = {}): SideberyTab => ({
  id,
  url,
  title: id,
  panelId: "main",
  parentId: -1,
  lvl: 0,
  ...extra,
});

const makeRule = (id: string, extra: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id,
  name: id,
  enabled: true,
  scope: "all",
  matchMode: "all",
  conditions: [{ id: `${id}_c0`, field: "domain", operator: "contains", value: "github.com" }],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
  color: "#3b82f6",
  ...extra,
});

const validDraft = (name: string) => ({
  name,
  enabled: true,
  scope: "all",
  matchMode: "all",
  conditions: [{ field: "domain", operator: "contains", value: "github.com" }],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
});

const invalidRegexDraft = (name: string) => ({
  name,
  enabled: true,
  scope: "all",
  matchMode: "all",
  conditions: [{ field: "url", operator: "regex", value: "[" }],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
});

export async function runRulesP3Tests(): Promise<boolean> {
  console.log("▶ Running Rules P3 (ticket 20) Tests...");
  let passed = 0;
  let failed = 0;

  function check(fn: () => void | Promise<void>, desc: string) {
    try {
      const result = fn();
      if (result instanceof Promise) {
        throw new Error("async checks must use checkAsync");
      }
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  async function checkAsync(fn: () => Promise<void>, desc: string) {
    try {
      await fn();
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  const context = { panelIds: ["main", "research"], containerIds: ["work"] };

  /* ------------------------------------------------------------------ */
  /* COR(76): parseAIRulesFromResponse wrapper + candidate fallback      */
  /* ------------------------------------------------------------------ */

  check(() => {
    const wrapped = JSON.stringify({ rules: [validDraft("Wrapped")] });
    const parsedFence = parseAIRulesFromResponse("说明文字\n```json\n" + wrapped + "\n```", context);
    assert.equal(parsedFence.rules?.length, 1, "{rules:[...]} 代码围栏可解析");
    assert.equal(parsedFence.rules?.[0].name, "Wrapped");

    const parsedProse = parseAIRulesFromResponse("结果如下：" + wrapped + " 以上。", context);
    assert.equal(parsedProse.rules?.length, 1, "未带围栏的 {rules:[...]} 包装可解析");

    // Last fenced candidate is invalid; parser must continue to earlier valid candidate.
    const fallback = parseAIRulesFromResponse(
      "```json\n" +
        JSON.stringify([validDraft("Good")]) +
        "\n```\n\n```json\n" +
        JSON.stringify([invalidRegexDraft("Bad")]) +
        "\n```",
      context
    );
    assert.equal(fallback.rules?.length, 1, "首个候选校验失败后继续尝试其余候选");
    assert.equal(fallback.rules?.[0].name, "Good");

    // Two naked arrays separated by prose (previously greedy regex merged them).
    const multiNaked = parseAIRulesFromResponse(
      "示例（无效）：" +
        JSON.stringify([invalidRegexDraft("ExampleBad")]) +
        "\n最终结果：\n" +
        JSON.stringify([validDraft("Final")]),
      context
    );
    assert.equal(multiNaked.rules?.length, 1, "多段裸数组不会因贪婪匹配互相吞并");
    assert.equal(multiNaked.rules?.[0].name, "Final");

    // All candidates fail validation -> aggregate issues from every candidate.
    const allInvalid = parseAIRulesFromResponse(
      "```json\n" +
        JSON.stringify([invalidRegexDraft("BadRegex")]) +
        "\n```\n\n```json\n" +
        JSON.stringify([{ ...validDraft("NoName"), name: " " }]) +
        "\n```",
      context
    );
    assert.equal(allInvalid.rules, undefined);
    assert.ok(Array.isArray(allInvalid.validationIssues), "全部失败时返回校验问题");
    const messages = (allInvalid.validationIssues || []).map((issue) => issue.message).join(" | ");
    assert.match(messages, /正则表达式无效/, "汇总包含第一个候选的问题");
    assert.match(messages, /请输入规则名称/, "汇总包含其余候选的问题");

    // Non-rules JSON is still reported as unparseable without validation issues.
    const noRules = parseAIRulesFromResponse("这里没有任何规则 JSON", context);
    assert.equal(noRules.rules, undefined);
    assert.equal(noRules.validationIssues, undefined);
  }, "COR(76): parses {rules:[...]} and falls back across candidates with aggregated validation issues");

  /* ------------------------------------------------------------------ */
  /* COR(83): non-all scope with empty targetScopeId matches nothing     */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs = [
      makeTab("t1", "https://github.com/a", { panelId: "main" }),
      makeTab("t2", "https://github.com/b", { panelId: "research", containerId: "work" }),
    ];
    const panelEmpty = makeRule("panel-empty", { scope: "panel", targetScopeId: "" });
    const containerEmpty = makeRule("container-empty", { scope: "container", targetScopeId: "" });
    for (const tab of tabs) {
      assert.equal(matchTabWithRule(tab, panelEmpty), false, "scope=panel 且目标为空不匹配任何标签");
      assert.equal(matchTabWithRule(tab, containerEmpty), false, "scope=container 且目标为空不匹配任何标签");
    }
    const stats = previewRulesOnTabs(tabs, [panelEmpty, containerEmpty]);
    assert.equal(stats.get("panel-empty")?.effectiveHits, 0);
    assert.equal(stats.get("container-empty")?.effectiveHits, 0);
    assert.equal(
      testTabAgainstRules({ url: "https://github.com/a", title: "a", panelId: "main" }, [panelEmpty])
        .winningRule,
      null,
      "测试器也不把空目标作用域退化为全部标签"
    );

    // Sanity: explicit scope targets still match.
    const panelScoped = makeRule("panel-research", { scope: "panel", targetScopeId: "research" });
    assert.equal(matchTabWithRule(tabs[0], panelScoped), false);
    assert.equal(matchTabWithRule(tabs[1], panelScoped), true);
    const containerScoped = makeRule("container-work", { scope: "container", targetScopeId: "work" });
    assert.equal(matchTabWithRule(tabs[0], containerScoped), false);
    assert.equal(matchTabWithRule(tabs[1], containerScoped), true);
  }, "COR(83): panel/container scope with empty targetScopeId matches no tabs");

  /* ------------------------------------------------------------------ */
  /* COR(84): applyRulesToTreeNodes tolerates decisions with stale rules */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs = [
      makeTab("a", "https://github.com/a"),
      makeTab("b", "https://github.com/b"),
      makeTab("c", "https://other.test/c"),
    ];
    const nodes = buildTabTree(tabs);
    const activeRule = makeRule("active");
    const disabledRule = makeRule("disabled", { enabled: false });
    const settings: RulesSettings = {
      rules: [activeRule, disabledRule],
      defaultMinThreshold: 2,
      treatExistingGroupsAsUnit: true,
    };

    const decisions = new Map<string, CategorizationRule | null>([
      ["a", disabledRule],
      ["b", makeRule("ghost-rule", { enabled: true })],
      ["c", null],
    ]);
    const applied = applyRulesToTreeNodes(
      nodes,
      settings,
      "moz-extension://sidebery-placeholder",
      decisions
    );
    assert.equal(applied.matchedCount, 0, "引用停用/不存在规则的决策不计入命中");
    assert.equal(applied.groupsCreated, 0, "引用停用/不存在规则的决策不建组");
    assert.deepEqual(
      applied.newNodes.map((node) => node.tab.id),
      ["a", "b", "c"],
      "未分配的标签保持原始顺序"
    );

    // Decisions referencing an active rule still group as before.
    const validDecisions = new Map<string, CategorizationRule | null>([
      ["a", activeRule],
      ["b", activeRule],
      ["c", null],
    ]);
    const grouped = applyRulesToTreeNodes(
      nodes,
      settings,
      "moz-extension://sidebery-placeholder",
      validDecisions
    );
    assert.equal(grouped.matchedCount, 2);
    assert.equal(grouped.groupsCreated, 1);
    assert.equal(grouped.newNodes[0].children.length, 2);
  }, "COR(84): decisions referencing disabled or unknown rules are treated as unassigned");

  /* ------------------------------------------------------------------ */
  /* COR(91): exempt rule hit semantics + UI labels                      */
  /* ------------------------------------------------------------------ */

  check(() => {
    const tabs = [
      makeTab("t1", "https://github.com/a"),
      makeTab("t2", "https://github.com/b"),
    ];
    const exemptRule = makeRule("exempt", {
      action: { type: "exempt" },
      minThreshold: 1,
    });
    const laterRule = makeRule("later");

    // Verified facts: exempt rules claim tabs (block later rules) but do not group/move.
    const stats = previewRulesOnTabs(tabs, [exemptRule, laterRule]);
    assert.equal(stats.get("exempt")?.effectiveHits, 2, "exempt 规则认领命中标签");
    assert.equal(stats.get("later")?.effectiveHits, 0, "被 exempt 认领的标签阻止后续规则匹配");
    assert.equal(stats.get("later")?.shadowedHits, 2);

    const details = collectRuleHitDetails(tabs, [exemptRule, laterRule], exemptRule);
    assert.ok(details.rows.every((row) => row.status === "effective"), "命中详情沿用 effective 状态");

    const nodes = buildTabTree(tabs);
    const applied = applyRulesToTreeNodes(nodes, {
      rules: [exemptRule, laterRule],
      defaultMinThreshold: 1,
      treatExistingGroupsAsUnit: true,
    });
    assert.equal(applied.matchedCount, 0, "exempt 不建组/移动，不计入 matchedCount");
    assert.equal(applied.groupsCreated, 0);
    assert.deepEqual(applied.newNodes.map((node) => node.tab.id), ["t1", "t2"]);

    // UI wording distinguishes exempt protection from grouping/moving actions.
    assert.equal(getRuleEffectiveHitLabel(exemptRule), "跳过保护");
    assert.equal(getRuleEffectiveHitLabel(laterRule), "生效");
    assert.equal(getRuleEffectiveHitLabel(null), "生效");
    assert.match(getRuleEffectiveHitTooltip(exemptRule), /保护/);
    assert.match(getRuleEffectiveHitTooltip(exemptRule), /不建组/);
    assert.match(getRuleEffectiveHitTooltip(laterRule), /抢占/);
    assert.equal(getRuleHitStatusLabel(exemptRule, "effective"), "跳过保护");
    assert.equal(getRuleHitStatusLabel(laterRule, "effective"), "生效");
    assert.equal(getRuleHitStatusLabel(exemptRule, "shadowed"), "被抢占");
    assert.equal(getRuleHitStatusLabel(exemptRule, "disabled"), "已停用");
    assert.equal(getRuleHitStatusLabel(exemptRule, "draft"), "未创建");

    const hopup = readSource("src/components/rules/RuleHitHopup.tsx");
    assert.match(hopup, /getRuleEffectiveHitLabel\(normalizedRule\)/, "命中弹层筛选项使用区分文案");
    assert.match(hopup, /getRuleEffectiveHitTooltip\(rule\)/, "命中弹层徽标带语义说明");
    const split = readSource("src/components/rules/RulesSplitList.tsx");
    assert.match(split, /label=\{getRuleEffectiveHitLabel\(selectedRule\)\}/, "检查器统计按钮使用区分文案");
    const inspector = readSource("src/components/rules/RuleInspectorBody.tsx");
    assert.match(inspector, /个标签被跳过保护/, "检查器示例说明标注跳过保护语义");
  }, "COR(91): verified exempt semantics and UI labels distinguish protection from grouping");

  /* ------------------------------------------------------------------ */
  /* PFM(24): live trace timer isolated from the modal                    */
  /* ------------------------------------------------------------------ */

  check(() => {
    const chat = readSource("src/components/rules/AIRulesChatModal.tsx");
    assert.match(chat, /const LIVE_TRACE_TICK_MS = 500;/, "实时链路计时步进降为 500ms");
    assert.match(chat, /const LiveRuleThinkingTrace = React\.memo\(/, "计时拆到独立 memo 子组件");
    assert.match(chat, /<LiveRuleThinkingTrace\b/, "模态仅渲染子组件订阅计时");
    assert.match(chat, /LiveRuleThinkingTrace[\s\S]*window\.setInterval/, "计时器位于子组件内");
    const modalStart = chat.indexOf("export function AIRulesChatModal");
    assert.ok(modalStart > 0);
    const modalBody = chat.slice(modalStart);
    assert.equal(
      /setInterval\s*\(/.test(modalBody),
      false,
      "模态顶层不再用 setInterval 更新 liveTrace state"
    );
    assert.equal(
      /setLiveTrace\(\(prev\)\s*=>\s*\{[\s\S]{0,200}durationMs:\s*now/.test(modalBody),
      false,
      "顶层不再每 200ms 计算 durationMs 触发整模态重渲染"
    );
  }, "PFM(24): live trace timing lives in a child component with 500ms ticks");

  /* ------------------------------------------------------------------ */
  /* UX(7): clipboard copy only reports success on real success           */
  /* ------------------------------------------------------------------ */

  await checkAsync(async () => {
    assert.equal(
      await copyTextToClipboard("https://github.com/a", {
        writeText: async () => {},
      }),
      true,
      "写入成功返回 true"
    );
    assert.equal(
      await copyTextToClipboard("https://github.com/a", {
        writeText: async () => {
          throw new Error("denied");
        },
        execCommandCopy: () => false,
      }),
      false,
      "写入被拒绝且降级失败返回 false"
    );
    assert.equal(
      await copyTextToClipboard("https://github.com/a", {
        writeText: async () => {
          throw new Error("denied");
        },
        execCommandCopy: (text) => text === "https://github.com/a",
      }),
      true,
      "写入被拒绝时 execCommand 降级成功返回 true"
    );
    assert.equal(
      await copyTextToClipboard("https://github.com/a", {
        execCommandCopy: () => true,
      }),
      true,
      "Clipboard API 缺失时降级复制成功返回 true"
    );

    const hopup = readSource("src/components/rules/RuleHitHopup.tsx");
    assert.match(hopup, /const copied = await copyTextToClipboard\(tab\.url\)/, "复制按钮等待剪贴板结果");
    assert.match(hopup, /if \(copied\)[\s\S]{0,120}toast\.success\("已复制 URL"\)/, "仅在成功时提示成功");
    assert.match(hopup, /toast\.error\("复制失败，请手动复制"\)/, "失败时提示失败");
    assert.equal(/copyResult\.catch\(\(\) => \{\}\)/.test(hopup), false, "不再吞掉剪贴板拒绝");
  }, "UX(7): copy URL reports failure when clipboard write fails or is unavailable");

  /* ------------------------------------------------------------------ */
  /* UX(9): selection fallback stays within visible rules                 */
  /* ------------------------------------------------------------------ */

  check(() => {
    const entry = (originalIndex: number) => ({
      rule: { id: `r${originalIndex}` },
      originalIndex,
    });
    assert.equal(
      pickFallbackRuleId([entry(0), entry(1), entry(3), entry(4)], 2),
      "r3",
      "删除后优先选择原索引之后的最近可见规则"
    );
    assert.equal(
      pickFallbackRuleId([entry(0), entry(1), entry(3)], 4),
      "r3",
      "删除末项时回退到最近可见的前一项"
    );
    assert.equal(
      pickFallbackRuleId([entry(1), entry(2)], 0),
      "r1",
      "删除首项时回退到最近可见的后一项"
    );
    assert.equal(pickFallbackRuleId([entry(2)], 5), "r2", "仅剩一条可见规则时选中它");
    assert.equal(pickFallbackRuleId([], 1), null, "没有可见规则时返回 null");
    assert.equal(
      pickFallbackRuleId([entry(0), entry(4)], 2),
      "r4",
      "距离相同优先选择原索引之后的可见规则"
    );

    const split = readSource("src/components/rules/RulesSplitList.tsx");
    assert.match(split, /pickFallbackRuleId\(visibleRules, lastKnownIndexRef\.current/, "回退在可见规则内查找");
    assert.equal(
      /const idx = Math\.min\(Math\.max\(lastKnownIndexRef\.current/.test(split),
      false,
      "不再从全量 normalizedRules 按索引取回退项"
    );
  }, "UX(9): deleted/undone rule selection falls back to the nearest visible rule");

  /* ------------------------------------------------------------------ */
  /* UI(7): narrow-screen rule editor condition rows                      */
  /* ------------------------------------------------------------------ */

  check(() => {
    const editor = readSource("src/components/rules/RuleEditorModal.tsx");
    assert.match(editor, /matchMedia\("\(max-width: 560px\)"\)/, "复用检查器的 560px 窄屏断点");
    assert.match(editor, /gridTemplateAreas: isNarrowLayout/, "窄屏条件行改为两行网格");
    assert.match(
      editor,
      /isNarrowLayout[\s\S]{0,160}"minmax\(0, 1fr\) minmax\(0, 1fr\) auto"/,
      "窄屏列宽不挤压值输入"
    );
    assert.match(editor, /data-condition-row=""/, "条件行带可测试标记");
  }, "UI(7): rule editor condition rows stack responsively on narrow viewports");

  /* ------------------------------------------------------------------ */
  /* UI(10): URL tester grid does not overflow on narrow viewports        */
  /* ------------------------------------------------------------------ */

  check(() => {
    const page = readSource("src/components/rules/RulesPage.tsx");
    assert.match(page, /repeat\(auto-fit, minmax\(180px, 1fr\)\)/, "URL 测试区使用自适应网格");
    assert.equal(
      /minmax\(220px, 2fr\) minmax\(160px, 1fr\)/.test(page),
      false,
      "移除固定两列最小宽度"
    );
  }, "UI(10): URL tester grid wraps instead of overflowing narrow containers");

  console.log(`Rules P3 tests: ${passed} passed, ${failed} failed.`);
  return failed === 0;
}
