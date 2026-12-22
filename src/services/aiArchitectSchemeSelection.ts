import type { AIChatMessage, ClusterCompressionReport, ReorganizationScheme } from "@/types/ai";
import { pickRecommendedSchemeIndex } from "./schemeQuality";
import { reportForScheme } from "./schemeClusterSplit";

export interface SchemeSelectionTarget {
  messageId: string;
  schemeId: string;
}

export interface ActiveSchemeTarget {
  messageId: string;
  scheme: ReorganizationScheme;
  isExplicit: boolean;
}

/** Recommended scheme id for a scheme message (index 0 is not assumed to be the best). */
export function resolveRecommendedSchemeId(
  message: AIChatMessage | undefined,
  fallbackReport?: ClusterCompressionReport
): string | null {
  const schemes = message?.schemes;
  if (!message || !schemes?.length) return null;
  const recommendedIdx = pickRecommendedSchemeIndex(schemes, (scheme) =>
    reportForScheme(message, scheme.id, fallbackReport)
  );
  return schemes[recommendedIdx]?.id ?? schemes[0]?.id ?? null;
}

/** Resolve the scheme with the given id, falling back to the recommended scheme. */
export function resolveSelectedScheme(
  message: AIChatMessage | undefined,
  selectedSchemeId: string | null | undefined,
  fallbackReport?: ClusterCompressionReport
): ReorganizationScheme | null {
  const schemes = message?.schemes;
  if (!message || !schemes?.length) return null;
  if (selectedSchemeId) {
    const picked = schemes.find((scheme) => scheme.id === selectedSchemeId);
    if (picked) return picked;
  }
  const recommendedId = resolveRecommendedSchemeId(message, fallbackReport);
  return schemes.find((scheme) => scheme.id === recommendedId) ?? schemes[0] ?? null;
}

/** Selected scheme id to highlight in a message's scheme tabs group. */
export function resolveMessageSelectedSchemeId(
  message: AIChatMessage,
  target: SchemeSelectionTarget | null,
  fallbackReport?: ClusterCompressionReport
): string | null {
  if (target && target.messageId === message.id && message.schemes?.some((s) => s.id === target.schemeId)) {
    return target.schemeId;
  }
  return resolveRecommendedSchemeId(message, fallbackReport);
}

/** Scheme a direct send / quick refine should target for a given source message. */
export function resolveSchemeForMessage(
  message: AIChatMessage | undefined,
  target: SchemeSelectionTarget | null,
  fallbackReport?: ClusterCompressionReport
): ReorganizationScheme | undefined {
  if (!message) return undefined;
  const selectedId = target && target.messageId === message.id ? target.schemeId : null;
  return resolveSelectedScheme(message, selectedId, fallbackReport) ?? undefined;
}

/**
 * Active tweak target: an explicit valid selection wins, otherwise the latest scheme
 * message's recommended scheme. A stale target is ignored so new messages reset selection.
 */
export function resolveActiveSchemeTarget(
  messages: AIChatMessage[],
  target: SchemeSelectionTarget | null,
  fallbackReport?: ClusterCompressionReport
): ActiveSchemeTarget | null {
  if (target) {
    const targetMessage = messages.find((m) => m.id === target.messageId && m.schemes?.length);
    if (targetMessage) {
      const scheme = resolveSelectedScheme(targetMessage, target.schemeId, fallbackReport);
      if (scheme) {
        return { messageId: targetMessage.id, scheme, isExplicit: true };
      }
    }
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message.schemes?.length) continue;
    const scheme = resolveSelectedScheme(message, null, fallbackReport);
    if (scheme) {
      return { messageId: message.id, scheme, isExplicit: false };
    }
  }
  return null;
}
