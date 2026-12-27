"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  useConfigStore,
  DEFAULT_AI_CALL_SETTINGS,
  getTodayAIUsage,
} from "@/store/useConfigStore";
import { AICallPreset } from "@/types/ai";
import { THINKING_EFFORT_OPTIONS } from "@/constants/thinkingEffort";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { SegmentGroup } from "@/components/ui/segment-group";
import { ProgressBar } from "@/components/ui/progress";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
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
  className?: string;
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
  className,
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
      className={className}
      style={style}
    />
  );
}

const CALL_PRESETS: {
  id: Exclude<AICallPreset, "custom">;
  title: string;
  summary: string;
}[] = [
  { id: "eco", title: "省流快速", summary: "低温 0.1 · 低思考 · 3 轮 · 1s 冷却" },
  { id: "balanced", title: "均衡默认", summary: "低温 0.2 · 自动思考 · 6 轮 · 120s" },
  { id: "deep", title: "深度架构", summary: "16K 输出 · 高思考 · 12 轮 · 240s" },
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
    <div className="mt-[0.1rem] flex flex-wrap items-center gap-[0.3rem]">
      {options.map((opt) => {
        const active = isActive(opt.value);
        return (
          <button
            key={opt.label}
            type="button"
            onClick={() => onSelect(opt.value)}
            className={cn(
              "cursor-pointer rounded-full border px-2 py-[0.18rem] text-[0.68rem]",
              active
                ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
                : "border-[var(--border-subtle)] bg-card font-medium text-muted-foreground"
            )}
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
  // COR(88): normalize across midnight so yesterday's counts never display.
  const usage = getTodayAIUsage(aiUsageStats);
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
    <div className="flex flex-col gap-4">
      {/* 1. Scenario Presets */}
      <div>
        <div className="mb-[0.45rem] flex items-center justify-between">
          <span className="text-[0.78rem] font-semibold">场景预设</span>
          {callCfg.preset === "custom" && (
            <span className="rounded-full border border-[var(--accent-border)] bg-accent px-[7px] py-px text-[0.68rem] font-semibold text-accent-foreground">
              已自定义
            </span>
          )}
        </div>

        <div className="sr-cq">
          <div className="sr-grid-3 gap-[0.45rem]">
            {CALL_PRESETS.map((p) => {
              const active = callCfg.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyAICallPreset(p.id)}
                  className={cn(
                    "flex cursor-pointer flex-col items-start gap-[0.2rem] rounded-[0.6rem] border px-[0.65rem] py-[0.6rem] text-left transition-all duration-[120ms] ease-in-out",
                    active
                      ? "border-[var(--accent-solid)] bg-accent text-accent-foreground"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-foreground"
                  )}
                >
                  <span className="text-[0.78rem] font-semibold">{p.title}</span>
                  <span className="text-[0.66rem] leading-[1.3] text-muted-foreground">
                    {p.summary}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Today's Usage Strip with Dual Quota Progress Bars */}
      <div className="flex flex-col gap-[0.45rem] rounded-[0.6rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.8rem] py-[0.65rem]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[0.74rem]">
            <span>
              今日调用:{" "}
              <strong className="text-accent-foreground">
                {usage.callsToday}
                {callCfg.dailyCallLimit > 0 ? ` / ${callCfg.dailyCallLimit}` : ""}
              </strong>
            </span>
            <span className="text-muted-foreground">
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
            className="text-[0.7rem] text-muted-foreground"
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
        <div className="flex flex-col gap-[0.45rem] rounded-[0.6rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.8rem] py-[0.65rem]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[0.74rem]">
            <span>
              当前快照预估负载：
              <strong className="text-foreground">{snapshotLoadStats.tabCount}</strong> 标签 → 约{" "}
              <strong className="text-accent-foreground">{snapshotLoadStats.clusterCount}</strong> 个微簇
            </span>
            <span className="text-[0.69rem] text-muted-foreground">
              {snapshotLoadStats.tabCount > 600
                ? "重度体量 · 推荐深度架构"
                : snapshotLoadStats.tabCount > 200
                  ? "中等体量 · 推荐均衡默认"
                  : "轻量体量 · 省流/均衡均可"}
            </span>
          </div>

          {snapshotLoadStats.tabCount > 600 && callCfg.preset === "eco" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-[0.6rem] py-[0.45rem] text-[0.71rem] text-[var(--warning)]">
              <div className="flex items-center gap-[0.35rem]">
                <AlertTriangle size={13} className="shrink-0" />
                <span>当前快照超过 600 个标签，「省流快速」模式可能发生输出截断。</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                pill
                onClick={() => applyAICallPreset("balanced")}
                className="text-[0.68rem]"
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
          flexShrink: 0,
        }}
        headerStyle={{
          padding: "0.6rem 0.75rem",
          borderBottom: advancedOpen ? "1px solid var(--border-subtle)" : "none",
        }}
        contentStyle={{
          padding: "0.75rem",
        }}
      >
        <div className="flex flex-col gap-[0.85rem]">
          {/* Group 1: Generation Quality & Reasoning Budget */}
          <div className="flex flex-col gap-[0.65rem]">
            <span className="text-[0.72rem] font-bold text-foreground">
              生成质量与思考预算
            </span>

            <div className="flex flex-col gap-[0.3rem] text-[0.72rem]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">思考强度</span>
                <span className="text-[0.67rem] text-muted-foreground">
                  遇 max_tokens 耗尽时可调低
                </span>
              </div>
              <SegmentGroup
                size="sm"
                ariaLabel="思考强度"
                value={callCfg.reasoningEffort || "auto"}
                onChange={(val) => setAICallSettings({ reasoningEffort: val })}
                options={THINKING_EFFORT_OPTIONS}
              />
            </div>

            <SwitchRow
              label="批处理与微簇精炼自动轻量化思考"
              description="开启后，逐页打标、复核与微簇命名自动收敛为低温低思考，保留架构师的高思考预设"
              checked={callCfg.lightweightBatchMode ?? true}
              onChange={(checked) => setAICallSettings({ lightweightBatchMode: checked })}
              fontSize="0.74rem"
            />

            <div className="sr-cq">
              <div className="sr-grid-2 gap-[0.7rem]">
                <div className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">最大输出 Token (含思考预算)</span>
                  <DeferredNumberInput
                    integer
                    allowEmpty
                    min={128}
                    max={65536}
                    step={512}
                    placeholder="不限制 (推荐)"
                    value={callCfg.maxTokens}
                    onCommit={(next) => setAICallSettings({ maxTokens: next })}
                    className="px-2 py-[0.3rem] text-[0.76rem]"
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

                <label className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">Temperature (0 ~ 1.5)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
                  />
                  <span className="text-[0.66rem] leading-[1.4] text-muted-foreground">
                    轻任务批处理已自动锁定 ≤0.1；部分思考模型会忽略此参数
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Group 2: Context & Guardrails (6 balanced fields -> always 2x3 or 1x6) */}
          <div className="flex flex-col gap-[0.65rem] border-t border-[var(--border-subtle)] pt-[0.7rem]">
            <span className="text-[0.72rem] font-bold text-foreground">
              上下文与安全限流
            </span>

            <div className="sr-cq">
              <div className="sr-grid-2 gap-[0.7rem]">
                <label className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">请求超时 (10 ~ 300 秒)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">携带历史轮数 (0 ~ 20)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">冷却间隔 (0 ~ 60 秒 · 含批间节流)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
                  />
                </label>

                <div className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">上下文上限 (K · 默认 128K)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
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

                <div className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">每日调用上限 (0 = 不限)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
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

                <div className="flex flex-col gap-1 text-[0.72rem]">
                  <span className="text-muted-foreground">每日 Token 预算 (K · 0 = 不限)</span>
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
                    className="px-2 py-[0.3rem] text-[0.76rem]"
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
