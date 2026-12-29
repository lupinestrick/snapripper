import assert from "node:assert/strict";
import { useConfigStore } from "../src/store/useConfigStore";
import { useRulesUndoStore } from "../src/store/useRulesUndoStore";
import {
  applyConfigSections,
  buildConfigBackupFilename,
  buildConfigData,
  buildRulesBackupEnvelope,
  buildRulesBackupFilename,
  parseBackupJson,
  previewConfigImport,
  serializeConfigBackup,
  serializeRulesBackup,
  validateBackupRuleSection,
} from "../src/services/configBackup";
import {
  parseRulesImport,
  validateRules,
} from "../src/services/ruleValidation";
import type { RulesSettings, CategorizationRule } from "../src/types/sidebery";
import type { ConfigBackupSource } from "../src/types/backup";

const baseRule = (id: string, extra: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id,
  name: `规则 ${id}`,
  enabled: true,
  scope: "all",
  matchDomain: "github.com",
  minThreshold: 2,
  ...extra,
});

const ruleSettings = (rules: CategorizationRule[]): RulesSettings => ({
  rules,
  treatExistingGroupsAsUnit: true,
  defaultMinThreshold: 2,
  crossPanelMerge: true,
  createGroupTabs: true,
});

export function runConfigBackupImportTests() {
  const source = useConfigStore.getState() as ConfigBackupSource;

  const incomingRules = ruleSettings([baseRule("keep"), baseRule("new-one")]);
  const sourceWithRules: ConfigBackupSource = {
    ...source,
    theme: "park-dark",
    catppuccinAccent: "blue",
    uiSettings: { ...source.uiSettings, workbenchDensity: "comfortable" },
    aiConfig: {
      ...source.aiConfig,
      model: "imported-model",
      customProviders: [
        { id: "custom-imported", name: "Imported", type: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-imported" },
      ],
    },
    rulesSettings: incomingRules,
    aiTaggingConfig: {
      ...source.aiTaggingConfig,
      vocabulary: ["Alpha", "Beta"],
    },
    exemptPinned: false,
    crossPanelMerge: true,
    createGroupTabs: true,
    domainMergeConfig: { ...source.domainMergeConfig, matchMode: "suffix" },
  };
  const fullEnvelope = buildConfigData(sourceWithRules, { now: new Date("2026-12-14T12:00:00Z") });

  // Secret values never leak; the excluded-paths list names them on purpose.
  assert.equal(JSON.stringify(fullEnvelope).includes("target-key"), false);
  assert.ok(fullEnvelope.meta.excluded.includes("aiConfig.apiKey"));
  // Applying restores every section (merge mode keeps existing rules).
  const target: ConfigBackupSource = {
    ...source,
    rulesSettings: ruleSettings([baseRule("keep")]),
    aiConfig: { ...source.aiConfig, apiKey: "target-key", apiKeys: { deepseek: "target-key" } },
  };
  const merged = applyConfigSections(target, fullEnvelope.sections, { mode: "merge" });
  assert.deepEqual(merged.errors, []);
  assert.ok(merged.applied.includes("appearance"));
  assert.ok(merged.applied.includes("rules"));
  assert.equal(merged.patch.theme, "park-dark");
  assert.equal(merged.patch.aiConfig?.model, "imported-model");
  assert.equal(merged.patch.aiConfig?.customProviders?.length, 1);
  assert.equal(merged.patch.aiConfig?.apiKey, "target-key", "merge must preserve api keys");
  assert.equal(merged.patch.rulesSettings?.rules.length, 2, "merge keeps existing and adds new");
  assert.ok(merged.patch.rulesSettings?.rules.some((r) => r.id === "keep"));
  assert.ok(merged.patch.rulesSettings?.rules.some((r) => r.id === "new-one"));
  assert.equal(merged.patch.rulesSettings?.crossPanelMerge, true);
  assert.equal(merged.patch.rulesSettings?.createGroupTabs, true);

  // Replace mode swaps the rules; partial config only changes provided keys.
  const replaced = applyConfigSections(target, fullEnvelope.sections, { mode: "replace" });
  assert.deepEqual(replaced.patch.rulesSettings?.rules.map((r) => r.id), ["keep", "new-one"]);
  const partial = applyConfigSections(target, { ui: { workbenchDensity: "compact", clusterOutputMode: "tags" } });
  assert.equal(partial.patch.uiSettings?.workbenchDensity, "compact");
  assert.equal(partial.patch.uiSettings?.clusterOutputMode, "tags");
  assert.equal(partial.patch.uiSettings?.toastMode, target.uiSettings.toastMode);

  const badClusterMode = previewConfigImport(
    target,
    {
      ...fullEnvelope,
      sections: {
        ...fullEnvelope.sections,
        ui: {
          ...fullEnvelope.sections.ui!,
          clusterOutputMode: true as unknown as "tree",
        },
      },
    },
    {}
  );
  assert.equal(badClusterMode.normalized.ui?.clusterOutputMode, undefined, "rejects boolean clusterOutputMode");
  assert.ok(badClusterMode.warnings.some((w) => w.includes("clusterOutputMode")));

  // Preview reports available sections + summaries without mutating anything.
  const preview = previewConfigImport(target, fullEnvelope, { panelIds: ["main"], containerIds: [] });
  assert.ok(preview.available.includes("rules"));
  assert.deepEqual(preview.errors, []);
  assert.equal(preview.summaries.rules, "规则 2 条");
  assert.equal(preview.summaries.ai?.includes("自定义供应商 1 个"), true);

  // Rule-boundary regression in preview: scope=all clears targetScopeId with a warning.
  const scopedEnvelope = buildConfigData(sourceWithRules);
  scopedEnvelope.sections.rules = ruleSettings([
    baseRule("scoped", { scope: "all" as const, targetScopeId: "orphan" }),
  ]);
  const scopedPreview = previewConfigImport(target, scopedEnvelope, {});
  assert.ok(scopedPreview.warnings.some((w) => w.includes("targetScopeId")), "scope=all warns");
  assert.equal(scopedPreview.normalized.rules?.rules[0].targetScopeId, undefined);

  // Invalid rules are rejected; valid rules pass.
  const invalid = validateBackupRuleSection(
    { ...scopedEnvelope, sections: { rules: ruleSettings([baseRule("bad", { minThreshold: 9999 })]) } },
    {}
  );
  assert.ok(invalid.errors.length > 0);
  const broken = validateBackupRuleSection(
    { ...scopedEnvelope, sections: { rules: { rules: "nope" } as unknown as RulesSettings } },
    {}
  );
  assert.ok(broken.errors.length > 0);

  // Legacy rules file, snapripper-rules envelope, and config rejection.
  const legacyJson = JSON.stringify(ruleSettings([baseRule("legacy")]));
  assert.equal(parseBackupJson(legacyJson).kind, "legacy-rules");
  assert.equal(parseRulesImport(legacyJson, {}).valid, true);
  const rulesEnvelope = buildRulesBackupEnvelope(ruleSettings([baseRule("env-rule")]));
  assert.equal(rulesEnvelope.format, "snapripper-rules");
  assert.equal(rulesEnvelope.version, 1);
  assert.equal(parseRulesImport(serializeRulesBackup(rulesEnvelope), {}).valid, true);
  assert.equal(parseBackupJson(serializeRulesBackup(rulesEnvelope)).kind, "rules");
  assert.equal(buildRulesBackupFilename(new Date(2026, 11, 14, 9, 5, 7)), "snapripper-rules-v1-20261214-090507.json");
  assert.equal(buildConfigBackupFilename(new Date(2026, 11, 14, 9, 5, 7)), "snapripper-config-v1-20261214-090507.json");
  const configRejected = parseRulesImport(serializeConfigBackup(fullEnvelope), {});
  assert.equal(configRejected.valid, false);
  assert.ok(configRejected.issues.some((issue) => issue.message.includes("完整配置备份")), "config envelope rejected in rules path");

  // Unknown keys warn; invalid regex errors; over-limit minThreshold errors.
  const unknownKeys = validateRules([
    { ...baseRule("extra"), mysteryKey: true, conditions: [{ field: "domain", operator: "equals", value: "a.test", stray: 1 }] },
  ], {});
  assert.equal(unknownKeys.valid, true);
  assert.ok(unknownKeys.issues.some((issue) => issue.path.endsWith("mysteryKey") && issue.severity === "warning"));
  assert.ok(unknownKeys.issues.some((issue) => issue.path.includes("stray") && issue.severity === "warning"));

  const badRegex = validateRules([
    {
      ...baseRule("regex-bad"),
      matchDomain: undefined,
      matchMode: "all",
      conditions: [{ id: "c1", field: "url", operator: "regex", value: "(" }],
    },
  ], {});
  assert.equal(badRegex.valid, false);
  assert.ok(badRegex.issues.some((issue) => issue.message.includes("正则表达式无效")));

  const tooBigThreshold = validateRules([{ ...baseRule("thr"), minThreshold: 101 }], {});
  assert.equal(tooBigThreshold.valid, false);
  const colorChecks = [
    validateRules([{ ...baseRule("c1"), color: "blue" }], {}),
    validateRules([{ ...baseRule("c2"), color: "#12" }], {}),
    validateRules([{ ...baseRule("c3"), color: "#123abc" }], {}),
    validateRules([{ ...baseRule("c4"), color: "#abc" }], {}),
  ];
  assert.equal(colorChecks[0].valid, false);
  assert.equal(colorChecks[1].valid, false);
  assert.equal(colorChecks[2].valid, true);
  assert.equal(colorChecks[3].valid, true);

  // Hard limits: too many rules / conditions.
  assert.equal(validateRules(Array.from({ length: 2001 }, (_, i) => baseRule(`r${i}`)), {}).valid, false);
  assert.equal(validateRules([{ ...baseRule("many"), conditions: Array.from({ length: 51 }, (_, i) => ({ id: `c${i}`, field: "domain" as const, operator: "equals" as const, value: "a.test" })) }], {}).valid, false);

  // Store-level undo integration: import via undo store, then restore.
  const originalRules = useConfigStore.getState().rulesSettings;
  const originalUndo = useRulesUndoStore.getState().entry;
  try {
    useConfigStore.setState({ rulesSettings: ruleSettings([baseRule("keep")]) });
    const imported = ruleSettings([baseRule("keep"), baseRule("added")]);
    const changed = useRulesUndoStore.getState().applyChange(imported, "导入配置备份");
    assert.equal(changed, true);
    assert.equal(useConfigStore.getState().rulesSettings.rules.length, 2);
    assert.equal(useRulesUndoStore.getState().undo(), true);
    assert.deepEqual(useConfigStore.getState().rulesSettings.rules.map((r) => r.id), ["keep"]);
  } finally {
    useConfigStore.setState({ rulesSettings: originalRules });
    useRulesUndoStore.setState({ entry: originalUndo });
  }

  console.log("Config import preview, merge/replace, rules-envelope and hardening tests passed.");
  return true;
}
