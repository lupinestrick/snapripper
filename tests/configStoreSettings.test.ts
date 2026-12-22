import assert from "node:assert/strict";
import { useConfigStore } from "../src/store/useConfigStore";
import { useRulesUndoStore } from "../src/store/useRulesUndoStore";
import { applyImportedConfig } from "../src/store/configBackupActions";
import {
  applyConfigSections,
  buildConfigData,
  extractConfigSections,
} from "../src/services/configBackup";
import {
  applyRulesToTreeNodes,
  isTabEligibleForRules,
  previewRulesOnTabs,
} from "../src/services/ruleEngine";
import { computeSnapshotDiff } from "../src/services/diffEngine";
import { buildTabTree } from "../src/services/snapshotParser";
import { getCustomExemptPatterns, isExemptUrl } from "../src/utils/urlHelper";
import { createDebouncedPersistStorage } from "../src/store/debouncedPersistStorage";
import { createDebouncedCommitter } from "../src/utils/debouncedCommit";
import type { ConfigBackupEnvelope, ConfigBackupSource } from "../src/types/backup";
import type {
  CategorizationRule,
  RulesSettings,
  SideberySnapshot,
  SideberyTab,
} from "../src/types/sidebery";

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const makeTab = (id: string, url: string, extra: Partial<SideberyTab> = {}): SideberyTab => ({
  id,
  url,
  title: id,
  panelId: "main",
  parentId: -1,
  lvl: 0,
  ...extra,
});

const makeRule = (id: string, extra: Partial<CategorizationRule> = {}): CategorizationRule => ({
  id,
  name: id,
  enabled: true,
  scope: "all",
  matchDomain: "github.com",
  minThreshold: 2,
  ...extra,
});

const makeSnapshot = (tabs: SideberyTab[]): SideberySnapshot => ({
  id: "settings-regression",
  time: 1,
  panels: {
    main: { id: "main", name: "主面板" },
    dev: { id: "dev", name: "开发" },
  },
  windows: { "1": { tabs } },
  extensionBaseUrl: "moz-extension://test",
});

const rulesWithFlags = (
  flags: Partial<Pick<RulesSettings, "crossPanelMerge" | "createGroupTabs" | "treatExistingGroupsAsUnit">> = {}
): RulesSettings => ({
  rules: [],
  treatExistingGroupsAsUnit: true,
  defaultMinThreshold: 2,
  ...flags,
});

