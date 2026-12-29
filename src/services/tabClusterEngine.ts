import { SideberyPanel, SideberyTab, TabTreeNode } from "@/types/sidebery";
import {
  CLUSTER_POLICY_PRESETS,
  ClusterCohesionReason,
  ClusterCompressionReport,
  ClusterGranularity,
  ClusterPathBucketMode,
  ClusterPolicy,
  TabMicroCluster,
  normalizeClusterPolicy,
} from "@/types/ai";
import { extractDomain, isExemptUrl, redactSensitiveTextForAI } from "@/utils/urlHelper";
import { buildTabTree, getGroupTitle, isGroupTab } from "./snapshotParser";
import { isTabEligibleForRules, type RuleEligibilityOptions } from "./ruleEngine";

const STOPWORDS = new Set([
  "http",
  "https",
  "www",
  "html",
  "htm",
  "php",
  "jsp",
  "asp",
  "aspx",
  "com",
  "org",
  "net",
  "edu",
  "gov",
  "index",
  "page",
  "home",
  "login",
  "signup",
  "search",
  "watch",
  "video",
  "post",
  "thread",
  "topic",
  "article",
  "docs",
  "wiki",
  "blog",
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "you",
  "are",
  "not",
  "new",
  "all",
  "untitled",
  "首页",
  "官网",
  "官方",
  "登录",
  "注册",
  "教程",
  "指南",
  "讨论",
  "分享",
  "页面",
  "第",
  "页",
]);

interface AtomicClusterUnit {
  tabIds: string[];
  tabs: SideberyTab[];
  domains: string[];
  titles: string[];
  panelIds: string[];
  tokens: string[];
  cohesionReason: ClusterCohesionReason;
  preferredLabel?: string;
  lockSubtree: boolean;
}

const SITE_SUFFIX_RE =
  /\s*(?:-|–|—|\||·|•)\s*(?:youtube|bilibili|哔哩哔哩|github|知乎|zhihu|stack\s*overflow|wikipedia|mdn(?:\s*web\s*docs)?|google\s*(?:搜索|search)?|bing|baidu|百度一下)\s*$/i;

const TEMPLATE_SUFFIX_RE =
  /\s*(?:-|–|—|\||·|•)\s*powered\s+by\s+[^-–—|·•]{1,40}\s*$/i;

const MAX_SUFFIX_LENGTH = 32;
const HARD_TRAILING_SEGMENT_RE = new RegExp(
  `^(.*)\\s*[|–—·•]\\s*([^|–—·•]{1,${MAX_SUFFIX_LENGTH}})\\s*$`
);
const DASH_TRAILING_SEGMENT_RE = new RegExp(
  `^(.*)\\s+-\\s+([^|–—·•]{1,${MAX_SUFFIX_LENGTH}})\\s*$`
);

const MIN_SUFFIX_DOMAIN_TABS = 5;
const MIN_SUFFIX_OCCURRENCES = 5;
const MIN_SUFFIX_RATIO = 0.5;
const DOMAIN_RESCUE_MIN_TABS = 3;
const ADAPTIVE_CLUSTER_MIN_TABS = 300;
const ADAPTIVE_CLUSTER_LIMITS: Record<ClusterGranularity, { cap: number; divisor: number }> = {
  coarse: { cap: 36, divisor: 36 },
  balanced: { cap: 72, divisor: 20 },
  fine: { cap: 100, divisor: 14 },
};
const SYNTHETIC_DOMAINS = new Set(["other", "unknown", "group"]);

function isRealDomain(domain: string): boolean {
  return Boolean(domain) && !SYNTHETIC_DOMAINS.has(domain);
}

function isLockedSubtreeReason(reason: ClusterCohesionReason): boolean {
  return reason === "tree_subtree" || reason === "group_subtree";
}

