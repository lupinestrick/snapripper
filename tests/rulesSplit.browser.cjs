// Rules Center split-view browser verification.
// Run with: npx --yes --package playwright -c "node tests/rulesSplit.browser.cjs"
// Or:       node tests/rulesSplit.browser.cjs (if the npx playwright cache is present)
// Uses its own isolated Next.js dev server on 3109-3125 and an isolated distDir.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const childProcess = require("node:child_process");
const Module = require("node:module");

/* ------------------------------------------------------------------ */
/* Playwright resolution (PATH dirs first, then npx cache)             */
/* ------------------------------------------------------------------ */
function resolvePlaywright() {
  const candidates = [];
  for (const envKey of ["PATH", "Path"]) {
    for (const bin of (process.env[envKey] || "").split(path.delimiter)) {
      if (bin) candidates.push(path.join(path.dirname(bin), "playwright"));
    }
  }
  const npxCache = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, "npm-cache", "_npx")
    : null;
  if (npxCache && fs.existsSync(npxCache)) {
    for (const entry of fs.readdirSync(npxCache)) {
      candidates.push(path.join(npxCache, entry, "node_modules", "playwright"));
    }
  }
  const packageDir = candidates.find((dir) => fs.existsSync(path.join(dir, "package.json")));
  return packageDir ? require(packageDir) : require("playwright");
}

let chromium;
try {
  ({ chromium } = resolvePlaywright());
} catch (error) {
  console.error("FAIL: Playwright could not be resolved:", error && error.message);
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Track child processes spawned by Next.js so cleanup can kill them   */
/* ------------------------------------------------------------------ */
const spawnedPids = new Set();
for (const fnName of ["spawn", "fork"]) {
  const original = childProcess[fnName];
  if (typeof original !== "function") continue;
  childProcess[fnName] = function patchedChildProcess(...args) {
    const child = original.apply(this, args);
    if (child && typeof child.pid === "number") spawnedPids.add(child.pid);
    return child;
  };
}

const key = "snapripper_config_storage_v9";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const BASE_DEV_PORT = 3109;
const MAX_DEV_PORT = 3125;
const DIST_DIR = "dist/rules-split-check";
const PROJECT_ROOT = path.resolve(__dirname, "..");

/* Next dev rewrites these two files to point at the active distDir, so snapshot
 * them before starting and restore them after shutting down the isolated server. */
const NEXT_MANAGED_FILES = ["tsconfig.json", "next-env.d.ts"];
let nextManagedSnapshots = null;
function snapshotNextManagedFiles() {
  nextManagedSnapshots = NEXT_MANAGED_FILES.map((relative) => {
    const absolute = path.join(PROJECT_ROOT, relative);
    return {
      absolute,
      content: fs.existsSync(absolute) ? fs.readFileSync(absolute) : null,
    };
  });
}
function restoreNextManagedFiles() {
  if (!nextManagedSnapshots) return;
  for (const { absolute, content } of nextManagedSnapshots) {
    try {
      if (content === null) {
        if (fs.existsSync(absolute)) fs.unlinkSync(absolute);
      } else if (!fs.existsSync(absolute) || !fs.readFileSync(absolute).equals(content)) {
        fs.writeFileSync(absolute, content);
      }
    } catch {}
  }
  nextManagedSnapshots = null;
}

/* ------------------------------------------------------------------ */
/* Seed data                                                           */
/* ------------------------------------------------------------------ */
const settings = {
  rules: [
    {
      id: "narrow",
      name: "narrow",
      enabled: true,
      scope: "all",
      targetScopeId: "",
      matchMode: "all",
      conditions: [
        { id: "narrow_c1", field: "domain", operator: "equals", value: "github.com" },
        { id: "narrow_c2", field: "urlPath", operator: "equals", value: "/docs" },
      ],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#3b82f6",
    },
    {
      id: "broad",
      name: "broad",
      enabled: true,
      scope: "all",
      targetScopeId: "",
      matchMode: "all",
      conditions: [{ id: "broad_c1", field: "domain", operator: "equals", value: "github.com" }],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#10b981",
    },
    {
      id: "disabled-rule",
      name: "disabled-rule",
      enabled: false,
      scope: "all",
      targetScopeId: "",
      matchMode: "all",
      conditions: [{ id: "disabled_c1", field: "domain", operator: "equals", value: "github.com" }],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#f59e0b",
    },
    {
      id: "example",
      name: "example",
      enabled: true,
      scope: "all",
      targetScopeId: "",
      matchMode: "all",
      conditions: [{ id: "example_c1", field: "domain", operator: "equals", value: "other.test" }],
      action: { type: "group", createGroup: true },
      minThreshold: 2,
      color: "#8b5cf6",
    },
  ],
  defaultMinThreshold: 2,
  treatExistingGroupsAsUnit: true,
};

const snapshot = {
  id: "rules-split-browser-test",
  time: 0,
  panels: {
    main: { id: "main", name: "Main" },
    research: { id: "research", name: "Research" },
  },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "Docs Home", url: "https://github.com/docs", panelId: "main", parentId: -1 },
        { id: "2", title: "Issues", url: "https://github.com/issues", panelId: "main", parentId: -1 },
        { id: "3", title: "Repo", url: "https://github.com/repo", panelId: "research", parentId: -1 },
        { id: "4", title: "Other Site", url: "https://other.test/page", panelId: "main", parentId: -1 },
        {
          id: "5",
          title: "Pinned Docs",
          url: "https://github.com/docs/pinned",
          panelId: "main",
          parentId: -1,
          pinned: true,
        },
        { id: "6", title: "New Tab", url: "about:blank", panelId: "main", parentId: -1 },
      ],
    },
  },
};

