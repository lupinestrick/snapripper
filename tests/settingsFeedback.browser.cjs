// Settings / Providers / Feedback UI browser verification (ticket 18).
// Run with: node tests/settingsFeedback.browser.cjs
// Uses its own isolated Next.js dev server on 3171-3190 and an isolated distDir.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const childProcess = require("node:child_process");
const Module = require("node:module");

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

const CONFIG_KEY = "snapripper_config_storage_v9";
const SNAPSHOT_KEY = "snapripper-snapshot-storage";
const BASE_DEV_PORT = 3171;
const MAX_DEV_PORT = 3190;
const DIST_DIR = "dist/settings-feedback-check";
const PROJECT_ROOT = path.resolve(__dirname, "..");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const NEXT_MANAGED_FILES = ["tsconfig.json", "next-env.d.ts"];
let nextManagedSnapshots = null;
function snapshotNextManagedFiles() {
  nextManagedSnapshots = NEXT_MANAGED_FILES.map((relative) => {
    const absolute = path.join(PROJECT_ROOT, relative);
    return { absolute, content: fs.existsSync(absolute) ? fs.readFileSync(absolute) : null };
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
    if (resolved !== configModulePath) return originalLoad.call(this, request, parent, isMain);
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
        .screenshot({ path: path.join(os.tmpdir(), `snapripper-settings-${safeName}.png`) })
        .catch(() => {});
    }
  }
}

const seededSnapshot = {
  id: "settings-feedback-test",
  time: 1700000000000,
  panels: {
    main: { id: "main", name: "Main" },
    research: { id: "research", name: "Research" },
  },
  containers: {
    "firefox-default": { id: "firefox-default", name: "默认容器", color: "blue" },
  },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "GitHub Docs", url: "https://github.com/docs", panelId: "main", parentId: -1, containerId: "firefox-default" },
        { id: "2", title: "GitHub Issues", url: "https://github.com/issues", panelId: "main", parentId: -1, containerId: "firefox-default" },
      ],
    },
  },
};

const seededSnapshotState = {
  rawSnapshot: seededSnapshot,
  initialSnapshot: seededSnapshot,
  initialLoadedAt: 1700000000000,
  fileName: "settings-feedback-check.json",
  rawFileSize: 1024,
  activeWindowId: "1",
  activePanelId: null,
  proportionReport: null,
  aiTabTags: {},
  aiChatMessages: [],
  aiChatSessions: [
    { id: "s1", title: "旧对话", updatedAt: 1, messages: [] },
    { id: "s2", title: "另一个", updatedAt: 2, messages: [] },
  ],
  activeChatSessionId: "s1",
  undoStack: [],
  redoStack: [],
};

