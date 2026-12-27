// Run with: npx --yes --package playwright -c "node tests/configBackup.browser.cjs"
// Exercises the Phase 1–3 backup UI in a fresh headless Chrome context:
// config export/import, legacy rule routing, encrypted credentials and the
// snapshot data package. No real AI calls are made.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const candidates = (process.env.PATH || "")
  .split(path.delimiter)
  .map((bin) => path.join(path.dirname(bin), "playwright"));
const packageDir = candidates.find((dir) => fs.existsSync(path.join(dir, "package.json")));
const { chromium } = packageDir ? require(packageDir) : require("playwright");

const CONFIG_KEY = "snapripper_config_storage_v9";
const SNAPSHOT_KEY = "snapripper-snapshot-storage";
const PORT = 3108;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || null;
const BASE_URL = EXTERNAL_BASE_URL || ORIGIN;

const rule = (id, domain = "github.com") => ({
  id,
  name: id,
  enabled: true,
  scope: "all",
  matchDomain: domain,
  minThreshold: 2,
});

const seededRules = {
  rules: [rule("keep"), rule("second", "example.test")],
  treatExistingGroupsAsUnit: true,
  defaultMinThreshold: 2,
  crossPanelMerge: true,
  createGroupTabs: true,
};

const seededSnapshot = {
  id: "backup-ui-test",
  time: 1700000000000,
  panels: { main: { id: "main", name: "Main" } },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "GitHub Docs", url: "https://github.com/docs", panelId: "main", parentId: -1 },
        { id: "2", title: "Example", url: "https://example.test/a", panelId: "main", parentId: -1 },
      ],
    },
  },
};

const seededConfig = {
  activePage: "settings",
  theme: "park-light",
  catppuccinAccent: "mauve",
  parkAccent: "crimson",
  parkCustomAccent: "#e93d82",
  nordFrostAccent: "default",
  nordAuroraAccent: "none",
  aiConfig: {
    provider: "deepseek",
    type: "openai",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    apiKey: "sk-seeded-secret",
    apiKeys: { deepseek: "sk-seeded-secret", openai: "sk-second-secret" },
    baseURLs: {},
    models: {},
    pinnedModels: {},
    customProviders: [],
  },
  aiCallSettings: {
    preset: "custom",
    temperature: 0.1,
    maxContextTokens: 131072,
    reasoningEffort: "auto",
    timeoutSeconds: 30,
    maxHistoryTurns: 8,
    minIntervalSeconds: 0,
    dailyCallLimit: 100,
  },
  aiDropdownSettings: { visibleProviders: ["deepseek", "openai"], maxDropdownModels: 8 },
  aiTaggingConfig: {
    enabled: false,
    batchSize: 20,
    maxTagsPerTab: 2,
    vocabulary: ["dev", "docs"],
    strictVocabulary: true,
    includeUrls: true,
    skipPinnedAndExempt: true,
  },
  uiSettings: { rulesLayoutMode: "list", toastMode: "important", workbenchDensity: "compact" },
  rulesSettings: seededRules,
  exemptPinned: true,
  exemptInternalPages: true,
  preserveSubtrees: true,
  cascadeSelectChildren: true,
  crossPanelMerge: true,
  createGroupTabs: true,
  domainMergeConfig: { matchMode: "suffix", customPattern: "", minThreshold: 2 },
  processScope: "all",
  selectedProcessPanelIds: [],
};

const seededSnapshotStoreState = {
  rawSnapshot: seededSnapshot,
  initialSnapshot: seededSnapshot,
  initialLoadedAt: 1700000000000,
  fileName: "e2e.json",
  rawFileSize: 1024,
  activeWindowId: "1",
  activePanelId: null,
  proportionReport: null,
  aiTabTags: { "1": ["dev"] },
  aiChatMessages: [],
  aiChatSessions: [],
  activeChatSessionId: null,
  undoStack: [],
  redoStack: [],
};

let app;
let server;
let browser;
const errors = [];

function readConfigState(page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)).state, CONFIG_KEY);
}

// Snapshot state is persisted to IndexedDB (idb-keyval) and only falls back to
// localStorage, so the browser test must read the real backend.
async function readSnapshotState(page) {
  const raw = await page.evaluate(
    (key) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("keyval-store");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("keyval")) {
            resolve(null);
            return;
          }
          const tx = db.transaction("keyval", "readonly");
          const get = tx.objectStore("keyval").get(key);
          get.onsuccess = () => resolve(get.result || null);
          get.onerror = () => reject(get.error);
        };
      }),
    SNAPSHOT_KEY
  );
  return raw ? JSON.parse(raw).state : null;
}

