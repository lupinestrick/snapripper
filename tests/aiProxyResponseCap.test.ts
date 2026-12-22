import { NextRequest } from "next/server";
import { POST } from "../src/app/api/ai/proxy/route";

// Independent source of truth for the cap: 10 MiB (audit PFM(5) / ticket 07).
const LIMIT_BYTES = 10 * 1024 * 1024;
const LIMIT_LABEL = "10MB";
// Public IP literal so the SSRF host check needs no DNS lookup.
const TARGET_URL = "https://93.184.216.34/v1/chat/completions";

type FetchHandler = (url: string, init: RequestInit) => Promise<Response> | Response;

function makeRequest(payload: Record<string, unknown>, signal?: AbortSignal): NextRequest {
  return new NextRequest("http://localhost/api/ai/proxy", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: TARGET_URL, ...payload }),
    signal,
  });
}

interface MockStreamOptions {
  firstChunk?: string;
  totalBytes?: number;
  hang?: boolean;
  contentType?: string;
}

function makeMockUpstreamStream(
  signal: AbortSignal | null | undefined,
  options: MockStreamOptions
): { stream: ReadableStream<Uint8Array>; wasCancelled: () => boolean } {
  const encoder = new TextEncoder();
  const totalBytes = options.totalBytes ?? 0;
  let sent = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (options.firstChunk) {
        controller.enqueue(encoder.encode(options.firstChunk));
      }
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            try {
              controller.error(new DOMException("The operation was aborted.", "AbortError"));
            } catch {
              // Stream already closed/errored.
            }
          },
          { once: true }
        );
      }
    },
    pull(controller) {
      if (options.hang) {
        return new Promise<void>(() => {});
      }
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(64 * 1024, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size).fill(65));
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, wasCancelled: () => cancelled };
}

