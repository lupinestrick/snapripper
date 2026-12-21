"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  useConfigStore,
  DEFAULT_AI_CALL_SETTINGS,
  DEFAULT_AI_USAGE_STATS,
} from "@/store/useConfigStore";
import { AICallPreset, AIReasoningEffort } from "@/types/ai";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { SegmentGroup } from "@/components/ui/segment-group";
import { ProgressBar } from "@/components/ui/progress";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { RotateCcw, AlertTriangle } from "lucide-react";

interface DeferredNumberInputProps {
  value: number | undefined;
  onCommit: (next: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  allowEmpty?: boolean;
  fallbackValue?: number;
  placeholder?: string;
  style?: React.CSSProperties;
}

/**
 * 延迟校验数值输入框：合法值即时生效，非法值仅在停止输入超过 2 秒或失焦后自动修正填充
 */
function DeferredNumberInput({
  value,
  onCommit,
  min,
  max,
  step,
  integer = false,
  allowEmpty = false,
  fallbackValue,
  placeholder,
  style,
}: DeferredNumberInputProps) {
  const [draft, setDraft] = useState<string>(value === undefined ? "" : String(value));
  const isFocusedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(value === undefined ? "" : String(value));
    }
  }, [value]);

  useEffect(() => clearTimer, []);

  const clampValue = (num: number): number => {
    let next = num;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  const normalizeAndCommit = (rawInput: string) => {
    clearTimer();
    const raw = rawInput.trim();
    if (!raw) {
      if (allowEmpty) {
        setDraft("");
        onCommit(undefined);
      } else {
        const next = clampValue(fallbackValue ?? min ?? 0);
        setDraft(String(next));
        onCommit(next);
      }
      return;
    }

    const parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
    if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
      if (allowEmpty) {
        setDraft("");
        onCommit(undefined);
      } else {
        const next = clampValue(fallbackValue ?? min ?? 0);
        setDraft(String(next));
        onCommit(next);
      }
      return;
    }

    const next = clampValue(parsed);
    setDraft(String(next));
    onCommit(next);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextStr = e.target.value;
    setDraft(nextStr);
    clearTimer();

    const raw = nextStr.trim();
    if (!raw) {
      if (allowEmpty) {
        onCommit(undefined);
      } else {
        timerRef.current = window.setTimeout(() => normalizeAndCommit(nextStr), 2000);
      }
      return;
    }

    const parsed = integer ? (/^-?\d+$/.test(raw) ? parseInt(raw, 10) : NaN) : Number(raw);
    const hasTrailingDot = !integer && raw.endsWith(".");
    const inRange =
      !Number.isNaN(parsed) &&
      Number.isFinite(parsed) &&
      !hasTrailingDot &&
      (min === undefined || parsed >= min) &&
      (max === undefined || parsed <= max);

    if (inRange) {
      onCommit(parsed);
    } else {
      timerRef.current = window.setTimeout(() => normalizeAndCommit(nextStr), 2000);
    }
  };

  return (
    <Input
      type="number"
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      value={draft}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={() => {
        isFocusedRef.current = false;
        normalizeAndCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          normalizeAndCommit(draft);
        }
      }}
      style={style}
    />
  );
}

const CALL_PRESETS: {
  id: Exclude<AICallPreset, "custom">;
  title: string;
  summary: string;
}[] = [
  { id: "eco", title: "省流快速", summary: "低温 0.1 · 低推理 · 3 轮 · 1s 冷却" },
  { id: "balanced", title: "均衡默认", summary: "低温 0.2 · 自动推理 · 6 轮 · 120s" },
  { id: "deep", title: "深度架构", summary: "16K 输出 · 高推理 · 12 轮 · 240s" },
];

