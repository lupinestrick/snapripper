"use client";

/**
 * Small atoms shared by the ledger and board workbench styles: node icon, the
 * two batch popups, and the empty-state shells. Layout and looks stay in each style.
 */

import React, { useRef, useState } from "react";
import { Folder } from "lucide-react";
import { Menu } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/store/useFeedbackStore";
import { extractDomain, safeOpenUrl } from "@/utils/urlHelper";
import type { TabTreeNode } from "@/types/sidebery";

const CONTAINER_COLORS: Record<string, string> = {
  blue: "#3b82f6",
  turquoise: "#14b8a6",
  green: "#22c55e",
  yellow: "#eab308",
  orange: "#f97316",
  red: "#ef4444",
  pink: "#ec4899",
  purple: "#a855f7",
  toolbar: "#8b8b8b",
};

/** Sidebery stores container colours as names; map the known ones, fall back to the accent. */
export function containerColor(name?: string): string {
  return (name && CONTAINER_COLORS[name]) || "var(--accent)";
}

export function isGroupNode(node: TabTreeNode): boolean {
  return Boolean(node.isCategoryHeader || node.isGroup);
}

export function copyTabUrl(url: string): void {
  navigator.clipboard
    .writeText(url)
    .then(() => toast.success("已复制网址"))
    .catch(() => toast.error("复制失败，请检查剪贴板权限"));
}

export function openTabUrl(url: string): void {
  if (!safeOpenUrl(url)) toast.info("该标签不是网页地址，无法打开");
}

function hueOf(text: string): number {
  let hue = 0;
  for (let i = 0; i < text.length; i++) hue = (hue * 31 + text.charCodeAt(i)) % 360;
  return hue;
}

/** Domain initial on a tinted chip; snapshots carry no favicons, so this stands in for one. */
export function LetterAvatar({ domain, size = 16 }: { domain: string; size?: number }) {
  const clean = domain.replace(/^www\./, "");
  const hue = hueOf(clean);
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size / 4),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        fontSize: Math.round(size * 0.62),
        fontWeight: 700,
        lineHeight: 1,
        background: `hsl(${hue} 60% 50% / 0.18)`,
        color: "var(--text-main)",
      }}
    >
      {(clean[0] || "?").toUpperCase()}
    </span>
  );
}

export function NodeIcon({ node, size = 15 }: { node: TabTreeNode; size?: number }) {
  if (isGroupNode(node)) {
    return <Folder size={size} style={{ color: "var(--accent)", flexShrink: 0 }} />;
  }
  return <LetterAvatar domain={extractDomain(node.tab.url)} size={size} />;
}

export function MoveToPanelMenu({
  panels,
  onSelect,
  children,
  placement = "bottom-start",
  open,
  onOpenChange,
}: {
  panels: { id: string; name: string }[];
  onSelect: (panelId: string) => void;
  children: React.ReactElement;
  placement?: "bottom-start" | "top-start";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Menu.Root
      open={open}
      onOpenChange={(details) => onOpenChange?.(details.open)}
      positioning={{ placement, gutter: 6 }}
      onSelect={({ value }) => onSelect(value)}
    >
      <Menu.Trigger asChild>{children}</Menu.Trigger>
      <Menu.Positioner>
        <Menu.Content>
          {panels.map((panel) => (
            <Menu.Item key={panel.id} value={panel.id}>
              <span>{panel.name}</span>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Positioner>
    </Menu.Root>
  );
}

export function GroupNamePopover({
  onConfirm,
  children,
  placement = "bottom-start",
  open: controlledOpen,
  onOpenChange,
}: {
  onConfirm: (title: string) => void;
  children: React.ReactElement;
  placement?: "bottom-start" | "top-start";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [title, setTitle] = useState("新建分组");
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const submit = () => {
    onConfirm(title);
    setOpen(false);
    setTitle("新建分组");
  };

  return (
    <Popover.Root open={open} onOpenChange={(details) => setOpen(details.open)} positioning={{ placement, gutter: 6 }}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Positioner>
        <Popover.Content style={{ width: "220px", padding: "0.65rem" }}>
          <div style={{ fontSize: "0.74rem", fontWeight: 600, marginBottom: "0.4rem", color: "var(--text-main)" }}>
            分组名称
          </div>
          <div style={{ display: "flex", gap: "0.35rem" }}>
            <Input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
              aria-label="分组名称"
              style={{ flex: 1, minWidth: 0, padding: "0.28rem 0.5rem", fontSize: "0.75rem" }}
            />
            <Button size="xs" variant="solid" onClick={submit}>
              确定
            </Button>
          </div>
        </Popover.Content>
      </Popover.Positioner>
    </Popover.Root>
  );
}

export function EmptyPane({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <div className="wb-proto-empty">
      <div>{title}</div>
      {action}
    </div>
  );
}

export function ImportSnapshotButton({
  onFile,
  className,
  solid = false,
  children,
}: {
  onFile: (file: File) => void;
  className?: string;
  solid?: boolean;
  children: React.ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className={className}
        data-solid={solid ? "true" : undefined}
        onClick={() => inputRef.current?.click()}
      >
        {children}
      </button>
    </>
  );
}

/** Shown only when no snapshot is loaded, so loading the sample can never overwrite real work. */
export function SnapshotActions({
  onFile,
  onMock,
}: {
  onFile: (file: File) => void;
  onMock: () => void;
}) {
  return (
    <div className="wb-proto-empty-actions">
      <ImportSnapshotButton className="wb-proto-btn" solid onFile={onFile}>
        导入 JSON
      </ImportSnapshotButton>
      <button type="button" className="wb-proto-btn" onClick={onMock}>
        载入示例快照
      </button>
    </div>
  );
}
