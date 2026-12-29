import {
  AIConfig,
  AICallSettings,
  AICallTaskKind,
  AIReasoningEffort,
  AIUsageStats,
  CategoryProportion,
  ProportionReport,
  AI_PROVIDERS,
  AIProviderKey,
  AIProtocolType,
} from "@/types/ai";
import { SideberyTab, CategorizationRule } from "@/types/sidebery";
import { cleanUrlForAI, extractDomain, isExemptUrl, redactSensitiveTextForAI } from "@/utils/urlHelper";
import { AI_EVIDENCE_POLICY, DEFAULT_PROPORTION_ANALYSIS_PROMPT, DEFAULT_RULES_GENERATOR_PROMPT } from "@/constants/aiPrompts";
import { matchTabWithRule } from "./ruleEngine";
import { isGroupTab } from "./snapshotParser";
import {
  buildTabSearchIndex,
  extractMentionedDomains,
  normalizeCategoryKeywords,
} from "./overviewAiAnalysis";

const PRESET_COLORS = [
  "#3b82f6", // blue
  "#10b981", // emerald
  "#ef4444", // red
  "#06b6d4", // cyan
  "#8b5cf6", // purple
  "#f59e0b", // amber
  "#ec4899", // pink
  "#64748b", // slate
  "#f97316", // orange
];

/**
 * URL 端点规范化工具函数：兼容 OpenAI 与 Anthropic 两类接口端点
 */
function hasTrailingApiVersion(cleanUrl: string): boolean {
  return /\/v\d+(?:alpha|beta|\.\d+)?$/i.test(cleanUrl);
}

export function normalizeAnthropicMessagesUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/messages")) return clean;
  if (hasTrailingApiVersion(clean)) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

export function normalizeAnthropicModelsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/models")) return clean;
  if (clean.endsWith("/messages")) return clean.replace(/\/messages$/, "/models");
  if (hasTrailingApiVersion(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

export function normalizeOpenAIChatUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  if (hasTrailingApiVersion(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function normalizeOpenAIModelsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/models")) return clean;
  if (clean.endsWith("/chat/completions")) return clean.replace(/\/chat\/completions$/, "/models");
  if (hasTrailingApiVersion(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

export function normalizeGeminiEndpoint(
  baseUrl: string,
  model: string,
  action: "generateContent" | "streamGenerateContent" | "models",
  apiKey?: string
): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  const versionedBase = hasTrailingApiVersion(clean) ? clean : `${clean}/v1beta`;
  let path =
    action === "models"
      ? `${versionedBase}/models`
      : `${versionedBase}/models/${encodeURIComponent(model)}:${action}`;
  if (action === "streamGenerateContent") {
    path += "?alt=sse";
  }
  if (apiKey) {
    const sep = path.includes("?") ? "&" : "?";
    return `${path}${sep}key=${encodeURIComponent(apiKey)}`;
  }
  return path;
}

/**
 * 解析任意供应商（内置或用户自定义）的元数据定义
 */
export function getProviderMeta(
  config: AIConfig | undefined,
  providerId: string
): {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  models: string[];
  type: AIProtocolType;
  isCustom: boolean;
} {
  const custom = config?.customProviders?.find((c) => c.id === providerId);
  if (custom) {
    return {
      id: custom.id,
      name: custom.name,
      baseUrl: custom.baseUrl,
      model: custom.model,
      models: custom.model ? [custom.model] : [],
      type: custom.type || "openai",
      isCustom: true,
    };
  }
  const builtin = AI_PROVIDERS[providerId] || AI_PROVIDERS.custom;
  return {
    id: providerId,
    name: builtin.name,
    baseUrl: builtin.baseUrl,
    model: builtin.model,
    models: builtin.models || [],
    type: builtin.type || "openai",
    isCustom: providerId === "custom",
  };
}

/**
 * 获取特定 API 选项对应的独立密钥槽位键名
 */
export function getAPIKeySlot(provider: AIProviderKey, type?: AIProtocolType): string {
  if (provider === "custom") {
    return type === "anthropic" ? "custom_anthropic" : "custom_openai";
  }
  return provider;
}

/**
 * 解析当前配置应使用的 API Key（优先使用槽位独立密钥，若无则平滑回退至 config.apiKey）
 */
export function resolveAPIKey(config: AIConfig): string {
  const slot = getAPIKeySlot(config.provider, config.type);
  if (config.apiKeys && typeof config.apiKeys[slot] === "string") {
    return config.apiKeys[slot].trim();
  }
  return (config.apiKey || "").trim();
}

/**
 * 解析当前配置应使用的 API Base URL（优先读取各槽位独立地址，清除并防止回退至 api.custome.ai）
 */
export function resolveBaseURL(config: AIConfig): string {
  const slot = getAPIKeySlot(config.provider, config.type);
  const meta = getProviderMeta(config, config.provider);
  if (config.baseURLs && config.baseURLs[slot] && !config.baseURLs[slot].includes("api.custome.ai")) {
    return config.baseURLs[slot].trim();
  }
  if (config.provider === "custom") {
    if (config.baseURL && !config.baseURL.includes("api.custome.ai")) {
      return config.baseURL.trim();
    }
    return config.type === "anthropic" ? "https://api.anthropic.com/v1" : "https://api.openai.com/v1";
  }
  return (config.baseURL || meta.baseUrl || "").trim();
}

/**
 * 解析当前配置应使用的模型名称
 */
export function resolveModel(config: AIConfig): string {
  const slot = getAPIKeySlot(config.provider, config.type);
  const meta = getProviderMeta(config, config.provider);
  if (config.models && config.models[slot] && config.models[slot].trim()) {
    return config.models[slot].trim();
  }
  if (config.provider === "custom") {
    if (config.model && config.model.trim() && config.model.trim() !== "deepseek-flash") {
      return config.model.trim();
    }
    return config.type === "anthropic" ? "claude-3-7-sonnet-20250219" : "gpt-4o-mini";
  }
  if (config.model && config.model.trim()) {
    return config.model.trim();
  }
  return (meta.model || "gpt-4o-mini").trim();
}

/**
 * 判断某个模型是否为当前槽位正在使用的模型（未显式选择时回退到供应商默认模型）
 */
export function isActiveModel(config: AIConfig, model: string): boolean {
  return resolveModel(config) === model.trim();
}

/**
 * 获取当前槽位的有序可用模型列表：置顶模型排在最前，依次合并预设模型、缓存模型与当前选中模型
 */
export function getOrderedModelsForSlot(
  config: AIConfig,
  extraModels: string[] = []
): string[] {
  const slot = getAPIKeySlot(config.provider, config.type);
  const meta = getProviderMeta(config, config.provider);
  const pinned = config.pinnedModels?.[slot] || [];
  const cached = config.cachedModels?.[slot] || [];
  const presetModels = meta.models || [];
  const currentModel = resolveModel(config);

  const merged = Array.from(
    new Set([
      ...pinned,
      ...(currentModel ? [currentModel] : []),
      ...extraModels,
      ...cached,
      ...presetModels,
    ].map((m) => m.trim()).filter(Boolean))
  );

  const pinnedSet = new Set(pinned);
  return [
    ...merged.filter((m) => pinnedSet.has(m)),
    ...merged.filter((m) => !pinnedSet.has(m)),
  ];
}

export interface AIChatTurn {
  role: "user" | "assistant";
  content: string;
}

function normalizeMultiTurnMessages(messages: AIChatTurn[]): AIChatTurn[] {
  const cleaned: AIChatTurn[] = [];
  for (const m of messages) {
    const text = (m.content || "").trim();
    if (!text) continue;
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === m.role) {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      cleaned.push({ role: m.role, content: text });
    }
  }
  if (cleaned.length > 0 && cleaned[0].role !== "user") {
    cleaned.unshift({ role: "user", content: "请开始分析。" });
  }
  return cleaned;
}

function isLocalEndpoint(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("192.168.") ||
      host.startsWith("10.")
    );
  } catch {
    return false;
  }
}

/**
 * 智能传输层：在浏览器端自动通过 Next.js 服务端代理 (/api/ai/proxy) 彻底绕过国内厂商 CORS 限制；
 * 本地局域网端点 (Ollama) 或无服务端环境自动降级为直连 fetch。
 */
async function smartFetch(
  url: string,
  init: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    stream?: boolean;
  }
): Promise<Response> {
  const canUseProxy = typeof window !== "undefined" && !isLocalEndpoint(url);

  if (canUseProxy) {
    try {
      const proxyRes = await fetch("/api/ai/proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          method: init.method || "POST",
          headers: init.headers || {},
          body: init.body,
          timeoutMs: init.timeoutMs || 90000,
          stream: Boolean(init.stream),
        }),
        signal: init.signal,
      });

      // 若部署在无服务端路由的纯静态环境中返回 404/405，自动回退直连
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        return proxyRes;
      }
    } catch (proxyErr: any) {
      if (proxyErr?.name === "AbortError") throw proxyErr;
      // 代理不可达时平滑回退直连
    }
  }

  return fetch(url, {
    method: init.method || "POST",
    headers: init.headers,
    body: init.body,
    signal: init.signal,
  });
}

export async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const TRANSIENT_RATE_LIMIT_STATUSES = new Set([429, 502, 503]);

async function fetchWithRateLimitRetry(
  url: string,
  init: Parameters<typeof smartFetch>[1],
  maxRetries = 2
): Promise<Response> {
  let res = await smartFetch(url, init);
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (!TRANSIENT_RATE_LIMIT_STATUSES.has(res.status) || init.signal?.aborted) {
      return res;
    }
    // Consume/cancel body before retrying to release network resources cleanly
    try {
      await res.body?.cancel();
    } catch {}
    const retryAfterSec = Number(res.headers?.get("retry-after"));
    const waitMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(Math.max(retryAfterSec * 1000, 500), 8000)
        : 1200 * (attempt + 1);
    await abortableDelay(waitMs, init.signal ?? undefined);
    res = await smartFetch(url, init);
  }
  return res;
}

