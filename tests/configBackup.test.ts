import assert from "node:assert/strict";
import { useConfigStore } from "../src/store/useConfigStore";
import {
  applyConfigSections,
  buildConfigBackupFilename,
  buildConfigData,
  extractConfigSections,
  parseBackupJson,
  serializeConfigBackup,
} from "../src/services/configBackup";
import {
  CONFIG_BACKUP_EXCLUDED_PATHS,
  CONFIG_SECTION_IDS,
  type ConfigBackupEnvelope,
} from "../src/types/backup";
import type { ConfigBackupSource } from "../src/types/backup";

function collectKeys(value: unknown, keys = new Set<string>(), seen = new Set<unknown>()): Set<string> {
  if (value === null || typeof value !== "object") return keys;
  if (seen.has(value)) return keys;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys, seen);
    return keys;
  }
  for (const [key, child] of Object.entries(value)) {
    keys.add(key);
    collectKeys(child, keys, seen);
  }
  return keys;
}

function assertNoSecretsInEnvelope(envelope: ConfigBackupEnvelope, secretValue: string) {
  const keys = collectKeys(envelope);
  for (const forbidden of ["apiKey", "apiKeys", "cachedModels", "aiUsageStats", "sidebarCollapsed"]) {
    assert.equal(keys.has(forbidden), false, `envelope must not contain key "${forbidden}"`);
  }
  const text = JSON.stringify(envelope);
  assert.equal(text.includes(secretValue), false, "envelope must not contain the API key value");
  assert.equal(keys.has("aiConfig"), false, "envelope must not serialize the raw aiConfig object");
}

