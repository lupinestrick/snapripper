"use client";

import React, { useEffect, useRef, useState } from "react";
import { ThinkingTrace, ThinkingTraceStep } from "@/types/ai";
import { MarkdownView } from "./MarkdownView";
import { isNearScrollBottom, isThinkingTimerActive } from "@/utils/thinkingTraceFollow";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { AlertCircle, ChevronDown, Clock, Cpu, Layers, Loader2, ShieldCheck, Sparkles } from "lucide-react";

interface ThinkingTraceViewProps {
  trace: ThinkingTrace;
  isLive?: boolean;
}

const STAGE_META: Record<
  ThinkingTraceStep["stage"],
  { icon: React.ReactNode; label: string }
> = {
  cluster: { icon: <Layers size={13} />, label: "预聚类" },
  model: { icon: <Cpu size={13} />, label: "模型推理" },
  verify: { icon: <ShieldCheck size={13} />, label: "质检修复" },
};

function formatDuration(ms?: number): string {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * AI 架构师三段式思考与决策链路视图（历史消息默认折叠，生成期间实时展开）
 */
export const ThinkingTraceView = React.memo(function ThinkingTraceView({
  trace,
  isLive = false,
}: ThinkingTraceViewProps) {
  const [expanded, setExpanded] = useState(isLive);
  const [liveElapsedMs, setLiveElapsedMs] = useState(trace.durationMs || 0);
  const reasoningScrollRef = useRef<HTMLDivElement | null>(null);
  const followLiveRef = useRef(true);
  const liveStartedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    if (isLive) setExpanded(true);
  }, [isLive]);

  useEffect(() => {
    if (!isLive) {
      setLiveElapsedMs(trace.durationMs || 0);
      return;
    }
    liveStartedAtRef.current = Date.now();
    setLiveElapsedMs(trace.durationMs || 0);
  }, [isLive, trace.durationMs]);

  useEffect(() => {
    if (!isThinkingTimerActive(isLive, expanded)) return;
    const baseMs = trace.durationMs || 0;
    const update = () => setLiveElapsedMs(baseMs + (Date.now() - liveStartedAtRef.current));
    update();
    const id = window.setInterval(update, 500);
    return () => window.clearInterval(id);
  }, [isLive, expanded, trace.durationMs]);

  useEffect(() => {
    const el = reasoningScrollRef.current;
    if (isLive && el && followLiveRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [isLive, trace.reasoning, expanded]);

  const handleReasoningScroll = () => {
    const el = reasoningScrollRef.current;
    if (!el) return;
    followLiveRef.current = isNearScrollBottom(el);
  };

  const totalTokens = (trace.promptTokens || 0) + (trace.completionTokens || 0);
  const durationLabel = formatDuration(isLive ? liveElapsedMs : trace.durationMs);
  const reasoningChars = trace.reasoning ? trace.reasoning.length : 0;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-[0.75rem] border bg-[var(--bg-surface)] transition-[border-color] duration-150 ease-in-out",
        isLive ? "mb-0" : "mb-[0.65rem]",
        expanded || isLive ? "border-[var(--accent-border)]" : "border-[var(--border-subtle)]"
      )}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3 py-2 text-left text-foreground"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-[0.45rem]">
          {isLive ? (
            <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
          ) : (
            <Sparkles size={13} className="shrink-0 text-[var(--accent)]" />
          )}
          <span className="text-[0.76rem] font-semibold">
            {isLive ? "实时思考链路" : "思考链路"}
          </span>
          <span className="text-[0.7rem] text-muted-foreground">
            {trace.steps.length} 步
            {durationLabel ? ` · ${durationLabel}` : ""}
          </span>
          {totalTokens > 0 && (
            <Badge variant="outline" size="sm" className="text-[0.65rem]">
              {totalTokens.toLocaleString()} tok
            </Badge>
          )}
        </div>

        <ChevronDown
          size={14}
          className={cn(
            "shrink-0 text-muted-foreground transition-transform duration-150 ease-in-out",
            expanded ? "rotate-180" : "rotate-0"
          )}
        />
      </button>

      {expanded && (
        <div className="flex flex-col gap-[0.65rem] border-t border-[var(--border-subtle)] px-[0.8rem] py-[0.65rem]">
          {trace.steps.map((step, idx) => {
            const meta = STAGE_META[step.stage];
            const isLast = idx === trace.steps.length - 1;
            const status = step.status || "done";
            const isPending = status === "pending";
            const isRunning = status === "running";
            const isError = status === "error";

            return (
              <div
                key={`${step.stage}_${idx}`}
                className={cn(
                  "relative flex gap-[0.55rem] transition-opacity duration-150 ease-in-out",
                  isPending ? "opacity-[0.52]" : "opacity-100"
                )}
              >
                <div className="flex shrink-0 flex-col items-center">
                  <div
                    className={cn(
                      "flex h-[22px] w-[22px] items-center justify-center rounded-full",
                      isError
                        ? "bg-[var(--danger-subtle)] text-[var(--danger)]"
                        : isPending
                          ? "border border-[var(--border-subtle)] bg-card text-muted-foreground"
                          : "bg-accent text-accent-foreground"
                    )}
                  >
                    {isRunning ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : isError ? (
                      <AlertCircle size={12} />
                    ) : isPending ? (
                      <Clock size={11} />
                    ) : (
                      meta.icon
                    )}
                  </div>
                  {!isLast && (
                    <div className="mt-[3px] min-h-[10px] w-px flex-1 bg-[var(--border-subtle)]" />
                  )}
                </div>

                <div className={cn("min-w-0 flex-1", isLast ? "pb-0" : "pb-[0.2rem]")}>
                  <div className="flex flex-wrap items-center gap-[0.4rem]">
                    <span className="text-xs font-semibold text-foreground">
                      {step.title}
                    </span>
                    {step.durationMs ? (
                      <span className="text-[0.66rem] text-muted-foreground">
                        {formatDuration(step.durationMs)}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-[0.1rem] text-[0.72rem] leading-[1.45] text-muted-foreground">
                    {step.summary}
                  </div>
                  {step.detail && (
                    <div className="mt-[0.15rem] text-[0.68rem] text-muted-foreground opacity-85">
                      {step.detail}
                    </div>
                  )}
                  {step.stage === "model" && trace.reasoning && (
                    <div
                      ref={reasoningScrollRef}
                      onScroll={handleReasoningScroll}
                      className="mt-[0.45rem] max-h-[240px] overflow-y-auto rounded-[0.55rem] border border-[var(--border-subtle)] bg-card px-3 py-[0.55rem] text-xs"
                    >
                      {isLive ? (
                        <div className="whitespace-pre-wrap break-words leading-[1.55] text-foreground">
                          {trace.reasoning.length > 8000
                            ? `…（已省略前文 ${trace.reasoning.length - 8000} 字，完成后完整展示）\n\n${trace.reasoning.slice(-8000)}`
                            : trace.reasoning}
                        </div>
                      ) : (
                        <MarkdownView content={trace.reasoning} />
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