async function readDownloadText(download) {
  const filePath = await download.path();
  return fs.readFileSync(filePath, "utf8");
}

async function createPage() {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 960 },
    acceptDownloads: true,
  });
  await context.addInitScript(
    ({ CONFIG_KEY, SNAPSHOT_KEY, seededConfig, seededSnapshotStoreState }) => {
      localStorage.setItem(
        CONFIG_KEY,
        JSON.stringify({ state: seededConfig, version: 0 })
      );
      localStorage.setItem(
        SNAPSHOT_KEY,
        JSON.stringify({ state: seededSnapshotStoreState, version: 0 })
      );
    },
    { CONFIG_KEY, SNAPSHOT_KEY, seededConfig, seededSnapshotStoreState }
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(20000);
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor();
  return page;
}

async function main() {
  if (!EXTERNAL_BASE_URL) {
    app = require("next")({
      dev: true,
      dir: process.cwd(),
      hostname: "127.0.0.1",
      port: PORT,
      conf: { distDir: "dist/config-backup-ui" },
    });
    await app.prepare();
    server = http.createServer(app.getRequestHandler());
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(PORT, "127.0.0.1", resolve);
    });
  } else {
    console.log(`Using external server: ${EXTERNAL_BASE_URL}`);
  }
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await createPage();

  // ------------------------------------------------------------ config export
  await page.locator("button", { hasText: "导出配置" }).first().click();
  const exportDialog = page.getByRole("dialog", { name: "导出配置备份", exact: true });
  await exportDialog.waitFor();
  assert.equal(await exportDialog.getByRole("checkbox").count(), 8, "export lists 8 sections");
  assert.match(await exportDialog.innerText(), /2 条/, "rules count badge is shown");
  assert.match(await exportDialog.innerText(), /API 密钥/, "excluded-secret note is shown");

  let downloadPromise = page.waitForEvent("download");
  await exportDialog.getByRole("button", { name: "导出配置", exact: true }).click();
  let text = await readDownloadText(await downloadPromise);
  let envelope = JSON.parse(text);
  assert.equal(envelope.format, "snapripper-config");
  assert.equal(envelope.version, 1);
  assert.equal(envelope.sections.appearance.theme, "park-light");
  assert.equal(envelope.sections.rules.rules.length, 2);
  assert.equal(text.includes("sk-seeded-secret"), false, "config export never contains API keys");
  assert.equal(text.includes("sk-second-secret"), false, "config export never contains the key pool");
  assert.equal(envelope.meta.secretsExcluded, true);
  console.log("PASS: config export dialog, 8 sections and secret-free envelope");

  // Re-open resets selection, then export without the rules section.
  await page.locator("button", { hasText: "导出配置" }).first().click();
  await exportDialog.waitFor();
  const rulesCheckbox = exportDialog.getByRole("checkbox", { name: "包含分类规则", exact: true });
  await rulesCheckbox.evaluate((el) => el.click());
  downloadPromise = page.waitForEvent("download");
  await exportDialog.getByRole("button", { name: "导出配置", exact: true }).click();
  envelope = JSON.parse(await readDownloadText(await downloadPromise));
  assert.equal(envelope.sections.rules, undefined, "unchecked rules section is excluded");
  assert.ok(envelope.sections.appearance, "other sections are still exported");
  console.log("PASS: section selection excludes unchecked sections");

  // ------------------------------------------------------------ config import
  const importedRule = rule("imported", "imported.test");
  const importEnvelope = {
    format: "snapripper-config",
    version: 1,
    exportedAt: "2026-12-14T12:00:00.000Z",
    meta: { secretsExcluded: true, excluded: [], ruleCount: 1, app: "SnapRipper" },
    sections: {
      appearance: {
        theme: "catppuccin-mocha",
        catppuccinAccent: "blue",
        parkAccent: "crimson",
        parkCustomAccent: "#e93d82",
        nordFrostAccent: "default",
        nordAuroraAccent: "none",
      },
      ui: { workbenchDensity: "comfortable" },
      ai: {
        provider: "openai",
        type: "openai",
        baseURL: "https://api.openai.com/v1",
        model: "gpt-imported",
        baseURLs: {},
        models: {},
        pinnedModels: {},
        customProviders: [],
        visibleProviders: ["openai"],
        callSettings: { temperature: 0.3 },
      },
      rules: {
        rules: [importedRule],
        treatExistingGroupsAsUnit: true,
        defaultMinThreshold: 2,
        crossPanelMerge: true,
        createGroupTabs: true,
      },
      process: {
        exemptPinned: true,
        exemptInternalPages: true,
        preserveSubtrees: true,
        cascadeSelectChildren: true,
        crossPanelMerge: true,
        createGroupTabs: true,
      },
    },
  };

  const importInput = page.locator('button[aria-label="导入配置或规则"] + input[type="file"]');
  await importInput.setInputFiles({
    name: "config-import.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(importEnvelope)),
  });
  const importDialog = page.getByRole("dialog", { name: "导入配置备份", exact: true });
  await importDialog.waitFor();
  assert.match(await importDialog.innerText(), /catppuccin-mocha/, "appearance summary is shown");
  assert.match(await importDialog.innerText(), /规则 1 条/, "rules summary is shown");
  assert.match(await importDialog.innerText(), /本机 API 密钥不会被文件覆盖/, "secret note is shown");
  await importDialog.getByRole("button", { name: "确认导入", exact: true }).click();
  await page.waitForFunction(
    (key) => JSON.parse(localStorage.getItem(key)).state.theme === "catppuccin-mocha",
    CONFIG_KEY
  );
  const importedState = await readConfigState(page);
  assert.equal(importedState.aiConfig.model, "gpt-imported");
  assert.equal(importedState.aiConfig.apiKey, "sk-seeded-secret", "import keeps the live API key");
  assert.equal(importedState.aiConfig.apiKeys.deepseek, "sk-seeded-secret");
  assert.deepEqual(
    importedState.rulesSettings.rules.map((r) => r.id),
    ["keep", "second", "imported"],
    "default merge mode appends the imported rule"
  );
  assert.equal(importedState.uiSettings.workbenchDensity, "comfortable");
  console.log("PASS: config import preview, merge apply and secret preservation");

  // ------------------------------------------------------ legacy rules routing
  const legacyRules = { rules: [rule("legacy-rule", "legacy.test")] };
  await importInput.setInputFiles({
    name: "legacy-rules.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyRules)),
  });
  const rulesNoticeDialog = page.getByRole("dialog", { name: "请选择要导入的文件", exact: true });
  await rulesNoticeDialog.waitFor();
  assert.match(await rulesNoticeDialog.innerText(), /仅含规则的备份文件/);
  await rulesNoticeDialog.getByRole("button", { name: "打开规则导入", exact: true }).click();
  const ruleImportDialog = page.getByRole("dialog", { name: "校验并导入规则", exact: true });
  await ruleImportDialog.waitFor();
  assert.match(await ruleImportDialog.innerText(), /旧版规则文件/);
  await ruleImportDialog.getByRole("button", { name: "取消", exact: true }).click();
  await ruleImportDialog.waitFor({ state: "hidden" });
  console.log("PASS: legacy rules file routes into the rule import dialog");

  // -------------------------------------------------------- credential export
  await page.locator("button", { hasText: "凭据备份" }).first().click();
  const credentialDialog = page.getByRole("dialog", { name: "加密凭据备份", exact: true });
  await credentialDialog.waitFor();
  const password = "correct-horse-battery";
  await credentialDialog.locator("#credential-export-password").fill(password);
  await credentialDialog.locator("#credential-export-confirm").fill(password);
  downloadPromise = page.waitForEvent("download");
  await credentialDialog.getByRole("button", { name: "导出加密凭据", exact: true }).click();
  const credentialText = await readDownloadText(await downloadPromise);
  const credentialEnvelope = JSON.parse(credentialText);
  assert.equal(credentialEnvelope.format, "snapripper-credentials");
  assert.equal(credentialEnvelope.algorithm, "AES-GCM");
  assert.equal(credentialEnvelope.kdf, "PBKDF2-SHA256");
  assert.ok(credentialEnvelope.iterations >= 200000, "PBKDF2 has a strong iteration count");
  assert.ok(credentialEnvelope.data.length > 0);
  assert.equal(credentialText.includes("sk-seeded-secret"), false, "credential file is encrypted");
  assert.equal(credentialText.includes("sk-second-secret"), false, "credential file is encrypted");
  console.log("PASS: encrypted credential export (no plaintext secrets)");

  // -------------------------------------------------------- credential import
  await credentialDialog.waitFor({ state: "hidden" });
  await page.evaluate((key) => {
    const record = JSON.parse(localStorage.getItem(key));
    record.state.aiConfig.apiKey = "sk-other";
    record.state.aiConfig.apiKeys = { deepseek: "sk-other" };
    localStorage.setItem(key, JSON.stringify(record));
  }, CONFIG_KEY);
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor();

  await page.locator("button", { hasText: "凭据备份" }).first().click();
  await credentialDialog.waitFor();
  await credentialDialog.getByText("导入凭据", { exact: true }).first().click();
  await credentialDialog.locator("#credential-import-password").fill(password);
  await credentialDialog.locator('input[type="file"]').setInputFiles({
    name: "credentials.json",
    mimeType: "application/json",
    buffer: Buffer.from(credentialText),
  });
  await credentialDialog.getByText("解密成功", { exact: true }).waitFor();
  assert.match(await credentialDialog.innerText(), /2 个密钥槽位/);
  await credentialDialog.getByRole("button", { name: "导入凭据", exact: true }).click();
  await page.waitForFunction(
    ({ key }) => JSON.parse(localStorage.getItem(key)).state.aiConfig.apiKeys.deepseek === "sk-seeded-secret",
    { key: CONFIG_KEY }
  );
  const credentialState = await readConfigState(page);
  assert.equal(credentialState.aiConfig.apiKey, "sk-seeded-secret");
  assert.equal(credentialState.aiConfig.apiKeys.deepseek, "sk-seeded-secret");
  console.log("PASS: credential import decrypts and restores the key pool");

  // ----------------------------------------------------- snapshot data package
  await page.getByTitle(/管理或切换快照/).click();
  const snapshotDialog = page.getByRole("dialog", { name: "快照文件与数据中心", exact: true });
  await snapshotDialog.waitFor();
  assert.match(await snapshotDialog.innerText(), /快照数据包/);
  assert.match(await snapshotDialog.innerText(), /含浏览数据/);

  downloadPromise = page.waitForEvent("download");
  await snapshotDialog.getByRole("button", { name: "导出数据包", exact: true }).click();
  const snapshotText = await readDownloadText(await downloadPromise);
  const snapshotEnvelope = JSON.parse(snapshotText);
  assert.equal(snapshotEnvelope.format, "snapripper-snapshot-data");
  assert.equal(snapshotEnvelope.version, 1);
  assert.equal(snapshotEnvelope.data.aiTabTags["1"][0], "dev");
  assert.equal(snapshotEnvelope.data.rawSnapshot.id, "backup-ui-test");
  assert.equal("undoStack" in snapshotEnvelope.data, false, "undo history is not exported");
  assert.equal("redoStack" in snapshotEnvelope.data, false, "redo history is not exported");
  console.log("PASS: snapshot data package export (tags + snapshot, no undo stacks)");

  snapshotEnvelope.data.aiTabTags = { "1": ["changed"] };
  const [fileChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    snapshotDialog.getByRole("button", { name: "导入数据包", exact: true }).click(),
  ]);
  await fileChooser.setFiles({
    name: "snapshot-data.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(snapshotEnvelope)),
  });
  const confirmDialog = page.getByRole("dialog", { name: "导入快照数据包确认", exact: true });
  await confirmDialog.waitFor();
  await confirmDialog.getByRole("button", { name: "替换并导入", exact: true }).click();
  let restoredSnapshot = null;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    restoredSnapshot = await readSnapshotState(page);
    if (restoredSnapshot?.aiTabTags?.["1"]?.[0] === "changed") break;
    await page.waitForTimeout(200);
  }
  assert.equal(restoredSnapshot?.rawSnapshot?.id, "backup-ui-test");
  assert.equal(restoredSnapshot?.aiTabTags["1"][0], "changed");
  console.log("PASS: snapshot data package import restores the snapshot and tags");

  assert.deepEqual(errors, [], "no uncaught page errors");
  console.log("\nALL BROWSER BACKUP TESTS PASSED");
}

main()
  .catch((error) => {
    console.error("BROWSER TEST FAILED:", error);
    if (errors.length) console.error("Page errors:", errors);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await browser?.close();
    } catch {}
    try {
      if (server) {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
      }
    } catch {}
    try {
      await app?.close();
    } catch {}
  });
