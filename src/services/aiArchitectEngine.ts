import { extractAndParseJSON } from "./aiService";
import { SideberySnapshot, SideberyTab, SideberyPanel, TabTreeNode } from "@/types/sidebery";
import {
  AIConfig,
  AIProcessedCache,
  ClusterCompressionReport,
  ClusterGranularity,
  ClusterPolicy,
  ReorganizationScheme,
  ReorganizationCategory,
  TabMicroCluster,
  ArchitectDirectionChip,
  ArchitectCorrectionExample,
  ArchitectGrillOption,
  ArchitectGrillQuestion,
  ArchitectGrillRound,
  CategorySkeletonItem,
  SchemeOutline,
  SchemeOutlineCategory,
  AIMergeReport,
  AIMergeReportItem,
  AIMergeCategorySummary,
} from "@/types/ai";
import { extractDomain, isExemptUrl } from "@/utils/urlHelper";
import { isTabEligibleForRules, type RuleEligibilityOptions } from "./ruleEngine";
import {
  AIChatTurn,
  AICallOptions,
  sendAIConversationRequest,
  repairJSONString,
} from "./aiService";
import {
  DEFAULT_AI_ARCHITECT_PROMPT,
  DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT,
  DEFAULT_ARCHITECT_OUTLINE_PROMPT,
  DEFAULT_ARCHITECT_REFINEMENT_PROMPT,
} from "@/constants/aiPrompts";
import {
  reorganizeTreeIntoCategories,
  reorganizeTabsIntoPanels,
  isSyntheticHeaderTab,
  pruneEmptyGroups,
} from "./treeOperations";
import { buildTabTree, flattenTabTree, isGroupTab } from "./snapshotParser";
import { redactSensitiveTextForAI } from "@/utils/urlHelper";
import {
  clusterSnapshotTabs,
  formatClusterReportForPrompt,
} from "./tabClusterEngine";
import { formatSchemeQualityForArchitect, scoreScheme } from "./schemeQuality";
import { type ArchitectRuleSignals, formatRuleSignalsForPrompt } from "./aiArchitectRuleAdapter";
import {
  formatCategorySkeletonForPrompt,
  formatCorrectionExamplesForPrompt,
  formatOutlineForPrompt,
} from "./aiArchitectIntentAdapter";

const CATEGORY_PALETTE = [
  "#3b82f6",
  "#ec4899",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#06b6d4",
  "#6366f1",
  "#f97316",
];

/**
 * 诊断快照元数据与微簇聚类摘要，生成供 AI 架构师理解的零盲区高维摘要
 */
export function generateSnapshotDiagnosticSummary(
  tabs: SideberyTab[],
  panels?: Record<string, SideberyPanel>,
  granularity: ClusterGranularity = "balanced",
  policy?: Partial<ClusterPolicy>
): string {
  const report = clusterSnapshotTabs(tabs, panels, granularity, undefined, policy);
  return formatClusterReportForPrompt(report);
}

function tryParseSchemesCandidate(rawJson: string): ReorganizationScheme[] | undefined {
  const attempt = (input: string): ReorganizationScheme[] | undefined => {
    const parsed = JSON.parse(input);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return normalizeSchemes(parsed);
    }
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.schemes) && parsed.schemes.length > 0) {
        return normalizeSchemes(parsed.schemes);
      }
      if (Array.isArray(parsed.data) && parsed.data.length > 0) {
        return normalizeSchemes(parsed.data);
      }
      if (Array.isArray(parsed.categories) && parsed.categories.length > 0) {
        return normalizeSchemes([parsed]);
      }
    }
    return undefined;
  };

  try {
    return attempt(rawJson);
  } catch {
    try {
      return attempt(repairJSONString(rawJson));
    } catch {
      return undefined;
    }
  }
}

export function extractSchemesFromAIResponse(rawResponse: string): {
  schemes?: ReorganizationScheme[];
  cleanedText: string;
} {
  // Strip <think>...</think> reasoning blocks (DeepSeek-R1 / Qwen-QwQ / Gemini Thinking)
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const fenceMatches = Array.from(
    withoutThink.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)
  );

  let schemes: ReorganizationScheme[] | undefined;
  let matchedRawBlock: string | null = null;

  // Prefer the last valid JSON code fence (prompt requires JSON block at the end)
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    const candidate = fenceMatches[i][1]?.trim();
    if (!candidate) continue;
    const parsed = tryParseSchemesCandidate(candidate);
    if (parsed) {
      schemes = parsed;
      matchedRawBlock = fenceMatches[i][0];
      break;
    }
  }

  if (!schemes) {
    const fallbackMatch =
      withoutThink.match(/(\[\s*\{[\s\S]*\}\s*\])/) ||
      withoutThink.match(/(\{\s*"schemes"\s*:[\s\S]*\})/);
    if (fallbackMatch?.[1]) {
      schemes = tryParseSchemesCandidate(fallbackMatch[1]);
      if (schemes) matchedRawBlock = fallbackMatch[1];
    }
  }

  const cleanedText = matchedRawBlock
    ? withoutThink.replace(matchedRawBlock, "").trim()
    : withoutThink.replace(/```(?:json)?\s*\[\s*\{[\s\S]*?\}\s*\]\s*```/g, "").trim();

  return { schemes, cleanedText };
}

export const DEFAULT_ARCHITECT_DIRECTION_CHIPS: ArchitectDirectionChip[] = [
  {
    id: "cleanup",
    label: "保守整理",
    description: "保留边界整理散页",
    prompt: "请以「保守整理」为方向：保留已有面板、原生组和父子树，只对有明确主题证据的散页建组；不推断使用频率，不默认归档或清理，证据不足时保持原位。",
  },
  {
    id: "reorg",
    label: "主题重组",
    description: "依据真实主题设计分类",
    prompt: "请以「主题重组」为方向：依据输入中的具体主题与项目设计分类，不套用固定领域模板；默认尊重现有面板边界，只有用户明确授权时才跨面板迁移。",
  },
  {
    id: "incremental",
    label: "增量收纳",
    description: "保留有序面板仅收杂项",
    prompt: "请以「增量收纳」为方向：尽量尊重并沿用快照中已有的高聚合面板名称，仅把有明确主题证据的散页归入贴切的现有分类；证据不足可暂不分配，不为覆盖率强行收纳。",
  },
  {
    id: "rules",
    label: "规则优先",
    description: "重复域名提炼规则候选",
    prompt: "请以「规则优先」为方向：仅依据输入中真实重复的域名与路径提出规则候选，不编造站点；保留已有面板边界，不因同域名自动跨面板合并。",
  },
];

export const ARCHITECT_DIAGNOSIS_PROMPT = DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT;

export function extractDiagnosisChipsFromResponse(rawResponse: string): {
  chips: ArchitectDirectionChip[];
  cleanedText: string;
} {
  const withoutThink = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fencedMatch = withoutThink.match(/```(?:json)?\s*(\[\s*\{[\s\S]*?\}\s*\])\s*```/);
  const candidateJson = fencedMatch?.[1] || withoutThink.match(/(\[\s*\{[\s\S]*\}\s*\])/)?.[1];

  let chips: ArchitectDirectionChip[] = [];
  if (candidateJson) {
    try {
      const parsed = JSON.parse(candidateJson);
      if (Array.isArray(parsed)) {
        chips = parsed
          .filter((item) => item && typeof item.label === "string" && typeof item.prompt === "string")
          .slice(0, 5)
          .map((item, idx) => ({
            id: String(item.id || `chip_${idx + 1}`),
            label: item.label.trim(),
            description: typeof item.description === "string" ? item.description.trim() : undefined,
            prompt: item.prompt.trim(),
          }));
      }
    } catch {
      try {
        const repaired = JSON.parse(repairJSONString(candidateJson));
        if (Array.isArray(repaired)) {
          chips = repaired
            .filter((item) => item && typeof item.label === "string" && typeof item.prompt === "string")
            .slice(0, 5)
            .map((item, idx) => ({
              id: String(item.id || `chip_${idx + 1}`),
              label: item.label.trim(),
              description: typeof item.description === "string" ? item.description.trim() : undefined,
              prompt: item.prompt.trim(),
            }));
        }
      } catch {
        // fallback below
      }
    }
  }

  const cleanedText = withoutThink
    .replace(/```(?:json)?\s*\[\s*\{[\s\S]*?\}\s*\]\s*```/g, "")
    .trim();

  return {
    chips: chips.length > 0 ? chips : DEFAULT_ARCHITECT_DIRECTION_CHIPS,
    cleanedText: cleanedText || "已完成快照摘要诊断，请选择一个整理方向继续生成重构方案：",
  };
}

