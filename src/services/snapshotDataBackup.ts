import {
  BACKUP_VERSION,
  SNAPSHOT_DATA_BACKUP_FORMAT,
  type SnapshotDataBackupEnvelope,
} from "@/types/backup";
import { formatBackupTimestamp } from "@/services/configBackup";
import type { SideberySnapshot } from "@/types/sidebery";
import type { AIChatMessage, AIChatSession, ProportionReport } from "@/types/ai";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import {
  readRuleChatSessions,
  useRuleChatSessionsStore,
  MAX_RULE_CHAT_SESSIONS,
  type RuleChatSession,
} from "@/store/useRuleChatSessionsStore";

export {
  RULE_CHAT_SESSIONS_STORAGE_KEY,
  readRuleChatSessions,
} from "@/store/useRuleChatSessionsStore";

/**
 * Full-fidelity snapshot data package (`snapripper-snapshot-data`).
 *
 * Unlike the plain Sidebery JSON export — which only carries the tab tree —
 * this package also carries the workbench state tied to the current snapshot:
 * AI tags, the proportion report and every chat history. That makes it a
 * machine-to-machine migration / restore format.
 *
 * WARNING: the package is plaintext JSON and contains browsing data (tab
 * titles, URLs, chat contents). It must never be shared casually.
 *
 * Undo/redo stacks are deliberately never included: they are session-local
 * editing history, not snapshot data.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const clone = <T,>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

/** localStorage key shared with the rule-assistant chat store (re-exported below). */

/**
 * Snapshot-data files can legitimately be large (thousands of tabs plus chat
 * histories), so the guard is much higher than the 5MB config-backup limit.
 * It exists to keep a stray huge file from freezing the tab.
 */
export const SNAPSHOT_DATA_BACKUP_MAX_TEXT_LENGTH = 25_000_000;

/** Upper bounds applied while restoring untrusted chat payloads. */
export const MAX_RESTORED_CHAT_MESSAGES = 2_000;
export const MAX_RESTORED_CHAT_SESSIONS = 50;
export const MAX_RESTORED_SESSION_MESSAGES = 500;
export const MAX_RESTORED_RULE_CHAT_SESSIONS = MAX_RULE_CHAT_SESSIONS;

const AI_CHAT_SENDERS = new Set(["user", "assistant", "system"]);
const RULE_CHAT_SENDERS = new Set(["user", "assistant"]);

export interface SnapshotDataPayload {
  fileName: string;
  tabCount: number;
  rawSnapshot: SideberySnapshot | null;
  initialSnapshot: SideberySnapshot | null;
  initialLoadedAt: number | null;
  aiTabTags: Record<string, string[]>;
  proportionReport: ProportionReport | null;
  aiChatMessages: AIChatMessage[];
  aiChatSessions: AIChatSession[];
  activeChatSessionId: string | null;
  /** Rule-assistant chat sessions read from localStorage; opaque to this layer. */
  ruleChatSessions: unknown[];
}

export interface SnapshotDataBackupMeta {
  /** Always true: this package contains browsing data. Treat the file as private. */
  containsBrowsingData: true;
  tabCount: number;
  /** AI architect sessions + rule-assistant sessions. */
  chatSessionCount: number;
}

/** Snapshot-data envelope with the extra `meta` block (base shape: types/backup). */
export interface SnapshotDataBackupFile extends SnapshotDataBackupEnvelope<SnapshotDataPayload> {
  format: typeof SNAPSHOT_DATA_BACKUP_FORMAT;
  meta: SnapshotDataBackupMeta;
}

/** The subset of snapshot-store state that goes into a data package. */
export interface SnapshotDataSource {
  fileName: string;
  rawSnapshot: SideberySnapshot | null;
  initialSnapshot: SideberySnapshot | null;
  initialLoadedAt: number | null;
  aiTabTags: Record<string, string[]>;
  proportionReport: ProportionReport | null;
  aiChatMessages: AIChatMessage[];
  aiChatSessions: AIChatSession[];
  activeChatSessionId: string | null;
  ruleChatSessions?: unknown[];
}

function writeRuleChatSessions(sessions: RuleChatSession[]): boolean {
  return useRuleChatSessionsStore.getState().replaceSessions(sessions);
}

function countSnapshotTabs(snapshot: SideberySnapshot | null | undefined): number {
  if (!snapshot?.windows) return 0;
  return Object.values(snapshot.windows).reduce(
    (total, win) => total + (Array.isArray(win?.tabs) ? win.tabs.length : 0),
    0
  );
}

