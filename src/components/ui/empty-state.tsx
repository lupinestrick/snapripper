import React from "react";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  action?: React.ReactNode;
  bordered?: boolean;
  minHeight?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * 统一空状态占位容器（克制简洁，不包含冗余说明文本）
 */
export function EmptyState({
  icon,
  title,
  action,
  bordered = false,
  minHeight,
  className,
  style,
}: EmptyStateProps) {
  return (
    <div
      data-bordered={bordered ? "true" : undefined}
      className={["sr-empty-state", className].filter(Boolean).join(" ")}
      style={{
        minHeight,
        ...style,
      }}
    >
      {icon && <div style={{ display: "inline-flex", opacity: 0.8 }}>{icon}</div>}
      <div style={{ fontSize: "0.86rem", fontWeight: 500, color: "var(--text-main)" }}>
        {title}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
