import {
  normalizeClusterPolicy,
  type AITaggingConfig,
  type ArchitectCorrectionExample,
  type CategorySkeletonItem,
  type CategorySkeletonPreset,
  type ClusterCompressionReport,
  type ClusterPolicy,
  type ReorganizationScheme,
  type TabMicroCluster,
} from "@/types/ai";
import { nextSkeletonPresetName } from "./aiArchitectIntentAdapter";
import { normalizeTagVocabulary } from "./aiTaggingService";

/**
 * Portable, zero-privacy reorganization framework context pack (`snapripper-context`).
 * Captures only reusable structural knowledge — never tab titles, full URLs,
 * chat transcripts, or API credentials.
 */
export const ARCHITECT_CONTEXT_PACK_FORMAT = "snapripper-context";
export const ARCHITECT_CONTEXT_PACK_VERSION = 1;
export const ARCHITECT_CONTEXT_PACK_MAX_BYTES = 1_000_000;

const MAX_CATEGORIES = 16;
const MAX_PRIORS_PER_CATEGORY = 5;
const MAX_CORRECTIONS = 12;
const MAX_VOCAB_ITEMS = 120;
const IGNORED_DOMAINS = new Set(["other", "unknown", "group"]);

export interface ContextPackCategory extends CategorySkeletonItem {
  targetPanelName?: string;
}

export interface ContextPackPolicy {
  clusterPolicy?: ClusterPolicy;
  refineGoal?: "names" | "names-and-merges";
}

export interface ArchitectContextPack {
  format: typeof ARCHITECT_CONTEXT_PACK_FORMAT;
  version: typeof ARCHITECT_CONTEXT_PACK_VERSION;
  exportedAt: string;
  name: string;
  categories: ContextPackCategory[];
  corrections: ArchitectCorrectionExample[];
  vocabulary: string[];
  statusTags: string[];
  policy?: ContextPackPolicy;
}

export interface ContextPackSelection {
  categories: boolean;
  corrections: boolean;
  vocabulary: boolean;
  policy: boolean;
}

export interface ContextPackParseResult {
  ok: boolean;
  pack?: ArchitectContextPack;
  errors: string[];
  warnings: string[];
}

export interface ContextPackConfigSource {
  corrections?: ArchitectCorrectionExample[];
  taggingConfig?: Partial<AITaggingConfig>;
  clusterPolicy?: ClusterPolicy;
  refineGoal?: "names" | "names-and-merges";
}

function cleanUniqueList(items: unknown[] | undefined, limit: number, lower = false): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items || []) {
    const cleaned = String(raw || "").trim();
    if (!cleaned) continue;
    const key = lower ? cleaned.toLowerCase() : cleaned;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(lower ? key : cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function extractTopPriors(
  clusters: TabMicroCluster[],
  field: "domains" | "keywords",
  existing: string[] | undefined,
  limit: number
): string[] {
  const counts = new Map<string, number>();
  for (const raw of existing || []) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean || (field === "domains" && IGNORED_DOMAINS.has(clean))) continue;
    counts.set(clean, (counts.get(clean) || 0) + 100);
  }
  for (const c of clusters) {
    for (const raw of c[field] || []) {
      const clean = String(raw || "").trim().toLowerCase();
      if (!clean || (field === "domains" && IGNORED_DOMAINS.has(clean))) continue;
      counts.set(clean, (counts.get(clean) || 0) + Math.max(1, c.tabCount));
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([k]) => k);
}

function sanitizeCorrections(raw: ArchitectCorrectionExample[] | undefined): ArchitectCorrectionExample[] {
  const seen = new Set<string>();
  const result: ArchitectCorrectionExample[] = [];
  for (const item of raw || []) {
    const clusterLabel = String(item?.clusterLabel || "").trim();
    const targetCategory = String(item?.targetCategory || "").trim();
    if (!clusterLabel || !targetCategory) continue;
    const key = clusterLabel.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      clusterLabel,
      domains: cleanUniqueList(item.domains, 3, true),
      targetCategory,
      timestamp: typeof item.timestamp === "number" && Number.isFinite(item.timestamp) ? item.timestamp : Date.now(),
    });
    if (result.length >= MAX_CORRECTIONS) break;
  }
  return result;
}

