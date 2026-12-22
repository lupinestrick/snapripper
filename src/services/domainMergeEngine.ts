import { SideberyTab, TabTreeNode } from "@/types/sidebery";
import { isExemptUrl } from "@/utils/urlHelper";
import { createIdAllocator, collectIdsFromNodes } from "@/utils/idAllocator";
import { isUnsafeRegexPattern } from "./ruleValidation";

const MAX_CUSTOM_REGEX_CACHE_ENTRIES = 50;
const customRegexCache = new Map<string, RegExp | null>();

/** Compile (once) and cache the custom domain regex; unsafe/invalid patterns are rejected. */
function getCustomDomainRegex(pattern: string): RegExp | null {
  if (customRegexCache.has(pattern)) {
    const cached = customRegexCache.get(pattern) ?? null;
    customRegexCache.delete(pattern);
    customRegexCache.set(pattern, cached);
    return cached;
  }
  let compiled: RegExp | null = null;
  if (!isUnsafeRegexPattern(pattern)) {
    try {
      compiled = new RegExp(pattern, "i");
    } catch {
      compiled = null;
    }
  }
  while (customRegexCache.size >= MAX_CUSTOM_REGEX_CACHE_ENTRIES) {
    const oldest = customRegexCache.keys().next().value;
    if (oldest === undefined) break;
    customRegexCache.delete(oldest);
  }
  customRegexCache.set(pattern, compiled);
  return compiled;
}

export type DomainMatchMode = "full" | "suffix" | "keyword" | "custom";

export interface DomainMergeConfig {
  matchMode: DomainMatchMode;
  customPattern: string;
  minThreshold: number;
}

export const DEFAULT_DOMAIN_MERGE_CONFIG: DomainMergeConfig = {
  matchMode: "suffix",
  customPattern: "",
  minThreshold: 2,
};

/**
 * Common country-code second-level suffixes (public suffix list subset).
 * Keep this list explicit: unrecognized multi-level ccTLDs fall back to the
 * full hostname rather than merging unrelated sites under `co.xx`.
 */
