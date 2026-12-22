export type FeedbackToastType = "info" | "success" | "warning" | "error";

export interface ToastAriaProps {
  role: "status" | "alert";
  "aria-live": "polite" | "assertive";
  "aria-atomic": "true";
}

/**
 * Live-region semantics for toasts: errors interrupt as alerts, everything
 * else is announced politely as status.
 */
export function getToastAriaProps(type: FeedbackToastType): ToastAriaProps {
  const isError = type === "error";
  return {
    role: isError ? "alert" : "status",
    "aria-live": isError ? "assertive" : "polite",
    "aria-atomic": "true",
  };
}