function buildBaseMeta(name: string, config: ContextPackConfigSource) {
  const policy: ContextPackPolicy = {};
  if (config.clusterPolicy) policy.clusterPolicy = normalizeClusterPolicy(config.clusterPolicy);
  if (config.refineGoal === "names" || config.refineGoal === "names-and-merges") {
    policy.refineGoal = config.refineGoal;
  }
  return {
    format: ARCHITECT_CONTEXT_PACK_FORMAT as typeof ARCHITECT_CONTEXT_PACK_FORMAT,
    version: ARCHITECT_CONTEXT_PACK_VERSION as typeof ARCHITECT_CONTEXT_PACK_VERSION,
    exportedAt: new Date().toISOString(),
    name: name.trim() || "整理框架上下文",
    corrections: sanitizeCorrections(config.corrections),
    vocabulary: normalizeTagVocabulary(config.taggingConfig?.vocabulary || []).slice(0, MAX_VOCAB_ITEMS),
    statusTags: normalizeTagVocabulary(config.taggingConfig?.statusTags || []).slice(0, 20),
    ...(Object.keys(policy).length > 0 ? { policy } : {}),
  };
}

/** Build a zero-privacy context pack from a finalized AI Architect scheme + its cluster report. */
export function buildContextPackFromScheme(
  scheme: ReorganizationScheme,
  clusterReport: ClusterCompressionReport | undefined,
  config: ContextPackConfigSource
): ArchitectContextPack {
  const clusterById = new Map<string, TabMicroCluster>();
  for (const c of clusterReport?.clusters || []) {
    clusterById.set(c.id, c);
  }
  const excludedSet = new Set(scheme.excludedClusterIds || []);
  const categories: ContextPackCategory[] = [];
  const seenNames = new Set<string>();

  for (const cat of scheme.categories || []) {
    const name = String(cat?.name || "").trim();
    if (!name || seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());
    const linked = (cat.clusterIds || [])
      .filter((id) => !excludedSet.has(id))
      .map((id) => clusterById.get(id))
      .filter((c): c is TabMicroCluster => Boolean(c));
    const domains = extractTopPriors(linked, "domains", cat.matchDomains, MAX_PRIORS_PER_CATEGORY);
    const keywords = extractTopPriors(linked, "keywords", cat.matchKeywords, MAX_PRIORS_PER_CATEGORY);
    const description = String(cat.description || "").trim();
    const targetPanelName = String(cat.targetPanelName || "").trim();
    categories.push({
      name,
      ...(description ? { description } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(keywords.length > 0 ? { keywords } : {}),
      ...(targetPanelName ? { targetPanelName } : {}),
    });
    if (categories.length >= MAX_CATEGORIES) break;
  }

  return {
    ...buildBaseMeta(scheme.name || "整理框架上下文", config),
    categories,
  };
}

/** Build a zero-privacy context pack from current skeleton categories and settings. */
export function buildContextPackFromSettings(
  name: string,
  skeletonCategories: CategorySkeletonItem[],
  config: ContextPackConfigSource
): ArchitectContextPack {
  const seen = new Set<string>();
  const categories: ContextPackCategory[] = [];
  for (const c of skeletonCategories || []) {
    const catName = String(c?.name || "").trim();
    if (!catName || seen.has(catName.toLowerCase())) continue;
    seen.add(catName.toLowerCase());
    const description = String(c.description || "").trim();
    const domains = cleanUniqueList(c.domains, MAX_PRIORS_PER_CATEGORY, true);
    const keywords = cleanUniqueList(c.keywords, MAX_PRIORS_PER_CATEGORY, true);
    categories.push({
      name: catName,
      ...(description ? { description } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(keywords.length > 0 ? { keywords } : {}),
    });
    if (categories.length >= MAX_CATEGORIES) break;
  }
  return {
    ...buildBaseMeta(name || "整理框架上下文", config),
    categories,
  };
}

/** Render a context pack as portable Markdown suitable for pasting into external AI chats. */
export function formatContextPackAsMarkdown(pack: ArchitectContextPack): string {
  const lines: string[] = [
    `# ${pack.name}`,
    "",
    "> SnapRipper 框架上下文包（仅含分类结构与先验，不含任何具体标签页 URL、标题或 API 密钥）。",
    "> 后续整理新快照时，请优先沿用以下大类、域名/关键词先验和纠偏习惯。",
  ];

  if (pack.categories.length > 0) {
    lines.push("", "## 目标分类骨架", "");
    for (const c of pack.categories) {
      const parts: string[] = [];
      if (c.description) parts.push(c.description);
      if (c.targetPanelName) parts.push(`目标面板: ${c.targetPanelName}`);
      if (c.domains && c.domains.length > 0) parts.push(`常见域名: ${c.domains.join(", ")}`);
      if (c.keywords && c.keywords.length > 0) parts.push(`关键词: ${c.keywords.join(", ")}`);
      lines.push(parts.length > 0 ? `- **${c.name}** — ${parts.join("；")}` : `- **${c.name}**`);
    }
  }

  if (pack.corrections.length > 0) {
    lines.push("", "## 历史纠偏偏好", "");
    for (const ex of pack.corrections) {
      const domHint = ex.domains.length > 0 ? ` [${ex.domains.join(", ")}]` : "";
      lines.push(`- ${ex.clusterLabel}${domHint} → **${ex.targetCategory}**`);
    }
  }

  if (pack.vocabulary.length > 0 || pack.statusTags.length > 0) {
    lines.push("", "## 标签词表", "");
    if (pack.vocabulary.length > 0) lines.push(`- 主题标签：${pack.vocabulary.join("、")}`);
    if (pack.statusTags.length > 0) lines.push(`- 状态标签：${pack.statusTags.join("、")}`);
  }

  if (pack.policy?.clusterPolicy || pack.policy?.refineGoal) {
    lines.push("", "## 聚拢策略", "");
    if (pack.policy.refineGoal) {
      lines.push(`- AI 精炼目标：${pack.policy.refineGoal === "names" ? "仅命名" : "命名并建议合并"}`);
    }
    if (pack.policy.clusterPolicy) {
      const cp = pack.policy.clusterPolicy;
      lines.push(
        `- 最小簇规模：${cp.minClusterSize}，相似度阈值：${cp.simThreshold}，上限簇数：${cp.maxClusters}，路径分桶：${cp.pathBucketMode}`
      );
    }
  }

  return lines.join("\n").trim() + "\n";
}

/** Validate and normalize an untrusted JSON string into an ArchitectContextPack. */
export function parseContextPack(rawJson: string): ContextPackParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const text = String(rawJson || "");

  if (!text.trim()) {
    return { ok: false, errors: ["请粘贴或选择有效的 JSON 上下文包"], warnings };
  }
  const byteSize = new TextEncoder().encode(text).length;
  if (byteSize > ARCHITECT_CONTEXT_PACK_MAX_BYTES) {
    return { ok: false, errors: ["上下文包超过 1MB 上限，已拒绝读取"], warnings };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err: any) {
    return { ok: false, errors: [`JSON 解析失败：${err?.message || "格式无效"}`], warnings };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, errors: ["上下文包根节点必须是 JSON 对象"], warnings };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== ARCHITECT_CONTEXT_PACK_FORMAT) {
    errors.push(`无法识别的格式（期望 "${ARCHITECT_CONTEXT_PACK_FORMAT}"）`);
  }
  if (obj.version !== ARCHITECT_CONTEXT_PACK_VERSION) {
    warnings.push(`上下文包版本为 ${String(obj.version ?? "未知")}，已尝试兼容解析`);
  }
  if (errors.length > 0) return { ok: false, errors, warnings };

  const categories: ContextPackCategory[] = [];
  if (Array.isArray(obj.categories)) {
    const seen = new Set<string>();
    for (const raw of obj.categories) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const name = String(item.name || "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const description = typeof item.description === "string" ? item.description.trim() : "";
      const targetPanelName = typeof item.targetPanelName === "string" ? item.targetPanelName.trim() : "";
      const domains = Array.isArray(item.domains)
        ? cleanUniqueList(item.domains, MAX_PRIORS_PER_CATEGORY, true)
        : [];
      const keywords = Array.isArray(item.keywords)
        ? cleanUniqueList(item.keywords, MAX_PRIORS_PER_CATEGORY, true)
        : [];
      categories.push({
        name,
        ...(description ? { description } : {}),
        ...(domains.length > 0 ? { domains } : {}),
        ...(keywords.length > 0 ? { keywords } : {}),
        ...(targetPanelName ? { targetPanelName } : {}),
      });
      if (categories.length >= MAX_CATEGORIES) break;
    }
  } else if (obj.categories !== undefined) {
    warnings.push("categories 字段不是数组，已忽略");
  }

  const corrections = Array.isArray(obj.corrections)
    ? sanitizeCorrections(obj.corrections as ArchitectCorrectionExample[])
    : [];
  const vocabulary = Array.isArray(obj.vocabulary)
    ? normalizeTagVocabulary(obj.vocabulary.map((v) => String(v || ""))).slice(0, MAX_VOCAB_ITEMS)
    : [];
  const statusTags = Array.isArray(obj.statusTags)
    ? normalizeTagVocabulary(obj.statusTags.map((v) => String(v || ""))).slice(0, 20)
    : [];

  let policy: ContextPackPolicy | undefined;
  if (obj.policy && typeof obj.policy === "object" && !Array.isArray(obj.policy)) {
    const rawPolicy = obj.policy as Record<string, unknown>;
    const nextPolicy: ContextPackPolicy = {};
    if (rawPolicy.clusterPolicy && typeof rawPolicy.clusterPolicy === "object") {
      nextPolicy.clusterPolicy = normalizeClusterPolicy(rawPolicy.clusterPolicy as Partial<ClusterPolicy>);
    }
    if (rawPolicy.refineGoal === "names" || rawPolicy.refineGoal === "names-and-merges") {
      nextPolicy.refineGoal = rawPolicy.refineGoal;
    }
    if (Object.keys(nextPolicy).length > 0) policy = nextPolicy;
  }

  if (
    categories.length === 0 &&
    corrections.length === 0 &&
    vocabulary.length === 0 &&
    statusTags.length === 0 &&
    !policy
  ) {
    return { ok: false, errors: ["上下文包内没有任何可导入的框架数据"], warnings };
  }

  const pack: ArchitectContextPack = {
    format: ARCHITECT_CONTEXT_PACK_FORMAT,
    version: ARCHITECT_CONTEXT_PACK_VERSION,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : new Date().toISOString(),
    name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "导入的上下文框架",
    categories,
    corrections,
    vocabulary,
    statusTags,
    ...(policy ? { policy } : {}),
  };

  return { ok: true, pack, errors: [], warnings };
}

