export const THINKING_TRACE_FOLLOW_THRESHOLD_PX = 40;

export interface ScrollMetrics {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}

/** Whether the user is close enough to the bottom to keep auto-following live reasoning. */
export function isNearScrollBottom(
  metrics: ScrollMetrics,
  threshold: number = THINKING_TRACE_FOLLOW_THRESHOLD_PX
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight < threshold;
}

/** The live elapsed timer only runs while the trace is live and expanded. */
export function isThinkingTimerActive(isLive: boolean, expanded: boolean): boolean {
  return isLive && expanded;
}
