export interface EnterKeyEventLike {
  key: string;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

/**
 * True while an IME composition session is active (e.g. Chinese pinyin candidate selection).
 * Some browsers report the composition Enter only via keyCode 229.
 */
export function isImeComposing(event: EnterKeyEventLike): boolean {
  const composing = event.nativeEvent?.isComposing ?? event.isComposing ?? false;
  const keyCode = event.nativeEvent?.keyCode ?? event.keyCode;
  return Boolean(composing) || keyCode === 229;
}

/**
 * Shared submit predicate for chat composer, session rename inputs and model pin input.
 * Enter submits only when it is a plain key press (no Shift, not IME composition).
 */
export function shouldSubmitOnEnter(event: EnterKeyEventLike): boolean {
  if (event.key !== "Enter") return false;
  if (event.shiftKey) return false;
  return !isImeComposing(event);
}
