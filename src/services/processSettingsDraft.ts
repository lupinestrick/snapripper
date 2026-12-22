import type { ProcessScope } from "@/store/useConfigStore";
import type { DomainMergeConfig, DomainMatchMode } from "@/services/domainMergeEngine";
import type { RulesSettings } from "@/types/sidebery";

export interface DiffSettingsDraft {
  processScope: ProcessScope;
  selectedProcessPanelIds: string[];
  domainMatchMode: DomainMatchMode;
  domainCustomPattern: string;
  domainMinThreshold: number;
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  preserveSubtrees: boolean;
  cascadeSelectChildren: boolean;
  treatExistingGroupsAsUnit: boolean;
  crossPanelMerge: boolean;
  createGroupTabs: boolean;
}

export interface DiffSettingsDraftSource {
  processScope: ProcessScope;
  selectedProcessPanelIds: string[];
  domainMergeConfig: DomainMergeConfig;
  exemptPinned: boolean;
  exemptInternalPages: boolean;
  preserveSubtrees: boolean;
  cascadeSelectChildren: boolean;
  rulesSettings: Pick<
    RulesSettings,
    "treatExistingGroupsAsUnit" | "crossPanelMerge" | "createGroupTabs"
  >;
  crossPanelMerge?: boolean;
  createGroupTabs?: boolean;
  panels?: Array<{ id: string }>;
}

/**
 * Build a fresh modal draft from current store state. Called on every open so
 * cancelled edits and external toggle changes never leak into a later save.
 */
export function createDiffSettingsDraft(
  source: DiffSettingsDraftSource
): DiffSettingsDraft {
  const validPanelIds =
    source.panels && source.panels.length > 0
      ? new Set(source.panels.map((panel) => panel.id))
      : null;
  const selectedProcessPanelIds = Array.from(
    new Set(
      source.selectedProcessPanelIds.filter(
        (id) => !validPanelIds || validPanelIds.has(id)
      )
    )
  );
  return {
    processScope: source.processScope,
    selectedProcessPanelIds,
    domainMatchMode: source.domainMergeConfig.matchMode,
    domainCustomPattern: source.domainMergeConfig.customPattern || "",
    domainMinThreshold: source.domainMergeConfig.minThreshold || 2,
    exemptPinned: source.exemptPinned,
    exemptInternalPages: source.exemptInternalPages,
    preserveSubtrees: source.preserveSubtrees,
    cascadeSelectChildren: source.cascadeSelectChildren,
    treatExistingGroupsAsUnit: source.rulesSettings.treatExistingGroupsAsUnit ?? true,
    crossPanelMerge:
      source.crossPanelMerge ?? source.rulesSettings.crossPanelMerge ?? true,
    createGroupTabs:
      source.createGroupTabs ?? source.rulesSettings.createGroupTabs ?? true,
  };
}