function extractReadableAIError(status: number, rawText: string): string {
  try {
    const json = JSON.parse(rawText);
    const msg =
      json?.error?.message ||
      json?.base_resp?.status_msg ||
      json?.msg ||
      json?.message ||
      json?.detail;
    if (typeof msg === "string" && msg.trim()) {
      return `HTTP ${status}: ${msg.trim().slice(0, 220)}`;
    }
  } catch {
    // plain text fallback
  }
  return `HTTP ${status}${rawText ? `: ${rawText.slice(0, 200)}` : ""}`;
}

/**
 * 统一多协议多轮对话模型通信驱动 (OpenAI Compatible, Anthropic Claude, Google Gemini)
 */
export interface AICallOptions {
  signal?: AbortSignal;
  stream?: boolean;
  taskKind?: AICallTaskKind;
  /** Explicit per-request timeout override in milliseconds (e.g. short connection probes). */
  timeoutMs?: number;
  onUsage?: (usage: { promptTokens: number; completionTokens: number }) => void;
  onReasoning?: (reasoning: string) => void;
  onReasoningChunk?: (chunk: string, fullReasoning: string) => void;
  onContentChunk?: (chunk: string, fullContent: string) => void;
}

async function consumeSSEStream(
  res: Response,
  protocol: string,
  options?: AICallOptions
): Promise<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  let fullReasoning = "";
  let inThinkTag = false;
  let tagCarry = "";
  let hasUsage = false;
  const pendingUsage = { promptTokens: 0, completionTokens: 0 };
  const recordUsage = (prompt: unknown, completion: unknown) => {
    const p = Number(prompt) || 0;
    const c = Number(completion) || 0;
    if (p > pendingUsage.promptTokens) pendingUsage.promptTokens = p;
    if (c > pendingUsage.completionTokens) pendingUsage.completionTokens = c;
    hasUsage = true;
  };

  const pushReasoning = (chunk: string) => {
    if (!chunk) return;
    fullReasoning += chunk;
    options?.onReasoningChunk?.(chunk, fullReasoning);
  };

  const pushContent = (chunk: string) => {
    if (!chunk) return;
    fullContent += chunk;
    options?.onContentChunk?.(chunk, fullContent);
  };

  // 流式分离内联 <think>...</think> / <thought>...</thought> 标签
  const processTextWithThinkTags = (chunk: string) => {
    let text = tagCarry + chunk;
    tagCarry = "";
    while (text.length > 0) {
      if (!inThinkTag) {
        const openMatch = text.match(/<(?:think|thought)>/i);
        if (openMatch && openMatch.index !== undefined) {
          const before = text.slice(0, openMatch.index);
          if (before) pushContent(before);
          text = text.slice(openMatch.index + openMatch[0].length);
          inThinkTag = true;
          continue;
        }
        // 保留末尾可能被截断的 '<' 前缀
        const lastLt = text.lastIndexOf("<");
        if (lastLt !== -1 && text.length - lastLt < 10) {
          const safe = text.slice(0, lastLt);
          if (safe) pushContent(safe);
          tagCarry = text.slice(lastLt);
          break;
        }
        pushContent(text);
        break;
      } else {
        const closeMatch = text.match(/<\/(?:think|thought)>/i);
        if (closeMatch && closeMatch.index !== undefined) {
          const inside = text.slice(0, closeMatch.index);
          if (inside) pushReasoning(inside);
          text = text.slice(closeMatch.index + closeMatch[0].length);
          inThinkTag = false;
          continue;
        }
        const lastLt = text.lastIndexOf("<");
        if (lastLt !== -1 && text.length - lastLt < 11) {
          const safe = text.slice(0, lastLt);
          if (safe) pushReasoning(safe);
          tagCarry = text.slice(lastLt);
          break;
        }
        pushReasoning(text);
        break;
      }
    }
  };

  const handleDataLine = (rawJson: string) => {
    const trimmed = rawJson.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let data: any;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (protocol === "anthropic") {
      if (data.type === "message_start" && data.message?.usage) {
        recordUsage(data.message.usage.input_tokens, data.message.usage.output_tokens);
      } else if (data.type === "message_delta" && data.usage) {
        recordUsage(data.usage.input_tokens, data.usage.output_tokens);
      } else if (data.type === "content_block_delta" && data.delta) {
        if (data.delta.type === "thinking_delta" && typeof data.delta.thinking === "string") {
          pushReasoning(data.delta.thinking);
        } else if (data.delta.type === "text_delta" && typeof data.delta.text === "string") {
          processTextWithThinkTags(data.delta.text);
        }
      }
      return;
    }

    if (protocol === "gemini") {
      if (data.usageMetadata) {
        recordUsage(
          data.usageMetadata.promptTokenCount,
          data.usageMetadata.candidatesTokenCount
        );
      }
      const parts = data.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (typeof part?.text !== "string") continue;
          if (part.thought) pushReasoning(part.text);
          else processTextWithThinkTags(part.text);
        }
      }
      return;
    }

    // OpenAI compatible
    if (data.usage) {
      recordUsage(data.usage.prompt_tokens, data.usage.completion_tokens);
    }
    const delta = data.choices?.[0]?.delta;
    if (!delta) return;
    const reasoningChunk =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    if (reasoningChunk) pushReasoning(reasoningChunk);
    if (typeof delta.content === "string" && delta.content) {
      processTextWithThinkTags(delta.content);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (line.startsWith("data:")) {
        handleDataLine(line.slice(5));
      }
    }
  }

  buffer += decoder.decode();
  if (buffer.trim().startsWith("data:")) {
    handleDataLine(buffer.trim().slice(5));
  }
  if (tagCarry) {
    if (inThinkTag) pushReasoning(tagCarry);
    else pushContent(tagCarry);
  }

  if (hasUsage) {
    options?.onUsage?.({
      promptTokens: pendingUsage.promptTokens,
      completionTokens: pendingUsage.completionTokens,
    });
  }
  if (fullReasoning.trim()) {
    options?.onReasoning?.(fullReasoning.trim());
  }
  return fullContent || fullReasoning;
}

function extractInlineReasoningTags(raw: string): string {
  if (!raw) return "";
  const matches: string[] = [];
  const regex = /<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(raw)) !== null) {
    const chunk = (m[1] || "").trim();
    if (chunk) matches.push(chunk);
  }
  return matches.join("\n\n");
}

const DEFAULT_RESOLVED_CALL_SETTINGS: AICallSettings = {
  preset: "balanced",
  temperature: 0.2,
  maxTokens: undefined,
  maxContextTokens: 131072,
  reasoningEffort: "auto",
  timeoutSeconds: 120,
  maxHistoryTurns: 6,
  minIntervalSeconds: 1,
  dailyCallLimit: 0,
  dailyTokenLimit: 0,
  lightweightBatchMode: true,
};

export function resolveCallSettings(
  config?: AIConfig,
  taskKind: AICallTaskKind = "heavy"
): AICallSettings {
  const cs = config?.callSettings;
  const lightweightBatchMode = cs?.lightweightBatchMode ?? true;
  const baseTemperature =
    cs?.temperature ?? config?.temperature ?? DEFAULT_RESOLVED_CALL_SETTINGS.temperature;
  const baseEffort = cs?.reasoningEffort ?? DEFAULT_RESOLVED_CALL_SETTINGS.reasoningEffort;
  const baseHistory = Math.min(Math.max(Number(cs?.maxHistoryTurns ?? 6), 0), 30);

  const isLightOverride = taskKind === "light" && lightweightBatchMode;

  return {
    preset: cs?.preset ?? DEFAULT_RESOLVED_CALL_SETTINGS.preset,
    temperature: isLightOverride ? Math.min(baseTemperature, 0.1) : baseTemperature,
    maxTokens:
      cs?.maxTokens && cs.maxTokens > 0
        ? Math.min(Math.max(Number(cs.maxTokens), 128), 65536)
        : undefined,
    maxContextTokens:
      cs?.maxContextTokens && cs.maxContextTokens > 0
        ? Math.min(Math.max(Number(cs.maxContextTokens), 8192), 2097152)
        : DEFAULT_RESOLVED_CALL_SETTINGS.maxContextTokens,
    reasoningEffort: isLightOverride
      ? baseEffort === "off"
        ? "off"
        : "low"
      : baseEffort,
    timeoutSeconds: Math.min(Math.max(Number(cs?.timeoutSeconds) || 120, 10), 300),
    maxHistoryTurns: isLightOverride ? 0 : baseHistory,
    minIntervalSeconds: Math.min(Math.max(Number(cs?.minIntervalSeconds ?? 1), 0), 60),
    dailyCallLimit: Math.max(Number(cs?.dailyCallLimit ?? 0), 0),
    dailyTokenLimit: Math.max(Number(cs?.dailyTokenLimit ?? 0), 0),
    lightweightBatchMode,
  };
}

export function resolveReasoningEffortForRequest(
  effort: AIReasoningEffort | undefined,
  isReasoningModel: boolean
): string | undefined {
  if (effort === "off") return "none";
  if (effort === "low" || effort === "medium" || effort === "high") return effort;
  return isReasoningModel ? "low" : undefined;
}

export function resolveRetryReasoningEffort(
  effort: AIReasoningEffort | undefined,
  isReasoningModel: boolean
): string | undefined {
  if (effort === "off") return "none";
  if (effort === "low" || effort === "medium" || effort === "high") return "low";
  return isReasoningModel ? "low" : undefined;
}