export function runConfigBackupTests() {
  const baseState = useConfigStore.getState() as ConfigBackupSource;
  const source: ConfigBackupSource = {
    ...baseState,
    aiConfig: {
      ...baseState.aiConfig,
      provider: "deepseek",
      baseURL: "https://api.deepseek.com/v1",
      model: "deepseek-flash",
      type: "openai",
    },
  };

  // 1. Full export contains every section and is versioned.
  const full = buildConfigData(source, { now: new Date("2026-12-14T12:00:00Z") });
  assert.equal(full.format, "snapripper-config");
  assert.equal(full.version, 1);
  assert.equal(full.exportedAt, "2026-12-14T12:00:00.000Z");
  assert.equal(full.meta.secretsExcluded, true);
  for (const id of CONFIG_SECTION_IDS) {
    assert.ok(full.sections[id] !== undefined, `full export must include section ${id}`);
  }
  assert.equal(full.meta.ruleCount, source.rulesSettings.rules.length);
  assert.equal(full.meta.excluded.length, CONFIG_BACKUP_EXCLUDED_PATHS.length);

  // 2. Section selection only writes the chosen sections.
  const rulesOnly = buildConfigData(source, { sections: ["rules"] });
  assert.deepEqual(Object.keys(rulesOnly.sections), ["rules"]);
  const several = buildConfigData(source, { sections: ["appearance", "ui", "tagging"] });
  assert.deepEqual(Object.keys(several.sections).sort(), ["appearance", "tagging", "ui"]);

  // 3. Secrets never leak, even when the live store holds real keys.
  const withSecrets: ConfigBackupSource = {
    ...source,
    aiConfig: {
      ...source.aiConfig,
      apiKey: "sk-live-secret-123",
      apiKeys: { deepseek: "sk-live-secret-123" },
      cachedModels: { deepseek: ["secret-model-list"] },
    },
  };
  assertNoSecretsInEnvelope(buildConfigData(withSecrets), "sk-live-secret-123");

  // 4. Serialize + parse round-trip keeps kind/version/sections.
  const roundTrip = parseBackupJson(serializeConfigBackup(full));
  assert.equal(roundTrip.kind, "config");
  if (roundTrip.kind !== "config") throw new Error("config parse failed");
  assert.equal(roundTrip.envelope.version, 1);
  // undefined values (e.g. maxTokens = unlimited) are dropped by JSON.
  assert.deepEqual(
    roundTrip.envelope.sections,
    JSON.parse(JSON.stringify(full.sections))
  );

  // 5. Applying a backup restores appearance/ui/ai values.
  const mutated: ConfigBackupSource = {
    ...source,
    theme: "park-dark",
    catppuccinAccent: "blue",
    uiSettings: { ...source.uiSettings, workbenchDensity: "comfortable" },
    aiConfig: { ...source.aiConfig, model: "changed-model" },
  };
  const restored = applyConfigSections(mutated, full.sections);
  assert.deepEqual(restored.errors, []);
  assert.ok(restored.applied.includes("appearance"));
  assert.equal(restored.patch.theme, source.theme);
  assert.equal(restored.patch.catppuccinAccent, source.catppuccinAccent);
  assert.equal(restored.patch.uiSettings?.workbenchDensity, source.uiSettings.workbenchDensity);
  assert.equal(restored.patch.aiConfig?.model, source.aiConfig.model);

  // 6. Import keeps the target machine's API key pool untouched.
  const keyedTarget: ConfigBackupSource = {
    ...mutated,
    aiConfig: {
      ...mutated.aiConfig,
      apiKey: "target-key",
      apiKeys: { deepseek: "target-key", custom_openai: "target-custom" },
    },
  };
  const imported = applyConfigSections(keyedTarget, full.sections);
  assert.deepEqual(imported.patch.aiConfig?.apiKeys, keyedTarget.aiConfig.apiKeys);
  assert.equal(imported.patch.aiConfig?.apiKey, "target-key");

  // 7. A partial section only changes the keys it provides.
  const partial = applyConfigSections(mutated, {
    ui: { workbenchDensity: "compact" },
  });
  assert.equal(partial.patch.uiSettings?.workbenchDensity, "compact");
  assert.equal(
    partial.patch.uiSettings?.toastMode,
    mutated.uiSettings.toastMode,
    "unspecified ui keys keep their current values"
  );
  const emptyUi = applyConfigSections(mutated, { ui: { notARealKey: true } });
  assert.equal(emptyUi.applied.includes("ui"), false, "unknown-only ui section is not applied");

  // 8. Process section mirrors the duplicated merge flags into rulesSettings.
  const processImport = applyConfigSections(mutated, {
    process: {
      exemptPinned: false,
      exemptInternalPages: false,
      preserveSubtrees: false,
      cascadeSelectChildren: false,
      crossPanelMerge: false,
      createGroupTabs: false,
    },
  });
  assert.equal(processImport.patch.crossPanelMerge, false);
  assert.equal(processImport.patch.createGroupTabs, false);
  assert.equal(processImport.patch.rulesSettings?.crossPanelMerge, false);
  assert.equal(processImport.patch.rulesSettings?.createGroupTabs, false);

  // 9. Legacy rules files and future versions are recognized correctly.
  const legacy = parseBackupJson(JSON.stringify({ rules: [] }));
  assert.equal(legacy.kind, "legacy-rules");
  const rulesEnvelope = parseBackupJson(
    JSON.stringify({ format: "snapripper-rules", version: 1, settings: { rules: [] } })
  );
  assert.equal(rulesEnvelope.kind, "rules");
  const future = parseBackupJson(
    JSON.stringify({ format: "snapripper-config", version: 999, sections: {} })
  );
  assert.equal(future.kind, "unknown");
  const notBackup = parseBackupJson(JSON.stringify({ hello: "world" }));
  assert.equal(notBackup.kind, "unknown");

  // 10. Invalid rules are rejected instead of partially applied.
  const badRules = applyConfigSections(mutated, {
    rules: {
      rules: [
        {
          id: "dup",
          name: "",
          conditions: [],
          minThreshold: -1,
        },
        {
          id: "dup",
          name: "duplicate",
          conditions: [{ field: "domain", operator: "regex", value: "(" }],
        },
      ],
    },
  });
  assert.ok(badRules.errors.length > 0, "invalid rules produce errors");
  assert.equal(badRules.applied.includes("rules"), false, "invalid rules are not applied");

  // 11. Filenames carry kind + version + timestamp.
  const fileName = buildConfigBackupFilename(new Date(2026, 11, 14, 9, 5, 7));
  assert.equal(fileName, "snapripper-config-v1-20261214-090507.json");

  // 12. extractConfigSections returns a complete, cloneable snapshot.
  const extracted = extractConfigSections(source);
  assert.ok(extracted.rules.rules !== source.rulesSettings.rules, "rules are cloned");
  assert.equal(typeof extracted.ai.callSettings.temperature, "number");

  // 13. Switching theme families preserves previously chosen variants per family.
  const cfg = useConfigStore.getState();
  cfg.setTheme("everforest-dark-soft");
  cfg.selectThemeFamily("catppuccin");
  assert.equal(useConfigStore.getState().theme, "catppuccin-frappe", "first switch keeps dark polarity");
  cfg.setTheme("catppuccin-mocha");
  cfg.selectThemeFamily("everforest");
  assert.equal(useConfigStore.getState().theme, "everforest-dark-soft");
  cfg.selectThemeFamily("catppuccin");
  assert.equal(useConfigStore.getState().theme, "catppuccin-mocha");

  // 14. dailyTokenLimit and lightweightBatchMode round-trip in config backup.
  const limitSource: ConfigBackupSource = {
    ...source,
    aiCallSettings: {
      ...source.aiCallSettings,
      dailyTokenLimit: 2_000_000,
      lightweightBatchMode: false,
    },
  };
  const limitBuilt = buildConfigData(limitSource);
  const limitRestored = applyConfigSections(source, limitBuilt.sections);
  assert.equal(limitRestored.patch.aiCallSettings?.dailyTokenLimit, 2_000_000);
  assert.equal(limitRestored.patch.aiCallSettings?.lightweightBatchMode, false);

  console.log("Config backup export, sanitization, parsing and merge tests passed.");
  return true;
}
