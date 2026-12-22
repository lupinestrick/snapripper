"use client";

import type {
  ConfigBackupEnvelope,
  ConfigSectionId,
} from "@/types/backup";
import type {
  RuleImportMode,
  RuleValidationContext,
} from "@/services/ruleValidation";
import {
  applyConfigSections,
  buildConfigData,
  parseBackupJson,
  serializeConfigBackup,
} from "@/services/configBackup";
import { useConfigStore } from "./useConfigStore";
import { useRulesUndoStore } from "./useRulesUndoStore";
import type { RulesSettings } from "@/types/sidebery";

export interface ConfigImportOptions {
  /** merge = keep existing rules and append new ids; replace = swap the rule set. */
  mode?: RuleImportMode;
  /** Snapshot ids used to validate rule target panels/containers. */
  context?: RuleValidationContext;
  /** Limit the import to these sections; defaults to every section in the file. */
  sections?: ConfigSectionId[];
}

export interface ConfigImportResult {
  ok: boolean;
  applied: ConfigSectionId[];
  warnings: string[];
  errors: string[];
  /** True when the rule set was actually written (and is therefore undoable). */
  rulesChanged?: boolean;
}

export interface ConfigBackupImportPlan {
  /** Non-rule sections to merge from the file (already normalized). */
  fileSections: Partial<Record<ConfigSectionId, unknown>>;
  /** Normalized rule set from the file; undefined when the rules section is absent. */
  importedRules?: RulesSettings;
}

export function buildCurrentConfigBackup(sections?: ConfigSectionId[]): ConfigBackupEnvelope {
  return buildConfigData(useConfigStore.getState(), { sections });
}

export function exportConfigJSON(sections?: ConfigSectionId[]): string {
  return serializeConfigBackup(buildCurrentConfigBackup(sections));
}

/**
 * Import a full configuration envelope. API keys are never read from the
 * file; the current key pool is preserved untouched. The rules section is
 * routed through the undo store so config and rules imports undo the same way.
 */
export function importConfigJSON(raw: string, options: ConfigImportOptions = {}): ConfigImportResult {
  const parsed = parseBackupJson(raw);
  if (parsed.kind !== "config") {
    return {
      ok: false,
      applied: [],
      warnings: [],
      errors: [
        parsed.kind === "unknown"
          ? parsed.error
          : "该文件不是 SnapRipper 配置备份（可能是规则或数据文件）",
      ],
    };
  }

  const applied = applyImportedConfig(parsed.envelope, options);
  return {
    ok: applied.errors.length === 0,
    applied: applied.applied,
    warnings: applied.warnings,
    errors: applied.errors,
    rulesChanged: applied.rulesChanged,
  };
}

/**
 * Apply a parsed config envelope against the live stores. Non-rule sections
 * go through the normalizer; the (normalized) rule set is written via the
 * undo store so it can be rolled back. `process` may ride along in the same
 * normalize pass — `crossPanelMerge` / `createGroupTabs` also sync into
 * rulesSettings, so the rules write happens last and keeps the flags.
 */
export function applyImportedConfig(
  envelope: ConfigBackupEnvelope,
  options: ConfigImportOptions = {}
): ConfigImportResult {
  const mode: RuleImportMode = options.mode ?? "replace";
  const allowed = options.sections;
  const incoming: Partial<Record<ConfigSectionId, unknown>> = {};
  for (const [key, value] of Object.entries(envelope.sections)) {
    if (allowed && allowed.length > 0 && !allowed.includes(key as ConfigSectionId)) continue;
    incoming[key as ConfigSectionId] = value;
  }

  // Non-rule sections (includes process, which mirrors into rulesSettings).
  const { rules: _incomingRules, ...nonRuleSections } = incoming;
  const currentState = useConfigStore.getState();
  const plan = applyConfigSections(currentState, nonRuleSections, {
    mode,
    context: options.context,
  });

  let rulesChanged = false;
  let applied = [...plan.applied];
  let errors = [...plan.errors];
  let warnings = [...plan.warnings];

  // COR(78): validate every section (including rules) before writing anything
  // so a failing rules section cannot leave irreversible partial changes.
  // Rules are normalized against the post-patch state they will be merged
  // into, without committing that patch yet.
  let rulesPlan: ReturnType<typeof applyConfigSections> | null = null;
  if (_incomingRules !== undefined) {
    const hypotheticalState = { ...currentState, ...plan.patch };
    rulesPlan = applyConfigSections(
      hypotheticalState,
      { rules: _incomingRules },
      { mode, context: options.context }
    );
    errors = [...errors, ...rulesPlan.errors];
    warnings = [...warnings, ...rulesPlan.warnings];
  }

  if (errors.length > 0) {
    return { ok: false, applied: [], warnings, errors, rulesChanged: false };
  }

  // Apply the non-rule patch first (it may mirror process flags into
  // rulesSettings); the undoable rules write comes last so nothing
  // overwrites it. When the user didn't select the rules section, the mirror
  // still reflects the file's process flags, matching a direct apply.
  if (Object.keys(plan.patch).length > 0) {
    useConfigStore.getState().applyConfigPatch(plan.patch);
  }

  // Rules go through their own normalize pass so merge/replace and the undo
  // write stay explicit (applyConfigSections would otherwise write them too).
  if (rulesPlan) {
    const imported = rulesPlan.patch.rulesSettings;
    if (imported) {
      const base = useConfigStore.getState().rulesSettings;
      const target: RulesSettings = { ...base, ...imported };
      rulesChanged = useRulesUndoStore.getState().applyChange(target, "导入配置备份");
      if (!applied.includes("rules")) applied = [...applied, "rules"];
    }
  }

  return { ok: errors.length === 0, applied, warnings, errors, rulesChanged };
}

/**
 * Build an import plan (no store writes): normalized non-rule sections plus
 * the normalized rule settings from an envelope. Used by the import preview
 * so the UI can show exactly what will be applied.
 */
export function buildImportedConfigPlan(
  current: ReturnType<typeof useConfigStore.getState>,
  envelope: ConfigBackupEnvelope,
  options: ConfigImportOptions = {}
): ConfigBackupImportPlan {
  const mode: RuleImportMode = options.mode ?? "replace";
  const { rules: incomingRules, ...nonRuleSections } = envelope.sections;
  const plan = applyConfigSections(current, nonRuleSections, {
    mode,
    context: options.context,
  });
  let importedRules: RulesSettings | undefined;
  if (incomingRules !== undefined) {
    const rulesPlan = applyConfigSections(current, { rules: incomingRules }, {
      mode,
      context: options.context,
    });
    importedRules = rulesPlan.patch.rulesSettings;
  }
  return { fileSections: plan.patch as Partial<Record<ConfigSectionId, unknown>>, importedRules };
}
