import {
  BACKUP_VERSION,
  CREDENTIALS_BACKUP_FORMAT,
  type CredentialsBackupEnvelope,
} from "@/types/backup";
import type { AIConfig } from "@/types/ai";
import { formatBackupTimestamp } from "@/services/configBackup";

/**
 * Encrypted API credential backup (Phase 3A).
 *
 * The plaintext payload `{ apiKey, apiKeys }` is encrypted with AES-GCM-256
 * under a key derived from a user password via PBKDF2-SHA256. The exported
 * envelope only carries the salt / IV / ciphertext (all base64) plus a
 * non-sensitive slot count — never any plaintext secret.
 */

export const CREDENTIALS_PBKDF2_ITERATIONS = 210_000;
export const CREDENTIALS_MAX_FILE_SIZE = 5_000_000;
export const MIN_CREDENTIAL_BACKUP_PASSWORD_LENGTH = 8;

/**
 * SEC(7): reject weak backup passwords before deriving a key. A short or
 * single-class password makes the offline PBKDF2 brute-force trivial, so the
 * backup would be no better than plaintext.
 * Returns null when the password is acceptable, or a user-facing error.
 */
export function validateCredentialBackupPassword(password: string): string | null {
  if (!password) return "请输入备份密码";
  if (password.length < MIN_CREDENTIAL_BACKUP_PASSWORD_LENGTH) {
    return `备份密码至少需要 ${MIN_CREDENTIAL_BACKUP_PASSWORD_LENGTH} 位字符`;
  }
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  if (classes < 2) {
    return "备份密码过弱：请至少混合使用大小写字母、数字或符号中的两类";
  }
  return null;
}

export interface CredentialPayload {
  apiKey: string;
  apiKeys: Record<string, string>;
}

export type CredentialImportMode = "merge" | "replace";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasOwn = (value: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key);

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("当前环境不支持 WebCrypto，无法加密或解密凭据备份");
  }
  return subtle;
}

// ---------------------------------------------------------------------------
// Base64 helpers (browser + Node friendly)
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(value, "base64"));
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Payload construction helpers
// ---------------------------------------------------------------------------

function normalizeApiKeys(input: unknown): Record<string, string> {
  if (!isRecord(input)) return {};
  const out: Record<string, string> = {};
  for (const [slot, raw] of Object.entries(input)) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out[slot] = trimmed;
  }
  return out;
}

/**
 * Extract only the secret fields from an AI config, trimming whitespace and
 * dropping empty entries. The source object is never mutated.
 */
export function buildCredentialsPayloadFromConfig(
  aiConfig: Pick<AIConfig, "apiKey" | "apiKeys"> | CredentialPayload | null | undefined
): CredentialPayload {
  if (!aiConfig) {
    return { apiKey: "", apiKeys: {} };
  }
  const apiKey = typeof aiConfig.apiKey === "string" ? aiConfig.apiKey.trim() : "";
  const apiKeys = normalizeApiKeys(aiConfig.apiKeys ?? {});
  return { apiKey, apiKeys };
}

/** Number of secrets that would be written: non-empty slots plus a distinct global key. */
export function countCredentialSlots(payload: CredentialPayload): number {
  const keys = Object.values(payload.apiKeys).filter((value) => value.trim().length > 0);
  const apiKey = payload.apiKey?.trim() ?? "";
  if (apiKey && !keys.includes(apiKey)) {
    return keys.length + 1;
  }
  return keys.length;
}

export function serializeCredentialsBackup(envelope: CredentialsBackupEnvelope): string {
  return JSON.stringify(envelope, null, 2);
}

export function buildCredentialsBackupFilename(date: Date = new Date()): string {
  return `snapripper-credentials-v${BACKUP_VERSION}-${formatBackupTimestamp(date)}.json`;
}

// ---------------------------------------------------------------------------
// Envelope validation / parsing
// ---------------------------------------------------------------------------

