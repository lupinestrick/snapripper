import assert from "node:assert/strict";
import type {
  ClusterCompressionReport,
  ReorganizationCategory,
  ReorganizationScheme,
  TabMicroCluster,
} from "../src/types/ai";
import {
  formatSchemeQualityForArchitect,
  pickRecommendedSchemeIndex,
  scoreScheme,
  validateScheme,
} from "../src/services/schemeQuality";
import { buildSchemeRepairRequest } from "../src/services/schemeRepairService";
import {
  applySchemeToSnapshot,
  buildSchemeStateDigest,
  normalizeSchemes,
} from "../src/services/aiArchitectEngine";
import {
  buildArchitectRuleSignals,
  formatRuleSignalsForPrompt,
} from "../src/services/aiArchitectRuleAdapter";
import type { CategorizationRule, SideberyTab } from "../src/types/sidebery";

function cluster(
  id: string,
  tabIds: string[],
  extra: Partial<TabMicroCluster> = {}
): TabMicroCluster {
  return {
    id,
    labelHint: id,
    tabIds,
    tabCount: tabIds.length,
    domains: [`${id}.test`],
    sampleTitles: [],
    sourcePanelIds: ["main"],
    sourcePanelNames: ["主面板"],
    cohesionReason: "domain_path",
    keywords: [],
    ...extra,
  };
}

const report: ClusterCompressionReport = {
  totalTabs: 10,
  nonExemptCount: 10,
  exemptProtectedCount: 0,
  granularity: "balanced",
  clusters: [
    cluster("c1", ["1", "2", "3"]),
    cluster("c2", ["4", "5"]),
    cluster("c3", ["6"]),
    cluster("c4", ["7", "8"]),
    cluster("c5", ["9", "10"]),
  ],
  compressionRatio: 50,
  emptyPanelNames: [],
  activePanels: [],
  treeDepthDistribution: {},
};

function cat(name: string, clusterIds: string[]): ReorganizationCategory {
  return { name, clusterIds };
}

function scheme(
  categories: ReorganizationCategory[],
  extra: Partial<ReorganizationScheme> = {}
): ReorganizationScheme {
  return { id: "s1", name: "测试方案", strategy: "测试", categories, ...extra };
}

