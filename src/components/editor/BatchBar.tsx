"use client";

import React from "react";
import { Trash2, Pin, PinOff, FolderInput, X } from "lucide-react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";

export function BatchBar() {
  const {
    selectedIds,
    clearSelection,
    deleteSelected,
    markSelectedPinned,
    moveSelectedToPanel,
    rawSnapshot,
  } = useSnapshotStore();

  const panels = rawSnapshot?.panels ? (Object.values(rawSnapshot.panels) as any[]) : [];

  if (selectedIds.size === 0) return null;

  return (
    <div
      className="sr-float-bar-in"
      style={{
        position: "fixed",
        bottom: "1.25rem",
        left: "50%",
        transform: "translateX(-50%)",
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-card)",
        boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.3)",
        borderRadius: "9999px",
        padding: "0.35rem 0.85rem",
        display: "flex",
        alignItems: "center",
        gap: "0.4rem",
        zIndex: 50,
      }}
    >
      <div style={{ fontSize: "0.76rem", fontWeight: 600, color: "var(--accent)", padding: "0 0.25rem" }}>
        已选 {selectedIds.size} 项
      </div>

      <div style={{ height: "1rem", width: "1px", backgroundColor: "var(--border-subtle)" }} />

      <Button
        size="xs"
        pill
        onClick={deleteSelected}
        style={{
          backgroundColor: "var(--danger-subtle)",
          color: "var(--danger)",
          borderColor: "var(--danger-border)",
        }}
      >
        <Trash2 size={12} />
        <span>删除</span>
      </Button>

      <Button
        size="xs"
        pill
        onClick={() => markSelectedPinned(true)}
        style={{
          backgroundColor: "var(--warning-subtle)",
          color: "var(--warning)",
          borderColor: "var(--warning-border)",
        }}
      >
        <Pin size={12} />
        <span>固定</span>
      </Button>

      <Button size="xs" pill onClick={() => markSelectedPinned(false)}>
        <PinOff size={12} />
        <span>解固</span>
      </Button>

      {panels.length > 0 && (
        <Menu.Root
          positioning={{ placement: "top-start", gutter: 8 }}
          onSelect={({ value }) => moveSelectedToPanel(value)}
        >
          <Menu.Trigger asChild>
            <Button size="xs" pill style={{ color: "var(--accent)" }}>
              <FolderInput size={12} />
              <span>移至</span>
            </Button>
          </Menu.Trigger>
          <Menu.Positioner>
            <Menu.Content>
              {panels.map((p) => (
                <Menu.Item key={p.id} value={p.id}>
                  <Menu.ItemText>{p.name || p.id}</Menu.ItemText>
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Positioner>
        </Menu.Root>
      )}

      <Tooltip content="取消选择">
        <Button
          variant="ghost"
          size="xs"
          pill
          onClick={clearSelection}
          style={{ width: "24px", height: "24px", padding: 0, color: "var(--text-muted)" }}
        >
          <X size={13} />
        </Button>
      </Tooltip>
    </div>
  );
}