export function isCredentialEnvelope(value: unknown): value is CredentialsBackupEnvelope {
  if (!isRecord(value)) return false;
  if (value.format !== CREDENTIALS_BACKUP_FORMAT) return false;
  if (value.algorithm !== "AES-GCM") return false;
  if (value.kdf !== "PBKDF2-SHA256") return false;
  if (typeof value.iterations !== "number" || !Number.isFinite(value.iterations)) return false;
  if (typeof value.salt !== "string" || value.salt.length === 0) return false;
  if (typeof value.iv !== "string" || value.iv.length === 0) return false;
  if (typeof value.data !== "string" || value.data.length === 0) return false;
  if (!isRecord(value.meta)) return false;
  if (typeof value.meta.slotCount !== "number" || !Number.isFinite(value.meta.slotCount)) return false;
  return true;
}

/**
 * Parse raw file text into a credentials envelope, rejecting any other backup
 * kind (config / rules / snapshot-data) with a clear, actionable message.
 */
export function parseCredentialBackupJson(raw: string): CredentialsBackupEnvelope {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("凭据备份文件为空");
  }
  if (raw.length > CREDENTIALS_MAX_FILE_SIZE) {
    throw new Error("凭据备份文件过大，超过 5MB 上限");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("凭据备份文件不是合法 JSON");
  }
  if (!isRecord(parsed)) {
    throw new Error("凭据备份文件根节点必须是对象");
  }

  const format = parsed.format;
  if (format !== CREDENTIALS_BACKUP_FORMAT) {
    if (format === "snapripper-config") {
      throw new Error("该文件是配置备份（snapripper-config），不是凭据备份。凭据备份不会包含明文密钥，请改选加密的 snapripper-credentials 文件。");
    }
    if (format === "snapripper-rules") {
      throw new Error("该文件是规则备份（snapripper-rules），不是凭据备份。请改选加密的 snapripper-credentials 文件。");
    }
    if (format === "snapripper-snapshot-data") {
      throw new Error("该文件是快照数据备份（snapripper-snapshot-data），不是凭据备份。请改选加密的 snapripper-credentials 文件。");
    }
    throw new Error("该文件不是 SnapRipper 凭据备份（缺少 snapripper-credentials 标识），无法导入 API 密钥。");
  }

  const version = Number(parsed.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new Error("凭据备份版本号无效");
  }
  if (version > BACKUP_VERSION) {
    throw new Error(`凭据备份版本 ${version} 高于当前支持的版本 ${BACKUP_VERSION}，请升级应用后重试`);
  }
  if (typeof parsed.algorithm !== "string") {
    throw new Error("凭据备份缺少加密算法标识（algorithm），文件可能已损坏");
  }
  if (parsed.algorithm !== "AES-GCM") {
    throw new Error(`不支持的加密算法：${String(parsed.algorithm)}，仅支持 AES-GCM`);
  }
  if (typeof parsed.kdf !== "string") {
    throw new Error("凭据备份缺少密钥派生标识（kdf），文件可能已损坏");
  }
  if (parsed.kdf !== "PBKDF2-SHA256") {
    throw new Error(`不支持的密钥派生算法：${String(parsed.kdf)}，仅支持 PBKDF2-SHA256`);
  }
  const iterations = Number(parsed.iterations);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) {
    // A tampered file must not be able to pin the CPU with an absurd KDF cost.
    throw new Error("凭据备份的迭代次数无效或超出安全范围（10,000–2,000,000），文件可能已损坏");
  }
  for (const field of ["salt", "iv", "data"] as const) {
    if (typeof parsed[field] !== "string" || (parsed[field] as string).length === 0) {
      throw new Error(`凭据备份缺少加密字段 ${field}，文件可能已损坏`);
    }
  }
  if (!isRecord(parsed.meta) || typeof parsed.meta.slotCount !== "number" || !Number.isFinite(parsed.meta.slotCount) || parsed.meta.slotCount < 0) {
    throw new Error("凭据备份缺少有效的 meta.slotCount，文件可能已损坏");
  }
  return parsed as unknown as CredentialsBackupEnvelope;
}

