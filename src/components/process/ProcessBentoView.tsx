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
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "0.3rem",
        padding: "3px 9px",
        borderRadius: "9999px",
        fontSize: "var(--font-caption)",
        fontWeight: active ? 600 : 500,
        border: "1px solid",
        borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
        backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
        color: active ? "var(--accent-text)" : "var(--text-muted)",
        cursor: "pointer",
        transition: "all 0.14s ease",
      }}
    >
      <Check size={11} style={{ opacity: active ? 1 : 0.25 }} />
      <span>{label}</span>
    </button>
  );
}

function toneBadgeStyle(tone: "danger" | "success" | "accent" | "neutral"): React.CSSProperties {
  if (tone === "danger") {
    return { backgroundColor: "var(--danger-subtle)", color: "var(--danger)" };
  }
  if (tone === "success") {
    return { backgroundColor: "var(--success-subtle)", color: "var(--success)" };
  }
  if (tone === "accent") {
    return { backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" };
  }
  return {};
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
      style={{
        width: size,
        height: size,
        borderRadius: "10px",
        backgroundColor: accent ? "var(--accent-subtle)" : "var(--bg-subtle)",
        color: accent ? "var(--accent)" : "var(--text-muted)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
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
      title: "URL 去重",
      description: "保持原有树形结构不变，安全清理重复打开的相同页面。",
      metric: p.totalDuplicateTabs > 0 ? `${p.totalDuplicateTabs} 重复` : "无重复",
      tone: (p.totalDuplicateTabs > 0 ? "danger" : "success") as "danger" | "success",
      icon: <Trash2 size={16} />,
      actionLabel: "预览清理",
      onClick: p.onRunDedup,
    },
    {
      key: "rules",
      title: "规则分组",
      description: "按已启用的分类规则，将匹配的标签自动归组或移入目标面板。",
      metric: `${p.activeRulesCount} 条启用`,
      tone: "neutral" as const,
      icon: <FolderPlus size={16} />,
      actionLabel: "预览分组",
      onClick: p.onRunRules,
    },
    {
      key: "domain",
      title: "同域名合并",
      description: "把同一主域名下的散落标签页聚合成折叠组，减少根目录杂乱。",
      metric: `阈值 ≥${p.domainMinThreshold}`,
      tone: "neutral" as const,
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
    <div className="sr-cq" style={{ display: "flex", flexDirection: "column", gap: "0.95rem" }}>
      {/* Top KPI Row: 1 col (<480), 2x2 (480–819), 4 cols (>=820) */}
      <div className="sr-grid-2 sr-grid-2--four-wide" style={{ gap: "0.7rem" }}>
        {[
          {
            label: "当前标签总数",
            value: p.totalTabs.toLocaleString(),
            sub: `作用范围：${p.scopeLabel}`,
            color: "var(--text-main)",
          },
          {
            label: "可清理重复",
            value: p.totalDuplicateTabs.toLocaleString(),
            sub: p.totalDuplicateTabs > 0 ? "建议先执行 URL 去重" : "快照已无重复项",
            color: p.totalDuplicateTabs > 0 ? "var(--danger)" : "var(--success)",
          },
          {
            label: "已启用规则",
            value: String(p.activeRulesCount),
            sub: "自动匹配与分流",
            color: "var(--text-main)",
          },
          {
            label: "待聚拢微簇",
            value: String(p.multiTabClustersCount),
            sub: `AI 摘要可用 ${p.refineCount}`,
            color: "var(--accent-text)",
          },
        ].map((kpi) => {
          const isClusterKpi = kpi.label === "待聚拢微簇";
          return (
            <div
              key={kpi.label}
              role={isClusterKpi ? "button" : undefined}
              tabIndex={isClusterKpi ? 0 : undefined}
              title={isClusterKpi ? "点击查看与调整预聚类微簇" : undefined}
              onClick={isClusterKpi ? p.onOpenClusterInspector : undefined}
              onKeyDown={
                isClusterKpi
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        p.onOpenClusterInspector();
                      }
                    }
                  : undefined
              }
              style={{
                padding: "0.85rem 1rem",
                borderRadius: "0.85rem",
                border: "1px solid var(--border-card)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                flexDirection: "column",
                gap: "0.2rem",
                minWidth: 0,
                cursor: isClusterKpi ? "pointer" : "default",
                transition: isClusterKpi ? "border-color 0.14s ease, background-color 0.14s ease" : undefined,
              }}
              onMouseEnter={
                isClusterKpi
                  ? (e) => {
                      e.currentTarget.style.borderColor = "var(--accent-border)";
                      e.currentTarget.style.backgroundColor = "var(--bg-card)";
                    }
                  : undefined
              }
              onMouseLeave={
                isClusterKpi
                  ? (e) => {
                      e.currentTarget.style.borderColor = "var(--border-card)";
                      e.currentTarget.style.backgroundColor = "var(--bg-surface)";
                    }
                  : undefined
              }
            >
              <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>{kpi.label}</span>
              <span
                style={{
                  fontSize: "1.45rem",
                  fontWeight: 700,
                  color: kpi.color,
                  letterSpacing: "-0.02em",
                  fontVariantNumeric: "tabular-nums",
                  lineHeight: 1.15,
                }}
              >
                {kpi.value}
              </span>
              <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>{kpi.sub}</span>
            </div>
          );
        })}
      </div>

      {/* Featured Bento Card: Unified Clustering (stacks cleanly below 680px) */}
      <section
        className="sr-process-hero"
        style={{
          padding: "1.2rem 1.35rem",
          borderRadius: "1rem",
          border: "1px solid var(--accent-border)",
          backgroundColor: "var(--bg-card)",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
            <IconCircle accent size={36}>
              {isAI ? <Sparkles size={16} /> : <Layers size={16} />}
            </IconCircle>
            <h2 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 700, color: "var(--text-main)" }}>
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
              style={{ ...toneBadgeStyle("accent"), cursor: "pointer" }}
            >
              {isAI ? `AI 摘要 ${p.refineCount}` : `${p.multiTabClustersCount} 组 · 0 Token`}
            </Badge>
          </div>
          <p
            style={{
              margin: 0,
              fontSize: "0.78rem",
              color: "var(--text-muted)",
              lineHeight: 1.5,
              minHeight: "3em",
            }}
          >
            {isAI
              ? "已切换至 AI 聚拢模式。将发送微簇摘要给 AI 优化命名与合并建议，所有变更需确认 DIFF 后才会写入。"
              : "当前为本地快速聚拢模式，零 Token 消耗。如需更贴合主题的命名与合并建议，可切换「AI 聚拢」。"}
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
            <StrategyPill label="跨面板聚合" active={p.crossPanelMerge} onClick={p.onToggleCrossPanelMerge} />
            <StrategyPill label="原生折叠组" active={p.createGroupTabs} onClick={p.onToggleCreateGroupTabs} />
          </div>
        </div>

        <div
          style={{
            padding: "0.85rem",
            borderRadius: "0.85rem",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: "0.7rem",
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", minWidth: 0 }}>
              <span style={{ fontSize: "0.74rem", fontWeight: 600, color: "var(--text-muted)" }}>聚拢方式</span>
              {p.isCustomClusterPolicy && (
                <Badge
                  variant="subtle"
                  size="sm"
                  style={{
                    backgroundColor: "var(--accent-subtle)",
                    color: "var(--accent-text)",
                    fontSize: "0.64rem",
                  }}
                >
                  自定义
                </Badge>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.2rem", flexShrink: 0 }}>
              <Button
                variant="ghost"
                size="xs"
                pill
                onClick={p.onOpenClusterInspector}
                style={{ height: 24, padding: "0 8px", fontSize: "0.7rem" }}
              >
                <Layers size={12} />
                <span>查看微簇</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                pill
                onClick={() => p.onOpenClusterSettings(isAI ? "ai" : "local")}
                style={{ height: 24, padding: "0 8px", fontSize: "0.7rem" }}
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
            style={{ width: "100%", backgroundColor: "var(--accent-solid)", color: "var(--accent-fg)", fontWeight: 600 }}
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
            style={{
              padding: "1rem 1.1rem",
              borderRadius: "0.9rem",
              border: "1px solid var(--border-card)",
              backgroundColor: "var(--bg-surface)",
              textAlign: "left",
              cursor: scopeEmpty ? "not-allowed" : "pointer",
              opacity: scopeEmpty ? 0.6 : 1,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: "0.85rem",
              minWidth: 0,
              transition: "border-color 0.14s ease, background-color 0.14s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = "var(--accent-border)";
              e.currentTarget.style.backgroundColor = "var(--bg-card)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = "var(--border-card)";
              e.currentTarget.style.backgroundColor = "var(--bg-surface)";
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.4rem" }}>
                <IconCircle size={32}>{item.icon}</IconCircle>
                <Badge variant="subtle" size="sm" style={toneBadgeStyle(item.tone)}>
                  {item.metric}
                </Badge>
              </div>
              <div style={{ fontSize: "0.94rem", fontWeight: 700, color: "var(--text-main)", marginTop: "0.15rem" }}>
                {item.title}
              </div>
              <p style={{ margin: 0, fontSize: "0.74rem", color: "var(--text-muted)", lineHeight: 1.48 }}>
                {item.description}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", fontSize: "0.72rem", fontWeight: 600, color: "var(--accent-text)" }}>
              <span>{item.actionLabel}</span>
              <ArrowRight size={12} />
            </div>
          </button>
        ))}
      </div>

      {/* Bottom Row: AI Extensions + Quick Pipeline (adaptive columns, no orphan column) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
          gap: "0.75rem",
        }}
      >
        {aiCards.map((item) => (
          <button
            key={item.key}
            type="button"
            disabled={item.disabled}
            onClick={item.onClick}
            style={{
              padding: "0.95rem 1.05rem",
              borderRadius: "0.9rem",
              border: "1px solid var(--border-card)",
              backgroundColor: "var(--bg-surface)",
              textAlign: "left",
              cursor: item.disabled ? "not-allowed" : "pointer",
              opacity: item.disabled ? 0.6 : 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
              minWidth: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", minWidth: 0 }}>
              <IconCircle size={32}>{item.icon}</IconCircle>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.88rem", fontWeight: 700, color: "var(--text-main)" }}>
                    {item.title}
                  </span>
                  <Badge variant="subtle" size="sm" style={toneBadgeStyle(item.tone)}>
                    {item.metric}
                  </Badge>
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px", lineHeight: 1.4 }}>
                  {item.description}
                </div>
              </div>
            </div>
            <ArrowRight size={14} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          </button>
        ))}

        <div
          style={{
            padding: "0.95rem 1.05rem",
            borderRadius: "0.9rem",
            border: "1px dashed var(--border-subtle)",
            backgroundColor: "var(--bg-surface)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            gap: "0.6rem",
            minWidth: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.4rem" }}>
            <span style={{ fontSize: "0.82rem", fontWeight: 700, color: "var(--text-main)" }}>
              组合流水线
            </span>
            <Button variant="ghost" size="xs" pill onClick={p.onOpenPipelineModal} style={{ fontSize: "0.7rem" }}>
              自定义
            </Button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
            {p.presets.map((preset) => (
              <Button
                key={preset.id}
                variant="outline"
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
        </div>
      </div>
    </div>
  );
}
