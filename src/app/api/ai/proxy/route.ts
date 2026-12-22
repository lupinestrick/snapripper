import { NextRequest, NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.goog",
]);

// Upper bound for upstream responses (non-streaming body and streaming cumulative bytes).
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_RESPONSE_LABEL = "10MB";
const RESPONSE_TOO_LARGE_MESSAGE = `上游响应超过大小上限（${MAX_RESPONSE_LABEL}），已中止请求`;

class ResponseTooLargeError extends Error {
  constructor() {
    super(RESPONSE_TOO_LARGE_MESSAGE);
    this.name = "ResponseTooLargeError";
  }
}

function exceedsResponseCapByHeader(res: Response): boolean {
  const header = res.headers.get("content-length");
  if (!header) return false;
  const declared = Number(header);
  return Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES;
}

async function readTextWithCap(
  res: Response,
  controller: AbortController
): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        controller.abort();
        void reader.cancel().catch(() => {});
        throw new ResponseTooLargeError();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Reader already released.
    }
  }
}

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, private, loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIP(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = isIP(ip);
  if (version === 4) return isPrivateOrReservedIPv4(ip);
  if (version === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true; // link-local
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice("::ffff:".length);
      if (isIP(mapped) === 4) return isPrivateOrReservedIPv4(mapped);
    }
    return false;
  }
  return true;
}

async function isBlockedTargetUrl(rawUrl: string): Promise<{ blocked: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { blocked: true, reason: "目标 URL 格式无效" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { blocked: true, reason: "仅允许 http/https 协议" };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !hostname ||
    BLOCKED_HOSTS.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return { blocked: true, reason: "禁止通过代理访问本地或保留地址" };
  }
  if (isIP(hostname) !== 0) {
    if (isPrivateOrReservedIP(hostname)) {
      return { blocked: true, reason: "禁止通过代理访问内网、回环或元数据地址" };
    }
    return { blocked: false };
  }
  try {
    const records = await lookup(hostname, { all: true, verbatim: true });
    if (records.length === 0) {
      return { blocked: true, reason: "无法解析目标域名" };
    }
    if (records.some((r) => isPrivateOrReservedIP(r.address))) {
      return { blocked: true, reason: "目标域名解析到内网或保留地址，已拒绝访问" };
    }
  } catch {
    return { blocked: true, reason: "目标域名解析失败" };
  }
  return { blocked: false };
}

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const targetUrl = String(payload?.url || "").trim();
    const method = String(payload?.method || "POST").toUpperCase();
    const headers: Record<string, string> =
      payload?.headers && typeof payload.headers === "object" ? payload.headers : {};
    const body = payload?.body;
    const wantStream = Boolean(payload?.stream);
    const timeoutMs = Math.min(Math.max(Number(payload?.timeoutMs) || 90000, 3000), 180000);

    if (!targetUrl || (!targetUrl.startsWith("https://") && !targetUrl.startsWith("http://"))) {
      return NextResponse.json(
        { error: "无效的目标 API 地址" },
        { status: 400 }
      );
    }

    const urlCheck = await isBlockedTargetUrl(targetUrl);
    if (urlCheck.blocked) {
      return NextResponse.json({ error: urlCheck.reason || "禁止访问目标地址" }, { status: 403 });
    }

    const cleanHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (lower === "host" || lower === "content-length" || lower === "origin" || lower === "referer") {
        continue;
      }
      if (typeof v === "string") {
        cleanHeaders[k] = v;
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onClientAbort = () => controller.abort();
    req.signal.addEventListener("abort", onClientAbort);

    try {
      const upstreamRes = await fetch(targetUrl, {
        method,
        headers: cleanHeaders,
        body: method === "GET" || method === "HEAD" ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        redirect: "manual",
        signal: controller.signal,
      });

      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        return NextResponse.json(
          { error: "代理不支持跟随上游重定向，请直接填写最终 API 端点地址" },
          { status: 403 }
        );
      }

      const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";

      if (exceedsResponseCapByHeader(upstreamRes)) {
        clearTimeout(timeoutId);
        req.signal.removeEventListener("abort", onClientAbort);
        controller.abort();
        void upstreamRes.body?.cancel().catch(() => {});
        return NextResponse.json({ error: RESPONSE_TOO_LARGE_MESSAGE }, { status: 502 });
      }

      if (wantStream && upstreamRes.ok && upstreamRes.body && contentType.toLowerCase().includes("text/event-stream")) {
        const reader = upstreamRes.body.getReader();
        let activeTimeoutId: ReturnType<typeof setTimeout> | null = timeoutId;
        let receivedBytes = 0;
        const resetIdleTimeout = () => {
          if (activeTimeoutId) clearTimeout(activeTimeoutId);
          activeTimeoutId = setTimeout(() => controller.abort(), timeoutMs);
        };
        const cleanupStream = () => {
          if (activeTimeoutId) {
            clearTimeout(activeTimeoutId);
            activeTimeoutId = null;
          }
          req.signal.removeEventListener("abort", onClientAbort);
        };
        resetIdleTimeout();

        const passthrough = new ReadableStream<Uint8Array>({
          async pull(streamController) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                cleanupStream();
                streamController.close();
                return;
              }
              receivedBytes += value.byteLength;
              if (receivedBytes > MAX_RESPONSE_BYTES) {
                cleanupStream();
                controller.abort();
                void reader.cancel().catch(() => {});
                streamController.error(new ResponseTooLargeError());
                return;
              }
              resetIdleTimeout();
              streamController.enqueue(value);
            } catch (err) {
              cleanupStream();
              streamController.error(err);
            }
          },
          cancel() {
            cleanupStream();
            controller.abort();
            void reader.cancel().catch(() => {});
          },
        });

        return new NextResponse(passthrough, {
          status: upstreamRes.status,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
          },
        });
      }

      try {
        const responseText = await readTextWithCap(upstreamRes, controller);
        return new NextResponse(responseText, {
          status: upstreamRes.status,
          headers: {
            "Content-Type": contentType,
          },
        });
      } catch (err) {
        if (err instanceof ResponseTooLargeError) {
          return NextResponse.json({ error: err.message }, { status: 502 });
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
        req.signal.removeEventListener("abort", onClientAbort);
      }
    } catch (innerErr) {
      clearTimeout(timeoutId);
      req.signal.removeEventListener("abort", onClientAbort);
      throw innerErr;
    }
  } catch (err: any) {
    const isTimeout = err?.name === "AbortError";
    return NextResponse.json(
      {
        error: isTimeout
          ? "上游 AI 接口响应超时"
          : `代理请求上游接口失败: ${err?.message || "网络错误"}`,
      },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
