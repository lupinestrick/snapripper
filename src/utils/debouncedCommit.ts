export interface DebouncedCommitter<T> {
  /** Record the latest draft value and restart the debounce timer. */
  schedule: (value: T) => void;
  /** Commit any pending draft immediately and cancel the timer (blur / unmount). */
  flush: () => void;
  /** Drop any pending draft without committing (reset / external replacement). */
  cancel: () => void;
  /** Whether a draft is waiting to be committed. */
  hasPending: () => boolean;
}

/**
 * Small debounce controller for local input drafts. The UI keeps keystrokes
 * local and commits to the config store on blur or after a quiet period, so
 * typing no longer triggers whole-store updates on every character.
 */
export function createDebouncedCommitter<T>(
  commit: (value: T) => void,
  delayMs = 400
): DebouncedCommitter<T> {
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const fire = () => {
    timer = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    commit(value);
  };

  return {
    schedule: (value) => {
      pending = { value };
      clearTimer();
      timer = setTimeout(fire, delayMs);
    },
    flush: () => {
      clearTimer();
      fire();
    },
    cancel: () => {
      clearTimer();
      pending = null;
    },
    hasPending: () => pending !== null,
  };
}
