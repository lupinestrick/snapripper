"use client";

import React from "react";
import { useFeedbackStore, ToastType } from "@/store/useFeedbackStore";
import { useConfigStore } from "@/store/useConfigStore";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { getToastAriaProps } from "@/utils/feedbackA11y";
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from "lucide-react";

const TOAST_ICON: Record<ToastType, React.ReactNode> = {
  success: <CheckCircle2 size={15} style={{ color: "var(--success)", flexShrink: 0 }} />,
  warning: <AlertTriangle size={15} style={{ color: "var(--warning)", flexShrink: 0 }} />,
  error: <AlertCircle size={15} style={{ color: "var(--danger)", flexShrink: 0 }} />,
  info: <Info size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />,
};

const TOAST_BORDER: Record<ToastType, string> = {
  success: "var(--success-border)",
  warning: "var(--warning-border)",
  error: "var(--danger-border)",
  info: "var(--border-card)",
};

export function FeedbackHost() {
  const { toasts, dismissToast, pendingConfirm, resolveConfirm } = useFeedbackStore();
  const toastPosition = useConfigStore((s) => s.uiSettings?.toastPosition || "top-right");

  const positionStyle: React.CSSProperties =
    toastPosition === "top-center"
      ? { top: "1rem", left: "50%", transform: "translateX(-50%)" }
      : toastPosition === "bottom-right"
        ? { bottom: "1.25rem", right: "1rem" }
        : { top: "1rem", right: "1rem" };

  return (
    <>
      {/* Lightweight Toast Stack */}
      {toasts.length > 0 && (
        <div
          style={{
            position: "fixed",
            ...positionStyle,
            zIndex: 1400,
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
            maxWidth: "360px",
            width: "calc(100vw - 2rem)",
            pointerEvents: "none",
          }}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              {...getToastAriaProps(t.type)}
              className="sr-toast-in"
              style={{
                pointerEvents: "auto",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.55rem",
                padding: "0.6rem 0.8rem",
                borderRadius: "0.75rem",
                backgroundColor: "var(--bg-card)",
                border: `1px solid ${TOAST_BORDER[t.type]}`,
                color: "var(--text-main)",
                fontSize: "0.8rem",
                lineHeight: 1.4,
                boxShadow: "0 12px 28px rgba(0, 0, 0, 0.28)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                <span aria-hidden="true" style={{ display: "inline-flex", flexShrink: 0 }}>
                  {TOAST_ICON[t.type]}
                </span>
                <span style={{ wordBreak: "break-word" }}>{t.message}</span>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => dismissToast(t.id)}
                aria-label="关闭通知"
                style={{
                  padding: "2px",
                  minHeight: "auto",
                  color: "var(--text-muted)",
                  flexShrink: 0,
                }}
              >
                <X size={13} aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Unified Confirm Dialog */}
      {pendingConfirm && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) resolveConfirm(false);
          }}
        >
          <Dialog.Backdrop style={{ zIndex: 1340 }} />
          <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 1350 }}>
            <Dialog.Content
              style={{
                maxWidth: "400px",
                width: "92vw",
                backgroundColor: "var(--bg-card)",
                border: "1px solid var(--border-card)",
                borderRadius: "0.95rem",
                color: "var(--text-main)",
                overflow: "hidden",
                boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
              }}
            >
              <div
                style={{
                  padding: "0.8rem 1.1rem",
                  borderBottom: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Dialog.Title style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                  {pendingConfirm.title || "确认操作"}
                </Dialog.Title>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => resolveConfirm(false)}
                  aria-label="关闭"
                  title="关闭"
                  style={{ padding: "4px" }}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>

              <Dialog.Description
                style={{
                  padding: "1rem 1.1rem",
                  fontSize: "0.82rem",
                  lineHeight: 1.55,
                  color: "var(--text-muted)",
                  margin: 0,
                }}
              >
                {pendingConfirm.message}
              </Dialog.Description>

              <div
                style={{
                  padding: "0.7rem 1.1rem",
                  borderTop: "1px solid var(--border-subtle)",
                  backgroundColor: "var(--bg-surface)",
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "0.45rem",
                }}
              >
                <Button variant="ghost" size="xs" pill onClick={() => resolveConfirm(false)}>
                  {pendingConfirm.cancelLabel || "取消"}
                </Button>
                <Button
                  variant="solid"
                  size="xs"
                  pill
                  onClick={() => resolveConfirm(true)}
                  style={
                    pendingConfirm.destructive
                      ? { backgroundColor: "var(--danger)", color: "var(--danger-fg)" }
                      : undefined
                  }
                >
                  {pendingConfirm.confirmLabel || "确认"}
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Positioner>
        </Dialog.Root>
      )}
    </>
  );
}