export async function runAiProxyResponseCapTests(): Promise<boolean> {
  console.log("▶ Running AI Proxy Response Cap Tests...");
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, desc: string) {
    if (condition) {
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } else {
      console.error(`  ❌ FAIL: ${desc}`);
      failed++;
    }
  }

  const originalFetch = globalThis.fetch;

  async function withMockFetch<T>(
    handler: FetchHandler,
    run: (calls: Array<{ url: string; init: RequestInit }>) => Promise<T>
  ): Promise<T> {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      calls.push({ url: String(input), init: init || {} });
      return handler(String(input), init || {});
    }) as typeof fetch;
    try {
      return await run(calls);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  async function readJsonSafely(res: Response): Promise<any> {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  // 1. Non-streaming: oversized Content-Length is rejected before reading the body.
  await withMockFetch(
    (_url, init) => {
      const { stream } = makeMockUpstreamStream(init.signal, {
        firstChunk: "{}",
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": String(LIMIT_BYTES + 1),
        },
      });
    },
    async (calls) => {
      const res = await POST(makeRequest({ stream: false }));
      const body = await readJsonSafely(res);
      assert(res.status === 502, "non-streaming Content-Length over cap returns 502");
      assert(
        typeof body?.error === "string" && body.error.includes(LIMIT_LABEL),
        `non-streaming Content-Length error message names the ${LIMIT_LABEL} cap`
      );
      assert(calls.length === 1 && Boolean(calls[0].init.signal?.aborted), "non-streaming Content-Length rejection aborts upstream");
    }
  );

  // 2. Non-streaming: actual bytes over cap are rejected even without Content-Length.
  await withMockFetch(
    (_url, init) => {
      const { stream } = makeMockUpstreamStream(init.signal, {
        totalBytes: LIMIT_BYTES + 128 * 1024,
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async (calls) => {
      const res = await POST(makeRequest({ stream: false }));
      const body = await readJsonSafely(res);
      assert(res.status === 502, "non-streaming body over cap without Content-Length returns 502");
      assert(
        typeof body?.error === "string" && body.error.includes(LIMIT_LABEL),
        `non-streaming body error message names the ${LIMIT_LABEL} cap`
      );
      assert(calls.length === 1 && Boolean(calls[0].init.signal?.aborted), "non-streaming body rejection aborts upstream");
    }
  );

  // 3. Non-streaming: response within cap passes through unchanged.
  await withMockFetch(
    () =>
      new Response(JSON.stringify({ ok: true, text: "hello" }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
    async () => {
      const res = await POST(makeRequest({ stream: false }));
      const text = await res.text();
      assert(res.status === 200, "non-streaming response within cap returns upstream status");
      assert(
        res.headers.get("content-type") === "application/json; charset=utf-8",
        "non-streaming response within cap preserves content-type"
      );
      assert(text === JSON.stringify({ ok: true, text: "hello" }), "non-streaming response within cap preserves body");
    }
  );

  // 4. Streaming SSE: response within cap passes through unchanged.
  await withMockFetch(
    () => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("data: {\"delta\":\"a\"}\n\n"));
          controller.enqueue(encoder.encode("data: {\"delta\":\"b\"}\n\n"));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
    async () => {
      const res = await POST(makeRequest({ stream: true }));
      const text = await res.text();
      assert(res.status === 200, "streaming SSE within cap returns upstream status");
      assert(
        (res.headers.get("content-type") || "").includes("text/event-stream"),
        "streaming SSE within cap keeps text/event-stream content-type"
      );
      assert(
        text === "data: {\"delta\":\"a\"}\n\ndata: {\"delta\":\"b\"}\n\n",
        "streaming SSE within cap passes events through unchanged"
      );
    }
  );

  // 5. Streaming SSE: cumulative bytes over cap abort upstream and terminate downstream.
  await withMockFetch(
    (_url, init) => {
      const { stream, wasCancelled } = makeMockUpstreamStream(init.signal, {
        totalBytes: LIMIT_BYTES + 2 * 1024 * 1024,
        contentType: "text/event-stream",
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
    async (calls) => {
      const res = await POST(makeRequest({ stream: true }));
      assert(res.status === 200, "streaming SSE over cap starts streaming before limit is hit");
      let streamError: unknown = null;
      let receivedBytes = 0;
      try {
        const reader = res.body!.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          receivedBytes += value.byteLength;
        }
      } catch (err) {
        streamError = err;
      }
      assert(streamError !== null, "streaming SSE over cap terminates downstream stream with an error");
      assert(
        streamError instanceof Error && streamError.message.includes(LIMIT_LABEL),
        `streaming SSE over cap error message names the ${LIMIT_LABEL} cap`
      );
      assert(receivedBytes <= LIMIT_BYTES + 64 * 1024, "streaming SSE over cap stops forwarding near the cap");
      assert(calls.length === 1 && Boolean(calls[0].init.signal?.aborted), "streaming SSE over cap aborts upstream");
    }
  );

  // 6. Streaming SSE: client disconnect aborts upstream and terminates downstream.
  await withMockFetch(
    (_url, init) => {
      const { stream } = makeMockUpstreamStream(init.signal, {
        firstChunk: "data: {\"delta\":\"a\"}\n\n",
        hang: true,
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
    async (calls) => {
      const clientAbort = new AbortController();
      const res = await POST(makeRequest({ stream: true }, clientAbort.signal));
      const reader = res.body!.getReader();
      const first = await reader.read();
      assert(
        !first.done && first.value.byteLength > 0,
        "client disconnect test receives first SSE chunk before disconnecting"
      );
      clientAbort.abort();
      let streamError: unknown = null;
      try {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch (err) {
        streamError = err;
      }
      assert(streamError !== null, "client disconnect terminates downstream stream");
      assert(calls.length === 1 && Boolean(calls[0].init.signal?.aborted), "client disconnect aborts upstream");
    }
  );

  // 7. Streaming SSE: idle timeout aborts upstream and terminates downstream.
  await withMockFetch(
    (_url, init) => {
      const { stream } = makeMockUpstreamStream(init.signal, {
        firstChunk: "data: {\"delta\":\"a\"}\n\n",
        hang: true,
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    },
    async (calls) => {
      const startedAt = Date.now();
      const res = await POST(makeRequest({ stream: true, timeoutMs: 3000 }));
      const reader = res.body!.getReader();
      const first = await reader.read();
      assert(
        !first.done && first.value.byteLength > 0,
        "idle timeout test receives first SSE chunk before upstream stalls"
      );
      let streamError: unknown = null;
      try {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch (err) {
        streamError = err;
      }
      const elapsed = Date.now() - startedAt;
      assert(streamError !== null && elapsed >= 2500, "idle timeout terminates downstream stream after the idle window");
      assert(calls.length === 1 && Boolean(calls[0].init.signal?.aborted), "idle timeout aborts upstream");
    }
  );

  // 8. SSRF protection remains intact (blocked host is rejected before any fetch).
  await withMockFetch(
    () => new Response("should not be called", { status: 200 }),
    async (calls) => {
      const res = await POST(
        new NextRequest("http://localhost/api/ai/proxy", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: "http://127.0.0.1/secret", method: "GET" }),
        })
      );
      assert(res.status === 403, "SSRF protection still rejects loopback targets with 403");
      assert(calls.length === 0, "SSRF-blocked target never reaches fetch");
    }
  );

  console.log(`  AI Proxy Response Cap Tests: ${passed} passed, ${failed} failed`);
  return failed === 0;
}
