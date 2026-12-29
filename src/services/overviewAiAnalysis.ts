import type { CategorySkeletonPreset, ProportionReport } from "@/types/ai";
import type { SideberyTab } from "@/types/sidebery";
import type { ClusterReport } from "@/services/overviewAnalyticsCache";
import { extractDomain, isExemptUrl, redactSensitiveTextForAI } from "@/utils/urlHelper";
import { isGroupTab } from "@/services/snapshotParser";
import { createSkeletonPresetId, disambiguatePresetName } from "@/services/architectContextPack";
import {
  buildMergedSearchRegexQuery,
  compileTabSearchMatcher,
  escapeRegExpLiteral,
} from "@/utils/tabSearch";

export interface OverviewDistributionRow {
  id: string;
  name: string;
  count: number;
  pct: number;
}

export interface OverviewStructureMetrics {
  totalTabs: number;
  organizableCount: number;
  /** Non-group pinned tabs. */
  pinnedCount: number;
  /** Non-group exempt tabs (includes pinnedCount + internal/custom-exempt pages). */
  exemptCount: number;
  groupCount: number;
  duplicateTabCount: number;
  emptyPanelCount: number;
  taggedTabCount: number;
  ruleCount: number;
  panelRows: OverviewDistributionRow[];
  containerRows: OverviewDistributionRow[];
}

export interface OverviewStructureInput extends OverviewStructureMetrics {
  ruleMatchedTotal: number;
  ruleEligibleCount: number;
  ruleCoveragePct: number;
  unmatchedRuleCount: number;
  clusterReport: ClusterReport;
}

const MAX_PANELS_IN_SUMMARY = 12;
const MAX_CONTAINERS_IN_SUMMARY = 8;
const MAX_DOMAINS_IN_DIGEST = 25;
const MAX_SAMPLE_TITLES_PER_DOMAIN = 3;
const MAX_CLUSTERS_IN_DIGEST = 16;
const MAX_KEYWORDS_PER_CATEGORY = 5;

function formatTopRows(
  rows: OverviewDistributionRow[],
  limit: number,
  safe: (text: string) => string
): string {
  const formatted = [...rows]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
    .map((r) => `${safe(r.name)}(${r.count}, ${r.pct}%)`);
  return formatted.length > 0 ? formatted.join("；") : "无";
}

/**
 * Build a compact, zero-URL multi-dimensional structure digest for AI Snapshot Analysis.
 */
export function buildOverviewStructureSummary(
  input: OverviewStructureInput,
  redact?: boolean
): string {
  const safe = (text: string) => redactSensitiveTextForAI(text, redact);

  const lines = [
    `规模：总标签 ${input.totalTabs}，可整理 ${input.organizableCount}，非组豁免 ${input.exemptCount}（含固定 ${input.pinnedCount}），原生组 ${input.groupCount}`,
    `冗余与空面板：重复 URL 标签 ${input.duplicateTabCount}，空面板 ${input.emptyPanelCount}`,
    `规则覆盖：现有规则 ${input.ruleCount} 条，命中 ${input.ruleMatchedTotal} / ${input.ruleEligibleCount}（${input.ruleCoveragePct}%），未命中 ${input.unmatchedRuleCount}`,
    `AI 标签：已打标 ${input.taggedTabCount} 页`,
    `面板分布：${formatTopRows(input.panelRows, MAX_PANELS_IN_SUMMARY, safe)}`,
    `容器分布：${formatTopRows(input.containerRows, MAX_CONTAINERS_IN_SUMMARY, safe)}`,
    `微簇聚类：共 ${input.clusterReport.clusters.length} 簇，压缩率 ${input.clusterReport.compressionRatio}%`,
  ];

  return lines.join("\n");
}

/**
 * Build an aggregated domain + micro-cluster digest without ever including raw per-tab URLs.
 */
