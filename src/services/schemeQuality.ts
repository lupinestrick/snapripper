import type { ClusterCompressionReport, ReorganizationScheme } from "@/types/ai";
import { computeSchemeCoverage } from "./aiArchitectEngine";

/**
 * 方案结构质量评估（0 Token 本地纯函数）
 * ==============================================================================
 * 用于在展示 / 应用 AI 生成的 ReorganizationScheme 之前做本地体检：
 * - 覆盖率、未分配微簇、未知 clusterId、重复归属、空分类、命名冲突、分布均衡度
 * - 输出可解释的 0~100 健康度评分与分级，供 SchemeCard 展示
 * - validateScheme 返回按严重程度分组的问题，错误级问题会阻断“预览方案变更”
 */

export type SchemeIssueSeverity = "error" | "warning" | "info";

export type SchemeIssueCode =
  | "empty_scheme"
  | "unknown_cluster"
  | "duplicate_cluster"
  | "assigned_and_excluded"
  | "empty_category"
  | "duplicate_category_name"
  | "blank_category_name"
  | "singleton_category"
  | "low_coverage"
  | "imbalanced"
  | "single_category"
  | "mixed_topic_category"
  | "rule_based_scheme";

export interface SchemeIssue {
  code: SchemeIssueCode;
  severity: SchemeIssueSeverity;
  message: string;
  clusterIds?: string[];
  categoryNames?: string[];
}

export interface SchemeCategoryStat {
  name: string;
  tabCount: number;
  sharePct: number;
}

export type SchemeGrade = "excellent" | "good" | "fair" | "poor";

export interface SchemeQualityReport {
  /** 是否能基于微簇归属在本地评估覆盖率；仅含域名/关键词规则的方案为 false */
  localEvaluable: boolean;
  coveredTabs: number;
  totalNonExemptTabs: number;
  coveragePct: number;
  unassignedClusters: number;
  excludedClusters: number;
  unknownClusterIds: string[];
  duplicateClusterIds: string[];
  emptyCategories: number;
  categoryStats: SchemeCategoryStat[];
  balancePct: number;
  healthScore: number;
  grade: SchemeGrade;
  issues: SchemeIssue[];
}

export interface SchemeValidation {
  ok: boolean;
  errors: SchemeIssue[];
  warnings: SchemeIssue[];
  info: SchemeIssue[];
}

export const SCHEME_GRADE_LABELS: Record<SchemeGrade, string> = {
  excellent: "优秀",
  good: "良好",
  fair: "一般",
  poor: "较差",
};

const SEVERITY_ORDER: Record<SchemeIssueSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function shortList(items: string[], limit = 5): string {
  const shown = items.slice(0, limit).join("、");
  return items.length > limit ? `${shown} 等 ${items.length} 个` : shown;
}

function toIdList(ids: unknown[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => String(id)).filter((id) => id.length > 0);
}

function gradeFor(score: number): SchemeGrade {
  if (score >= 90) return "excellent";
  if (score >= 75) return "good";
  if (score >= 55) return "fair";
  return "poor";
}

export interface ScoreSchemeOptions {
  /** Read-only topic tags from aiArchitectTagAdapter (status tags excluded). */
  topicTagsByTab?: Record<string, string[]>;
}

/**
 * 评估方案在当前微簇报告下的结构质量，返回指标、健康度与问题清单
 */
