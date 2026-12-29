import { isUnsafeRegexPattern } from "@/services/ruleValidation";

export type TabSearchRegexError = "invalid" | "unsafe";

export interface CompiledTabSearchMatcher {
  mode: "empty" | "literal" | "regex";
  query: string;
  error: TabSearchRegexError | null;
  matches: (title: string | undefined, url: string | undefined) => boolean;
}

const REGEX_LITERAL_RE = /^\/(.+)\/([imu]*)$/;
const MAX_SEARCH_REGEX_LENGTH = 200;

export function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeUniqueTerms(raw: string[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw || []) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function getTabSearchErrorMessage(error: TabSearchRegexError | null | undefined): string | null {
  if (error === "invalid") return "正则语法无效";
  if (error === "unsafe") return "正则风险过高";
  return null;
}

/**
 * Compile a workbench/board search query.
 * Strings matching `/pattern/flags` (non-empty pattern, only `i`/`m`/`u` flags)
 * compile as regex (always case-insensitive by default) guarded by length cap & `isUnsafeRegexPattern`;
 * all other inputs stay literal case-insensitive substring searches.
 */
export function compileTabSearchMatcher(rawQuery: string): CompiledTabSearchMatcher {
  const trimmed = (rawQuery || "").trim();
  if (!trimmed) {
    return {
      mode: "empty",
      query: "",
      error: null,
      matches: () => true,
    };
  }

  const regexMatch = REGEX_LITERAL_RE.exec(trimmed);
  if (regexMatch) {
    const pattern = regexMatch[1];
    const rawFlags = regexMatch[2];
    if (pattern.length > MAX_SEARCH_REGEX_LENGTH || isUnsafeRegexPattern(pattern)) {
      return {
        mode: "regex",
        query: trimmed,
        error: "unsafe",
        matches: () => false,
      };
    }
    const flags = rawFlags.includes("i") ? rawFlags : `${rawFlags}i`;
    try {
      const compiled = new RegExp(pattern, flags);
      return {
        mode: "regex",
        query: trimmed,
        error: null,
        matches: (title, url) => compiled.test(title || "") || compiled.test(url || ""),
      };
    } catch {
      return {
        mode: "regex",
        query: trimmed,
        error: "invalid",
        matches: () => false,
      };
    }
  }

  const lower = trimmed.toLowerCase();
  return {
    mode: "literal",
    query: lower,
    error: null,
    matches: (title, url) =>
      (title || "").toLowerCase().includes(lower) || (url || "").toLowerCase().includes(lower),
  };
}

/**
 * Merge searchable keywords into a concise regex OR query (`/a|b|.../i`).
 * Deduplicates case-insensitively and drops longer terms already covered by a shorter term.
 */
export function buildMergedSearchRegexQuery(keywords: string[]): string {
  const cleaned = normalizeUniqueTerms(keywords);
  if (cleaned.length === 0) return "";

  const byLength = [...cleaned].sort((a, b) => a.length - b.length);
  const kept: string[] = [];
  const keptLower: string[] = [];
  for (const term of byLength) {
    const lower = term.toLowerCase();
    if (keptLower.some((existing) => lower.includes(existing))) continue;
    kept.push(term);
    keptLower.push(lower);
  }

  if (kept.length === 1) return kept[0];
  return `/${kept.map(escapeRegExpLiteral).join("|")}/i`;
}