/** Non-destructively merge selected sections of a context pack into store patches. */
export function applyContextPack(
  pack: ArchitectContextPack,
  selection: ContextPackSelection,
  current: {
    skeletonPresets: CategorySkeletonPreset[];
    corrections: ArchitectCorrectionExample[];
    vocabulary: string[];
    statusTags: string[];
  }
): {
  uiPatch: {
    aiArchitectSkeletonPresets?: CategorySkeletonPreset[];
    aiArchitectActiveSkeletonId?: string;
    aiArchitectSkeletonDraft?: undefined;
    aiArchitectCorrections?: ArchitectCorrectionExample[];
    clusterPolicy?: ClusterPolicy;
    refineGoal?: "names" | "names-and-merges";
  };
  taggingPatch: {
    vocabulary?: string[];
    statusTags?: string[];
  };
  appliedSummary: string[];
} {
  const uiPatch: {
    aiArchitectSkeletonPresets?: CategorySkeletonPreset[];
    aiArchitectActiveSkeletonId?: string;
    aiArchitectSkeletonDraft?: undefined;
    aiArchitectCorrections?: ArchitectCorrectionExample[];
    clusterPolicy?: ClusterPolicy;
    refineGoal?: "names" | "names-and-merges";
  } = {};
  const taggingPatch: { vocabulary?: string[]; statusTags?: string[] } = {};
  const appliedSummary: string[] = [];

  if (selection.categories && pack.categories.length > 0) {
    const presetName = pack.name || nextSkeletonPresetName(current.skeletonPresets);
    const id =
      globalThis.crypto?.randomUUID?.() ||
      `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const newPreset: CategorySkeletonPreset = {
      id: `skel_${id}`,
      name: presetName,
      categories: pack.categories.map(({ targetPanelName: _tp, ...rest }) => rest),
    };
    uiPatch.aiArchitectSkeletonPresets = [...current.skeletonPresets, newPreset];
    uiPatch.aiArchitectActiveSkeletonId = newPreset.id;
    // Clear draft override so activeSkeletonPreset.categories (including domains/keywords) takes effect cleanly.
    uiPatch.aiArchitectSkeletonDraft = undefined;
    appliedSummary.push(`骨架「${presetName}」（${pack.categories.length} 类）`);
  }

  if (selection.corrections && pack.corrections.length > 0) {
    const seen = new Set<string>();
    const merged: ArchitectCorrectionExample[] = [];
    for (const item of [...pack.corrections, ...current.corrections]) {
      const key = item.clusterLabel.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= MAX_CORRECTIONS) break;
    }
    uiPatch.aiArchitectCorrections = merged;
    appliedSummary.push(`纠偏 ${pack.corrections.length} 条`);
  }

  if (selection.vocabulary && (pack.vocabulary.length > 0 || pack.statusTags.length > 0)) {
    if (pack.vocabulary.length > 0) {
      taggingPatch.vocabulary = normalizeTagVocabulary([
        ...current.vocabulary,
        ...pack.vocabulary,
      ]).slice(0, MAX_VOCAB_ITEMS);
    }
    if (pack.statusTags.length > 0) {
      taggingPatch.statusTags = normalizeTagVocabulary([
        ...current.statusTags,
        ...pack.statusTags,
      ]).slice(0, 20);
    }
    appliedSummary.push(`词表 ${pack.vocabulary.length + pack.statusTags.length} 项`);
  }

  if (selection.policy && pack.policy) {
    if (pack.policy.clusterPolicy) uiPatch.clusterPolicy = pack.policy.clusterPolicy;
    if (pack.policy.refineGoal) uiPatch.refineGoal = pack.policy.refineGoal;
    appliedSummary.push("聚拢策略");
  }

  return { uiPatch, taggingPatch, appliedSummary };
}
