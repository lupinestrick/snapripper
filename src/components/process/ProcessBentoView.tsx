"use client";

import React from "react";
import {
  ArrowRight,
  Bot,
  Check,
  FolderPlus,
  Globe,
  Layers,
  Play,
  Settings,
  Sparkles,
  Tag,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentGroup } from "@/components/ui/segment-group";
import { cn } from "@/lib/utils";
import type { ClusterGranularity } from "@/types/ai";

export interface ProcessPresetSummary {
  id: "cleanup" | "full" | "quick";
  title: string;
  subtitle: string;
  steps: {
    enableDedup: boolean;
    enableRules: boolean;
    enableDomainMerge: boolean;
    enableLocalCluster: boolean;
    enableAI: boolean;
  };
}

export interface ProcessBentoViewProps {
  totalTabs: number;
  totalDuplicateTabs: number;
  activeRulesCount: number;
  multiTabClustersCount: number;
  domainMinThreshold: number;
  scopeLabel: string;

  crossPanelMerge: boolean;
  onToggleCrossPanelMerge: () => void;
  createGroupTabs: boolean;
  onToggleCreateGroupTabs: () => void;

  clusterMode: "local" | "ai";
  onChangeClusterMode: (mode: "local" | "ai") => void;
  clusterGranularity: ClusterGranularity;
  isCustomClusterPolicy?: boolean;
  onChangeClusterGranularity: (g: ClusterGranularity) => void;
  refineCount: number;
  refineUnavailable: boolean;
  scopeEmpty?: boolean;
  isRefiningClusters: boolean;
  onOpenClusterSettings: (tab: "local" | "ai") => void;
  onOpenClusterInspector: () => void;
  onRunClusterAction: () => void;

  onRunDedup: () => void;
  onRunRules: () => void;
  onRunDomainMerge: () => void;
  onRunAIMap: () => void;
  onGoToArchitect: () => void;
  hasAICache: boolean;
  aiCacheCategoryCount: number;

  aiTaggingEnabled: boolean;
  aiTaggingCoupled: boolean;
  aiTaggingVerify: boolean;
  aiTaggedPageCount: number;
  isRunningTagGroup: boolean;
  aiTaggingPhase: string;
  onRunTagGroup: () => void;
  hasSnapshot: boolean;

  presets: ProcessPresetSummary[];
  onRunPreset: (preset: ProcessPresetSummary) => void;
  onOpenPipelineModal: () => void;

  undoCount?: number;
  onGoToWorkbench?: () => void;
  onGoToRules?: () => void;
}

const GRANULARITY_OPTIONS: Array<{ value: ClusterGranularity; label: string }> = [
  { value: "coarse", label: "粗略" },
  { value: "balanced", label: "均衡" },
  { value: "fine", label: "精细" },
];

const CLUSTER_MODE_OPTIONS: Array<{ value: "local" | "ai"; label: string }> = [
  { value: "local", label: "本地聚拢" },
  { value: "ai", label: "AI 聚拢" },
];

function StrategyPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex cursor-pointer items-center gap-[0.3rem] rounded-full border px-[9px] py-[3px] text-[length:var(--font-caption)] transition-all duration-150",
        active
          ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
          : "border-[var(--border-subtle)] bg-card font-medium text-muted-foreground"
      )}
    >
      <Check size={11} className={active ? "opacity-100" : "opacity-25"} />
      <span>{label}</span>
    </button>
  );
}

function toneBadgeClass(tone: "danger" | "success" | "accent" | "neutral"): string {
  if (tone === "danger") {
    return "bg-[var(--danger-subtle)] text-[var(--danger)]";
  }
  if (tone === "success") {
    return "bg-[var(--success-subtle)] text-[var(--success)]";
  }
  if (tone === "accent") {
    return "bg-accent text-accent-foreground";
  }
  return "";
}