function isReasoningBudgetError(errText: string): boolean {
  const lower = errText.toLowerCase();
  return (
    lower.includes("budget on reasoning") ||
    lower.includes("reasoning tokens count toward max_tokens") ||
    ((lower.includes("max_tokens") || lower.includes("maxoutputtokens")) &&
      (lower.includes("reasoning") || lower.includes("thinking") || lower.includes("no answer")))
  );
}

function getLocalDateKey(nowMs: number): string {
  const now = new Date(nowMs);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

export function checkAICallLimits(
  settings: AICallSettings,
  usage?: AIUsageStats,
  nowMs: number = Date.now()
): { ok: boolean; reason?: string } {
  if (settings.minIntervalSeconds > 0 && usage?.lastCallAt) {
    const elapsedMs = nowMs - usage.lastCallAt;
    const minMs = settings.minIntervalSeconds * 1000;
    if (elapsedMs >= 0 && elapsedMs < minMs) {
      const waitSec = Math.ceil((minMs - elapsedMs) / 1000);
      return {
        ok: false,
        reason: `请求冷却中，请等待 ${waitSec} 秒后再试（可在设置「调用参数与限制」中调整）`,
      };
    }
  }

  if (usage) {
    const today = getLocalDateKey(nowMs);
    const isSameDay = usage.date === today;

    if (settings.dailyCallLimit > 0) {
      const callsToday = isSameDay ? usage.callsToday : 0;
      if (callsToday >= settings.dailyCallLimit) {
        return {
          ok: false,
          reason: `已达到今日调用上限 (${callsToday}/${settings.dailyCallLimit})，可在设置「调用参数与限制」中调整或重置计数`,
        };
      }
    }

    const dailyTokenLimit = settings.dailyTokenLimit ?? 0;
    if (dailyTokenLimit > 0) {
      const tokensToday = isSameDay
        ? (usage.promptTokensToday || 0) + (usage.completionTokensToday || 0)
        : 0;
      if (tokensToday >= dailyTokenLimit) {
        return {
          ok: false,
          reason: `已达到今日 Token 预算上限 (${tokensToday.toLocaleString()}/${dailyTokenLimit.toLocaleString()})，可在设置「调用参数与限制」中调整或重置计数`,
        };
      }
    }
  }

  return { ok: true };
}

const CJK_TOKEN_WEIGHT = 1;
const LATIN_TOKEN_WEIGHT = 0.3;
export const SYSTEM_PROMPT_BUDGET_RATIO = 0.3;
export const LAST_INPUT_BUDGET_RATIO = 0.5;
export const MAX_SYSTEM_PROMPT_TOKENS = 8192;
export const MAX_LAST_INPUT_TOKENS = 16384;

function isCjkCodePoint(code: number): boolean {
  return (
    (code >= 0x3400 && code <= 0x4dbf) || // CJK Extension A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK Unified Ideographs
    (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
    (code >= 0x3040 && code <= 0x30ff) || // Hiragana / Katakana
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0x3000 && code <= 0x303f) || // CJK Symbols and Punctuation
    (code >= 0xff00 && code <= 0xffef) // Fullwidth Forms
  );
}

/**
 * 按字符类别估算 Token 数：CJK 字符约 1 token/字，拉丁/数字约 0.3 token/字符。
 */
export function estimateApproxTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0;
    if (isCjkCodePoint(code)) cjk++;
    else other++;
  }
  return Math.ceil(cjk * CJK_TOKEN_WEIGHT + other * LATIN_TOKEN_WEIGHT);
}

export function getSystemPromptTokenBudget(maxContextTokens?: number): number {
  if (!maxContextTokens || maxContextTokens <= 0) return MAX_SYSTEM_PROMPT_TOKENS;
  return Math.max(
    512,
    Math.min(MAX_SYSTEM_PROMPT_TOKENS, Math.floor(maxContextTokens * SYSTEM_PROMPT_BUDGET_RATIO))
  );
}

export function getLastInputTokenBudget(maxContextTokens?: number): number {
  if (!maxContextTokens || maxContextTokens <= 0) return MAX_LAST_INPUT_TOKENS;
  return Math.max(
    1024,
    Math.min(MAX_LAST_INPUT_TOKENS, Math.floor(maxContextTokens * LAST_INPUT_BUDGET_RATIO))
  );
}

function truncateTextToTokenBudget(text: string, budget: number, marker: string): string {
  if (!text || estimateApproxTokens(text) <= budget) return text;
  if (budget <= 0) return "";
  const markerTokens = estimateApproxTokens(marker);
  const target = budget - markerTokens;
  if (target <= 0) return "";
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateApproxTokens(chars.slice(0, mid).join("")) <= target) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("") + marker;
}

/**
 * 将系统提示裁剪到明确预算（默认 min(8192, 30% 上下文窗口)）以内
 */
export function fitSystemPromptToBudget(systemPrompt: string, maxContextTokens?: number): string {
  if (!systemPrompt) return systemPrompt;
  const budget = getSystemPromptTokenBudget(maxContextTokens);
  return truncateTextToTokenBudget(systemPrompt, budget, "\n…[系统提示过长，已截断]");
}

/**
 * 按最大保留轮数与上下文 Token 上限裁剪对话历史，始终保留最后一条当前用户输入；
 * 系统提示与最后一条输入各有独立预算与硬上限。
 */
export function truncateChatTurns(
  turns: AIChatTurn[],
  maxHistoryTurns: number,
  maxContextTokens?: number,
  systemPrompt?: string
): AIChatTurn[] {
  if (turns.length === 0) return turns;
  const lastInputBudget = getLastInputTokenBudget(maxContextTokens);
  const capLastInput = (list: AIChatTurn[]): AIChatTurn[] => {
    if (list.length === 0) return list;
    const last = list[list.length - 1];
    const capped = truncateTextToTokenBudget(
      last.content,
      lastInputBudget,
      "\n…[输入过长已截断]"
    );
    if (capped === last.content) return list;
    return [...list.slice(0, -1), { ...last, content: capped }];
  };

  if (maxHistoryTurns <= 0) {
    return capLastInput([turns[turns.length - 1]]);
  }
  // 每轮约 2 条消息（user + assistant），始终保留末尾当前轮
  const maxMessages = maxHistoryTurns * 2 + 1;
  let sliced = turns.length <= maxMessages ? [...turns] : turns.slice(turns.length - maxMessages);

  if (maxContextTokens && maxContextTokens > 0) {
    sliced = capLastInput(sliced);
    const sysBudget = getSystemPromptTokenBudget(maxContextTokens);
    const sysTokens = Math.min(estimateApproxTokens(systemPrompt || ""), sysBudget);
    const lastTokens = estimateApproxTokens(sliced[sliced.length - 1].content);
    const historyBudget = Math.max(0, maxContextTokens - sysTokens - lastTokens);
    const tokenCounts = sliced.map((turn) => estimateApproxTokens(turn.content));
    const lastIndex = sliced.length - 1;
    let historyTokens = 0;
    for (let i = 0; i < lastIndex; i++) historyTokens += tokenCounts[i];
    let start = 0;
    while (start < lastIndex && historyTokens > historyBudget) {
      historyTokens -= tokenCounts[start];
      start++;
    }
    if (start > 0) sliced = sliced.slice(start);
  } else {
    sliced = capLastInput(sliced);
  }

  // 确保首条是 user，符合 Anthropic / Gemini 对话规范
  let roleStart = 0;
  while (roleStart < sliced.length - 1 && sliced[roleStart].role !== "user") {
    roleStart++;
  }
  if (roleStart > 0) sliced = sliced.slice(roleStart);
  return sliced;
}