export function scoreScheme(
  scheme: ReorganizationScheme,
  clusterReport: ClusterCompressionReport,
  options?: ScoreSchemeOptions
): SchemeQualityReport {
  const clusters = clusterReport?.clusters || [];
  const clusterById = new Map(clusters.map((c) => [c.id, c]));
  const knownTabIds = new Set<string>();
  for (const cluster of clusters) {
    cluster.tabIds.forEach((tabId) => knownTabIds.add(String(tabId)));
  }
  const categories = scheme?.categories || [];
  const totalNonExemptTabs = clusterReport?.nonExemptCount ?? 0;

  // 1. 归属扫描：出现次数 / 未知 ID / 重复归属
  const categoryClusterIds: string[][] = categories.map((cat) => toIdList(cat.clusterIds));
  const occurrences = new Map<string, number>();
  for (const ids of categoryClusterIds) {
    for (const id of ids) {
      occurrences.set(id, (occurrences.get(id) || 0) + 1);
    }
  }

  // 仅含域名/关键词规则、没有微簇归属的旧式方案无法在本地评估覆盖率
  const hasRuleHints = categories.some(
    (cat) => (cat.matchDomains?.length || 0) + (cat.matchKeywords?.length || 0) > 0
  );
  const localEvaluable = occurrences.size > 0 || !hasRuleHints;

  const unknownClusterIds = Array.from(occurrences.keys()).filter((id) => !clusterById.has(id));
  const duplicateClusterIds = Array.from(occurrences.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id)
    .sort();

  const excludedIds = new Set(toIdList(scheme?.excludedClusterIds));
  const excludedTabIdSet = new Set(toIdList(scheme?.excludedTabIds));
  const assignedIds = new Set(Array.from(occurrences.keys()).filter((id) => clusterById.has(id)));
  const assignedAndExcluded = Array.from(assignedIds)
    .filter((id) => excludedIds.has(id))
    .sort();

  // 2. 覆盖率复用既有语义：按分类顺序、排除 excluded、同一标签只计一次
  const coverage = computeSchemeCoverage(scheme, clusterReport);
  const coveredTabIds = new Set<string>();
  for (const clusterId of coverage.coveredClusterIds) {
    clusterById.get(clusterId)?.tabIds.forEach((tabId) => {
      const key = String(tabId);
      if (!excludedTabIdSet.has(key)) coveredTabIds.add(key);
    });
  }

  // 3. 逐分类标签数（按索引统计，避免分类重名导致的键冲突）
  const seenTabIds = new Set<string>();
  const categoryTabIds: string[][] = [];
  const categoryStats: SchemeCategoryStat[] = categories.map((cat, idx) => {
    const tabIdsInCategory: string[] = [];
    for (const clusterId of categoryClusterIds[idx]) {
      if (excludedIds.has(clusterId)) continue;
      const cluster = clusterById.get(clusterId);
      if (!cluster) continue;
      for (const tabId of cluster.tabIds) {
        const key = String(tabId);
        if (excludedTabIdSet.has(key)) continue;
        if (seenTabIds.has(key)) continue;
        seenTabIds.add(key);
        tabIdsInCategory.push(key);
      }
    }
    categoryTabIds.push(tabIdsInCategory);
    const tabCount = tabIdsInCategory.length;
    return {
      name: cat.name || "",
      tabCount,
      sharePct:
        coverage.coveredTabs > 0
          ? Math.round((tabCount / coverage.coveredTabs) * 1000) / 10
          : 0,
    };
  });

  const nonEmptyCategories = categoryStats.filter((c) => c.tabCount > 0);
  const emptyCategoryStats = categoryStats.filter((c) => c.tabCount === 0);
  const singletonCount = nonEmptyCategories.filter((c) => c.tabCount === 1).length;
  const totalAssignedTabs = nonEmptyCategories.reduce((sum, c) => sum + c.tabCount, 0);
  const maxCategoryShare =
    nonEmptyCategories.length > 0 && totalAssignedTabs > 0
      ? Math.max(...nonEmptyCategories.map((c) => c.tabCount)) / totalAssignedTabs
      : 0;

  // 4. 命名问题
  const nameCounts = new Map<string, number>();
  for (const cat of categories) {
    const key = (cat.name || "").trim().toLowerCase();
    if (!key) continue;
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }
  const duplicateNames = Array.from(nameCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([name]) => name);
  const blankNames = categories.filter((cat) => !(cat.name || "").trim()).length;

  // 5. 覆盖面 & 排除统计
  const coveredClusterIdSet = new Set(coverage.coveredClusterIds);
  const unassignedClusters = clusters.filter(
    (c) => !coveredClusterIdSet.has(c.id) && !excludedIds.has(c.id)
  ).length;
  const excludedClusters = clusters.filter((c) => excludedIds.has(c.id)).length;

  const uncoveredTabs = Math.max(0, totalNonExemptTabs - coverage.coveredTabs);
  const excludedTabIds = new Set<string>();
  for (const clusterId of excludedIds) {
    clusterById.get(clusterId)?.tabIds.forEach((tabId) => excludedTabIds.add(String(tabId)));
  }
  let intentionallyExcludedTabs = 0;
  const intentionalTabIds = new Set<string>(excludedTabIds);
  for (const tabId of excludedTabIdSet) {
    if (knownTabIds.has(tabId)) intentionalTabIds.add(tabId);
  }
  for (const tabId of intentionalTabIds) {
    if (!coveredTabIds.has(tabId)) intentionallyExcludedTabs++;
  }
  const missingTabs = Math.max(0, uncoveredTabs - intentionallyExcludedTabs);
  const missingPct =
    totalNonExemptTabs > 0 ? Math.round((missingTabs / totalNonExemptTabs) * 100) : 0;

  // 6. 问题清单
  const issues: SchemeIssue[] = [];

  if (
    localEvaluable &&
    (categories.length === 0 || (assignedIds.size === 0 && totalNonExemptTabs > 0))
  ) {
    issues.push({
      code: "empty_scheme",
      severity: "error",
      message:
        categories.length === 0
          ? "方案没有任何分类"
          : "方案没有任何有效的微簇归属",
    });
  }

  if (unknownClusterIds.length > 0) {
    issues.push({
      code: "unknown_cluster",
      severity: "error",
      message: `引用了 ${unknownClusterIds.length} 个不存在的微簇：${shortList(unknownClusterIds)}（应用时会被忽略，覆盖率会下降）`,
      clusterIds: unknownClusterIds,
    });
  }

  if (duplicateClusterIds.length > 0) {
    issues.push({
      code: "duplicate_cluster",
      severity: "error",
      message: `微簇被重复分配到多个位置：${shortList(duplicateClusterIds)}（只有第一次出现会生效）`,
      clusterIds: duplicateClusterIds,
    });
  }

  if (assignedAndExcluded.length > 0) {
    issues.push({
      code: "assigned_and_excluded",
      severity: "warning",
      message: `微簇同时被分配又被标记跳过：${shortList(assignedAndExcluded)}（实际按跳过处理）`,
      clusterIds: assignedAndExcluded,
    });
  }

  if (localEvaluable && emptyCategoryStats.length > 0) {
    const names = emptyCategoryStats.map((c) => c.name || "(未命名)");
    issues.push({
      code: "empty_category",
      severity: "warning",
      message: `${emptyCategoryStats.length} 个分类没有任何标签：${shortList(names, 3)}`,
      categoryNames: names,
    });
  }

  if (duplicateNames.length > 0) {
    issues.push({
      code: "duplicate_category_name",
      severity: "warning",
      message: `分类名称重复：${shortList(
        duplicateNames.map((name) => `${name}×${nameCounts.get(name)}`),
        3
      )}`,
      categoryNames: duplicateNames,
    });
  }

  if (blankNames > 0) {
    issues.push({
      code: "blank_category_name",
      severity: "warning",
      message: `${blankNames} 个分类名称为空`,
    });
  }

  if (localEvaluable && missingTabs > 0 && missingPct >= 15) {
    issues.push({
      code: "low_coverage",
      severity: "warning",
      message: `有 ${missingTabs} 个标签未分配到任何分类（约 ${missingPct}%），应用后仍会散落在原面板`,
    });
  }

  if (!localEvaluable) {
    issues.push({
      code: "rule_based_scheme",
      severity: "info",
      message: "该方案通过域名/关键词规则匹配，覆盖率将在应用时实时计算",
    });
  }

  if (singletonCount > 0 && nonEmptyCategories.length >= 3) {
    const names = nonEmptyCategories.filter((c) => c.tabCount === 1).map((c) => c.name);
    issues.push({
      code: "singleton_category",
      severity: "info",
      message: `${singletonCount} 个分类只有 1 个标签：${shortList(names, 3)}（可考虑合并）`,
      categoryNames: names,
    });
  }

  if (nonEmptyCategories.length >= 3 && maxCategoryShare >= 0.85) {
    const largest = nonEmptyCategories.reduce((a, b) => (a.tabCount >= b.tabCount ? a : b));
    issues.push({
      code: "imbalanced",
      severity: "info",
      message: `分类「${largest.name || "(未命名)"}」占 ${Math.round(maxCategoryShare * 100)}%，结构较不均衡`,
      categoryNames: [largest.name],
    });
  }

  if (localEvaluable && nonEmptyCategories.length === 1 && totalNonExemptTabs >= 3) {
    issues.push({
      code: "single_category",
      severity: "warning",
      message:
        "方案只包含一个分类，所有标签会进入同一个容器；建议拆分为多个主题，否则整理收益有限",
      categoryNames: [nonEmptyCategories[0].name],
    });
  }

  // 0-token semantic purity check via read-only topicTagsByTab adapter signal.
  const mixedTopicCategoryNames: string[] = [];
  if (localEvaluable && options?.topicTagsByTab) {
    categories.forEach((cat, idx) => {
      const tabIds = categoryTabIds[idx];
      if (!tabIds || tabIds.length < 4) return;
      const tagCounts = new Map<string, number>();
      let taggedTabsInCategory = 0;
      for (const tabId of tabIds) {
        const tags = options.topicTagsByTab?.[tabId];
        if (!tags || tags.length === 0) continue;
        taggedTabsInCategory += 1;
        for (const tag of new Set(tags)) {
          tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
        }
      }
      if (taggedTabsInCategory < 3 || tagCounts.size < 3) return;
      const topTagCount = Math.max(...tagCounts.values());
      if (topTagCount / taggedTabsInCategory < 0.35) {
        mixedTopicCategoryNames.push(cat.name || "(未命名)");
      }
    });
  }

  if (mixedTopicCategoryNames.length > 0) {
    issues.push({
      code: "mixed_topic_category",
      severity: "warning",
      message: `${mixedTopicCategoryNames.length} 个分类主题标签较混杂（可能为大杂烩）：${shortList(mixedTopicCategoryNames, 3)}`,
      categoryNames: mixedTopicCategoryNames,
    });
  }

  issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  // 7. 健康度：覆盖率 45% + 结构完整性 30% + 命名 15% + 分布均衡 10%
  // Rule-based schemes cannot be evaluated locally; use the documented 75
  // baseline instead of a misleading "perfect" 100.
  const coverageScore = localEvaluable ? clampPct(coverage.coveragePct) : 75;

  const megaBucketPenalty =
    nonEmptyCategories.length >= 2 && maxCategoryShare >= 0.7 ? 10 : 0;
  const singletonPenalty =
    singletonCount >= 2 ? Math.min(20, (singletonCount - 1) * 5) : 0;
  // A single category is structurally equivalent to a mega bucket: all tabs
  // end up in one container and the scheme provides almost no organization.
  const singleCategoryPenalty =
    localEvaluable && nonEmptyCategories.length === 1 && totalNonExemptTabs >= 3
      ? 25
      : 0;
  const mixedTopicPenalty = Math.min(16, mixedTopicCategoryNames.length * 8);

  const integrityPenalty =
    unknownClusterIds.length * 12 +
    duplicateClusterIds.length * 15 +
    (localEvaluable ? emptyCategoryStats.length * 20 : 0) +
    (categories.length === 0 ? 40 : 0) +
    megaBucketPenalty +
    singletonPenalty +
    singleCategoryPenalty +
    mixedTopicPenalty;
  const integrityScore = clampPct(100 - integrityPenalty);

  const namingPenalty = duplicateNames.length * 15 + blankNames * 20;
  const namingScore = clampPct(100 - namingPenalty);

  let balanceScore = 100;
  if (!localEvaluable) {
    balanceScore = 75;
  } else if (nonEmptyCategories.length === 0) {
    balanceScore = 0;
  } else if (nonEmptyCategories.length === 1) {
    balanceScore = 60;
  } else {
    const counts = nonEmptyCategories.map((c) => c.tabCount);
    const sum = counts.reduce((a, b) => a + b, 0);
    const entropy = counts.reduce((acc, count) => {
      const p = count / sum;
      return acc - p * Math.log(p);
    }, 0);
    const rawBalance = (entropy / Math.log(counts.length)) * 100;
    const sharePenalty =
      maxCategoryShare > 0.55 ? Math.round((maxCategoryShare - 0.55) * 60) : 0;
    balanceScore = clampPct(rawBalance - sharePenalty);
  }

  const healthScore = Math.round(
    coverageScore * 0.45 + integrityScore * 0.3 + namingScore * 0.15 + balanceScore * 0.1
  );

  return {
    localEvaluable,
    coveredTabs: coverage.coveredTabs,
    totalNonExemptTabs,
    coveragePct: coverage.coveragePct,
    unassignedClusters,
    excludedClusters,
    unknownClusterIds,
    duplicateClusterIds,
    emptyCategories: emptyCategoryStats.length,
    categoryStats,
    balancePct: Math.round(balanceScore),
    healthScore,
    grade: gradeFor(healthScore),
    issues,
  };
}