/**
 * Pure builder: turns a snapshot-state source into a versioned envelope.
 * Everything is deep-cloned so the envelope never aliases live store objects.
 */
export function buildSnapshotData(
  source: SnapshotDataSource,
  options: { now?: Date } = {}
): SnapshotDataBackupFile {
  const rawSnapshot = source.rawSnapshot ? clone(source.rawSnapshot) : null;
  const initialSnapshot = source.initialSnapshot ? clone(source.initialSnapshot) : null;
  const tabCount = countSnapshotTabs(rawSnapshot) || countSnapshotTabs(initialSnapshot);
  const aiChatSessions = clone(source.aiChatSessions ?? []);
  const ruleChatSessions = clone(source.ruleChatSessions ?? []);

  const payload: SnapshotDataPayload = {
    fileName: source.fileName || "",
    tabCount,
    rawSnapshot,
    initialSnapshot,
    initialLoadedAt:
      typeof source.initialLoadedAt === "number" ? source.initialLoadedAt : null,
    aiTabTags: clone(source.aiTabTags ?? {}),
    proportionReport: source.proportionReport ? clone(source.proportionReport) : null,
    aiChatMessages: clone(source.aiChatMessages ?? []),
    aiChatSessions,
    activeChatSessionId: source.activeChatSessionId ?? null,
    ruleChatSessions,
  };

  return {
    format: SNAPSHOT_DATA_BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: (options.now ?? new Date()).toISOString(),
    fileName: payload.fileName || undefined,
    tabCount,
    meta: {
      containsBrowsingData: true,
      tabCount,
      chatSessionCount: aiChatSessions.length + ruleChatSessions.length,
    },
    data: payload,
  };
}

/** Build a data package from the live snapshot store (+ rule-chat localStorage). */
export function buildCurrentSnapshotDataBackup(
  options: { now?: Date } = {}
): SnapshotDataBackupFile {
  const state = useSnapshotStore.getState();
  if (!state.rawSnapshot && !state.initialSnapshot) {
    throw new Error("当前没有已载入的快照，无法导出快照数据包。请先导入快照后再试。");
  }
  return buildSnapshotData(
    {
      fileName: state.fileName,
      rawSnapshot: state.rawSnapshot,
      initialSnapshot: state.initialSnapshot,
      initialLoadedAt: state.initialLoadedAt,
      aiTabTags: state.aiTabTags ?? {},
      proportionReport: state.proportionReport,
      aiChatMessages: state.aiChatMessages ?? [],
      aiChatSessions: state.aiChatSessions ?? [],
      activeChatSessionId: state.activeChatSessionId ?? null,
      ruleChatSessions: readRuleChatSessions(),
    },
    options
  );
}

/**
 * Compact serialization on purpose: a pretty-printed multi-thousand-tab
 * snapshot bloats the file for zero readability gain.
 */
export function serializeSnapshotDataBackup(envelope: SnapshotDataBackupFile): string {
  return JSON.stringify(envelope);
}

export type ParseSnapshotDataResult =
  | { ok: true; envelope: SnapshotDataBackupFile; warnings: string[] }
  | { ok: false; error: string };

const OTHER_BACKUP_FORMAT_LABELS: Record<string, string> = {
  "snapripper-config": "配置备份",
  "snapripper-rules": "规则备份",
  "snapripper-credentials": "凭据备份",
};

function normalizeSnapshotLike(value: unknown): SideberySnapshot | null {
  if (!isRecord(value) || !isRecord(value.windows)) return null;
  return value as unknown as SideberySnapshot;
}

export interface NormalizedSnapshotChatData {
  aiChatMessages: AIChatMessage[];
  aiChatSessions: AIChatSession[];
  activeChatSessionId: string | null;
  ruleChatSessions: RuleChatSession[];
  warnings: string[];
}

function normalizeChatMessage(
  raw: unknown,
  allowedSenders: Set<string>
): AIChatMessage | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) return null;
  if (typeof raw.sender !== "string" || !allowedSenders.has(raw.sender)) return null;
  if (typeof raw.text !== "string") return null;
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) return null;
  return { ...(raw as Record<string, unknown>), id, sender: raw.sender, timestamp: raw.timestamp, text: raw.text } as unknown as AIChatMessage;
}