export async function sendAIConversationRequest(
  config: AIConfig,
  systemPrompt: string,
  messages: AIChatTurn[],
  options?: AICallOptions
): Promise<string> {
  const providerMeta = getProviderMeta(config, config.provider);
  const protocol = config.type || providerMeta.type || "openai";
  const apiKey = resolveAPIKey(config);
  const model = resolveModel(config);
  const baseUrl = resolveBaseURL(config);
  const callCfg = resolveCallSettings(config, options?.taskKind ?? "heavy");
  const rawSystemPrompt = systemPrompt.includes(AI_EVIDENCE_POLICY)
    ? systemPrompt
    : `${systemPrompt}\n\n【公共证据边界】\n${AI_EVIDENCE_POLICY}`;
  const effectiveSystemPrompt = fitSystemPromptToBudget(
    rawSystemPrompt,
    callCfg.maxContextTokens
  );
  const normalizedTurns = normalizeMultiTurnMessages(messages);
  const turns = truncateChatTurns(
    normalizedTurns,
    callCfg.maxHistoryTurns,
    callCfg.maxContextTokens,
    effectiveSystemPrompt
  );

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? callCfg.timeoutSeconds * 1000;
  let didTimeout = false;
  const timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener("abort", onExternalAbort);
    }
  }

  let currentEndpoint = "";
  const wantsStream = Boolean(options?.stream || options?.onReasoningChunk || options?.onContentChunk);

  try {
    // 1. Anthropic Claude Protocol
    if (protocol === "anthropic") {
      const endpoint = normalizeAnthropicMessagesUrl(baseUrl);
      currentEndpoint = endpoint;
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
        if (!baseUrl.includes("anthropic.com")) {
          headers["Authorization"] = `Bearer ${apiKey}`;
        }
      }

      const isThinking =
        model.includes("3-7") ||
        model.includes("sonnet-4") ||
        model.includes("opus-4") ||
        model.includes("thinking");
      const effortBudgetMap = { low: 1024, medium: 4096, high: 8192 } as const;
      const thinkingOff = callCfg.reasoningEffort === "off";
      const thinkingBudget =
        !thinkingOff && callCfg.reasoningEffort && callCfg.reasoningEffort !== "auto" && isThinking
          ? effortBudgetMap[callCfg.reasoningEffort]
          : undefined;
      const baseMaxTokens = callCfg.maxTokens ?? 16384;
      const resolvedMaxTokens = thinkingBudget
        ? Math.max(baseMaxTokens, thinkingBudget + 4096)
        : baseMaxTokens;
      const requestBody: Record<string, any> = {
        model,
        max_tokens: resolvedMaxTokens,
        system: effectiveSystemPrompt,
        messages: turns.map((t) => ({ role: t.role, content: t.content })),
      };
      if (wantsStream) {
        requestBody.stream = true;
      }
      if ((!isThinking || thinkingOff) && callCfg.temperature !== undefined) {
        requestBody.temperature = callCfg.temperature;
      }
      if (thinkingOff && isThinking) {
        requestBody.thinking = { type: "disabled" };
      } else if (thinkingBudget) {
        requestBody.thinking = { type: "enabled", budget_tokens: thinkingBudget };
      }

      let res = await fetchWithRateLimitRetry(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
        timeoutMs,
        stream: wantsStream,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        if (isReasoningBudgetError(errText)) {
          const retryBody: Record<string, any> = {
            ...requestBody,
            max_tokens: Math.max(resolvedMaxTokens * 2, 32768),
            ...(thinkingBudget ? { thinking: { type: "enabled", budget_tokens: 1024 } } : {}),
          };
          res = await smartFetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify(retryBody),
            signal: controller.signal,
            timeoutMs,
            stream: wantsStream,
          });
          if (!res.ok) {
            const retryErrText = await res.text().catch(() => "");
            throw new Error(`Anthropic 接口错误 (${extractReadableAIError(res.status, retryErrText)})`);
          }
        } else {
          throw new Error(`Anthropic 接口错误 (${extractReadableAIError(res.status, errText)})`);
        }
      }

      if (wantsStream && res.body && res.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) {
        return await consumeSSEStream(res, "anthropic", options);
      }

      const data = await res.json();
      options?.onUsage?.({
        promptTokens: Number(data?.usage?.input_tokens) || 0,
        completionTokens: Number(data?.usage?.output_tokens) || 0,
      });
      if (Array.isArray(data.content)) {
        const thinkingBlocks = data.content
          .filter((b: any) => b.type === "thinking")
          .map((b: any) => String(b.thinking || b.text || "").trim())
          .filter(Boolean);
        const textBlocks = data.content
          .filter((b: any) => b.type === "text" || (typeof b.text === "string" && b.type !== "thinking"))
          .map((b: any) => b.text || "");
        const joinedText = textBlocks.length > 0 ? textBlocks.join("") : data.content[0]?.text || data.content[0]?.thinking || "";
        const combinedReasoning = [...thinkingBlocks, extractInlineReasoningTags(joinedText)].filter(Boolean).join("\n\n");
        if (combinedReasoning) options?.onReasoning?.(combinedReasoning);
        return joinedText;
      }
      if (typeof data.text === "string") return data.text;
      if (typeof data.completion === "string") return data.completion;
      return "";
    }

    // 2. Google Gemini Protocol (同时支持官方端点与国内反代/中转端点)
    if (protocol === "gemini") {
      const endpoint = normalizeGeminiEndpoint(
        baseUrl,
        model,
        wantsStream ? "streamGenerateContent" : "generateContent"
      );
      currentEndpoint = endpoint;
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (apiKey) {
        headers["x-goog-api-key"] = apiKey;
      }

      const generationConfig: Record<string, any> = {
        temperature: callCfg.temperature ?? 0.2,
      };
      const lowerGeminiModel = model.toLowerCase();
      const supportsGeminiThinking =
        lowerGeminiModel.includes("2.5") ||
        lowerGeminiModel.includes("3.") ||
        lowerGeminiModel.includes("thinking");
      if (callCfg.reasoningEffort && callCfg.reasoningEffort !== "auto" && supportsGeminiThinking) {
        const geminiBudgets = { off: 0, low: 1024, medium: 4096, high: 8192 } as const;
        generationConfig.thinkingConfig = {
          thinkingBudget: geminiBudgets[callCfg.reasoningEffort],
        };
      }
      if (callCfg.maxTokens) {
        generationConfig.maxOutputTokens = generationConfig.thinkingConfig
          ? Math.max(callCfg.maxTokens, generationConfig.thinkingConfig.thinkingBudget + 4096)
          : callCfg.maxTokens;
      }

      let res = await fetchWithRateLimitRetry(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: effectiveSystemPrompt }] },
          contents: turns.map((t) => ({
            role: t.role === "assistant" ? "model" : "user",
            parts: [{ text: t.content }],
          })),
          generationConfig,
        }),
        signal: controller.signal,
        timeoutMs,
        stream: wantsStream,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        if (isReasoningBudgetError(errText)) {
          const retryConfig: Record<string, any> = {
            temperature: generationConfig.temperature,
            maxOutputTokens: Math.max((callCfg.maxTokens ?? 8192) * 2, 32768),
            ...(supportsGeminiThinking ? { thinkingConfig: { thinkingBudget: 1024 } } : {}),
          };
          res = await smartFetch(endpoint, {
            method: "POST",
            headers,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: effectiveSystemPrompt }] },
              contents: turns.map((t) => ({
                role: t.role === "assistant" ? "model" : "user",
                parts: [{ text: t.content }],
              })),
              generationConfig: retryConfig,
            }),
            signal: controller.signal,
            timeoutMs,
            stream: wantsStream,
          });
          if (!res.ok) {
            const retryErrText = await res.text().catch(() => "");
            throw new Error(`Gemini 接口错误 (${extractReadableAIError(res.status, retryErrText)})`);
          }
        } else {
          throw new Error(`Gemini 接口错误 (${extractReadableAIError(res.status, errText)})`);
        }
      }

      if (wantsStream && res.body && res.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) {
        return await consumeSSEStream(res, "gemini", options);
      }

      const data = await res.json();
      options?.onUsage?.({
        promptTokens: Number(data?.usageMetadata?.promptTokenCount) || 0,
        completionTokens: Number(data?.usageMetadata?.candidatesTokenCount) || 0,
      });
      const parts = data.candidates?.[0]?.content?.parts || [];
      const thoughtParts = parts
        .filter((p: any) => p.thought && typeof p.text === "string")
        .map((p: any) => p.text.trim())
        .filter(Boolean);
      const textParts = parts
        .filter((p: any) => typeof p.text === "string" && !p.thought)
        .map((p: any) => p.text);
      const joinedText = textParts.length > 0 ? textParts.join("") : parts.map((p: any) => p.text || "").join("");
      const combinedReasoning = [...thoughtParts, extractInlineReasoningTags(joinedText)].filter(Boolean).join("\n\n");
      if (combinedReasoning) options?.onReasoning?.(combinedReasoning);
      return joinedText;
    }

    // 3. OpenAI Compatible Protocol (DeepSeek, 硅基流动, 百炼, 智谱 GLM, 火山 Ark, Kimi, MiniMax, 混元, Ollama 等)
    const endpoint = normalizeOpenAIChatUrl(baseUrl);
    currentEndpoint = endpoint;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    const lowerModel = model.toLowerCase();
    const isReasoningModel =
      lowerModel.includes("reasoner") ||
      lowerModel.includes("r1") ||
      lowerModel.startsWith("o1") ||
      lowerModel.startsWith("o3") ||
      lowerModel.includes("qwq") ||
      lowerModel.includes("thinking") ||
      lowerModel.includes("-z1") ||
      lowerModel.includes("gpt-5") ||
      lowerModel.includes("qwen3") ||
      lowerModel.includes("qwq") ||
      lowerModel.includes("thinking");

    const openAiMessages =
      lowerModel.startsWith("o1-mini") || lowerModel.startsWith("o1-preview")
        ? turns.map((t, idx) =>
            idx === 0 ? { role: t.role, content: `${effectiveSystemPrompt}\n\n${t.content}` } : { role: t.role, content: t.content }
          )
        : [{ role: "system", content: effectiveSystemPrompt }, ...turns.map((t) => ({ role: t.role, content: t.content }))];

    const requestBody: Record<string, any> = {
      model,
      messages: openAiMessages,
    };
    if (wantsStream) {
      requestBody.stream = true;
    }

    // 若用户显式设置了 maxTokens 且非推理模型，则透传；默认不强制传递以避免部分国内模型或推理模型预算耗尽
    if (!isReasoningModel && callCfg.temperature !== undefined) {
      requestBody.temperature = callCfg.temperature;
    }
    if (!isReasoningModel && callCfg.maxTokens) {
      requestBody.max_tokens = callCfg.maxTokens;
    }
    if (callCfg.reasoningEffort && callCfg.reasoningEffort !== "auto") {
      requestBody.reasoning_effort = resolveReasoningEffortForRequest(
        callCfg.reasoningEffort,
        isReasoningModel
      );
    }

    let res = await fetchWithRateLimitRetry(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
      timeoutMs,
      stream: wantsStream,
    });

    // 参数兼容性与推理预算自愈重试：
    // 1) 推理模型/代理因 max_tokens 被思考耗尽时，移除 max_tokens 并降低 reasoning_effort 重试；
    // 2) 部分网关/模型对扩展参数返回 400/422（或拒绝 stream: true / 501）时，降级为极简参数或非流式重试。
    const isMinimalParamError = (status: number, lower: string) =>
      (status === 400 || status === 422) &&
      (lower.includes("temperature") ||
        lower.includes("max_tokens") ||
        lower.includes("reasoning") ||
        lower.includes("effort") ||
        lower.includes("none") ||
        lower.includes("system") ||
        lower.includes("invalid") ||
        lower.includes("unsupported") ||
        lower.includes("unknown") ||
        lower.includes("extra"));

    const isStreamUnsupportedError = (status: number, lower: string) =>
      wantsStream &&
      (status === 501 ||
        ((status === 400 || status === 422) &&
          (lower.includes("stream") || lower.includes("sse") || lower.includes("event-stream"))));

    let effectiveWantsStream = wantsStream;
    if (!res.ok) {
      const firstErrText = await res.text().catch(() => "");
      const errLower = firstErrText.toLowerCase();
      if (isReasoningBudgetError(firstErrText)) {
        const retryEffort = resolveRetryReasoningEffort(callCfg.reasoningEffort, isReasoningModel);
        const retryBody: Record<string, any> = {
          model,
          messages: openAiMessages,
          ...(effectiveWantsStream ? { stream: true } : {}),
          ...(requestBody.temperature !== undefined ? { temperature: requestBody.temperature } : {}),
          ...(retryEffort ? { reasoning_effort: retryEffort } : {}),
        };
        res = await smartFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(retryBody),
          signal: controller.signal,
          timeoutMs,
          stream: effectiveWantsStream,
        });
      } else if (isStreamUnsupportedError(res.status, errLower)) {
        effectiveWantsStream = false;
        const { stream: _dropped, ...nonStreamBody } = requestBody;
        res = await smartFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(nonStreamBody),
          signal: controller.signal,
          timeoutMs,
          stream: false,
        });
      } else if (isMinimalParamError(res.status, errLower)) {
        const minimalMessages = turns.map((t, idx) =>
          idx === 0
            ? { role: t.role, content: `${effectiveSystemPrompt}\n\n${t.content}` }
            : { role: t.role, content: t.content }
        );
        if (errLower.includes("stream")) {
          effectiveWantsStream = false;
        }
        res = await smartFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model,
            messages: errLower.includes("system") ? minimalMessages : openAiMessages,
            ...(effectiveWantsStream ? { stream: true } : {}),
          }),
          signal: controller.signal,
          timeoutMs,
          stream: effectiveWantsStream,
        });
      } else {
        throw new Error(`AI 服务响应错误 (${extractReadableAIError(res.status, firstErrText)} · ${endpoint})`);
      }
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`AI 服务响应错误 (${extractReadableAIError(res.status, errText)} · ${endpoint})`);
    }

    if (effectiveWantsStream && res.body && res.headers.get("content-type")?.toLowerCase().includes("text/event-stream")) {
      try {
        return await consumeSSEStream(res, "openai", options);
      } catch (streamErr: any) {
        if (streamErr?.name === "AbortError") throw streamErr;
        const fallbackRes = await smartFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({ model, messages: openAiMessages }),
          signal: controller.signal,
          timeoutMs,
          stream: false,
        });
        if (!fallbackRes.ok) {
          const fallbackErrText = await fallbackRes.text().catch(() => "");
          throw new Error(
            `AI 服务响应错误 (${extractReadableAIError(fallbackRes.status, fallbackErrText)} · ${endpoint})`
          );
        }
        res = fallbackRes;
      }
    }

    const data = await res.json();
    options?.onUsage?.({
      promptTokens: Number(data?.usage?.prompt_tokens) || 0,
      completionTokens: Number(data?.usage?.completion_tokens) || 0,
    });
    const choice = data.choices?.[0];
    const message = choice?.message;

    let content = "";
    if (typeof message?.content === "string") {
      content = message.content;
    } else if (Array.isArray(message?.content)) {
      content = message.content.map((p: any) => p.text || p.content || "").join("");
    } else if (typeof choice?.text === "string") {
      content = choice.text;
    }

    if (!content.trim() && typeof message?.reasoning_content === "string") {
      content = message.reasoning_content;
    }

    if (!content.trim()) {
      if (typeof data?.output?.text === "string") {
        content = data.output.text;
      } else if (typeof data?.result === "string") {
        content = data.result;
      } else if (typeof data?.response === "string") {
        content = data.response;
      } else if (typeof data?.text === "string") {
        content = data.text;
      } else if (typeof data?.output === "string") {
        content = data.output;
      }
    }

    const nativeReasoning =
      typeof message?.reasoning_content === "string"
        ? message.reasoning_content.trim()
        : typeof message?.reasoning === "string"
          ? message.reasoning.trim()
          : "";
    const inlineReasoning = extractInlineReasoningTags(content);
    const combinedReasoning = [nativeReasoning, inlineReasoning].filter(Boolean).join("\n\n");
    if (combinedReasoning) {
      options?.onReasoning?.(combinedReasoning);
    }

    return content;
  } catch (err: any) {
    if (err?.name === "AbortError" || controller.signal.aborted) {
      // Distinguish a user-initiated cancel from an internal timeout: callers
      // rely on AbortError to show "已中止" instead of a misleading timeout.
      if (didTimeout) {
        throw new Error(`AI 请求超时 (${timeoutMs / 1000} 秒未收到响应)，请检查网络连接或更换模型`);
      }
      if (options?.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      throw err;
    }
    if (err instanceof TypeError && err.message.includes("fetch")) {
      throw new Error(`无法连接到 AI 服务端点 (${currentEndpoint || baseUrl})，请检查网络连接与 Base URL`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (options?.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

/**
 * 单轮快捷对话封装（向后兼容旧调用）
 */
export async function sendAIChatRequest(
  config: AIConfig,
  systemPrompt: string,
  userPrompt: string,
  options?: AICallOptions
): Promise<string> {
  return sendAIConversationRequest(config, systemPrompt, [{ role: "user", content: userPrompt }], options);
}

export const TEST_AI_CONNECTION_TIMEOUT_MS = 15_000;

export async function testAIConnection(
  config: AIConfig,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<{ success: boolean; message: string }> {
  try {
    const reply = await sendAIConversationRequest(
      config,
      "You are a helpful assistant.",
      [{ role: "user", content: "Respond with only the word OK" }],
      {
        taskKind: "light",
        signal: options?.signal,
        timeoutMs: options?.timeoutMs ?? TEST_AI_CONNECTION_TIMEOUT_MS,
      }
    );

    if (reply) {
      return { success: true, message: "连接成功！AI 接口响应正常。" };
    }
    return { success: false, message: "服务未返回有效内容" };
  } catch (err: any) {
    if (err?.name === "AbortError" || options?.signal?.aborted) {
      return { success: false, message: "连接测试已取消" };
    }
    return { success: false, message: `网络连接失败: ${err.message || "无法访问指定端点"}` };
  }
}

export const pingAIEndpoint = testAIConnection;

/**
 * 动态获取当前配置服务商所支持的可用模型列表
 */
export async function fetchAvailableModels(config: AIConfig): Promise<string[]> {
  const providerMeta = getProviderMeta(config, config.provider);
  const protocol = config.type || providerMeta.type || "openai";
  const apiKey = resolveAPIKey(config);
  const rawBaseUrl = resolveBaseURL(config);

  if (!rawBaseUrl) {
    throw new Error("请先填写有效的 API Base URL");
  }

  const controller = new AbortController();
  const timeoutMs = 15000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // 1. Anthropic Claude Protocol
    if (protocol === "anthropic") {
      const endpoint = normalizeAnthropicModelsUrl(rawBaseUrl);

      const headers: Record<string, string> = {
        "anthropic-version": "2023-06-01",
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
        if (!rawBaseUrl.includes("anthropic.com")) {
          headers["Authorization"] = `Bearer ${apiKey}`;
        }
      }

      const res = await smartFetch(endpoint, {
        method: "GET",
        headers,
        signal: controller.signal,
        timeoutMs,
      });

      if (!res.ok) {
        const err = await res.text().catch(() => "");
        throw new Error(`获取 Anthropic 模型列表失败 (${extractReadableAIError(res.status, err)})`);
      }

      const data = await res.json();
      const list = Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : [];
      const models: string[] = list.map((m: any) => String(m.id || m.name || m || "")).filter(Boolean);
      if (models.length > 0) return Array.from(new Set(models)).sort();
      throw new Error("未解析到有效的 Anthropic 模型列表");
    }

    // 2. Google Gemini Protocol
    if (protocol === "gemini") {
      const endpoint = normalizeGeminiEndpoint(rawBaseUrl, "", "models");
      const headers: Record<string, string> = {};
      if (apiKey) headers["x-goog-api-key"] = apiKey;

      const res = await smartFetch(endpoint, {
        method: "GET",
        headers,
        signal: controller.signal,
        timeoutMs,
      });
      if (!res.ok) {
        const err = await res.text().catch(() => "");
        throw new Error(`获取 Gemini 模型列表失败 (${extractReadableAIError(res.status, err)})`);
      }
      const data = await res.json();
      const list = Array.isArray(data.models) ? data.models : [];
      const models: string[] = list
        .map((m: any) => String(m.name ? m.name.replace(/^models\//, "") : m.id || m || ""))
        .filter(Boolean);
      if (models.length > 0) return Array.from(new Set(models)).sort();
      throw new Error("未解析到有效的 Gemini 模型列表");
    }

    // 3. OpenAI Compatible Protocol
    const endpoint = normalizeOpenAIModelsUrl(rawBaseUrl);

    const headers: Record<string, string> = {};
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    let res = await smartFetch(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal,
      timeoutMs,
    });

    if (!res.ok && res.status === 404 && !endpoint.includes("/v1/models")) {
      const fallbackEndpoint = `${rawBaseUrl.replace(/\/+$/, "")}/v1/models`;
      const fallbackRes = await smartFetch(fallbackEndpoint, {
        method: "GET",
        headers,
        signal: controller.signal,
        timeoutMs,
      }).catch(() => null);
      if (fallbackRes && fallbackRes.ok) {
        res = fallbackRes;
      }
    }

    if (!res.ok && (rawBaseUrl.includes("11434") || rawBaseUrl.includes("localhost"))) {
      const ollamaEndpoint = `${rawBaseUrl.replace(/\/v1\/?$/, "")}/api/tags`;
      const ollamaRes = await smartFetch(ollamaEndpoint, {
        method: "GET",
        signal: controller.signal,
        timeoutMs,
      }).catch(() => null);
      if (ollamaRes && ollamaRes.ok) {
        const ollamaData = await ollamaRes.json();
        if (Array.isArray(ollamaData.models)) {
          const models: string[] = ollamaData.models.map((m: any) => String(m.name || m.model || m || "")).filter(Boolean);
          if (models.length > 0) return Array.from(new Set(models)).sort();
        }
      }
    }

    if (!res.ok) {
      const err = await res.text().catch(() => "");
      throw new Error(`获取模型列表失败 (${extractReadableAIError(res.status, err)})`);
    }

    const data = await res.json();
    let list: any[] = [];
    if (Array.isArray(data.data)) {
      list = data.data;
    } else if (Array.isArray(data.models)) {
      list = data.models;
    } else if (Array.isArray(data)) {
      list = data;
    }

    const models: string[] = list
      .map((m: any) => String(m.id || m.name || m || ""))
      .filter(Boolean);

    if (models.length === 0) {
      throw new Error("接口返回的数据中未包含模型标识 (id/name)");
    }

    return Array.from(new Set(models)).sort((a, b) => a.localeCompare(b));
  } catch (err: any) {
    if (err.name === "AbortError" || controller.signal.aborted) {
      throw new Error("获取模型列表超时 (超过 15 秒未响应)，请检查网络连接或接口地址");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 修复 LLM 返回的常见非标准 JSON 语法缺陷：
 * 1. 弯引号 / 全角引号替换
 * 2. 去除行尾或单行注释 // ...
 * 3. 去除多行注释
 * 4. 去除数组与对象尾部多余逗号 (Trailing Commas)
 * 5. 去除省略号 ...
 */
export function repairJSONString(str: string): string {
  const s = str.trim();
  let out = "";
  let inString = false;
  let curlyString = false;
  let i = 0;

  const isWhitespace = (ch: string) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
  const skipComment = (start: number): number => {
    if (s[start] === "/" && s[start + 1] === "/") {
      let j = start + 2;
      while (j < s.length && s[j] !== "\n" && s[j] !== "\r") j++;
      return j;
    }
    if (s[start] === "/" && s[start + 1] === "*") {
      let j = start + 2;
      while (j < s.length && !(s[j] === "*" && s[j + 1] === "/")) j++;
      return Math.min(s.length, j + 2);
    }
    return -1;
  };

  while (i < s.length) {
    const ch = s[i];

    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < s.length) {
        out += s[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"' || (curlyString && ch === "\u201D")) {
        inString = false;
        curlyString = false;
      }
      i++;
      continue;
    }

    // 字符串外：弯双引号统一为合法引号并进入字符串状态
    if (ch === '"') {
      inString = true;
      curlyString = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === "\u201C" || ch === "\u201D") {
      inString = true;
      curlyString = true;
      out += '"';
      i++;
      continue;
    }

    // 字符串外：单行/多行注释
    if (ch === "/" && (s[i + 1] === "/" || s[i + 1] === "*")) {
      i = skipComment(i);
      continue;
    }

    // 字符串外：对象/数组末尾多余逗号（允许逗号与右括号之间夹有注释/空白）
    if (ch === ",") {
      let j = i + 1;
      while (j < s.length) {
        if (isWhitespace(s[j])) {
          j++;
          continue;
        }
        if (s[j] === "/" && (s[j + 1] === "/" || s[j + 1] === "*")) {
          j = skipComment(j);
          continue;
        }
        break;
      }
      if (s[j] === "]" || s[j] === "}") {
        i++;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * 鲁棒性 JSON 提取与解析器：
 * - 剥离 DeepSeek-R1 / QwQ 等推理模型的 <think>...</think> 标签
 * - 支持解析 Markdown ```json ``` 代码块
 * - 自动寻找最外层匹配的 { ... } 或 [ ... ] 边界
 * - 语法修复 (容错尾部逗号、注释等)
 * - 若 JSON 严重残缺或被截断，启用正则智能回退提取分类比例
 */
export function extractAndParseJSON<T = any>(rawContent: string): T {
  if (!rawContent || typeof rawContent !== "string") {
    throw new Error("AI 未返回任何文本内容");
  }

  // 1. 过滤思考标签 (<think>...</think> 或 <thought>...</thought>)
  let text = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<thought>[\s\S]*?<\/thought>/gi, "")
    .trim();

  if (!text) {
    // 若过滤后为空（例如模型未正常闭合思考标签），尝试在原文本中提取
    text = rawContent;
  }

  // 2. 优先匹配 Markdown 代码块 ```json ... ```
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch && codeBlockMatch[1].trim()) {
    const inner = codeBlockMatch[1].trim();
    try {
      return JSON.parse(inner);
    } catch {
      try {
        return JSON.parse(repairJSONString(inner));
      } catch {
        // 继续向下尝试更宽容的提取
      }
    }
  }

  // 3. 寻找最外层的合法 JSON 边界（支持 {...} 或 [...]）
  const firstBrace = text.indexOf("{");
  const firstBracket = text.indexOf("[");

  let candidate = "";
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    const lastBrace = text.lastIndexOf("}");
    if (lastBrace > firstBrace) {
      candidate = text.slice(firstBrace, lastBrace + 1);
    }
  } else if (firstBracket !== -1) {
    const lastBracket = text.lastIndexOf("]");
    if (lastBracket > firstBracket) {
      candidate = text.slice(firstBracket, lastBracket + 1);
    }
  }

  if (candidate) {
    try {
      return JSON.parse(candidate);
    } catch {
      try {
        return JSON.parse(repairJSONString(candidate));
      } catch {
        // 尝试解析整段修复文本
      }
    }
  }

  // 4. 尝试修复整段文本直接解析
  try {
    return JSON.parse(repairJSONString(text));
  } catch {
    // 无法直接 JSON.parse，尝试正则兜底提取
  }

  // 5. 模式回退提取：扫描类似 "name": "...", "ratio": 30 的结构
  const categoryRegex = /"name"\s*:\s*"([^"]+)"[\s\S]*?"(?:ratio|percentage)"\s*:\s*"?(\d+(?:\.\d+)?)%?"?/gi;
  const extractedCategories: Array<{ name: string; ratio: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = categoryRegex.exec(text)) !== null) {
    const name = match[1].trim();
    const ratio = parseFloat(match[2]);
    if (name && !isNaN(ratio)) {
      extractedCategories.push({ name, ratio });
    }
  }

  if (extractedCategories.length >= 2) {
    return {
      categories: extractedCategories,
      suggestedAction: "建议按上述比例分类并折叠为分组。",
    } as unknown as T;
  }

  // 6. 列表文本回退提取：扫描类似 "1. 💻 开发与技术 (35%)" 或 "- 影音娱乐: 20%"
  const bulletRegex = /(?:^|\n)\s*(?:[\d\.\-\*#]+)?\s*([^\n\:\(\)]{2,30}?)\s*[:：\(（]\s*(\d+(?:\.\d+)?)\s*[%％]/g;
  const bulletCategories: Array<{ name: string; ratio: number }> = [];
  while ((match = bulletRegex.exec(text)) !== null) {
    const name = match[1].trim().replace(/^[-*•\d\.\s]+/, "");
    const ratio = parseFloat(match[2]);
    if (name && !isNaN(ratio) && ratio > 0 && ratio <= 100) {
      bulletCategories.push({ name, ratio });
    }
  }

  if (bulletCategories.length >= 2) {
    return {
      categories: bulletCategories,
      suggestedAction: "建议按上述比例分类并折叠为分组。",
    } as unknown as T;
  }

  throw new Error(`AI 返回的内容中未找到有效 JSON (原始内容预览: ${rawContent.slice(0, 100).replace(/\s+/g, " ")}...)`);
}

/**
 * 智能标签特征摘要压缩引擎：
 * - 针对中小规模快照 (<= 100 标签)，输出详细指纹特征
 * - 针对超大规模快照 (> 100 标签)，按高频域名聚合并附带典型标题，降低 90% 提示词 Token 消耗，杜绝模型上下文超限与截断报错
 */
export function generateTabsSummary(tabs: SideberyTab[]): string {
  const nonExempt = tabs.filter((t) => !isExemptUrl(t.url, t.pinned));
  if (nonExempt.length === 0) return "[]";

  if (nonExempt.length <= 100) {
    return JSON.stringify(
      nonExempt.map((t) => ({
        id: String(t.id),
        domain: extractDomain(t.url),
        path: cleanUrlForAI(t.url),
        title: redactSensitiveTextForAI((t.title || "").slice(0, 45)),
      })),
      null,
      1
    );
  }

  // 大规模标签聚合并统计高频域名
  const domainMap = new Map<string, { count: number; sampleTitles: Set<string> }>();
  for (const t of nonExempt) {
    const domain = extractDomain(t.url);
    const existing = domainMap.get(domain);
    const title = redactSensitiveTextForAI((t.title || "").trim());
    if (!existing) {
      const titles = new Set<string>();
      if (title) titles.add(title.slice(0, 40));
      domainMap.set(domain, { count: 1, sampleTitles: titles });
    } else {
      existing.count++;
      if (title && existing.sampleTitles.size < 3) {
        existing.sampleTitles.add(title.slice(0, 40));
      }
    }
  }

  const sortedDomains = Array.from(domainMap.entries()).sort((a, b) => b[1].count - a[1].count);

  // 针对超过 50 个独立域名的特大规模快照（如上千个标签），聚合长尾零散站点，大幅精简 Prompt 并杜绝模型超时
  const MAX_DETAILED_DOMAINS = 50;
  let domainSummary: Array<{ domain: string; tabCount: number; percentage: string; sampleTitles?: string[] }>;

  if (sortedDomains.length <= MAX_DETAILED_DOMAINS) {
    domainSummary = sortedDomains.map(([domain, data]) => ({
      domain,
      tabCount: data.count,
      percentage: `${((data.count / nonExempt.length) * 100).toFixed(1)}%`,
      sampleTitles: Array.from(data.sampleTitles),
    }));
  } else {
    const topDomains = sortedDomains.slice(0, MAX_DETAILED_DOMAINS);
    const tailDomains = sortedDomains.slice(MAX_DETAILED_DOMAINS);

    domainSummary = topDomains.map(([domain, data]) => ({
      domain,
      tabCount: data.count,
      percentage: `${((data.count / nonExempt.length) * 100).toFixed(1)}%`,
      sampleTitles: Array.from(data.sampleTitles),
    }));

    let tailCount = 0;
    const tailSamples: string[] = [];
    for (const [, data] of tailDomains) {
      tailCount += data.count;
      for (const st of data.sampleTitles) {
        if (tailSamples.length < 5) tailSamples.push(st);
      }
    }

    domainSummary.push({
      domain: `其他长尾零散站点 (共 ${tailDomains.length} 个独立网站)`,
      tabCount: tailCount,
      percentage: `${((tailCount / nonExempt.length) * 100).toFixed(1)}%`,
      sampleTitles: tailSamples.length > 0 ? tailSamples : undefined,
    });
  }

  return JSON.stringify(
    {
      totalTabs: nonExempt.length,
      domainDistribution: domainSummary,
    },
    null,
    1
  );
}

export async function analyzeTabProportions(
  tabs: SideberyTab[],
  config: AIConfig,
  onProgress?: (status: string) => void,
  customPrompt?: string,
  options?: {
    signal?: AbortSignal;
    onUsage?: AICallOptions["onUsage"];
    structureSummary?: string;
    tabsSummaryOverride?: string;
    snapshotFingerprint?: string;
  }
): Promise<ProportionReport> {
  onProgress?.("正在提取标签指纹并过滤固定与特殊页面...");

  const nonExemptTabs = tabs.filter((t) => !isGroupTab(t) && !isExemptUrl(t.url, t.pinned));
  const excludedCount = tabs.length - nonExemptTabs.length;

  if (nonExemptTabs.length === 0) {
    throw new Error("没有可分析的有效标签页（所有标签均已被豁免保护或为空）。");
  }

  onProgress?.(`正在智能压缩与提炼 ${nonExemptTabs.length} 个标签特征指纹...`);

  const systemPrompt = "你是一个专业的浏览器标签页管理专家。必须严格返回合法的 JSON 格式，不要包含任何闲聊文本。";
  const promptTemplate = (customPrompt && customPrompt.trim()) ? customPrompt.trim() : DEFAULT_PROPORTION_ANALYSIS_PROMPT;
  const tabsJson = options?.tabsSummaryOverride?.trim() || generateTabsSummary(nonExemptTabs);
  const structureText = options?.structureSummary?.trim() || "";

  let hasTabsPlaceholder = false;
  let hasStructurePlaceholder = false;
  // Single-pass replacement with callback prevents cross-placeholder or `$` sequence interpretation inside untrusted titles.
  let userPrompt = promptTemplate.replace(
    /\{\{(tabsSummary|structureSummary)\}\}/g,
    (_match, key: string) => {
      if (key === "tabsSummary") {
        hasTabsPlaceholder = true;
        return tabsJson;
      }
      hasStructurePlaceholder = true;
      return structureText || "（未提供额外结构指标摘要）";
    }
  );
  if (!hasTabsPlaceholder) {
    userPrompt = `${userPrompt}\n\n${tabsJson}`;
  }
  if (!hasStructurePlaceholder && structureText) {
    userPrompt = `${userPrompt}\n\n【快照多维结构指标摘要】：\n${structureText}`;
  }

  const resolvedModelName = resolveModel(config);
  onProgress?.(`已生成特征摘要，正在连接 AI 模型 (${resolvedModelName}) 分析归纳比例...`);

  const rawContent = await sendAIChatRequest(config, systemPrompt, userPrompt, {
    signal: options?.signal,
    onUsage: options?.onUsage,
  });

  onProgress?.("AI 响应完成，正在解析并校验分类结构...");

  let parsed: any;
  try {
    parsed = extractAndParseJSON(rawContent);
  } catch (err: any) {
    throw new Error(`无法解析 AI 返回的比例数据: ${err.message}`);
  }

  // 灵活提取各类返回外壳 (Array, { categories: [...] }, { data: [...] }, { proportions: [...] })
  let rawCategories: any[] = [];
  if (Array.isArray(parsed)) {
    rawCategories = parsed;
  } else if (Array.isArray(parsed?.categories)) {
    rawCategories = parsed.categories;
  } else if (Array.isArray(parsed?.data)) {
    rawCategories = parsed.data;
  } else if (Array.isArray(parsed?.proportions)) {
    rawCategories = parsed.proportions;
  } else if (parsed && typeof parsed === "object") {
    const entries = Object.entries(parsed).filter(
      ([k, v]) => k !== "suggestedAction" && (typeof v === "number" || typeof v === "string")
    );
    if (entries.length >= 2) {
      rawCategories = entries.map(([k, v]) => ({ name: k, ratio: v }));
    }
  }

  if (rawCategories.length === 0) {
    throw new Error("AI 返回的 JSON 中未包含有效的 categories 分类列表");
  }

  // 解析并归一化比例 (兼容 0.35 浮点小数、"30%" 字符串、整数等)
  let totalRatio = 0;
  const parsedItems = rawCategories.map((cat: any, i: number) => {
    let r = 0;
    if (typeof cat.ratio === "number") {
      r = cat.ratio;
    } else if (typeof cat.ratio === "string") {
      r = parseFloat(cat.ratio.replace(/%/, "")) || 0;
    } else if (typeof cat.percentage === "number") {
      r = cat.percentage;
    } else if (typeof cat.percentage === "string") {
      r = parseFloat(cat.percentage.replace(/%/, "")) || 0;
    }
    totalRatio += r;
    return { cat, r, i };
  });

  const isDecimal = totalRatio > 0 && totalRatio <= 1.05;
  const multiplier = isDecimal ? 100 : 1;
  const searchIndex = buildTabSearchIndex(nonExemptTabs);

  const categories: CategoryProportion[] = parsedItems.map(({ cat, r, i }) => {
    const rawVal = r * multiplier;
    const finalRatio = totalRatio > 0 && !isDecimal && Math.abs(totalRatio - 100) > 5
      ? Math.round((rawVal / totalRatio) * 100)
      : Math.round(rawVal);

    const description = typeof cat.description === "string" ? cat.description : "";
    const mentionedDomains = extractMentionedDomains(description, searchIndex.domains);
    const rawKeywords = Array.isArray(cat.keywords) ? cat.keywords.map(String) : [];
    const mergedKeywords = normalizeCategoryKeywords([...mentionedDomains, ...rawKeywords]);

    return {
      id: `cat_${i}_${Date.now()}`,
      name: String(cat.name || `分类 ${i + 1}`).trim(),
      color: cat.color || PRESET_COLORS[i % PRESET_COLORS.length],
      ratio: finalRatio,
      targetRatio: finalRatio,
      description,
      keywords: mergedKeywords.length > 0 ? mergedKeywords : undefined,
      matchCount: 0,
    };
  });

  const observations = Array.isArray(parsed?.observations)
    ? parsed.observations
        .filter((item: unknown): item is string => typeof item === "string")
        .map((item: string) => item.trim())
        .filter(Boolean)
        .slice(0, 4)
    : undefined;

  const suggestedAction =
    typeof parsed?.suggestedAction === "string" && parsed.suggestedAction.trim()
      ? parsed.suggestedAction.trim()
      : undefined;

  return {
    totalAnalyzed: nonExemptTabs.length,
    excludedCount,
    categories,
    ...(suggestedAction ? { suggestedAction } : {}),
    ...(observations && observations.length > 0 ? { observations } : {}),
    generatedAt: Date.now(),
    ...(options?.snapshotFingerprint ? { snapshotFingerprint: options.snapshotFingerprint } : {}),
  };
}

export async function classifyTabs(
  tabs: SideberyTab[],
  categories: CategoryProportion[],
  config: AIConfig,
  onProgress?: (current: number, total: number) => void
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const nonExemptTabs = tabs.filter((t) => !isGroupTab(t) && !isExemptUrl(t.url, t.pinned));

  const chunkSize = 60;
  const total = nonExemptTabs.length;
  const idToNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const nameSet = new Set(categories.map((c) => c.name));

  for (let i = 0; i < total; i += chunkSize) {
    const chunk = nonExemptTabs.slice(i, i + chunkSize);
    onProgress?.(Math.min(i + chunkSize, total), total);

    const chunkSummary = chunk.map((t) => ({
      id: String(t.id),
      domain: extractDomain(t.url),
      title: redactSensitiveTextForAI((t.title || "").slice(0, 45)),
    }));

    const categoryList = categories.map((c) => ({ id: c.id, name: c.name }));

    const systemPrompt = "You are a classifier. Return strictly JSON mapping id to category id or name.";
    const userPrompt = `请将以下标签页分配至最匹配的类别。
可选类别：${JSON.stringify(categoryList)}

待分类标签列表：
${JSON.stringify(chunkSummary)}

返回格式必须为纯 JSON 键值对，键为标签 id，值为类别名称或类别 id：
{ "tabId1": "catIdA", "tabId2": "catIdB" }`;

    try {
      const content = await sendAIChatRequest(config, systemPrompt, userPrompt);
      const mapping = extractAndParseJSON<Record<string, any>>(content);
      if (mapping && typeof mapping === "object") {
        for (const [tabId, catVal] of Object.entries(mapping)) {
          const valStr = String(catVal);
          const resolvedName = idToNameMap.get(valStr) || (nameSet.has(valStr) ? valStr : "");
          if (resolvedName) {
            result.set(tabId, resolvedName);
          } else {
            // Find closest matching category
            const match = categories.find((c) => c.name.includes(valStr) || valStr.includes(c.name));
            result.set(tabId, match ? match.name : valStr);
          }
        }
      }
    } catch {
      // Continue next chunk on error
    }
  }

  return result;
}

/**
 * 依据分析得出的主题类别生成 Sidebery 匹配规则
 */
export async function generateRulesFromCategories(
  categories: CategoryProportion[],
  config: AIConfig,
  rulesGeneratorPrompt?: string
): Promise<CategorizationRule[]> {
  const systemPrompt = (rulesGeneratorPrompt && rulesGeneratorPrompt.trim())
    ? rulesGeneratorPrompt.trim()
    : DEFAULT_RULES_GENERATOR_PROMPT;

  const categoriesSummary = categories.map((c) => ({
    name: c.name,
    description: c.description || "",
    keywords: c.keywords || [],
    color: c.color,
  }));

  const userPrompt = `请根据以下标签分类的主题与特征说明，为每一个主题类别生成一份精确的 Sidebery 分类匹配规则：
${JSON.stringify(categoriesSummary, null, 2)}

要求：
1. 仅使用输入明确提供的域名，输出逗号分隔的 matchDomain；未提供时留空，禁止凭类别名补全站点。
2. 仅从输入中的主题描述与关键词提炼有证据支持的 matchKeyword；不要求固定数量，无法可靠匹配时跳过该类别，全部不可靠可返回 []。
3. 分组名称保持与类别名称完全一致。
4. 返回格式必须为严格合法的 JSON 规则数组代码块：
\`\`\`json
[
  {
    "name": "类别名称",
    "matchDomain": "domain1.com, domain2.com",
    "matchKeyword": "kw1, kw2",
    "minThreshold": 2,
    "color": "#3b82f6",
    "scope": "all"
  }
]
\`\`\``;

  try {
    const rawContent = await sendAIChatRequest(config, systemPrompt, userPrompt);
    const parsed = extractAndParseJSON<any>(rawContent);
    const rulesArray: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rules)
      ? parsed.rules
      : [];

    if (Array.isArray(parsed) || Array.isArray(parsed?.rules)) {
      return rulesArray.map((item, idx) => ({
        id: `ai_rule_${Date.now()}_${idx}`,
        name: String(item.name || categories[idx]?.name || `分类 ${idx + 1}`),
        enabled: true,
        scope: "all" as const,
        matchDomain: String(item.matchDomain || ""),
        matchKeyword: String(item.matchKeyword || ""),
        minThreshold: typeof item.minThreshold === "number" ? item.minThreshold : 2,
        color: item.color || categories[idx]?.color || PRESET_COLORS[idx % PRESET_COLORS.length],
      }));
    }
  } catch (err) {
    console.warn("AI 规则生成失败，将使用回退提取算法:", err);
  }

  // Fallback: Generate synthetic rules from category keywords & names
  return categories.map((cat, idx) => {
    const kw = (cat.keywords && cat.keywords.length > 0)
      ? cat.keywords.join(", ")
      : cat.name.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, " ").trim().split(/\s+/).join(", ");
    return {
      id: `ai_rule_${Date.now()}_${idx}`,
      name: cat.name,
      enabled: true,
      scope: "all" as const,
      matchDomain: "",
      matchKeyword: kw,
      minThreshold: 2,
      color: cat.color || PRESET_COLORS[idx % PRESET_COLORS.length],
    };
  });
}

/**
 * 复合分类器：支持先提炼生成规则进行快速精确匹配，再用 AI 对剩余未匹配标签归类
 */
export async function classifyTabsWithRulesOrAI(
  tabs: SideberyTab[],
  categories: CategoryProportion[],
  config: AIConfig,
  generateRulesFirst: boolean,
  rulesGeneratorPrompt?: string,
  onProgress?: (status: string, current: number, total: number) => void
): Promise<{
  classificationMap: Map<string, string>;
  generatedRules?: CategorizationRule[];
  matchedByRuleCount: number;
  matchedByAICount: number;
}> {
  const nonExemptTabs = tabs.filter((t) => !isGroupTab(t) && !isExemptUrl(t.url, t.pinned));
  const total = nonExemptTabs.length;
  const classificationMap = new Map<string, string>();
  let generatedRules: CategorizationRule[] | undefined;
  let matchedByRuleCount = 0;
  let matchedByAICount = 0;

  if (generateRulesFirst) {
    onProgress?.("正在依据分析主题提炼并生成精准匹配规则...", 0, total);
    try {
      generatedRules = await generateRulesFromCategories(categories, config, rulesGeneratorPrompt);
    } catch {
      generatedRules = [];
    }

    // Step 2: match tabs using generated rules
    const unmatchedTabs: SideberyTab[] = [];
    for (const tab of nonExemptTabs) {
      let matched = false;
      for (const rule of generatedRules) {
        if (matchTabWithRule(tab, rule)) {
          // Normalize to matching category name
          const cat = categories.find(
            (c) => c.name === rule.name || rule.name.includes(c.name) || c.name.includes(rule.name)
          );
          classificationMap.set(String(tab.id), cat ? cat.name : rule.name);
          matched = true;
          matchedByRuleCount++;
          break;
        }
      }
      if (!matched) {
        unmatchedTabs.push(tab);
      }
    }

    onProgress?.(`规则引擎已匹配 ${matchedByRuleCount} 个标签，剩余 ${unmatchedTabs.length} 个未匹配标签...`, matchedByRuleCount, total);

    // Step 3: if there are unmatched tabs, classify with AI
    if (unmatchedTabs.length > 0) {
      onProgress?.(`正在对剩余 ${unmatchedTabs.length} 个未匹配标签调用 AI 语义分类...`, matchedByRuleCount, total);
      const aiMap = await classifyTabs(
        unmatchedTabs,
        categories,
        config,
        (cur, tot) => {
          onProgress?.(`AI 正在分类剩余标签 (${cur}/${tot})...`, matchedByRuleCount + cur, total);
        }
      );
      for (const [tabId, catName] of aiMap.entries()) {
        classificationMap.set(tabId, catName);
        matchedByAICount++;
      }
    }
  } else {
    // Pure AI classification
    onProgress?.("正在逐批调用 AI 进行标签全量分类...", 0, total);
    const aiMap = await classifyTabs(
      nonExemptTabs,
      categories,
      config,
      (cur, tot) => {
        onProgress?.(`AI 正在分类标签 (${cur}/${tot})...`, cur, tot);
      }
    );
    for (const [tabId, catName] of aiMap.entries()) {
      classificationMap.set(tabId, catName);
    }
    matchedByAICount = classificationMap.size;
  }

  return {
    classificationMap,
    generatedRules,
    matchedByRuleCount,
    matchedByAICount,
  };
}

/**
 * 依据指定分类（名称、描述、关键词标签或关联规则），通过 AI 语义匹配找出相似标签并返回匹配标签 ID 列表
 */
export async function findSimilarTabsForCategory(
  tabs: SideberyTab[],
  category: CategoryProportion,
  config: AIConfig,
  associatedRule?: CategorizationRule,
  onProgress?: (status: string, current: number, total: number) => void
): Promise<string[]> {
  const nonExemptTabs = tabs.filter((t) => !isGroupTab(t) && !isExemptUrl(t.url, t.pinned));
  const matchedIds = new Set<string>();

  // 1. 若关联了规则，优先通过规则引擎进行秒级精确匹配
  if (associatedRule) {
    for (const tab of nonExemptTabs) {
      if (matchTabWithRule(tab, associatedRule)) {
        matchedIds.add(String(tab.id));
      }
    }
  }

  // 2. 将未被规则匹配的标签分批提交给 AI 进行语义相似度识别
  const remainingTabs = nonExemptTabs.filter((t) => !matchedIds.has(String(t.id)));
  if (remainingTabs.length === 0) {
    return Array.from(matchedIds);
  }

  const chunkSize = 60;
  const total = remainingTabs.length;

  for (let i = 0; i < total; i += chunkSize) {
    const chunk = remainingTabs.slice(i, i + chunkSize);
    onProgress?.(`AI 正在语义检索相似标签 (${Math.min(i + chunkSize, total)}/${total})...`, i, total);

    const chunkSummary = chunk.map((t) => ({
      id: String(t.id),
      domain: extractDomain(t.url),
      title: redactSensitiveTextForAI((t.title || "").slice(0, 45)),
    }));

    const systemPrompt = "你是一个高精度的浏览器标签页分类助手。请根据指定分类特征，从待选列表中筛选出语义高度相关的标签页。必须严格只返回纯 JSON 格式的字符串数组，包含匹配的标签 id，例如 [\"id1\", \"id2\"]。无匹配项请返回 []。";

    const userPrompt = `目标分类信息：
- 分类名称: "${category.name}"
- 描述说明: "${category.description || "无"}"
- 关联关键词/标签: "${(category.keywords || []).join(", ") || "无"}"
${associatedRule ? `- 关联规则: 域名[${associatedRule.matchDomain}], 标题关键字[${associatedRule.matchKeyword}]` : ""}

待判断标签页列表：
${JSON.stringify(chunkSummary)}

请仅返回属于该分类的标签 id 纯 JSON 数组：
["id1", "id2"]`;

    try {
      const response = await sendAIChatRequest(config, systemPrompt, userPrompt);
      const parsed = extractAndParseJSON<any>(response);
      const ids: any[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.matchedIds)
        ? parsed.matchedIds
        : Array.isArray(parsed?.ids)
        ? parsed.ids
        : [];

      for (const item of ids) {
        if (item !== undefined && item !== null) {
          matchedIds.add(String(item));
        }
      }
    } catch {
      // 容错继续下一个 chunk
    }
  }

  return Array.from(matchedIds);
}