/**
 * Option A + B 混合：基于本地聚类报告生成极简快照画像与动态策略提示（0 Token 预处理）
 */
export function buildContextAwarePromptHints(report: ClusterCompressionReport): string {
  const hints: string[] = [];
  const panelCount = report.activePanels.length;
  const totalTabs = report.nonExemptCount;
  const tailTabs = report.clusters
    .filter((c) => c.cohesionReason === "tail_misc")
    .reduce((sum, c) => sum + c.tabCount, 0);

  hints.push(`快照事实: ${panelCount} 个有内容面板、${totalTabs} 个非豁免标签；数量本身不代表结构混乱或使用频率。`);
  hints.push("边界提示: 默认保留已有面板、原生组和父子树；同域名不自动跨面板合并，跨面板迁移需用户明确授权。");
  if (totalTabs > 0 && tailTabs / totalTabs >= 0.25) {
    hints.push("长尾提示: tail_misc 占比较高，仅表示主题证据不足；可依据明确主题提议细分，否则保持未分配，不推断低价值或清理意愿。");
  }
  const taggedClusterCount = report.clusters.filter((c) => c.aiTags && c.aiTags.length > 0).length;
  if (taggedClusterCount > 0) {
    hints.push(`AI标签信号: ${taggedClusterCount} 个微簇附带 aiTags，仅作候选主题线索，不据此确认待读、已读、待归档等用户状态。`);
  }
  return hints.join("\n");
}

/**
 * Option C 混合：基于方案结构与聚类报告生成 0 Token 预判微调方向芯片（优先使用 AI 附带建议）
 */
export function buildSchemeFollowUpChips(
  scheme: ReorganizationScheme,
  report?: ClusterCompressionReport
): { label: string; prompt: string }[] {
  const aiChips = (scheme as ReorganizationScheme & { followUpChips?: string[] }).followUpChips;
  if (Array.isArray(aiChips) && aiChips.length > 0) {
    return aiChips.slice(0, 4).map((text) => ({ label: text, prompt: text }));
  }

  const chips: { label: string; prompt: string }[] = [];
  if (report) {
    const assignedIds = new Set(scheme.categories.flatMap((c) => c.clusterIds || []));
    const excludedIds = new Set(scheme.excludedClusterIds || []);
    const excludedTabIds = new Set(scheme.excludedTabIds || []);
    const hasUnassigned = report.clusters.some((c) =>
      !assignedIds.has(c.id) && !excludedIds.has(c.id) && c.tabIds.some((id) => !excludedTabIds.has(id))
    );
    if (hasUnassigned) {
      chips.push({
        label: "归并剩余未分配微簇",
        prompt: "请检查当前方案中未分配的微簇，只在主题证据充分时归入贴切的现有分类；证据不足继续未分配，保留用户的排除状态。",
      });
    }
  }

  if (scheme.categories.length >= 6) {
    chips.push({
      label: "检查可合并的分类",
      prompt: "请检查是否有主题相近且可合并的分类；仅在证据支持时合并，保留有效细分，不为凑分类数量而修改。",
    });
  }

  const largestCat = [...scheme.categories].sort(
    (a, b) => (b.clusterIds?.length || 0) - (a.clusterIds?.length || 0)
  )[0];
  if (largestCat && (largestCat.clusterIds?.length || 0) >= 5) {
    chips.push({
      label: `拆分「${largestCat.name.slice(0, 10)}」`,
      prompt: `请将「${largestCat.name}」按有证据支持的子主题评估拆分；没有明显边界则保持原样。`,
    });
  }

  if (chips.length < 3) {
    chips.push({
      label: "改为保守折叠（少跨面板）",
      prompt: "请在不打乱原面板结构的前提下，仅在各面板内部做建组折叠。",
    });
  }

  return chips.slice(0, 4);
}

export interface SplitClusterResultItem {
  cluster: TabMicroCluster;
  targetCategory: string;
}

export function buildClusterSplitPrompt(
  cluster: TabMicroCluster,
  tabs: { id: string | number; title: string; url: string; aiTags?: string[] }[],
  existingCategoryNames?: string[],
  targetCategoryNames?: string[]
): string {
  const mergedTargets = Array.from(
    new Set([...(targetCategoryNames || []), ...(existingCategoryNames || [])].map((s) => s.trim()).filter(Boolean))
  );
  const skeletonHint =
    targetCategoryNames && targetCategoryNames.length > 0
      ? `\n用户目标分类骨架（优先匹配）：${targetCategoryNames.join("、")}`
      : "";
  return `你是浏览器标签页微簇拆分专家。请将用户给出的单个微簇内的标签页按有证据支持的主题边界拆分；2 到 5 个子簇仅为软偏好。无法可靠拆分或无需改动时返回 []，保持原簇。
现有分类参考：${mergedTargets.join("、") || "无"}${skeletonHint}
待拆分微簇：${redactSensitiveTextForAI(cluster.labelHint)}（共 ${tabs.length} 个标签页）
要求：
1. 每个标签页 ID 必须原样来自输入，且每个 ID 只能出现一次；无法确认主题的标签可不分配，由系统保留为未分类。
2. targetCategory 优先复用目标分类骨架与「现有分类参考」中最贴切的名称，若都不合适可起有证据支持的新分类名；证据不足使用“未分类”，不可默认塞入首个分类。
3. 仅输出一个合法的 \`\`\`json [ ... ] \`\`\` 数组，格式如下：
[
  { "labelHint": "子簇名称", "targetCategory": "目标分类名", "tabIds": ["id1", "id2"] }
]`;
}

/**
 * Option B：展开单个微簇内的全部标签页，交由 AI 按标题与域名语义重新拆分为多个子簇
 */
export async function splitClusterWithAI(
  config: AIConfig,
  cluster: TabMicroCluster,
  tabs: { id: string; title: string; url: string; panelId?: string; aiTags?: string[] }[],
  existingCategoryNames: string[],
  options?: AICallOptions & { targetCategoryNames?: string[] }
): Promise<SplitClusterResultItem[]> {
  const tabLines = tabs.map((t) => {
    let domainAndPath = "";
    try {
      const parsed = new URL(t.url);
      const host = parsed.hostname.replace(/^www\./, "");
      const segs = parsed.pathname.split("/").filter(Boolean).slice(0, 2);
      const q = parsed.searchParams.get("q") || parsed.searchParams.get("search_query") || parsed.searchParams.get("wd");
      domainAndPath = segs.length > 0 ? `${host}/${segs.join("/")}` : host;
      if (q) domainAndPath += `?q=${redactSensitiveTextForAI(q.slice(0, 24))}`;
    } catch {
      domainAndPath = "";
    }
    const tagHint = t.aiTags && t.aiTags.length > 0 ? ` [标签:${t.aiTags.slice(0, 3).join(",")}]` : "";
    return `- [${t.id}] (${domainAndPath})${tagHint} ${redactSensitiveTextForAI((t.title || "").slice(0, 80))}`;
  });

  const systemPrompt = buildClusterSplitPrompt(
    cluster,
    tabs,
    existingCategoryNames,
    options?.targetCategoryNames
  );

  const userPrompt = `待拆分微簇：${redactSensitiveTextForAI(cluster.labelHint)}（共 ${tabs.length} 个标签页）\n${tabLines.join("\n")}`;
  const raw = await sendAIConversationRequest(
    config,
    systemPrompt,
    [{ role: "user", content: userPrompt }],
    options
  );

  const parsed = extractAndParseJSON(raw);
  const items: any[] = Array.isArray(parsed) ? parsed : [];
  if (items.length === 0) return [];
  const validTabIds = new Set(tabs.map((t) => String(t.id)));
  const tabMap = new Map(tabs.map((t) => [String(t.id), t]));
  const assigned = new Set<string>();
  const results: SplitClusterResultItem[] = [];

  const { members: _sourceMembers, ...parentMetadata } = cluster;
  const panelNames = new Map(cluster.sourcePanelIds.map((p,i) => [p, cluster.sourcePanelNames[i] || p]));
  const panelsOf = (subset: typeof tabs) => {
    const ids = subset.every(t => t.panelId) ? [...new Set(subset.map(t => t.panelId!))] : cluster.sourcePanelIds;
    return { sourcePanelIds: ids, sourcePanelNames: ids.map(id => panelNames.get(id) || id) };
  };
  items.forEach((item, idx) => {
    const rawIds: string[] = Array.isArray(item?.tabIds) ? item.tabIds.map(String) : [];
    const uniqueIds = Array.from(new Set(rawIds)).filter((id) => validTabIds.has(id) && !assigned.has(id));
    if (uniqueIds.length === 0) return;
    uniqueIds.forEach((id) => assigned.add(id));

    const subTabs = uniqueIds.map((id) => tabMap.get(id)!).filter(Boolean);
    const domains = Array.from(
      new Set(
        subTabs
          .map((t) => {
            try {
              return new URL(t.url).hostname.replace(/^www\./, "");
            } catch {
              return "";
            }
          })
          .filter(Boolean)
      )
    );

    results.push({
      targetCategory: String(item?.targetCategory || "未分类").trim() || "未分类",
      cluster: {
        ...parentMetadata,
        ...panelsOf(subTabs),
        cohesionReason: "semantic_topic",
        keywords: [], aiTags: undefined,
        id: `${cluster.id}_s${results.length + 1}`,
        labelHint: String(item?.labelHint || `${cluster.labelHint} (${idx + 1})`).trim(),
        tabIds: uniqueIds,
        tabCount: uniqueIds.length,
        domains,
        sampleTitles: subTabs.slice(0, 4).map((t) => t.title || t.url),
      },
    });
  });

  if (results.length === 0) return [];

  // 兜底：确保未分配的标签页保留，但不强制归入现有分类
  const remainingIds = tabs.map((t) => String(t.id)).filter((id) => !assigned.has(id));
  if (remainingIds.length > 0) {
    const remTabs = remainingIds.map((id) => tabMap.get(id)!).filter(Boolean);
    results.push({
      targetCategory: "未分类",
      cluster: {
        ...parentMetadata,
        ...panelsOf(remTabs),
        domains: [...new Set(remTabs.map(t => extractDomain(t.url)).filter(Boolean))],
        cohesionReason: "tail_misc",
        keywords: [], aiTags: undefined,
        id: `${cluster.id}_s${results.length + 1}`,
        labelHint: `${cluster.labelHint} · 其余`,
        tabIds: remainingIds,
        tabCount: remainingIds.length,
        sampleTitles: remTabs.slice(0, 4).map((t) => t.title || t.url),
      },
    });
  }

  return results;
}

