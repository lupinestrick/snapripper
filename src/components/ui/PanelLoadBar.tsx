"use client";

import React from "react";
import { Tooltip } from "./tooltip";
import { cn } from "@/lib/utils";

interface PanelLoad {
  id: string;
  name: string;
  count: number;
  color?: string;
  detail?: string;
  detailTone?: "warning" | "muted";
}

export function resolvePanelLoadColor(
  value: string | undefined,
  index: number
): string {
  const fallback = `hsl(${(index * 137.508 + 335) % 360} 58% 48%)`;
  const color = value?.trim();
  if (
    !color ||
    ["toolbar", "default", "none", "transparent"].includes(color.toLowerCase())
  ) {
    return fallback;
  }
  // Sidebery / Firefox symbolic colors that are not standard CSS color names.
  const named: Record<string, string> = {
    turquoise: "#00a8a8",
    purple: "#9059ff",
    pink: "#d94b9b",
    blue: "#4285e5",
    green: "#37a46b",
    yellow: "#d4a72c",
    orange: "#e88435",
    red: "#df5555",
    grey: "#8b8b98",
    gray: "#8b8b98",
  };
  if (named[color.toLowerCase()]) return named[color.toLowerCase()];
  if (/^var\(--[a-z0-9-]+\)$/i.test(color)) return color;
  if (
    /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ||
    /^(?:rgb|rgba|hsl|hsla)\([\d\s.,%+\-/]+\)$/i.test(color)
  ) {
    return color;
  }
  return fallback;
}

export function PanelLoadBar({
  panels,
  onSelect,
  label = "面板负载分布",
  selectHint = "点击在工作台查看",
  compact = false,
  formatMode = "count",
}: {
  panels: PanelLoad[];
  onSelect?: (panelId: string) => void;
  label?: string;
  selectHint?: string;
  compact?: boolean;
  formatMode?: "count" | "percent";
}) {
  const total = panels.reduce((sum, panel) => sum + panel.count, 0);
  const color = (index: number) =>
    resolvePanelLoadColor(panels[index].color, index);
  const pct = (count: number) =>
    total > 0 ? ((count / total) * 100).toFixed(1) : "0.0";
  const description = (panel: PanelLoad) =>
    formatMode === "percent"
      ? `${panel.name}：${pct(panel.count)}%`
      : `${panel.name}：${panel.count} 项 · ${pct(panel.count)}%`;
  const tooltip = (panel: PanelLoad, index: number) => (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-[7px] font-semibold">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-[3px]"
          style={{ background: color(index) }}
        />
        {panel.name}
      </span>
      <span className="tabular-nums text-[var(--text-muted)]">
        {formatMode === "percent"
          ? `占比 ${pct(panel.count)}%`
          : `${panel.count.toLocaleString()} 项 · 占比 ${pct(panel.count)}%`}
      </span>
      {panel.detail && (
        <span
          className={cn(
            "text-[11px]",
            panel.detailTone === "muted" ? "text-[var(--text-muted)]" : "text-[var(--warning)]"
          )}
        >
          {panel.detail}
        </span>
      )}
      {onSelect && selectHint && (
        <span className="text-[11px] text-[var(--text-muted)]">{selectHint}</span>
      )}
    </div>
  );

  const visibleLegendPanels = compact ? panels.slice(0, 4) : panels;
  const hiddenCount = compact ? Math.max(0, panels.length - 4) : 0;

  return (
    <div data-slot="panel-load-bar">
      <div
        role="group"
        aria-label={
          formatMode === "percent"
            ? `${label}，共 ${total}%`
            : `${label}，共 ${total} 项`
        }
        className={cn(
          "flex w-full rounded-[4px]",
          compact ? "h-2 gap-[2px]" : "h-[10px] gap-[3px]",
          total === 0 ? "bg-[var(--bg-subtle)]" : "bg-transparent"
        )}
      >
        {panels.map(
          (panel, index) =>
            panel.count > 0 && (
              <Tooltip key={panel.id} content={tooltip(panel, index)}>
                <button
                  className={cn(
                    "sr-panel-load-segment relative min-w-0 rounded-[3px] border-0 p-0",
                    onSelect ? "cursor-pointer" : "cursor-default"
                  )}
                  type="button"
                  aria-label={description(panel)}
                  onClick={() => onSelect?.(panel.id)}
                  style={{
                    flex: `${panel.count} 1 0px`,
                    backgroundColor: color(index),
                  }}
                />
              </Tooltip>
            )
        )}
      </div>
      {total === 0 && (
        <p className="mt-2 text-[12px] text-[var(--text-muted)]">暂无标签数据</p>
      )}
      <div
        className={cn(
          "flex flex-wrap items-center",
          compact ? "mt-2 gap-x-[10px] gap-y-1" : "mt-3 gap-x-4 gap-y-2"
        )}
      >
        {visibleLegendPanels.map((panel, index) => (
          <Tooltip key={panel.id} content={tooltip(panel, index)}>
            <button
              className={cn(
                "sr-panel-load-legend inline-flex min-w-0 max-w-full items-center rounded-[6px] border-0 bg-transparent text-left text-[var(--text-main)]",
                compact
                  ? "gap-[5px] px-1 py-[2px] text-[11px]"
                  : "gap-1.5 px-1.5 py-1 text-[12px]",
                onSelect ? "cursor-pointer" : "cursor-default"
              )}
              type="button"
              aria-label={description(panel)}
              onClick={() => onSelect?.(panel.id)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "shrink-0 rounded-[3px]",
                  compact ? "h-[7px] w-[7px]" : "h-[9px] w-[9px]"
                )}
                style={{ backgroundColor: color(index) }}
              />
              <span
                className={cn(
                  "overflow-hidden text-ellipsis whitespace-nowrap",
                  compact && "max-w-[84px]"
                )}
              >
                {panel.name}
              </span>
              <span className="whitespace-nowrap tabular-nums text-[var(--text-muted)]">
                {formatMode === "percent"
                  ? `${pct(panel.count)}%`
                  : compact
                    ? panel.count
                    : `${panel.count} · ${pct(panel.count)}%`}
              </span>
            </button>
          </Tooltip>
        ))}
        {hiddenCount > 0 && (
          <span className="px-1 py-[2px] text-[11px] text-[var(--text-muted)]">
            +{hiddenCount} 面板
          </span>
        )}
      </div>
    </div>
  );
}