export async function runConfigStoreSettingsTests(): Promise<boolean> {
  const original = useConfigStore.getState();
  const originalUndo = useRulesUndoStore.getState().entry;
  const originalExemptPatterns = [...getCustomExemptPatterns()];

  try {
    // ------------------------------------------------------------------
    // COR(6): one source of truth for crossPanelMerge / createGroupTabs.
    // ------------------------------------------------------------------
    const store = useConfigStore.getState();

    store.setCrossPanelMerge(false);
    assert.equal(useConfigStore.getState().crossPanelMerge, false);
    assert.equal(
      useConfigStore.getState().rulesSettings.crossPanelMerge,
      false,
      "setCrossPanelMerge must update rulesSettings (the engine reads rulesSettings)"
    );

    store.setCreateGroupTabs(false);
    assert.equal(useConfigStore.getState().createGroupTabs, false);
    assert.equal(
      useConfigStore.getState().rulesSettings.createGroupTabs,
      false,
      "setCreateGroupTabs must update rulesSettings"
    );

    store.setRulesSettings({ crossPanelMerge: true, createGroupTabs: true });
    assert.equal(useConfigStore.getState().crossPanelMerge, true);
    assert.equal(useConfigStore.getState().createGroupTabs, true);

    // Direct setState (undo store, legacy callers) keeps both copies in sync.
    useConfigStore.setState({
      rulesSettings: {
        ...useConfigStore.getState().rulesSettings,
        crossPanelMerge: false,
        createGroupTabs: false,
      },
    });
    assert.equal(useConfigStore.getState().crossPanelMerge, false);
    assert.equal(useConfigStore.getState().createGroupTabs, false);

    // Rule application and diff both read the nested canonical value.
    const githubTabs = [
      makeTab("g1", "https://github.com/a"),
      makeTab("g2", "https://github.com/b"),
    ];
    const ruleSettings = {
      ...rulesWithFlags({ crossPanelMerge: false, createGroupTabs: false }),
      rules: [makeRule("gh")],
    };
    const applied = applyRulesToTreeNodes(buildTabTree(githubTabs), ruleSettings);
    const appliedHeader = applied.newNodes.find((n) => String(n.id).startsWith("cat_rule_"));
    assert.ok(appliedHeader, "createGroupTabs=false produces a virtual category header");
    assert.equal(appliedHeader?.isGroup, false);

    const diff = computeSnapshotDiff(
      makeSnapshot(githubTabs),
      { enableDedup: false, enableRules: true, enableAICategorize: false, scope: "all" },
      ruleSettings
    );
    const diffHeader = diff.newSnapshot.windows["1"].tabs.find(
      (t) => String(t.id).startsWith("cat_rule_") || String(t.id).startsWith("group_rule_")
    );
    assert.equal(diffHeader?.isGroup, false, "diff applies the same createGroupTabs value as the rule engine");

    // Config import normalizes top-level + nested flags to the same value.
    const source = useConfigStore.getState() as ConfigBackupSource;
    const rulesOnlyImport = applyConfigSections(source, {
      rules: rulesWithFlags({ crossPanelMerge: false, createGroupTabs: false }),
    });
    assert.equal(rulesOnlyImport.patch.crossPanelMerge, false);
    assert.equal(rulesOnlyImport.patch.createGroupTabs, false);
    assert.equal(rulesOnlyImport.patch.rulesSettings?.crossPanelMerge, false);
    assert.equal(rulesOnlyImport.patch.rulesSettings?.createGroupTabs, false);

    const conflictingImport = applyConfigSections(source, {
      rules: rulesWithFlags({ crossPanelMerge: false, createGroupTabs: false }),
      process: {
        exemptPinned: true,
        exemptInternalPages: true,
        preserveSubtrees: true,
        cascadeSelectChildren: true,
        crossPanelMerge: true,
        createGroupTabs: true,
      },
    });
    assert.equal(
      conflictingImport.patch.crossPanelMerge,
      conflictingImport.patch.rulesSettings?.crossPanelMerge,
      "rules and process sections in one file cannot leave two contradictory answers"
    );
    assert.equal(conflictingImport.patch.createGroupTabs, conflictingImport.patch.rulesSettings?.createGroupTabs);

    // Export reads the canonical rulesSettings value even if a legacy top-level copy disagrees.
    const legacySource: ConfigBackupSource = {
      ...source,
      crossPanelMerge: true,
      createGroupTabs: true,
      rulesSettings: rulesWithFlags({ crossPanelMerge: false, createGroupTabs: false }),
    };
    const exported = extractConfigSections(legacySource);
    assert.equal(exported.process.crossPanelMerge, false);
    assert.equal(exported.process.createGroupTabs, false);
    assert.equal(exported.rules.crossPanelMerge, false);
    assert.equal(exported.rules.createGroupTabs, false);

    // Full import through the backup action leaves store copies consistent.
    useConfigStore.setState({
      rulesSettings: rulesWithFlags({ crossPanelMerge: true, createGroupTabs: true }),
      crossPanelMerge: true,
      createGroupTabs: true,
    });
    const envelope: ConfigBackupEnvelope = buildConfigData(useConfigStore.getState() as ConfigBackupSource);
    envelope.sections = {
      rules: {
        ...rulesWithFlags({ crossPanelMerge: false, createGroupTabs: false }),
        rules: [makeRule("imported")],
      },
    };
    const importResult = applyImportedConfig(envelope);
    assert.equal(importResult.ok, true);
    assert.equal(useConfigStore.getState().rulesSettings.crossPanelMerge, false);
    assert.equal(useConfigStore.getState().rulesSettings.createGroupTabs, false);
    assert.equal(useConfigStore.getState().crossPanelMerge, false);
    assert.equal(useConfigStore.getState().createGroupTabs, false);

    // ------------------------------------------------------------------
    // COR(27): imported custom exempt domains apply immediately.
    // ------------------------------------------------------------------
    const exemptRule = makeRule("exempt-domain", { matchDomain: "exempt.test" });
    const exemptTabs = [
      makeTab("e1", "https://exempt.test/one"),
      makeTab("e2", "https://sub.exempt.test/two"),
    ];
    assert.equal(
      previewRulesOnTabs(exemptTabs, [exemptRule]).get("exempt-domain")?.potentialHits,
      2,
      "precondition: tabs are eligible before import"
    );

    const uiEnvelope: ConfigBackupEnvelope = buildConfigData(
      useConfigStore.getState() as ConfigBackupSource
    );
    uiEnvelope.sections = {
      ui: {
        ...(uiEnvelope.sections.ui as ConfigBackupSource["uiSettings"]),
        customExemptPatterns: ["exempt.test"],
      },
    };
    const uiImport = applyImportedConfig(uiEnvelope);
    assert.equal(uiImport.ok, true);
    assert.equal(isExemptUrl("https://exempt.test/one", false), true, "imported exempt domain applies immediately");
    assert.equal(isExemptUrl("https://sub.exempt.test/two", false), true, "subdomains match immediately");
    assert.equal(isTabEligibleForRules(exemptTabs[0]), false, "rule eligibility sees the imported exemption");
    assert.equal(
      previewRulesOnTabs(exemptTabs, [exemptRule]).get("exempt-domain")?.potentialHits,
      0,
      "rule preview excludes imported exempt tabs without a reload"
    );
    const exemptDiff = computeSnapshotDiff(
      makeSnapshot(exemptTabs),
      { enableDedup: false, enableRules: true, enableAICategorize: false, scope: "all" },
      { ...rulesWithFlags(), rules: [exemptRule] }
    );
    assert.equal(exemptDiff.totalGroupsCreated, 0, "diff treats imported exempt tabs as exempt");

    // Direct store writes (legacy import path) also update the shared cache.
    useConfigStore.setState({
      uiSettings: {
        ...useConfigStore.getState().uiSettings,
        customExemptPatterns: ["direct.test"],
      },
    });
    assert.equal(isExemptUrl("https://direct.test/x", false), true);
    assert.equal(isExemptUrl("https://exempt.test/one", false), false, "cache replaces the previous pattern list");

    // ------------------------------------------------------------------
    // PFM(4): debounced persistence and debounced draft commits.
    // ------------------------------------------------------------------
    const writes: Array<{ name: string; value: string }> = [];
    const backing = {
      getItem: (_name: string) => null,
      setItem: (name: string, value: string) => {
        writes.push({ name, value });
      },
      removeItem: (_name: string) => {},
    };
    const storage = createDebouncedPersistStorage<{ count: number }>(() => backing, 25);
    storage.setItem("cfg", { state: { count: 1 }, version: 0 });
    storage.setItem("cfg", { state: { count: 2 }, version: 0 });
    storage.setItem("cfg", { state: { count: 3 }, version: 0 });
    assert.equal(writes.length, 0, "rapid store updates do not write synchronously");
    await delay(60);
    assert.equal(writes.length, 1, "debounced persistence coalesces rapid updates into one write");
    assert.deepEqual(JSON.parse(writes[0].value), { state: { count: 3 }, version: 0 });

    storage.setItem("cfg", { state: { count: 4 }, version: 0 });
    storage.removeItem("cfg");
    await delay(60);
    assert.equal(writes.length, 1, "removeItem cancels a pending debounced write");

    storage.setItem("cfg", { state: { count: 5 }, version: 0 });
    storage.flush();
    assert.equal(writes.length, 2, "flush writes the pending value immediately");
    assert.deepEqual(JSON.parse(writes[1].value).state, { count: 5 });

    const reader = createDebouncedPersistStorage<{ count: number }>(
      () => ({ getItem: () => writes[1].value, setItem: () => {}, removeItem: () => {} }),
      25
    );
    assert.deepEqual(reader.getItem("cfg"), { state: { count: 5 }, version: 0 });

    const commits: string[] = [];
    const committer = createDebouncedCommitter<string>((value) => commits.push(value), 25);
    committer.schedule("a");
    committer.schedule("ab");
    committer.schedule("abc");
    assert.deepEqual(commits, [], "draft edits do not commit on every keystroke");
    await delay(60);
    assert.deepEqual(commits, ["abc"], "debounced commit delivers only the latest draft");

    committer.schedule("x");
    committer.flush();
    assert.deepEqual(commits, ["abc", "x"], "flush commits the pending draft immediately (blur)");
    await delay(40);
    assert.deepEqual(commits, ["abc", "x"], "flush cancels the pending timer");

    committer.schedule("y");
    committer.cancel();
    await delay(40);
    assert.deepEqual(commits, ["abc", "x"], "cancel drops a pending draft");
    committer.flush();
    assert.deepEqual(commits, ["abc", "x"], "flush without a pending draft is a no-op");
  } finally {
    useConfigStore.setState({
      rulesSettings: original.rulesSettings,
      crossPanelMerge: original.crossPanelMerge,
      createGroupTabs: original.createGroupTabs,
      uiSettings: original.uiSettings,
      exemptPinned: original.exemptPinned,
      exemptInternalPages: original.exemptInternalPages,
      preserveSubtrees: original.preserveSubtrees,
      cascadeSelectChildren: original.cascadeSelectChildren,
    });
    useConfigStore.getState().applyConfigPatch({
      uiSettings: { ...original.uiSettings, customExemptPatterns: originalExemptPatterns },
    });
    useRulesUndoStore.setState({ entry: originalUndo });
  }

  console.log("Config store single-source flags, exempt import cache and debounce tests passed.");
  return true;
}