function stripKnownSuffixes(text: string): string {
  let current = text.trim();
  for (let i = 0; i < 3; i++) {
    const next = current
      .replace(TEMPLATE_SUFFIX_RE, "")
      .replace(SITE_SUFFIX_RE, "")
      .trim();
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

function extractTrailingSuffix(text: string): { stem: string; suffix: string } | null {
  const match = text.match(HARD_TRAILING_SEGMENT_RE) || text.match(DASH_TRAILING_SEGMENT_RE);
  if (!match) return null;
  const stem = match[1].trim();
  const suffix = match[2].trim().toLowerCase();
  if (!stem || !suffix || suffix.length > MAX_SUFFIX_LENGTH) return null;
  return { stem, suffix };
}

/**
 * Detect recurring trailing title suffixes per domain (e.g. `| DLsite`, `| BOOTH`,
 * `| Anime-Sharing`) so noisy site labels do not pollute similarity tokens.
 */
export function detectFrequentSiteSuffixes(
  tabs: SideberyTab[],
  eligibility?: RuleEligibilityOptions
): Map<string, Set<string>> {
  const domainCounts = new Map<string, number>();
  const suffixFreqByDomain = new Map<string, Map<string, number>>();

  for (const tab of tabs) {
    if (isGroupTab(tab) || isTabProtectedExempt(tab, eligibility)) continue;
    const domain = extractDomain(tab.url);
    if (!isRealDomain(domain)) continue;
    domainCounts.set(domain, (domainCounts.get(domain) || 0) + 1);
    if (!tab.title) continue;

    const cleaned = stripKnownSuffixes(tab.title);
    const parsed = extractTrailingSuffix(cleaned);
    if (!parsed) continue;
    let map = suffixFreqByDomain.get(domain);
    if (!map) {
      map = new Map<string, number>();
      suffixFreqByDomain.set(domain, map);
    }
    map.set(parsed.suffix, (map.get(parsed.suffix) || 0) + 1);
  }

  const result = new Map<string, Set<string>>();
  for (const [domain, freqMap] of suffixFreqByDomain.entries()) {
    const total = domainCounts.get(domain) || 0;
    if (total < MIN_SUFFIX_DOMAIN_TABS) continue;
    const detected = new Set<string>();
    for (const [suffix, count] of freqMap.entries()) {
      if (count >= MIN_SUFFIX_OCCURRENCES && count / total >= MIN_SUFFIX_RATIO) {
        detected.add(suffix);
      }
    }
    if (detected.size > 0) result.set(domain, detected);
  }
  return result;
}

function stripFrequentSiteSuffix(text: string, suffixes?: ReadonlySet<string>): string {
  if (!text) return "";
  let current = stripKnownSuffixes(text);
  if (!suffixes || suffixes.size === 0) return current;
  for (let i = 0; i < 3; i++) {
    const parsed = extractTrailingSuffix(current);
    if (!parsed || !suffixes.has(parsed.suffix)) break;
    current = parsed.stem;
  }
  return current || text;
}

function resolveAdaptiveMaxClusters(
  granularity: ClusterGranularity,
  nonExemptCount: number,
  effectivePolicy: ClusterPolicy,
  hasExplicitMaxClusters: boolean
): number {
  if (hasExplicitMaxClusters || nonExemptCount < ADAPTIVE_CLUSTER_MIN_TABS) {
    return effectivePolicy.maxClusters;
  }
  const { cap, divisor } = ADAPTIVE_CLUSTER_LIMITS[granularity] || ADAPTIVE_CLUSTER_LIMITS.balanced;
  return Math.min(cap, Math.max(effectivePolicy.maxClusters, Math.ceil(nonExemptCount / divisor)));
}

const KATAKANA_RUN_RE = /[\u30a0-\u30ffー]{2,}/g;
const KATAKANA_MARKER = "\uE000";
// Split Japanese particles adjacent to kanji or a katakana marker (preserving pure Chinese & pure hiragana words).
const JP_PARTICLE_SPLIT_RE =
  /(?:(?<=[\u4e00-\u9fff\uE000])(?:からの|までの|から|まで|[のをにがではもとへ])(?=$|[\s\u4e00-\u9fff\uE000])|(?<=^|\s)(?:からの|までの|から|まで|[のをにがではもとへ])(?=[\u4e00-\u9fff\uE000]))/g;

/**
 * 轻量中英日分词器：清洗常见站点后缀并提取 ASCII 词元、完整片假名词与 CJK 词段，用于无依赖本地语义相似度聚类
 */
export function tokenizeTabText(text: string): string[] {
  if (!text) return [];
  const cleaned = stripKnownSuffixes(text);
  const normalized = (cleaned || text).toLowerCase();
  const tokens: string[] = [];

  // 1. ASCII / alphanumeric terms (length >= 2)
  const asciiMatches = normalized.match(/[a-z0-9][a-z0-9_-]{1,24}/g) || [];
  for (const w of asciiMatches) {
    if (!STOPWORDS.has(w) && !/^\d+$/.test(w)) {
      tokens.push(w);
    }
  }

  // 2. Keep contiguous katakana loanwords intact (keep trailing chōonpu `ー`, e.g. シスター)
  const katakanaMatches = normalized.match(KATAKANA_RUN_RE) || [];
  for (const rawKata of katakanaMatches) {
    const kata = rawKata.replace(/^ー+/, "");
    if (kata.length >= 2 && !STOPWORDS.has(kata)) {
      tokens.push(kata);
    }
  }

  // 3. Remaining CJK runs: replace katakana with a boundary marker so particles adjacent to katakana split cleanly
  const marked = normalized.replace(KATAKANA_RUN_RE, KATAKANA_MARKER);
  const cjkRuns = marked.match(/[\u4e00-\u9fff\u3040-\u309f\u31f0-\u31ff\uE000]{2,}/g) || [];
  for (const rawRun of cjkRuns) {
    const parts = rawRun
      .split(JP_PARTICLE_SPLIT_RE)
      .flatMap((seg) => seg.split(KATAKANA_MARKER))
      .filter((seg) => seg.length >= 2);
    for (const run of parts) {
      if (run.length <= 4) {
        if (!STOPWORDS.has(run)) tokens.push(run);
      } else {
        for (let i = 0; i < run.length - 1; i += 2) {
          const seg = run.slice(i, i + 2);
          if (!STOPWORDS.has(seg)) tokens.push(seg);
        }
        if (run.length % 2 === 1) {
          const tailSeg = run.slice(run.length - 2);
          if (!STOPWORDS.has(tailSeg)) tokens.push(tailSeg);
        }
      }
    }
  }

  return Array.from(new Set(tokens));
}

function extractPathBucket(url: string, domain: string, pathBucketMode: ClusterPathBucketMode): string {
  if (pathBucketMode === "domain") return domain;
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return domain;

    // 针对高聚合多项目/内容平台提取二级语义前缀
    if (domain === "github.com" && segments.length >= 1) {
      return `${domain}/${segments[0].toLowerCase()}`;
    }
    if ((domain === "reddit.com" || domain.endsWith(".reddit.com")) && segments[0] === "r" && segments[1]) {
      return `reddit.com/r/${segments[1].toLowerCase()}`;
    }
    if (domain === "arxiv.org" && (segments[0] === "abs" || segments[0] === "pdf")) {
      return "arxiv.org/paper";
    }
    if (domain === "youtube.com" && segments[0]?.startsWith("@")) {
      return `youtube.com/${segments[0].toLowerCase()}`;
    }
    if (domain === "bilibili.com" && (segments[0] === "video" || segments[0] === "read")) {
      return `bilibili.com/${segments[0]}`;
    }
    if (pathBucketMode === "segment" && segments[0] && segments[0].length <= 24) {
      return `${domain}/${segments[0].toLowerCase()}`;
    }
    return domain;
  } catch {
    return domain;
  }
}

function extractDeepSubBucketKey(url: string, baseKey: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const queryVal =
      parsed.searchParams.get("q") ||
      parsed.searchParams.get("search_query") ||
      parsed.searchParams.get("wd") ||
      "";
    if (queryVal.trim()) {
      const firstTerm = queryVal.trim().toLowerCase().split(/\s+/)[0]?.slice(0, 20);
      if (firstTerm) return `${baseKey}?${firstTerm}`;
    }
    if (segments.length >= 2) {
      return `${baseKey}/${segments[0].toLowerCase()}/${segments[1].toLowerCase().slice(0, 24)}`;
    }
    if (segments.length === 1) {
      return `${baseKey}/${segments[0].toLowerCase().slice(0, 24)}`;
    }
    return baseKey;
  } catch {
    return baseKey;
  }
}

