/**
 * Tracks the single in-flight AI rule generation so stop / session switch /
 * session delete / modal close all reset the same generating state and a
 * stale request settling later cannot clobber a newer one.
 */
export interface RuleChatGenerationController {
  /** Abort any previous generation and start a new one. */
  start: () => AbortController;
  /** Abort the active generation (if any). Returns true when one was active. */
  stop: () => boolean;
  isGenerating: () => boolean;
  /**
   * Called when a request finishes. Returns true only when the controller is
   * still the active generation, so callers know whether to clear UI state.
   */
  settle: (controller: AbortController) => boolean;
}

export function shouldComputeRuleChatSnapshotContext(params: {
  isOpen: boolean;
  hasSnapshot: boolean;
  tabCount: number;
}): boolean {
  return params.isOpen && params.hasSnapshot && params.tabCount > 0;
}

export function createRuleChatGenerationController(): RuleChatGenerationController {
  let active: AbortController | null = null;
  return {
    start() {
      if (active) active.abort();
      active = new AbortController();
      return active;
    },
    stop() {
      if (!active) return false;
      const current = active;
      active = null;
      current.abort();
      return true;
    },
    isGenerating: () => active !== null,
    settle(controller) {
      if (active !== controller) return false;
      active = null;
      return true;
    },
  };
}
