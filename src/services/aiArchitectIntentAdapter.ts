import type {
  ArchitectCorrectionExample,
  CategorySkeletonItem,
  SchemeOutline,
} from "@/types/ai";
import type { SideberyPanel, SideberyTab } from "@/types/sidebery";

/**
 * Imports a starter Category Skeleton from current snapshot panels and top-level
 * group tabs so users can refine existing structure instead of typing from scratch.
 */
export function importSkeletonFromSnapshot(
  tabs: SideberyTab[],
  panels?: Record<string, SideberyPanel>
): CategorySkeletonItem[] {
  const seen = new Set<string>();
  const result: CategorySkeletonItem[] = [];

  const pushCategory = (rawName: string | undefined, description?: string) => {
    const name = String(rawName || "").trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(description ? { name, description } : { name });
  };

  for (const panel of Object.values(panels || {})) {
    const name = String(panel?.name || "").trim();
    if (!name || name === "主面板" || name.toLowerCase() === "main") continue;
    pushCategory(name, "来自现有面板");
  }

  for (const tab of tabs) {
    if (!tab.isGroup || (tab.lvl ?? 0) > 0) continue;
    pushCategory(tab.title, "来自既有顶级分组");
    if (result.length >= 16) break;
  }

  return result;
}

/**
 * Formats user-defined Category Skeleton items into a read-only prompt block
 * instructing AI Architect to prioritize these target buckets.
 */
export function formatCategorySkeletonForPrompt(
  categories: CategorySkeletonItem[] | undefined
): string | undefined {
  const valid = (categories || [])
    .map((c) => ({
      name: String(c.name || "").trim(),
      description: String(c.description || "").trim(),
    }))
    .filter((c) => c.name.length > 0)
    .slice(0, 16);

  if (valid.length === 0) return undefined;

  const lines = valid.map((c) =>
    c.description ? `- ${c.name}（${c.description}）` : `- ${c.name}`
  );

  return `\n\n【用户目标分类骨架（优先归入以下大类；仅在确实无法归入时才可补充少量新大类）】:\n${lines.join("\n")}`;
}

/**
 * Records a manual cluster reassignment as a compact few-shot calibration sample,
 * deduplicated by clusterLabel and capped to keep prompt overhead bounded.
 */
export function recordCorrectionExample(
  existing: ArchitectCorrectionExample[],
  next: ArchitectCorrectionExample,
  limit = 12
): ArchitectCorrectionExample[] {
  const label = String(next.clusterLabel || "").trim();
  const target = String(next.targetCategory || "").trim();
  if (!label || !target) return existing;

  const normalized: ArchitectCorrectionExample = {
    clusterLabel: label,
    domains: (next.domains || []).map((d) => String(d).trim()).filter(Boolean).slice(0, 3),
    targetCategory: target,
    timestamp: next.timestamp || Date.now(),
  };

  const filtered = existing.filter(
    (item) => item.clusterLabel.toLowerCase() !== label.toLowerCase()
  );
  return [normalized, ...filtered].slice(0, Math.max(1, limit));
}

/**
 * Formats persisted manual corrections as read-only few-shot examples for AI Architect.
 */
export function formatCorrectionExamplesForPrompt(
  examples: ArchitectCorrectionExample[] | undefined
): string | undefined {
  const valid = (examples || []).filter(
    (e) => e.clusterLabel.trim() && e.targetCategory.trim()
  );
  if (valid.length === 0) return undefined;

  const lines = valid.slice(0, 10).map((e) => {
    const dom = e.domains.length > 0 ? ` [${e.domains.join(", ")}]` : "";
    return `- 微簇「${e.clusterLabel}」${dom} -> 归入「${e.targetCategory}」`;
  });

  return `\n\n【用户历史纠偏示例（Few-shot 偏好校准，同类主题优先沿用）】:\n${lines.join("\n")}`;
}

/**
 * Formats a user-confirmed Scheme Outline as a structural contract for Stage 2
 * full micro-cluster assignment.
 */
export function formatOutlineForPrompt(
  outline: SchemeOutline | undefined
): string | undefined {
  const valid = (outline?.categories || []).filter((c) => c.name.trim().length > 0);
  if (valid.length === 0) return undefined;

  const lines = valid.map((c) => {
    const themes =
      c.expectedThemes && c.expectedThemes.length > 0
        ? `；预计主题：${c.expectedThemes.slice(0, 4).join("、")}`
        : "";
    const desc = c.description ? `（${c.description}）` : "";
    return `- ${c.name}${desc}${themes}`;
  });

  return `\n\n【已确认的分类大纲（严格按此大纲映射微簇，不要擅自改名或推翻大纲）】:\n${lines.join("\n")}`;
}