const MULTI_PART_TLDS = new Set([
  "com.cn",
  "net.cn",
  "org.cn",
  "edu.cn",
  "gov.cn",
  "ac.cn",
  "co.jp",
  "ac.jp",
  "ne.jp",
  "go.jp",
  "or.jp",
  "co.uk",
  "org.uk",
  "me.uk",
  "ltd.uk",
  "plc.uk",
  "net.uk",
  "ac.uk",
  "gov.uk",
  "com.tw",
  "org.tw",
  "net.tw",
  "edu.tw",
  "gov.tw",
  "idv.tw",
  "com.hk",
  "org.hk",
  "net.hk",
  "edu.hk",
  "gov.hk",
  "idv.hk",
  "com.mo",
  "org.mo",
  "edu.mo",
  "gov.mo",
  "co.nz",
  "net.nz",
  "org.nz",
  "govt.nz",
  "ac.nz",
  "geek.nz",
  "gen.nz",
  "kiwi.nz",
  "school.nz",
  "co.kr",
  "ne.kr",
  "re.kr",
  "or.kr",
  "pe.kr",
  "go.kr",
  "ac.kr",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "asn.au",
  "id.au",
  "com.br",
  "net.br",
  "org.br",
  "edu.br",
  "gov.br",
  "art.br",
  "blog.br",
  "com.sg",
  "org.sg",
  "net.sg",
  "edu.sg",
  "gov.sg",
  "per.sg",
  "co.in",
  "net.in",
  "org.in",
  "firm.in",
  "gen.in",
  "ind.in",
  "ac.in",
  "edu.in",
  "gov.in",
  "res.in",
  "nic.in",
  "com.mx",
  "org.mx",
  "net.mx",
  "gob.mx",
  "edu.mx",
  "com.tr",
  "org.tr",
  "net.tr",
  "edu.tr",
  "gov.tr",
  "gen.tr",
  "biz.tr",
  "info.tr",
  "av.tr",
  "bbs.tr",
  "bel.tr",
  "k12.tr",
  "co.za",
  "org.za",
  "net.za",
  "gov.za",
  "ac.za",
  "edu.za",
  "web.za",
  "com.vn",
  "net.vn",
  "org.vn",
  "edu.vn",
  "gov.vn",
  "info.vn",
  "biz.vn",
  "co.id",
  "or.id",
  "ac.id",
  "go.id",
  "web.id",
  "my.id",
  "biz.id",
  "sch.id",
  "co.th",
  "or.th",
  "ac.th",
  "go.th",
  "in.th",
  "mi.th",
  "net.th",
  "com.ph",
  "org.ph",
  "net.ph",
  "edu.ph",
  "gov.ph",
  "com.my",
  "net.my",
  "org.my",
  "edu.my",
  "gov.my",
  "com.ar",
  "org.ar",
  "net.ar",
  "edu.ar",
  "gob.ar",
  "com.co",
  "org.co",
  "net.co",
  "edu.co",
  "gov.co",
  "com.pe",
  "org.pe",
  "net.pe",
  "edu.pe",
  "gob.pe",
  "com.uy",
  "org.uy",
  "net.uy",
  "edu.uy",
  "gub.uy",
  "com.ve",
  "org.ve",
  "net.ve",
  "edu.ve",
  "gob.ve",
  "com.ec",
  "org.ec",
  "net.ec",
  "edu.ec",
  "gob.ec",
  "com.gt",
  "org.gt",
  "net.gt",
  "edu.gt",
  "gob.gt",
  "com.cr",
  "co.cr",
  "or.cr",
  "ac.cr",
  "go.cr",
  "ed.cr",
  "com.pa",
  "org.pa",
  "net.pa",
  "edu.pa",
  "gob.pa",
  "com.do",
  "org.do",
  "net.do",
  "edu.do",
  "gob.do",
  "com.pr",
  "org.pr",
  "net.pr",
  "edu.pr",
  "gov.pr",
  "com.sv",
  "org.sv",
  "edu.sv",
  "gob.sv",
  "com.hn",
  "org.hn",
  "net.hn",
  "edu.hn",
  "gob.hn",
  "com.ni",
  "org.ni",
  "net.ni",
  "edu.ni",
  "gob.ni",
  "co.il",
  "org.il",
  "ac.il",
  "gov.il",
  "muni.il",
  "idf.il",
  "com.ua",
  "org.ua",
  "net.ua",
  "edu.ua",
  "gov.ua",
  "in.ua",
  "kiev.ua",
  "com.ru",
  "org.ru",
  "net.ru",
  "pp.ru",
  "com.pl",
  "org.pl",
  "net.pl",
  "edu.pl",
  "gov.pl",
  "info.pl",
  "biz.pl",
  "co.it",
  "com.es",
  "nom.es",
  "org.es",
  "gob.es",
  "edu.es",
  "com.fr",
  "asso.fr",
  "nom.fr",
  "prd.fr",
  "tm.fr",
  "co.at",
  "or.at",
  "ac.at",
  "gv.at",
  "com.pt",
  "org.pt",
  "edu.pt",
  "gov.pt",
  "com.eg",
  "org.eg",
  "net.eg",
  "edu.eg",
  "gov.eg",
  "com.sa",
  "org.sa",
  "net.sa",
  "edu.sa",
  "gov.sa",
  "com.ae",
  "org.ae",
  "net.ae",
  "ac.ae",
  "gov.ae",
  "co.ke",
  "or.ke",
  "ac.ke",
  "go.ke",
  "com.ng",
  "org.ng",
  "net.ng",
  "edu.ng",
  "gov.ng",
  "co.zw",
  "org.zw",
  "ac.zw",
  "co.bw",
  "co.tz",
  "co.ug",
  "co.ma",
  "org.ma",
  "net.ma",
  "gov.ma",
  "com.gh",
  "com.et",
  "com.pk",
  "org.pk",
  "net.pk",
  "edu.pk",
  "gov.pk",
  "com.bd",
  "org.bd",
  "net.bd",
  "edu.bd",
  "gov.bd",
  "com.lk",
  "org.lk",
  "net.lk",
  "edu.lk",
  "gov.lk",
  "com.np",
  "org.np",
  "com.mm",
  "com.kh",
  "com.la",
]);