function collectSubtreeTabs(node: TabTreeNode): SideberyTab[] {
  const result: SideberyTab[] = [node.tab];
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      result.push(...collectSubtreeTabs(child));
    }
  }
  return result;
}

function isTabProtectedExempt(tab: SideberyTab, eligibility?: RuleEligibilityOptions): boolean {
  if (isGroupTab(tab)) return false;
  return !isTabEligibleForRules(tab, {
    exemptPinned: eligibility?.exemptPinned ?? true,
    exemptInternalPages: eligibility?.exemptInternalPages ?? true,
  });
}

function computeTopKeywords(units: AtomicClusterUnit[], limit = 5): string[] {
  const freq = new Map<string, number>();
  for (const u of units) {
    for (const tok of u.tokens) {
      freq.set(tok, (freq.get(tok) || 0) + 1);
    }
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k]) => k);
}

function computeCosineSimilarity(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>
): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const item of a) {
    if (b.has(item)) intersect++;
  }
  return intersect / Math.sqrt(a.size * b.size);
}

/** Stable identity for ordering clusters with equal tab counts. */
function stableClusterKey(cluster: {
  tabIds: Array<string | number>;
}): string {
  return [...cluster.tabIds].map(String).sort().join("|");
}

const stableKeyCollator = new Intl.Collator();

function compareStableKeys(a: string, b: string): number {
  return stableKeyCollator.compare(a, b);
}

/** PFM(23): compute each stable key once, then compare keys with cached collation. */
function sortByStableClusterKey<T extends { tabIds: Array<string | number> }>(items: T[]): T[] {
  return items
    .map((item) => ({ item, key: stableClusterKey(item) }))
    .sort((a, b) => compareStableKeys(a.key, b.key))
    .map(({ item }) => item);
}

function sortClustersBySizeAndKey<T extends { tabCount: number; tabIds: Array<string | number> }>(
  items: T[]
): T[] {
  return items
    .map((item) => ({ item, key: stableClusterKey(item) }))
    .sort((a, b) => b.item.tabCount - a.item.tabCount || compareStableKeys(a.key, b.key))
    .map(({ item }) => item);
}

function buildClusterLabel(
  reason: ClusterCohesionReason,
  domains: string[],
  keywords: string[],
  sampleTitles: string[],
  preferredLabel?: string
): string {
  if (preferredLabel) return preferredLabel;

  if (reason === "tail_misc") {
    const kw = keywords.slice(0, 2).join(" / ");
    return kw ? `零散页面 · ${kw}` : `零散页面 (${domains.slice(0, 2).join(", ")})`;
  }

  const primaryDomain = domains[0] || "mixed";
  const topKws = keywords
    .filter((k) => !primaryDomain.includes(k))
    .slice(0, 2);

  if (reason === "semantic_topic" && topKws.length > 0) {
    return topKws.join(" / ");
  }
  if (topKws.length > 0) {
    return `${primaryDomain} · ${topKws.join(" / ")}`;
  }
  if (sampleTitles[0]) {
    return `${primaryDomain} · ${sampleTitles[0].slice(0, 20)}`;
  }
  return primaryDomain;
}

