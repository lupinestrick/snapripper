import assert from "node:assert/strict";
import {
  buildCredentialsBackupFilename,
  buildCredentialsPayloadFromConfig,
  countCredentialSlots,
  decryptCredentials,
  encryptCredentials,
  isCredentialEnvelope,
  mergeCredentialsIntoConfig,
  parseCredentialBackupJson,
  serializeCredentialsBackup,
} from "../src/services/credentialBackup";
import { serializeConfigBackup, buildConfigData } from "../src/services/configBackup";
import { useConfigStore } from "../src/store/useConfigStore";
import type { ConfigBackupSource } from "../src/types/backup";

export async function runCredentialBackupTests() {
  const password = "correct horse battery staple · 密码測試";

  // 1. Encrypt -> decrypt round-trip preserves keys.
  const payload = {
    apiKey: "sk-global-secret-001",
    apiKeys: {
      deepseek: "sk-deepseek-secret-002",
      claude: "sk-claude-secret-003",
    },
  };
  const envelope = await encryptCredentials(payload, password);
  assert.equal(envelope.format, "snapripper-credentials");
  assert.equal(envelope.version, 1);
  assert.equal(envelope.algorithm, "AES-GCM");
  assert.equal(envelope.kdf, "PBKDF2-SHA256");
  assert.ok(envelope.iterations >= 200_000, `iterations ${envelope.iterations} must be >= 200000`);
  assert.equal(envelope.meta.slotCount, 3);
  assert.ok(!Number.isNaN(Date.parse(envelope.exportedAt)), "exportedAt must be ISO date");
  assert.equal(isCredentialEnvelope(envelope), true);

  const decrypted = await decryptCredentials(envelope, password);
  assert.deepEqual(decrypted, {
    apiKey: "sk-global-secret-001",
    apiKeys: {
      deepseek: "sk-deepseek-secret-002",
      claude: "sk-claude-secret-003",
    },
  });

  // Parsed from serialized JSON, the round-trip still works.
  const parsed = parseCredentialBackupJson(serializeCredentialsBackup(envelope));
  assert.deepEqual(await decryptCredentials(parsed, password), decrypted);

  // 2. Wrong password rejects with friendly message.
  await assert.rejects(
    () => decryptCredentials(envelope, "wrong-password"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /解密失败/);
      assert.match(err.message, /密码不正确/);
      return true;
    }
  );

  // Tampered ciphertext also rejects.
  const tampered: typeof envelope = {
    ...envelope,
    data: Buffer.from("tampered-ciphertext-bytes").toString("base64"),
  };
  await assert.rejects(
    () => decryptCredentials(tampered, password),
    /解密失败/
  );

  // 3. Envelope JSON must not contain any plaintext secret.
  const envelopeJson = serializeCredentialsBackup(envelope);
  assert.equal(envelopeJson.includes("sk-global-secret-001"), false);
  assert.equal(envelopeJson.includes("sk-deepseek-secret-002"), false);
  assert.equal(envelopeJson.includes("sk-claude-secret-003"), false);
  // Random salt/IV: two encryptions of the same payload differ.
  const envelope2 = await encryptCredentials(payload, password);
  assert.notEqual(envelope2.data, envelope.data);
  assert.notEqual(envelope2.salt, envelope.salt);
  assert.notEqual(envelope2.iv, envelope.iv);

  // 4. buildCredentialsPayloadFromConfig trims, drops empties, never mutates.
  const sourceConfig = {
    apiKey: "  sk-trimmed  ",
    apiKeys: {
      deepseek: "  sk-deepseek  ",
      claude: "",
      openai: "   ",
    },
  } as const;
  const snapshot = JSON.parse(JSON.stringify(sourceConfig));
  const built = buildCredentialsPayloadFromConfig(sourceConfig as any);
  assert.deepEqual(built, { apiKey: "sk-trimmed", apiKeys: { deepseek: "sk-deepseek" } });
  assert.deepEqual(sourceConfig, snapshot, "source config must not be mutated");
  assert.equal(countCredentialSlots(built), 2);
  // Duplicated global key does not double-count.
  assert.equal(
    countCredentialSlots({ apiKey: "same", apiKeys: { deepseek: "same" } }),
    1
  );
  assert.deepEqual(buildCredentialsPayloadFromConfig(null), { apiKey: "", apiKeys: {} });

  // Empty secrets cannot be encrypted.
  await assert.rejects(
    () => encryptCredentials({ apiKey: "", apiKeys: {} }, password),
    /没有可备份/
  );
  await assert.rejects(
    () => encryptCredentials(payload, ""),
    /请输入备份密码/
  );

  // 5. Merge mode keeps target-only slots and never overwrites non-empty with empty.
  const merged = mergeCredentialsIntoConfig(
    {
      apiKey: "target-global",
      apiKeys: { deepseek: "target-deepseek", gemini: "target-gemini" },
    },
    {
      apiKey: "",
      apiKeys: { deepseek: "file-deepseek", claude: "file-claude" },
    },
    "merge"
  );
  assert.deepEqual(merged, {
    apiKey: "target-global",
    apiKeys: {
      deepseek: "file-deepseek",
      gemini: "target-gemini",
      claude: "file-claude",
    },
  });

  // Empty incoming values must not erase a non-empty target slot.
  const mergedEmpty = mergeCredentialsIntoConfig(
    { apiKey: "keep-me", apiKeys: { deepseek: "keep-deepseek" } },
    { apiKey: "   ", apiKeys: { deepseek: "", claude: "file-claude" } } as any,
    "merge"
  );
  assert.equal(mergedEmpty.apiKey, "keep-me");
  assert.equal(mergedEmpty.apiKeys.deepseek, "keep-deepseek");
  assert.equal(mergedEmpty.apiKeys.claude, "file-claude");

  // Replace mode: file payload wins, target-only slots are dropped;
  // an empty global key still preserves the current one.
  const replaced = mergeCredentialsIntoConfig(
    { apiKey: "old-global", apiKeys: { gemini: "old-gemini" } },
    { apiKey: "new-global", apiKeys: { deepseek: "new-deepseek" } },
    "replace"
  );
  assert.deepEqual(replaced, {
    apiKey: "new-global",
    apiKeys: { deepseek: "new-deepseek" },
  });
  const replacedEmptyGlobal = mergeCredentialsIntoConfig(
    { apiKey: "old-global", apiKeys: { gemini: "old-gemini" } },
    { apiKey: "", apiKeys: { deepseek: "new-deepseek" } },
    "replace"
  );
  assert.equal(replacedEmptyGlobal.apiKey, "old-global");
  assert.deepEqual(replacedEmptyGlobal.apiKeys, { deepseek: "new-deepseek" });

  // Inputs are not mutated by merge.
  const currentInput = { apiKey: "a", apiKeys: { deepseek: "b" } };
  const incomingInput = { apiKey: "c", apiKeys: { claude: "d" } };
  mergeCredentialsIntoConfig(currentInput, incomingInput, "merge");
  assert.deepEqual(currentInput, { apiKey: "a", apiKeys: { deepseek: "b" } });
  assert.deepEqual(incomingInput, { apiKey: "c", apiKeys: { claude: "d" } });

  // 6. Parse rejects a config envelope and malformed payloads.
  const storeSource = useConfigStore.getState() as unknown as ConfigBackupSource;
  const configEnvelope = buildConfigData(storeSource);
  assert.throws(
    () => parseCredentialBackupJson(serializeConfigBackup(configEnvelope)),
    /配置备份.*不是凭据备份/
  );
  assert.throws(
    () => parseCredentialBackupJson(JSON.stringify({ format: "snapripper-rules", version: 1, settings: { rules: [] } })),
    /规则备份.*不是凭据备份/
  );
  assert.throws(
    () => parseCredentialBackupJson(JSON.stringify({ hello: "world" })),
    /不是 SnapRipper 凭据备份/
  );
  assert.throws(() => parseCredentialBackupJson("not json"), /不是合法 JSON/);
  assert.throws(() => parseCredentialBackupJson(""), /凭据备份文件为空/);
  assert.throws(() => parseCredentialBackupJson("x".repeat(5_000_001)), /超过 5MB/);
  assert.throws(
    () =>
      parseCredentialBackupJson(
        JSON.stringify({
          format: "snapripper-credentials",
          version: 999,
          algorithm: "AES-GCM",
          kdf: "PBKDF2-SHA256",
          iterations: 210000,
          salt: "AA==",
          iv: "AA==",
          data: "AA==",
          meta: { slotCount: 1 },
        })
      ),
    /高于当前支持的版本/
  );
  assert.throws(
    () =>
      parseCredentialBackupJson(
        JSON.stringify({
          format: "snapripper-credentials",
          version: 1,
          algorithm: "AES-GCM",
          kdf: "PBKDF2-SHA256",
          iterations: 210000,
          salt: "AA==",
          iv: "AA==",
          meta: { slotCount: 1 },
        })
      ),
    /缺少加密字段 data/
  );
  assert.equal(isCredentialEnvelope(configEnvelope), false);
  assert.equal(isCredentialEnvelope(null), false);
  assert.equal(isCredentialEnvelope("snapripper-credentials"), false);

  // 7. Filenames carry kind + version + timestamp.
  const fileName = buildCredentialsBackupFilename(new Date(2026, 11, 14, 9, 5, 7));
  assert.equal(fileName, "snapripper-credentials-v1-20261214-090507.json");

  console.log("Credential backup encryption, parsing and merge tests passed.");
  return true;
}
