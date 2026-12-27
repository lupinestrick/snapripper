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
  success: (
    <CheckCircle2
      size={15}
      className="shrink-0"
      style={{ color: "var(--success)" }}
    />
  ),
  warning: (
    <AlertTriangle
      size={15}
      className="shrink-0"
      style={{ color: "var(--warning)" }}
    />
  ),
  error: (
    <AlertCircle
      size={15}
      className="shrink-0"
      style={{ color: "var(--danger)" }}
    />
  ),
  info: (
    <Info size={15} className="shrink-0" style={{ color: "var(--accent)" }} />
  ),
};

const TOAST_BORDER: Record<ToastType, string> = {
  success: "var(--success-border)",
  warning: "var(--warning-border)",
  error: "var(--danger-border)",
  info: "var(--border-card)",
};

export function FeedbackHost() {
  const { toasts, dismissToast, pendingConfirm, resolveConfirm } =
    useFeedbackStore();
  const toastPosition = useConfigStore(
    (s) => s.uiSettings?.toastPosition || "top-right"
  );

  const positionClass =
    toastPosition === "top-center"
      ? "top-4 left-1/2 -translate-x-1/2"
      : toastPosition === "bottom-right"
        ? "bottom-5 right-4"
        : "top-4 right-4";

  return (
    <>
      {/* Lightweight Toast Stack */}
      {toasts.length > 0 && (
        <div
          data-slot="toast-stack"
          className={`pointer-events-none fixed z-[1400] flex w-[calc(100vw-2rem)] max-w-[360px] flex-col gap-[0.45rem] ${positionClass}`}
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              {...getToastAriaProps(t.type)}
              className="sr-toast-in pointer-events-auto flex items-center justify-between gap-[0.55rem] rounded-[0.75rem] border bg-[var(--bg-card)] px-[0.8rem] py-[0.6rem] text-[0.8rem] leading-[1.4] text-[var(--text-main)] shadow-[0_12px_28px_rgba(0,0,0,0.28)]"
              style={{ borderColor: TOAST_BORDER[t.type] }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="inline-flex shrink-0">
                  {TOAST_ICON[t.type]}
                </span>
                <span className="break-words">{t.message}</span>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => dismissToast(t.id)}
                aria-label="关闭通知"
                className="min-h-0 shrink-0 p-[2px] text-[var(--text-muted)]"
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
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.1rem] py-[0.8rem]">
                <Dialog.Title className="text-[0.9rem] font-semibold">
                  {pendingConfirm.title || "确认操作"}
                </Dialog.Title>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => resolveConfirm(false)}
                  aria-label="关闭"
                  title="关闭"
                  className="p-1"
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>

              <Dialog.Description className="m-0 px-[1.1rem] py-4 text-[0.82rem] leading-[1.55] text-[var(--text-muted)]">
                {pendingConfirm.message}
              </Dialog.Description>

              <div className="flex justify-end gap-[0.45rem] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.1rem] py-[0.7rem]">
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => resolveConfirm(false)}
                >
                  {pendingConfirm.cancelLabel || "取消"}
                </Button>
                <Button
                  variant="solid"
                  size="xs"
                  pill
                  onClick={() => resolveConfirm(true)}
                  style={
                    pendingConfirm.destructive
                      ? {
                          backgroundColor: "var(--danger)",
                          borderColor: "var(--danger)",
                          color: "var(--danger-fg)",
                        }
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
