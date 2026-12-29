"use client";

import React from "react";
import { RotateCcw, Settings, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SegmentGroup } from "@/components/ui/segment-group";
import { SwitchRow } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  DEFAULT_CLUSTER_POLICY,
  applyGranularityPreset,
  type ClusterCompressionReport,
  type ClusterGranularity,
  type ClusterPathBucketMode,
  type ClusterPolicy,
  matchClusterPolicyPreset,
} from "@/types/ai";
import { refineCandidates, type RefineProgress } from "@/services/aiClusterRefineService";
import { RefineProgressBar } from "./RefineProgressBar";

interface ClusterSettingsModalProps {
  open: boolean;
  onClose: () => void;

  policy: ClusterPolicy;
  onChangePolicy: (next: ClusterPolicy) => void;

  refineGoal: "names" | "names-and-merges";
  onChangeRefineGoal: (goal: "names" | "names-and-merges") => void;
  refineIncludeTitles: boolean;
  onChangeRefineIncludeTitles: (checked: boolean) => void;
  refineIncludeTailClusters: boolean;
  onChangeRefineIncludeTailClusters: (checked: boolean) => void;
  refineProtectHubDomains: boolean;
  onChangeRefineProtectHubDomains: (checked: boolean) => void;
  refineDefaultSyncTags: boolean;
  onChangeRefineDefaultSyncTags: (checked: boolean) => void;

  clusterCoupling: boolean;
  onChangeClusterCoupling: (checked: boolean) => void;

  clusterReport: ClusterCompressionReport | null;
  multiTabClustersCount: number;
  refineCount: number;
  tailTabCount: number;

  tailReport: ClusterCompressionReport | null;
  tailSelectionId: string | null;
  onToggleTailSelection: (id: string) => void;
  isRefiningClusters: boolean;
  refineProgress?: RefineProgress | null;
  onCancelAIRefine?: () => void;
  onRefineTailCluster: (report: ClusterCompressionReport) => void;
}

const PRESET_OPTIONS: Array<{ value: ClusterGranularity; label: string }> = [
  { value: "coarse", label: "粗略" },
  { value: "balanced", label: "均衡" },
  { value: "fine", label: "精细" },
];

const PATH_BUCKET_OPTIONS: Array<{ value: ClusterPathBucketMode; label: string }> = [
  { value: "domain", label: "仅主域名" },
  { value: "platform", label: "平台细分" },
  { value: "segment", label: "路径首段" },
];

function SectionTitle({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="mb-[0.6rem] flex items-center justify-between gap-2">
      <h3 className="m-0 text-[0.8rem] font-bold tracking-[0.01em] text-foreground">
        {children}
      </h3>
      {extra}
    </div>
  );
}

