export interface ClipboardCopyDeps {
  writeText?: (text: string) => Promise<void>;
  execCommandCopy?: (text: string) => boolean;
}

/**
 * 将文本写入剪贴板；仅在确认写入成功时返回 true。
 * 优先使用异步 Clipboard API；API 缺失或被拒绝时尝试 execCommand("copy") 降级并检查返回值。
 */
export async function copyTextToClipboard(
  text: string,
  deps: ClipboardCopyDeps = {}
): Promise<boolean> {
  const writeText =
    deps.writeText ??
    (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function"
      ? navigator.clipboard.writeText.bind(navigator.clipboard)
      : undefined);
  if (writeText) {
    try {
      await writeText(text);
      return true;
    } catch {
      // Fall through to the legacy copy fallback.
    }
  }
  try {
    if (deps.execCommandCopy) return Boolean(deps.execCommandCopy(text));
    if (typeof document === "undefined" || typeof document.execCommand !== "function") {
      return false;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
