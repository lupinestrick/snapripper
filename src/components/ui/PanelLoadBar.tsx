"use client";

import React from "react";
import { Tooltip } from "./tooltip";

interface PanelLoad {
  id: string;
  name: string;
  count: number;
  color?: string;
  detail?: string;
}

export function resolvePanelLoadColor(value: string | undefined, index: number): string {
  const fallback = `hsl(${(index * 137.508 + 335) % 360} 58% 48%)`;
  const color = value?.trim();
  if (!color || ["toolbar", "default", "none", "transparent"].includes(color.toLowerCase())) return fallback;
  // Sidebery / Firefox symbolic colors that are not standard CSS color names.
  const named: Record<string, string> = { turquoise: "#00a8a8", purple: "#9059ff",
    pink: "#d94b9b", blue: "#4285e5", green: "#37a46b", yellow: "#d4a72c",
    orange: "#e88435", red: "#df5555", grey: "#8b8b98", gray: "#8b8b98" };
  if (named[color.toLowerCase()]) return named[color.toLowerCase()];
  if (/^var\(--[a-z0-9-]+\)$/i.test(color)) return color;
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ||
      /^(?:rgb|rgba|hsl|hsla)\([\d\s.,%+\-/]+\)$/i.test(color)) return color;
  return fallback;
}

export function PanelLoadBar({ panels, onSelect, label = "面板负载分布", selectHint = "点击在工作台查看", compact = false }: {
  panels: PanelLoad[];
  onSelect?: (panelId: string) => void;
  label?: string;
  selectHint?: string;
  compact?: boolean;
}) {
  const total = panels.reduce((sum, panel) => sum + panel.count, 0);
  const color = (index: number) => resolvePanelLoadColor(panels[index].color, index);
  const description = (panel: PanelLoad) =>
    `${panel.name}：${panel.count} 项 · ${total > 0 ? (panel.count / total * 100).toFixed(1) : "0.0"}%`;
  const tooltip = (panel: PanelLoad, index: number) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 3, background: color(index), flexShrink: 0 }} />
        {panel.name}
      </span>
      <span style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
        {panel.count.toLocaleString()} 项 · 占比 {total > 0 ? (panel.count / total * 100).toFixed(1) : "0.0"}%
      </span>
      {panel.detail && <span style={{ color: "var(--warning)", fontSize: 11 }}>{panel.detail}</span>}
      {onSelect && selectHint && <span style={{ color: "var(--text-muted)", fontSize: 11 }}>{selectHint}</span>}
    </div>
  );

  const visibleLegendPanels = compact ? panels.slice(0, 4) : panels;
  const hiddenCount = compact ? Math.max(0, panels.length - 4) : 0;

  return (
    <div>
      <div role="group" aria-label={`${label}，共 ${total} 项`}
        style={{ display: "flex", width: "100%", height: compact ? 8 : 10, gap: compact ? 2 : 3,
          backgroundColor: total === 0 ? "var(--bg-subtle)" : "transparent", borderRadius: 4 }}>
        {panels.map((panel, index) => panel.count > 0 && (
          <Tooltip key={panel.id} content={tooltip(panel, index)}>
          <button className="sr-panel-load-segment" type="button" aria-label={description(panel)}
            onClick={() => onSelect?.(panel.id)}
            style={{ flex: `${panel.count} 1 0px`, minWidth: 0, padding: 0, border: 0, borderRadius: 3,
              backgroundColor: color(index), cursor: onSelect ? "pointer" : "default", position: "relative" }} />
          </Tooltip>
        ))}
      </div>
      {total === 0 && <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 8 }}>暂无标签数据</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: compact ? "4px 10px" : "8px 16px", marginTop: compact ? 8 : 12, alignItems: "center" }}>
        {visibleLegendPanels.map((panel, index) => (
          <Tooltip key={panel.id} content={tooltip(panel, index)}>
          <button className="sr-panel-load-legend" type="button" aria-label={description(panel)} onClick={() => onSelect?.(panel.id)}
            style={{ display: "inline-flex", alignItems: "center", gap: compact ? 5 : 6, padding: compact ? "2px 4px" : "4px 6px", borderRadius: 6,
              border: 0, background: "transparent", color: "var(--text-main)", fontSize: compact ? 11 : 12,
              minWidth: 0, maxWidth: "100%", cursor: onSelect ? "pointer" : "default", textAlign: "left" }}>
            <span aria-hidden="true" style={{ width: compact ? 7 : 9, height: compact ? 7 : 9, borderRadius: 3,
              backgroundColor: color(index), flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: compact ? 84 : undefined }}>{panel.name}</span>
            <span style={{ color: "var(--text-muted)", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
              {compact ? panel.count : `${panel.count} · ${total > 0 ? (panel.count / total * 100).toFixed(1) : "0.0"}%`}
            </span>
          </button>
          </Tooltip>
        ))}
        {hiddenCount > 0 && (
          <span style={{ fontSize: 11, color: "var(--text-muted)", padding: "2px 4px" }}>
            +{hiddenCount} 面板
          </span>
        )}
      </div>
    </div>
  );
}