import {
  BACKUP_VERSION,
  SNAPSHOT_DATA_BACKUP_FORMAT,
  type SnapshotDataBackupEnvelope,
} from "@/types/backup";
import { formatBackupTimestamp } from "@/services/configBackup";
import type { SideberySnapshot } from "@/types/sidebery";
import type { AIChatMessage, AIChatSession, ProportionReport } from "@/types/ai";
import { useSnapshotStore } from "@/store/useSnapshotStore";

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

/** localStorage key owned by AIRulesChatModal (rule-assistant chat sessions). */
export const RULE_CHAT_SESSIONS_STORAGE_KEY = "snapripper_rule_chat_sessions_v1";

/**
 * Snapshot-data files can legitimately be large (thousands of tabs plus chat
 * histories), so the guard is much higher than the 5MB config-backup limit.
 * It exists to keep a stray huge file from freezing the tab.
 */
export const SNAPSHOT_DATA_BACKUP_MAX_TEXT_LENGTH = 25_000_000;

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

export function readRuleChatSessions(): unknown[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RULE_CHAT_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRuleChatSessions(sessions: unknown[]): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(RULE_CHAT_SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    return true;
  } catch {
    return false;
  }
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
  | { ok: true; envelope: SnapshotDataBackupFile }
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

function normalizeSnapshotDataPayload(
  data: Record<string, unknown>,
  envelope: Record<string, unknown>
): SnapshotDataPayload {
  const aiTabTags: Record<string, string[]> = {};
  if (isRecord(data.aiTabTags)) {
    for (const [tabId, tags] of Object.entries(data.aiTabTags)) {
      if (Array.isArray(tags)) {
        aiTabTags[tabId] = tags.filter((tag): tag is string => typeof tag === "string");
      }
    }
  }

  const aiChatMessages = Array.isArray(data.aiChatMessages)
    ? (data.aiChatMessages.filter(isRecord) as unknown as AIChatMessage[])
    : [];
  const aiChatSessions = Array.isArray(data.aiChatSessions)
    ? (data.aiChatSessions.filter(
        (session) => isRecord(session) && typeof session.id === "string"
      ) as unknown as AIChatSession[])
    : [];

  let activeChatSessionId =
    typeof data.activeChatSessionId === "string" ? data.activeChatSessionId : null;
  if (
    activeChatSessionId &&
    !aiChatSessions.some((session) => session.id === activeChatSessionId)
  ) {
    activeChatSessionId = null;
  }

  return {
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
    aiChatMessages,
    aiChatSessions,
    activeChatSessionId,
    ruleChatSessions: Array.isArray(data.ruleChatSessions) ? data.ruleChatSessions : [],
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

  const payload = normalizeSnapshotDataPayload(parsed.data, parsed);
  if (!payload.rawSnapshot && !payload.initialSnapshot) {
    return { ok: false, error: "快照数据包缺少快照内容（rawSnapshot / initialSnapshot 均为空）" };
  }

  const tabCount =
    countSnapshotTabs(payload.rawSnapshot) || countSnapshotTabs(payload.initialSnapshot);
  payload.tabCount = tabCount;

  return {
    ok: true,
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
 * layered back on via `setState`. Rule-assistant sessions are written back
 * to their localStorage key, where AIRulesChatModal picks them up on open.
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

  const aiChatSessions = clone(data.aiChatSessions ?? []);
  let activeChatSessionId = data.activeChatSessionId ?? null;
  if (activeChatSessionId && !aiChatSessions.some((s) => s.id === activeChatSessionId)) {
    warnings.push("数据包中的当前会话不存在，已切换为无活动会话");
    activeChatSessionId = null;
  }

  useSnapshotStore.setState({
    // loadSnapshot set initialSnapshot = rawSnapshot; restore the real
    // baseline (and its original load time) when the package carries one.
    initialSnapshot: clone(data.initialSnapshot ?? data.rawSnapshot),
    initialLoadedAt: data.initialLoadedAt ?? useSnapshotStore.getState().initialLoadedAt,
    aiTabTags: clone(data.aiTabTags ?? {}),
    aiTagFilter: null,
    proportionReport: data.proportionReport ? clone(data.proportionReport) : null,
    aiChatMessages: clone(data.aiChatMessages ?? []),
    aiChatSessions,
    activeChatSessionId,
    aiProcessedCache: null,
    activeMergeReport: null,
    generatingAiSessions: {},
    undoStack: [],
    redoStack: [],
  });

  if (Array.isArray(data.ruleChatSessions) && !writeRuleChatSessions(data.ruleChatSessions)) {
    warnings.push("规则助手对话记录未能写入本地存储（当前环境不支持 localStorage）");
  }

  return { ok: true, warnings };
}

export function buildSnapshotDataBackupFilename(date: Date = new Date()): string {
  return `snapripper-snapshot-data-v${BACKUP_VERSION}-${formatBackupTimestamp(date)}.json`;
}