export function extractOutlineFromResponse(rawResponse: string): {
  outline?: SchemeOutline;
  cleanedText: string;
  parseFailed?: boolean;
} {
  let cleanedText = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  let parsed: any;
  let parseFailed = false;
  try {
    parsed = extractAndParseJSON(rawResponse);
  } catch {
    parseFailed = true;
  }
  const rawList: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.categories)
      ? parsed.categories
      : [];

  const categories: SchemeOutlineCategory[] = rawList
    .map((item) => ({
      name: String(item?.name || "").trim(),
      description: item?.description ? String(item.description).trim() : undefined,
      expectedThemes: Array.isArray(item?.expectedThemes)
        ? item.expectedThemes.map((t: unknown) => String(t || "").trim()).filter(Boolean).slice(0, 6)
        : [],
    }))
    .filter((c) => c.name.length > 0);

  if (categories.length === 0) {
    return { cleanedText, parseFailed };
  }

  cleanedText = cleanedText.replace(/```(?:json)?[\s\S]*?```/gi, "").trim();
  return {
    outline: {
      categories,
      notes: parsed && !Array.isArray(parsed) && parsed.notes ? String(parsed.notes).trim() : undefined,
    },
    cleanedText,
    parseFailed: false,
  };
}

export const MAX_ARCHITECT_GRILL_ROUNDS = 3;

export function formatGrillHistoryContent(text: string, grillRound?: ArchitectGrillRound): string {
  if (!grillRound) return text;
  if (grillRound.done) {
    return grillRound.summary ? `${text}\n[已达成共识] ${grillRound.summary}` : text;
  }
  const qLines = (grillRound.questions || []).map(
    (q) => `- ${q.id}（${q.title}）：${q.question} [候选：${q.options.map((o) => o.label).join(" / ")}]`
  );
  return qLines.length > 0
    ? `${text}\n[第 ${grillRound.round} 轮已提问]\n${qLines.join("\n")}`
    : text;
}

/**
 * 第一阶段轻量大纲生成 / 基于现有大纲的对话式修订
 */
export async function sendArchitectOutlineRequest(
  config: AIConfig,
  contextData: ClusterCompressionReport,
  userPrompt: string,
  options?: AICallOptions & {
    categorySkeleton?: CategorySkeletonItem[];
    correctionExamples?: ArchitectCorrectionExample[];
    ruleSignals?: ArchitectRuleSignals;
    categoryBudget?: "auto" | "compact" | "detailed";
    previousOutline?: SchemeOutline;
    history?: AIChatTurn[];
    customSystemPrompt?: string;
  }
): Promise<{ text: string; outline?: SchemeOutline; reasoning?: string }> {
  const clusterDigest = formatClusterReportForPrompt(contextData);
  const skeletonSection = formatCategorySkeletonForPrompt(options?.categorySkeleton) || "";
  const correctionSection = formatCorrectionExamplesForPrompt(options?.correctionExamples) || "";
  const ruleSection = formatRuleSignalsForPrompt(options?.ruleSignals) || "";
  const previousOutlineSection = options?.previousOutline?.categories?.length
    ? `\n\n【当前待修订的分类大纲 (JSON) — 请在此大纲基础上按用户要求增删改合并，保留用户未要求改动的大类】:\n${JSON.stringify(options.previousOutline, null, 2)}`
    : "";
  const budgetHint =
    options?.categoryBudget === "compact"
      ? "大类数量偏好：精简（约 4~6 类）。"
      : options?.categoryBudget === "detailed"
        ? "大类数量偏好：细致（约 7~12 类）。"
        : "";

  const taskInstruction = options?.previousOutline?.categories?.length
    ? "请严格基于【当前待修订的分类大纲】执行用户提出的调整要求（拆分类、合并类、改名、增删或调整边界），输出修订后的**完整**分类大纲，暂不输出 clusterIds 映射。"
    : "请先根据微簇摘要和用户意图规划轻量分类大纲，暂不输出 clusterIds 映射。";

  const baseOutlinePrompt = options?.customSystemPrompt?.trim()
    ? options.customSystemPrompt.trim()
    : DEFAULT_ARCHITECT_OUTLINE_PROMPT;
  const systemPrompt = `${baseOutlinePrompt}\n\n${taskInstruction}${budgetHint ? `\n${budgetHint}` : ""}${skeletonSection}${correctionSection}${ruleSection}${previousOutlineSection}

【当前 Sidebery 快照微簇聚类摘要 (JSON)】:
${clusterDigest}`;

  const turns: AIChatTurn[] =
    options?.history && options.history.length > 0
      ? options.history
      : [{ role: "user", content: userPrompt || "请先给出分类大纲建议。" }];

  let capturedReasoning = "";
  const rawResponse = await sendAIConversationRequest(
    config,
    systemPrompt,
    turns,
    {
      ...options,
      onReasoning: (r) => {
        capturedReasoning = r;
        options?.onReasoning?.(r);
      },
    }
  );
  const { outline, cleanedText, parseFailed } = extractOutlineFromResponse(rawResponse);
  return {
    text:
      cleanedText ||
      (parseFailed
        ? "AI 回复未能解析为有效的大纲 JSON，请重试或调整提示后重试。"
        : options?.previousOutline
          ? "已按你的要求更新分类大纲，请确认或继续调整："
          : "已生成分类大纲，请确认或调整后映射全量微簇："),
    outline,
    reasoning: capturedReasoning || undefined,
  };
}