/**
 * Well-known private suffixes where each subdomain belongs to a different
 * tenant (github.io, netlify.app, ...). Treated like a multi-part suffix so
 * `user.github.io` stays its own registrable domain.
 */
const PRIVATE_SUFFIXES = new Set([
  "github.io",
  "gitlab.io",
  "bitbucket.io",
  "pages.dev",
  "workers.dev",
  "netlify.app",
  "vercel.app",
  "herokuapp.com",
  "appspot.com",
  "blogspot.com",
  "firebaseapp.com",
  "web.app",
  "onrender.com",
  "fly.dev",
  "surge.sh",
  "neocities.org",
  "wordpress.com",
  "tumblr.com",
  "azurewebsites.net",
  "cloudfront.net",
  "amazonaws.com",
]);

interface ResolvedHostname {
  suffix: string;
  registrable: string;
  keywordRoot: string;
  /** True when the suffix is unknown and we keep the full hostname. */
  conservative: boolean;
}

function resolveHostname(hostname: string): ResolvedHostname {
  const parts = hostname.split(".").filter(Boolean);
  if (parts.length <= 1) {
    return {
      suffix: hostname,
      registrable: hostname,
      keywordRoot: parts[0] || hostname,
      conservative: false,
    };
  }
  if (parts.length === 2) {
    return {
      suffix: parts[1],
      registrable: hostname,
      keywordRoot: parts[0],
      conservative: false,
    };
  }

  const lastTwo = parts.slice(-2).join(".");
  const lastLabel = parts[parts.length - 1];
  const knownMultiPart = MULTI_PART_TLDS.has(lastTwo) || PRIVATE_SUFFIXES.has(lastTwo);

  if (!knownMultiPart && lastLabel.length === 2) {
    // Unknown multi-level ccTLD (e.g. a.unknown.zz): keeping the full hostname
    // is conservative and prevents unrelated hosts from collapsing into `xx.yy`.
    return {
      suffix: hostname,
      registrable: hostname,
      keywordRoot: hostname,
      conservative: true,
    };
  }

  const suffixLength = knownMultiPart ? 2 : 1;
  const suffix = knownMultiPart ? lastTwo : lastLabel;
  const registrable = parts.slice(-(suffixLength + 1)).join(".");
  const keywordRoot = parts[parts.length - (suffixLength + 1)] || parts[0];
  return {
    suffix,
    registrable,
    keywordRoot,
    conservative: false,
  };
}

export function extractDomainByMode(
  rawUrl: string,
  mode: DomainMatchMode,
  customPattern?: string
): string | null {
  if (!rawUrl) return null;
  if (isExemptUrl(rawUrl, false)) return null;

  try {
    const urlObj = new URL(rawUrl);
    const hostname = urlObj.hostname.toLowerCase().replace(/^www\./, "");
    if (!hostname) return null;

    if (mode === "full") {
      return hostname;
    }

    if (mode === "suffix") {
      return resolveHostname(hostname).registrable;
    }

    if (mode === "keyword") {
      const resolved = resolveHostname(hostname);
      if (resolved.conservative) return resolved.keywordRoot;
      const rootPart = resolved.keywordRoot;
      return rootPart ? rootPart.charAt(0).toUpperCase() + rootPart.slice(1) : hostname;
    }

    if (mode === "custom") {
      if (!customPattern || !customPattern.trim()) {
        return hostname;
      }
      const reg = getCustomDomainRegex(customPattern.trim());
      if (reg) {
        const match = rawUrl.match(reg);
        if (match) {
          return match[1] || match[0];
        }
      }
      return hostname;
    }

    return hostname;
  } catch {
    return null;
  }
}

