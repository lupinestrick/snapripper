import assert from "node:assert/strict";
import { computeSnapshotDiff, type ProcessingOptions } from "../src/services/diffEngine";
import {
  MAX_RULE_MATCH_CACHE_ENTRIES,
  RULE_HIT_DETAILS_RENDER_LIMIT,
  collectRuleHitDetails,
  compileRule,
  formatRuleConditionsCompact,
  getVisibleRuleHitRows,
  isDomainExcludedByRule,
  matchTabWithRule,
  mergeRuleConditions,
  previewRulesOnTabs,
} from "../src/services/ruleEngine";
import { DEFAULT_RULES } from "../src/constants/rulePresets";
import {
  MAX_CONDITIONS_PER_RULE,
  MAX_REGEX_LENGTH,
  isUnsafeRegexPattern,
  parseRulesImport,
  prepareRulesImport,
  validateRules,
} from "../src/services/ruleValidation";
import { extractDomainByMode } from "../src/services/domainMergeEngine";
import {
  commitRuleExcludeDomain,
  commitRuleMergeDraft,
  commitRuleReplace,
  createRuleDraft,
  getRuleFieldErrors,
  isRuleEditorDirty,
  validateRuleCommit,
} from "../src/components/rules/ruleCommitActions";
import { useConfigStore } from "../src/store/useConfigStore";
import { useRulesUndoStore } from "../src/store/useRulesUndoStore";
import type {
  CategorizationRule,
  RulesSettings,
  SideberySnapshot,
  SideberyTab,
} from "../src/types/sidebery";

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
  conditions: [{ id: `${id}_c0`, field: "domain", operator: "contains", value: "example.com" }],
  action: { type: "group", createGroup: true },
  minThreshold: 2,
  color: "#3b82f6",
  ...extra,
});

const makeSnapshot = (tabs: SideberyTab[]): SideberySnapshot => ({
  id: "ticket-11",
  time: 1,
  panels: { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } },
  windows: { "1": { tabs } },
});

const baseDiffOptions: ProcessingOptions = {
  enableDedup: false,
  enableRules: false,
  enableAICategorize: false,
  enableDomainMerge: false,
  crossPanelMerge: true,
  preserveSubtrees: true,
};