export function extractGrillRoundFromResponse(
  rawResponse: string,
  fallbackRound = 1
): {
  grillRound: ArchitectGrillRound;
  cleanedText: string;
  parseFailed?: boolean;
} {
  let cleanedText = rawResponse.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  let parsed: any;
  let parseFailed = false;
  try {
    parsed = extractAndParseJSON(rawResponse);
  } catch {
    parseFailed = true;
  }

  const normalizeOptions = (rawOpts: any[], qId: string): ArchitectGrillOption[] => {
    if (!Array.isArray(rawOpts)) return [];
    return rawOpts
      .filter((o) => o && (typeof o.label === "string" || typeof o.answerText === "string"))
      .slice(0, 6)
      .map((o, idx) => {
        const label = String(o.label || o.answerText || `选项 ${idx + 1}`).trim();
        const answerText = String(o.answerText || `${qId}: ${label}`).trim();
        return {
          id: String(o.id || `${qId}_opt_${idx + 1}`),
          label,
          answerText,
          ...(o.isRecommended ? { isRecommended: true } : {}),
        };
      });
  };

  let questions: ArchitectGrillQuestion[] = [];
  let done = false;
  let round = fallbackRound;
  let summary: string | undefined;
  let suggestedSkeleton: CategorySkeletonItem[] | undefined;

  if (parsed && !Array.isArray(parsed) && typeof parsed === "object") {
    round = typeof parsed.round === "number" && parsed.round > 0 ? parsed.round : fallbackRound;
    done = Boolean(parsed.done);
    summary = typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : undefined;
    if (Array.isArray(parsed.questions)) {
      questions = parsed.questions
        .filter((q: any) => q && typeof q.question === "string")
        .slice(0, 4)
        .map((q: any, idx: number) => {
          const id = String(q.id || `Q${idx + 1}`).trim();
          const options = normalizeOptions(q.options, id);
          return {
            id,
            title: String(q.title || id).trim(),
            question: String(q.question).trim(),
            options:
              options.length > 0
                ? options
                : [
                    { id: `${id}_yes`, label: "是（推荐）", answerText: `${id}: 是`, isRecommended: true },
                    { id: `${id}_no`, label: "否", answerText: `${id}: 否` },
                  ],
          };
        });
    }
    if (Array.isArray(parsed.suggestedSkeleton)) {
      const skel = parsed.suggestedSkeleton
        .filter((c: any) => c && typeof c.name === "string" && c.name.trim())
        .map((c: any) => ({
          name: String(c.name).trim(),
          ...(c.description ? { description: String(c.description).trim() } : {}),
        }));
      if (skel.length > 0) suggestedSkeleton = skel;
    }
  } else if (Array.isArray(parsed)) {
    // Graceful fallback if a custom prompt still emits flat direction chips
    const opts = parsed
      .filter((c) => c && typeof c.label === "string")
      .slice(0, 4)
      .map((c, idx) => ({
        id: String(c.id || `dir_${idx + 1}`),
        label: String(c.label).trim(),
        answerText: String(c.prompt || c.label).trim(),
        ...(idx === 0 ? { isRecommended: true } : {}),
      }));
    if (opts.length > 0) {
      questions = [
        {
          id: "Q1",
          title: "整理方向",
          question: "请选择本轮整理方向偏好：",
          options: opts,
        },
      ];
    }
  }

  if (questions.length === 0 && !done && !summary) {
    done = true;
  }

  cleanedText = cleanedText.replace(/```(?:json)?[\s\S]*?```/gi, "").trim();
  return {
    grillRound: {
      round,
      done,
      ...(summary ? { summary } : {}),
      questions,
      ...(suggestedSkeleton ? { suggestedSkeleton } : {}),
    },
    cleanedText,
    parseFailed,
  };
}

/**
 * 多轮 grill-with-docs 诊断与反问：按轮次提出前沿问题，收敛后输出共识摘要
 */
export async function sendArchitectDiagnosisRequest(
  config: AIConfig,
  contextData: ClusterCompressionReport,
  options?: AICallOptions & {
    customSystemPrompt?: string;
    preferredDirection?: ArchitectDirectionChip;
    ruleSignals?: ArchitectRuleSignals;
    categorySkeleton?: CategorySkeletonItem[];
    history?: AIChatTurn[];
    round?: number;
  }
): Promise<{ text: string; chips: ArchitectDirectionChip[]; grillRound: ArchitectGrillRound }> {
  const clusterDigest = formatClusterReportForPrompt(contextData);
  const contextHints = buildContextAwarePromptHints(contextData);
  const ruleSection = formatRuleSignalsForPrompt(options?.ruleSignals) || "";
  const skeletonSection = formatCategorySkeletonForPrompt(options?.categorySkeleton) || "";
  const currentRound = options?.round ?? 1;
  const panelCount = new Set(
    contextData.clusters.flatMap((c) => c.sourcePanelIds || [])
  ).size;
  const tailCount = contextData.clusters.filter((c) => c.cohesionReason === "tail_misc").length;
  const multiTabCount = contextData.clusters.filter((c) => c.tabCount >= 2 && c.cohesionReason !== "tail_misc").length;
  const roundDirective =
    currentRound >= MAX_ARCHITECT_GRILL_ROUNDS
      ? `\n\n【本轮轮次要求（第 ${currentRound} 轮 · 收敛轮）】:\n已到达推荐轮次上限。本轮请**务必收敛**：将 \`done\` 设为 \`true\`、\`questions\` 设为 \`[]\`，在 \`summary\` 中简明总结已对齐的所有决策共识，并给出可落地的 \`suggestedSkeleton\`。`
      : currentRound >= 2
        ? `\n\n【本轮轮次要求（第 ${currentRound} 轮）】:\n请先检查历史回答是否已足以规划大纲；若关键边界基本对齐，直接将 \`done\` 设为 \`true\` 并给出 \`summary\` 与 \`suggestedSkeleton\`；若仍需追问，最多再提 1~2 个**未问过**的高影响问题。`
        : `\n\n【本轮轮次要求（第 1 轮 · 前沿提问）】:\n当前快照共 ${contextData.clusters.length} 个微簇（有效多页簇 ${multiTabCount} 个、跨面板涉及 ${panelCount} 个面板、长尾散页簇 ${tailCount} 个）。请**务必提出 2~3 个互不重复的关键问题（Q1、Q2、Q3）**，不要只问 1 题，且问题中引用真实簇或统计。`;

  const basePrompt = options?.customSystemPrompt?.trim() || DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT;
  const fullSystemPrompt = `${basePrompt}\n\n【动态策略提示】:\n${contextHints}${skeletonSection}${ruleSection}${roundDirective}\n\n【当前 Sidebery 快照微簇聚类摘要 (JSON)】:\n${clusterDigest}`;
  const pref = options?.preferredDirection;
  const defaultFirstMsg = pref
    ? `我倾向按「${pref.label}」${pref.description ? `（${pref.description}）` : ""}方向整理。请先做结构诊断，并用第 1 轮问题帮我对齐关键边界。`
    : "请先对当前快照做结构诊断，并用第 1 轮前沿问题和我对齐分类预期。";

  const turns: AIChatTurn[] =
    options?.history && options.history.length > 0
      ? options.history
      : [{ role: "user", content: defaultFirstMsg }];

  const rawResponse = await sendAIConversationRequest(
    config,
    fullSystemPrompt,
    turns,
    options
  );
  const { grillRound, cleanedText, parseFailed } = extractGrillRoundFromResponse(
    rawResponse,
    options?.round ?? 1
  );
  return {
    text:
      cleanedText ||
      (parseFailed
        ? "AI 回复未能解析为有效的诊断 JSON，请重试。"
        : grillRound.done
          ? grillRound.summary || "边界已对齐，可以开始生成方案。"
          : "请确认以下问题："),
    chips: [],
    grillRound,
  };
}

/**
 * 构建用于多轮微调的完整方案状态（还原被剥离 JSON 后的当前方案状态）
 */
export function buildSchemeStateDigest(
  schemes: ReorganizationScheme[],
  clusterReport?: ClusterCompressionReport,
  qualityOptions?: { topicTagsByTab?: Record<string, string[]> }
): string {
  const allClusterIds = new Set(clusterReport?.clusters.map((c) => c.id) || []);

  const schemeStates = schemes.map((s) => {
    const assigned = new Set<string>();
    const categories = s.categories.map((c) => {
      const cids = c.clusterIds || [];
      cids.forEach((id) => assigned.add(id));
      return {
        ...c,
        clusterIds: cids,
      };
    });
    const excluded = s.excludedClusterIds || [];
    excluded.forEach((id) => assigned.add(id));
    const excludedTabIds = (s.excludedTabIds || []).map(String);
    const excludedTabs = new Set(excludedTabIds);
    for (const cluster of clusterReport?.clusters || []) {
      if (cluster.tabIds.length > 0 && cluster.tabIds.every((id) => excludedTabs.has(id))) {
        assigned.add(cluster.id);
      }
    }
    const unassignedClusterIds = Array.from(allClusterIds).filter((id) => !assigned.has(id));
    const qualitySummary = clusterReport
      ? formatSchemeQualityForArchitect(scoreScheme(s, clusterReport, qualityOptions))
      : undefined;

    return {
      ...s,
      targetMode: s.targetMode || "tree",
      categories,
      ...(excluded.length > 0 ? { excludedClusterIds: excluded } : {}),
      ...(excludedTabIds.length > 0 ? { excludedTabIds } : {}),
      ...(unassignedClusterIds.length > 0 ? { unassignedClusterIds } : {}),
      ...(qualitySummary ? { qualitySummary } : {}),
    };
  });

  return JSON.stringify(schemeStates, null, 2);
}