export function applyDomainMergeToTreeNodes(
  nodes: TabTreeNode[],
  config: DomainMergeConfig,
  options: {
    exemptPinned?: boolean;
    exemptInternalPages?: boolean;
    preserveSubtrees?: boolean;
    treatExistingGroupsAsUnit?: boolean;
    extensionBaseUrl?: string;
  }
): {
  newNodes: TabTreeNode[];
  groupsCreated: number;
  mergedTabsCount: number;
} {
  const extensionBaseUrl = options.extensionBaseUrl || "moz-extension://sidebery-placeholder";
  const minThreshold = Math.max(1, config.minThreshold || 2);
  const allocateId = createIdAllocator(collectIdsFromNodes(nodes));

  // Group candidates by domain
  const domainBuckets = new Map<string, TabTreeNode[]>();
  const firstOccurrence = new Map<string, number>();
  // PFM(26): reuse each node's extracted domain key in the render pass.
  const domainKeyByNodeId = new Map<string | number, string>();

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    // Exempt pinned tabs
    if (options.exemptPinned && (node.isPinned || node.tab.pinned)) {
      continue;
    }

    // Exempt internal pages
    if (options.exemptInternalPages && isExemptUrl(node.tab.url, node.tab.pinned)) {
      continue;
    }

    // Treat existing groups as unit
    if (options.treatExistingGroupsAsUnit && node.isGroup) {
      continue;
    }

    const domainKey = extractDomainByMode(node.tab.url, config.matchMode, config.customPattern);
    if (!domainKey) continue;
    domainKeyByNodeId.set(node.id, domainKey);

    if (!domainBuckets.has(domainKey)) {
      domainBuckets.set(domainKey, []);
      firstOccurrence.set(domainKey, i);
    }
    domainBuckets.get(domainKey)!.push(node);
  }

  // Identify which domains meet the threshold
  const validDomains = new Set<string>();
  const clusteredNodeIds = new Set<string>();
  let mergedTabsCount = 0;

  for (const [domainKey, bucket] of domainBuckets.entries()) {
    if (bucket.length >= minThreshold) {
      validDomains.add(domainKey);
      mergedTabsCount += bucket.length;
      for (const n of bucket) {
        clusteredNodeIds.add(n.id);
      }
    }
  }

  if (validDomains.size === 0) {
    return { newNodes: nodes, groupsCreated: 0, mergedTabsCount: 0 };
  }

  // Build the new tree while preserving relative flow
  const resultNodes: TabTreeNode[] = [];
  const renderedGroups = new Set<string>();
  let groupsCreated = 0;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (!clusteredNodeIds.has(node.id)) {
      // Node was not clustered, keep in tree
      resultNodes.push(node);
      continue;
    }

    // Node was clustered, check if its group was already rendered
    const domainKey = domainKeyByNodeId.get(node.id);
    if (domainKey && validDomains.has(domainKey) && !renderedGroups.has(domainKey)) {
      renderedGroups.add(domainKey);
      groupsCreated += 1;

      const bucketNodes = domainBuckets.get(domainKey)!;
      const groupId = allocateId(
        `group_domain_${domainKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`
      );
      const groupTabUrl = `${extensionBaseUrl}/sidebery/group.html#${encodeURIComponent(domainKey)}`;

      const groupTab: SideberyTab = {
        id: groupId,
        panelId: bucketNodes[0]?.tab.panelId || "main",
        parentId: -1,
        lvl: 0,
        title: domainKey,
        url: groupTabUrl,
        folded: true,
        isGroup: true,
      };

      const groupNode: TabTreeNode = {
        id: groupId,
        tab: groupTab,
        depth: 0,
        children: bucketNodes.map((child) => ({
          ...child,
          depth: (child.depth || 0) + 1,
          tab: {
            ...child.tab,
            parentId: groupId,
            lvl: 1,
          },
        })),
        isGroup: true,
      };

      resultNodes.push(groupNode);
    }
  }

  return {
    newNodes: resultNodes,
    groupsCreated,
    mergedTabsCount,
  };
}