export function runRuleCoreP2Tests(): boolean {
  // --- COR(30): order-only changes are not discarded by unchanged detection ---
  {
    const tabs = [
      makeTab("a", "https://plain.test/a", { panelId: "a" }),
      makeTab("b", "https://b.test/b", { panelId: "a" }),
      makeTab("c", "https://plain.test/c", { panelId: "a" }),
    ];
    const reorderRule = makeRule("reorder", {
      conditions: [{ id: "c_b", field: "domain", operator: "equals", value: "b.test" }],
      action: { type: "moveToPanel", targetPanelId: "a" },
      minThreshold: 1,
    });
    const result = computeSnapshotDiff(
      makeSnapshot(tabs),
      { ...baseDiffOptions, enableRules: true },
      { rules: [reorderRule], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true }
    );
    const order = result.newSnapshot.windows["1"].tabs.map((tab) => String(tab.id));
    assert.deepEqual(order, ["b", "a", "c"], "仅顺序变化的重排不会被 unchanged 判定丢弃");
    const panelA = result.panelDiffs.find((diff) => diff.panelId === "a");
    assert.deepEqual(
      panelA?.afterTabs.map((tab) => String(tab.id)),
      ["b", "a", "c"],
      "Diff 面板结果反映重排后的顺序"
    );
  }

  // --- COR(38): domain contains = substring, equals = exact; exclude-domain semantics synced ---
  {
    const containsRule = makeRule("dom-contains", {
      conditions: [{ id: "c", field: "domain", operator: "contains", value: "google" }],
    });
    assert.equal(matchTabWithRule(makeTab("g", "https://google.com/"), containsRule), true);
    assert.equal(matchTabWithRule(makeTab("d", "https://docs.google.com/"), containsRule), true);
    assert.equal(matchTabWithRule(makeTab("m", "https://mygoogle.com/"), containsRule), true);
    assert.equal(matchTabWithRule(makeTab("e", "https://example.com/"), containsRule), false);

    const equalsRule = makeRule("dom-equals", {
      conditions: [{ id: "c", field: "domain", operator: "equals", value: "github.com" }],
    });
    assert.equal(matchTabWithRule(makeTab("g", "https://github.com/"), equalsRule), true);
    assert.equal(
      matchTabWithRule(makeTab("d", "https://docs.github.com/"), equalsRule),
      false,
      "domain equals 只做精确匹配，不再命中子域名"
    );
    const containsDomainRule = makeRule("dom-contains-gh", {
      conditions: [{ id: "c", field: "domain", operator: "contains", value: "github.com" }],
    });
    assert.equal(matchTabWithRule(makeTab("d", "https://docs.github.com/"), containsDomainRule), true);

    const excludeRule = makeRule("exclude", {
      conditions: [
        { id: "c1", field: "title", operator: "contains", value: "news" },
        { id: "c2", field: "domain", operator: "notContains", value: "ads.example.com" },
      ],
    });
    assert.equal(matchTabWithRule(makeTab("n", "https://ads.example.com/x", { title: "news" }), excludeRule), false);
    assert.equal(
      matchTabWithRule(makeTab("s", "https://sub.ads.example.com/x", { title: "news" }), excludeRule),
      false
    );
    assert.equal(
      matchTabWithRule(makeTab("o", "https://other.example.com/x", { title: "news" }), excludeRule),
      true
    );

    assert.equal(isDomainExcludedByRule(excludeRule, "ads.example.com"), true);
    assert.equal(isDomainExcludedByRule(excludeRule, "sub.ads.example.com"), true);
    assert.equal(isDomainExcludedByRule(excludeRule, "other.example.com"), false);
    const notEqualsRule = makeRule("not-eq", {
      conditions: [{ id: "c", field: "domain", operator: "notEquals", value: "bad.example.com" }],
    });
    assert.equal(isDomainExcludedByRule(notEqualsRule, "bad.example.com"), true);
    assert.equal(isDomainExcludedByRule(notEqualsRule, "sub.bad.example.com"), false);

    const originalSettings = useConfigStore.getState().rulesSettings;
    const originalUndo = useRulesUndoStore.getState().entry;
    try {
      const base = makeRule("r1", {
        conditions: [{ id: "c1", field: "title", operator: "contains", value: "news" }],
      });
      useConfigStore.setState({
        rulesSettings: { rules: [base], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true },
      });
      useRulesUndoStore.setState({ entry: null });
      const excluded = commitRuleExcludeDomain("r1", "ads.example.com");
      assert.ok(excluded);
      assert.equal(
        matchTabWithRule(makeTab("a", "https://ads.example.com/x", { title: "news" }), excluded!),
        false
      );
      assert.equal(
        matchTabWithRule(makeTab("s", "https://sub.ads.example.com/x", { title: "news" }), excluded!),
        false
      );
      assert.equal(
        matchTabWithRule(makeTab("o", "https://other.example.com/x", { title: "news" }), excluded!),
        true
      );

      const broadExclusion = makeRule("r2", {
        conditions: [
          { id: "c1", field: "title", operator: "contains", value: "news" },
          { id: "c2", field: "domain", operator: "notContains", value: "example.com" },
        ],
      });
      useConfigStore.setState({
        rulesSettings: { rules: [broadExclusion], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true },
      });
      useRulesUndoStore.setState({ entry: null });
      assert.equal(
        commitRuleExcludeDomain("r2", "ads.example.com"),
        null,
        "已被子串排除条件覆盖的域名不再重复添加排除条件"
      );
    } finally {
      useConfigStore.setState({ rulesSettings: originalSettings });
      useRulesUndoStore.setState({ entry: originalUndo });
    }
  }

  // --- COR(39): replace import preserves omitted global settings ---
  {
    const current: RulesSettings = {
      rules: [makeRule("current")],
      treatExistingGroupsAsUnit: false,
      defaultMinThreshold: 5,
      crossPanelMerge: true,
      createGroupTabs: false,
    };
    const legacyJson = JSON.stringify({ rules: [makeRule("legacy")] });
    const parsedLegacy = parseRulesImport(legacyJson, {});
    assert.equal(parsedLegacy.valid, true);
    assert.equal(
      parsedLegacy.settings?.treatExistingGroupsAsUnit,
      undefined,
      "旧版规则文件未提供的全局设置保持未提供状态"
    );
    assert.equal(parsedLegacy.settings?.defaultMinThreshold, undefined);
    const replacedLegacy = prepareRulesImport(current, parsedLegacy.settings!, "replace").settings;
    assert.deepEqual(replacedLegacy.rules.map((rule) => rule.id), ["legacy"]);
    assert.equal(replacedLegacy.treatExistingGroupsAsUnit, false, "替换导入保留当前 treatExistingGroupsAsUnit");
    assert.equal(replacedLegacy.defaultMinThreshold, 5, "替换导入保留当前 defaultMinThreshold");
    assert.equal(replacedLegacy.crossPanelMerge, true);
    assert.equal(replacedLegacy.createGroupTabs, false);
    const mergedLegacy = prepareRulesImport(current, parsedLegacy.settings!, "merge").settings;
    assert.equal(mergedLegacy.defaultMinThreshold, 5);
    assert.equal(mergedLegacy.treatExistingGroupsAsUnit, false);
    assert.deepEqual(mergedLegacy.rules.map((rule) => rule.id), ["current", "legacy"]);

    const envelopeJson = JSON.stringify({
      format: "snapripper-rules",
      version: 1,
      settings: { rules: [makeRule("envelope")] },
    });
    const parsedEnvelope = parseRulesImport(envelopeJson, {});
    assert.equal(parsedEnvelope.valid, true);
    const replacedEnvelope = prepareRulesImport(current, parsedEnvelope.settings!, "replace").settings;
    assert.equal(replacedEnvelope.defaultMinThreshold, 5, "旧版 envelope 替换导入同样保留当前阈值");
    assert.equal(replacedEnvelope.treatExistingGroupsAsUnit, false);

    const explicitJson = JSON.stringify({
      rules: [makeRule("explicit")],
      treatExistingGroupsAsUnit: true,
      defaultMinThreshold: 3,
    });
    const parsedExplicit = parseRulesImport(explicitJson, {});
    const replacedExplicit = prepareRulesImport(current, parsedExplicit.settings!, "replace").settings;
    assert.equal(replacedExplicit.treatExistingGroupsAsUnit, true, "显式提供的全局设置覆盖当前值");
    assert.equal(replacedExplicit.defaultMinThreshold, 3);
    assert.equal(replacedExplicit.crossPanelMerge, true, "未提供但可选设置的字段仍保留当前值");
    assert.equal(replacedExplicit.createGroupTabs, false);
  }

  // --- COR(40): condition limit rejected before write across merge/exclude/inspector append ---
  {
    const conditionsOf = (count: number, prefix: string): CategorizationRule["conditions"] =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}_c${i}`,
        field: "domain" as const,
        operator: "contains" as const,
        value: `${prefix}${i}.test`,
      }));
    const fullRule = makeRule("full", { conditions: conditionsOf(MAX_CONDITIONS_PER_RULE, "full") });
    const overflowRule = makeRule("overflow", {
      conditions: [
        ...conditionsOf(MAX_CONDITIONS_PER_RULE, "full"),
        { id: "extra", field: "title", operator: "contains", value: "Extra" },
      ],
    });
    const context = { panelIds: ["main", "a", "b"], containerIds: [] };
    const inspectorErrors = getRuleFieldErrors(overflowRule, context, [
      `conditions[${MAX_CONDITIONS_PER_RULE}]`,
    ]);
    assert.ok(
      inspectorErrors.some((issue) => issue.message.includes(String(MAX_CONDITIONS_PER_RULE))),
      "检查器追加条件时返回条件数量上限错误"
    );
    assert.ok(
      validateRuleCommit([overflowRule], context).error?.includes(String(MAX_CONDITIONS_PER_RULE)),
      "提交校验返回条件上限提示"
    );

    const originalSettings = useConfigStore.getState().rulesSettings;
    const originalUndo = useRulesUndoStore.getState().entry;
    try {
      const settings: RulesSettings = {
        rules: [fullRule],
        defaultMinThreshold: 2,
        treatExistingGroupsAsUnit: true,
      };
      useConfigStore.setState({ rulesSettings: settings });
      useRulesUndoStore.setState({ entry: null });
      assert.equal(commitRuleReplace(overflowRule, "编辑规则"), false);
      assert.equal(useConfigStore.getState().rulesSettings.rules[0].conditions?.length, MAX_CONDITIONS_PER_RULE);
      assert.equal(useRulesUndoStore.getState().entry, null, "超限编辑不写入撤销记录");

      const draft = createRuleDraft(2);
      draft.conditions = [{ id: "extra", field: "title", operator: "contains", value: "Extra" }];
      assert.equal(commitRuleMergeDraft("full", draft, context), null);
      assert.equal(useConfigStore.getState().rulesSettings.rules[0].conditions?.length, MAX_CONDITIONS_PER_RULE);
      assert.equal(useRulesUndoStore.getState().entry, null, "超限合并保持未提交状态");

      assert.equal(commitRuleExcludeDomain("full", "ads.example.com", context), null);
      assert.equal(useConfigStore.getState().rulesSettings.rules[0].conditions?.length, MAX_CONDITIONS_PER_RULE);
      assert.equal(useRulesUndoStore.getState().entry, null, "超限排除域名保持未提交状态");
    } finally {
      useConfigStore.setState({ rulesSettings: originalSettings });
      useRulesUndoStore.setState({ entry: originalUndo });
    }
  }

  // --- SEC(6): unsafe regex rejected, length tightened, runtime compiles only safe cached regex ---
  {
    const unsafePatterns = [
      "(a+)+$",
      "(a*)*",
      "(a+)*",
      "((a+))+",
      "(a|aa)+",
      "(a|a)+",
      "(\\w+\\s?)+",
      "(a)\\1",
      "(?<x>a)\\k<x>",
    ];
    for (const pattern of unsafePatterns) {
      assert.equal(isUnsafeRegexPattern(pattern), true, `高风险正则被识别: ${pattern}`);
      const result = validateRules(
        [
          makeRule("unsafe", {
            conditions: [{ id: "c", field: "url", operator: "regex", value: pattern }],
          }),
        ],
        {}
      );
      assert.equal(result.valid, false, `高风险正则被校验拒绝: ${pattern}`);
    }
    const safePatterns = [
      "^/docs",
      "github\\.com",
      "(foo|bar)+",
      "^many-\\d+$",
      "https?:\\/\\/([a-z]+)\\.mozilla\\.org",
      "(\\d{4})-(\\d{2})",
    ];
    for (const pattern of safePatterns) {
      assert.equal(isUnsafeRegexPattern(pattern), false, `正常正则放行: ${pattern}`);
      const result = validateRules(
        [
          makeRule("safe", {
            conditions: [{ id: "c", field: "url", operator: "regex", value: pattern }],
          }),
        ],
        {}
      );
      assert.equal(result.valid, true, `正常正则通过校验: ${pattern}`);
    }
    assert.ok(MAX_REGEX_LENGTH <= 200, "正则长度上限收紧到 200 字符以内");
    const tooLong = validateRules(
      [
        makeRule("long", {
          conditions: [{ id: "c", field: "url", operator: "regex", value: "a".repeat(MAX_REGEX_LENGTH + 1) }],
        }),
      ],
      {}
    );
    assert.equal(tooLong.valid, false);
    assert.ok(tooLong.issues.some((issue) => issue.message.includes("正则表达式过长")));

    const unsafeCompiled = compileRule(
      makeRule("unsafe-runtime", {
        conditions: [{ id: "c", field: "url", operator: "regex", value: "(a+)+$" }],
      })
    );
    assert.equal(unsafeCompiled.conditions[0].regex, null, "运行时不会编译高风险正则");
    assert.equal(
      matchTabWithRule(
        makeTab("t", "https://example.com/ab"),
        makeRule("unsafe-runtime-2", {
          conditions: [{ id: "c", field: "url", operator: "regex", value: "(a+)+$" }],
        })
      ),
      false
    );

    const OriginalRegExp = globalThis.RegExp;
    let constructions = 0;
    class CountingRegExp extends OriginalRegExp {
      constructor(pattern: string | RegExp, flags?: string) {
        super(pattern, flags);
        constructions += 1;
      }
    }
    (globalThis as unknown as { RegExp: typeof RegExp }).RegExp =
      CountingRegExp as unknown as typeof RegExp;
    try {
      const customPattern = "https?:\\/\\/([a-z]+)\\.mozilla\\.org";
      assert.equal(
        extractDomainByMode("https://developer.mozilla.org/zh-CN/docs", "custom", customPattern),
        "developer"
      );
      assert.equal(
        extractDomainByMode("https://developer.mozilla.org/en-US/docs", "custom", customPattern),
        "developer"
      );
      assert.ok(constructions <= 1, `自定义域名正则只编译一次并缓存（构造次数 ${constructions}）`);

      constructions = 0;
      assert.equal(
        extractDomainByMode("https://sub.example.com/path", "custom", "(a+)+$"),
        "sub.example.com",
        "高风险自定义域名正则回退为完整域名"
      );
      assert.equal(constructions, 0, "高风险自定义域名正则不会被编译");
    } finally {
      (globalThis as unknown as { RegExp: typeof RegExp }).RegExp = OriginalRegExp;
    }
  }

  // --- PFM(6): hit details single-pass/domain precomputed + render limit helper ---
  {
    const hitTabs = [
      makeTab("t1", "https://github.com/a", { title: "hit-1" }),
      makeTab("t2", "https://github.com/b", { title: "hit-2" }),
      makeTab("t3", "https://github.com/c", { title: "hit-3", pinned: true }),
      makeTab("t4", "about:blank", { title: "hit-4" }),
    ];
    const targetRule = makeRule("target", {
      conditions: [{ id: "c", field: "title", operator: "contains", value: "hit" }],
    });
    const highRule = makeRule("high", {
      conditions: [{ id: "c", field: "domain", operator: "equals", value: "github.com" }],
    });
    const details = collectRuleHitDetails(hitTabs, [highRule, targetRule], targetRule);
    assert.deepEqual(
      details.rows.map((row) => [row.tab.id, row.status, row.domain]),
      [
        ["t1", "shadowed", "github.com"],
        ["t2", "shadowed", "github.com"],
      ]
    );
    assert.equal(details.excludedMatches, 2);

    assert.ok(RULE_HIT_DETAILS_RENDER_LIMIT > 0 && RULE_HIT_DETAILS_RENDER_LIMIT <= 500);
    const manyRows = Array.from({ length: RULE_HIT_DETAILS_RENDER_LIMIT + 25 }, (_, i) => i);
    assert.equal(
      getVisibleRuleHitRows(manyRows, RULE_HIT_DETAILS_RENDER_LIMIT).length,
      RULE_HIT_DETAILS_RENDER_LIMIT,
      "命中详情弹层首屏只渲染上限行数"
    );
    assert.equal(
      getVisibleRuleHitRows(manyRows, RULE_HIT_DETAILS_RENDER_LIMIT * 2).length,
      manyRows.length,
      "加载更多后可渲染剩余行"
    );

    let titleReads = 0;
    const getterTabs: SideberyTab[] = Array.from({ length: 80 }, (_, i) => {
      const tab = makeTab(`gt${i}`, `https://github.com/${i}`);
      Object.defineProperty(tab, "title", {
        enumerable: true,
        configurable: true,
        get() {
          titleReads += 1;
          return `hit-${i}`;
        },
      });
      return tab;
    });
    const nonMatchingRules = Array.from({ length: 60 }, (_, i) =>
      makeRule(`no-${i}`, {
        conditions: [{ id: `c${i}`, field: "title", operator: "equals", value: "absent" }],
      })
    );
    const targetTitleRule = makeRule("target-title", {
      conditions: [{ id: "c", field: "title", operator: "contains", value: "hit" }],
    });
    const allRules = [...nonMatchingRules, targetTitleRule];
    const first = collectRuleHitDetails(getterTabs, allRules, targetTitleRule);
    assert.equal(first.rows.length, 80);
    titleReads = 0;
    const second = collectRuleHitDetails(getterTabs, allRules, targetTitleRule);
    assert.equal(second.rows.length, 80);
    assert.equal(second.rows[0].status, "effective");
    assert.ok(
      titleReads < 500,
      `重复计算命中详情复用命中缓存而不是逐标签重扫规则（读取次数 ${titleReads}）`
    );
  }

  // --- PFM(7): preview cache cap, LRU eviction, drafts do not pollute shared cache ---
  {
    const makeGetterTabs = () => {
      let reads = 0;
      const tabs: SideberyTab[] = Array.from({ length: 5 }, (_, i) => {
        const tab = makeTab(`pt${i}`, `https://github.com/${i}`);
        Object.defineProperty(tab, "title", {
          enumerable: true,
          configurable: true,
          get() {
            reads += 1;
            return `hit-${i}`;
          },
        });
        return tab;
      });
      return { tabs, getReads: () => reads, resetReads: () => { reads = 0; } };
    };
    const titleRule = (id: string, value = "hit") =>
      makeRule(id, {
        conditions: [{ id: `${id}_c`, field: "title", operator: "contains", value }],
      });

    // Draft previews are not cached (re-evaluated each keystroke) and never evict shared entries.
    {
      const { tabs, getReads, resetReads } = makeGetterTabs();
      const draft = titleRule("draft_live", "hit");
      const first = previewRulesOnTabs(tabs, [draft]);
      assert.equal(first.get("draft_live")?.potentialHits, 5);
      resetReads();
      const second = previewRulesOnTabs(tabs, [draft]);
      assert.equal(second.get("draft_live")?.potentialHits, 5, "草稿预览结果正确");
      assert.ok(getReads() > 0, "草稿预览不写入共享缓存，逐字输入不会累积缓存条目");

      const stable = titleRule("stable", "hit");
      const firstStable = previewRulesOnTabs(tabs, [stable]);
      assert.equal(firstStable.get("stable")?.potentialHits, 5);
      resetReads();
      const secondStable = previewRulesOnTabs(tabs, [stable]);
      assert.equal(secondStable.get("stable")?.potentialHits, 5);
      assert.ok(getReads() <= 3, `普通规则预览命中共享缓存（仅读取最多 3 条示例标题，读取次数 ${getReads()}）`);

      resetReads();
      const explicitNoCache = previewRulesOnTabs(tabs, [stable], {}, { cache: false });
      assert.equal(explicitNoCache.get("stable")?.potentialHits, 5);
      assert.ok(getReads() > 0, "cache:false 的预览不读取也不写入共享缓存");
    }

    // Cache size is bounded; old entries are evicted so memory does not grow without limit.
    {
      const { tabs, getReads, resetReads } = makeGetterTabs();
      const capRule = titleRule("cap-rule", "hit");
      assert.equal(previewRulesOnTabs(tabs, [capRule]).get("cap-rule")?.potentialHits, 5);
      resetReads();
      assert.equal(previewRulesOnTabs(tabs, [capRule]).get("cap-rule")?.potentialHits, 5);
      assert.ok(getReads() <= 3, `precondition: 首次预览已缓存（读取次数 ${getReads()}）`);

      for (let i = 0; i < MAX_RULE_MATCH_CACHE_ENTRIES + 5; i++) {
        const filler = titleRule(`filler-${i}`, "hit");
        assert.equal(previewRulesOnTabs(tabs, [filler]).get(`filler-${i}`)?.potentialHits, 5);
      }
      resetReads();
      assert.equal(previewRulesOnTabs(tabs, [capRule]).get("cap-rule")?.potentialHits, 5);
      assert.ok(getReads() > 0, "超过缓存上限后旧条目被淘汰，内存不会无限累积");
    }
  }

  // --- PFM(11): diff membership checks use Set lookups, not large-array includes ---
  {
    const originalIncludes = Array.prototype.includes;
    let largeArrayIncludes = 0;
    Array.prototype.includes = function (this: unknown[], searchElement: unknown, fromIndex?: number) {
      if (this.length > 1000) largeArrayIncludes += 1;
      return originalIncludes.call(this, searchElement, fromIndex);
    } as typeof Array.prototype.includes;
    try {
      // Protected-unit path
      const protectedTabs: SideberyTab[] = [
        ...Array.from({ length: 1200 }, (_, i) =>
          makeTab(`p${i}`, `https://p${i}.test/`, { panelId: "a", pinned: true })
        ),
        makeTab("normal", "https://normal.test/", { panelId: "a" }),
      ];
      const protectedResult = computeSnapshotDiff(
        makeSnapshot(protectedTabs),
        baseDiffOptions,
        { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true }
      );
      assert.equal(protectedResult.newSnapshot.windows["1"].tabs.length, protectedTabs.length);
      assert.equal(largeArrayIncludes, 0, "受保护节点判断不再使用大数组 includes");

      // AI-owned path
      const aiTabs: SideberyTab[] = Array.from({ length: 1500 }, (_, i) =>
        makeTab(`ai${i}`, `https://ai${i}.test/`, { panelId: "a" })
      );
      const aiMap = new Map<string, string>();
      for (let i = 0; i < 1200; i++) aiMap.set(`ai${i}`, "AI Topic");
      const aiResult = computeSnapshotDiff(
        makeSnapshot(aiTabs),
        {
          ...baseDiffOptions,
          enableAICategorize: true,
          aiClassificationMap: aiMap,
          aiCategoryNames: ["AI Topic"],
        },
        { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true }
      );
      const aiHeader = aiResult.newSnapshot.windows["1"].tabs.find((tab) => tab.title === "AI Topic");
      assert.ok(aiHeader, "大快照下 AI 分类仍生成分类组");
      assert.equal(
        aiResult.newSnapshot.windows["1"].tabs.filter((tab) => String(tab.parentId) === String(aiHeader!.id)).length,
        1200,
        "大快照下 AI 分类成员数量不变"
      );
      assert.equal(largeArrayIncludes, 0, "AI 归属判断不再使用大数组 includes");

      // Preserved-subtree dedup path
      const subtreeTabs: SideberyTab[] = [];
      for (let i = 0; i < 1100; i++) {
        subtreeTabs.push(makeTab(`root${i}`, `https://root${i}.test/`, { panelId: "a" }));
        subtreeTabs.push(
          makeTab(`child${i}`, `https://child${i}.test/`, { panelId: "a", parentId: `root${i}`, lvl: 1 })
        );
      }
      const dedupResult = computeSnapshotDiff(
        makeSnapshot(subtreeTabs),
        { ...baseDiffOptions, enableDedup: true },
        { rules: [], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true }
      );
      assert.equal(
        dedupResult.newSnapshot.windows["1"].tabs.length,
        subtreeTabs.length,
        "大快照去重保留受保护子树且结果不变"
      );
      assert.equal(largeArrayIncludes, 0, "去重保留子树判断不再使用大数组 includes");
    } finally {
      Array.prototype.includes = originalIncludes;
    }
  }

  // --- P0-2: wholeWord matching + title-only scope + validation/cache/dirty sync ---
  {
    const wholeWordRule = makeRule("ww-rule", {
      conditions: [
        {
          id: "ww_c",
          field: "title",
          operator: "contains",
          value: "ai, go, rust, shop, live, repo, pull request, c++, 提示词",
          wholeWord: true,
        },
      ],
    });
    const legacySubstrRule = makeRule("sub-rule", {
      conditions: [{ id: "sub_c", field: "title", operator: "contains", value: "ai" }],
    });

    // Rejects embedded ASCII substrings
    assert.equal(matchTabWithRule(makeTab("t1", "https://ulmf.org/x", { title: "Custom Order Maid 3D2" }), wholeWordRule), false);
    assert.equal(matchTabWithRule(makeTab("t2", "https://fanstats.com/", { title: "Creator reviews you can trust" }), wholeWordRule), false);
    assert.equal(matchTabWithRule(makeTab("t3", "https://example.com/", { title: "B-bishop release" }), wholeWordRule), false);
    assert.equal(matchTabWithRule(makeTab("t4", "https://example.com/", { title: "Report on economics" }), wholeWordRule), false);
    assert.equal(matchTabWithRule(makeTab("t5", "https://example.com/", { title: "Anyone know any good archive" }), wholeWordRule), false);
    // Title condition must not match URL-only text
    assert.equal(matchTabWithRule(makeTab("t6", "https://blog.livedoor.jp/entry", { title: "Diary entry" }), wholeWordRule), false);
    // Matches whole ASCII words, phrases, symbols, and CJK terms
    assert.equal(matchTabWithRule(makeTab("t7", "https://example.com/", { title: "Building an AI Agent" }), wholeWordRule), true);
    assert.equal(matchTabWithRule(makeTab("t8", "https://example.com/", { title: "Open a Pull Request" }), wholeWordRule), true);
    assert.equal(matchTabWithRule(makeTab("t9", "https://example.com/", { title: "Modern C++ Guide" }), wholeWordRule), true);
    assert.equal(matchTabWithRule(makeTab("t10", "https://example.com/", { title: "优化提示词模板" }), wholeWordRule), true);
    // Legacy rule without wholeWord preserves substring behavior on title
    assert.equal(matchTabWithRule(makeTab("t11", "https://ulmf.org/x", { title: "Custom Order Maid 3D2" }), legacySubstrRule), true);

    // Spec coverage: domain contains with wholeWord: true still preserves COR(38) substring semantics
    const domainWholeWordRule = makeRule("dom-ww", {
      conditions: [{ id: "dw", field: "domain", operator: "contains", value: "google", wholeWord: true }],
    });
    assert.equal(matchTabWithRule(makeTab("dww", "https://mygoogle.com/"), domainWholeWordRule), true);

    // url contains + wholeWord, title notContains + wholeWord, title regex ignores URL-only text
    const urlWholeWordRule = makeRule("url-ww", {
      conditions: [{ id: "uw", field: "url", operator: "contains", value: "ai", wholeWord: true }],
    });
    assert.equal(matchTabWithRule(makeTab("u1", "https://example.com/maid"), urlWholeWordRule), false);
    assert.equal(matchTabWithRule(makeTab("u2", "https://example.com/ai/docs"), urlWholeWordRule), true);

    const notContainsWholeWordRule = makeRule("nc-ww", {
      conditions: [{ id: "ncw", field: "title", operator: "notContains", value: "ai", wholeWord: true }],
    });
    assert.equal(matchTabWithRule(makeTab("nc1", "https://example.com/", { title: "Maid" }), notContainsWholeWordRule), true);
    assert.equal(matchTabWithRule(makeTab("nc2", "https://example.com/", { title: "AI Agent" }), notContainsWholeWordRule), false);

    const titleRegexRule = makeRule("tr-re", {
      conditions: [{ id: "tr", field: "title", operator: "regex", value: "livedoor" }],
    });
    assert.equal(matchTabWithRule(makeTab("tr1", "https://blog.livedoor.jp/", { title: "Diary" }), titleRegexRule), false);

    // compileRule signature normalizes false/undefined and distinguishes true
    const sigUndef = compileRule(makeRule("sig-u", { conditions: [{ id: "s", field: "title", operator: "contains", value: "ai" }] })).signature;
    const sigFalse = compileRule(makeRule("sig-f", { conditions: [{ id: "s", field: "title", operator: "contains", value: "ai", wholeWord: false }] })).signature;
    const sigTrue = compileRule(makeRule("sig-t", { conditions: [{ id: "s", field: "title", operator: "contains", value: "ai", wholeWord: true }] })).signature;
    assert.equal(sigFalse, sigUndef);
    assert.notEqual(sigTrue, sigUndef);

    // mergeRuleConditions distinguishes wholeWord: true vs unset
    const mergedConds = mergeRuleConditions(
      makeRule("mg-base", { conditions: [{ id: "m1", field: "title", operator: "contains", value: "ai" }] }),
      { name: "incoming", enabled: true, scope: "all", minThreshold: 2, conditions: [{ id: "m2", field: "title", operator: "contains", value: "ai", wholeWord: true }] }
    );
    assert.equal(mergedConds.conditions?.length, 2);

    // Compact label includes [整词]
    assert.ok(formatRuleConditionsCompact(wholeWordRule).some((label) => label.includes("[整词]")));

    // Mutation of wholeWord invalidates compiledConditionCache (evaluated through a fresh rule wrapper)
    const mutableCond = { id: "mc", field: "title" as const, operator: "contains" as const, value: "ai", wholeWord: true };
    const firstRule = makeRule("mut-ww-1", { conditions: [mutableCond] });
    assert.equal(matchTabWithRule(makeTab("m1", "https://example.com/", { title: "Maid" }), firstRule), false);
    mutableCond.wholeWord = false;
    const secondRule = makeRule("mut-ww-2", { conditions: [mutableCond] });
    assert.equal(matchTabWithRule(makeTab("m1", "https://example.com/", { title: "Maid" }), secondRule), true);

    // Rule validation preserves valid boolean wholeWord and rejects invalid type
    const validRes = validateRules([wholeWordRule]);
    assert.equal(validRes.valid, true);
    assert.equal(validRes.rules[0].conditions?.[0].wholeWord, true);
    const invalidRes = validateRules([
      makeRule("bad-ww", {
        conditions: [{ id: "bw", field: "title", operator: "contains", value: "ai", wholeWord: "yes" as any }],
      }),
    ]);
    assert.equal(invalidRes.valid, false);
    assert.ok(invalidRes.issues.some((i) => i.path.endsWith(".wholeWord")));

    // Dirty check detects wholeWord toggle
    const toggledRule = makeRule("ww-rule", {
      conditions: [
        {
          id: "ww_c",
          field: "title",
          operator: "contains",
          value: "ai, go, rust, shop, live, repo, pull request, c++, 提示词",
        },
      ],
    });
    assert.equal(isRuleEditorDirty(wholeWordRule, toggledRule), true);

    // DEFAULT_RULES enable wholeWord on title keyword conditions while preserving legacy fields
    assert.ok(
      DEFAULT_RULES.every(
        (r) =>
          r.matchMode === "any" &&
          (r.conditions || []).some((c) => c.field === "domain" && c.operator === "contains" && c.value === r.matchDomain) &&
          (r.conditions || []).some((c) => c.field === "title" && c.operator === "contains" && c.wholeWord === true && c.value === r.matchKeyword)
      )
    );
    assert.ok(DEFAULT_RULES.every((r) => Boolean(r.matchDomain) && Boolean(r.matchKeyword)));
  }

  console.log("Rule core, validation and diff P2 regression tests passed.");
  return true;
}
