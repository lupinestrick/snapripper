export function extractDomain(url: string): string {
  if (!url) return "unknown";
  const lower = url.toLowerCase();
  if (lower.startsWith("file:")) return "file:";
  if (lower.startsWith("data:")) return "data:";
  if (lower.startsWith("blob:")) return "blob:";
  if (lower.startsWith("about:") || lower.startsWith("chrome:") || lower.startsWith("moz-extension:")) {
    return url.split("/")[0] || url;
  }
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return "other";
  }
}

export const getDomain = extractDomain;

let activeCustomExemptPatterns: string[] = [];

export function parseCustomExemptPatterns(raw: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,，]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

export function setCustomExemptPatterns(patterns: string[] | undefined): void {
  activeCustomExemptPatterns = Array.isArray(patterns)
    ? patterns.map((p) => String(p || "").trim().toLowerCase()).filter(Boolean)
    : [];
}

export function getCustomExemptPatterns(): string[] {
  return activeCustomExemptPatterns;
}

function matchesCustomExemptPattern(url: string, pattern: string): boolean {
  const lowerUrl = url.toLowerCase();
  if (pattern.includes("://")) {
    return lowerUrl.startsWith(pattern);
  }
  if (pattern.includes("/") || pattern.includes(":")) {
    const stripped = lowerUrl.replace(/^https?:\/\/(www\.)?/, "");
    return stripped.startsWith(pattern);
  }
  const domain = extractDomain(url).toLowerCase();
  if (pattern.endsWith(".")) {
    return domain.startsWith(pattern);
  }
  return domain === pattern || domain.endsWith(`.${pattern}`);
}

export function isExemptUrl(
  url: string,
  pinned?: boolean,
  customPatterns: string[] = activeCustomExemptPatterns
): boolean {
  if (pinned) return true;
  if (!url) return true;
  const lower = url.toLowerCase();
  if (
    lower.startsWith("about:") ||
    lower.startsWith("chrome:") ||
    lower.startsWith("moz-extension:") ||
    lower.startsWith("view-source:") ||
    lower.startsWith("edge:") ||
    lower.startsWith("brave:") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("file:") ||
    lower.startsWith("data:") ||
    lower.startsWith("blob:")
  ) {
    return true;
  }
  return customPatterns.some((pattern) => matchesCustomExemptPattern(url, pattern));
}

let activeRedactSensitiveForAI = true;

export function setRedactSensitiveForAI(enabled: boolean | undefined): void {
  activeRedactSensitiveForAI = enabled !== false;
}

export function getRedactSensitiveForAI(): boolean {
  return activeRedactSensitiveForAI;
}

const SENSITIVE_QUERY_PARAMS = new Set([
  "pwd",
  "password",
  "pass",
  "token",
  "access_token",
  "id_token",
  "refresh_token",
  "api_key",
  "apikey",
  "key",
  "secret",
  "auth",
  "session",
  "sid",
  "jwt",
  "cookie",
  "sig",
  "signature",
]);

const EMAIL_PATTERN_RE = /\b([a-zA-Z0-9._%+-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;

/** Mask email addresses inside outbound AI prompt text when privacy redaction is enabled. */
export function redactSensitiveTextForAI(
  text: string,
  enabled: boolean = activeRedactSensitiveForAI
): string {
  if (!enabled || !text) return text;
  return text.replace(EMAIL_PATTERN_RE, (_match, local: string, domain: string) => {
    const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
    return `${visible}***@${domain}`;
  });
}

function redactRawQueryParams(rawUrl: string): string {
  const qIdx = rawUrl.indexOf("?");
  if (qIdx < 0) return rawUrl;
  const hashIdx = rawUrl.indexOf("#", qIdx);
  const query = hashIdx >= 0 ? rawUrl.slice(qIdx + 1, hashIdx) : rawUrl.slice(qIdx + 1);
  const suffix = hashIdx >= 0 ? rawUrl.slice(hashIdx) : "";
  const redacted = query
    .split("&")
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq < 0) return part;
      const key = part.slice(0, eq);
      let decodedKey = key;
      try {
        decodedKey = decodeURIComponent(key);
      } catch {}
      return SENSITIVE_QUERY_PARAMS.has(decodedKey.toLowerCase()) ? `${key}=***` : part;
    })
    .join("&");
  return `${rawUrl.slice(0, qIdx)}?${redacted}${suffix}`;
}

export function cleanUrlForAI(
  url: string,
  redactSensitive: boolean = activeRedactSensitiveForAI
): string {
  try {
    const parsed = new URL(url);
    const trackingParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "fbclid",
      "gclid",
      "ref",
      "source",
      "spm",
      "from",
    ];
    trackingParams.forEach((param) => parsed.searchParams.delete(param));

    const queryParts: string[] = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      const encodedKey = encodeURIComponent(k);
      if (redactSensitive && SENSITIVE_QUERY_PARAMS.has(k.toLowerCase())) {
        queryParts.push(`${encodedKey}=***`);
      } else {
        queryParts.push(`${encodedKey}=${encodeURIComponent(v)}`);
      }
    }

    const cleanPath = parsed.pathname.length > 50 ? parsed.pathname.substring(0, 50) + "..." : parsed.pathname;
    const querySuffix = queryParts.length > 0 ? `?${queryParts.join("&")}` : "";
    return `${parsed.hostname.replace(/^www\./, "")}${cleanPath === "/" ? "" : cleanPath}${querySuffix}`;
  } catch {
    const truncated = url.substring(0, 60);
    if (!redactSensitive) return truncated;
    return redactSensitiveTextForAI(redactRawQueryParams(truncated), true);
  }
}

export function isSafeOpenProtocol(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Central safe opener for snapshot tab URLs: only http(s) URLs reach
 * window.open; javascript:, data:, file:, about: and malformed URLs are ignored.
 */
export function safeOpenUrl(url: string, target = "_blank"): boolean {
  if (!isSafeOpenProtocol(url)) return false;
  const win = (globalThis as { window?: { open?: typeof window.open } }).window;
  if (!win || typeof win.open !== "function") return false;
  win.open(url, target, "noopener,noreferrer");
  return true;
}

export function getFaviconUrl(_url: string, customFavIcon?: string): string {
  // Never leak browsing domains to third-party favicon services; only use snapshot-embedded icons.
  if (customFavIcon && (customFavIcon.startsWith("http") || customFavIcon.startsWith("data:"))) {
    return customFavIcon;
  }
  return "";
}