function mergeUnitsToCluster(
  units: AtomicClusterUnit[],
  reasonOverride?: ClusterCohesionReason,
  preferredLabel?: string
): Omit<TabMicroCluster, "id"> {
  const tabIdSet = new Set<string>();
  const domainCounts = new Map<string, number>();
  const panelIdSet = new Set<string>();
  const sampleTitles: string[] = [];
  const seenTitles = new Set<string>();

  for (const u of units) {
    for (const id of u.tabIds) tabIdSet.add(id);
    for (const d of u.domains) domainCounts.set(d, (domainCounts.get(d) || 0) + 1);
    for (const p of u.panelIds) panelIdSet.add(p);
    for (const t of u.titles) {
      const clean = t.trim().slice(0, 48);
      if (clean && !seenTitles.has(clean) && sampleTitles.length < 4) {
        seenTitles.add(clean);
        sampleTitles.push(clean);
      }
    }
  }

  const sortedDomains = Array.from(domainCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([d]) => d)
    .slice(0, 4);

  const keywords = computeTopKeywords(units, 5);
  const reason = reasonOverride || units[0]?.cohesionReason || "domain_path";
  const labelHint = buildClusterLabel(
    reason,
    sortedDomains,
    keywords,
    sampleTitles,
    preferredLabel || units[0]?.preferredLabel
  );

  return {
    labelHint,
    tabIds: Array.from(tabIdSet),
    tabCount: tabIdSet.size,
    domains: sortedDomains,
    sampleTitles,
    sourcePanelIds: Array.from(panelIdSet),
    sourcePanelNames: [],
    cohesionReason: reason,
    keywords,
  };
}

/**
 * Option B 核心：本地无监督标签页微簇聚类引擎
 * 100% 覆盖非豁免标签（零长尾盲区），同时保持原生折叠组与有意义子树的内聚性。
 */
