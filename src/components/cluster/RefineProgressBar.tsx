"use client";

import React, { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress";
import type { RefineProgress, RefineProgressPhase } from "@/services/aiClusterRefineService";
import { cn } from "@/lib/utils";

const PHASE_LABELS: Record<RefineProgressPhase, string> = {
  preparing: "准备摘要",
  thinking: "思考中",
  generating: "生成方案",
  parsing: "解析校验",
};

interface RefineProgressBarProps {
  progress: RefineProgress;
  onCancel?: () => void;
  className?: string;
}

/** Compact single-row streaming progress bar shown while AI micro-cluster refinement runs. */
export function RefineProgressBar({ progress, onCancel, className }: RefineProgressBarProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [progress.startedAt]);

  const elapsedSec = Math.max(0, (now - progress.startedAt) / 1000).toFixed(1);
  const metaParts: string[] = [];
  if (progress.phase === "preparing" && progress.clusterCount > 0) {
    metaParts.push(`${progress.clusterCount} 个摘要`);
  }
  if (progress.reasoningChars > 0) {
    metaParts.push(`思考 ${progress.reasoningChars} 字`);
  }
  if (progress.contentChars > 0) {
    metaParts.push(`输出 ${progress.contentChars} 字`);
  }
  metaParts.push(`${elapsedSec}s`);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-card px-3 py-2",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2 text-[0.72rem]">
        <div className="flex min-w-0 items-center gap-1.5">
          <Loader2 size={12} className="shrink-0 animate-spin text-[var(--accent)]" aria-hidden="true" />
          <span className="font-medium text-foreground">{PHASE_LABELS[progress.phase]}</span>
          <span className="truncate text-muted-foreground tabular-nums">
            {metaParts.join(" · ")}
          </span>
        </div>
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            pill
            onClick={onCancel}
            className="h-5 shrink-0 px-2 text-[0.68rem]"
          >
            <X size={11} aria-hidden="true" />
            <span>取消</span>
          </Button>
        )}
      </div>
      <ProgressBar value={null} height="3px" />
    </div>
  );
}