export function buildOverviewAnalysisTabsDigest(
  tabs: SideberyTab[],
  clusterReport: ClusterReport,
  redact?: boolean
): string {
  const safe = (text: string) => redactSensitiveTextForAI(text, redact);
  const nonExempt = tabs.filter((t) => !isGroupTab(t) && !isExemptUrl(t.url, t.pinned));

  const domainMap = new Map<string, { count: number; sampleTitles: string[]; seen: Set<string> }>();
  for (const t of nonExempt) {
    const domain = extractDomain(t.url);
    const cleanedTitle = safe((t.title || "").trim()).slice(0, 40);
    let entry = domainMap.get(domain);
    if (!entry) {
      entry = { count: 0, sampleTitles: [], seen: new Set<string>() };
      domainMap.set(domain, entry);
    }
    entry.count += 1;
    if (
      cleanedTitle &&
      entry.sampleTitles.length < MAX_SAMPLE_TITLES_PER_DOMAIN &&
      !entry.seen.has(cleanedTitle)
    ) {
      entry.seen.add(cleanedTitle);
      entry.sampleTitles.push(cleanedTitle);
    }
  }

  const sortedDomains = Array.from(domainMap.entries()).sort((a, b) => b[1].count - a[1].count);
  const topDomains = sortedDomains.slice(0, MAX_DOMAINS_IN_DIGEST).map(([domain, data]) => ({
    domain,
    count: data.count,
    pct: nonExempt.length > 0 ? `${((data.count / nonExempt.length) * 100).toFixed(1)}%` : "0%",
    ...(data.sampleTitles.length > 0 ? { sampleTitles: data.sampleTitles } : {}),
  }));

  const tailDomains = sortedDomains.slice(MAX_DOMAINS_IN_DIGEST);
  if (tailDomains.length > 0) {
    const tailCount = tailDomains.reduce((sum, [, data]) => sum + data.count, 0);
    topDomains.push({
      domain: `其他长尾站点（共 ${tailDomains.length} 个）`,
      count: tailCount,
      pct: nonExempt.length > 0 ? `${((tailCount / nonExempt.length) * 100).toFixed(1)}%` : "0%",
    });
  }

  const topClusters = clusterReport.clusters.slice(0, MAX_CLUSTERS_IN_DIGEST).map((c) => ({
    id: c.id,
    label: safe(c.labelHint),
    count: c.tabCount,
    domains: (c.domains || []).slice(0, 3),
    reason: c.cohesionReason,
  }));

  return JSON.stringify(
    {
      totalAnalyzed: nonExempt.length,
      domainDistribution: topDomains,
      microClusters: topClusters,
    },
    null,
    1
  );
}

export function normalizeCategoryKeywords(raw: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw || []) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

const IGNORED_SEARCH_DOMAINS = new Set(["other", "unknown", "group"]);
const MIN_SEARCH_DOMAIN_LENGTH = 4;

export interface CategoryKeywordMatch {
  keyword: string;
  hits: number;
}

export interface TabSearchIndex {
  entries: Array<{ title: string; url: string }>;
  domains: Set<string>;
}

export interface CategoryMergedSearch {
  query: string;
  hits: number;
}

/** Pre-lowercase tab titles/URLs and collect real domains once for fast keyword hit checks. */
export function buildTabSearchIndex(tabs: SideberyTab[]): TabSearchIndex {
  const entries: Array<{ title: string; url: string }> = [];
  const domains = new Set<string>();
  for (const t of tabs) {
    entries.push({
      title: (t.title || "").toLowerCase(),
      url: (t.url || "").toLowerCase(),
    });
    const d = extractDomain(t.url).toLowerCase();
    if (d && d.length >= MIN_SEARCH_DOMAIN_LENGTH && !d.includes(":") && !IGNORED_SEARCH_DOMAINS.has(d)) {
      domains.add(d);
    }
  }
  return { entries, domains };
}

/** Count literal or regex title/URL hits, matching workbench list & board filter semantics. */
export function countKeywordTabHits(keyword: string, index: TabSearchIndex): number {
  const matcher = compileTabSearchMatcher(keyword);
  if (matcher.mode === "empty" || matcher.error) return 0;
  let hits = 0;
  for (const entry of index.entries) {
    if (matcher.matches(entry.title, entry.url)) hits += 1;
  }
  return hits;
}

/**
 * Find real snapshot domains explicitly mentioned in category description text.
 * Uses domain boundaries so `x.com` does not falsely match `example.com`.
 */