/**
 * 仅返回按严重程度分组的问题清单；ok=false 表示存在阻断应用的结构错误
 */
export function validateScheme(
  scheme: ReorganizationScheme,
  clusterReport: ClusterCompressionReport
): SchemeValidation {
  const { issues } = scoreScheme(scheme, clusterReport);
  return {
    ok: !issues.some((issue) => issue.severity === "error"),
    errors: issues.filter((issue) => issue.severity === "error"),
    warnings: issues.filter((issue) => issue.severity === "warning"),
    info: issues.filter((issue) => issue.severity === "info"),
  };
}

/**
 * 从候选方案列表中选出最值得默认推荐的方案索引：
 * 1. 无结构性阻断错误（ok: true）优先；
 * 2. healthScore 降序（非微簇纯规则方案按 75 基线参与比较）；
 * 3. coveragePct 降序，同分保留靠前方案。
 */
export function pickRecommendedSchemeIndex(
  schemes: ReorganizationScheme[],
  getReport: (scheme: ReorganizationScheme) => ClusterCompressionReport | undefined
): number {
  if (!schemes || schemes.length <= 1) return 0;

  let bestIdx = 0;
  let bestKey: [number, number, number] | null = null;

  for (let idx = 0; idx < schemes.length; idx++) {
    const scheme = schemes[idx];
    const report = getReport(scheme);
    if (!report) continue;

    const quality = scoreScheme(scheme, report);
    const hasErrors = quality.issues.some((i) => i.severity === "error");
    const candidateKey: [number, number, number] = [
      hasErrors ? 0 : 1,
      quality.localEvaluable ? quality.healthScore : 75,
      quality.localEvaluable ? quality.coveragePct : 75,
    ];

    if (
      !bestKey ||
      candidateKey[0] > bestKey[0] ||
      (candidateKey[0] === bestKey[0] && candidateKey[1] > bestKey[1]) ||
      (candidateKey[0] === bestKey[0] &&
        candidateKey[1] === bestKey[1] &&
        candidateKey[2] > bestKey[2])
    ) {
      bestKey = candidateKey;
      bestIdx = idx;
    }
  }

  return bestIdx;
}

/**
 * Formats actionable scheme quality issues for on-demand injection into AI
 * Architect refinement turns. Returns undefined when the scheme has no issues.
 */
export function formatSchemeQualityForArchitect(
  quality: SchemeQualityReport
): {
  healthScore: number;
  grade: SchemeGrade;
  coveragePct: number;
  issues: string[];
} | undefined {
  if (!quality.localEvaluable) return undefined;
  const actionable = quality.issues
    .filter((issue) => issue.code !== "rule_based_scheme")
    .slice(0, 5)
    .map((issue) => `[${issue.severity}] ${issue.message}`);
  if (actionable.length === 0) return undefined;
  return {
    healthScore: quality.healthScore,
    grade: quality.grade,
    coveragePct: quality.coveragePct,
    issues: actionable,
  };
}