export interface ArchitectChatOptions extends AICallOptions {
  mode?: "architect" | "refine";
  activeSchemes?: ReorganizationScheme[];
  customRefinementPrompt?: string;
  categoryBudget?: "auto" | "compact" | "detailed";
  topicTagsByTab?: Record<string, string[]>;
  ruleSignals?: ArchitectRuleSignals;
  categorySkeleton?: CategorySkeletonItem[];
  correctionExamples?: ArchitectCorrectionExample[];
  confirmedOutline?: SchemeOutline;
}

/**
 * 与 AI 智能架构师进行原生多轮对话交互：发送全量微簇摘要、当前完整方案状态（微调模式）与历史消息
 */
export async function sendArchitectChatRequest(
  config: AIConfig,
  messages: { role: "user" | "assistant" | "system"; content: string }[],
  contextData?: ClusterCompressionReport | string,
  customSystemPrompt?: string,
  options?: ArchitectChatOptions
): Promise<{ text: string; schemes?: ReorganizationScheme[]; reasoning?: string }> {
  const isRefine = options?.mode === "refine" && (options.activeSchemes?.length || 0) > 0;
  const baseSystemPrompt = isRefine
    ? options?.customRefinementPrompt?.trim() || DEFAULT_ARCHITECT_REFINEMENT_PROMPT
    : customSystemPrompt?.trim() || DEFAULT_AI_ARCHITECT_PROMPT;

  const clusterDigest =
    typeof contextData === "string"
      ? contextData
      : contextData
        ? formatClusterReportForPrompt(contextData)
        : undefined;

  const stateSection =
    isRefine && options?.activeSchemes
      ? `\n\n【当前方案完整状态 (JSON)】:\n${buildSchemeStateDigest(
          options.activeSchemes,
          typeof contextData === "object" ? contextData : undefined,
          { topicTagsByTab: options.topicTagsByTab }
        )}`
      : "";

  const ruleSection = formatRuleSignalsForPrompt(options?.ruleSignals) || "";
  const skeletonSection = formatCategorySkeletonForPrompt(options?.categorySkeleton) || "";
  const correctionSection = formatCorrectionExamplesForPrompt(options?.correctionExamples) || "";
  const outlineSection = formatOutlineForPrompt(options?.confirmedOutline) || "";

  const budgetInstruction = isRefine
    ? ""
    : options?.categoryBudget === "compact"
      ? "\n\n【分类数量偏好】: 精简大类，4~6 类仅为软偏好；以真实主题与已有边界为准，不为凑数合并，不强制覆盖证据不足的标签。"
      : options?.categoryBudget === "detailed"
        ? "\n\n【分类数量偏好】: 细致拆分，7~12 类仅为软偏好；仅在主题证据支持时细分，小快照可以更少，不为凑数拆分类。"
        : "";

  const intentSections = `${skeletonSection}${outlineSection}${correctionSection}${ruleSection}`;
  const fullSystemPrompt = clusterDigest
    ? `${baseSystemPrompt}${budgetInstruction}${intentSections}${stateSection}\n\n【当前 Sidebery 快照全量微簇聚类摘要 (JSON)】:\n${clusterDigest}`
    : `${baseSystemPrompt}${budgetInstruction}${intentSections}${stateSection}`;

  const turns: AIChatTurn[] = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  let capturedReasoning = "";
  const rawResponse = await sendAIConversationRequest(config, fullSystemPrompt, turns, {
    ...options,
    onReasoning: (r) => {
      capturedReasoning = r;
      options?.onReasoning?.(r);
    },
  });
  const { schemes, cleanedText } = extractSchemesFromAIResponse(rawResponse);

  return {
    text: cleanedText || "已完成微簇架构生成，请查看下方方案或微调微簇后预览 DIFF：",
    schemes,
    reasoning: capturedReasoning || undefined,
  };
}

/**
 * 校验并规范化重构方案对象（同时支持 clusterIds 映射与规则匹配字段）
 */
export function normalizeSchemes(rawList: any[]): ReorganizationScheme[] {
  return rawList.map((item, idx) => {
    const id = item.id || `scheme_${idx + 1}`;
    const name = String(item.name || `重构方案 ${idx + 1}`).trim();
    const strategy = String(item.strategy || "微簇聚合重构").trim();
    const tags = Array.isArray(item.tags) ? item.tags.map(String) : [];
    const pros = Array.isArray(item.pros) ? item.pros.map(String) : [];
    const cons = Array.isArray(item.cons) ? item.cons.map(String) : [];
    const excludedClusterIds = Array.isArray(item.excludedClusterIds)
      ? item.excludedClusterIds.map((c: any) => String(c).trim()).filter(Boolean)
      : [];
    const excludedTabIds: string[] = Array.isArray(item.excludedTabIds)
      ? Array.from(
          new Set<string>(
            item.excludedTabIds.map((id: any) => String(id).trim()).filter(Boolean)
          )
        )
      : [];

    const categories: ReorganizationCategory[] = Array.isArray(item.categories)
      ? item.categories.map((c: any, cIdx: number) => ({
          name: String(c.name || `分组 ${cIdx + 1}`).trim(),
          description: c.description ? String(c.description).trim() : undefined,
          clusterIds: Array.isArray(c.clusterIds)
            ? Array.from(new Set(c.clusterIds.map((cid: any) => String(cid).trim()).filter(Boolean)))
            : [],
          matchDomains: Array.isArray(c.matchDomains)
            ? c.matchDomains.map((d: any) => String(d).trim().toLowerCase()).filter(Boolean)
            : [],
          matchKeywords: Array.isArray(c.matchKeywords)
            ? c.matchKeywords.map((k: any) => String(k).trim()).filter(Boolean)
            : [],
          targetPanelName: c.targetPanelName ? String(c.targetPanelName).trim() : undefined,
          targetPanelId: c.targetPanelId ? String(c.targetPanelId).trim() : undefined,
          color: c.color || CATEGORY_PALETTE[cIdx % CATEGORY_PALETTE.length],
          createGroup: c.createGroup ?? true,
          estimatedCount: typeof c.estimatedCount === "number" && Number.isFinite(c.estimatedCount) && c.estimatedCount >= 0
            ? c.estimatedCount
            : undefined,
        }))
      : [];

    return {
      id,
      name,
      strategy,
      tags,
      categories,
      excludedClusterIds,
      excludedTabIds,
      granularity: item.granularity,
      pros,
      cons,
      targetMode: item.targetMode === "panel" ? "panel" : "tree",
    };
  });
}

/**
 * 实时计算方案在当前微簇报告下的覆盖率与各分组标签数（0 Token 前端即时计算）
 */
export function computeSchemeCoverage(
  scheme: ReorganizationScheme,
  clusterReport?: ClusterCompressionReport | null
): {
  coveredTabs: number;
  totalNonExemptTabs: number;
  coveragePct: number;
  coveredClusterIds: string[];
  categoryTabCounts: Record<string, number>;
} {
  if (!clusterReport) {
    return {
      coveredTabs: 0,
      totalNonExemptTabs: 0,
      coveragePct: 0,
      coveredClusterIds: [],
      categoryTabCounts: {},
    };
  }

  const clusterById = new Map<string, TabMicroCluster>();
  for (const c of clusterReport.clusters) {
    clusterById.set(c.id, c);
  }

  const excluded = new Set(scheme.excludedClusterIds || []);
  const excludedTabs = new Set((scheme.excludedTabIds || []).map(String));
  const seenTabIds = new Set<string>();
  const coveredClusterIds: string[] = [];
  const categoryTabCounts: Record<string, number> = {};

  for (const cat of scheme.categories) {
    let catCount = 0;
    for (const cid of cat.clusterIds || []) {
      if (excluded.has(cid)) continue;
      const clu = clusterById.get(cid);
      if (!clu) continue;
      coveredClusterIds.push(cid);
      for (const tid of clu.tabIds) {
        const key = String(tid);
        if (excludedTabs.has(key)) continue;
        if (!seenTabIds.has(key)) {
          seenTabIds.add(key);
          catCount++;
        }
      }
    }
    categoryTabCounts[cat.name] = catCount;
  }

  const totalNonExemptTabs = clusterReport.nonExemptCount;
  const coveredTabs = seenTabIds.size;
  const coveragePct =
    totalNonExemptTabs > 0 ? Math.round((coveredTabs / totalNonExemptTabs) * 100) : 0;

  return {
    coveredTabs,
    totalNonExemptTabs,
    coveragePct,
    coveredClusterIds: Array.from(new Set(coveredClusterIds)),
    categoryTabCounts,
  };
}