function normalizeRuleChatMessage(raw: unknown): RuleChatSession["messages"][number] | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) return null;
  if (typeof raw.sender !== "string" || !RULE_CHAT_SENDERS.has(raw.sender)) return null;
  if (typeof raw.text !== "string") return null;
  const message: Record<string, unknown> = { ...raw, id, sender: raw.sender, text: raw.text };
  // RuleChatMessage has no timestamp field; drop stray non-serializable extras only if malformed.
  return message as unknown as RuleChatSession["messages"][number];
}

/**
 * Normalize the chat-related parts of an untrusted snapshot-data payload.
 * Malformed entries are dropped and reported through `warnings` so the AI
 * page never receives a message without a string `text`/`sender`.
 */
export function normalizeSnapshotChatData(
  data: Record<string, unknown>
): NormalizedSnapshotChatData {
  const warnings: string[] = [];

  const rawMessages = Array.isArray(data.aiChatMessages) ? data.aiChatMessages : [];
  const aiChatMessages: AIChatMessage[] = [];
  let droppedMessages = 0;
  for (const raw of rawMessages.slice(0, MAX_RESTORED_CHAT_MESSAGES)) {
    const message = normalizeChatMessage(raw, AI_CHAT_SENDERS);
    if (message) aiChatMessages.push(message);
    else droppedMessages += 1;
  }
  if (rawMessages.length > MAX_RESTORED_CHAT_MESSAGES) {
    warnings.push(
      `聊天消息数量超过上限 ${MAX_RESTORED_CHAT_MESSAGES}，已截断多余的 ${rawMessages.length - MAX_RESTORED_CHAT_MESSAGES} 条`
    );
  }
  if (droppedMessages > 0) {
    warnings.push(`已丢弃 ${droppedMessages} 条非法聊天消息`);
  }

  const rawSessions = Array.isArray(data.aiChatSessions) ? data.aiChatSessions : [];
  const aiChatSessions: AIChatSession[] = [];
  let droppedSessions = 0;
  let droppedSessionMessages = 0;
  for (const raw of rawSessions.slice(0, MAX_RESTORED_CHAT_SESSIONS)) {
    if (!isRecord(raw)) {
      droppedSessions += 1;
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || !Array.isArray(raw.messages)) {
      droppedSessions += 1;
      continue;
    }
    const messages: AIChatMessage[] = [];
    for (const rawMessage of raw.messages.slice(0, MAX_RESTORED_SESSION_MESSAGES)) {
      const message = normalizeChatMessage(rawMessage, AI_CHAT_SENDERS);
      if (message) messages.push(message);
      else droppedSessionMessages += 1;
    }
    if (raw.messages.length > MAX_RESTORED_SESSION_MESSAGES) {
      warnings.push(
        `会话「${id}」消息数量超过上限 ${MAX_RESTORED_SESSION_MESSAGES}，已截断`
      );
    }
    aiChatSessions.push({
      id,
      title: typeof raw.title === "string" ? raw.title : "",
      updatedAt:
        typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt)
          ? raw.updatedAt
          : 0,
      messages,
    });
  }
  if (rawSessions.length > MAX_RESTORED_CHAT_SESSIONS) {
    warnings.push(`AI 会话数量超过上限 ${MAX_RESTORED_CHAT_SESSIONS}，已截断`);
  }
  if (droppedSessions > 0) {
    warnings.push(`已丢弃 ${droppedSessions} 个结构非法的 AI 会话`);
  }
  if (droppedSessionMessages > 0) {
    warnings.push(`已丢弃 ${droppedSessionMessages} 条非法会话消息`);
  }

  let activeChatSessionId =
    typeof data.activeChatSessionId === "string" && data.activeChatSessionId
      ? data.activeChatSessionId
      : null;
  if (
    activeChatSessionId &&
    !aiChatSessions.some((session) => session.id === activeChatSessionId)
  ) {
    warnings.push("数据包中的当前会话不存在，已切换为无活动会话");
    activeChatSessionId = null;
  }

  const rawRuleSessions = Array.isArray(data.ruleChatSessions)
    ? data.ruleChatSessions
    : [];
  const ruleChatSessions: RuleChatSession[] = [];
  let droppedRuleSessions = 0;
  let droppedRuleMessages = 0;
  for (const raw of rawRuleSessions.slice(0, MAX_RESTORED_RULE_CHAT_SESSIONS)) {
    if (!isRecord(raw)) {
      droppedRuleSessions += 1;
      continue;
    }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || !Array.isArray(raw.messages)) {
      droppedRuleSessions += 1;
      continue;
    }
    const messages: RuleChatSession["messages"] = [];
    for (const rawMessage of raw.messages.slice(0, MAX_RESTORED_SESSION_MESSAGES)) {
      const message = normalizeRuleChatMessage(rawMessage);
      if (message) messages.push(message);
      else droppedRuleMessages += 1;
    }
    if (raw.messages.length > MAX_RESTORED_SESSION_MESSAGES) {
      warnings.push(
        `规则助手会话「${id}」消息数量超过上限 ${MAX_RESTORED_SESSION_MESSAGES}，已截断`
      );
    }
    ruleChatSessions.push({
      id,
      title: typeof raw.title === "string" ? raw.title : "",
      updatedAt:
        typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt)
          ? raw.updatedAt
          : 0,
      messages,
      addedRuleKeys: Array.isArray(raw.addedRuleKeys)
        ? raw.addedRuleKeys.filter((key): key is string => typeof key === "string")
        : [],
    });
  }
  if (rawRuleSessions.length > MAX_RESTORED_RULE_CHAT_SESSIONS) {
    warnings.push(`规则助手会话数量超过上限 ${MAX_RESTORED_RULE_CHAT_SESSIONS}，已截断`);
  }
  if (droppedRuleSessions > 0) {
    warnings.push(`已丢弃 ${droppedRuleSessions} 个结构非法的规则助手会话`);
  }
  if (droppedRuleMessages > 0) {
    warnings.push(`已丢弃 ${droppedRuleMessages} 条非法规则助手消息`);
  }

  return {
    aiChatMessages,
    aiChatSessions,
    activeChatSessionId,
    ruleChatSessions,
    warnings,
  };
}

