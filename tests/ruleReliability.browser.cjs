// Run with: npx --yes --package playwright -c "node tests/ruleReliability.browser.cjs"
// Uses a fresh, headless Chrome context and an isolated local test server. No real model calls.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const candidates = (process.env.PATH || "").split(path.delimiter).map(bin => path.join(path.dirname(bin), "playwright"));
const packageDir = candidates.find(dir => fs.existsSync(path.join(dir, "package.json")));
const { chromium } = packageDir ? require(packageDir) : require("playwright");
const key = "snapripper_config_storage_v9";
const rule = (id, domain = "github.com") => ({ id, name: id, enabled: true, scope: "all", matchDomain: domain, minThreshold: 2 });
const narrow = { ...rule("narrow"), matchDomain: undefined, matchMode: "all", conditions: [
  { id: "domain", field: "domain", operator: "equals", value: "github.com" },
  { id: "path", field: "urlPath", operator: "equals", value: "/docs" },
] };
const settings = JSON.parse(JSON.stringify({ rules: [narrow, rule("broad"), rule("shadow"), rule("zero", "absent.test")], defaultMinThreshold: 2, treatExistingGroupsAsUnit: true }));
const snapshot = { id: "rules-ui-test", time: 0, panels: { main: { id: "main", name: "Main" } }, windows: { "1": { tabs:
  ["docs", "issues", "repo", "other"].map((title, i) => ({ id: String(i + 1), title,
    url: i === 3 ? "https://other.test" : `https://github.com/${title}`, panelId: "main", parentId: -1 })) } } };
let app, server, browser;
let activePage;
const errors = [];
async function saved(page) { return page.evaluate(k => JSON.parse(localStorage.getItem(k)).state.rulesSettings, key); }
async function assertCount(page, count) {
  await page.waitForFunction(({ k, n }) => JSON.parse(localStorage.getItem(k)).state.rulesSettings.rules.length === n, { k: key, n: count });
}
async function importFile(page, name, data) {
  await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  const dialog = page.getByRole("dialog", { name: "校验并导入规则", exact: true });
  await dialog.waitFor();
  return dialog;
}
async function createPage(theme = "park-light", viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(({ settings, snapshot, key, theme }) => {
    localStorage.setItem(key, JSON.stringify({ state: { activePage: "rules", theme, rulesSettings: settings,
      aiConfig: { provider: "custom", type: "openai", baseURL: "https://example.test/v1", apiKey: "test-only", model: "test-model" },
      aiCallSettings: { preset: "custom", temperature: 0, timeoutSeconds: 30, maxHistoryTurns: 8, minIntervalSeconds: 0, dailyCallLimit: 100 },
      uiSettings: { rulesLayoutMode: "list", toastMode: "important", ruleAssistantOnlyNewHits: false } }, version: 0 }));
    localStorage.setItem("snapripper-snapshot-storage", JSON.stringify({ state: { rawSnapshot: snapshot, activeWindowId: "1", fileName: "test-only.json" }, version: 0 }));
  }, { settings, snapshot, key, theme });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://127.0.0.1:3107", { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "规则管理", exact: true }).waitFor();
  activePage = page;
  page.setDefaultTimeout(10000);
  return page;
}