/**
 * 将指定重构方案 (ReorganizationScheme) 编译应用到快照，生成 AIProcessedCache
 * 优先按 Option B 的 clusterIds 精确映射全部标签，再对未覆盖标签启用域名/关键词规则兜底
 */
export function applySchemeToSnapshot(
  rawSnapshot: SideberySnapshot,
  scheme: ReorganizationScheme,
  options?: {
    crossPanelMerge?: boolean;
    createGroupTabs?: boolean;
    targetMode?: "tree" | "panel";
    clusterReport?: ClusterCompressionReport;
    tabTags?: Record<string, string[]>;
    autoCleanEmptyGroups?: boolean;
    exemptPinned?: boolean;
    exemptInternalPages?: boolean;
  }
): AIProcessedCache {
  const primaryWinId = Object.keys(rawSnapshot.windows)[0] || "1";
  const tabs = rawSnapshot.windows[primaryWinId]?.tabs || [];
  const lockedPanels = new Set(options?.clusterReport?.excludedPanelIds);
  const eligibility: RuleEligibilityOptions = {
    exemptPinned: options?.exemptPinned ?? true,
    exemptInternalPages: options?.exemptInternalPages ?? true,
  };
  const nonExemptTabs = tabs.filter(
    (t) => isTabEligibleForRules(t, eligibility) && !lockedPanels.has(t.panelId || "main")
  );

  const targetMode = options?.targetMode || scheme.targetMode || "tree";
  const crossPanelMerge = options?.crossPanelMerge ?? true;
  const createGroupTab = options?.createGroupTabs ?? true;
  const extensionBaseUrl = rawSnapshot.extensionBaseUrl || "moz-extension://sidebery-placeholder";

  const classificationMap = new Map<string, string>();
  const categoriesDef = scheme.categories.map((c, i) => ({
    id: `cat_${i}_${Date.now()}`,
    name: c.name,
    panelName: c.targetPanelName || c.name,
    color: c.color || CATEGORY_PALETTE[i % CATEGORY_PALETTE.length],
  }));

  // Per-category overrides for the tree path (panel target / color / group).
  const panelIdByName = new Map(
    Object.values(rawSnapshot.panels || {}).map((p) => [p.name, p.id])
  );
  const categoryMeta = new Map<
    string,
    { targetPanelId?: string; color?: string; createGroup?: boolean }
  >();
  scheme.categories.forEach((c, i) => {
    categoryMeta.set(c.name, {
      targetPanelId:
        c.targetPanelId ||
        (c.targetPanelName ? panelIdByName.get(c.targetPanelName) : undefined),
      color: categoriesDef[i]?.color || c.color,
      createGroup: c.createGroup,
    });
  });

  // 1. 构建微簇查找表（支持传入或按同粒度即时重建）
  const hasClusterIds = scheme.categories.some((c) => (c.clusterIds?.length || 0) > 0);
  const report =
    options?.clusterReport ||
    (hasClusterIds
      ? clusterSnapshotTabs(
          tabs,
          rawSnapshot.panels,
          scheme.granularity || "balanced",
          options?.tabTags,
          undefined,
          eligibility
        )
      : undefined);

  const clusterById = new Map<string, TabMicroCluster>();
  if (report) {
    for (const c of report.clusters) {
      clusterById.set(c.id, c);
    }
  }

  const excludedClusterIds = new Set(scheme.excludedClusterIds || []);
  const excludedTabIds = new Set<string>();
  for (const exCid of excludedClusterIds) {
    const clu = clusterById.get(exCid);
    if (clu) {
      clu.tabIds.forEach((tid) => excludedTabIds.add(String(tid)));
    }
  }
  // 用户单独移出微簇的标签同样保留原位，且不参与 Pass A / Pass B 归类
  for (const tabId of scheme.excludedTabIds || []) {
    excludedTabIds.add(String(tabId));
  }

  // Excluded tabs and every tab in a locked panel must stay exactly in place;
  // reorganizeTreeIntoCategories must not push them into an "uncategorized" group.
  const preserveTabIds = new Set<string>(excludedTabIds);
  for (const t of tabs) {
    if (lockedPanels.has(t.panelId || "main")) {
      preserveTabIds.add(String(t.id));
    }
  }

  // Pass A: Option B 微簇精准映射（记录来自 tail_misc 的标签，允许 Pass B 二次打捞）
  const tailMiscTabKeys = new Set<string>();
  for (const cat of scheme.categories) {
    for (const cid of cat.clusterIds || []) {
      if (excludedClusterIds.has(cid)) continue;
      const cluster = clusterById.get(cid);
      if (!cluster) continue;
      const isTail = cluster.cohesionReason === "tail_misc";
      const lockedMembers = new Set(cluster.members?.filter(c => c.cohesionReason === "group_subtree" || c.cohesionReason === "tree_subtree").flatMap(c => c.tabIds));
      for (const tabId of cluster.tabIds) {
        const key = String(tabId);
        if (excludedTabIds.has(key)) continue;
        if (!classificationMap.has(key)) {
          classificationMap.set(key, cat.name);
          if (isTail && !lockedMembers.has(key)) tailMiscTabKeys.add(key);
        }
      }
    }
  }

  // Pass B: 规则匹配兜底 & 从 tail_misc 长尾簇中按域名/关键词精准打捞
  for (const tab of nonExemptTabs) {
    const tabKey = String(tab.id);
    if (excludedTabIds.has(tabKey)) continue;
    const isFromTail = tailMiscTabKeys.has(tabKey);
    if (classificationMap.has(tabKey) && !isFromTail) continue;

    const domain = extractDomain(tab.url).toLowerCase();
    const titleLower = (tab.title || "").toLowerCase();
    const urlLower = (tab.url || "").toLowerCase();

    let matchedCategoryName: string | null = null;
    for (const cat of scheme.categories) {
      if (cat.matchDomains && cat.matchDomains.length > 0) {
        const domainHit = cat.matchDomains.some(
          (d) => domain === d || domain.endsWith(`.${d}`) || d.endsWith(`.${domain}`)
        );
        if (domainHit) {
          matchedCategoryName = cat.name;
          break;
        }
      }

      if (cat.matchKeywords && cat.matchKeywords.length > 0) {
        const kwHit = cat.matchKeywords.some(
          (k) => titleLower.includes(k.toLowerCase()) || urlLower.includes(k.toLowerCase())
        );
        if (kwHit) {
          matchedCategoryName = cat.name;
          break;
        }
      }
    }

    if (matchedCategoryName) {
      classificationMap.set(tabKey, matchedCategoryName);
    }
  }

  // 构建重组快照
  let processedSnapshot: SideberySnapshot;
  let processedTree: TabTreeNode[];

  if (targetMode === "panel") {
    const { tabs: updatedTabs, panels: updatedPanels } = reorganizeTabsIntoPanels(
      tabs,
      classificationMap,
      categoriesDef,
      rawSnapshot.panels || {}
    );
    processedSnapshot = {
      ...rawSnapshot,
      panels: updatedPanels,
      windows: {
        ...rawSnapshot.windows,
        [primaryWinId]: { tabs: updatedTabs },
      },
    };
    processedTree = buildTabTree(updatedTabs);
  } else {
    processedTree = reorganizeTreeIntoCategories(
      buildTabTree(tabs),
      classificationMap,
      categoriesDef.map((c) => c.name),
      {
        crossPanelMerge,
        createGroupTab,
        extensionBaseUrl,
        preserveTabIds,
        categoryMeta,
      }
    );
    const updatedTabs = flattenTabTree(processedTree);
    processedSnapshot = {
      ...rawSnapshot,
      windows: {
        ...rawSnapshot.windows,
        [primaryWinId]: { tabs: updatedTabs },
      },
    };
  }

  if (options?.autoCleanEmptyGroups) {
    const pruned = pruneEmptyGroups(buildTabTree(processedSnapshot.windows[primaryWinId].tabs)).newNodes;
    processedSnapshot = {
      ...processedSnapshot,
      windows: {
        ...processedSnapshot.windows,
        [primaryWinId]: { tabs: flattenTabTree(pruned) },
      },
    };
  }

  const categoryCounts: Record<string, number> = {};
  for (const c of scheme.categories) {
    categoryCounts[c.name] = 0;
  }
  for (const catName of classificationMap.values()) {
    categoryCounts[catName] = (categoryCounts[catName] || 0) + 1;
  }

  const total = tabs.length;
  // Exempt tabs (pinned / internal / locked panels) and synthetic group headers
  // never enter classificationMap, so coverage must be measured against eligible tabs only.
  const eligibleTabIds = new Set(nonExemptTabs.map((tab) => String(tab.id)));
  const categorizedCount = Array.from(classificationMap.keys()).filter((id) =>
    eligibleTabIds.has(id)
  ).length;
  const eligibleCount = eligibleTabIds.size;
  const headerCount = tabs.filter((tab) => isGroupTab(tab)).length;
  const exemptCount = Math.max(0, total - eligibleCount - headerCount);
  const uncategorizedCount = Math.max(0, eligibleCount - categorizedCount);

  return {
    originalSnapshot: rawSnapshot,
    processedSnapshot,
    timestamp: Date.now(),
    categoryNames: scheme.categories.map((c) => c.name),
    classificationMap: Object.fromEntries(classificationMap),
    summary: {
      total,
      eligibleCount,
      exemptCount,
      headerCount,
      categorizedCount,
      uncategorizedCount,
      categoryCounts,
    },
    targetMode,
    // Keep the exclusion/protection metadata so switching target mode in the
    // diff modal can re-derive the preview without moving excluded/locked tabs.
    excludedTabIds: Array.from(preserveTabIds),
    excludedPanelIds: Array.from(lockedPanels),
    categoryMeta: Object.fromEntries(categoryMeta),
  };
}