function QuickPillRow({
  options,
  isActive,
  onSelect,
}: {
  options: { label: string; value: number | undefined }[];
  isActive: (val: number | undefined) => boolean;
  onSelect: (val: number | undefined) => void;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap", marginTop: "0.1rem" }}>
      {options.map((opt) => {
        const active = isActive(opt.value);
        return (
          <button
            key={opt.label}
            type="button"
            onClick={() => onSelect(opt.value)}
            style={{
              padding: "0.18rem 0.5rem",
              borderRadius: "9999px",
              border: "1px solid",
              borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
              backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
              color: active ? "var(--accent-text)" : "var(--text-muted)",
              fontSize: "0.68rem",
              fontWeight: active ? 600 : 500,
              cursor: "pointer",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface AICallLimitsPanelProps {
  snapshotLoadStats?: { tabCount: number; clusterCount: number } | null;
  defaultAdvancedOpen?: boolean;
}

export function AICallLimitsPanel({
  snapshotLoadStats,
  defaultAdvancedOpen = false,
}: AICallLimitsPanelProps) {
  const {
    aiCallSettings,
    setAICallSettings,
    applyAICallPreset,
    aiUsageStats,
    resetTodayAIUsage,
  } = useConfigStore();
  const [advancedOpen, setAdvancedOpen] = useState(defaultAdvancedOpen);

  const callCfg = aiCallSettings || DEFAULT_AI_CALL_SETTINGS;
  const usage = aiUsageStats || DEFAULT_AI_USAGE_STATS;
  const tokensToday = (usage.promptTokensToday || 0) + (usage.completionTokensToday || 0);
  const dailyTokenLimit = callCfg.dailyTokenLimit ?? 0;

  const quotaBars: { label: string; ratio: number; tone: "accent" | "warning" | "danger" }[] = [];
  if (callCfg.dailyCallLimit > 0) {
    const ratio = Math.min(1, usage.callsToday / callCfg.dailyCallLimit);
    quotaBars.push({
      label: `日调用 ${usage.callsToday}/${callCfg.dailyCallLimit}`,
      ratio,
      tone: ratio >= 1 ? "danger" : ratio >= 0.8 ? "warning" : "accent",
    });
  }
  if (dailyTokenLimit > 0) {
    const ratio = Math.min(1, tokensToday / dailyTokenLimit);
    quotaBars.push({
      label: `日 Token ${Math.round(tokensToday / 1000).toLocaleString()}K/${Math.round(dailyTokenLimit / 1000).toLocaleString()}K`,
      ratio,
      tone: ratio >= 1 ? "danger" : ratio >= 0.8 ? "warning" : "accent",
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* 1. Scenario Presets */}
      <div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "0.45rem",
          }}
        >
          <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>场景预设</span>
          {callCfg.preset === "custom" && (
            <span
              style={{
                fontSize: "0.68rem",
                padding: "1px 7px",
                borderRadius: "9999px",
                backgroundColor: "var(--accent-subtle)",
                color: "var(--accent-text)",
                border: "1px solid var(--accent-border)",
                fontWeight: 600,
              }}
            >
              已自定义
            </span>
          )}
        </div>

        <div className="sr-cq">
          <div className="sr-grid-3" style={{ gap: "0.45rem" }}>
            {CALL_PRESETS.map((p) => {
              const active = callCfg.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyAICallPreset(p.id)}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: "0.2rem",
                    padding: "0.6rem 0.65rem",
                    borderRadius: "0.6rem",
                    border: "1px solid",
                    borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)",
                    backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                    color: active ? "var(--accent-text)" : "var(--text-main)",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "all 0.12s ease",
                  }}
                >
                  <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>{p.title}</span>
                  <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", lineHeight: 1.3 }}>
                    {p.summary}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Today's Usage Strip with Dual Quota Progress Bars */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "0.45rem",
          padding: "0.65rem 0.8rem",
          borderRadius: "0.6rem",
          backgroundColor: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", fontSize: "0.74rem", flexWrap: "wrap" }}>
            <span>
              今日调用:{" "}
              <strong style={{ color: "var(--accent-text)" }}>
                {usage.callsToday}
                {callCfg.dailyCallLimit > 0 ? ` / ${callCfg.dailyCallLimit}` : ""}
              </strong>
            </span>
            <span style={{ color: "var(--text-muted)" }}>
              Tokens: {tokensToday.toLocaleString()}
              {dailyTokenLimit > 0 ? ` / ${Math.round(dailyTokenLimit / 1000).toLocaleString()}K` : ""}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            pill
            onClick={resetTodayAIUsage}
            title="重置今日调用与 Token 计数"
            style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}
          >
            <RotateCcw size={11} />
            <span>重置</span>
          </Button>
        </div>

        {quotaBars.map((bar) => (
          <ProgressBar
            key={bar.label}
            value={Math.round(bar.ratio * 100)}
            max={100}
            tone={bar.tone}
            height="5px"
          />
        ))}
      </div>

      {/* 2.5 Snapshot Estimated Load & Guardrail */}
      {snapshotLoadStats && (
        <div
          style={{
            padding: "0.65rem 0.8rem",
            borderRadius: "0.6rem",
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap", fontSize: "0.74rem" }}>
            <span>
              当前快照预估负载：
              <strong style={{ color: "var(--text-main)" }}>{snapshotLoadStats.tabCount}</strong> 标签 → 约{" "}
              <strong style={{ color: "var(--accent-text)" }}>{snapshotLoadStats.clusterCount}</strong> 个微簇
            </span>
            <span style={{ fontSize: "0.69rem", color: "var(--text-muted)" }}>
              {snapshotLoadStats.tabCount > 600
                ? "重度体量 · 推荐深度架构"
                : snapshotLoadStats.tabCount > 200
                  ? "中等体量 · 推荐均衡默认"
                  : "轻量体量 · 省流/均衡均可"}
            </span>
          </div>

          {snapshotLoadStats.tabCount > 600 && callCfg.preset === "eco" && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.5rem",
                padding: "0.45rem 0.6rem",
                borderRadius: "0.5rem",
                backgroundColor: "var(--warning-subtle)",
                border: "1px solid var(--warning-border)",
                color: "var(--warning)",
                fontSize: "0.71rem",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                <AlertTriangle size={13} style={{ flexShrink: 0 }} />
                <span>当前快照超过 600 个标签，「省流快速」模式可能发生输出截断。</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                pill
                onClick={() => applyAICallPreset("balanced")}
                style={{ fontSize: "0.68rem" }}
              >
                切换均衡
              </Button>
            </div>
          )}
        </div>
      )}

      {/* 3. Collapsible Advanced Parameters & Guardrails */}
      <CollapsibleSection
        open={advancedOpen}
        onOpenChange={setAdvancedOpen}
        trigger={<span>高级参数与调用限制</span>}
        showChevron
        chevronPosition="right"
        style={{
          borderRadius: "0.65rem",
          border: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-surface)",
          overflow: "hidden",
        }}
        headerStyle={{
          padding: "0.6rem 0.75rem",
          borderBottom: advancedOpen ? "1px solid var(--border-subtle)" : "none",
        }}
        contentStyle={{
          padding: "0.75rem",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
          {/* Group 1: Generation Quality & Reasoning Budget */}
          <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
            <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--text-main)" }}>
              生成质量与推理预算
            </span>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", fontSize: "0.72rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <span style={{ color: "var(--text-muted)" }}>推理强度 (Reasoning Effort)</span>
                <span style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>
                  遇 max_tokens 耗尽时可调低
                </span>
              </div>
              <SegmentGroup
                size="sm"
                ariaLabel="推理强度"
                value={callCfg.reasoningEffort || "auto"}
                onChange={(val) =>
                  setAICallSettings({ reasoningEffort: val as AIReasoningEffort })
                }
                options={[
                  { value: "off", label: "关闭" },
                  { value: "auto", label: "自动" },
                  { value: "low", label: "极低" },
                  { value: "medium", label: "均衡" },
                  { value: "high", label: "深度" },
                ]}
              />
            </div>

            <SwitchRow
              label="批处理与微簇精炼自动轻量化推理"
              description="开启后，逐页打标、复核与微簇命名自动收敛为低温低推理，保留架构师的高推理预设"
              checked={callCfg.lightweightBatchMode ?? true}
              onChange={(checked) => setAICallSettings({ lightweightBatchMode: checked })}
              fontSize="0.74rem"
            />

            <div className="sr-cq">
              <div className="sr-grid-2" style={{ gap: "0.7rem" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>最大输出 Token (含推理预算)</span>
                  <DeferredNumberInput
                    integer
                    allowEmpty
                    min={128}
                    max={65536}
                    step={512}
                    placeholder="不限制 (推荐)"
                    value={callCfg.maxTokens}
                    onCommit={(next) => setAICallSettings({ maxTokens: next })}
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                  <QuickPillRow
                    options={[
                      { label: "不限", value: undefined },
                      { label: "8K", value: 8192 },
                      { label: "16K", value: 16384 },
                      { label: "32K", value: 32768 },
                    ]}
                    isActive={(val) => (val === undefined ? !callCfg.maxTokens : callCfg.maxTokens === val)}
                    onSelect={(val) => setAICallSettings({ maxTokens: val })}
                  />
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>Temperature (0 ~ 1.5)</span>
                  <DeferredNumberInput
                    step={0.05}
                    min={0}
                    max={1.5}
                    fallbackValue={DEFAULT_AI_CALL_SETTINGS.temperature}
                    value={callCfg.temperature}
                    onCommit={(next) =>
                      setAICallSettings({
                        temperature: next ?? DEFAULT_AI_CALL_SETTINGS.temperature,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                  <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", lineHeight: 1.4 }}>
                    轻任务批处理已自动锁定 ≤0.1；部分思考模型会忽略此参数
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Group 2: Context & Guardrails (6 balanced fields -> always 2x3 or 1x6) */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.65rem",
              paddingTop: "0.7rem",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--text-main)" }}>
              上下文与安全限流
            </span>

            <div className="sr-cq">
              <div className="sr-grid-2" style={{ gap: "0.7rem" }}>
                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>请求超时 (10 ~ 300 秒)</span>
                  <DeferredNumberInput
                    integer
                    min={10}
                    max={300}
                    step={10}
                    fallbackValue={DEFAULT_AI_CALL_SETTINGS.timeoutSeconds}
                    value={callCfg.timeoutSeconds}
                    onCommit={(next) =>
                      setAICallSettings({
                        timeoutSeconds: next ?? DEFAULT_AI_CALL_SETTINGS.timeoutSeconds,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>携带历史轮数 (0 ~ 20)</span>
                  <DeferredNumberInput
                    integer
                    min={0}
                    max={20}
                    fallbackValue={DEFAULT_AI_CALL_SETTINGS.maxHistoryTurns}
                    value={callCfg.maxHistoryTurns}
                    onCommit={(next) =>
                      setAICallSettings({
                        maxHistoryTurns: next ?? DEFAULT_AI_CALL_SETTINGS.maxHistoryTurns,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>冷却间隔 (0 ~ 60 秒 · 含批间节流)</span>
                  <DeferredNumberInput
                    integer
                    min={0}
                    max={60}
                    fallbackValue={DEFAULT_AI_CALL_SETTINGS.minIntervalSeconds}
                    value={callCfg.minIntervalSeconds}
                    onCommit={(next) =>
                      setAICallSettings({
                        minIntervalSeconds: next ?? DEFAULT_AI_CALL_SETTINGS.minIntervalSeconds,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                </label>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>上下文上限 (K · 默认 128K)</span>
                  <DeferredNumberInput
                    integer
                    min={8}
                    max={2048}
                    step={16}
                    fallbackValue={128}
                    value={Math.round((callCfg.maxContextTokens || 131072) / 1024)}
                    onCommit={(next) =>
                      setAICallSettings({
                        maxContextTokens: (next ?? 128) * 1024,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                  <QuickPillRow
                    options={[
                      { label: "64K", value: 64 },
                      { label: "128K", value: 128 },
                      { label: "256K", value: 256 },
                      { label: "512K", value: 512 },
                    ]}
                    isActive={(k) => Math.round((callCfg.maxContextTokens || 131072) / 1024) === k}
                    onSelect={(k) => k !== undefined && setAICallSettings({ maxContextTokens: k * 1024 })}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>每日调用上限 (0 = 不限)</span>
                  <DeferredNumberInput
                    integer
                    min={0}
                    max={10000}
                    step={10}
                    fallbackValue={0}
                    value={callCfg.dailyCallLimit}
                    onCommit={(next) =>
                      setAICallSettings({
                        dailyCallLimit: next ?? 0,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                  <QuickPillRow
                    options={[
                      { label: "不限", value: 0 },
                      { label: "50", value: 50 },
                      { label: "200", value: 200 },
                      { label: "500", value: 500 },
                    ]}
                    isActive={(v) => (callCfg.dailyCallLimit ?? 0) === v}
                    onSelect={(v) => v !== undefined && setAICallSettings({ dailyCallLimit: v })}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                  <span style={{ color: "var(--text-muted)" }}>每日 Token 预算 (K · 0 = 不限)</span>
                  <DeferredNumberInput
                    integer
                    min={0}
                    max={50000}
                    step={100}
                    fallbackValue={0}
                    value={Math.round((callCfg.dailyTokenLimit ?? 0) / 1000)}
                    onCommit={(next) =>
                      setAICallSettings({
                        dailyTokenLimit: (next ?? 0) * 1000,
                      })
                    }
                    style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                  />
                  <QuickPillRow
                    options={[
                      { label: "不限", value: 0 },
                      { label: "500K", value: 500 },
                      { label: "2M", value: 2000 },
                      { label: "5M", value: 5000 },
                    ]}
                    isActive={(k) => Math.round((callCfg.dailyTokenLimit ?? 0) / 1000) === k}
                    onSelect={(k) => k !== undefined && setAICallSettings({ dailyTokenLimit: k * 1000 })}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </CollapsibleSection>
    </div>
  );
}