export function extractMentionedDomains(
  description: string | undefined,
  knownDomains: Iterable<string>
): string[] {
  if (!description) return [];
  const lower = description.toLowerCase();
  const seen = new Set<string>();
  const matched: string[] = [];
  for (const rawDomain of knownDomains) {
    const domain = rawDomain.trim().toLowerCase();
    if (
      !domain ||
      domain.length < MIN_SEARCH_DOMAIN_LENGTH ||
      domain.includes(":") ||
      IGNORED_SEARCH_DOMAINS.has(domain) ||
      seen.has(domain)
    ) {
      continue;
    }
    if (!lower.includes(domain)) continue;
    const boundaryRe = new RegExp(`(?:^|[^a-z0-9.-])${escapeRegExpLiteral(domain)}(?:$|[^a-z0-9.-])`, "i");
    if (boundaryRe.test(lower)) {
      seen.add(domain);
      matched.push(domain);
    }
  }
  return matched;
}

/** Prepend real snapshot domains mentioned in description ahead of model keywords, deduped case-insensitively. */
export function mergeCategoryKeywords(
  description: string | undefined,
  keywords: string[] | undefined,
  knownDomains: Iterable<string>
): string[] {
  const mentioned = extractMentionedDomains(description, knownDomains);
  return normalizeCategoryKeywords([...mentioned, ...(keywords || [])]);
}

/** Combine description-mentioned snapshot domains with category keywords and annotate live hit counts. */
export function resolveCategoryKeywordMatches(
  category: { description?: string; keywords?: string[] },
  index: TabSearchIndex
): CategoryKeywordMatch[] {
  const terms = mergeCategoryKeywords(category.description, category.keywords, index.domains);
  return terms.map((keyword) => ({
    keyword,
    hits: countKeywordTabHits(keyword, index),
  }));
}

/** Return the highest-hit searchable keyword (`hits > 0`), preserving order on ties. */
export function pickBestCategoryKeyword(
  matches: CategoryKeywordMatch[]
): CategoryKeywordMatch | null {
  let best: CategoryKeywordMatch | null = null;
  for (const item of matches) {
    if (item.hits <= 0) continue;
    if (!best || item.hits > best.hits) {
      best = item;
    }
  }
  return best;
}

/** Merge all matching keywords (`hits > 0`) into one regex OR query and compute real union hit count. */
export function buildCategoryMergedSearch(
  matches: CategoryKeywordMatch[],
  index: TabSearchIndex
): CategoryMergedSearch | null {
  const validTerms = matches.filter((m) => m.hits > 0).map((m) => m.keyword);
  const query = buildMergedSearchRegexQuery(validTerms);
  if (!query) return null;
  const hits = countKeywordTabHits(query, index);
  return hits > 0 ? { query, hits } : null;
}

/**
 * Determine whether a persisted ProportionReport no longer matches the active snapshot.
 */
export function isProportionReportStale(
  report: ProportionReport | null | undefined,
  currentFingerprint: string,
  currentNonExemptCount: number
): boolean {
  if (!report) return false;
  if (report.snapshotFingerprint && currentFingerprint) {
    if (report.snapshotFingerprint !== currentFingerprint) return true;
  }
  return report.totalAnalyzed !== currentNonExemptCount;
}

/**
 * Convert an AI analysis ProportionReport into a CategorySkeletonPreset,
 * preserving keywords as priors and disambiguating colliding preset names.
 */
export function buildSkeletonPresetFromProportionReport(
  report: ProportionReport,
  existingPresets: CategorySkeletonPreset[],
  baseName = "快照 AI 分析骨架"
): CategorySkeletonPreset {
  const name = disambiguatePresetName(baseName, existingPresets);

  const categories = report.categories
    .map((c) => {
      const cleanName = c.name.trim();
      if (!cleanName) return null;
      const keywords = normalizeCategoryKeywords(c.keywords)
        .map((k) => k.toLowerCase())
        .slice(0, MAX_KEYWORDS_PER_CATEGORY);
      const description = (c.description || "").trim();
      return {
        name: cleanName,
        ...(description ? { description } : {}),
        ...(keywords.length > 0 ? { keywords } : {}),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    id: createSkeletonPresetId(),
    name,
    categories,
  };
}
