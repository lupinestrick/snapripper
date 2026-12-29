"use client";

import React, { useState } from "react";
import {
  ArrowRight,
  Bot,
  Globe,
  Layers,
  Play,
  Settings,
  Tag,
  Trash2,
  Zap,
} from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SegmentGroup } from "@/components/ui/segment-group";
import { Separator } from "@/components/ui/separator";
import { SwitchRow } from "@/components/ui/switch";
import { useConfigStore, type ClusterOutputMode } from "@/store/useConfigStore";
import type { DomainMatchMode } from "@/services/domainMergeEngine";
import type { DedupKeepStrategy } from "@/services/treeOperations";
import { cn } from "@/lib/utils";
import { RefineProgressBar } from "@/components/cluster/RefineProgressBar";
import type { RefineProgress } from "@/services/aiClusterRefineService";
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
  clusterOutputMode: ClusterOutputMode;
  onChangeClusterOutputMode: (mode: ClusterOutputMode) => void;
  clusterGranularity: ClusterGranularity;
  isCustomClusterPolicy?: boolean;
  onChangeClusterGranularity: (g: ClusterGranularity) => void;
  refineCount: number;
  refineUnavailable: boolean;
  writeTagCount: number;
  writeTagsDisabled?: boolean;
  onWriteTagsOnly: () => void;
  scopeEmpty?: boolean;
  isRefiningClusters: boolean;
  refineProgress?: RefineProgress | null;
  onCancelAIRefine?: () => void;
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

type RailOpKey =
  | "dedup"
  | "rules"
  | "domain"
  | "cluster"
  | "architect"
  | "tagging";

const GRANULARITY_OPTIONS: Array<{ value: ClusterGranularity; label: string }> = [
  { value: "coarse", label: "粗略" },
  { value: "balanced", label: "均衡" },
  { value: "fine", label: "精细" },
];

const CLUSTER_MODE_OPTIONS: Array<{ value: "local" | "ai"; label: string }> = [
  { value: "local", label: "本地聚拢" },
  { value: "ai", label: "AI 聚拢" },
];

const CLUSTER_OUTPUT_OPTIONS: Array<{ value: ClusterOutputMode; label: string }> = [
  { value: "tree", label: "重组树结构" },
  { value: "tags", label: "仅写入标签" },
];

function resolveRunButtonLabel(
  selectedOp: RailOpKey,
  activeTitle: string,
  props: ProcessBentoViewProps
): string {
  if (selectedOp === "cluster") {
    if (props.clusterMode !== "ai") {
      return "执行本地聚拢";
    }
    if (props.isRefiningClusters) return "AI 聚拢中…";
    if (props.clusterOutputMode === "tags") {
      return props.refineCount > 0
        ? `AI 聚拢并打标（${props.refineCount}）`
        : "执行 AI 聚拢（仅打标）";
    }
    return props.refineCount > 0 ? `AI 聚拢（${props.refineCount}）` : "执行 AI 聚拢";
  }
  if (selectedOp === "architect") {
    return props.hasAICache ? "应用 AI 方案" : "前往 AI 规划";
  }
  if (selectedOp === "tagging" && props.isRunningTagGroup) {
    return "处理中…";
  }
  return `执行${activeTitle}`;
}

const DEDUP_KEEP_OPTIONS: Array<{ value: DedupKeepStrategy; label: string }> = [
  { value: "first", label: "保留最早" },
  { value: "last", label: "保留最新" },
  { value: "deepest", label: "保留最深" },
];

const DOMAIN_MODE_OPTIONS: Array<{ value: DomainMatchMode; label: string }> = [
  { value: "suffix", label: "主域名" },
  { value: "full", label: "完整域名" },
  { value: "keyword", label: "关键词" },
  { value: "custom", label: "正则" },
];

const DOMAIN_THRESHOLD_OPTIONS = [
  { value: "2", label: "≥ 2" },
  { value: "3", label: "≥ 3" },
  { value: "4", label: "≥ 4" },
  { value: "5", label: "≥ 5" },
] as const;

/**
 * 处理中心主视图：Command Rail（左侧命令栏 + 右侧检视面板，基于 shadcn/ui）
 */
