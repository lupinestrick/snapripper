"use client";

import React from "react";
import { RotateCcw, Settings, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SegmentGroup } from "@/components/ui/segment-group";
import { SwitchRow } from "@/components/ui/switch";
import {
  DEFAULT_CLUSTER_POLICY,
  applyGranularityPreset,
  type ClusterCompressionReport,
  type ClusterGranularity,
  type ClusterPathBucketMode,
  type ClusterPolicy,
  matchClusterPolicyPreset,
} from "@/types/ai";
import { refineCandidates } from "@/services/aiClusterRefineService";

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
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem",
        marginBottom: "0.6rem",
      }}
    >
      <h3
        style={{
          margin: 0,
          fontSize: "0.8rem",
          fontWeight: 700,
          color: "var(--text-main)",
          letterSpacing: "0.01em",
        }}
      >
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
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.75rem",
        padding: "0.55rem 0.75rem",
        borderRadius: "0.65rem",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)" }}>{label}</div>
        <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: "1px" }}>{hint}</div>
      </div>

      <div className="sr-stepper" style={{ flexShrink: 0 }}>
        <button
          type="button"
          className="sr-stepper-btn"
          aria-label={`减少${label}`}
          disabled={value <= min}
          onClick={() => onChange(clampNext(value - step))}
        >
          −
        </button>
        <span
          className="sr-stepper-input"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            minWidth: "46px",
            fontSize: "0.8rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
          }}
        >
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
          style={{
            width: "min(560px, 94vw)",
            maxHeight: "88vh",
            borderRadius: "1rem",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            border: "1px solid var(--border-card)",
            backgroundColor: "var(--bg-card)",
            boxShadow: "0 18px 48px rgba(0, 0, 0, 0.2)",
          }}
        >
          {/* Header */}
          <header
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.65rem",
              padding: "0.9rem 1.25rem",
              background: "var(--bg-surface)",
              borderBottom: "1px solid var(--border-subtle)",
            }}
          >
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: "0.6rem",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                color: "var(--accent)",
                flexShrink: 0,
              }}
            >
              <Settings size={15} />
            </div>
            <Dialog.Title
              style={{
                flex: 1,
                fontSize: "0.95rem",
                fontWeight: 700,
                color: "var(--text-main)",
                margin: 0,
              }}
            >
              微簇聚拢设置
            </Dialog.Title>
            {matchedPreset === "custom" && (
              <Badge
                variant="subtle"
                size="sm"
                style={{ backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" }}
              >
                自定义
              </Badge>
            )}
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" title="关闭设置" style={{ width: 28, height: 28, padding: 0 }}>
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          {/* Body: 4 structured sections */}
          <div
            style={{
              padding: "1.15rem 1.25rem",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "1.15rem",
            }}
          >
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

              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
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

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.65rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)" }}>
                      路径分桶策略
                    </div>
                    <div style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: "1px" }}>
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
            <section style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "1rem" }}>
              <SectionTitle>结构保护</SectionTitle>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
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
                <div
                  style={{
                    marginTop: "0.85rem",
                    padding: "0.7rem 0.8rem",
                    borderRadius: "0.65rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    display: "grid",
                    gap: "0.5rem",
                    fontSize: "0.78rem",
                  }}
                >
                  <div style={{ fontWeight: 600, color: "var(--text-main)" }}>
                    单独细分零散长尾簇（本地）
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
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
                      <details>
                        <summary style={{ cursor: "pointer", color: "var(--text-muted)" }}>
                          查看本地细分：{props.tailReport.clusters.length} 簇 · {props.tailReport.totalTabs} 项
                        </summary>
                        <ul style={{ maxHeight: 140, overflowY: "auto", color: "var(--text-muted)", margin: "0.4rem 0 0", paddingLeft: "1.1rem" }}>
                          {props.tailReport.clusters.map((c) => (
                            <li key={c.id}>
                              {c.labelHint} · {c.tabCount} 项
                            </li>
                          ))}
                        </ul>
                      </details>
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
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 3. AI 聚拢 */}
            <section style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "1rem" }}>
              <SectionTitle>AI 聚拢</SectionTitle>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.55rem", marginBottom: "0.75rem" }}>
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
                      style={{
                        textAlign: "left",
                        padding: "0.65rem 0.8rem",
                        borderRadius: "0.7rem",
                        border: active ? "1.5px solid var(--accent)" : "1px solid var(--border-subtle)",
                        backgroundColor: active ? "color-mix(in srgb, var(--accent) 8%, transparent)" : "var(--bg-surface)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                      }}
                    >
                      <span style={{ fontSize: "0.8rem", fontWeight: 600, color: active ? "var(--accent)" : "var(--text-main)" }}>
                        {goal.title}
                      </span>
                      <span style={{ fontSize: "0.7rem", color: "var(--text-muted)", lineHeight: 1.35 }}>
                        {goal.desc}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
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
            <section style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "1rem" }}>
              <SectionTitle>跨模块联动</SectionTitle>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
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
          <footer
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "0.65rem",
              padding: "0.8rem 1.25rem",
              background: "var(--bg-surface)",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <Dialog.Description
              aria-live="polite"
              style={{
                margin: 0,
                fontSize: "0.73rem",
                color: "var(--text-muted)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              预计 {props.clusterReport?.clusters.length ?? 0} 簇 · 多标签 {props.multiTabClustersCount} 组 · 长尾 {props.tailTabCount} 页 · AI 摘要 {props.refineCount} 个
            </Dialog.Description>

            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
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
