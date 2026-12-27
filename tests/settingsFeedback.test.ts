import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  classifyModelFetchEndpoint,
  createLatestRequestGate,
} from "../src/utils/providerModelFetch";
import { resolveListboxKeyAction } from "../src/utils/listbox";
import { getToastAriaProps } from "../src/utils/feedbackA11y";
import { CLEAR_CACHE_CONFIRM_MESSAGE } from "../src/constants/settingsDialogs";
import { useConfigStore } from "../src/store/useConfigStore";
import { getOrderedModelsForSlot } from "../src/services/aiService";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

export function runSettingsFeedbackTests(): boolean {
  console.log("▶ Running Settings / Providers / Feedback UI (ticket 18) Tests...");
  let passed = 0;
  let failed = 0;

  function check(fn: () => void, desc: string) {
    try {
      fn();
      console.log(`  ✅ PASS: ${desc}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${desc}`);
      console.error(`     ${(err as Error).message}`);
      failed++;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Pure helpers: provider model fetch gating                           */
  /* ------------------------------------------------------------------ */

  check(() => {
    const official = classifyModelFetchEndpoint("https://api.openai.com/v1", "sk-test");
    assert.equal(official.allowed, true);
    assert.equal(official.requiresConfirmation, false);
    assert.equal(official.isOfficial, true);
    assert.equal(official.isLocal, false);

    const deepseek = classifyModelFetchEndpoint("https://api.deepseek.com/v1", "sk-test");
    assert.equal(deepseek.allowed, true);
    assert.equal(deepseek.requiresConfirmation, false);
    assert.equal(deepseek.isOfficial, true);

    const anthropic = classifyModelFetchEndpoint("https://api.anthropic.com/v1", "sk-ant-test");
    assert.equal(anthropic.allowed, true);
    assert.equal(anthropic.requiresConfirmation, false);

    const gemini = classifyModelFetchEndpoint(
      "https://generativelanguage.googleapis.com/v1beta",
      "gm-test"
    );
    assert.equal(gemini.allowed, true);
    assert.equal(gemini.requiresConfirmation, false);
  }, "official provider endpoints may auto-fetch models");

  check(() => {
    const localhost = classifyModelFetchEndpoint("http://localhost:11434/v1", "");
    assert.equal(localhost.allowed, true);
    assert.equal(localhost.requiresConfirmation, false);
    assert.equal(localhost.isLocal, true);

    const loopback = classifyModelFetchEndpoint("http://127.0.0.1:11434/v1", "");
    assert.equal(loopback.allowed, true);
    assert.equal(loopback.requiresConfirmation, false);
    assert.equal(loopback.isLocal, true);

    const ipv6 = classifyModelFetchEndpoint("http://[::1]:11434/v1", "");
    assert.equal(ipv6.allowed, true);
    assert.equal(ipv6.isLocal, true);
  }, "local provider endpoints may auto-fetch without an API key");

  check(() => {
    const custom = classifyModelFetchEndpoint("https://llm.example.test/v1", "sk-secret");
    assert.equal(custom.allowed, true);
    assert.equal(custom.requiresConfirmation, true, "non-official https endpoint must ask before sending the key");
    assert.equal(custom.isOfficial, false);
    assert.equal(custom.host, "llm.example.test");

    const spoofed = classifyModelFetchEndpoint("https://api.openai.com.evil.test/v1", "sk-secret");
    assert.equal(spoofed.allowed, true);
    assert.equal(spoofed.requiresConfirmation, true, "lookalike hosts are not treated as official");
    assert.equal(spoofed.isOfficial, false);
  }, "non-official https endpoints require explicit confirmation");

  check(() => {
    const plainHttp = classifyModelFetchEndpoint("http://llm.example.test/v1", "sk-secret");
    assert.equal(plainHttp.allowed, false, "non-local plain HTTP must be refused");
    assert.match(plainHttp.reason || "", /HTTPS/i);

    const officialHttp = classifyModelFetchEndpoint("http://api.openai.com/v1", "sk-secret");
    assert.equal(officialHttp.allowed, false, "official domains still require HTTPS");

    const noKey = classifyModelFetchEndpoint("https://llm.example.test/v1", "   ");
    assert.equal(noKey.allowed, false, "remote endpoints need an API key");
    assert.ok(noKey.reason);

    const invalid = classifyModelFetchEndpoint("not a url", "sk-secret");
    assert.equal(invalid.allowed, false);

    const script = classifyModelFetchEndpoint("javascript:alert(1)", "sk-secret");
    assert.equal(script.allowed, false);

    const ftp = classifyModelFetchEndpoint("ftp://llm.example.test/v1", "sk-secret");
    assert.equal(ftp.allowed, false);
  }, "non-official plain HTTP, missing key, and non-http(s) URLs are refused");

  check(() => {
    const gate = createLatestRequestGate();
    const first = gate.begin();
    assert.equal(gate.isLatest(first), true);
    const second = gate.begin();
    assert.equal(gate.isLatest(first), false, "older request is stale once a newer request starts");
    assert.equal(gate.isLatest(second), true, "newest request is accepted");
    gate.invalidate();
    assert.equal(gate.isLatest(second), false, "invalidate drops the in-flight request (unmount / input change)");
    const third = gate.begin();
    assert.equal(gate.isLatest(third), true);
  }, "latest-request gate only accepts the most recent request result");

  /* ------------------------------------------------------------------ */
  /* Pure helpers: listbox keyboard navigation                           */
  /* ------------------------------------------------------------------ */

  check(() => {
    assert.deepEqual(
      resolveListboxKeyAction("ArrowDown", { isOpen: false, count: 3, activeIndex: -1 }),
      { type: "open", index: 0 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowUp", { isOpen: false, count: 3, activeIndex: -1 }),
      { type: "open", index: 2 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowDown", { isOpen: true, count: 3, activeIndex: -1 }),
      { type: "move", index: 0 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowDown", { isOpen: true, count: 3, activeIndex: 0 }),
      { type: "move", index: 1 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowDown", { isOpen: true, count: 3, activeIndex: 2 }),
      { type: "move", index: 0 },
      "ArrowDown wraps to the first option"
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowUp", { isOpen: true, count: 3, activeIndex: 0 }),
      { type: "move", index: 2 },
      "ArrowUp wraps to the last option"
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowUp", { isOpen: true, count: 3, activeIndex: 2 }),
      { type: "move", index: 1 }
    );
  }, "listbox arrow keys open and move the active option with wrap-around");

  check(() => {
    assert.deepEqual(
      resolveListboxKeyAction("Enter", { isOpen: true, count: 3, activeIndex: 1 }),
      { type: "select", index: 1 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("Enter", { isOpen: true, count: 3, activeIndex: -1 }),
      { type: "none" },
      "Enter without an active option does nothing"
    );
    assert.deepEqual(
      resolveListboxKeyAction("Enter", { isOpen: false, count: 3, activeIndex: 1 }),
      { type: "none" }
    );
    assert.deepEqual(
      resolveListboxKeyAction("Escape", { isOpen: true, count: 3, activeIndex: 1 }),
      { type: "close" }
    );
    assert.deepEqual(
      resolveListboxKeyAction("Escape", { isOpen: false, count: 3, activeIndex: -1 }),
      { type: "none" }
    );
    assert.deepEqual(
      resolveListboxKeyAction("ArrowDown", { isOpen: true, count: 0, activeIndex: -1 }),
      { type: "none" },
      "empty lists ignore navigation keys"
    );
    assert.deepEqual(
      resolveListboxKeyAction("Home", { isOpen: true, count: 4, activeIndex: 2 }),
      { type: "move", index: 0 }
    );
    assert.deepEqual(
      resolveListboxKeyAction("End", { isOpen: true, count: 4, activeIndex: 2 }),
      { type: "move", index: 3 }
    );
  }, "listbox Enter selects, Escape closes, and empty lists ignore navigation");

  /* ------------------------------------------------------------------ */
  /* Pure helpers: feedback aria semantics + clear-cache copy            */
  /* ------------------------------------------------------------------ */

  check(() => {
    assert.deepEqual(getToastAriaProps("error"), {
      role: "alert",
      "aria-live": "assertive",
      "aria-atomic": "true",
    });
    for (const type of ["info", "success", "warning"] as const) {
      assert.deepEqual(getToastAriaProps(type), {
        role: "status",
        "aria-live": "polite",
        "aria-atomic": "true",
      });
    }
  }, "toasts expose status/polite except errors which expose alert/assertive");

  check(() => {
    for (const phrase of ["快照", "AI 标签", "AI 对话历史", "分析报告", "撤销", "重做", "规则配置", "API 密钥"]) {
      assert.ok(
        CLEAR_CACHE_CONFIRM_MESSAGE.includes(phrase),
        `clear-cache confirmation should mention ${phrase} (got: ${CLEAR_CACHE_CONFIRM_MESSAGE})`
      );
    }
    assert.doesNotMatch(CLEAR_CACHE_CONFIRM_MESSAGE, /Cookie/i, "clear-cache copy must not claim to clear Cookie cache");
  }, "clear-cache confirmation accurately lists every cleared item and drops the Cookie wording");

  /* ------------------------------------------------------------------ */
  /* Provider model list derives from the active provider                */
  /* ------------------------------------------------------------------ */

  check(() => {
    const originalConfig = useConfigStore.getState().aiConfig;
    const originalDropdown = useConfigStore.getState().aiDropdownSettings;
    try {
      useConfigStore.setState({
        aiConfig: {
          ...originalConfig,
          provider: "custom_old",
          type: "openai",
          baseURL: "https://old.example.test/v1",
          apiKey: "old-key",
          model: "old-model",
          customProviders: [
            { id: "custom_old", name: "Old", type: "openai", baseUrl: "https://old.example.test/v1", model: "old-model" },
          ],
          cachedModels: { custom_old: ["old-model", "old-model-2"] },
          models: {},
          pinnedModels: {},
        },
        aiDropdownSettings: { visibleProviders: ["custom_old"], maxDropdownModels: 8 },
      });

      const newId = useConfigStore.getState().addCustomProvider(
        { name: "New", type: "openai", baseUrl: "https://new.example.test/v1", model: "new-model" },
        "new-key",
        ["new-model", "new-model-2"]
      );

      let models = getOrderedModelsForSlot(useConfigStore.getState().aiConfig);
      assert.ok(models.includes("new-model-2"), "new provider cached models are visible");
      assert.ok(!models.includes("old-model"), "previous provider models must not leak into the new provider list");
      assert.ok(!models.includes("old-model-2"), "previous provider cached models must not leak");

      useConfigStore.getState().deleteCustomProvider(newId);
      models = getOrderedModelsForSlot(useConfigStore.getState().aiConfig);
      assert.ok(models.includes("old-model"), "deleting the active provider falls back to the remaining provider");
      assert.ok(!models.includes("new-model"), "deleted provider models disappear from the active list");
    } finally {
      useConfigStore.setState({ aiConfig: originalConfig, aiDropdownSettings: originalDropdown });
    }
  }, "provider model list follows add/delete provider transitions without stale models");

  /* ------------------------------------------------------------------ */
  /* Source guards: components use the gated helpers / accessible markup */
  /* ------------------------------------------------------------------ */

  check(() => {
    const addProvider = readSource("src/components/ai/AddProviderModal.tsx");
    const combobox = readSource("src/components/ui/combobox.tsx");
    assert.match(addProvider, /classifyModelFetchEndpoint\(/, "AddProviderForm should classify endpoints before fetching models");
    assert.match(addProvider, /createLatestRequestGate\(/, "AddProviderForm should ignore stale model fetch results");
    assert.match(addProvider, /confirmAction\(/, "non-official endpoints should ask for confirmation before sending the API key");
    assert.match(addProvider, /<EditableCombobox\b/, "add-provider model dropdown should reuse EditableCombobox");
    assert.match(combobox, /resolveListboxKeyAction\(/, "EditableCombobox should handle keyboard navigation");
    assert.match(addProvider, /role="combobox"/, "add-provider model input should expose combobox role");
    assert.match(combobox, /role="listbox"/, "EditableCombobox dropdown should expose listbox role");
    assert.match(combobox, /role="option"/, "EditableCombobox items should expose option role");
    assert.match(addProvider, /aria-expanded=/, "add-provider model combobox should expose aria-expanded");
    assert.match(addProvider, /htmlFor="add-provider-name"/, "provider name label should be associated with its input");
    assert.match(addProvider, /htmlFor="add-provider-base-url"/, "base URL label should be associated with its input");
    assert.match(addProvider, /htmlFor="add-provider-api-key"/, "API key label should be associated with its input");
    assert.match(addProvider, /htmlFor="add-provider-model"/, "model label should be associated with its input");
    assert.match(addProvider, /aria-pressed=\{name === p\.name\}/, "quick provider template buttons should expose pressed state");
    assert.match(addProvider, /aria-pressed=\{type === p\}/, "protocol toggle buttons should expose pressed state");
  }, "AddProviderForm gates key-bearing fetches, guards races, and exposes accessible form/dropdown names");

  check(() => {
    const settings = readSource("src/components/settings/SettingsPage.tsx");
    assert.doesNotMatch(settings, /const \[availableModels, setAvailableModels\]/, "SettingsPage must not keep stale availableModels state");
    assert.match(settings, /getOrderedModelsForSlot\(aiConfig\)/, "settings model dropdown should derive models from the current aiConfig");
    assert.match(settings, /role="combobox"/, "settings model input should expose combobox role");
    assert.match(settings, /<EditableCombobox\b/, "settings model combobox should reuse EditableCombobox");
    assert.match(readSource("src/components/ui/combobox.tsx"), /resolveListboxKeyAction\(/, "EditableCombobox should handle keyboard navigation");
    assert.match(settings, /htmlFor="settings-api-base-url"/, "API Base URL label should be associated with its input");
    assert.match(settings, /htmlFor="settings-model-name"/, "model label should be associated with its input");
    assert.match(settings, /htmlFor="settings-api-key"/, "API key label should be associated with its input");
    assert.match(settings, /importInputRef\.current\?\.click\(\)/, "import config/rules should be a keyboard-triggerable button");
    assert.doesNotMatch(settings, /<label[\s\S]{0,600}?type="file"/, "import control must not be a label wrapping a hidden file input");
    assert.match(settings, /CLEAR_CACHE_CONFIRM_MESSAGE/, "clear-cache confirmation should use the accurate shared copy");
  }, "SettingsPage derives provider models, wires combobox/labels/import button, and uses accurate clear-cache copy");

  check(() => {
    const feedback = readSource("src/components/ui/FeedbackHost.tsx");
    assert.match(feedback, /getToastAriaProps\(/, "toasts should apply status/alert aria semantics");
    assert.match(feedback, /(?:Dialog|AlertDialog)\.Description/, "confirm dialog body should be bound as the dialog description");
  }, "FeedbackHost exposes live toast semantics and a described confirm dialog");

  check(() => {
    const sidebar = readSource("src/components/layout/AppSidebar.tsx");
    assert.match(sidebar, /data-session-row=/, "session rows should be identifiable as a non-button container");
    const sessionBlock = sidebar.slice(
      sidebar.indexOf("aiChatSessions.map((session) =>"),
      sidebar.indexOf("</nav>", sidebar.indexOf("aiChatSessions.map((session) =>"))
    );
    assert.ok(sessionBlock.length > 0, "session row block should exist");
    assert.doesNotMatch(sessionBlock, /<Button[^>]*className="[^"]*\bsr-sidebar-subitem\b/, "session row title should be a native button inside a non-button row container");
    assert.match(sessionBlock, /<button[^>]*className="[^"]*\bsr-sidebar-subitem\b/, "session row title button should carry the subitem styling");
    assert.match(sessionBlock, /aria-pressed=\{isActive\}/, "session row title should keep aria-pressed state");
    assert.doesNotMatch(sessionBlock, /<Button[^>]*>[\s\S]{0,400}?<Input/, "edit input must not be nested inside a Button");
  }, "sidebar session rows avoid nested interactive controls");

  check(() => {
    const collapsible = readSource("src/components/ui/collapsible.tsx");
    assert.match(collapsible, /overflow/, "collapsible content should release overflow after expanding so dropdowns are not clipped");
    assert.match(collapsible, /onTransitionEnd|setTimeout/, "collapsible content should switch overflow after the expand transition");
  }, "collapsible content stops clipping dropdowns once expanded");

  console.log(`Settings / Providers / Feedback Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