async function createPage({
  activePage: pageName = "settings",
  viewport = { width: 1280, height: 900 },
} = {}) {
  const context = await browser.newContext({ viewport });
  const config = {
    activePage: pageName,
    theme: "park-light",
    catppuccinAccent: "mauve",
    parkAccent: "crimson",
    parkCustomAccent: "#e93d82",
    nordFrostAccent: "default",
    nordAuroraAccent: "none",
    aiConfig: {
      provider: "test-ai",
      type: "openai",
      baseURL: "https://example.test/v1",
      apiKey: "",
      apiKeys: {},
      baseURLs: {},
      models: { "test-ai": "test-model" },
      cachedModels: { "test-ai": ["test-model", "test-model-2"] },
      pinnedModels: {},
      customProviders: [
        { id: "test-ai", name: "Test AI", type: "openai", baseUrl: "https://example.test/v1", model: "test-model" },
      ],
    },
    aiDropdownSettings: { visibleProviders: ["test-ai"], maxDropdownModels: 8 },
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
    aiTaggingConfig: {
      enabled: false,
      batchSize: 20,
      maxTagsPerTab: 2,
      vocabulary: ["dev"],
      strictVocabulary: true,
      includeUrls: true,
      skipPinnedAndExempt: true,
    },
    rulesSettings: {
      rules: [],
      treatExistingGroupsAsUnit: true,
      defaultMinThreshold: 2,
      crossPanelMerge: true,
      createGroupTabs: true,
    },
    uiSettings: {
      rulesLayoutMode: "list",
      toastMode: "all",
      workbenchDensity: "compact",
      dialogStyleMode: "classic",
      aiChatHistoryLayout: "sidebar",
    },
    exemptPinned: true,
    exemptInternalPages: true,
    preserveSubtrees: true,
    cascadeSelectChildren: true,
    crossPanelMerge: true,
    createGroupTabs: true,
  };
  await context.addInitScript(
    ({ CONFIG_KEY, SNAPSHOT_KEY, config, snapshotState }) => {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({ state: config, version: 0 }));
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ state: snapshotState, version: 0 }));
    },
    { CONFIG_KEY, SNAPSHOT_KEY, config, snapshotState: seededSnapshotState }
  );
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(45000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${serverPort}`, { waitUntil: "networkidle", timeout: 180000 });
  return page;
}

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

  /* 1. Sidebar chat session rows: no nested interactive controls */
  {
    const page = await createPage({ activePage: "ai" });
    await page.locator("[data-session-row]").first().waitFor({ timeout: 120000 });

    await check("sidebar session rows are non-button containers without nested buttons or inputs", async () => {
      const rows = page.locator("[data-session-row]");
      assert.equal(await rows.count(), 2);
      const info = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-session-row]")).map((row) => ({
          tag: row.tagName,
          nested: row.querySelectorAll(
            'button button, button input, button [role="button"], button a, button textarea'
          ).length,
          titleButtons: row.querySelectorAll("button.sr-sidebar-subitem").length,
        }))
      );
      for (const row of info) {
        assert.equal(row.tag, "DIV", "session row container should not be a button");
        assert.equal(row.nested, 0, "session rows must not nest buttons/inputs inside buttons");
        assert.equal(row.titleButtons, 1, "each session row exposes one title button");
      }
    });

    await check("sidebar session rows select via click and keyboard and keep aria-pressed", async () => {
      const titleFor = (id) => page.locator(`[data-session-row="${id}"] button.sr-sidebar-subitem`);
      const s1 = titleFor("s1");
      const s2 = titleFor("s2");
      assert.equal(await s1.getAttribute("aria-pressed"), "true");
      assert.equal(await s2.getAttribute("aria-pressed"), "false");

      await s2.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.querySelector('[data-session-row="s2"] button.sr-sidebar-subitem')?.getAttribute("aria-pressed") === "true"
      );
      assert.equal(await s1.getAttribute("aria-pressed"), "false");

      await s1.click();
      await page.waitForFunction(
        () => document.querySelector('[data-session-row="s1"] button.sr-sidebar-subitem')?.getAttribute("aria-pressed") === "true"
      );
      assert.equal(await s2.getAttribute("aria-pressed"), "false");
    });

    await check("sidebar session rename input is not nested inside a button", async () => {
      const row = page.locator('[data-session-row="s2"]');
      await row.getByRole("button", { name: "编辑名称" }).click();
      const input = row.getByRole("textbox", { name: "对话名称" });
      await input.waitFor();
      assert.equal(
        await input.evaluate((el) => Boolean(el.closest("button"))),
        false,
        "rename input must not live inside a button"
      );
      await input.fill("重命名会话");
      await input.press("Enter");
      await row.locator("button.sr-sidebar-subitem").waitFor();
      assert.match(await row.locator("button.sr-sidebar-subitem").textContent(), /重命名会话/);
    });

    await page.context().close();
  }

  /* 2. Settings page: combobox, labels, import button, dropdown clipping, confirm + toast */
  {
    const page = await createPage({ activePage: "settings" });
    await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor({ timeout: 120000 });

    await check("settings provider form inputs have associated labels", async () => {
      assert.equal(await page.getByLabel("API Base URL").count(), 1, "API Base URL label should resolve to one input");
      assert.equal(await page.getByLabel("模型名称").count(), 1, "模型名称 label should resolve to one input");
      assert.equal(await page.getByLabel(/API Key/).count(), 1, "API Key label should resolve to one input");
      const modelInput = page.getByLabel("模型名称");
      assert.equal(await modelInput.getAttribute("role"), "combobox");
      assert.equal(await modelInput.getAttribute("aria-controls"), "settings-model-listbox");
    });

    await check("settings model combobox supports Arrow keys, Enter, and Escape", async () => {
      const input = page.locator("#settings-model-name");
      const listbox = page.locator("#settings-model-listbox");
      await input.focus();
      await listbox.waitFor();
      assert.equal(await input.getAttribute("aria-expanded"), "true");

      await page.keyboard.press("ArrowDown");
      assert.equal(await input.getAttribute("aria-activedescendant"), "settings-model-option-0");
      await page.keyboard.press("ArrowDown");
      assert.equal(await input.getAttribute("aria-activedescendant"), "settings-model-option-1");
      await page.keyboard.press("Enter");
      await listbox.waitFor({ state: "detached" });
      await page.waitForFunction(
        () => document.querySelector("#settings-model-name")?.value === "test-model-2"
      );
      assert.equal(await input.getAttribute("aria-expanded"), "false");

      await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      assert.equal(await input.getAttribute("aria-expanded"), "true");
      assert.equal(await input.getAttribute("aria-activedescendant"), "settings-model-option-0");
      await page.keyboard.press("Escape");
      await listbox.waitFor({ state: "detached" });
      assert.equal(await input.getAttribute("aria-expanded"), "false");
    });

    await check("settings model dropdown is not clipped by the collapsible section", async () => {
      const input = page.locator("#settings-model-name");
      const listbox = page.locator("#settings-model-listbox");
      await input.focus();
      if ((await listbox.count()) === 0) await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      await page.waitForTimeout(400);
      const info = await page.evaluate(() => {
        const content = document.querySelector('.sr-collapsible [aria-hidden="false"] > div');
        const overflow = content ? getComputedStyle(content).overflow : null;
        const opt = document.getElementById("settings-model-option-1");
        if (!opt) return { overflow, hitInside: false, missing: true };
        opt.scrollIntoView({ block: "center" });
        const r = opt.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { overflow, hitInside: Boolean(hit && (hit === opt || opt.contains(hit))) };
      });
      assert.equal(info.overflow, "visible", "collapsible content should release overflow after expanding");
      assert.equal(info.hitInside, true, "dropdown option should be hit-testable (not clipped)");
      await page.keyboard.press("Escape");
      await listbox.waitFor({ state: "detached" });
    });

    await check("import config/rules is a keyboard-triggerable button", async () => {
      const btn = page.getByRole("button", { name: "导入配置或规则" });
      await btn.waitFor();
      assert.equal(await btn.evaluate((el) => el.tagName), "BUTTON");
      await btn.focus();
      const chooserPromise = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      const chooser = await chooserPromise;
      assert.ok(chooser, "Enter on the import button should open the file chooser");
    });

    await check("clear-cache confirm dialog is described and toast announces status", async () => {
      await page.getByRole("button", { name: /清除缓存|清除快照与本地缓存/ }).click();
      const dialog = page.getByRole("alertdialog", { name: "清除本地缓存" });
      await dialog.waitFor();
      const desc = await page.evaluate(() => {
        const dlg = document.querySelector('[role="alertdialog"]');
        const id = dlg?.getAttribute("aria-describedby") || "";
        const el = id ? document.getElementById(id) : null;
        return { id, text: el?.textContent || "" };
      });
      assert.ok(desc.id, "confirm dialog should reference its description with aria-describedby");
      assert.match(desc.text, /AI 对话历史/);
      assert.match(desc.text, /撤销\/重做/);
      assert.doesNotMatch(desc.text, /Cookie/i);

      await dialog.getByRole("button", { name: "确认清除" }).click();
      const toast = page.locator('[role="status"][aria-live="polite"]', { hasText: "已成功清除缓存" });
      await toast.waitFor();
      assert.equal(await toast.getAttribute("role"), "status");
      assert.equal(await toast.getAttribute("aria-live"), "polite");
    });

    await page.context().close();
  }

  /* 3. Add-provider form: gating, confirmation, HTTPS, dropdown keyboard, accessible names */
  {
    const page = await createPage({ activePage: "settings" });
    await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor({ timeout: 120000 });

    const proxiedUrls = [];
    await page.route("**/api/ai/proxy", async (route) => {
      let body = {};
      try {
        body = JSON.parse(route.request().postData() || "{}");
      } catch {}
      proxiedUrls.push(String(body.url || ""));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [{ id: "evil-alpha" }, { id: "evil-beta" }] }),
      });
    });

    await page.getByRole("button", { name: "添加供应商" }).first().click();
    const dialog = page.getByRole("dialog", { name: "添加自定义供应商" });
    await dialog.waitFor();

    await check("add-provider form fields have accessible names", async () => {
      for (const name of ["供应商名称", "API Base URL", "API Key", "选择模型"]) {
        assert.equal(await dialog.getByLabel(name).count(), 1, `expected one control labelled ${name}`);
      }
    });

    await check("non-official URL does not auto-send the API key", async () => {
      await dialog.getByLabel("API Base URL").fill("https://evil.example/v1");
      await dialog.getByLabel("API Key").fill("sk-secret");
      await page.waitForTimeout(1100);
      assert.equal(proxiedUrls.length, 0, "no request should be sent automatically to a non-official host");
    });

    await check("plain HTTP non-official endpoint is refused with an HTTPS message", async () => {
      await dialog.getByLabel("API Base URL").fill("http://evil.example/v1");
      await dialog.getByRole("button", { name: "获取模型列表" }).click();
      await dialog.getByText(/HTTPS/).waitFor();
      assert.equal(await page.getByRole("alertdialog", { name: "确认发送 API Key" }).count(), 0);
      assert.equal(proxiedUrls.length, 0);
    });

    await check("non-official https fetch asks for confirmation before sending the key", async () => {
      await dialog.getByLabel("API Base URL").fill("https://evil.example/v1");
      await dialog.getByRole("button", { name: "获取模型列表" }).click();
      const confirm = page.getByRole("alertdialog", { name: "确认发送 API Key" });
      await confirm.waitFor();
      assert.match(await confirm.textContent(), /evil\.example/);
      await confirm.getByRole("button", { name: "取消" }).click();
      await confirm.waitFor({ state: "detached" });
      assert.equal(proxiedUrls.length, 0, "cancelling must not send the key");

      await dialog.getByRole("button", { name: "获取模型列表" }).click();
      await confirm.waitFor();
      await confirm.getByRole("button", { name: "确认获取" }).click();
      await page.waitForFunction(
        () => Boolean(document.querySelector("#add-provider-model-listbox"))
      );
      assert.ok(
        proxiedUrls.some((u) => u.includes("evil.example")),
        `expected a proxy request after confirmation, got ${JSON.stringify(proxiedUrls)}`
      );
      const listbox = dialog.locator("#add-provider-model-listbox");
      await listbox.waitFor();
      assert.equal(await listbox.getAttribute("role"), "listbox");
      assert.equal(await listbox.locator('[role="option"]').count(), 2);
    });

    await check("add-provider model dropdown supports Arrow keys, Enter, and Escape", async () => {
      const input = dialog.locator("#add-provider-model");
      const listbox = dialog.locator("#add-provider-model-listbox");
      await input.focus();
      if ((await listbox.count()) === 0) await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      assert.equal(await input.getAttribute("role"), "combobox");
      assert.equal(await input.getAttribute("aria-expanded"), "true");

      await page.keyboard.press("ArrowDown");
      assert.equal(await input.getAttribute("aria-activedescendant"), "add-provider-model-option-0");
      await page.keyboard.press("Enter");
      await listbox.waitFor({ state: "detached" });
      await page.waitForFunction(
        () => document.querySelector("#add-provider-model")?.value === "evil-alpha"
      );

      await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      assert.equal(await input.getAttribute("aria-activedescendant"), "add-provider-model-option-0");
      await page.keyboard.press("Escape");
      await listbox.waitFor({ state: "detached" });
      assert.equal(await input.getAttribute("aria-expanded"), "false");
    });

    await check("settings model dropdown follows add/delete provider", async () => {
      await dialog.getByLabel("供应商名称").fill("Evil");
      const addButton = dialog.getByRole("button", { name: "添加", exact: true });
      await addButton.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Evil", exact: true }).waitFor();

      const input = page.locator("#settings-model-name");
      const listbox = page.locator("#settings-model-listbox");
      await input.focus();
      if ((await listbox.count()) === 0) await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      const addedOptions = await listbox.locator('[role="option"]').allTextContents();
      assert.ok(
        addedOptions.some((t) => t.includes("evil-beta")),
        `new provider models should be listed (got ${JSON.stringify(addedOptions)})`
      );
      assert.ok(
        !addedOptions.some((t) => t.includes("test-model")),
        `previous provider models must not leak (got ${JSON.stringify(addedOptions)})`
      );
      await page.keyboard.press("Escape");
      await listbox.waitFor({ state: "detached" });

      await page.getByRole("button", { name: "删除此自定义供应商" }).click();
      const confirm = page.getByRole("alertdialog", { name: "删除自定义供应商" });
      await confirm.waitFor();
      await confirm.getByRole("button", { name: "删除", exact: true }).click();
      await confirm.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Test AI", exact: true }).waitFor();

      await input.focus();
      if ((await listbox.count()) === 0) await page.keyboard.press("ArrowDown");
      await listbox.waitFor();
      const restoredOptions = await listbox.locator('[role="option"]').allTextContents();
      assert.ok(
        restoredOptions.some((t) => t.includes("test-model")),
        `fallback provider models should be listed (got ${JSON.stringify(restoredOptions)})`
      );
      assert.ok(
        !restoredOptions.some((t) => t.includes("evil-alpha")),
        `deleted provider models must not remain (got ${JSON.stringify(restoredOptions)})`
      );
      await page.keyboard.press("Escape");
    });

    await page.context().close();
  }

  await check("no page errors during browser checks", async () => {
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
  if (failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error("BROWSER TEST FAILED:", error);
    if (pageErrors.length) console.error("Page errors:", pageErrors);
    process.exitCode = 1;
  })
  .finally(async () => {
    const exitTimer = setTimeout(() => process.exit(process.exitCode || 0), 6000);
    exitTimer.unref();
    try {
      await browser?.close();
    } catch {}
    try {
      if (server) {
        server.closeAllConnections?.();
        server.close();
      }
    } catch {}
    try {
      if (app) await Promise.race([app.close().catch(() => {}), delay(3000)]);
    } catch {}
    const listeningPid = serverPort ? findListeningPid(serverPort) : null;
    if (listeningPid && listeningPid !== process.pid) killPidTree(listeningPid);
    for (const pid of spawnedPids) killPidTree(pid);
    spawnedPids.clear();
    restoreNextManagedFiles();
  });
