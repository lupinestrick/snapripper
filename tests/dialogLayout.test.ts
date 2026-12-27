import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CLASSIC_DIALOG_LAYOUT,
  resolveDialogStyleMode,
} from "../src/constants/dialogLayout";
import { DEFAULT_UI_SETTINGS } from "../src/store/useConfigStore";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function countMatches(source: string, pattern: RegExp): number {
  return (source.match(pattern) || []).length;
}

export function runDialogLayoutTests(): boolean {
  console.log("▶ Running Dialog Layout (Confirm & Small Modals) Tests...");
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

  // UI(1): default dialog style is the drawer; unknown modes fall back to drawer.
  check(() => {
    assert.equal(DEFAULT_UI_SETTINGS.dialogStyleMode, "drawer", "default dialog style should be drawer");
    assert.equal(resolveDialogStyleMode(undefined), "drawer");
    assert.equal(resolveDialogStyleMode(null), "drawer");
    assert.equal(resolveDialogStyleMode("drawer"), "drawer");
    assert.equal(resolveDialogStyleMode("classic"), "classic");
    assert.equal(resolveDialogStyleMode("unexpected"), "drawer");
  }, "dialog style mode resolution keeps drawer as the default");

  // UI(1): classic opt-out attribute matches the CSS selector contract.
  check(() => {
    assert.equal(CLASSIC_DIALOG_LAYOUT["data-dialog-layout"], "classic");
  }, "classic dialog layout opt-out declares data-dialog-layout=classic");

  // UI(1): the unified confirm dialog and small centered modals opt out of drawer mode.
  check(() => {
    const files = [
      "src/components/ui/FeedbackHost.tsx",
      "src/components/rules/RuleImportModal.tsx",
      "src/components/rules/RuleEditorModal.tsx",
      "src/components/editor/WorkbenchFilterModal.tsx",
    ];
    for (const file of files) {
      const source = readSource(file);
      const positioners = countMatches(
        source,
        /<(?:Dialog\.Positioner|AlertDialog\.Content)\b/g
      );
      const optOuts = countMatches(source, /CLASSIC_DIALOG_LAYOUT/g);
      assert.ok(positioners > 0, `${file} should render at least one Dialog.Positioner or AlertDialog.Content`);
      assert.ok(
        optOuts >= positioners,
        `${file} has ${positioners} dialog(s) but only ${optOuts} classic layout opt-out(s)`
      );
    }
  }, "confirm dialog and small modals explicitly declare classic layout");

  // UI(1): page theme sync derives data-dialog-style through the shared resolver.
  check(() => {
    const source = readSource("src/app/page.tsx");
    assert.match(source, /resolveDialogStyleMode\(/, "page.tsx should use resolveDialogStyleMode");
    assert.match(source, /data-dialog-style/, "page.tsx should set data-dialog-style");
  }, "page shell writes data-dialog-style from the shared resolver");

  console.log(`Dialog Layout Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
