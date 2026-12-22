import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CLOSE_LABEL,
  computeFocusTrapIndex,
  resolveCloseTriggerLabel,
  shouldHandleRowKeyActivation,
} from "../src/utils/a11y";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function countMatches(source: string, pattern: RegExp): number {
  return (source.match(pattern) || []).length;
}

export function runA11yTests(): boolean {
  console.log("▶ Running Accessibility (ticket 09) Tests...");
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
  /* Pure helpers                                                        */
  /* ------------------------------------------------------------------ */

  check(() => {
    assert.equal(DEFAULT_CLOSE_LABEL, "关闭");
    assert.equal(resolveCloseTriggerLabel(undefined), "关闭");
    assert.equal(resolveCloseTriggerLabel(null), "关闭");
    assert.equal(resolveCloseTriggerLabel(""), "关闭");
    assert.equal(resolveCloseTriggerLabel("   "), "关闭");
    assert.equal(resolveCloseTriggerLabel("关闭导入"), "关闭导入");
    assert.equal(resolveCloseTriggerLabel("  关闭导出  "), "关闭导出");
  }, "close trigger label defaults to 关闭 and keeps caller overrides");

  check(() => {
    // Forward tab wraps from the last focusable back to the first.
    assert.equal(computeFocusTrapIndex(2, 3, false), 0);
    // Backward tab wraps from the first focusable to the last.
    assert.equal(computeFocusTrapIndex(0, 3, true), 2);
    // Normal steps inside the trap stay linear.
    assert.equal(computeFocusTrapIndex(0, 3, false), 1);
    assert.equal(computeFocusTrapIndex(2, 3, true), 1);
    // Unknown active element enters at the appropriate edge.
    assert.equal(computeFocusTrapIndex(-1, 3, false), 0);
    assert.equal(computeFocusTrapIndex(-1, 3, true), 2);
    // Empty trap has no target.
    assert.equal(computeFocusTrapIndex(-1, 0, false), -1);
    assert.equal(computeFocusTrapIndex(0, 0, true), -1);
  }, "focus trap index wraps Tab and Shift+Tab inside the drawer");

  check(() => {
    const row = { tagName: "DIV" };
    const innerButton = { tagName: "BUTTON" };
    assert.equal(shouldHandleRowKeyActivation({ key: "Enter", target: row, currentTarget: row }), true);
    assert.equal(shouldHandleRowKeyActivation({ key: " ", target: row, currentTarget: row }), true);
    assert.equal(shouldHandleRowKeyActivation({ key: "Escape", target: row, currentTarget: row }), false);
    // Key events originating from nested controls must not be hijacked by the row.
    assert.equal(shouldHandleRowKeyActivation({ key: "Enter", target: innerButton, currentTarget: row }), false);
    assert.equal(shouldHandleRowKeyActivation({ key: " ", target: innerButton, currentTarget: row }), false);
  }, "row activation helper ignores keys from nested interactive controls");

  /* ------------------------------------------------------------------ */
  /* Source guards: dialog close triggers + icon tool buttons            */
  /* ------------------------------------------------------------------ */

  check(() => {
    const dialogSource = readSource("src/components/ui/dialog.tsx");
    assert.match(dialogSource, /resolveCloseTriggerLabel\(/, "dialog.tsx should resolve the close trigger label");
    assert.match(
      dialogSource,
      /CloseTrigger:\s*React\.forwardRef/,
      "Dialog.CloseTrigger should be wrapped to inject a default accessible name"
    );
    assert.doesNotMatch(
      dialogSource,
      /CloseTrigger:\s*ArkDialog\.CloseTrigger/,
      "Dialog.CloseTrigger must not forward Ark's unnamed trigger directly"
    );
  }, "Dialog.CloseTrigger injects a default 关闭 accessible name and accepts overrides");

  check(() => {
    const feedback = readSource("src/components/ui/FeedbackHost.tsx");
    assert.match(feedback, /aria-label="关闭"/, "FeedbackHost confirm dialog close button should be named 关闭");
  }, "confirm dialog close button has an accessible name");

  check(() => {
    const batchBar = readSource("src/components/editor/BatchBar.tsx");
    assert.match(batchBar, /aria-label="取消选择"/, "BatchBar cancel-selection button should be named 取消选择");
    const searchFilter = readSource("src/components/editor/SearchFilter.tsx");
    assert.match(searchFilter, /aria-label="工作台设置"/, "SearchFilter settings gear should be named 工作台设置");
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    assert.match(aiPage, /aria-label="撤销"/, "AIPage undo button should be named 撤销");
  }, "icon tool buttons (cancel selection, workbench settings, undo) expose accessible names");

  check(() => {
    const batchBar = readSource("src/components/editor/BatchBar.tsx");
    const cancelBlock = batchBar.slice(batchBar.indexOf('aria-label="取消选择"'), batchBar.indexOf('aria-label="取消选择"') + 260);
    assert.match(cancelBlock, /aria-hidden="true"/, "BatchBar cancel X icon should be hidden from screen readers");
    const searchFilter = readSource("src/components/editor/SearchFilter.tsx");
    const gearBlock = searchFilter.slice(searchFilter.indexOf('aria-label="工作台设置"'), searchFilter.indexOf('aria-label="工作台设置"') + 260);
    assert.match(gearBlock, /aria-hidden="true"/, "SearchFilter settings icon should be hidden from screen readers");
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    const undoBlock = aiPage.slice(aiPage.indexOf('aria-label="撤销"'), aiPage.indexOf('aria-label="撤销"') + 420);
    assert.match(undoBlock, /aria-hidden="true"/, "AIPage undo icon should be hidden from screen readers");
  }, "decorative icons inside named icon buttons are aria-hidden");

  /* ------------------------------------------------------------------ */
  /* Source guards: mobile sidebar drawer                                */
  /* ------------------------------------------------------------------ */

  check(() => {
    const sidebar = readSource("src/components/layout/AppSidebar.tsx");
    assert.match(sidebar, /role=\{isMobile \? "dialog" : undefined\}/, "mobile drawer should expose role=dialog");
    assert.match(sidebar, /aria-modal=\{isMobile \? true : undefined\}/, "mobile drawer should be aria-modal");
    assert.match(sidebar, /aria-label=\{isMobile \? "导航" : undefined\}/, "mobile drawer should have a dialog name");
    assert.match(sidebar, /getFocusableElements\(/, "drawer should move initial focus into itself");
    assert.match(sidebar, /trapFocusKeyDown\(/, "drawer should trap Tab inside itself");
    assert.match(sidebar, /document\.body\.style\.overflow = "hidden"/, "drawer should lock body scroll");
    assert.match(sidebar, /aria-hidden="true"/, "drawer backdrop should be hidden from assistive tech");
    assert.match(sidebar, /\.focus\(\)/, "drawer should return focus on close");
  }, "mobile sidebar drawer has dialog semantics, focus trap, scroll lock, and focus restore");

  /* ------------------------------------------------------------------ */
  /* Source guards: keyboard-triggerable core controls                   */
  /* ------------------------------------------------------------------ */

  check(() => {
    const overview = readSource("src/components/layout/OverviewHopup.tsx");
    const donutStart = overview.indexOf("<circle");
    const segment = overview.slice(overview.indexOf("analytics.containerRows.map((c) =>", donutStart));
    assert.match(segment, /role="button"/, "donut segments should expose button role");
    assert.match(segment, /tabIndex=\{0\}/, "donut segments should be focusable");
    assert.match(segment, /aria-label=/, "donut segments should have an accessible name");
    assert.match(segment, /onKeyDown=/, "donut segments should be keyboard triggerable");
    assert.match(segment, /shouldHandleRowKeyActivation/, "donut segments should reuse the activation helper");
  }, "overview donut segments are keyboard-triggerable buttons");

  check(() => {
    const rules = readSource("src/components/rules/RulesPage.tsx");
    assert.match(rules, /<SwitchRow/, "rule grid card should use an explicit switch control for enable/disable");
    assert.match(rules, /ariaLabel=\{`启用规则/, "rule grid switch should be named per rule");
    assert.match(rules, /data-rule-grid-handle=/, "rule grid drag handle should be a focusable control");
    const handleStart = rules.indexOf("data-rule-grid-handle=");
    const handleBlock = rules.slice(handleStart - 200, handleStart + 1200);
    assert.match(handleBlock, /<button/, "rule grid drag handle should be a button");
    assert.match(handleBlock, /ArrowUp/, "rule grid drag handle should support ArrowUp");
    assert.match(handleBlock, /ArrowDown/, "rule grid drag handle should support ArrowDown");
    assert.doesNotMatch(rules, /onClick=\{\(\) => onToggle\(rule\.id\)\}/, "rule grid card itself must not toggle on click");
  }, "rule grid cards use an explicit switch and keyboard-reorderable drag handle");

  check(() => {
    const modelDropdown = readSource("src/components/ai/AIModelDropdown.tsx");
    assert.match(modelDropdown, /aria-pressed=\{isSelected\}/, "model rows should expose selected state");
    assert.match(modelDropdown, /aria-pressed=\{isPinned\}/, "model pin buttons should expose pressed state");
    const aiPage = readSource("src/components/ai/AIPage.tsx");
    assert.match(aiPage, /aria-pressed=\{isActive\}/, "AI session rows should expose selected state");
    const mergeReport = readSource("src/components/ai/AIMergeReportModal.tsx");
    assert.match(mergeReport, /aria-expanded=\{isExpanded\}/, "merge report category headers should expose expanded state");
    const aidiff = readSource("src/components/ai/AIDiffModal.tsx");
    assert.match(aidiff, /aria-expanded=\{/, "AIDiff tree nodes should expose expanded state");
    assert.match(aidiff, /shouldHandleRowKeyActivation/, "AIDiff tree nodes should handle keyboard activation");
    const diffHopup = readSource("src/components/process/DiffHopupModal.tsx");
    assert.match(diffHopup, /aria-expanded=\{/, "DiffHopup tree nodes should expose expanded state");
    assert.match(diffHopup, /shouldHandleRowKeyActivation/, "DiffHopup tree nodes should handle keyboard activation");
    const micro = readSource("src/components/process/MicroClusterInspectorModal.tsx");
    assert.match(micro, /aria-expanded=\{isEditingThis \? undefined : isExpanded\}/, "micro-cluster rows should expose expanded state");
    assert.match(micro, /shouldHandleRowKeyActivation/, "micro-cluster rows should handle keyboard activation");
    const settings = readSource("src/components/settings/SettingsPage.tsx");
    assert.match(settings, /aria-pressed=\{isSelected\}/, "theme family cards should expose selected state");
    const themeCard = settings.slice(settings.indexOf("THEME_FAMILIES.map"), settings.indexOf("THEME_FAMILIES.map") + 4000);
    assert.match(themeCard, /<button/, "theme family cards should be buttons");
  }, "core rows/cards expose button, expanded, and selected state with keyboard handlers");

  console.log(`Accessibility Tests Completed: ${passed} passed, ${failed} failed.\n`);
  return failed === 0;
}