function normalizeSnapshotDataPayload(
  data: Record<string, unknown>,
  envelope: Record<string, unknown>
): { payload: SnapshotDataPayload; warnings: string[] } {
  const aiTabTags: Record<string, string[]> = {};
  if (isRecord(data.aiTabTags)) {
    for (const [tabId, tags] of Object.entries(data.aiTabTags)) {
      if (Array.isArray(tags)) {
        aiTabTags[tabId] = tags.filter((tag): tag is string => typeof tag === "string");
      }
    }
  }

  const chatData = normalizeSnapshotChatData(data);

  return {
    payload: {
      fileName: asString(data.fileName) || asString(envelope.fileName),
      tabCount: 0, // recomputed by the caller from the actual snapshots
      rawSnapshot: normalizeSnapshotLike(data.rawSnapshot),
      initialSnapshot: normalizeSnapshotLike(data.initialSnapshot),
      initialLoadedAt:
        typeof data.initialLoadedAt === "number" && Number.isFinite(data.initialLoadedAt)
          ? data.initialLoadedAt
          : null,
      aiTabTags,
      proportionReport: isRecord(data.proportionReport)
        ? (data.proportionReport as unknown as ProportionReport)
        : null,
      aiChatMessages: chatData.aiChatMessages,
      aiChatSessions: chatData.aiChatSessions,
      activeChatSessionId: chatData.activeChatSessionId,
      ruleChatSessions: chatData.ruleChatSessions,
    },
    warnings: chatData.warnings,
  };
}

/**
 * Parse + validate a snapshot-data file. Rejects every other envelope kind
 * (config / rules / credentials), future versions, malformed JSON and
 * oversize files. The tab count is recomputed from the snapshot itself —
 * numbers declared inside the file are never trusted.
 */