function IconCircle({
  children,
  accent,
  size = 32,
}: {
  children: React.ReactNode;
  accent?: boolean;
  size?: number;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[10px]",
        accent ? "bg-accent text-[var(--accent)]" : "bg-muted text-muted-foreground"
      )}
      style={{ width: size, height: size }}
    >
      {children}
    </span>
  );
}

function getTagBadgeText(p: ProcessBentoViewProps): string {
  if (p.isRefiningClusters) return "簇先验中…";
  if (p.isRunningTagGroup) {
    return p.aiTaggingPhase === "verify" ? "复核中…" : "打标中…";
  }
  if (p.aiTaggedPageCount > 0) return `已打标 ${p.aiTaggedPageCount} 页`;
  if (p.aiTaggingCoupled) {
    return p.aiTaggingVerify ? "三阶自检打标" : "双相打标建组";
  }
  return "待打标";
}

export function ProcessBentoView(p: ProcessBentoViewProps) {
  const isAI = p.clusterMode === "ai";
  const scopeEmpty = Boolean(p.scopeEmpty);
  const clusterDisabled = scopeEmpty || (isAI && p.refineUnavailable);

  const cleanupCards = [
    {
      key: "dedup",
      step: "1",
      title: "URL 去重",
      description: "保持原有树形结构不变，安全清理重复打开的相同页面。",
      metric: p.totalDuplicateTabs > 0 ? `${p.totalDuplicateTabs} 重复` : "已无重复",
      statusColor: p.totalDuplicateTabs > 0 ? "bg-[var(--danger)]" : "bg-[var(--success)]",
      tone: (p.totalDuplicateTabs > 0 ? "danger" : "success") as "danger" | "success",
      done: p.totalDuplicateTabs === 0,
      icon: <Trash2 size={16} />,
      actionLabel: p.totalDuplicateTabs > 0 ? "预览清理" : "再次检查",
      onClick: p.onRunDedup,
    },
    {
      key: "rules",
      step: "2",
      title: "规则分组",
      description: "按已启用的分类规则，将匹配的标签自动归组或移入目标面板。",
      metric: `${p.activeRulesCount} 条启用`,
      statusColor: p.activeRulesCount > 0 ? "bg-[var(--accent)]" : "bg-muted-foreground",
      tone: "neutral" as const,
      done: false,
      icon: <FolderPlus size={16} />,
      actionLabel: "预览分组",
      onClick: p.onRunRules,
    },
    {
      key: "domain",
      step: "3",
      title: "同域名合并",
      description: "把同一主域名下的散落标签页聚合成折叠组，减少根目录杂乱。",
      metric: `阈值 ≥${p.domainMinThreshold}`,
      statusColor: "bg-muted-foreground",
      tone: "neutral" as const,
      done: false,
      icon: <Globe size={16} />,
      actionLabel: "预览合并",
      onClick: p.onRunDomainMerge,
    },
  ];

  const aiCards = [
    {
      key: "aiMap",
      title: "AI 方案映射",
      description: p.hasAICache
        ? "将 AI 架构师生成的分类方案预览并合并至当前工作台。"
        : "尚无 AI 分类缓存，前往 AI 架构师生成方案后可在此一键落地。",
      metric: p.hasAICache ? `${p.aiCacheCategoryCount} 分类缓存` : "无缓存",
      tone: (p.hasAICache ? "success" : "neutral") as "success" | "neutral",
      icon: <Bot size={16} />,
      disabled: p.hasAICache && scopeEmpty,
      onClick: p.hasAICache ? p.onRunAIMap : p.onGoToArchitect,
    },
    ...(p.aiTaggingEnabled
      ? [
          {
            key: "tagGroup",
            title: "AI 标签建组",
            description: p.aiTaggingCoupled
              ? "结合微簇先验命名高纯度簇，再定向补标长尾页并按主标签建组预览。"
              : "按设置中的固定词表逐页打标，再按主标签自动区分并建组预览。",
            metric: getTagBadgeText(p),
            tone: (p.aiTaggedPageCount > 0 ? "accent" : "neutral") as "accent" | "neutral",
            icon: <Tag size={16} />,
            disabled: scopeEmpty || !p.hasSnapshot || p.isRunningTagGroup || p.isRefiningClusters,
            onClick: p.onRunTagGroup,
          },
        ]
      : []),
  ];

  return (
    <div className="sr-cq flex flex-col gap-[0.95rem]">
      {/* Compact Clickable Status Summary Strip (replaces redundant 4 KPI cards) */}
      <div className="flex flex-wrap items-center justify-between gap-x-[0.7rem] gap-y-[0.45rem] rounded-[0.85rem] border border-border bg-[var(--bg-surface)] px-[0.85rem] py-[0.55rem] text-[0.75rem]">
        <div className="flex flex-wrap items-center gap-[0.35rem]">
          <button
            type="button"
            onClick={p.onGoToWorkbench}
            title={`范围：${p.scopeLabel}（点击前往工作台）`}
            className={cn(
              "inline-flex items-center gap-[0.35rem] rounded-full border border-[var(--border-subtle)] bg-card px-[9px] py-[3px] font-semibold text-foreground [font:inherit] tabular-nums",
              p.onGoToWorkbench ? "cursor-pointer" : "cursor-default"
            )}
          >
            <span>{p.totalTabs.toLocaleString()} 标签</span>
            <span className="font-normal text-muted-foreground">· {p.scopeLabel}</span>
          </button>

          <button
            type="button"
            disabled={scopeEmpty}
            onClick={p.onRunDedup}
            title={p.totalDuplicateTabs > 0 ? "点击预览 URL 去重清理" : "快照已无重复，点击可再次检查"}
            className={cn(
              "inline-flex items-center gap-[0.35rem] rounded-full border px-[9px] py-[3px] font-semibold [font:inherit] tabular-nums",
              p.totalDuplicateTabs > 0
                ? "border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[var(--danger)]"
                : "border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success)]",
              scopeEmpty ? "cursor-not-allowed" : "cursor-pointer"
            )}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            <span>{p.totalDuplicateTabs > 0 ? `重复 ${p.totalDuplicateTabs}` : "无重复"}</span>
          </button>

          <button
            type="button"
            onClick={p.onGoToRules}
            title="点击前往规则管理"
            className={cn(
              "inline-flex items-center gap-[0.3rem] rounded-full border border-[var(--border-subtle)] bg-card px-[9px] py-[3px] font-medium text-foreground [font:inherit] tabular-nums",
              p.onGoToRules ? "cursor-pointer" : "cursor-default"
            )}
          >
            <span className="text-muted-foreground">规则</span>
            <span className="font-semibold">{p.activeRulesCount}</span>
          </button>

          <button
            type="button"
            onClick={p.onOpenClusterInspector}
            title="点击查看与调整预聚类微簇"
            className="inline-flex cursor-pointer items-center gap-[0.3rem] rounded-full border border-[var(--accent-border)] bg-accent px-[9px] py-[3px] font-semibold text-accent-foreground [font:inherit] tabular-nums"
          >
            <span>微簇 {p.multiTabClustersCount}</span>
            <span className="font-normal opacity-[0.78]">· 摘要 {p.refineCount}</span>
          </button>
        </div>

        <span
          className={cn(
            "text-[0.71rem] tabular-nums",
            (p.undoCount || 0) > 0
              ? "font-semibold text-accent-foreground"
              : "font-normal text-muted-foreground"
          )}
        >
          {(p.undoCount || 0) > 0 ? `本会话已应用 ${p.undoCount} 步整理` : "尚未应用整理变更"}
        </span>
      </div>

      {/* Promoted One-Click Pipeline Strip */}
      <div className="flex flex-wrap items-center justify-between gap-[0.55rem] rounded-[0.85rem] border border-border bg-card px-[0.9rem] py-[0.6rem]">
        <div className="flex flex-wrap items-center gap-[0.45rem]">
          <span className="mr-[0.2rem] text-[0.76rem] font-bold text-foreground">
            一键流水线
          </span>
          {p.presets.map((preset) => (
            <Button
              key={preset.id}
              variant={preset.id === "quick" ? "subtle" : "outline"}
              size="xs"
              pill
              disabled={scopeEmpty || (p.clusterMode === "ai" && p.refineUnavailable && preset.steps.enableLocalCluster)}
              onClick={() => p.onRunPreset(preset)}
            >
              <Play size={10} />
              <span>{preset.title}</span>
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="xs" pill onClick={p.onOpenPipelineModal} className="text-[0.72rem]">
          <Settings size={12} />
          <span>自定义步骤</span>
        </Button>
      </div>

      {/* Featured Bento Card: Unified Clustering (stacks cleanly below 680px) */}
      <section className="sr-process-hero rounded-2xl border border-[var(--accent-border)] bg-card px-[1.35rem] py-[1.2rem]">
        <div className="flex min-w-0 flex-col gap-[0.55rem]">
          <div className="flex flex-wrap items-center gap-[0.55rem]">
            <IconCircle accent size={36}>
              {isAI ? <Sparkles size={16} /> : <Layers size={16} />}
            </IconCircle>
            <h2 className="m-0 text-[1.05rem] font-bold text-foreground">
              微簇聚拢
            </h2>
            <Badge
              variant="subtle"
              size="sm"
              role="button"
              tabIndex={0}
              title="点击查看与调整预聚类微簇"
              onClick={p.onOpenClusterInspector}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  p.onOpenClusterInspector();
                }
              }}
              className={cn(toneBadgeClass("accent"), "cursor-pointer")}
            >
              {isAI ? `AI 摘要 ${p.refineCount}` : `${p.multiTabClustersCount} 组 · 0 Token`}
            </Badge>
          </div>
          <p className="m-0 min-h-[3em] text-[0.78rem] leading-[1.5] text-muted-foreground">
            {isAI
              ? "已切换至 AI 聚拢模式。将发送微簇摘要给 AI 优化命名与合并建议，所有变更需确认 DIFF 后才会写入。"
              : "当前为本地快速聚拢模式，零 Token 消耗。如需更贴合主题的命名与合并建议，可切换「AI 聚拢」。"}
          </p>
          <div className="flex flex-wrap items-center gap-[0.4rem]">
            <StrategyPill label="跨面板聚合" active={p.crossPanelMerge} onClick={p.onToggleCrossPanelMerge} />
            <StrategyPill label="原生折叠组" active={p.createGroupTabs} onClick={p.onToggleCreateGroupTabs} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-[0.7rem] rounded-[0.85rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-[0.85rem]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-[0.4rem]">
              <span className="text-[0.74rem] font-semibold text-muted-foreground">聚拢方式</span>
              {p.isCustomClusterPolicy && (
                <Badge variant="subtle" size="sm" className="bg-accent text-[0.64rem] text-accent-foreground">
                  自定义
                </Badge>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-[0.2rem]">
              <Button
                variant="ghost"
                size="xs"
                pill
                onClick={p.onOpenClusterInspector}
                className="h-6 px-2 text-[0.7rem]"
              >
                <Layers size={12} />
                <span>查看微簇</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                pill
                onClick={() => p.onOpenClusterSettings(isAI ? "ai" : "local")}
                className="h-6 px-2 text-[0.7rem]"
              >
                <Settings size={12} />
                <span>参数</span>
              </Button>
            </div>
          </div>

          <SegmentGroup
            value={p.clusterMode}
            onChange={p.onChangeClusterMode}
            options={CLUSTER_MODE_OPTIONS}
            size="sm"
            fullWidth
            ariaLabel="聚拢方式"
          />

          <SegmentGroup
            value={p.clusterGranularity}
            onChange={p.onChangeClusterGranularity}
            options={GRANULARITY_OPTIONS}
            size="sm"
            fullWidth
            ariaLabel={isAI ? "AI 精炼输入微簇粒度" : "本地聚拢粒度"}
          />

          <Button
            variant="solid"
            size="sm"
            pill
            disabled={clusterDisabled}
            onClick={p.onRunClusterAction}
            className="w-full bg-primary font-semibold text-primary-foreground"
          >
            {isAI ? <Sparkles size={14} /> : <Play size={13} />}
            <span>{isAI ? (p.isRefiningClusters ? "AI 聚拢中…" : "通过 AI 聚拢") : "开始本地聚拢"}</span>
          </Button>
        </div>
      </section>

      {/* Cleanup Trio: 1 col (<520), 2 cols + full-span 3rd (520–799), 3 cols (>=800) */}
      <div className="sr-grid-balanced" style={{ gap: "0.75rem" }}>
        {cleanupCards.map((item) => (
          <button
            key={item.key}
            type="button"
            disabled={scopeEmpty}
            onClick={item.onClick}
            className={cn(
              "sr-interactive-card flex min-w-0 flex-col justify-between gap-[0.85rem] rounded-[0.9rem] border border-border bg-[var(--bg-surface)] px-[1.1rem] py-4 text-left",
              scopeEmpty ? "cursor-not-allowed opacity-60" : "cursor-pointer opacity-100"
            )}
          >
            <div className="flex flex-col gap-[0.45rem]">
              <div className="flex items-center justify-between gap-[0.4rem]">
                <IconCircle size={32}>{item.icon}</IconCircle>
                <div className="flex items-center gap-[0.4rem]">
                  <span
                    aria-hidden="true"
                    className={cn("h-[7px] w-[7px] shrink-0 rounded-full", item.statusColor)}
                  />
                  <Badge variant="subtle" size="sm" className={toneBadgeClass(item.tone)}>
                    {item.metric}
                  </Badge>
                </div>
              </div>
              <div className="mt-[0.15rem] flex items-center gap-[0.4rem]">
                <span
                  className={cn(
                    "rounded-full px-[5px] py-px text-[0.64rem] font-bold tabular-nums",
                    item.done
                      ? "bg-[var(--success-subtle)] text-[var(--success)]"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {item.done ? "✓" : `0${item.step}`}
                </span>
                <span
                  className={cn(
                    "text-[0.94rem] font-bold",
                    item.done ? "text-muted-foreground" : "text-foreground"
                  )}
                >
                  {item.title}
                </span>
              </div>
              <p className="m-0 text-[0.74rem] leading-[1.48] text-muted-foreground">
                {item.description}
              </p>
            </div>
            <div className="flex items-center gap-[0.3rem] text-[0.72rem] font-semibold text-accent-foreground">
              <span>{item.actionLabel}</span>
              <ArrowRight size={12} />
            </div>
          </button>
        ))}
      </div>

      {/* Bottom Row: AI Extensions (adaptive columns, no orphan column) */}
      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
        }}
      >
        {aiCards.map((item) => (
          <button
            key={item.key}
            type="button"
            disabled={item.disabled}
            onClick={item.onClick}
            className={cn(
              "sr-interactive-card flex min-w-0 items-center justify-between gap-3 rounded-[0.9rem] border border-border bg-[var(--bg-surface)] px-[1.05rem] py-[0.95rem] text-left",
              item.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer opacity-100"
            )}
          >
            <div className="flex min-w-0 items-center gap-[0.65rem]">
              <IconCircle size={32}>{item.icon}</IconCircle>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-[0.4rem]">
                  <span className="text-[0.88rem] font-bold text-foreground">
                    {item.title}
                  </span>
                  <Badge variant="subtle" size="sm" className={toneBadgeClass(item.tone)}>
                    {item.metric}
                  </Badge>
                </div>
                <div className="mt-0.5 text-[0.72rem] leading-[1.4] text-muted-foreground">
                  {item.description}
                </div>
              </div>
            </div>
            <ArrowRight size={14} className="shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}