export function runSchemeQualityTests() {
  // 1. 干净方案：100% 覆盖、无问题、高分
  const clean = scheme([cat("A", ["c1", "c2"]), cat("B", ["c3", "c4", "c5"])]);
  const cleanReport = scoreScheme(clean, report);
  assert.equal(cleanReport.coveragePct, 100);
  assert.equal(cleanReport.healthScore, 100);
  assert.equal(cleanReport.grade, "excellent");
  assert.equal(cleanReport.issues.length, 0);
  assert.equal(validateScheme(clean, report).ok, true);

  // 2. 未知微簇：错误级、覆盖率下降、健康度降低
  const unknown = scheme([cat("A", ["c1", "c99"]), cat("B", ["c5"])]);
  const unknownValidation = validateScheme(unknown, report);
  const unknownReport = scoreScheme(unknown, report);
  assert.equal(unknownValidation.ok, false);
  assert.equal(unknownValidation.errors[0].code, "unknown_cluster");
  assert.deepEqual(unknownValidation.errors[0].clusterIds, ["c99"]);
  assert.equal(unknownReport.coveragePct, 50);
  assert.ok(unknownReport.healthScore < cleanReport.healthScore);

  // 3. 重复归属：错误级
  const duplicate = scheme([cat("A", ["c1"]), cat("B", ["c1", "c2"])]);
  const duplicateValidation = validateScheme(duplicate, report);
  assert.equal(duplicateValidation.ok, false);
  assert.ok(duplicateValidation.errors.some((i) => i.code === "duplicate_cluster"));
  assert.deepEqual(
    duplicateValidation.errors.find((i) => i.code === "duplicate_cluster")?.clusterIds,
    ["c1"]
  );

  // 4. 空分类：仅警告，不阻断
  const withEmptyCat = scheme([cat("A", ["c1", "c2"]), cat("空", []), cat("B", ["c3", "c4", "c5"])]);
  const emptyValidation = validateScheme(withEmptyCat, report);
  assert.equal(emptyValidation.ok, true);
  assert.ok(emptyValidation.warnings.some((i) => i.code === "empty_category"));

  // 5. 分类重名：警告（大小写不敏感）
  const duplicateNames = scheme([cat("Tools", ["c1", "c2"]), cat("tools", ["c3", "c4", "c5"])]);
  assert.ok(
    validateScheme(duplicateNames, report).warnings.some(
      (i) => i.code === "duplicate_category_name"
    )
  );

  // 6. 同时分配又排除：警告，且排除后覆盖率下降
  const assignedAndExcluded = scheme(
    [cat("A", ["c1", "c2"]), cat("B", ["c3", "c4", "c5"])],
    { excludedClusterIds: ["c1"] }
  );
  const excludedValidation = validateScheme(assignedAndExcluded, report);
  assert.ok(excludedValidation.warnings.some((i) => i.code === "assigned_and_excluded"));
  assert.equal(scoreScheme(assignedAndExcluded, report).coveragePct, 70);

  // 7. 低覆盖：警告
  const lowCoverage = scheme([cat("A", ["c1"])]);
  assert.ok(validateScheme(lowCoverage, report).warnings.some((i) => i.code === "low_coverage"));

  // 8. 主动排除不算低覆盖：8 个标签被显式跳过时不再报警
  const intentionalSkip = scheme([cat("A", ["c5"])], {
    excludedClusterIds: ["c1", "c2", "c3", "c4"],
  });
  assert.ok(
    !validateScheme(intentionalSkip, report).warnings.some((i) => i.code === "low_coverage")
  );

  // 9. 单标签分类：信息级提示
  const singletons = scheme([cat("A", ["c1"]), cat("B", ["c2"]), cat("C", ["c3"])]);
  assert.ok(validateScheme(singletons, report).info.some((i) => i.code === "singleton_category"));

  // 10. 规则型方案：不做本地覆盖率评估，也不误报结构错误
  const ruleBased = scheme([
    { name: "GitHub", matchDomains: ["github.com"] },
    { name: "文档", matchKeywords: ["docs"] },
  ]);
  const ruleValidation = validateScheme(ruleBased, report);
  const ruleReport = scoreScheme(ruleBased, report);
  assert.equal(ruleValidation.ok, true);
  assert.equal(ruleValidation.errors.length, 0);
  assert.equal(ruleReport.localEvaluable, false);
  assert.ok(ruleReport.issues.some((i) => i.code === "rule_based_scheme"));
  assert.ok(!ruleReport.issues.some((i) => i.code === "empty_category"));

  // 11. 单个标签移出微簇：覆盖率下降但不误报低覆盖，应用时保留原位
  const withTabExcluded = scheme(
    [cat("A", ["c1", "c2"]), cat("B", ["c3", "c4", "c5"])],
    { excludedTabIds: ["1"] }
  );
  const tabExcludedReport = scoreScheme(withTabExcluded, report);
  assert.equal(tabExcludedReport.coveragePct, 90);
  assert.equal(tabExcludedReport.categoryStats[0].tabCount, 4);
  assert.ok(!tabExcludedReport.issues.some((i) => i.code === "low_coverage"));

  const snapshot = {
    extensionBaseUrl: "moz-extension://test",
    panels: { main: { id: "main", name: "主面板" } },
    windows: {
      w: {
        tabs: Array.from({ length: 10 }, (_, i) => ({
          id: String(i + 1),
          url: `https://site${i + 1}.test/page`,
          title: `Tab ${i + 1}`,
          panelId: "main",
          parentId: -1,
          lvl: 0,
        })),
      },
    },
  } as any;
  const applied = applySchemeToSnapshot(snapshot, withTabExcluded, {
    clusterReport: report,
    crossPanelMerge: true,
    createGroupTabs: true,
    targetMode: "tree",
  });
  assert.equal(applied.classificationMap["1"], undefined);
  assert.equal(applied.classificationMap["2"], "A");
  assert.equal(applied.summary.categorizedCount, 9);

  const normalized = normalizeSchemes([{ name: "x", excludedTabIds: [1, "2", 1] }]);
  assert.deepEqual(normalized[0].excludedTabIds, ["1", "2"]);

  // 12. 修复请求：只包含错误级问题与有效 ID 白名单
  const repairRequest = buildSchemeRepairRequest(
    [unknown],
    report,
    [{ schemeId: "s1", issues: unknownValidation.errors }]
  );
  const payload = JSON.parse(repairRequest.content);
  assert.ok(repairRequest.system.includes("JSON"));
  assert.deepEqual(payload.validClusterIds, ["c1", "c2", "c3", "c4", "c5"]);
  assert.equal(payload.errors.length, 1);
  assert.equal(payload.errors[0].code, "unknown_cluster");
  assert.deepEqual(payload.errors[0].clusterIds, ["c99"]);
  assert.deepEqual(payload.schemes[0].categories[0].clusterIds, ["c1", "c99"]);
  assert.ok(!repairRequest.content.includes("low_coverage"));

  // 13. 反巨无霸兜底组与碎片惩罚 + 推荐方案自动择优
  const skewedReport: ClusterCompressionReport = {
    ...report,
    totalTabs: 12,
    nonExemptCount: 12,
    clusters: [
      cluster("c1", ["1", "2", "3", "4", "5", "6", "7", "8", "9"]),
      cluster("c2", ["10"]),
      cluster("c3", ["11"]),
      cluster("c4", ["12"]),
    ],
  };
  const megaBucketScheme = scheme(
    [cat("大杂烩", ["c1"]), cat("碎1", ["c2"]), cat("碎2", ["c3"]), cat("碎3", ["c4"])],
    { id: "mega", name: "巨无霸方案" }
  );
  const megaScore = scoreScheme(megaBucketScheme, skewedReport);
  assert.ok(
    megaScore.healthScore < 90,
    `Mega catch-all + singleton fragmentation should not score >= 90 (got ${megaScore.healthScore})`
  );

  const brokenHighCov = scheme([cat("A", ["c1", "c2", "c3", "c4", "c99"])], {
    id: "broken",
    name: "报错方案",
  });
  const balancedValid = scheme(
    [cat("A", ["c1", "c2"]), cat("B", ["c3", "c4", "c5"])],
    { id: "best", name: "最佳方案" }
  );
  assert.equal(
    pickRecommendedSchemeIndex([brokenHighCov, balancedValid], () => report),
    1,
    "pickRecommendedSchemeIndex should skip scheme with errors and pick highest valid score"
  );

  // Rule-based schemes are not locally evaluable: neutral baseline, no
  // empty-category penalty, and never rated "excellent".
  const ruleBasedScheme = scheme([
    { name: "规则", matchDomains: ["example.test"] },
  ]);
  const ruleQuality = scoreScheme(ruleBasedScheme, report);
  assert.equal(ruleQuality.localEvaluable, false);
  assert.ok(
    ruleQuality.healthScore < 90 && ruleQuality.grade !== "excellent",
    "rule-based schemes do not get a perfect/excellent score"
  );
  assert.ok(
    !ruleQuality.issues.some((i) => i.code === "empty_category"),
    "empty-category penalty is not applied to non-evaluable schemes"
  );
  assert.ok(ruleQuality.issues.some((i) => i.code === "rule_based_scheme"));

  // A single category covering everything is structurally a mega bucket.
  const singleCategoryScheme = scheme([
    cat("全部", ["c1", "c2", "c3", "c4", "c5"]),
  ]);
  const singleQuality = scoreScheme(singleCategoryScheme, report);
  assert.ok(
    singleQuality.issues.some((i) => i.code === "single_category"),
    "single-category schemes emit a warning"
  );
  assert.ok(
    singleQuality.healthScore < 90 && singleQuality.grade !== "excellent",
    "single-category schemes are not rated excellent"
  );

  const mixedClusterReport: ClusterCompressionReport = {
    totalTabs: 8,
    nonExemptCount: 8,
    exemptProtectedCount: 0,
    granularity: "balanced",
    clusters: [
      cluster("m1", ["1", "2", "3", "4"]),
      cluster("m2", ["5", "6", "7", "8"]),
    ],
    compressionRatio: 25,
    emptyPanelNames: [],
    activePanels: [{ id: "main", name: "主面板", count: 8, pct: "100%" }],
    treeDepthDistribution: { 0: 8 },
  };
  const mixedScheme = scheme([cat("杂烩", ["m1"]), cat("开发", ["m2"])]);
  const mixedTags: Record<string, string[]> = {
    "1": ["前端"],
    "2": ["美食"],
    "3": ["金融"],
    "4": ["旅行"],
    "5": ["前端"],
    "6": ["前端"],
    "7": ["前端"],
    "8": ["前端"],
  };
  const mixedQuality = scoreScheme(mixedScheme, mixedClusterReport, {
    topicTagsByTab: mixedTags,
  });
  assert.ok(
    mixedQuality.issues.some((i) => i.code === "mixed_topic_category"),
    "mixed topic tags in a >=4-tab category trigger mixed_topic_category warning"
  );
  const devIssue = mixedQuality.issues.find(
    (i) => i.code === "mixed_topic_category" && i.categoryNames?.includes("开发")
  );
  assert.equal(devIssue, undefined, "coherent topic category is not flagged as mixed");

  const digestJson = JSON.parse(
    buildSchemeStateDigest([mixedScheme], mixedClusterReport, { topicTagsByTab: mixedTags })
  );
  assert.ok(
    digestJson[0].qualitySummary && digestJson[0].qualitySummary.issues.length > 0,
    "buildSchemeStateDigest injects qualitySummary when issues exist"
  );
  assert.ok(
    formatSchemeQualityForArchitect(mixedQuality)?.issues.some((line) => line.includes("杂烩")),
    "formatSchemeQualityForArchitect formats mixed category warning"
  );

  const sampleTabs: SideberyTab[] = [
    { id: 1, title: "React Docs", url: "https://react.dev/learn", panelId: "main", parentId: -1, lvl: 0 },
    { id: 2, title: "Vue Guide", url: "https://vuejs.org/guide", panelId: "main", parentId: -1, lvl: 0 },
    { id: 3, title: "News", url: "https://news.ycombinator.com", panelId: "main", parentId: -1, lvl: 0 },
    { id: 4, title: "GitHub", url: "https://github.com/trending", panelId: "main", parentId: -1, lvl: 0 },
  ];
  const sampleRules: CategorizationRule[] = [
    {
      id: "r1",
      name: "前端框架",
      enabled: true,
      scope: "all",
      minThreshold: 1,
      matchMode: "any",
      conditions: [
        { id: "c1", field: "domain", operator: "contains", value: "react.dev" },
        { id: "c2", field: "domain", operator: "contains", value: "vuejs.org" },
      ],
      action: { type: "group", createGroup: true },
    },
  ];
  const disabledRuleSignals = buildArchitectRuleSignals(
    sampleTabs,
    sampleRules,
    mixedClusterReport.clusters
  );
  assert.equal(disabledRuleSignals.enabled, false, "rule signals default to disabled");
  assert.equal(disabledRuleSignals.matchedClusterCount, 0);
  assert.equal(formatRuleSignalsForPrompt(disabledRuleSignals), undefined);

  const enabledRuleSignals = buildArchitectRuleSignals(
    sampleTabs,
    sampleRules,
    mixedClusterReport.clusters,
    { enabled: true }
  );
  assert.equal(enabledRuleSignals.enabled, true);
  assert.equal(enabledRuleSignals.matchedTabCount, 2);
  assert.equal(enabledRuleSignals.ruleHintsByCluster["m1"]?.[0]?.ruleName, "前端框架");
  assert.ok(
    formatRuleSignalsForPrompt(enabledRuleSignals)?.includes("可选规则引擎参考先验"),
    "enabled rule signals format as soft prompt hints"
  );

  console.log("Scheme quality scoring, validation and repair request tests passed.");
}