"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { SideberyTab } from "@/types/sidebery";
import type { OverviewHeavyAnalytics } from "@/services/overviewAnalyticsCache";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { toast } from "@/store/useFeedbackStore";
import { analyzeTabProportions, checkAICallLimits } from "@/services/aiService";
import {
  buildOverviewAnalysisTabsDigest,
  buildOverviewStructureSummary,
  buildSkeletonPresetFromProportionReport,
  isProportionReportStale,
  type OverviewStructureMetrics,
} from "@/services/overviewAiAnalysis";
import { AIModelDropdown } from "@/components/ai/AIModelDropdown";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PanelLoadBar } from "@/components/ui/PanelLoadBar";
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Loader2,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
} from "lucide-react";

interface OverviewAIAnalysisTabProps {
  allTabs: SideberyTab[];
  currentFingerprint: string;
  structureMetrics: OverviewStructureMetrics;
  heavyAnalytics: OverviewHeavyAnalytics | null;
  ensureHeavyAnalytics: () => OverviewHeavyAnalytics | null;
  onJumpToQuery: (query: string) => void;
  onGoToArchitect: () => void;
  onGoToSettings: () => void;
}

function normalizeKeywords(raw: string[] | undefined): string[] {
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

export function OverviewAIAnalysisTab({
  allTabs,
  currentFingerprint,
  structureMetrics,
  heavyAnalytics,
  ensureHeavyAnalytics,
  onJumpToQuery,
  onGoToArchitect,
  onGoToSettings,
}: OverviewAIAnalysisTabProps) {
  const proportionReport = useSnapshotStore((s) => s.proportionReport);
  const setProportionReport = useSnapshotStore((s) => s.setProportionReport);
  const {
    aiConfig,
    aiCallSettings,
    aiUsageStats,
    aiPrompts,
    uiSettings,
    setUISettings,
    recordAIUsage,
  } = useConfigStore();

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runFingerprintRef = useRef<string | null>(null);
  const fingerprintRef = useRef(currentFingerprint);
  fingerprintRef.current = currentFingerprint;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Abort immediately if the user switches snapshots while an analysis is in flight.
  useEffect(() => {
    if (
      isAnalyzing &&
      runFingerprintRef.current &&
      runFingerprintRef.current !== currentFingerprint
    ) {
      abortRef.current?.abort();
      abortRef.current = null;
      runFingerprintRef.current = null;
      setIsAnalyzing(false);
      setProgressText("");
      toast.warning("快照已切换，已取消进行中的 AI 分析。");
    }
  }, [currentFingerprint, isAnalyzing]);

  const hasProviders = (aiConfig.customProviders || []).length > 0;
  const redactEnabled = uiSettings?.redactSensitiveForAI !== false;
  const currentNonExemptCount = Math.max(
    0,
    structureMetrics.totalTabs - structureMetrics.exemptCount
  );
  const isStale = useMemo(
    () => isProportionReportStale(proportionReport, currentFingerprint, currentNonExemptCount),
    [proportionReport, currentFingerprint, currentNonExemptCount]
  );

  const hasAnyKeyword = useMemo(
    () =>
      Boolean(
        proportionReport?.categories.some((c) => normalizeKeywords(c.keywords).length > 0)
      ),
    [proportionReport]
  );

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    runFingerprintRef.current = null;
    setIsAnalyzing(false);
    setProgressText("");
  };

  const handleRunAnalysis = async () => {
    if (isAnalyzing) return;
    if (!hasProviders) {
      setErrorText("尚未配置 AI 供应商，请先前往系统设置添加。");
      return;
    }

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }

    const resolvedHeavy = heavyAnalytics ?? ensureHeavyAnalytics();
    if (!resolvedHeavy) return;

    const runFingerprint = currentFingerprint;
    const controller = new AbortController();
    abortRef.current = controller;
    runFingerprintRef.current = runFingerprint;

    setIsAnalyzing(true);
    setErrorText(null);
    setProgressText("正在生成多维结构摘要…");

    let recordedUsage = false;
    try {
      const structureSummary = buildOverviewStructureSummary(
        {
          ...structureMetrics,
          nonExemptCount: currentNonExemptCount,
          ruleMatchedTotal: resolvedHeavy.ruleMatchedTotal,
          ruleEligibleCount: resolvedHeavy.ruleEligibleCount,
          ruleCoveragePct: resolvedHeavy.ruleCoveragePct,
          unmatchedRuleCount: resolvedHeavy.unmatchedRuleCount,
          clusterReport: resolvedHeavy.clusterReport,
        },
        redactEnabled
      );

      const tabsDigest = buildOverviewAnalysisTabsDigest(
        allTabs,
        resolvedHeavy.clusterReport,
        redactEnabled
      );

      const report = await analyzeTabProportions(
        allTabs,
        aiConfig,
        (status) => setProgressText(status),
        aiPrompts?.proportionAnalysisPrompt,
        {
          signal: controller.signal,
          onUsage: (u) => {
            recordedUsage = true;
            recordAIUsage(u);
          },
          structureSummary,
          tabsSummaryOverride: tabsDigest,
          snapshotFingerprint: runFingerprint,
        }
      );

      if (!recordedUsage) {
        recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }

      if (controller.signal.aborted) return;
      if (fingerprintRef.current !== runFingerprint) {
        toast.warning("分析期间快照已切换，本次结果已丢弃。");
        return;
      }

      setProportionReport(report);
      toast.success("快照 AI 分析完成");
    } catch (err: unknown) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
      setErrorText(err instanceof Error ? err.message : "AI 分析失败，请稍后重试。");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        runFingerprintRef.current = null;
        setIsAnalyzing(false);
        setProgressText("");
      }
    }
  };

  const handleSaveAsSkeletonPreset = () => {
    if (!proportionReport || proportionReport.categories.length === 0) return;
    const existing = uiSettings?.aiArchitectSkeletonPresets || [];
    const preset = buildSkeletonPresetFromProportionReport(proportionReport, existing);
    setUISettings({
      aiArchitectSkeletonPresets: [...existing, preset],
      aiArchitectActiveSkeletonId: preset.id,
      aiArchitectSkeletonDraft: undefined,
    });
    toast.success(`已保存并激活骨架预设「${preset.name}」`);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.9rem] py-[0.65rem]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AIModelDropdown compact placement="bottom-start" onOpenSettings={onGoToSettings} />
          <Badge
            variant="outline"
            size="sm"
            className="gap-1 text-[0.68rem] text-muted-foreground"
            title="可在系统设置中切换 AI 隐私脱敏；结构摘要本身不包含逐页完整 URL"
          >
            {redactEnabled ? <ShieldCheck size={11} /> : <ShieldOff size={11} />}
            <span>{redactEnabled ? "已脱敏" : "未脱敏"}</span>
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isAnalyzing ? (
            <Button type="button" variant="outline" size="xs" pill onClick={handleCancel}>
              <Square size={11} />
              <span>取消分析</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="solid"
              size="xs"
              pill
              disabled={!hasProviders || currentNonExemptCount === 0}
              onClick={handleRunAnalysis}
            >
              <Sparkles size={12} />
              <span>{proportionReport ? "重新分析" : "开始分析"}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Inline Status Alerts */}
      {!hasProviders && (
        <Alert variant="warning" className="text-[0.76rem]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>尚未添加 AI 供应商，无法运行快照 AI 分析。</span>
            <Button type="button" variant="outline" size="xs" pill onClick={onGoToSettings}>
              前往设置
            </Button>
          </div>
        </Alert>
      )}

      {errorText && (
        <Alert variant="destructive" className="text-[0.76rem]">
          {errorText}
        </Alert>
      )}

      {isAnalyzing && (
        <div className="flex items-center gap-2 rounded-[0.65rem] border border-[var(--accent-border)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[0.76rem] text-foreground">
          <Loader2 size={14} className="shrink-0 animate-spin text-[var(--accent)]" />
          <span className="truncate">{progressText || "正在分析快照结构…"}</span>
        </div>
      )}

      {proportionReport && isStale && !isAnalyzing && (
        <Alert variant="warning" className="text-[0.76rem]">
          <div className="flex items-center gap-1.5">
            <AlertTriangle size={13} className="shrink-0" />
            <span>快照已变动，当前报告可能过期，建议点击「重新分析」刷新。</span>
          </div>
        </Alert>
      )}

      {/* Empty State */}
      {!proportionReport && !isAnalyzing && (
        <div className="flex flex-col items-center justify-center gap-2 rounded-[0.7rem] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-10 text-center">
          <Sparkles size={22} className="text-[var(--accent)]" />
          <div className="text-[0.84rem] font-semibold text-foreground">
            尚未生成 AI 快照分析
          </div>
          <div className="max-w-[380px] text-[0.74rem] text-muted-foreground">
            基于聚合后的域名分布、微簇与规则覆盖指标生成主题占比和整理建议（仅发送摘要，不含逐页完整 URL）。
          </div>
        </div>
      )}

      {/* Report Content */}
      {proportionReport && (
        <>
          {/* Proportion Distribution Bar */}
          <div className="flex flex-col gap-2.5 rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.8rem] font-semibold">主题占比分布</span>
              <span className="text-[0.7rem] text-muted-foreground">
                已分析 {proportionReport.totalAnalyzed} 项 · 豁免 {proportionReport.excludedCount} 项
                {proportionReport.generatedAt
                  ? ` · ${new Date(proportionReport.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : ""}
              </span>
            </div>
            <PanelLoadBar
              formatMode="percent"
              label="主题占比分布"
              selectHint={hasAnyKeyword ? "点击按首个关键词筛选" : ""}
              panels={proportionReport.categories.map((cat) => {
                const kws = normalizeKeywords(cat.keywords);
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
                      const target = proportionReport.categories.find((c) => c.id === catId);
                      const firstKw = normalizeKeywords(target?.keywords)[0];
                      if (firstKw) onJumpToQuery(firstKw);
                    }
                  : undefined
              }
            />
          </div>

          {/* Category Cards */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-[0.55rem]">
            {proportionReport.categories.map((cat) => {
              const keywords = normalizeKeywords(cat.keywords);
              return (
                <div
                  key={cat.id}
                  className="flex flex-col gap-1.5 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="truncate text-[0.79rem] font-semibold text-foreground">
                        {cat.name}
                      </span>
                    </div>
                    <Badge variant="subtle" size="sm" className="shrink-0 text-[0.68rem]">
                      {cat.ratio}%
                    </Badge>
                  </div>
                  {cat.description && (
                    <p className="m-0 text-[0.72rem] leading-relaxed text-muted-foreground">
                      {cat.description}
                    </p>
                  )}
                  {keywords.length > 0 && (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {keywords.map((kw) => (
                        <Button
                          key={kw.toLowerCase()}
                          type="button"
                          variant="outline"
                          size="xs"
                          pill
                          onClick={() => onJumpToQuery(kw)}
                          className="min-h-0 border-[var(--border-subtle)] bg-card px-2 py-0.5 text-[0.68rem] text-foreground"
                          title="点击前往工作台筛选该关键词"
                        >
                          {kw}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Structural Observations */}
          {proportionReport.observations && proportionReport.observations.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <div className="text-[0.78rem] font-semibold text-foreground">结构观察</div>
              <ul className="m-0 flex flex-col gap-1 pl-4 text-[0.74rem] leading-relaxed text-muted-foreground">
                {proportionReport.observations.map((obs, idx) => (
                  <li key={`${idx}_${obs.slice(0, 12)}`}>{obs}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Suggested Action & Closed-Loop Buttons */}
          <div className="flex flex-col gap-2.5 rounded-[0.7rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5">
            <div className="text-[0.78rem] font-semibold text-foreground">整理建议</div>
            <div className="text-[0.75rem] leading-relaxed text-muted-foreground">
              {proportionReport.suggestedAction || "结构清晰，可按需在 AI 架构师中进一步整理。"}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                pill
                disabled={proportionReport.categories.length === 0}
                onClick={handleSaveAsSkeletonPreset}
              >
                <BookmarkPlus size={12} />
                <span>存为分类骨架预设</span>
              </Button>
              <Button type="button" variant="subtle" size="xs" pill onClick={onGoToArchitect}>
                <Sparkles size={12} />
                <span>前往 AI 架构师</span>
                <ArrowRight size={12} />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