export function parseSnapshotDataBackup(raw: string): ParseSnapshotDataResult {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, error: "文件为空" };
  }
  if (raw.length > SNAPSHOT_DATA_BACKUP_MAX_TEXT_LENGTH) {
    return {
      ok: false,
      error: `文件过大，超过 ${Math.round(SNAPSHOT_DATA_BACKUP_MAX_TEXT_LENGTH / 1_000_000)}MB 上限`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "文件不是合法 JSON" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: "文件根节点必须是对象" };
  }

  if (parsed.format !== SNAPSHOT_DATA_BACKUP_FORMAT) {
    const label =
      typeof parsed.format === "string" ? OTHER_BACKUP_FORMAT_LABELS[parsed.format] : undefined;
    return {
      ok: false,
      error: label
        ? `该文件是 SnapRipper ${label}，不是快照数据包`
        : "无法识别的备份格式，不是快照数据包",
    };
  }

  const version = Number(parsed.version);
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, error: "备份版本号无效" };
  }
  if (version > BACKUP_VERSION) {
    return {
      ok: false,
      error: `快照数据包版本 ${version} 高于当前支持的版本 ${BACKUP_VERSION}，请升级应用后重试`,
    };
  }
  if (!isRecord(parsed.data)) {
    return { ok: false, error: "快照数据包缺少 data 对象" };
  }

  const { payload, warnings } = normalizeSnapshotDataPayload(parsed.data, parsed);
  if (!payload.rawSnapshot && !payload.initialSnapshot) {
    return { ok: false, error: "快照数据包缺少快照内容（rawSnapshot / initialSnapshot 均为空）" };
  }

  const tabCount =
    countSnapshotTabs(payload.rawSnapshot) || countSnapshotTabs(payload.initialSnapshot);
  payload.tabCount = tabCount;

  return {
    ok: true,
    warnings,
    envelope: {
      format: SNAPSHOT_DATA_BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
      fileName: payload.fileName || undefined,
      tabCount,
      meta: {
        containsBrowsingData: true,
        tabCount,
        chatSessionCount: payload.aiChatSessions.length + payload.ruleChatSessions.length,
      },
      data: payload,
    },
  };
}

export interface RestoreSnapshotDataResult {
  ok: boolean;
  warnings: string[];
  error?: string;
}

/**
 * Replace the current workbench state with a data package.
 *
 * The snapshot itself goes through the store's own `loadSnapshot` action, so
 * `rootNodes`, `duplicateUrls`, expansion/selection and every other derived
 * view state are rebuilt exactly like a normal import (and the undo history
 * starts clean). Tags, the proportion report and chat history are then
 * layered back on via `setState`. Rule-assistant sessions replace the shared
 * rule-chat store (which also persists them to localStorage), so a mounted
 * AIRulesChatModal reloads the restored sessions instead of overwriting them.
 */
export function restoreSnapshotDataBackup(
  envelope: SnapshotDataBackupFile
): RestoreSnapshotDataResult {
  const warnings: string[] = [];
  const data = envelope?.data;
  if (!data) {
    return { ok: false, warnings, error: "快照数据包缺少 data 对象" };
  }
  const targetSnapshot = data.rawSnapshot ?? data.initialSnapshot;
  if (!targetSnapshot) {
    return { ok: false, warnings, error: "快照数据包缺少快照内容，无法恢复" };
  }
  const fileName = data.fileName || envelope.fileName || "导入的快照数据包.json";

  try {
    useSnapshotStore.getState().loadSnapshot(JSON.stringify(targetSnapshot), fileName);
  } catch (err) {
    return {
      ok: false,
      warnings,
      error: err instanceof Error ? err.message : "快照数据解析失败",
    };
  }

  // Re-normalize defensively: callers may hand us an envelope that did not go
  // through parseSnapshotDataBackup (e.g. constructed in memory or legacy).
  const chatData = normalizeSnapshotChatData(data as unknown as Record<string, unknown>);
  warnings.push(...chatData.warnings);
  const aiChatSessions = clone(chatData.aiChatSessions);
  const aiChatMessages = clone(chatData.aiChatMessages);
  const activeChatSessionId = chatData.activeChatSessionId;

  useSnapshotStore.setState({
    // loadSnapshot set initialSnapshot = rawSnapshot; restore the real
    // baseline (and its original load time) when the package carries one.
    initialSnapshot: clone(data.initialSnapshot ?? data.rawSnapshot),
    initialLoadedAt: data.initialLoadedAt ?? useSnapshotStore.getState().initialLoadedAt,
    aiTabTags: clone(data.aiTabTags ?? {}),
    aiTagFilter: null,
    proportionReport: data.proportionReport ? clone(data.proportionReport) : null,
    aiChatMessages,
    aiChatSessions,
    activeChatSessionId,
    aiProcessedCache: null,
    activeMergeReport: null,
    generatingAiSessions: {},
    undoStack: [],
    redoStack: [],
  });

  if (Array.isArray(data.ruleChatSessions)) {
    if (!writeRuleChatSessions(clone(chatData.ruleChatSessions))) {
      warnings.push("规则助手对话记录未能写入本地存储（当前环境不支持 localStorage）");
    }
  }

  return { ok: true, warnings };
}

export function buildSnapshotDataBackupFilename(date: Date = new Date()): string {
  return `snapripper-snapshot-data-v${BACKUP_VERSION}-${formatBackupTimestamp(date)}.json`;
}