function isClusterCompressionReport(
  val: Record<string, SideberyPanel> | ClusterCompressionReport | undefined
): val is ClusterCompressionReport {
  return Boolean(
    val &&
      typeof val === "object" &&
      Array.isArray((val as ClusterCompressionReport).clusters) &&
      typeof (val as ClusterCompressionReport).nonExemptCount === "number"
  );
}

/**
 * Option B 动态离线/即时架构方案生成器：
 * 完全依据当前快照的真实微簇聚类结果生成 3 套互补架构选项（零硬编码站点）
 */
export function getFallbackSchemes(
  tabs: SideberyTab[],
  panelsOrReport?: Record<string, SideberyPanel> | ClusterCompressionReport,
  granularity: ClusterGranularity = "balanced",
  eligibility?: RuleEligibilityOptions
): ReorganizationScheme[] {
  const report: ClusterCompressionReport = isClusterCompressionReport(panelsOrReport)
    ? panelsOrReport
    : clusterSnapshotTabs(tabs, panelsOrReport, granularity, undefined, undefined, eligibility);

  const clusters = report.clusters;
  if (clusters.length === 0) {
    return [
      {
        id: "scheme_empty",
        name: "方案 A：基础默认归类",
        strategy: "当前快照暂无可聚类的非豁免标签页",
        tags: ["空快照"],
        granularity: report.granularity,
        categories: [],
        pros: ["保持现有结构"],
        cons: [],
      },
    ];
  }

  // 1. 方案 A：高频微簇主题聚合架构（前若干大簇独立成组，长尾归集）
  const topClusters = clusters.filter((c) => c.cohesionReason !== "tail_misc").slice(0, 6);
  const topClusterIdSet = new Set(topClusters.map((c) => c.id));
  const remainingClusters = clusters.filter((c) => !topClusterIdSet.has(c.id));

  const schemeACategories: ReorganizationCategory[] = topClusters.map((c, idx) => ({
    name: `📌 ${c.labelHint}`,
    description: `包含 ${c.tabCount} 个标签 (${c.domains.slice(0, 2).join(", ")})`,
    clusterIds: [c.id],
    matchDomains: c.domains.slice(0, 3),
    matchKeywords: c.keywords.slice(0, 3),
    color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
    createGroup: c.tabCount >= 2,
  }));

  if (remainingClusters.length > 0) {
    schemeACategories.push({
      name: "🗂️ 其他未单独成类的微簇",
      description: `汇总主题证据不足或尚未单独成类的 ${remainingClusters.length} 个微簇，集中查看后再决定去向`,
      clusterIds: remainingClusters.map((c) => c.id),
      matchDomains: [],
      matchKeywords: [],
      color: "#64748b",
      createGroup: true,
    });
  }

  // 2. 方案 B：来源面板与跨面板收敛架构（按主来源面板整理 + 多面板聚合）
  const byPanel = new Map<string, TabMicroCluster[]>();
  for (const c of clusters) {
    const pName = c.sourcePanelNames[0] || "主面板";
    if (!byPanel.has(pName)) byPanel.set(pName, []);
    byPanel.get(pName)!.push(c);
  }

  const schemeBCategories: ReorganizationCategory[] = Array.from(byPanel.entries()).map(
    ([panelName, groupClusters], idx) => ({
      name: `🧭 ${panelName} · 专题簇`,
      description: `收敛原本隶属「${panelName}」的 ${groupClusters.length} 个核心微簇`,
      clusterIds: groupClusters.map((c) => c.id),
      matchDomains: Array.from(new Set(groupClusters.flatMap((c) => c.domains))).slice(0, 4),
      matchKeywords: [],
      targetPanelName: panelName,
      color: CATEGORY_PALETTE[(idx + 2) % CATEGORY_PALETTE.length],
      createGroup: true,
    })
  );

  // 3. 方案 C：原生折叠组极简收拢架构（按聚类生成动机：折叠组/子树 vs 域名专题 vs 长尾收口）
  const subtreeClusters = clusters.filter(
    (c) => c.cohesionReason === "group_subtree" || c.cohesionReason === "tree_subtree"
  );
  const topicClusters = clusters.filter(
    (c) => c.cohesionReason === "domain_path" || c.cohesionReason === "semantic_topic"
  );
  const tailClusters = clusters.filter((c) => c.cohesionReason === "tail_misc");

  const schemeCCategories: ReorganizationCategory[] = [];
  if (subtreeClusters.length > 0) {
    schemeCCategories.push({
      name: "🌲 原生树与既有折叠组",
      description: "完整保留原有的层级子树与折叠上下文",
      clusterIds: subtreeClusters.map((c) => c.id),
      matchDomains: [],
      matchKeywords: [],
      color: "#10b981",
      createGroup: true,
    });
  }
  if (topicClusters.length > 0) {
    const mid = Math.ceil(topicClusters.length / 2);
    const primaryTopics = topicClusters.slice(0, mid);
    const secondaryTopics = topicClusters.slice(mid);

    schemeCCategories.push({
      name: "📁 [折叠] 核心站点与主题组",
      description: `收纳 ${primaryTopics.length} 个主要域名/主题簇`,
      clusterIds: primaryTopics.map((c) => c.id),
      matchDomains: Array.from(new Set(primaryTopics.flatMap((c) => c.domains))).slice(0, 5),
      matchKeywords: [],
      color: "#3b82f6",
      createGroup: true,
    });

    if (secondaryTopics.length > 0) {
      schemeCCategories.push({
        name: "📁 [折叠] 专题扩展与语义组",
        description: `收纳其余 ${secondaryTopics.length} 个细分主题与跨站专题簇`,
        clusterIds: secondaryTopics.map((c) => c.id),
        matchDomains: Array.from(new Set(secondaryTopics.flatMap((c) => c.domains))).slice(0, 5),
        matchKeywords: [],
        color: "#8b5cf6",
        createGroup: true,
      });
    }
  }
  if (tailClusters.length > 0) {
    schemeCCategories.push({
      name: "📥 [折叠] 主题待确认散页",
      description: "主题证据不足或未归入其他分类的散页，集中查看后再决定去向",
      clusterIds: tailClusters.map((c) => c.id),
      matchDomains: [],
      matchKeywords: [],
      color: "#f59e0b",
      createGroup: true,
    });
  }

  return [
    {
      id: "scheme_cluster_topics",
      name: "方案 A：微簇主题聚合架构",
      strategy: `基于本地预聚类压缩出的 ${clusters.length} 个微簇（100% 覆盖 ${report.nonExemptCount} 个非豁免标签），将主要微簇独立分组，其余微簇汇总为一组`,
      tags: ["100%覆盖", "零盲区推荐", "专题清晰"],
      granularity: report.granularity,
      categories: schemeACategories,
      pros: ["直接利用真实微簇映射，未分类率为 0", "可在卡片中点击微簇随时零成本微调"],
      cons: ["若大簇过多，建议在面板模式或折叠模式下查看"],
      targetMode: "tree",
    },
    {
      id: "scheme_panel_topology",
      name: "方案 B：面板拓扑均衡重构架构",
      strategy: "尊重现有面板划分并收拢散落标签，适合多工作区协同",
      tags: ["面板模式", "拓扑整理", "不破坏习惯"],
      granularity: report.granularity,
      categories: schemeBCategories,
      pros: ["保留用户原有工作区/面板心智", "同一域下的分散标签会自动靠拢"],
      cons: ["若原面板数量极少，单面板内组数依然较多"],
      targetMode: schemeBCategories.length > 1 ? "panel" : "tree",
    },
    {
      id: "scheme_folding_compact",
      name: "方案 C：Sidebery 原生折叠组高密收拢",
      strategy: "保留既有父子树结构，将散装域与语义簇全部打包为 Sidebery 原生可折叠 Group，极大压缩侧边栏高度",
      tags: ["极简视觉", "高密折叠", "保留子树"],
      granularity: report.granularity,
      categories: schemeCCategories,
      pros: ["保留所有原有树状父子上下文", "垂直滚动高度骤减，视觉极度清爽"],
      cons: ["需要展开对应折叠组才能浏览底层子标签"],
      targetMode: "tree",
    },
  ];
}