async function main() {
  app = require("next")({ dev: true, dir: process.cwd(), hostname: "127.0.0.1", port: 3107, conf: { distDir: "dist/rules-option-a-ui" } });
  await app.prepare();
  server = http.createServer(app.getRequestHandler());
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(3107, "127.0.0.1", resolve); });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await createPage();
  await page.getByRole("button", { name: "规则管理设置", exact: true }).click();
  const settingsDialog = page.getByRole("dialog", { name: "规则管理设置", exact: true });
  await settingsDialog.getByRole("button", { name: "停用零匹配规则", exact: true }).click();
  let review = page.getByRole("dialog", { name: "确认停用零匹配规则", exact: true });
  await review.waitFor();
  assert.match(await review.innerText(), /保留 1 条/);
  assert.match(await review.innerText(), /zero/);
  assert.equal((await saved(page)).rules.find(r => r.id === "zero").enabled, true);
  await review.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await saved(page)).rules.find(r => r.id === "zero").enabled, true);
  await settingsDialog.getByRole("button", { name: "停用零匹配规则", exact: true }).click();
  await review.getByRole("button", { name: "确认停用", exact: true }).click();
  await page.waitForFunction(
    (k) => JSON.parse(localStorage.getItem(k)).state.rulesSettings.rules.find((r) => r.id === "zero")?.enabled === false,
    key
  );
  assert.equal((await saved(page)).rules.find(r => r.id === "zero").enabled, false);
  assert.equal((await saved(page)).rules.find(r => r.id === "shadow").enabled, true);
  await settingsDialog.getByRole("button", { name: "撤销规则操作", exact: true }).click();
  await page.waitForFunction(
    (k) => JSON.parse(localStorage.getItem(k)).state.rulesSettings.rules.find((r) => r.id === "zero")?.enabled === true,
    key
  );
  assert.deepEqual(await saved(page), settings);
  await settingsDialog.getByRole("button", { name: "按命中数排序", exact: true }).click();
  review = page.getByRole("dialog", { name: "确认调整规则优先级", exact: true });
  await review.waitFor();
  assert.match(await review.innerText(), /1 个普通非豁免标签/);
  assert.deepEqual((await saved(page)).rules.map(r => r.id), settings.rules.map(r => r.id));
  await review.getByRole("button", { name: "确认排序", exact: true }).click();
  await page.waitForFunction(
    (k) => JSON.parse(localStorage.getItem(k)).state.rulesSettings.rules[0]?.id === "broad",
    key
  );
  assert.equal((await saved(page)).rules[0].id, "broad");
  await settingsDialog.getByRole("button", { name: "撤销规则操作", exact: true }).click();
  await page.waitForFunction(
    (k) => JSON.parse(localStorage.getItem(k)).state.rulesSettings.rules[0]?.id === "narrow",
    key
  );
  await settingsDialog.getByRole("button", { name: "完成", exact: true }).click();
  console.log("PASS: batch confirmation, shadow protection, priority change count and undo");

  const invalid = { rules: [{ ...rule("bad"), matchDomain: undefined, conditions: [{ field: "url", operator: "regex", value: "[" }] }] };
  let dialog = await importFile(page, "invalid.json", invalid);
  assert.match(await dialog.getByRole("alert").innerText(), /正则表达式无效/);
  assert.equal(await dialog.getByRole("button", { name: "确认合并导入", exact: true }).isDisabled(), true);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual(await saved(page), settings);
  const incoming = { rules: [{ ...narrow, name: "do not overwrite" }, rule("imported", "other.test")], defaultMinThreshold: 3, treatExistingGroupsAsUnit: false };
  dialog = await importFile(page, "merge.json", incoming);
  assert.match(await dialog.innerText(), /跳过 1 条同 ID/);
  await dialog.getByRole("button", { name: "确认合并导入", exact: true }).click();
  await assertCount(page, 5);
  assert.equal((await saved(page)).rules[0].name, "narrow");
  assert.equal((await saved(page)).defaultMinThreshold, 2);
  await page.getByRole("button", { name: "撤销规则操作", exact: true }).click();
  dialog = await importFile(page, "replace.json", incoming);
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "替换 · 使用文件中的规则及设置", exact: true }).click();
  await dialog.getByRole("button", { name: "确认替换导入", exact: true }).click();
  await assertCount(page, 2);
  assert.equal((await saved(page)).defaultMinThreshold, 3);
  await page.getByRole("button", { name: "撤销规则操作", exact: true }).click();
  assert.deepEqual(await saved(page), settings);
  console.log("PASS: invalid import blocked, merge/replace confirmation and full settings undo");

  await page.getByRole("button", { name: "添加规则", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建规则", exact: true });
  await editor.getByPlaceholder("例如: 💻 前端研发").fill("UI regex test");
  await editor.getByRole("combobox").filter({ hasText: "包含" }).click();
  await page.getByRole("option", { name: "正则", exact: true }).click();
  await editor.getByPlaceholder("正则表达式").fill("[");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  assert.match(await editor.getByRole("alert").innerText(), /正则表达式无效/);
  assert.equal((await saved(page)).rules.length, 4);
  await editor.getByPlaceholder("正则表达式").fill("github");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await assertCount(page, 5);
  console.log("PASS: manual editor rejects invalid regex and accepts corrected rule");

  let aiReply = "```json\n[]\n```";
  await page.route("**/api/ai/proxy", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ choices: [{ message: { content: aiReply } }] }) }));
  await page.getByRole("button", { name: "AI 生成", exact: true }).click();
  const ai = page.getByRole("dialog", { name: "AI 规则生成助手", exact: true });
  await ai.getByPlaceholder(/描述你的分类规则需求/).fill("没有可靠证据时返回空数组");
  await ai.getByRole("button", { name: "生成", exact: true }).click();
  await ai.getByText("本次没有可可靠生成的规则，未修改现有规则。", { exact: true }).waitFor();
  aiReply = JSON.stringify(invalid.rules);
  await ai.getByPlaceholder(/描述你的分类规则需求/).fill("测试非法正则草案");
  await ai.getByRole("button", { name: "生成", exact: true }).click();
  await ai.getByText(/规则草案校验未通过/).waitFor();
  assert.equal((await saved(page)).rules.length, 5);
  aiReply = JSON.stringify([rule("AI validated")]);
  await ai.getByPlaceholder(/描述你的分类规则需求/).fill("生成有效规则");
  await ai.getByRole("button", { name: "生成", exact: true }).click();
  await ai.getByRole("heading", { name: "最新规则草案 · 1 条", exact: true }).waitFor();
  assert.match(await ai.getByRole("region", { name: "最新规则草案" }).innerText(), /总命中 3/);
  await ai.getByRole("button", { name: "将选中的 1 条加入规则库", exact: true }).click();
  await assertCount(page, 6);
  console.log("PASS: AI empty/invalid drafts blocked, valid draft saved and shadow hits counted once");

  const mobile = await createPage("park-dark", { width: 390, height: 844 });
  dialog = await importFile(mobile, "mobile.json", incoming);
  const box = await dialog.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 391, "窄屏弹窗不得横向溢出");
  await mobile.screenshot({ path: path.join(os.tmpdir(), "snapripper-rules-option-a-mobile.png") });
  assert.deepEqual(errors, [], "浏览器不能出现未处理的运行时错误");
  console.log("PASS: dark theme, narrow viewport and no browser runtime errors");
}
main().catch(async error => {
  console.error(error);
  if (activePage) {
    await activePage.screenshot({ path: path.join(os.tmpdir(), "snapripper-rules-option-a-failure.png") }).catch(() => {});
    console.error((await activePage.locator("body").innerText().catch(() => "")).slice(-7000));
  }
  process.exitCode = 1;
}).finally(async () => {
  const cleanup = setTimeout(() => process.exit(process.exitCode || 0), 4000);
  cleanup.unref();
  if (browser) await browser.close();
  if (server) { server.closeAllConnections(); server.close(); }
  if (app) await app.close();
});