// ---------------------------------------------------------------------------
// Crypto: PBKDF2-SHA256 -> AES-GCM-256
// ---------------------------------------------------------------------------

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const passwordBytes = new TextEncoder().encode(password);
  const baseKey = await subtle.importKey("raw", passwordBytes, "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptCredentials(
  payload: CredentialPayload,
  password: string
): Promise<CredentialsBackupEnvelope> {
  if (!password) {
    throw new Error("请输入备份密码");
  }
  const passwordError = validateCredentialBackupPassword(password);
  if (passwordError) {
    throw new Error(passwordError);
  }
  const normalized = buildCredentialsPayloadFromConfig(payload);
  const slotCount = countCredentialSlots(normalized);
  if (slotCount === 0) {
    throw new Error("当前没有可备份的 API 密钥（apiKey 与 apiKeys 均为空）");
  }

  const subtle = getSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, CREDENTIALS_PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(normalized));
  const ciphertext = await subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    plaintext
  );

  return {
    format: CREDENTIALS_BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    algorithm: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: CREDENTIALS_PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
    meta: { slotCount },
  };
}

export async function decryptCredentials(
  envelope: CredentialsBackupEnvelope,
  password: string
): Promise<CredentialPayload> {
  if (!isCredentialEnvelope(envelope)) {
    throw new Error("该文件不是有效的凭据备份，无法解密");
  }
  if (!password) {
    throw new Error("请输入解密密码");
  }
  const subtle = getSubtle();
  let salt: Uint8Array;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    salt = base64ToBytes(envelope.salt);
    iv = base64ToBytes(envelope.iv);
    ciphertext = base64ToBytes(envelope.data);
  } catch {
    throw new Error("凭据备份的加密数据损坏（base64 解码失败），文件可能已损坏");
  }
  if (salt.length === 0 || iv.length === 0 || ciphertext.length === 0) {
    throw new Error("凭据备份的加密数据不完整，文件可能已损坏");
  }

  let plaintext: ArrayBuffer;
  try {
    const key = await deriveKey(password, salt, envelope.iterations);
    plaintext = await subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
  } catch {
    throw new Error("解密失败：密码不正确，或文件已被篡改/损坏（AES-GCM 校验未通过）。请确认密码无误后重试。");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error("解密后的数据损坏，无法解析凭据内容");
  }
  if (!isRecord(parsed)) {
    throw new Error("解密后的凭据数据格式无效");
  }
  if (!hasOwn(parsed, "apiKey") && !hasOwn(parsed, "apiKeys")) {
    throw new Error("解密后的凭据数据缺少密钥字段，文件可能已损坏");
  }
  return buildCredentialsPayloadFromConfig({
    apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
    apiKeys: isRecord(parsed.apiKeys) ? (parsed.apiKeys as Record<string, string>) : {},
  });
}

// ---------------------------------------------------------------------------
// Merge semantics
// ---------------------------------------------------------------------------

/**
 * Merge an incoming credential payload into the current config values.
 *
 * - `merge`: file values win for slots present in the file; target-only slots
 *   are kept. An empty incoming value never overwrites a non-empty target one.
 * - `replace`: the file payload (normalized) becomes the whole secret pool,
 *   except that an empty incoming global key keeps the current one so a
 *   partial file cannot wipe out a working key.
 */
export function mergeCredentialsIntoConfig(
  current: { apiKey?: string; apiKeys?: Record<string, string> },
  incoming: CredentialPayload,
  mode: CredentialImportMode
): CredentialPayload {
  const currentApiKey = typeof current?.apiKey === "string" ? current.apiKey.trim() : "";
  const currentApiKeys = normalizeApiKeys(current?.apiKeys ?? {});
  const incomingPayload = buildCredentialsPayloadFromConfig(incoming);

  if (mode === "replace") {
    return {
      apiKey: incomingPayload.apiKey || currentApiKey,
      apiKeys: { ...incomingPayload.apiKeys },
    };
  }

  // merge
  const mergedApiKeys: Record<string, string> = { ...currentApiKeys };
  for (const [slot, value] of Object.entries(incomingPayload.apiKeys)) {
    if (value) {
      mergedApiKeys[slot] = value;
    }
    // Empty incoming values are dropped by normalization, so target values survive.
  }
  return {
    apiKey: incomingPayload.apiKey || currentApiKey,
    apiKeys: mergedApiKeys,
  };
}
