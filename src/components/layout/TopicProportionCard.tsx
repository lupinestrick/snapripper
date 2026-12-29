"use client";

import React, { useMemo } from "react";
import type { ProportionReport } from "@/types/ai";
import { normalizeCategoryKeywords } from "@/services/overviewAiAnalysis";
import { Badge } from "@/components/ui/badge";
import { PanelLoadBar } from "@/components/ui/PanelLoadBar";
import { Sparkles } from "lucide-react";

interface TopicProportionCardProps {
  report: ProportionReport | null;
  isStale?: boolean;
  onJumpToQuery: (query: string) => void;
  action?: React.ReactNode;
  emptyAction?: React.ReactNode;
}

export function TopicProportionCard({
  report,
  isStale = false,
  onJumpToQuery,
  action,
  emptyAction,
}: TopicProportionCardProps) {
  const hasAnyKeyword = useMemo(
    () =>
      Boolean(
        report?.categories.some((c) => normalizeCategoryKeywords(c.keywords).length > 0)
      ),
    [report]
  );

  if (!report) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[0.7rem] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles size={14} className="shrink-0 text-[var(--accent)]" />
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-[0.8rem] font-semibold text-foreground">主题占比分布</span>
            <span className="text-[0.72rem] text-muted-foreground">尚未生成 AI 主题分析</span>
          </div>
        </div>
        {emptyAction}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[0.8rem] font-semibold text-foreground">主题占比分布</span>
          {isStale && (
            <Badge
              variant="outline"
              size="sm"
              className="border-[var(--warning-border)] text-[0.66rem] text-[var(--warning)]"
            >
              可能过期
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.7rem] text-muted-foreground">
            已分析 {report.totalAnalyzed} 项 · 豁免 {report.excludedCount} 项
            {report.generatedAt
              ? ` · ${new Date(report.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : ""}
          </span>
          {action}
        </div>
      </div>
      <PanelLoadBar
        formatMode="percent"
        label="主题占比分布"
        selectHint={hasAnyKeyword ? "点击按首个关键词筛选" : ""}
        panels={report.categories.map((cat) => {
          const kws = normalizeCategoryKeywords(cat.keywords);
          return {
            id: cat.id,
            name: cat.name,
            count: cat.ratio,
            color: cat.color,
            detail: hasAnyKeyword && kws.length === 0 ? "无关键词可筛选" : undefined,
          };
        })}
        onSelect={
          hasAnyKeyword
            ? (catId) => {
                const target = report.categories.find((c) => c.id === catId);
                const firstKw = normalizeCategoryKeywords(target?.keywords)[0];
                if (firstKw) onJumpToQuery(firstKw);
              }
            : undefined
        }
      />
    </div>
  );
}