export function clusterSnapshotTabs(
  tabs: SideberyTab[],
  panels?: Record<string, SideberyPanel>,
  granularity: ClusterGranularity = "balanced",
  tabTags?: Record<string, string[]>,
  policy?: Partial<ClusterPolicy>,
  eligibility?: RuleEligibilityOptions
): ClusterCompressionReport {
  const basePreset = CLUSTER_POLICY_PRESETS[granularity] || CLUSTER_POLICY_PRESETS.balanced;
  const effectivePolicy = policy
    ? normalizeClusterPolicy({ ...basePreset, ...policy })
    : basePreset;
  const totalTabs = tabs.length;
  const panelMeta: Record<string, { name: string; count: number }> = {};

  if (panels) {
    for (const [id, p] of Object.entries(panels)) {
      panelMeta[id] = { name: p.name || id, count: 0 };
    }
  }

  const depthDist: Record<number, number> = {};
  let exemptProtectedCount = 0;

  for (const t of tabs) {
    const pId = t.panelId || "main";
    if (!panelMeta[pId]) {
      panelMeta[pId] = { name: pId === "main" ? "主面板" : pId, count: 0 };
    }
    panelMeta[pId].count++;

    const lvl = t.lvl || 0;
    depthDist[lvl] = (depthDist[lvl] || 0) + 1;

    if (isTabProtectedExempt(t, eligibility)) {
      exemptProtectedCount++;
    }
  }

  const emptyPanelNames: string[] = [];
  const activePanels: { id: string; name: string; count: number; pct: string }[] = [];
  for (const [id, p] of Object.entries(panelMeta)) {
    if (p.count === 0) {
      emptyPanelNames.push(p.name);
    } else {
      activePanels.push({
        id,
        name: p.name,
        count: p.count,
        pct: `${((p.count / Math.max(1, totalTabs)) * 100).toFixed(1)}%`,
      });
    }
  }

  const nonExemptCount = Math.max(0, totalTabs - exemptProtectedCount);
  if (nonExemptCount === 0) {
    return {
      totalTabs,
      nonExemptCount: 0,
      exemptProtectedCount,
      granularity,
      clusters: [],
      compressionRatio: 0,
      emptyPanelNames,
      activePanels,
      treeDepthDistribution: depthDist,
    };
  }

  // Step 1: 构建树并拆分原子聚类单元（保留原生 Group 与小中型父子树）
  const frequentSuffixes = detectFrequentSiteSuffixes(tabs, eligibility);
  const tokenizeForTab = (title: string, domain: string) => {
    const cleaned = stripFrequentSiteSuffix(title, frequentSuffixes.get(domain));
    return tokenizeTabText(cleaned || domain.split(".")[0] || "");
  };

  const rootNodes = buildTabTree(tabs);
  const lockedClusters: Omit<TabMicroCluster, "id">[] = [];
  const looseUnits: AtomicClusterUnit[] = [];

  const makeUnit = (tab: SideberyTab, reason: ClusterCohesionReason): AtomicClusterUnit => {
    const domain = extractDomain(tab.url);
    const title = tab.title || "";
    const tokens = tokenizeForTab(title, domain);
    return {
      tabIds: [String(tab.id)],
      tabs: [tab],
      domains: [domain],
      titles: title ? [title] : [],
      panelIds: [tab.panelId || "main"],
      tokens,
      cohesionReason: reason,
      lockSubtree: false,
    };
  };

  for (const root of rootNodes) {
    const subtreeTabs = collectSubtreeTabs(root).filter((t) => !isTabProtectedExempt(t, eligibility));
    if (subtreeTabs.length === 0) continue;

    // 原生 Group 且含子节点，或者有子树的父页面（2~25 个标签）作为锁定微簇保留树结构
    const isNativeGroupSubtree =
      effectivePolicy.protectGroupSubtrees && root.isGroup && subtreeTabs.length >= 2;
    const isCompactTreeSubtree =
      effectivePolicy.protectTreeSubtrees &&
      !root.isGroup &&
      subtreeTabs.length >= 2 &&
      subtreeTabs.length <= 25;

    if (isNativeGroupSubtree || isCompactTreeSubtree) {
      const reason: ClusterCohesionReason = isNativeGroupSubtree ? "group_subtree" : "tree_subtree";
      const allTokens = Array.from(
        new Set(
          subtreeTabs.flatMap((t) => {
            const domain = extractDomain(t.url);
            const cleanedTitle = stripFrequentSiteSuffix(t.title || "", frequentSuffixes.get(domain));
            return tokenizeTabText(`${cleanedTitle} ${domain}`);
          })
        )
      );
      const domains = subtreeTabs
        .filter((t) => !isGroupTab(t))
        .map((t) => extractDomain(t.url));
      const titles = subtreeTabs
        .filter((t) => !isGroupTab(t))
        .map((t) => t.title || "")
        .filter(Boolean);
      const rootLabel = isNativeGroupSubtree
        ? `📁 ${getGroupTitle(root.tab)}`
        : `🌲 ${(root.tab.title || domains[0] || "子树").trim().slice(0, 28)}`;

      const unit: AtomicClusterUnit = {
        tabIds: subtreeTabs.map((t) => String(t.id)),
        tabs: subtreeTabs,
        domains: domains.length > 0 ? domains : ["group"],
        titles,
        panelIds: Array.from(new Set(subtreeTabs.map((t) => t.panelId || "main"))),
        tokens: allTokens,
        cohesionReason: reason,
        preferredLabel: rootLabel,
        lockSubtree: true,
      };
      lockedClusters.push(mergeUnitsToCluster([unit], reason, rootLabel));
    } else {
      for (const t of subtreeTabs) {
        if (!isGroupTab(t)) {
          looseUnits.push(makeUnit(t, "domain_path"));
        }
      }
    }
  }

  // Step 2: 散装节点先按 Domain (+ Path Prefix) 聚合
  const bucketMap = new Map<string, AtomicClusterUnit[]>();
  for (const u of looseUnits) {
    const domain = u.domains[0] || "other";
    const key = extractPathBucket(u.tabs[0]?.url || "", domain, effectivePolicy.pathBucketMode);
    if (!bucketMap.has(key)) bucketMap.set(key, []);
    bucketMap.get(key)!.push(u);
  }

  // 对于细粒度下仅有 1 个标签的子路径桶，温和上卷回主域名以防止过度碎片化
  const rolledUpBuckets = new Map<string, AtomicClusterUnit[]>();
  for (const [key, units] of bucketMap.entries()) {
    const domain = units[0]?.domains[0] || key;
    const targetKey =
      units.length === 1 && key !== domain && effectivePolicy.pathBucketMode !== "segment"
        ? domain
        : key;
    if (!rolledUpBuckets.has(targetKey)) rolledUpBuckets.set(targetKey, []);
    rolledUpBuckets.get(targetKey)!.push(...units);
  }

  // Step 2.5: 对超大单域桶按深层路径或搜索词自动二次细分，避免百页巨簇
  const giantThreshold = granularity === "coarse" ? 18 : 12;
  const refinedBuckets: AtomicClusterUnit[][] = [];
  for (const [key, units] of rolledUpBuckets.entries()) {
    if (units.length < giantThreshold) {
      refinedBuckets.push(units);
      continue;
    }
    const subMap = new Map<string, AtomicClusterUnit[]>();
    for (const u of units) {
      const subKey = extractDeepSubBucketKey(u.tabs[0]?.url || "", key);
      if (!subMap.has(subKey)) subMap.set(subKey, []);
      subMap.get(subKey)!.push(u);
    }
    const remainder: AtomicClusterUnit[] = [];
    for (const [subKey, subUnits] of subMap.entries()) {
      if (subKey !== key && subUnits.length >= 2) {
        refinedBuckets.push(subUnits);
      } else {
        remainder.push(...subUnits);
      }
    }
    if (remainder.length > 0) {
      refinedBuckets.push(remainder);
    }
  }

  // Step 3: 跨域名语义主题聚类（将小微簇/孤立节点按标题词元 Jaccard/Cosine 相似度合并为跨站专题）
  const rawWorkingGroups: {
    units: AtomicClusterUnit[];
    reason: ClusterCohesionReason;
    preferredLabel?: string;
  }[] = [];
  const smallCandidates: AtomicClusterUnit[] = [];

  for (const units of refinedBuckets) {
    if (units.length >= effectivePolicy.minClusterSize) {
      rawWorkingGroups.push({ units, reason: "domain_path" });
    } else {
      smallCandidates.push(...units);
    }
  }

  const simThreshold = effectivePolicy.simThreshold;
  // The same loose pages should form the same groups after a sidebar reorder.
  const sortedCandidates = sortByStableClusterKey(smallCandidates);
  const visited = new Array<boolean>(sortedCandidates.length).fill(false);
  // Precompute token sets once; comparing raw arrays rebuilt two Sets per pair.
  const candidateTokenSets = sortedCandidates.map((unit) => new Set(unit.tokens));
  // Inverted index: only candidates sharing a token with the anchor can reach
  // the threshold, so skip the rest of the O(m²) pair space.
  const tokenIndex = new Map<string, number[]>();
  candidateTokenSets.forEach((tokens, idx) => {
    for (const token of tokens) {
      const list = tokenIndex.get(token);
      if (list) list.push(idx);
      else tokenIndex.set(token, [idx]);
    }
  });

  const unmatchedSingletons: AtomicClusterUnit[] = [];
  for (let i = 0; i < sortedCandidates.length; i++) {
    if (visited[i]) continue;
    visited[i] = true;
    const group: AtomicClusterUnit[] = [sortedCandidates[i]];
    const anchorTokens = candidateTokenSets[i];
    let shared = new Set(anchorTokens);

    const candidateIndices = new Set<number>();
    for (const token of anchorTokens) {
      for (const idx of tokenIndex.get(token) || []) {
        if (idx > i) candidateIndices.add(idx);
      }
    }

    for (const j of Array.from(candidateIndices).sort((a, b) => a - b)) {
      if (visited[j]) continue;
      const sim = computeCosineSimilarity(anchorTokens, candidateTokenSets[j]);
      if (sim >= simThreshold && sortedCandidates[j].tokens.some(t => shared.has(t))) {
        visited[j] = true;
        group.push(sortedCandidates[j]);
        shared = new Set(sortedCandidates[j].tokens.filter(t => shared.has(t)));
      }
    }

    if (group.length >= effectivePolicy.minClusterSize) {
      rawWorkingGroups.push({ units: group, reason: "semantic_topic" });
    } else {
      unmatchedSingletons.push(...group);
    }
  }

  // Step 3.5: 当注入主题标签信号时，将标题词元未命中的孤立页面按主主题标签跨站聚拢
  if (tabTags && Object.keys(tabTags).length > 0 && unmatchedSingletons.length > 0) {
    const tagGroups = new Map<string, AtomicClusterUnit[]>();
    for (const unit of unmatchedSingletons) {
      const primaryTag = tabTags[unit.tabIds[0]]?.[0];
      if (primaryTag) {
        const list = tagGroups.get(primaryTag) || [];
        list.push(unit);
        tagGroups.set(primaryTag, list);
      } else {
        rawWorkingGroups.push({ units: [unit], reason: "domain_path" });
      }
    }
    for (const [tag, units] of Array.from(tagGroups.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      if (units.length >= 2) {
        rawWorkingGroups.push({
          units,
          reason: "semantic_topic",
          preferredLabel: `🏷️ ${tag} · 跨站专题`,
        });
      } else {
        rawWorkingGroups.push({ units, reason: "domain_path" });
      }
    }
  } else {
    for (const unit of unmatchedSingletons) {
      rawWorkingGroups.push({ units: [unit], reason: "domain_path" });
    }
  }

  const workingGroups = rawWorkingGroups;

  // Step 4: 根据目标压缩区间收敛极小长尾孤岛，确保总微簇数在 AI 最佳阅读窗口内
  const maxClusters = resolveAdaptiveMaxClusters(
    granularity,
    nonExemptCount,
    effectivePolicy,
    typeof policy?.maxClusters === "number" && Number.isFinite(policy.maxClusters)
  );
  const rawClusters: Omit<TabMicroCluster, "id">[] = [
    ...lockedClusters,
    ...workingGroups.map((g) => mergeUnitsToCluster(g.units, g.reason, g.preferredLabel)),
  ];

  // 按标签数量降序排序；数量相同时用稳定内容键打破平局，避免根节点顺序
  // 变化导致同一批标签得到不同的 cN id 与摘要。
  const sortedRawClusters = sortClustersBySizeAndKey(rawClusters);

  let finalRawClusters = sortedRawClusters;
  if (sortedRawClusters.length > maxClusters) {
    const keepHead = sortedRawClusters.slice(0, maxClusters - 2);
    const tailPool = sortedRawClusters.slice(maxClusters - 2);

    // Keep complete local clusters as leaves. A summary is an addressable view,
    // not a new local classification. Tag rescue never cuts a tree or a mixed bucket.
    const leaves: TabMicroCluster[] = tailPool.map((c, i) => ({
      ...c,
      id: "local_" + (i + 1),
      sourcePanelNames: c.sourcePanelIds.map((id) => panelMeta[id]?.name || id),
    }));
    const tagBuckets = new Map<string, TabMicroCluster[]>();
    const afterTagRescue: TabMicroCluster[] = [];
    for (const leaf of leaves) {
      const tag = tabTags?.[leaf.tabIds[0]]?.[0];
      if (
        tag &&
        !isLockedSubtreeReason(leaf.cohesionReason) &&
        leaf.tabIds.every((id) => tabTags[id]?.[0] === tag)
      ) {
        const bucket = tagBuckets.get(tag) || [];
        bucket.push(leaf);
        tagBuckets.set(tag, bucket);
      } else {
        afterTagRescue.push(leaf);
      }
    }
    const summarize = (
      members: TabMicroCluster[],
      labelHint: string,
      reason: ClusterCohesionReason
    ): Omit<TabMicroCluster, "id"> => {
      const tabIds = members.flatMap((c) => c.tabIds);
      const sourcePanelIds = [...new Set(members.flatMap((c) => c.sourcePanelIds))];
      return {
        labelHint,
        cohesionReason: reason,
        members,
        tabIds,
        tabCount: tabIds.length,
        sourcePanelIds,
        sourcePanelNames: sourcePanelIds.map((id) => panelMeta[id]?.name || id),
        domains: [...new Set(members.flatMap((c) => c.domains))].slice(0, 5),
        keywords: [...new Set(members.flatMap((c) => c.keywords))].slice(0, 5),
        sampleTitles: [...new Set(members.flatMap((c) => c.sampleTitles))].slice(0, 4),
      };
    };
    const rescuedTagClusters: Omit<TabMicroCluster, "id">[] = [];
    for (const [tag, members] of tagBuckets) {
      if (members.reduce((n, c) => n + c.tabCount, 0) < 2) afterTagRescue.push(...members);
      else rescuedTagClusters.push(summarize(members, "🏷️ " + tag + " · 零散聚合", "semantic_topic"));
    }

    // Rescue non-locked leaves sharing a primary domain (>= DOMAIN_RESCUE_MIN_TABS total)
    // as lossless domain_path summaries so fragmented heavy domains are not buried in tail_misc.
    const domainBuckets = new Map<string, TabMicroCluster[]>();
    const tail: TabMicroCluster[] = [];
    for (const leaf of afterTagRescue) {
      const primaryDomain = leaf.domains[0] || "";
      const canGroupByDomain =
        !isLockedSubtreeReason(leaf.cohesionReason) && isRealDomain(primaryDomain);
      if (!canGroupByDomain) {
        tail.push(leaf);
        continue;
      }
      const bucket = domainBuckets.get(primaryDomain) || [];
      bucket.push(leaf);
      domainBuckets.set(primaryDomain, bucket);
    }
    const rescuedDomainClusters: Omit<TabMicroCluster, "id">[] = [];
    for (const [domain, members] of domainBuckets.entries()) {
      const total = members.reduce((n, c) => n + c.tabCount, 0);
      if (total < DOMAIN_RESCUE_MIN_TABS) {
        tail.push(...members);
      } else {
        const label =
          members.length === 1
            ? members[0].labelHint
            : `${domain} · 域名聚合 (${members.length} 个本地簇)`;
        rescuedDomainClusters.push(summarize(members, label, "domain_path"));
      }
    }

    const slots = maxClusters - keepHead.length;
    const promoted = sortClustersBySizeAndKey([...rescuedTagClusters, ...rescuedDomainClusters]);
    const maxPromoted =
      tail.length > 0 || promoted.length > slots ? Math.max(0, slots - 1) : slots;
    if (promoted.length > maxPromoted) {
      // Flatten overflow summaries back into leaf pool so `members` stays strictly 1-level deep.
      const overflowLeaves = promoted.splice(maxPromoted).flatMap((c) => c.members!);
      tail.push(...overflowLeaves);
    }

    const byPanel = new Map<string, TabMicroCluster[]>();
    for (const leaf of tail) {
      const key = JSON.stringify([...leaf.sourcePanelIds].sort());
      const bucket = byPanel.get(key) || [];
      bucket.push(leaf);
      byPanel.set(key, bucket);
    }
    const tailClusters = [...byPanel.values()].map((members) =>
      summarize(
        members,
        "长尾聚合 · " + members[0].sourcePanelNames.join(" / ") + " (" + members.length + " 个本地簇)",
        "tail_misc"
      )
    );
    const summaries = [...promoted, ...tailClusters];
    if (summaries.length > slots) {
      // Many panels must not undo the request budget. Only fold the tail_misc view.
      const tailOnlySlots = Math.max(1, slots - promoted.length);
      const overflow = tailClusters.splice(tailOnlySlots - 1).flatMap((c) => c.members!);
      summaries.splice(
        promoted.length + tailOnlySlots - 1,
        summaries.length,
        summarize(overflow, "长尾聚合 · 多个本地簇 (" + overflow.length + ")", "tail_misc")
      );
    }
    finalRawClusters = sortClustersBySizeAndKey([...keepHead, ...summaries]);
  }

  // 赋予紧凑短 ID (c1, c2, ...) 并填充面板可读名及共享 AI 标签统计
  const clusters: TabMicroCluster[] = finalRawClusters.map((c, idx) => {
    let aiTags: string[] | undefined;
    if (tabTags && Object.keys(tabTags).length > 0) {
      const tagFreq = new Map<string, number>();
      for (const tid of c.tabIds) {
        for (const tag of tabTags[tid] || []) {
          tagFreq.set(tag, (tagFreq.get(tag) || 0) + 1);
        }
      }
      if (tagFreq.size > 0) {
        aiTags = Array.from(tagFreq.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 3)
          .map(([tag, cnt]) => (cnt === c.tabCount ? tag : `${tag}(${cnt})`));
      }
    }
    return {
      ...c,
      id: `c${idx + 1}`,
      sourcePanelNames: c.sourcePanelIds.map((pid) => panelMeta[pid]?.name || pid),
      ...(aiTags ? { aiTags } : {}),
    };
  });

  const compressionRatio =
    nonExemptCount > 0
      ? Number(((1 - clusters.length / nonExemptCount) * 100).toFixed(1))
      : 0;

  return {
    totalTabs,
    nonExemptCount,
    exemptProtectedCount,
    granularity,
    clusters,
    compressionRatio: Math.max(0, compressionRatio),
    emptyPanelNames,
    activePanels,
    treeDepthDistribution: depthDist,
  };
}

/** Keep summary IDs valid while removing locked panels from both the view and its local members. */
export function scopeClusterReport(report: ClusterCompressionReport, locked: string[], tabs: ReadonlyMap<string, SideberyTab>): ClusterCompressionReport {
  if (!locked.length) return report;
  const excluded = new Set([...(report.excludedPanelIds || []), ...locked]);
  const names = new Map(report.activePanels.map(p => [p.id, p.name]));
  function project(c: TabMicroCluster): TabMicroCluster[] {
    if (!c.sourcePanelIds.some(id => excluded.has(id))) return [c];
    const kept = c.tabIds.map(id => tabs.get(id)).filter((t): t is SideberyTab => !!t && !excluded.has(t.panelId || 'main'));
    if (!kept.length) return [];
    const panelIds = [...new Set(kept.map(t => t.panelId || 'main'))];
    const samples = kept.map(t => t.title).filter(Boolean).slice(0, 4);
    return [{ ...c, tabIds: kept.map(t => String(t.id)), tabCount: kept.length,
      members: c.members?.flatMap(project), sourcePanelIds: panelIds, sourcePanelNames: panelIds.map(id => names.get(id) || id),
      domains: [...new Set(kept.map(t => extractDomain(t.url)).filter(Boolean))].slice(0, 5),
      sampleTitles: samples, keywords: [], aiTags: undefined, labelHint: c.members ? '范围内微簇摘要' : samples[0]?.slice(0,48) || '范围内页面' }];
  }
  const clusters = report.clusters.flatMap(project);
  const nonExemptCount = clusters.reduce((n,c) => n + c.tabCount, 0);
  return { ...report, clusters, nonExemptCount, excludedPanelIds: [...excluded],
    compressionRatio: nonExemptCount ? Math.max(0, +((1 - clusters.length / nonExemptCount) * 100).toFixed(1)) : 0 };
}

/** Authoritative leaves for local processing (legacy summaries have no source mapping). */
export function localMicroClusters(report: ClusterCompressionReport): TabMicroCluster[] {
  return report.clusters.flatMap(c => c.members ?? [c]);
}

export function localClusterReport(report: ClusterCompressionReport): ClusterCompressionReport {
  if (!report.clusters.some(c => c.members)) return report;
  const clusters = localMicroClusters(report);
  return { ...report, clusters, compressionRatio: Math.max(0, Number(((1 - clusters.length / Math.max(1, report.nonExemptCount)) * 100).toFixed(1))) };
}

/** Serialize summary IDs and evidence only; local source clusters and tab IDs stay on the device. */
export function formatClusterReportForPrompt(report: ClusterCompressionReport): string {
  const globalTagCounts = new Map<string, number>();
  const compactClusters = report.clusters.map((c) => {
    if (c.aiTags && c.aiTags.length > 0) {
      for (const entry of c.aiTags) {
        const match = entry.match(/^(.+?)\((\d+)\)$/);
        const tag = match ? match[1] : entry;
        const cnt = match ? Number(match[2]) : c.tabCount;
        globalTagCounts.set(tag, (globalTagCounts.get(tag) || 0) + cnt);
      }
    }
    return {
      id: c.id,
      label: redactSensitiveTextForAI(c.labelHint),
      count: c.tabCount,
      reason: c.cohesionReason,
      domains: c.domains.slice(0, 3),
      panels: c.sourcePanelNames.slice(0, 2),
      ...(c.sourcePanelNames.length > 2 ? { panelCount: c.sourcePanelNames.length } : {}),
      samples: c.sampleTitles.slice(0, 3).map((title) => redactSensitiveTextForAI(title)),
      ...(c.aiTags && c.aiTags.length > 0 ? { aiTags: c.aiTags } : {}),
    };
  });

  const aiTagDistribution = Array.from(globalTagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([tag, count]) => `${tag}(${count})`);

  // Precompute domains fragmented across 2+ panels so LLM spots split topics immediately
  const domainMap = new Map<
    string,
    { clusterIds: Set<string>; panels: Set<string>; tabCount: number }
  >();
  for (const c of report.clusters) {
    if (c.cohesionReason === "tail_misc") continue;
    for (const d of c.domains) {
      if (!d || d === "group" || d === "other") continue;
      const entry = domainMap.get(d) || {
        clusterIds: new Set<string>(),
        panels: new Set<string>(),
        tabCount: 0,
      };
      entry.clusterIds.add(c.id);
      c.sourcePanelNames.forEach((p) => entry.panels.add(p));
      entry.tabCount += c.tabCount;
      domainMap.set(d, entry);
    }
  }

  const crossPanelDomains = Array.from(domainMap.entries())
    .filter(([, v]) => v.panels.size >= 2 && v.clusterIds.size >= 2)
    .sort((a, b) => b[1].tabCount - a[1].tabCount)
    .slice(0, 8)
    .map(([domain, v]) => ({
      domain,
      tabCount: v.tabCount,
      clusterIds: Array.from(v.clusterIds),
      panels: Array.from(v.panels),
    }));

  const depthEntries = Object.entries(report.treeDepthDistribution || {});
  let maxDepth = 0;
  let deepTabCount = 0;
  for (const [lvlStr, count] of depthEntries) {
    const lvl = Number(lvlStr);
    if (!Number.isNaN(lvl)) {
      if (lvl > maxDepth) maxDepth = lvl;
      if (lvl >= 2) deepTabCount += count;
    }
  }

  return JSON.stringify(
    {
      overview: {
        totalTabs: report.totalTabs,
        nonExemptCount: report.nonExemptCount,
        exemptProtectedCount: report.exemptProtectedCount,
        clusterCount: report.clusters.length,
        compressionRatioPct: report.compressionRatio,
        maxTreeDepth: maxDepth,
        deepNestedTabs: deepTabCount,
      },
      panels: {
        activePanels: report.activePanels,
        emptyPanelNames: report.emptyPanelNames,
      },
      ...(crossPanelDomains.length > 0 ? { crossPanelDomains } : {}),
      ...(aiTagDistribution.length > 0 ? { aiTagDistribution } : {}),
      microClusters: compactClusters,
    },
    null,
    2
  );
}
