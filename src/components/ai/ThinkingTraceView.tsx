"use client";

import React, { useEffect, useRef, useState } from "react";
import { ThinkingTrace, ThinkingTraceStep } from "@/types/ai";
import { MarkdownView } from "./MarkdownView";
import { isNearScrollBottom, isThinkingTimerActive } from "@/utils/thinkingTraceFollow";
import { Badge } from "@/components/ui/badge";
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
      style={{
        marginBottom: isLive ? 0 : "0.65rem",
        borderRadius: "0.75rem",
        border: `1px solid ${expanded || isLive ? "var(--accent-border)" : "var(--border-subtle)"}`,
        backgroundColor: "var(--bg-surface)",
        overflow: "hidden",
        transition: "border-color 0.15s ease",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.5rem",
          padding: "0.5rem 0.75rem",
          background: "transparent",
          border: "none",
          cursor: "pointer",
          color: "var(--text-main)",
          textAlign: "left",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", minWidth: 0 }}>
          {isLive ? (
            <Loader2 size={13} className="animate-spin" style={{ color: "var(--accent)", flexShrink: 0 }} />
          ) : (
            <Sparkles size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
          )}
          <span style={{ fontSize: "0.76rem", fontWeight: 600 }}>
            {isLive ? "实时思考链路" : "思考链路"}
          </span>
          <span style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
            {trace.steps.length} 步
            {durationLabel ? ` · ${durationLabel}` : ""}
          </span>
          {totalTokens > 0 && (
            <Badge variant="outline" size="sm" style={{ fontSize: "0.65rem" }}>
              {totalTokens.toLocaleString()} tok
            </Badge>
          )}
        </div>

        <ChevronDown
          size={14}
          style={{
            color: "var(--text-muted)",
            flexShrink: 0,
            transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.15s ease",
          }}
        />
      </button>

      {expanded && (
        <div
          style={{
            borderTop: "1px solid var(--border-subtle)",
            padding: "0.65rem 0.8rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.65rem",
          }}
        >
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
                style={{
                  display: "flex",
                  gap: "0.55rem",
                  position: "relative",
                  opacity: isPending ? 0.52 : 1,
                  transition: "opacity 0.15s ease",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "50%",
                      backgroundColor: isError
                        ? "var(--danger-subtle)"
                        : isPending
                          ? "var(--bg-card)"
                          : "var(--accent-subtle)",
                      color: isError
                        ? "var(--danger)"
                        : isPending
                          ? "var(--text-muted)"
                          : "var(--accent-text)",
                      border: isPending ? "1px solid var(--border-subtle)" : "none",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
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
                    <div
                      style={{
                        width: 1,
                        flex: 1,
                        minHeight: "10px",
                        backgroundColor: "var(--border-subtle)",
                        marginTop: "3px",
                      }}
                    />
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0, paddingBottom: isLast ? 0 : "0.2rem" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "0.75rem", fontWeight: 600, color: "var(--text-main)" }}>
                      {step.title}
                    </span>
                    {step.durationMs ? (
                      <span style={{ fontSize: "0.66rem", color: "var(--text-muted)" }}>
                        {formatDuration(step.durationMs)}
                      </span>
                    ) : null}
                  </div>
                  <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.1rem", lineHeight: 1.45 }}>
                    {step.summary}
                  </div>
                  {step.detail && (
                    <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", marginTop: "0.15rem", opacity: 0.85 }}>
                      {step.detail}
                    </div>
                  )}
                  {step.stage === "model" && trace.reasoning && (
                    <div
                      ref={reasoningScrollRef}
                      onScroll={handleReasoningScroll}
                      style={{
                        marginTop: "0.45rem",
                        padding: "0.55rem 0.75rem",
                        borderRadius: "0.55rem",
                        border: "1px solid var(--border-subtle)",
                        backgroundColor: "var(--bg-card)",
                        maxHeight: "240px",
                        overflowY: "auto",
                        fontSize: "0.75rem",
                      }}
                    >
                      {isLive ? (
                        <div
                          style={{
                            whiteSpace: "pre-wrap",
                            wordBreak: "break-word",
                            lineHeight: 1.55,
                            color: "var(--text-main)",
                          }}
                        >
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