export function ProcessBentoView(props: ProcessBentoViewProps) {
  const [selectedOp, setSelectedOp] = useState<RailOpKey>("cluster");
  const {
    uiSettings,
    setUISettings,
    domainMergeConfig,
    setDomainMergeConfig,
    aiTaggingConfig,
    setAITaggingConfig,
  } = useConfigStore();

  const ops: Array<{
    key: RailOpKey;
    title: string;
    metric: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      key: "dedup",
      title: "网址去重",
      metric:
        props.totalDuplicateTabs > 0
          ? `${props.totalDuplicateTabs} 重复`
          : "干净",
      desc: "自动识别重复 URL（保护固定标签页），按策略保留唯一项。",
      icon: <Trash2 size={15} aria-hidden="true" />,
    },
    {
      key: "rules",
      title: "规则引擎",
      metric: `${props.activeRulesCount} 条启用`,
      desc: "按优先级执行自定义确定性规则，支持分组、移动与豁免。",
      icon: <Zap size={15} aria-hidden="true" />,
    },
    {
      key: "domain",
      title: "同域归并",
      metric: `≥ ${props.domainMinThreshold} 页`,
      desc: "将散落的同域名标签页自动收束到统一分组。",
      icon: <Globe size={15} aria-hidden="true" />,
    },
    {
      key: "cluster",
      title: "微簇聚拢",
      metric: `${props.multiTabClustersCount} 个微簇`,
      desc: "本地结构聚拢或交由 AI 命名/建议合并，先预览后应用。",
      icon: <Layers size={15} aria-hidden="true" />,
    },
    {
      key: "architect",
      title: "AI 重组规划",
      metric: props.hasAICache
        ? `${props.aiCacheCategoryCount} 类方案`
        : "待生成",
      desc: "通过 AI Architect 生成完整目录方案，一键映射回快照。",
      icon: <Bot size={15} aria-hidden="true" />,
    },
    {
      key: "tagging",
      title: "AI 标签整理",
      metric: `${props.aiTaggedPageCount} 页已标`,
      desc: "批量为标签页打上主题/状态标签，并可按标签自动建组。",
      icon: <Tag size={15} aria-hidden="true" />,
    },
  ];

  const activeOp = ops.find((o) => o.key === selectedOp) ?? ops[0];

  const isClusterAiBlocked =
    selectedOp === "cluster" &&
    props.clusterMode === "ai" &&
    (props.refineUnavailable || props.isRefiningClusters || !!props.scopeEmpty);
  const isRunDisabled =
    !props.hasSnapshot ||
    (selectedOp === "tagging" && props.isRunningTagGroup) ||
    isClusterAiBlocked ||
    (selectedOp === "cluster" && !!props.scopeEmpty);

  const handleRunActive = () => {
    if (selectedOp === "dedup") props.onRunDedup();
    else if (selectedOp === "rules") props.onRunRules();
    else if (selectedOp === "domain") props.onRunDomainMerge();
    else if (selectedOp === "cluster") props.onRunClusterAction();
    else if (selectedOp === "architect") {
      if (props.hasAICache) props.onRunAIMap();
      else props.onGoToArchitect();
    } else if (selectedOp === "tagging") props.onRunTagGroup();
  };

  const runLabel = resolveRunButtonLabel(selectedOp, activeOp.title, props);

  return (
    <div className="flex flex-col gap-4">
      {/* Slim Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.78rem]">
          <span className="font-semibold text-foreground">
            处理范围：{props.scopeLabel}
          </span>
          <Separator orientation="vertical" className="hidden h-4 sm:block" />
          <span className="text-muted-foreground tabular-nums">
            标签 <strong className="text-foreground">{props.totalTabs}</strong>
          </span>
          <span className="text-muted-foreground tabular-nums">
            重复{" "}
            <strong
              className={
                props.totalDuplicateTabs > 0
                  ? "text-[var(--warning)]"
                  : "text-foreground"
              }
            >
              {props.totalDuplicateTabs}
            </strong>
          </span>
          <span className="text-muted-foreground tabular-nums">
            微簇{" "}
            <strong className="text-foreground">
              {props.multiTabClustersCount}
            </strong>
          </span>
          <span className="text-muted-foreground tabular-nums">
            规则{" "}
            <strong className="text-foreground">
              {props.activeRulesCount}
            </strong>
          </span>
        </div>
        <div className="flex items-center gap-2">
          {props.onGoToWorkbench && (
            <Button
              variant="ghost"
              size="xs"
              pill
              onClick={props.onGoToWorkbench}
            >
              工作台
              {(props.undoCount ?? 0) > 0 && (
                <Badge variant="subtle" size="sm" className="ml-1 text-[0.65rem]">
                  {props.undoCount} 步可撤
                </Badge>
              )}
            </Button>
          )}
          <Button
            variant="outline"
            size="xs"
            pill
            onClick={props.onOpenPipelineModal}
          >
            <Settings size={12} aria-hidden="true" />
            自定义流程
          </Button>
        </div>
      </div>

      {/* 2-Pane Split: Left Command Rail + Right Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
        <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
          <div className="px-3 py-2 text-[0.68rem] font-semibold uppercase tracking-wider text-muted-foreground">
            快捷预设
          </div>
          <div className="flex flex-col gap-1 px-2 pb-2">
            {props.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={!props.hasSnapshot}
                onClick={() => props.onRunPreset(p)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent bg-muted/50 px-2.5 py-2 text-left transition-colors hover:border-[var(--accent-border)] hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div className="min-w-0">
                  <div className="truncate text-[0.8rem] font-semibold text-foreground">
                    {p.title}
                  </div>
                  <div className="truncate text-[0.68rem] text-muted-foreground">
                    {p.subtitle}
                  </div>
                </div>
                <Play
                  size={12}
                  aria-hidden="true"
                  className="shrink-0 text-[var(--accent)]"
                />
              </button>
            ))}
          </div>

          <Separator />

          <div className="px-3 py-2 text-[0.68rem] font-semibold uppercase tracking-wider text-muted-foreground">
            单步操作
          </div>
          <div className="flex flex-col gap-0.5 px-2 pb-2">
            {ops.map((op) => {
              const isSelected = op.key === selectedOp;
              return (
                <button
                  key={op.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedOp(op.key)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 px-2.5 py-2 text-left text-[0.8rem] transition-colors",
                    isSelected
                      ? "bg-accent font-semibold text-accent-foreground"
                      : "bg-transparent text-foreground hover:bg-muted/70"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={
                        isSelected
                          ? "text-accent-foreground"
                          : "text-muted-foreground"
                      }
                    >
                      {op.icon}
                    </span>
                    <span className="truncate">{op.title}</span>
                  </span>
                  <span className="shrink-0 text-[0.68rem] text-muted-foreground tabular-nums">
                    {op.metric}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Detail Inspector */}
        <Card.Root className="flex min-h-[380px] flex-col justify-between p-6">
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-accent text-accent-foreground">
                  {activeOp.icon}
                </div>
                <div>
                  <h2 className="m-0 text-[1.05rem] font-bold text-foreground">
                    {activeOp.title}
                  </h2>
                  <p className="m-0 mt-0.5 text-[0.8rem] text-muted-foreground">
                    {activeOp.desc}
                  </p>
                </div>
              </div>
              <Badge variant="subtle" size="sm">
                {activeOp.metric}
              </Badge>
            </div>

            <Separator />

            {/* Global Strategy Switches */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SwitchRow
                variant="card"
                label="跨面板合并"
                description="允许同簇或规则跨面板合并"
                checked={props.crossPanelMerge}
                onChange={props.onToggleCrossPanelMerge}
              />
              <SwitchRow
                variant="card"
                label="创建分组标签"
                description="为整理结果自动生成父级分组"
                checked={props.createGroupTabs}
                onChange={props.onToggleCreateGroupTabs}
              />
            </div>

            {/* Op-specific controls */}
            {selectedOp === "dedup" && (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[0.74rem] font-medium text-muted-foreground">
                    重复项保留策略
                  </span>
                  <SegmentGroup
                    fullWidth
                    size="sm"
                    ariaLabel="重复项保留策略"
                    value={uiSettings?.dedupKeepStrategy || "first"}
                    onChange={(next) => setUISettings({ dedupKeepStrategy: next })}
                    options={DEDUP_KEEP_OPTIONS}
                  />
                </div>
                <SwitchRow
                  variant="inline"
                  label="自动清理空分组"
                  description="去重后移除没有子标签的空分组节点"
                  checked={!!uiSettings?.autoCleanEmptyGroups}
                  onChange={(checked) => setUISettings({ autoCleanEmptyGroups: checked })}
                />
              </div>
            )}

            {selectedOp === "rules" && (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <SwitchRow
                  variant="inline"
                  label="将启用规则作为 AI 软先验"
                  description="允许 AI Architect 参考现有规则分类意图（仅只读提示）"
                  checked={!!uiSettings?.aiArchitectUseRulePriors}
                  onChange={(checked) => setUISettings({ aiArchitectUseRulePriors: checked })}
                />
                {props.onGoToRules && (
                  <div className="flex items-center gap-2 pt-0.5">
                    <Button variant="outline" size="xs" pill onClick={props.onGoToRules}>
                      打开规则库编辑
                      <ArrowRight size={12} aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
            )}

            {selectedOp === "domain" && (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[0.74rem] font-medium text-muted-foreground">
                      匹配模式
                    </span>
                    <SegmentGroup
                      fullWidth
                      size="sm"
                      ariaLabel="同域匹配模式"
                      value={domainMergeConfig.matchMode}
                      onChange={(next) => setDomainMergeConfig({ matchMode: next })}
                      options={DOMAIN_MODE_OPTIONS}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[0.74rem] font-medium text-muted-foreground">
                      最少成组阈值
                    </span>
                    <SegmentGroup
                      fullWidth
                      size="sm"
                      ariaLabel="同域归并最少阈值"
                      value={String(Math.min(5, Math.max(2, domainMergeConfig.minThreshold || 2)))}
                      onChange={(next) => setDomainMergeConfig({ minThreshold: Number(next) })}
                      options={DOMAIN_THRESHOLD_OPTIONS}
                    />
                  </div>
                </div>
                {domainMergeConfig.matchMode === "custom" && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="process-domain-pattern"
                      className="text-[0.74rem] font-medium text-muted-foreground"
                    >
                      自定义正则 / 域名规则
                    </label>
                    <Input
                      id="process-domain-pattern"
                      size="sm"
                      value={domainMergeConfig.customPattern}
                      onChange={(e) => setDomainMergeConfig({ customPattern: e.target.value })}
                      placeholder="例如：github\\.com|gitlab\\.com"
                      className="bg-card font-mono text-[0.78rem]"
                    />
                  </div>
                )}
              </div>
            )}

            {selectedOp === "cluster" && (
              <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[0.74rem] font-medium text-muted-foreground">
                      聚拢模式
                    </span>
                    <SegmentGroup
                      fullWidth
                      size="sm"
                      ariaLabel="聚拢模式"
                      value={props.clusterMode}
                      onChange={props.onChangeClusterMode}
                      options={CLUSTER_MODE_OPTIONS}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[0.74rem] font-medium text-muted-foreground">
                      粒度{props.isCustomClusterPolicy ? " · 自定义" : ""}
                    </span>
                    <SegmentGroup
                      fullWidth
                      size="sm"
                      ariaLabel="聚拢粒度"
                      value={props.clusterGranularity}
                      onChange={props.onChangeClusterGranularity}
                      options={GRANULARITY_OPTIONS}
                    />
                  </div>
                </div>
                <div
                  className="sr-collapse-row"
                  data-open={props.clusterMode === "ai" ? "true" : "false"}
                  aria-hidden={props.clusterMode !== "ai"}
                  inert={props.clusterMode !== "ai" ? true : undefined}
                >
                  <div className="sr-collapse-inner">
                    <div className="flex flex-col gap-1.5 pt-3">
                      <span className="text-[0.74rem] font-medium text-muted-foreground">
                        输出方式
                      </span>
                      <SegmentGroup
                        fullWidth
                        size="sm"
                        ariaLabel="微簇输出方式"
                        value={props.clusterOutputMode}
                        onChange={props.onChangeClusterOutputMode}
                        options={CLUSTER_OUTPUT_OPTIONS}
                      />
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-4">
                  <Button
                    variant="outline"
                    size="xs"
                    pill
                    onClick={props.onOpenClusterInspector}
                  >
                    查看微簇详情
                  </Button>
                  {props.writeTagCount > 0 && (
                    <Button
                      variant="outline"
                      size="xs"
                      pill
                      disabled={
                        !props.hasSnapshot ||
                        Boolean(props.scopeEmpty) ||
                        props.isRefiningClusters ||
                        Boolean(props.writeTagsDisabled)
                      }
                      onClick={props.onWriteTagsOnly}
                      title="仅将高纯度微簇命名增量写入 AI 标签（不修改树状结构）"
                    >
                      <Tag size={12} aria-hidden="true" />
                      <span>仅写入标签 ({props.writeTagCount})</span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="xs"
                    pill
                    onClick={() => props.onOpenClusterSettings(props.clusterMode)}
                  >
                    <Settings size={12} aria-hidden="true" />
                    高级策略
                  </Button>
                </div>
                <div
                  className="sr-collapse-row"
                  data-open={props.isRefiningClusters && Boolean(props.refineProgress) ? "true" : "false"}
                  aria-hidden={!(props.isRefiningClusters && props.refineProgress)}
                >
                  <div className="sr-collapse-inner">
                    {props.isRefiningClusters && props.refineProgress && (
                      <div className="pt-3">
                        <RefineProgressBar
                          progress={props.refineProgress}
                          onCancel={props.onCancelAIRefine}
                        />
                      </div>
                    )}
                  </div>
                </div>
                <div
                  className="sr-collapse-row"
                  data-open={
                    props.clusterMode === "ai" && props.refineUnavailable && !props.isRefiningClusters
                      ? "true"
                      : "false"
                  }
                  aria-hidden={!(props.clusterMode === "ai" && props.refineUnavailable && !props.isRefiningClusters)}
                  inert={!(props.clusterMode === "ai" && props.refineUnavailable && !props.isRefiningClusters) ? true : undefined}
                >
                  <div className="sr-collapse-inner">
                    <div className="pt-3">
                      <Alert variant="warning">
                        当前范围暂无可交由 AI 精炼的候选微簇，可切换为「本地聚拢」或调整粒度。
                      </Alert>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedOp === "architect" && (
              <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[0.74rem] font-medium text-muted-foreground">
                    规划流程
                  </span>
                  <SegmentGroup
                    fullWidth
                    size="sm"
                    ariaLabel="AI 规划流程"
                    value={uiSettings?.aiArchitectSkipOutline ? "direct" : "outline"}
                    onChange={(next) =>
                      setUISettings({
                        aiArchitectSkipOutline: next === "direct",
                        aiArchitectFlowMode: next === "direct" ? "direct" : "outline",
                      })
                    }
                    options={[
                      { value: "outline" as const, label: "两阶段大纲" },
                      { value: "direct" as const, label: "一步直出" },
                    ]}
                  />
                </div>
                <SwitchRow
                  variant="inline"
                  label="融合 AI 标签"
                  description="使用已生成的主题标签辅助分类命名"
                  checked={uiSettings?.aiArchitectUseAiTags !== false}
                  onChange={(checked) => setUISettings({ aiArchitectUseAiTags: checked })}
                />
                <SwitchRow
                  variant="inline"
                  label="参考规则软先验"
                  description="将启用规则作为只读分类参考传给 AI"
                  checked={!!uiSettings?.aiArchitectUseRulePriors}
                  onChange={(checked) => setUISettings({ aiArchitectUseRulePriors: checked })}
                />
              </div>
            )}

            {selectedOp === "architect" && props.hasAICache && (
              <Alert
                variant="success"
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <span>
                  已缓存方案：{props.aiCacheCategoryCount} 个分类，可直接预览并应用。
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  pill
                  onClick={props.onGoToArchitect}
                >
                  打开工作台
                </Button>
              </Alert>
            )}

            {selectedOp === "tagging" && (
              <div className="flex flex-col gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-muted/40 p-4">
                <SwitchRow
                  variant="inline"
                  label="启用 AI 标签"
                  description="允许批量打标并用于后续建组与规划"
                  checked={!!aiTaggingConfig?.enabled}
                  onChange={(checked) => setAITaggingConfig({ enabled: checked })}
                />
                <SwitchRow
                  variant="inline"
                  label="联动微簇聚拢"
                  description="按高纯度标签辅助优化微簇归类"
                  checked={aiTaggingConfig?.clusterCoupling !== false}
                  onChange={(checked) => setAITaggingConfig({ clusterCoupling: checked })}
                />
                <SwitchRow
                  variant="inline"
                  label="低置信度复核"
                  description="对不确定标签二次核验后再写入"
                  checked={!!aiTaggingConfig?.verifyLowConfidenceTags}
                  onChange={(checked) => setAITaggingConfig({ verifyLowConfidenceTags: checked })}
                />
              </div>
            )}

            {selectedOp === "tagging" && props.isRunningTagGroup && (
              <Alert variant="default">
                正在执行：{props.aiTaggingPhase || "AI 标签处理中..."}
              </Alert>
            )}

            {!props.hasSnapshot && (
              <Alert variant="warning">
                请先在左侧导入 Sidebery 快照后再执行处理操作。
              </Alert>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            {selectedOp === "rules" && props.onGoToRules && (
              <Button variant="outline" size="sm" pill onClick={props.onGoToRules}>
                管理规则
              </Button>
            )}
            {selectedOp === "architect" && props.hasAICache && (
              <Button
                variant="outline"
                size="sm"
                pill
                onClick={props.onGoToArchitect}
              >
                前往 AI 规划
                <ArrowRight size={14} aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="solid"
              size="sm"
              pill
              disabled={isRunDisabled}
              onClick={handleRunActive}
            >
              {selectedOp === "architect" && !props.hasAICache ? (
                <ArrowRight size={14} aria-hidden="true" />
              ) : (
                <Play size={13} aria-hidden="true" />
              )}
              {runLabel}
            </Button>
          </div>
        </Card.Root>
      </div>
    </div>
  );
}
