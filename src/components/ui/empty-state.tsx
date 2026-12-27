import React from "react";
import { cn } from "@/lib/utils";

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
      data-slot="empty-state"
      data-bordered={bordered ? "true" : undefined}
      className={cn("sr-empty-state", className)}
      style={{
        minHeight,
        ...style,
      }}
    >
      {icon && <div className="inline-flex opacity-80">{icon}</div>}
      <div className="text-[0.86rem] font-medium text-[var(--text-main)]">
        {title}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
