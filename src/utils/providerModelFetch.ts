/**
 * Endpoint gating for "fetch available models" in the add-provider form.
 *
 * Sending an API key to a user-supplied URL is a credential disclosure, so the
 * UI only auto-fetches for official provider hosts or local runtimes. Any other
 * remote endpoint must be HTTPS and requires an explicit confirmation.
 */

export interface ModelFetchPolicy {
  allowed: boolean;
  requiresConfirmation: boolean;
  isLocal: boolean;
  isOfficial: boolean;
  host: string;
  reason?: string;
}

const OFFICIAL_PROVIDER_HOSTS = new Set([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.deepseek.com",
]);

export function isLocalProviderHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost")
  );
}

export function isOfficialProviderHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return OFFICIAL_PROVIDER_HOSTS.has(host);
}

export function classifyModelFetchEndpoint(rawUrl: string, apiKey: string): ModelFetchPolicy {
  const cleanUrl = rawUrl.trim();
  const cleanKey = apiKey.trim();
  const reject = (reason: string): ModelFetchPolicy => ({
    allowed: false,
    requiresConfirmation: false,
    isLocal: false,
    isOfficial: false,
    host: "",
    reason,
  });

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return reject("请输入有效的 API Base URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return reject("仅支持 http(s) 协议的 API 地址");
  }

  const host = parsed.hostname.toLowerCase();
  if (isLocalProviderHost(host)) {
    return {
      allowed: true,
      requiresConfirmation: false,
      isLocal: true,
      isOfficial: false,
      host,
    };
  }

  if (!cleanKey) {
    return reject("请先填写 API Key");
  }

  if (parsed.protocol !== "https:") {
    return reject("非本地地址必须使用 HTTPS 才能发送 API Key");
  }

  const isOfficial = isOfficialProviderHost(host);
  return {
    allowed: true,
    requiresConfirmation: !isOfficial,
    isLocal: false,
    isOfficial,
    host,
  };
}

export interface LatestRequestGate {
  /** Start a new request and return its token. */
  begin(): number;
  /** True only while the token still belongs to the newest request. */
  isLatest(token: number): boolean;
  /** Invalidate any in-flight request (unmount, input change, superseded). */
  invalidate(): void;
}

/**
 * Monotonic token gate for async UI requests: only the result of the most
 * recently started request is allowed to update component state.
 */
export function createLatestRequestGate(): LatestRequestGate {
  let latest = 0;
  return {
    begin() {
      latest += 1;
      return latest;
    },
    isLatest(token: number) {
      return token === latest;
    },
    invalidate() {
      latest += 1;
    },
  };
}
