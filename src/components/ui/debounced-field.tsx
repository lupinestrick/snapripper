"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Input, Textarea, type InputProps, type TextareaProps } from "@/components/ui/input";
import { createDebouncedCommitter, type DebouncedCommitter } from "@/utils/debouncedCommit";

export const DEFAULT_DRAFT_DEBOUNCE_MS = 400;

export interface DebouncedDraftOptions<T> {
  /** Latest committed value from the store. */
  value: T;
  /** Persist a draft value (called on debounce or flush/blur). */
  onCommit: (value: T) => void;
  debounceMs?: number;
}

export interface DebouncedDraftResult<T> {
  draft: T;
  setDraft: (next: T) => void;
  /** Commit any pending draft immediately (blur / dialog close). */
  flush: () => void;
  /** Drop a pending draft and optionally replace the local draft value. */
  reset: (next?: T) => void;
}

/**
 * Local draft state with a debounced commit. Keeps keystrokes inside the
 * input component so typing never re-renders the parent page or serializes
 * the whole config on every character.
 */
export function useDebouncedDraft<T>({
  value,
  onCommit,
  debounceMs = DEFAULT_DRAFT_DEBOUNCE_MS,
}: DebouncedDraftOptions<T>): DebouncedDraftResult<T> {
  const [draft, setDraftState] = useState<T>(value);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const committerRef = useRef<DebouncedCommitter<T> | null>(null);
  if (!committerRef.current) {
    committerRef.current = createDebouncedCommitter<T>((next) => {
      commitRef.current(next);
    }, debounceMs);
  }

  // Follow external changes (reset button, preset switch, import) when the
  // user has no uncommitted local edit.
  useEffect(() => {
    if (!committerRef.current?.hasPending()) {
      setDraftState(value);
    }
  }, [value]);

  // Never drop a draft when the field unmounts (closing a dialog/section).
  useEffect(() => {
    return () => {
      committerRef.current?.flush();
    };
  }, []);

  const setDraft = useCallback((next: T) => {
    setDraftState(next);
    committerRef.current?.schedule(next);
  }, []);

  const flush = useCallback(() => {
    committerRef.current?.flush();
  }, []);

  const reset = useCallback((...args: [T?]) => {
    committerRef.current?.cancel();
    if (args.length > 0) {
      setDraftState(args[0] as T);
    }
  }, []);

  return { draft, setDraft, flush, reset };
}

export interface DebouncedInputProps
  extends Omit<InputProps, "value" | "onChange"> {
  value: string;
  onCommit: (value: string) => void;
  debounceMs?: number;
}

export const DebouncedInput = React.forwardRef<HTMLInputElement, DebouncedInputProps>(
  function DebouncedInput({ value, onCommit, debounceMs, onBlur, ...rest }, ref) {
    const { draft, setDraft, flush } = useDebouncedDraft({
      value,
      onCommit,
      debounceMs,
    });
    return (
      <Input
        {...rest}
        ref={ref}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          flush();
          onBlur?.(e);
        }}
      />
    );
  }
);

export interface DebouncedTextareaProps
  extends Omit<TextareaProps, "value" | "onChange"> {
  value: string;
  onCommit: (value: string) => void;
  debounceMs?: number;
}

export const DebouncedTextarea = React.forwardRef<HTMLTextAreaElement, DebouncedTextareaProps>(
  function DebouncedTextarea({ value, onCommit, debounceMs, onBlur, ...rest }, ref) {
    const { draft, setDraft, flush } = useDebouncedDraft({
      value,
      onCommit,
      debounceMs,
    });
    return (
      <Textarea
        {...rest}
        ref={ref}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          flush();
          onBlur?.(e);
        }}
      />
    );
  }
);