const BASELINE_ORDER = ["narrow", "broad", "disabled-rule", "example"];

/* ------------------------------------------------------------------ */
/* Server helpers                                                      */
/* ------------------------------------------------------------------ */
let app = null;
let server = null;
let serverPort = null;
let browser = null;
let activePage = null;
const pageErrors = [];
const results = [];

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function pickFreePort() {
  for (let port = BASE_DEV_PORT; port <= MAX_DEV_PORT; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free port in ${BASE_DEV_PORT}..${MAX_DEV_PORT}`);
}

/**
 * Next 15's custom server (`require("next")({ dev: true })`) ignores `options.conf`
 * (incl. conf.distDir) when `prepare()` starts the dev server, so it would write to the
 * shared `.next` directory. Intercept the server's config loader and force our isolated
 * distDir so we never touch the developer's `.next` output.
 */
let distDirOverrideInstalled = false;
function installDistDirOverride() {
  if (distDirOverrideInstalled) return;
  distDirOverrideInstalled = true;
  const configModulePath = require.resolve("next/dist/server/config");
  const originalLoad = Module._load;
  let wrappedConfigModule = null;
  Module._load = function patchedLoad(request, parent, isMain) {
    let resolved = null;
    try {
      resolved = Module._resolveFilename(request, parent, isMain);
    } catch {
      resolved = null;
    }
    if (resolved !== configModulePath) {
      return originalLoad.call(this, request, parent, isMain);
    }
    if (wrappedConfigModule) return wrappedConfigModule;
    const raw = originalLoad.call(this, request, parent, isMain);
    const originalDefault = raw.default;
    const patchedDefault = async (phase, dir, options = {}) => {
      const existing = options.customConfig || {};
      return originalDefault(phase, dir, {
        ...options,
        customConfig: { ...existing, distDir: DIST_DIR },
      });
    };
    wrappedConfigModule = { ...raw, __esModule: true, default: patchedDefault };
    return wrappedConfigModule;
  };
}

async function startIsolatedServer() {
  installDistDirOverride();
  for (let attempt = 0; attempt < 4; attempt++) {
    const port = await pickFreePort();
    const candidateApp = require("next")({
      dev: true,
      dir: PROJECT_ROOT,
      hostname: "127.0.0.1",
      port,
      conf: { distDir: DIST_DIR },
    });
    let candidateServer = null;
    try {
      await candidateApp.prepare();
      candidateServer = http.createServer(candidateApp.getRequestHandler());
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          candidateServer.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          candidateServer.off("error", onError);
          resolve();
        };
        candidateServer.once("error", onError);
        candidateServer.once("listening", onListening);
        candidateServer.listen(port, "127.0.0.1");
      });
      return { app: candidateApp, server: candidateServer, port };
    } catch (error) {
      if (candidateServer) {
        try {
          candidateServer.closeAllConnections?.();
          candidateServer.close();
        } catch {}
      }
      await candidateApp.close().catch(() => {});
      if (error && error.code === "EADDRINUSE") continue;
      throw error;
    }
  }
  throw new Error(`Unable to start isolated Next.js server on ports ${BASE_DEV_PORT}-${MAX_DEV_PORT}`);
}

function findListeningPid(port) {
  try {
    const output = childProcess.execFileSync("netstat", ["-ano"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 4000,
    });
    for (const rawLine of output.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.includes(`:${port} `) || !/LISTENING/i.test(line)) continue;
      const parts = line.split(/\s+/);
      const pid = Number(parts[parts.length - 1]);
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
  } catch {}
  return null;
}

function killPidTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      childProcess.execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {}
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

/* ------------------------------------------------------------------ */
/* Page helpers                                                        */
/* ------------------------------------------------------------------ */
async function waitUntil(fn, { timeout = 8000, interval = 60, message = "condition" } = {}) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(interval);
  }
  throw new Error(`Timed out waiting for ${message}${lastError ? ` (last error: ${lastError.message})` : ""}`);
}

async function savedSettings(page) {
  return page.evaluate(
    (storageKey) => JSON.parse(localStorage.getItem(storageKey)).state.rulesSettings,
    key
  );
}

async function savedRule(page, ruleId) {
  const current = await savedSettings(page);
  return current.rules.find((rule) => rule.id === ruleId) || null;
}

async function savedOrder(page) {
  const current = await savedSettings(page);
  return current.rules.map((rule) => rule.id);
}

async function waitOrder(page, expected, message) {
  await waitUntil(
    async () => JSON.stringify(await savedOrder(page)) === JSON.stringify(expected),
    { message: message || `rule order ${expected.join(",")}` }
  );
}

async function createPage(theme = "park-light", viewport = { width: 1280, height: 800 }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(
    ({ seededSettings, seededSnapshot, storageKey, seededTheme }) => {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          state: {
            activePage: "rules",
            theme: seededTheme,
            rulesSettings: seededSettings,
            aiConfig: {
              provider: "custom",
              type: "openai",
              baseURL: "https://example.test/v1",
              apiKey: "test-only",
              model: "test-model",
            },
            aiCallSettings: {
              preset: "custom",
              temperature: 0,
              timeoutSeconds: 30,
              maxHistoryTurns: 8,
              minIntervalSeconds: 0,
              dailyCallLimit: 100,
            },
            uiSettings: {
              rulesLayoutMode: "list",
              toastMode: "important",
              ruleAssistantOnlyNewHits: false,
            },
          },
          version: 0,
        })
      );
      localStorage.setItem(
        "snapripper-snapshot-storage",
        JSON.stringify({
          state: { rawSnapshot: seededSnapshot, activeWindowId: "1", fileName: "test-only.json" },
          version: 0,
        })
      );
    },
    { seededSettings: settings, seededSnapshot: snapshot, storageKey: key, seededTheme: theme }
  );
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(45000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${serverPort}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.getByRole("heading", { name: "规则管理", exact: true }).waitFor({ timeout: 120000 });
  return page;
}

function inspector(page) {
  return page.locator('section[aria-label="规则检查器"]');
}

function sectionCard(page, headingName) {
  // Descendant sections only (excludes the outer inspector section), so the card
  // containing the heading resolves uniquely even though the inspector also contains it.
  return inspector(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: headingName, exact: true }) });
}

function hopupLocator(page) {
  return page.getByRole("dialog").filter({ hasText: "命中标签" });
}

function segmentItem(hopup, label) {
  return hopup
    .locator('[data-slot="segment-group"] [data-slot="segment-item"]')
    .filter({ hasText: label })
    .first();
}

async function selectRule(page, ruleId) {
  const row = page.locator(`[data-rule-row="${ruleId}"]`);
  await row.waitFor();
  const selectButton = row.locator("button[aria-pressed]");
  await selectButton.click();
  await waitUntil(
    async () => (await selectButton.getAttribute("aria-pressed")) === "true",
    { message: `rule ${ruleId} selected` }
  );
  return page.locator('input[aria-label="规则名称"]');
}

async function dismissOpenDialogs(page) {
  for (let i = 0; i < 3; i++) {
    const dialogs = page.locator('[role="dialog"]');
    if ((await dialogs.count()) === 0) return;
    await page.keyboard.press("Escape").catch(() => {});
    await delay(120);
  }
}

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    results.push({ name, ok: false, error: message });
    console.log(`FAIL: ${name} -> ${message}`);
    if (activePage) {
      const safeName = name.replace(/[^a-z0-9]+/gi, "_").slice(0, 60);
      await activePage
        .screenshot({ path: path.join(os.tmpdir(), `snapripper-rules-split-${safeName}.png`) })
        .catch(() => {});
      await dismissOpenDialogs(activePage).catch(() => {});
    }
  }
}

/* ------------------------------------------------------------------ */
/* Main checks                                                         */
/* ------------------------------------------------------------------ */
async function main() {
  snapshotNextManagedFiles();
  const started = await startIsolatedServer();
  app = started.app;
  server = started.server;
  serverPort = started.port;
  console.log(`INFO: isolated Next.js server on http://127.0.0.1:${serverPort} (distDir=${DIST_DIR})`);

  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
  } catch (error) {
    console.log(`INFO: chrome channel launch failed (${error.message.split("\n")[0]}), using bundled Chromium`);
    browser = await chromium.launch({ headless: true });
  }

  const page = await createPage();
  const nameInput = page.locator('input[aria-label="规则名称"]');

  // Wait for the split layout, seeded rules and hydrated snapshot preview stats.
  await page.locator('aside[aria-label="规则列表"]').waitFor();
  await page.locator('[data-rule-row="narrow"]').waitFor();
  await waitUntil(
    async () => (await page.locator('[data-rule-row="narrow"]').innerText()).includes("命中 1"),
    { message: "initial snapshot preview stats for narrow rule" }
  );

  await check("2. unified left header and single right inspector header at 1280x800 and 1440x900", async () => {
    for (const [width, height] of [
      [1280, 800],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await delay(180);
      const leftHeader = await page.locator('aside[aria-label="规则列表"] [data-left-header]').boundingBox();
      const rightHeader = await inspector(page).locator('[data-right-header]').boundingBox();
      assert.ok(leftHeader && leftHeader.height > 40, `left header missing at ${width}x${height}`);
      assert.ok(rightHeader && rightHeader.height >= 48, `right header missing at ${width}x${height}`);
      assert.equal(await inspector(page).locator('[data-band="2"]').count(), 0, "right band 2 should be removed");
      const scopeGroupBox = await inspector(page).locator('[aria-label="适用范围"]').boundingBox();
      const actionGroupBox = await inspector(page).locator('[aria-label="执行动作"]').boundingBox();
      const rowAlignmentTolerancePx = 2;
      assert.ok(
        scopeGroupBox &&
          actionGroupBox &&
          Math.abs(scopeGroupBox.y - actionGroupBox.y) < rowAlignmentTolerancePx &&
          scopeGroupBox.x < actionGroupBox.x,
        `scope and action should sit side-by-side at ${width}x${height}`
      );
      console.log(`  headers @${width}x${height}: L=${leftHeader.height} R=${rightHeader.height}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await delay(120);
  });

  await check("3. hit numbers, hop-up filters, workbench button and exclude-domain undo", async () => {
    await selectRule(page, "broad");
    const statBand = inspector(page).locator('[data-right-header] [data-hit-stats]');
    const statButtons = statBand.locator("[data-hit-stat]");
    assert.equal(await statButtons.count(), 3, "expected 3 hit number buttons for library rule");
    for (const kind of ["effective", "potential", "shadowed"]) {
      assert.equal(
        await statBand.locator(`[data-hit-stat="${kind}"]`).count(),
        1,
        `missing hit stat button data-hit-stat=${kind}`
      );
    }
    assert.match(await statBand.innerText(), /生效/);
    assert.match(await statBand.innerText(), /潜在/);
    assert.match(await statBand.innerText(), /被抢占/);

    await statBand.locator('[data-hit-stat="potential"]').click();
    const hopup = hopupLocator(page);
    await hopup.waitFor();
    assert.match(await hopup.innerText(), /broad · 命中标签/);

    // Clicking 潜在 must open with 全部 filter: 3 rows (2 effective + 1 shadowed).
    const rows = hopup.locator("[data-hit-row]");
    await waitUntil(async () => (await rows.count()) === 3, { message: "hopup potential rows = 3" });
    assert.equal(await hopup.locator('[data-hit-row="effective"]').count(), 2);
    assert.equal(await hopup.locator('[data-hit-row="shadowed"]').count(), 1);
    assert.equal(await segmentItem(hopup, "全部").getAttribute("data-state"), "checked");
    assert.ok(await hopup.getByText("3/3", { exact: true }).count(), "hopup count badge should show 3/3");
    assert.match(
      await hopup.innerText(),
      /另有 1 个已固定\/内部页面\/分组标签符合条件，不参与归类/
    );

    await segmentItem(hopup, "生效").click();
    await waitUntil(async () => (await rows.count()) === 2, { message: "hopup effective rows = 2" });
    assert.equal(await hopup.locator('[data-hit-row="effective"]').count(), 2);
    assert.equal(await segmentItem(hopup, "生效").getAttribute("data-state"), "checked");

    await segmentItem(hopup, "被抢占").click();
    await waitUntil(async () => (await rows.count()) === 1, { message: "hopup shadowed rows = 1" });
    assert.equal(await hopup.locator('[data-hit-row="shadowed"]').count(), 1);
    assert.match(await rows.first().innerText(), /被「narrow」抢占/);

    await segmentItem(hopup, "全部").click();
    await waitUntil(async () => (await rows.count()) === 3, { message: "hopup all rows = 3" });

    const workbenchButton = hopup.getByRole("button", { name: /在工作台筛选/ });
    await workbenchButton.waitFor();
    assert.match(await workbenchButton.innerText(), /在工作台筛选/);
    assert.equal(await workbenchButton.isEnabled(), true, "在工作台筛选 button should be enabled");

    await hopup.getByRole("button", { name: "排除域名 github.com", exact: true }).first().click();
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 2,
      { message: "broad conditions = 2 after exclude domain" }
    );
    const excludedRule = await savedRule(page, "broad");
    const excludedCondition = excludedRule.conditions[1];
    assert.equal(excludedCondition.field, "domain");
    assert.equal(excludedCondition.operator, "notContains");
    assert.equal(excludedCondition.value, "github.com");

    await hopup.getByRole("button", { name: "关闭", exact: true }).click();
    await waitUntil(async () => (await hopupLocator(page).count()) === 0, {
      message: "hopup closed",
    });

    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 1,
      { message: "broad conditions = 1 after undo" }
    );
    await waitUntil(async () => (await undoButton.count()) === 0, {
      message: "undo button hidden after undo",
    });
  });

  await check("4. inline edit: name commit, invalid blur, condition value commit", async () => {
    const input = await selectRule(page, "narrow");
    await waitUntil(async () => (await input.inputValue()) === "narrow", {
      message: "name input shows narrow",
    });

    await input.fill("Narrow Edited");
    await input.press("Enter");
    await waitUntil(async () => (await savedRule(page, "narrow")).name === "Narrow Edited", {
      message: "saved name Narrow Edited",
    });
    await waitUntil(
      async () => (await page.locator('[data-rule-row="narrow"]').innerText()).includes("Narrow Edited"),
      { message: "row name updates to Narrow Edited" }
    );

    // Empty name + blur: error shown, not committed, invalid text stays.
    await input.fill("");
    await page.getByRole("heading", { name: "匹配条件", exact: true }).click();
    const nameError = page.getByRole("alert").filter({ hasText: "请输入规则名称" });
    await nameError.waitFor();
    assert.equal((await savedRule(page, "narrow")).name, "Narrow Edited", "empty name must not commit");
    assert.equal(await input.inputValue(), "", "invalid text should remain in name input");
    assert.equal(await input.getAttribute("aria-invalid"), "true");

    // Esc restores the previous name.
    await input.press("Escape");
    await waitUntil(async () => (await input.inputValue()) === "Narrow Edited", {
      message: "Esc restores name input",
    });
    await waitUntil(async () => (await nameError.count()) === 0, {
      message: "name error cleared after Esc",
    });

    // Restore canonical name for later checks.
    await input.fill("narrow");
    await input.press("Enter");
    await waitUntil(async () => (await savedRule(page, "narrow")).name === "narrow", {
      message: "name restored to narrow",
    });

    const conditionInput = page.getByLabel("条件 1 的值");
    await waitUntil(async () => (await conditionInput.inputValue()) === "github.com", {
      message: "condition 1 value shows github.com",
    });
    await conditionInput.fill("example.org");
    await conditionInput.press("Enter");
    await waitUntil(
      async () => (await savedRule(page, "narrow")).conditions[0].value === "example.org",
      { message: "condition 1 value committed to example.org" }
    );
    await conditionInput.fill("github.com");
    await conditionInput.press("Enter");
    await waitUntil(
      async () => (await savedRule(page, "narrow")).conditions[0].value === "github.com",
      { message: "condition 1 value restored to github.com" }
    );
  });

  await check("5. paired commit: action moveToPanel focuses target select and commits one undo step", async () => {
    await selectRule(page, "narrow");
    const beforeAction = { ...((await savedRule(page, "narrow")).action || {}) };

    await inspector(page)
      .locator('[aria-label="执行动作"] [data-slot="segment-item"]')
      .filter({ hasText: "仅移至面板" })
      .first()
      .click();
    assert.equal(await page.getByLabel("成组阈值", { exact: true }).count(), 0, "threshold hidden on moveToPanel");

    const pendingTarget = page.locator('[data-pending-target="true"]');
    await pendingTarget.waitFor();
    assert.notEqual(
      ((await savedRule(page, "narrow")).action || {}).type,
      "moveToPanel",
      "pending action must not commit before target is chosen"
    );
    await waitUntil(
      () =>
        page.evaluate(() => {
          const wrap = document.querySelector('[data-pending-target="true"]');
          return Boolean(wrap && document.activeElement && wrap.contains(document.activeElement));
        }),
      { message: "paired target select to be focused" }
    );

    await pendingTarget.locator("button").first().click();
    await page.getByRole("option", { name: "Research", exact: true }).click();
    await waitUntil(
      async () => {
        const action = (await savedRule(page, "narrow")).action || {};
        return action.type === "moveToPanel" && action.targetPanelId === "research";
      },
      { message: "paired action committed with target research" }
    );
    const moved = await savedRule(page, "narrow");
    assert.equal(moved.action.targetPanelName, "Research");

    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(
      async () => ((await savedRule(page, "narrow")).action || {}).type === beforeAction.type,
      { message: "undo restores action type" }
    );
    const restored = await savedRule(page, "narrow");
    assert.equal(restored.action.targetPanelId, undefined, "undo should clear pending target in one step");
    await waitUntil(async () => (await undoButton.count()) === 0, {
      message: "undo button hidden after paired commit undo",
    });
  });

  await check("6. add condition row and delete disabled on single condition", async () => {
    await selectRule(page, "broad");
    const delete1 = page.getByRole("button", { name: "删除条件 1", exact: true });
    await delete1.waitFor();
    assert.equal(await delete1.isDisabled(), true, "delete condition 1 must be disabled with one condition");
    assert.equal(await delete1.getAttribute("title"), "规则至少保留一条条件");

    await page.getByRole("button", { name: "添加条件", exact: true }).click();
    const pendingRow = page.locator('[data-pending-condition="true"]');
    await pendingRow.waitFor();
    assert.equal((await savedRule(page, "broad")).conditions.length, 1, "pending condition is not written yet");

    const pendingInput = pendingRow.locator('input[aria-label="待添加条件的值"]');
    await pendingInput.fill("docs");
    await pendingInput.press("Enter");
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 2,
      { message: "broad conditions = 2 after adding pending row" }
    );
    const added = await savedRule(page, "broad");
    assert.equal(added.conditions[1].value, "docs");
    assert.equal(added.conditions[1].field, "domain");
    assert.equal(added.conditions[1].operator, "contains");
    await waitUntil(async () => (await pendingRow.count()) === 0, {
      message: "pending condition row cleared after commit",
    });
    assert.equal(await delete1.isEnabled(), true, "delete condition 1 becomes enabled with two conditions");

    const delete2 = page.getByRole("button", { name: "删除条件 2", exact: true });
    await delete2.waitFor();
    await delete2.click();
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 1,
      { message: "broad conditions = 1 after deleting condition 2" }
    );
    assert.equal((await savedRule(page, "broad")).conditions[0].value, "github.com");
  });

  await check("7. threshold edit rejects invalid values and accepts valid value", async () => {
    await selectRule(page, "narrow");
    const thresholdInput = page.getByLabel("成组阈值", { exact: true });
    await waitUntil(async () => (await thresholdInput.inputValue()) === "2", {
      message: "threshold shows 2",
    });

    await thresholdInput.fill("0");
    await thresholdInput.press("Enter");
    const minError = page.getByRole("alert").filter({ hasText: "最低成组数量" });
    await waitUntil(
      async () => (await minError.innerText()).includes("最低成组数量必须是正整数"),
      { message: "threshold 0 error" }
    );
    assert.equal((await savedRule(page, "narrow")).minThreshold, 2, "invalid threshold 0 must not commit");

    await thresholdInput.fill("101");
    await thresholdInput.press("Enter");
    await waitUntil(
      async () => (await minError.innerText()).includes("最低成组数量不能超过 100"),
      { message: "threshold 101 error" }
    );
    assert.equal((await savedRule(page, "narrow")).minThreshold, 2, "invalid threshold 101 must not commit");

    await thresholdInput.fill("5");
    await thresholdInput.press("Enter");
    await waitUntil(async () => (await savedRule(page, "narrow")).minThreshold === 5, {
      message: "threshold committed to 5",
    });
    await waitUntil(async () => (await page.getByRole("alert").filter({ hasText: "最低成组数量" }).count()) === 0, {
      message: "threshold error cleared after valid commit",
    });

    await thresholdInput.fill("2");
    await thresholdInput.press("Enter");
    await waitUntil(async () => (await savedRule(page, "narrow")).minThreshold === 2, {
      message: "threshold restored to 2",
    });

    await inspector(page).getByRole("button", { name: "增加阈值", exact: true }).click();
    await waitUntil(async () => (await savedRule(page, "narrow")).minThreshold === 3, {
      message: "threshold stepped up to 3",
    });
    const undoBtn = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoBtn.waitFor();
    await undoBtn.click();
    await waitUntil(async () => (await savedRule(page, "narrow")).minThreshold === 2, {
      message: "threshold restored to 2 after stepper undo",
    });
  });

  await check("8. drag handle keyboard ArrowDown reorder and HTML5 drag reorder", async () => {
    await waitOrder(page, BASELINE_ORDER, "baseline order before reorder checks");

    const handle = page.locator('[data-rule-drag-handle="narrow"]');
    await handle.focus();
    await handle.press("ArrowDown");
    await waitOrder(page, ["broad", "narrow", "disabled-rule", "example"], "order after ArrowDown");
    await waitUntil(
      () =>
        page.evaluate(
          () => document.activeElement && document.activeElement.getAttribute("data-rule-drag-handle") === "narrow"
        ),
      { message: "focus kept on moved rule drag handle" }
    );

    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitOrder(page, BASELINE_ORDER, "order restored after keyboard reorder undo");

    const dragHandle = page.locator('[data-rule-drag-handle="example"]');
    const targetRow = page.locator('[data-rule-row="narrow"]');
    let dragMoved = false;
    try {
      await dragHandle.dragTo(targetRow, { timeout: 3500 });
      await waitUntil(
        async () => JSON.stringify(await savedOrder(page)) !== JSON.stringify(BASELINE_ORDER),
        { timeout: 1800, message: "order change after dragTo" }
      );
      dragMoved = true;
    } catch (dragError) {
      console.log(`  dragTo did not reorder (${dragError.message.split("\n")[0]}), falling back to manual dispatch`);
    }
    if (!dragMoved) {
      const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
      await dragHandle.dispatchEvent("dragstart", { dataTransfer });
      await delay(100);
      await targetRow.dispatchEvent("dragover", { dataTransfer });
      await delay(100);
      await targetRow.dispatchEvent("drop", { dataTransfer });
      await dragHandle.dispatchEvent("dragend", { dataTransfer });
      await waitUntil(
        async () => JSON.stringify(await savedOrder(page)) !== JSON.stringify(BASELINE_ORDER),
        { message: "order change after manual HTML5 drag dispatch" }
      );
    }
    await waitOrder(page, ["example", "narrow", "broad", "disabled-rule"], "order after HTML5 drag");

    await undoButton.waitFor();
    await undoButton.click();
    await waitOrder(page, BASELINE_ORDER, "order restored after drag undo");
  });

  let createdRuleId = null;

  await check("9. draft row pinned top, right draft pane, create and discard draft", async () => {
    await page.getByRole("button", { name: "添加规则", exact: true }).click();
    const draftRow = page.locator("[data-draft-row]");
    await draftRow.waitFor();
    const footer = page.locator("[data-draft-footer]");
    await footer.waitFor();

    assert.equal(
      await draftRow.evaluate((el) => getComputedStyle(el).position),
      "sticky",
      "draft row should be sticky/pinned at top"
    );
    const draftBox = await draftRow.boundingBox();
    const firstRuleBox = await page.locator("[data-rule-row]").first().boundingBox();
    assert.ok(draftBox && firstRuleBox && draftBox.y < firstRuleBox.y, "draft row should render above rule rows");
    assert.match(await draftRow.innerText(), /草稿/);
    assert.match(await inspector(page).locator('[data-right-header]').innerText(), /草稿/);
    assert.equal(await nameInput.inputValue(), "");
    const draftStats = inspector(page).locator('[data-right-header] [data-hit-stat]');
    assert.equal(await draftStats.count(), 1, "draft header should show only 潜在");
    assert.equal(await draftStats.first().getAttribute("data-hit-stat"), "potential");
    assert.equal(await sectionCard(page, "抢占明细").count(), 0, "empty draft with 0 shadowed hits hides shadow card");

    const createButton = footer.getByRole("button", { name: "创建规则", exact: true });
    assert.equal(await createButton.isDisabled(), true, "创建规则 disabled for empty draft");

    await nameInput.fill("Draft Rule");
    await waitUntil(async () => (await draftRow.innerText()).includes("Draft Rule"), {
      message: "draft row reflects name",
    });
    assert.equal(await createButton.isDisabled(), true, "创建规则 still disabled without condition value");

    const draftConditionInput = page.getByLabel("条件 1 的值");
    await draftConditionInput.fill("new.test");
    await draftConditionInput.press("Enter");
    await waitUntil(async () => await createButton.isEnabled(), {
      message: "创建规则 enabled after valid name and condition",
    });

    await createButton.click();
    await waitUntil(async () => (await savedSettings(page)).rules.length === 5, {
      message: "rule library length = 5 after create from draft",
    });
    const afterCreate = await savedSettings(page);
    const created = afterCreate.rules[4];
    createdRuleId = created.id;
    assert.equal(created.name, "Draft Rule");
    assert.equal(created.conditions[0].value, "new.test");
    assert.equal(created.enabled, true);
    await waitUntil(async () => (await draftRow.count()) === 0, { message: "draft row removed after create" });
    await waitUntil(async () => (await footer.count()) === 0, { message: "draft footer removed after create" });
    assert.equal(await nameInput.inputValue(), "Draft Rule", "created rule should be selected");
    const createdRow = page.locator(`[data-rule-row="${createdRuleId}"]`);
    await createdRow.waitFor();
    assert.equal(await createdRow.getAttribute("data-original-index"), "4", "created rule appended at end");
    assert.equal(
      await createdRow.locator("button[aria-pressed]").getAttribute("aria-pressed"),
      "true",
      "created rule row should be selected"
    );

    // Discard an empty draft without confirmation.
    await page.getByRole("button", { name: "添加规则", exact: true }).click();
    await draftRow.waitFor();
    await footer.waitFor();
    await footer.getByRole("button", { name: "放弃草稿", exact: true }).click();
    await waitUntil(async () => (await draftRow.count()) === 0, { message: "empty draft row cleared" });
    await waitUntil(async () => (await footer.count()) === 0, { message: "draft footer cleared" });
    assert.equal((await savedSettings(page)).rules.length, 5, "discarding draft must not change rules");
  });

  await check("10. delete rule shows confirm dialog and undo restores it", async () => {
    assert.ok(createdRuleId, "created rule id missing from previous step");
    await selectRule(page, createdRuleId);
    await inspector(page).getByRole("button", { name: "规则操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "删除", exact: true }).click();
    let confirmDialog = page.getByRole("dialog").filter({ hasText: "删除规则「Draft Rule」" });
    await confirmDialog.waitFor();
    assert.match(await confirmDialog.innerText(), /删除后可用撤销按钮恢复/);
    await confirmDialog.getByRole("button", { name: "取消", exact: true }).click();
    await waitUntil(async () => (await confirmDialog.count()) === 0, { message: "delete confirm closed on cancel" });
    assert.equal((await savedSettings(page)).rules.length, 5, "cancel delete must keep rule");

    await inspector(page).getByRole("button", { name: "规则操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "删除", exact: true }).click();
    confirmDialog = page.getByRole("dialog").filter({ hasText: "删除规则「Draft Rule」" });
    await confirmDialog.waitFor();
    await confirmDialog.getByRole("button", { name: "删除", exact: true }).click();
    await waitUntil(async () => (await savedSettings(page)).rules.length === 4, {
      message: "rule deleted",
    });
    assert.equal(await page.locator(`[data-rule-row="${createdRuleId}"]`).count(), 0, "deleted row removed");

    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(async () => (await savedSettings(page)).rules.length === 5, {
      message: "rule restored after undo delete",
    });
    assert.equal(await page.locator(`[data-rule-row="${createdRuleId}"]`).count(), 1, "restored row visible");
  });

  await check("11. shadowed details list selects shadowing rule and supports move-above undo", async () => {
    await selectRule(page, "broad");
    const shadowSection = sectionCard(page, "抢占明细");
    await shadowSection.waitFor();
    assert.match(await shadowSection.innerText(), /被抢占 1 个/);
    const samplesSection = sectionCard(page, "命中示例");
    await samplesSection.waitFor();
    const shadowBox = await shadowSection.boundingBox();
    const samplesBox = await samplesSection.boundingBox();
    assert.ok(
      shadowBox && samplesBox && Math.abs(shadowBox.y - samplesBox.y) < 2 && shadowBox.x < samplesBox.x,
      "shadowed details and sample hits should sit side-by-side at 1280x800"
    );
    const row = shadowSection.locator('[data-shadow-source="narrow"]');
    await row.waitFor();
    assert.match(await row.innerText(), /#1/);
    assert.match(await row.innerText(), /1 个/);

    await row.getByRole("button", { name: "移至其上", exact: true }).click();
    await waitOrder(page, ["broad", "narrow", "disabled-rule", "example", createdRuleId], "broad moved above narrow");
    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitOrder(page, ["narrow", "broad", "disabled-rule", "example", createdRuleId], "order restored after move-above undo");

    await shadowSection.getByRole("button", { name: "查看被抢占标签", exact: true }).click();
    const hopup = hopupLocator(page);
    await hopup.waitFor();
    assert.equal(await segmentItem(hopup, "被抢占").getAttribute("data-state"), "checked");
    await hopup.getByRole("button", { name: "关闭", exact: true }).click();
    await waitUntil(async () => (await hopupLocator(page).count()) === 0, { message: "shadow hopup closed" });

    const link = row.locator('[title="选中规则「narrow」"]');
    await link.waitFor();
    await link.click();
    await waitUntil(async () => (await nameInput.inputValue()) === "narrow", {
      message: "shadow link selects narrow rule",
    });
    assert.equal(
      await page.locator('[data-rule-row="narrow"] button[aria-pressed]').getAttribute("aria-pressed"),
      "true"
    );
  });

  await check("11b. inline capsule operator menu, matchMode SegmentGroup & connector divider", async () => {
    await selectRule(page, "broad");
    await page.getByRole("button", { name: "条件 1 操作符", exact: true }).click();
    await page.getByRole("menuitem", { name: "不包含", exact: true }).click();
    await waitUntil(
      async () => (await savedRule(page, "broad")).conditions[0].operator === "notContains",
      { message: "operator updated to notContains via inline capsule" }
    );
    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(
      async () => (await savedRule(page, "broad")).conditions[0].operator === "equals",
      { message: "operator restored after undo" }
    );

    // Switch to narrow (2 conditions) to verify matchMode SegmentGroup & hairline OR divider.
    await selectRule(page, "narrow");
    const connector = inspector(page).locator("[data-condition-connector]").first();
    await connector.waitFor();
    assert.equal(await connector.innerText(), "AND");
    await inspector(page)
      .locator('[aria-label="条件组合方式"] [data-slot="segment-item"]')
      .filter({ hasText: "任一 OR" })
      .first()
      .click();
    await waitUntil(async () => (await savedRule(page, "narrow")).matchMode === "any", {
      message: "matchMode switched to any via SegmentGroup",
    });
    assert.equal(await connector.innerText(), "OR");
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(async () => (await savedRule(page, "narrow")).matchMode === "all", {
      message: "matchMode restored after undo",
    });
  });

  await check("11c. panel condition uses dropdown selector for existing and pending conditions", async () => {
    await selectRule(page, "broad");
    await page.getByRole("button", { name: "条件 1 字段", exact: true }).click();
    await page.getByRole("menuitem", { name: "来源面板", exact: true }).click();

    const pendingCondTarget = page.locator('[data-pending-condition-target="true"]');
    await pendingCondTarget.waitFor();
    assert.equal((await savedRule(page, "broad")).conditions[0].field, "domain", "pending field edit not committed yet");

    await pendingCondTarget.locator("button").first().click();
    await page.getByRole("option", { name: "Research", exact: true }).click();
    await waitUntil(
      async () => {
        const c = (await savedRule(page, "broad")).conditions[0];
        return c.field === "panel" && c.value === "research";
      },
      { message: "condition 1 committed with panel research" }
    );

    const undoButton = page.getByRole("button", { name: "撤销规则操作", exact: true });
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(
      async () => {
        const c = (await savedRule(page, "broad")).conditions[0];
        return c.field === "domain" && c.value === "github.com";
      },
      { message: "condition 1 restored after panel undo" }
    );

    // Pending new condition: switch to 来源面板 and pick Main to commit immediately.
    await page.getByRole("button", { name: "添加条件", exact: true }).click();
    const pendingRow = page.locator('[data-pending-condition="true"]');
    await pendingRow.waitFor();
    await page.getByRole("button", { name: "待添加条件字段", exact: true }).click();
    await page.getByRole("menuitem", { name: "来源面板", exact: true }).click();
    await pendingRow.getByRole("combobox", { name: "待添加条件的值", exact: true }).click();
    await page.getByRole("option", { name: "Main", exact: true }).click();
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 2,
      { message: "pending panel condition committed on select" }
    );
    const addedCond = (await savedRule(page, "broad")).conditions[1];
    assert.equal(addedCond.field, "panel");
    assert.equal(addedCond.value, "main");
    await undoButton.waitFor();
    await undoButton.click();
    await waitUntil(
      async () => ((await savedRule(page, "broad"))?.conditions || []).length === 1,
      { message: "pending panel condition removed after undo" }
    );
  });

  await check("12. sample title click opens hop-up", async () => {
    await selectRule(page, "broad");
    const samplesSection = sectionCard(page, "命中示例");
    await samplesSection.waitFor();
    const sampleButtons = samplesSection.locator('ul button[title="查看全部命中标签"]');
    await waitUntil(async () => (await sampleButtons.count()) > 0, {
      message: "sample title buttons present",
    });
    await sampleButtons.first().click();
    const hopup = hopupLocator(page);
    await hopup.waitFor();
    assert.match(await hopup.innerText(), /broad · 命中标签/);
    const rows = hopup.locator("[data-hit-row]");
    await waitUntil(async () => (await rows.count()) === 3, { message: "sample hop-up rows = 3" });
    assert.equal(await segmentItem(hopup, "全部").getAttribute("data-state"), "checked");
    await hopup.getByRole("button", { name: "关闭", exact: true }).click();
    await waitUntil(async () => (await hopupLocator(page).count()) === 0, { message: "sample hop-up closed" });
  });

  await check("1. no uncaught page errors during the entire browser run", async () => {
    assert.deepEqual(pageErrors, [], "browser pageerror events");
  });
}

main()
  .catch(async (error) => {
    console.error("FATAL:", error);
    results.push({ name: "fatal", ok: false, error: error?.message || String(error) });
    if (pageErrors.length > 0) {
      console.error("PAGE ERRORS:");
      for (const message of pageErrors) console.error(`  - ${message}`);
    }
    if (activePage) {
      await activePage
        .screenshot({ path: path.join(os.tmpdir(), "snapripper-rules-split-fatal.png") })
        .catch(() => {});
      const text = await activePage.locator("body").innerText().catch(() => "");
      console.error(text.slice(-7000));
    }
  })
  .finally(async () => {
    const failures = results.filter((entry) => !entry.ok);
    if (failures.length > 0) {
      console.error(`SUMMARY: ${results.length - failures.length} passed, ${failures.length} failed`);
      for (const failure of failures) console.error(`  - ${failure.name}: ${failure.error}`);
      process.exitCode = 1;
    } else if (results.length > 0) {
      console.log(`SUMMARY: ${results.length} passed, 0 failed`);
      process.exitCode = 0;
    }

    const exitTimer = setTimeout(() => process.exit(process.exitCode || 0), 6000);
    exitTimer.unref();

    if (browser) await browser.close().catch(() => {});
    if (server) {
      try {
        server.closeAllConnections?.();
        server.close();
      } catch {}
    }
    if (app) {
      await Promise.race([app.close().catch(() => {}), delay(3000)]);
    }
    if (serverPort) {
      const listenerPid = findListeningPid(serverPort);
      if (listenerPid && listenerPid !== process.pid) killPidTree(listenerPid);
    }
    for (const pid of spawnedPids) killPidTree(pid);
    spawnedPids.clear();
    restoreNextManagedFiles();
  });