/**
 * 对比 AIProcessedCache 的前后快照，生成结构化合并变更报告（含每个标签的原面板 -> 目标面板/分类索引）
 */
export function buildAIMergeReport(cache: AIProcessedCache): AIMergeReport {
  const origPanels = cache.originalSnapshot.panels || {};
  const procPanels = cache.processedSnapshot.panels || {};
  const getPanelName = (pId: string, panelsObj: Record<string, any>) =>
    panelsObj[pId]?.name || (pId === "main" ? "主面板" : pId);

  const origTabPanelMap = new Map<string, string>();
  for (const win of Object.values(cache.originalSnapshot.windows || {})) {
    for (const tab of win.tabs || []) {
      origTabPanelMap.set(String(tab.id), tab.panelId || "main");
    }
  }

  const items: AIMergeReportItem[] = [];
  const catMap = new Map<
    string,
    {
      categoryName: string;
      targetPanelId: string;
      targetPanelName: string;
      tabCount: number;
      movedAcrossPanelsCount: number;
      sampleTitles: string[];
    }
  >();

  let movedAcrossPanelsCount = 0;
  let categorizedCount = 0;

  const isUncategorizedHeader = (tab: SideberyTab): boolean =>
    (tab.url || "").startsWith("about:blank#category=uncategorized") ||
    (tab.title || "").startsWith("📁 [未分类]");

  const cleanHeaderTitle = (tab: SideberyTab): string => {
    const title = (tab.title || "").trim();
    const match = title.match(/^📁\s*\[(.*?)\](?:\s*\(\d+\))?$/);
    return (match?.[1] || title).trim();
  };

  const isCategoryHeaderTab = (tab: SideberyTab): boolean =>
    (tab.url || "").startsWith("about:blank#category=") ||
    (!tab.isGroup && (tab.title || "").startsWith("📁 [")) ||
    (Boolean(tab.isGroup) && cache.categoryNames.includes(cleanHeaderTitle(tab)));

  const resolveCategoryName = (
    tab: SideberyTab,
    tabById: Map<string, SideberyTab>
  ): string => {
    let cursor: SideberyTab | undefined = tab;
    const visited = new Set<string>();
    while (cursor) {
      const id = String(cursor.id);
      if (visited.has(id)) break;
      visited.add(id);

      if (isUncategorizedHeader(cursor)) return "未分类";
      if (isCategoryHeaderTab(cursor)) return cleanHeaderTitle(cursor);

      const pid = cursor.parentId;
      if (pid === undefined || pid === -1 || pid === "-1") break;
      cursor = tabById.get(String(pid));
    }
    return "保持原位";
  };

  for (const win of Object.values(cache.processedSnapshot.windows || {})) {
    const tabs = win.tabs || [];
    const tabById = new Map<string, SideberyTab>();
    for (const t of tabs) {
      tabById.set(String(t.id), t);
    }

    for (const tab of tabs) {
      const idStr = String(tab.id);
      // Skip every synthetic header (group headers and non-group category
      // headers) regardless of the ID scheme used to create it.
      if (isSyntheticHeaderTab(tab)) continue;

      const fromPanelId = origTabPanelMap.get(idStr) || tab.panelId || "main";
      const toPanelId = tab.panelId || "main";
      const fromPanelName = getPanelName(fromPanelId, origPanels);
      const toPanelName = getPanelName(toPanelId, procPanels);

      let toCategoryName =
        cache.classificationMap[idStr] || resolveCategoryName(tab, tabById);
      if (!toCategoryName) toCategoryName = "保持原位";
      if (toCategoryName !== "保持原位" && toCategoryName !== "未分类") {
        categorizedCount++;
      }

      const moved = fromPanelId !== toPanelId;
      if (moved) movedAcrossPanelsCount++;

      items.push({
        tabId: tab.id,
        title: tab.title || tab.url,
        url: tab.url,
        domain: extractDomain(tab.url),
        fromPanelId,
        fromPanelName,
        toPanelId,
        toPanelName,
        toCategoryName,
      });

      const catKey = `${toCategoryName}::${toPanelId}`;
      const existing = catMap.get(catKey) || {
        categoryName: toCategoryName,
        targetPanelId: toPanelId,
        targetPanelName: toPanelName,
        tabCount: 0,
        movedAcrossPanelsCount: 0,
        sampleTitles: [],
      };
      existing.tabCount++;
      if (moved) existing.movedAcrossPanelsCount++;
      if (existing.sampleTitles.length < 3 && tab.title) {
        existing.sampleTitles.push(tab.title.trim().slice(0, 40));
      }
      catMap.set(catKey, existing);
    }
  }

  const categories: AIMergeCategorySummary[] = Array.from(catMap.values()).sort(
    (a, b) => b.tabCount - a.tabCount
  );

  return {
    id: `merge_report_${Date.now()}`,
    timestamp: Date.now(),
    totalTabs: items.length,
    categorizedCount,
    movedAcrossPanelsCount,
    unchangedCount: Math.max(0, items.length - categorizedCount),
    categories,
    items,
  };
}

/**
 * 轻量 AI 生成更多针对当前方案的快捷微调建议（仅发送方案分类摘要与已有按钮标签）
 */
export async function generateMoreSchemeTweaks(
  config: AIConfig,
  scheme: ReorganizationScheme,
  existingLabels: string[],
  options?: AICallOptions
): Promise<Array<{ label: string; prompt: string }>> {
  const catSummary = scheme.categories
    .map((c) => {
      const count = Array.isArray(c.clusterIds) ? c.clusterIds.length : 0;
      return `- ${c.name}（${count} 簇，${c.targetPanelId ? "指定面板" : scheme.targetMode === "panel" ? "独立面板" : "树形分组"}）`;
    })
    .join("\n");
  const excludeNote =
    existingLabels.length > 0 ? existingLabels.join("、") : "无";

  const systemPrompt = `你是 Sidebery 标签分类方案微调助手。请根据当前方案结构，给出 3~4 个**具体、可执行、互不重复**的快捷微调建议。
要求：
1. 不要重复或同义改写已有建议：${excludeNote}
2. 每个建议的 label 简短清晰（4~8 个中文字），prompt 为可直接发送给 AI 的明确微调指令。
3. 仅输出一个合法的 \`\`\`json [ ... ] \`\`\` 数组代码块：
\`\`\`json
[
  { "label": "简短按钮名", "prompt": "具体的微调指令" }
]
\`\`\``;

  const userMsg = `当前方案「${scheme.name}」的分类如下：\n${catSummary}\n\n请提供 3~4 个新的快捷微调建议。`;
  const raw = await sendAIConversationRequest(
    config,
    systemPrompt,
    [{ role: "user", content: userMsg }],
    { ...options, taskKind: "light" }
  );
  const parsed = extractAndParseJSON(raw);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
      : [];

  const seen = new Set(existingLabels.map((l) => l.trim().toLowerCase()));
  const result: Array<{ label: string; prompt: string }> = [];
  for (const item of list) {
    const label = String(item?.label || "").trim();
    const prompt = String(item?.prompt || "").trim();
    if (!label || !prompt) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ label, prompt });
    if (result.length >= 4) break;
  }
  return result;
}
