/**
 * Selector helpers for streaming state. The page-level selector depends only on
 * generating session ids so 160ms live-trace ticks do not re-render the whole page.
 */
export function selectGeneratingSessionIds(state: {
  generatingAiSessions?: Record<string, unknown> | null;
}): string[] {
  return Object.keys(state.generatingAiSessions || {});
}

export function selectSessionGenerationState<T>(
  state: { generatingAiSessions?: Record<string, T> | null },
  sessionId: string | null | undefined
): T | undefined {
  if (!sessionId) return undefined;
  return state.generatingAiSessions?.[sessionId];
}