function StepperRow({
  label,
  hint,
  value,
  display,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  display?: string;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
}) {
  const clampNext = (v: number) => {
    const rounded = step < 1 ? Number(v.toFixed(2)) : Math.round(v);
    return Math.min(max, Math.max(min, rounded));
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-[0.55rem]">
      <div className="min-w-0">
        <div className="text-[0.8rem] font-semibold text-foreground">{label}</div>
        <div className="mt-px text-[0.7rem] text-muted-foreground">{hint}</div>
      </div>

      <div className="sr-stepper shrink-0">
        <button
          type="button"
          className="sr-stepper-btn"
          aria-label={`减少${label}`}
          disabled={value <= min}
          onClick={() => onChange(clampNext(value - step))}
        >
          −
        </button>
        <span className="sr-stepper-input inline-flex min-w-[46px] items-center justify-center text-[0.8rem] font-semibold tabular-nums">
          {display ?? value}
        </span>
        <button
          type="button"
          className="sr-stepper-btn"
          aria-label={`增加${label}`}
          disabled={value >= max}
          onClick={() => onChange(clampNext(value + step))}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function ClusterSettingsModal(props: ClusterSettingsModalProps) {
  const { policy, onChangePolicy } = props;
  const matchedPreset = matchClusterPolicyPreset(policy);
  const tailClusters =
    props.clusterReport?.clusters.filter((c) => c.cohesionReason === "tail_misc") || [];

  const updatePolicy = (partial: Partial<ClusterPolicy>) => {
    onChangePolicy({ ...policy, ...partial });
  };

  const handleResetDefaults = () => {
    onChangePolicy({ ...DEFAULT_CLUSTER_POLICY });
    props.onChangeRefineGoal("names-and-merges");
    props.onChangeRefineIncludeTitles(true);
    props.onChangeRefineIncludeTailClusters(false);
    props.onChangeRefineProtectHubDomains(true);
    props.onChangeRefineDefaultSyncTags(true);
    props.onChangeClusterCoupling(true);
  };

  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner style={{ zIndex: 140 }}>
        <Dialog.Content
          className="w-[min(560px,94vw)] max-h-[88vh]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {/* Header */}
          <header className="flex items-center gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.9rem]">
            <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[0.6rem] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
              <Settings size={15} />
            </div>
            <Dialog.Title className="m-0 flex-1 text-[0.95rem] font-bold text-foreground">
              微簇聚拢设置
            </Dialog.Title>
            {matchedPreset === "custom" && (
              <Badge variant="subtle" size="sm" className="bg-accent text-accent-foreground">
                自定义
              </Badge>
            )}
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" title="关闭设置" className="h-7 w-7 p-0">
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          {/* Body: 4 structured sections */}
          <div className="flex flex-col gap-[1.15rem] overflow-y-auto px-5 py-[1.15rem]">
            {/* 1. 基础聚拢 */}
            <section>
              <SectionTitle
                extra={
                  <SegmentGroup
                    value={matchedPreset === "custom" ? "balanced" : matchedPreset}
                    onChange={(preset) => onChangePolicy(applyGranularityPreset(policy, preset))}
                    options={PRESET_OPTIONS}
                    size="sm"
                    ariaLabel="聚拢预设"
                  />
                }
              >
                基础聚拢
              </SectionTitle>

              <div className="flex flex-col gap-2">
                <StepperRow
                  label="最小成组页数"
                  hint="低于此数量的散页不单独成组，避免产生碎组"
                  value={policy.minClusterSize}
                  min={2}
                  max={6}
                  step={1}
                  onChange={(minClusterSize) => updatePolicy({ minClusterSize })}
                />
                <StepperRow
                  label="语义相似度阈值"
                  hint="数值越高越严格，越低越容易把相近标题归为一簇"
                  value={policy.simThreshold}
                  display={policy.simThreshold.toFixed(2)}
                  min={0.1}
                  max={0.6}
                  step={0.05}
                  onChange={(simThreshold) => updatePolicy({ simThreshold })}
                />
                <StepperRow
                  label="最大微簇预算"
                  hint="超出预算的小微簇会折叠为长尾汇总（tail_misc）"
                  value={policy.maxClusters}
                  min={10}
                  max={120}
                  step={4}
                  onChange={(maxClusters) => updatePolicy({ maxClusters })}
                />

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-[0.55rem]">
                  <div>
                    <div className="text-[0.8rem] font-semibold text-foreground">
                      路径分桶策略
                    </div>
                    <div className="mt-px text-[0.7rem] text-muted-foreground">
                      控制 URL 路径如何参与初步分桶
                    </div>
                  </div>
                  <SegmentGroup
                    value={policy.pathBucketMode}
                    onChange={(pathBucketMode) => updatePolicy({ pathBucketMode })}
                    options={PATH_BUCKET_OPTIONS}
                    size="sm"
                    ariaLabel="路径分桶策略"
                  />
                </div>
              </div>
            </section>

            {/* 2. 结构保护 */}
            <section className="border-t border-[var(--border-subtle)] pt-4">
              <SectionTitle>结构保护</SectionTitle>
              <div className="flex flex-col gap-[0.65rem]">
                <SwitchRow
                  label="保护原生折叠组"
                  description="保持用户已建立的折叠组完整，不参与重新聚拢。"
                  checked={policy.protectGroupSubtrees}
                  onChange={(protectGroupSubtrees) => updatePolicy({ protectGroupSubtrees })}
                />
                <SwitchRow
                  label="保护嵌套子树"
                  description="关闭后，未分组的父子标签树会拆开参与重新聚拢（仍保留原生折叠组）。"
                  checked={policy.protectTreeSubtrees}
                  onChange={(protectTreeSubtrees) => updatePolicy({ protectTreeSubtrees })}
                />
              </div>

              {tailClusters.length > 0 && (
                <div className="mt-[0.85rem] grid gap-2 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.8rem] py-[0.7rem] text-[0.78rem]">
                  <div className="font-semibold text-foreground">
                    单独细分零散长尾簇（本地）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {tailClusters.map((c) => {
                      const selected = !!props.tailReport && props.tailSelectionId === c.id;
                      return (
                        <Button
                          key={c.id}
                          size="xs"
                          variant={selected ? "subtle" : "outline"}
                          disabled={props.isRefiningClusters}
                          aria-pressed={selected}
                          onClick={() => props.onToggleTailSelection(c.id)}
                        >
                          {c.labelHint} · {c.tabCount} 项
                        </Button>
                      );
                    })}
                  </div>
                  {props.tailReport && (
                    <>
                      <CollapsibleSection
                        chevronPosition="left"
                        trigger={
                          <span className="text-[0.78rem] text-muted-foreground">
                            查看本地细分：{props.tailReport.clusters.length} 簇 · {props.tailReport.totalTabs} 项
                          </span>
                        }
                      >
                        <ul className="m-0 mt-[0.4rem] max-h-[140px] overflow-y-auto pl-[1.1rem] text-muted-foreground">
                          {props.tailReport.clusters.map((c) => (
                            <li key={c.id}>
                              {c.labelHint} · {c.tabCount} 项
                            </li>
                          ))}
                        </ul>
                      </CollapsibleSection>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={props.isRefiningClusters || !refineCandidates(props.tailReport).length}
                        onClick={() => props.onRefineTailCluster(props.tailReport!)}
                      >
                        <Sparkles size={12} />
                        <span>
                          {props.isRefiningClusters
                            ? "AI 精炼中…"
                            : `用 AI 精炼此簇（${refineCandidates(props.tailReport).length} 个摘要）`}
                        </span>
                      </Button>
                      {props.isRefiningClusters && props.refineProgress && (
                        <RefineProgressBar
                          progress={props.refineProgress}
                          onCancel={props.onCancelAIRefine}
                        />
                      )}
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 3. AI 聚拢 */}
            <section className="border-t border-[var(--border-subtle)] pt-4">
              <SectionTitle>AI 聚拢</SectionTitle>
              <div className="mb-3 grid grid-cols-2 gap-[0.55rem]">
                {(
                  [
                    { key: "names", title: "仅命名", desc: "优化微簇名称，保持原分组" },
                    { key: "names-and-merges", title: "命名并建议合并", desc: "优化名称并给出合并建议" },
                  ] as const
                ).map((goal) => {
                  const active = props.refineGoal === goal.key;
                  return (
                    <button
                      key={goal.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => props.onChangeRefineGoal(goal.key)}
                      className={cn(
                        "flex cursor-pointer flex-col gap-[0.2rem] rounded-[0.7rem] px-[0.8rem] py-[0.65rem] text-left",
                        active
                          ? "border-[1.5px] border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]"
                          : "border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                      )}
                    >
                      <span
                        className={cn(
                          "text-[0.8rem] font-semibold",
                          active ? "text-[var(--accent)]" : "text-foreground"
                        )}
                      >
                        {goal.title}
                      </span>
                      <span className="text-[0.7rem] leading-[1.35] text-muted-foreground">
                        {goal.desc}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-[0.65rem]">
                <SwitchRow
                  label="发送样例页面标题"
                  description="关闭后仅发送域名、数量和面板名，进一步保护隐私并省 Token。"
                  checked={props.refineIncludeTitles}
                  onChange={props.onChangeRefineIncludeTitles}
                />
                <SwitchRow
                  label="允许 AI 处理零散长尾簇"
                  description="默认关闭以控制 Token；开启后 tail_misc 也会一并发送给 AI 命名。"
                  checked={props.refineIncludeTailClusters}
                  onChange={props.onChangeRefineIncludeTailClusters}
                />
              </div>
            </section>

            {/* 4. 跨模块联动 */}
            <section className="border-t border-[var(--border-subtle)] pt-4">
              <SectionTitle>跨模块联动</SectionTitle>
              <div className="flex flex-col gap-[0.65rem]">
                <SwitchRow
                  label="耦合 AI 主题标签先验"
                  description="开启后，已有主题标签会参与本地长尾捞回和 AI 精炼上下文。"
                  checked={props.clusterCoupling}
                  onChange={props.onChangeClusterCoupling}
                />
                <SwitchRow
                  label="多主题门户站防误标保护"
                  description="跳过 GitHub、Bilibili、YouTube 等门户站的整簇标签直写，改由逐页细标处理。"
                  checked={props.refineProtectHubDomains}
                  onChange={props.onChangeRefineProtectHubDomains}
                />
                <SwitchRow
                  label="预览时默认同步高纯度簇标签"
                  description="在 AI 命名审核弹窗中默认勾选“同步写入高纯度簇标签”。"
                  checked={props.refineDefaultSyncTags}
                  onChange={props.onChangeRefineDefaultSyncTags}
                />
              </div>
            </section>
          </div>

          {/* Footer with live telemetry readout */}
          <footer className="flex flex-wrap items-center justify-between gap-[0.65rem] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.8rem]">
            <Dialog.Description
              aria-live="polite"
              className="m-0 text-[0.73rem] text-muted-foreground tabular-nums"
            >
              预计 {props.clusterReport?.clusters.length ?? 0} 簇 · 多标签 {props.multiTabClustersCount} 组 · 长尾 {props.tailTabCount} 页 · AI 摘要 {props.refineCount} 个
            </Dialog.Description>

            <div className="flex items-center gap-[0.45rem]">
              <Button variant="ghost" size="xs" pill onClick={handleResetDefaults}>
                <RotateCcw size={12} />
                <span>恢复默认</span>
              </Button>
              <Button variant="solid" size="sm" pill onClick={props.onClose}>
                完成
              </Button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
