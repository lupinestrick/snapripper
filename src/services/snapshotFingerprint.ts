import type { SideberySnapshot } from "@/types/sidebery";

function hashString(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Stable snapshot identity recorded on scheme messages: file name + load timestamp
 * + sorted non-group tab id set. Used to block applying schemes generated on another snapshot.
 */
export function buildSnapshotFingerprint(
  fileName: string,
  loadedAt: number | null | undefined,
  snapshot: SideberySnapshot | null | undefined
): string {
  if (!snapshot) return "";
  const tabIds: string[] = [];
  const windows = snapshot.windows || {};
  for (const winId of Object.keys(windows)) {
    for (const tab of windows[winId]?.tabs || []) {
      if (tab.isGroup) continue;
      tabIds.push(String(tab.id));
    }
  }
  tabIds.sort();
  return hashString(`${fileName}\u0000${loadedAt ?? 0}\u0000${tabIds.join(",")}`);
}

/** Legacy messages without a recorded fingerprint stay usable; recorded ones must match. */
export function isSchemeSnapshotCompatible(
  schemeFingerprint: string | null | undefined,
  currentFingerprint: string | null | undefined
): boolean {
  if (!schemeFingerprint) return true;
  if (!currentFingerprint) return false;
  return schemeFingerprint === currentFingerprint;
}
