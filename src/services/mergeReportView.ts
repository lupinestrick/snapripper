import type { AIMergeReport } from "@/types/ai";

export const MERGE_REPORT_GROUP_PAGE_SIZE = 80;
export const MERGE_REPORT_FLAT_PAGE_SIZE = 120;

export interface MergeReportPagination {
  visibleCount: number;
  total: number;
  remaining: number;
  hasMore: boolean;
  summary: string;
}

/** Page window and shown/total label for a truncated merge-report list. */
export function getMergeReportPagination(
  total: number,
  limit: number,
  pageSize: number
): MergeReportPagination {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeLimit = Math.max(0, Math.floor(limit));
  const visibleCount = Math.min(safeTotal, safeLimit);
  const remaining = safeTotal - visibleCount;
  return {
    visibleCount,
    total: safeTotal,
    remaining,
    hasMore: remaining > 0,
    summary: `已展示 ${visibleCount} / 共 ${safeTotal} 条`,
  };
}

/** Full markdown export of the merge report (no silent detail truncation). */
export function buildMergeReportMarkdown(report: AIMergeReport): string {
  const changedItems = report.items.filter(
    (it) => it.fromPanelId !== it.toPanelId || it.toCategoryName !== "保持原位"
  );
  const lines: string[] = [
    `# AI 架构合并变更报告`,
    `- 时间：${new Date(report.timestamp).toLocaleString()}`,
    `- 总标签：${report.totalTabs} ｜ 已归类：${report.categorizedCount} ｜ 跨面板迁移：${report.movedAcrossPanelsCount} ｜ 保持原位：${report.unchangedCount}`,
    ``,
    `## 分类去向汇总`,
    ...report.categories.map(
      (c) =>
        `- **${c.categoryName}** → 面板「${c.targetPanelName}」：${c.tabCount} 个标签（跨面板 ${c.movedAcrossPanelsCount}）`
    ),
    ``,
    `## 迁移明细（共 ${changedItems.length} 条）`,
    ...changedItems.map(
      (it) =>
        `- [${it.title}](${it.url}) ：\`${it.fromPanelName}\` → \`${it.toPanelName} / ${it.toCategoryName}\``
    ),
  ];
  return lines.join("\n");
}
