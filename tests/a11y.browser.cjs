// Accessibility keyboard / dialog / drawer browser verification (ticket 09).
// Run with: node tests/a11y.browser.cjs (or npx --yes --package playwright -c "node tests/themeContrast.browser.cjs")
// Uses its own isolated Next.js dev server on 3151-3170 and an isolated distDir.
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
const BASE_DEV_PORT = 3151;
const MAX_DEV_PORT = 3170;
const DIST_DIR = "dist/a11y-check";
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

function parseRgb(color) {
  const m = String(color).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) throw new Error(`Cannot parse color: ${color}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function luminance(rgb) {
  const lin = (channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function contrast(colorA, colorB) {
  const la = luminance(parseRgb(colorA));
  const lb = luminance(parseRgb(colorB));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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
        .screenshot({ path: path.join(os.tmpdir(), `snapripper-theme-${safeName}.png`) })
        .catch(() => {});
    }
  }
}


const seededSnapshot = {
  id: "a11y-browser-test",
  time: 1700000000000,
  panels: {
    main: { id: "main", name: "Main" },
    research: { id: "research", name: "Research" },
  },
  containers: {
    "firefox-default": { id: "firefox-default", name: "默认容器", color: "blue" },
    work: { id: "work", name: "Work", color: "green" },
  },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "GitHub Docs", url: "https://github.com/docs", panelId: "main", parentId: -1, containerId: "firefox-default" },
        { id: "2", title: "GitHub Issues", url: "https://github.com/issues", panelId: "main", parentId: -1, containerId: "firefox-default" },
        { id: "3", title: "Example A", url: "https://example.test/a", panelId: "research", parentId: -1, containerId: "work" },
        { id: "4", title: "Example B", url: "https://example.test/b", panelId: "research", parentId: -1, containerId: "work" },
      ],
    },
  },
};

const seededSnapshotState = {
  rawSnapshot: seededSnapshot,
  initialSnapshot: seededSnapshot,
  initialLoadedAt: 1700000000000,
  fileName: "a11y-check.json",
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

function seedRule(id, name) {
  return {
    id,
    name,
    enabled: true,
    scope: "all",
    targetScopeId: "",
    matchMode: "all",
    conditions: [{ id: `${id}_c1`, field: "domain", operator: "equals", value: "github.com" }],
    action: { type: "group", createGroup: true },
    minThreshold: 2,
    color: "#3b82f6",
  };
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
        .screenshot({ path: path.join(os.tmpdir(), `snapripper-a11y-${safeName}.png`) })
        .catch(() => {});
    }
  }
}

async function createPage({
  activePage: pageName = "workbench",
  viewport = { width: 1280, height: 800 },
  rulesLayoutMode = "list",
  aiChatHistoryLayout = "sidebar",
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
      apiKey: "test-only",
      apiKeys: { "test-ai": "test-only" },
      baseURLs: {},
      models: {},
      cachedModels: { "test-ai": ["test-model", "test-model-2"] },
      pinnedModels: { "test-ai": ["test-model-2"] },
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
      rules: [seedRule("rule-a", "规则 A"), seedRule("rule-b", "规则 B")],
      treatExistingGroupsAsUnit: true,
      defaultMinThreshold: 2,
      crossPanelMerge: true,
      createGroupTabs: true,
    },
    uiSettings: {
      rulesLayoutMode,
      toastMode: "important",
      workbenchDensity: "compact",
      dialogStyleMode: "classic",
      aiChatHistoryLayout,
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

  /* 1. Mobile sidebar drawer: dialog semantics, focus trap, scroll lock, focus restore */
  {
    const page = await createPage({ activePage: "workbench", viewport: { width: 390, height: 820 } });
    const trigger = page.getByRole("button", { name: "打开导航栏" });
    await trigger.waitFor({ timeout: 120000 });

    await check("mobile drawer: opens as named modal dialog with focus trap, scroll lock, and focus restore", async () => {
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "导航" });
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute("aria-modal"), "true", "drawer should be aria-modal");
      assert.equal(
        await page.evaluate(
          () =>
            document.body.hasAttribute("data-scroll-locked") ||
            document.body.style.overflow === "hidden" ||
            getComputedStyle(document.body).overflow === "hidden"
        ),
        true,
        "body scroll should be locked while drawer is open"
      );
      const focusInside = await page.evaluate(() => {
        const panel = document.querySelector('[role="dialog"][aria-label="导航"]');
        return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
      });
      assert.ok(focusInside, "focus should move into the drawer when opened");

      for (let i = 0; i < 10; i++) {
        await page.keyboard.press("Tab");
        const inside = await page.evaluate(() => {
          const panel = document.querySelector('[role="dialog"][aria-label="导航"]');
          return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
        });
        assert.ok(inside, `Tab #${i + 1} should stay trapped inside the drawer`);
      }
      await page.keyboard.press("Shift+Tab");
      const insideAfterShiftTab = await page.evaluate(() => {
        const panel = document.querySelector('[role="dialog"][aria-label="导航"]');
        return Boolean(panel && document.activeElement && panel.contains(document.activeElement));
      });
      assert.ok(insideAfterShiftTab, "Shift+Tab should stay trapped inside the drawer");

      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      assert.equal(
        await page.evaluate(
          () =>
            document.body.hasAttribute("data-scroll-locked") ||
            document.body.style.overflow === "hidden"
        ),
        false,
        "body scroll should be restored after closing the drawer"
      );
      const restoredLabel = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || "");
      assert.equal(restoredLabel, "打开导航栏", `focus should return to the drawer trigger (got ${restoredLabel})`);
    });

    await page.context().close();
  }

  /* 2. Desktop: close button names, icon tool buttons, batch bar, overview donut */
  {
    const page = await createPage({ activePage: "workbench" });
    await page.getByRole("button", { name: "工作台设置" }).waitFor({ timeout: 120000 });

    await check("workbench settings modal close button is named 关闭", async () => {
      await page.getByRole("button", { name: "工作台设置" }).click();
      const dialog = page.getByRole("dialog", { name: "工作台设置" });
      await dialog.waitFor();
      const close = dialog.getByRole("button", { name: "关闭" });
      assert.equal(await close.count(), 1, "dialog should expose exactly one button named 关闭");
      await close.click();
      await dialog.waitFor({ state: "detached" });
    });

    await check("workbench filter modal close button is named 关闭", async () => {
      await page.getByRole("button", { name: "筛选", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "工作台筛选" });
      await dialog.waitFor();
      assert.equal(await dialog.getByRole("button", { name: "关闭" }).count(), 1);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    });

    await check("batch bar cancel-selection icon button is named and keyboard reachable", async () => {
      await page.locator('[role="treeitem"]').first().click();
      const cancel = page.getByRole("button", { name: "取消选择" });
      await cancel.waitFor();
      assert.equal(await cancel.getAttribute("aria-label"), "取消选择");
      await cancel.focus();
      await page.keyboard.press("Enter");
      await cancel.waitFor({ state: "detached" });
    });

    await check("overview donut segments are keyboard-triggerable buttons with names", async () => {
      await page.locator('button[title*="快照多维分析"]').first().click();
      const dialog = page.getByRole("dialog", { name: "快照多维分析" });
      await dialog.waitFor();
      assert.ok((await dialog.getByRole("button", { name: "关闭" }).count()) >= 1, "overview close button should be named");
      await page.getByRole("tab", { name: "域名与容器" }).click();
      const segment = page.locator("circle.sr-donut-segment").first();
      await segment.waitFor();
      assert.equal(await segment.getAttribute("role"), "button");
      assert.equal(await segment.getAttribute("tabindex"), "0");
      const label = await segment.getAttribute("aria-label");
      assert.ok(label && label.includes("默认容器"), `segment should have an accessible name (got ${label})`);
      await segment.focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "detached" });
      await page.getByText(/容器:/).first().waitFor();
    });

    await page.context().close();
  }

  /* 3. Rule grid cards: explicit switch, no card misclick, keyboard drag handle */
  {
    const page = await createPage({ activePage: "rules", rulesLayoutMode: "grid" });
    await page.getByRole("heading", { name: "规则管理", exact: true }).waitFor({ timeout: 120000 });

    await check("rule grid card exposes an explicit switch and does not toggle on card click", async () => {
      const switchControl = page.getByRole("switch", { name: "启用规则「规则 A」" });
      await switchControl.waitFor();
      const before = (await switchControl.getAttribute("aria-checked")) === "true";
      await switchControl.focus();
      await page.keyboard.press("Space");
      await page.waitForFunction(
        ({ sel, expected }) => {
          const el = document.querySelector(sel);
          return el && el.getAttribute("aria-checked") === String(expected);
        },
        { sel: '[role="switch"][aria-label="启用规则「规则 A」"]', expected: !before }
      );
      await page.waitForTimeout(150);
      const afterKey = (await switchControl.getAttribute("aria-checked")) === "true";
      assert.notEqual(afterKey, before, "Space on the explicit switch should toggle the rule");

      // Clicking the card title area must not toggle the rule (explicit control avoids misclicks).
      await page.getByText("规则 A", { exact: true }).first().click();
      await page.waitForTimeout(150);
      const afterCardClick = (await switchControl.getAttribute("aria-checked")) === "true";
      assert.equal(afterCardClick, afterKey, "clicking the card body should not toggle the rule");
    });

    await check("rule grid drag handle is a focusable button with ArrowUp/ArrowDown reorder", async () => {
      const handles = page.locator("[data-rule-grid-handle]");
      assert.equal(await handles.count(), 2);
      const orderBefore = await handles.evaluateAll((els) => els.map((el) => el.getAttribute("data-rule-grid-handle")));
      assert.deepEqual(orderBefore, ["rule-a", "rule-b"]);
      const firstHandle = page.locator('[data-rule-grid-handle="rule-a"]');
      assert.equal(await firstHandle.evaluate((el) => el.tagName), "BUTTON");
      await firstHandle.focus();
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(() => {
        const first = document.querySelector("[data-rule-grid-handle]");
        return first && first.getAttribute("data-rule-grid-handle") === "rule-b";
      });
      const orderAfter = await handles.evaluateAll((els) => els.map((el) => el.getAttribute("data-rule-grid-handle")));
      assert.deepEqual(orderAfter, ["rule-b", "rule-a"]);
    });

    await page.context().close();
  }

  /* 4. AI page: undo name, model rows, session rows, micro-cluster rows */
  {
    const page = await createPage({ activePage: "ai", aiChatHistoryLayout: "dropdown" });
    await page.getByRole("button", { name: "撤销" }).waitFor({ timeout: 120000 });

    await check("AI undo icon button is named 撤销", async () => {
      const undo = page.getByRole("button", { name: "撤销" });
      assert.equal(await undo.getAttribute("aria-label"), "撤销");
    });

    await check("model rows are keyboard-selectable buttons exposing aria-pressed", async () => {
      await page.locator('button[title="切换供应商与模型"]').click();
      const rows = page.locator('button[aria-label^="选择模型"]');
      await rows.first().waitFor();
      assert.equal(await rows.count(), 2);
      const rowFor = (m) => page.locator(`button[aria-label="选择模型 ${m}"]`);
      assert.equal(await rowFor("test-model").getAttribute("aria-pressed"), "true");
      assert.equal(await rowFor("test-model-2").getAttribute("aria-pressed"), "false");
      await rowFor("test-model-2").focus();
      await page.keyboard.press("Enter");
      await rows.first().waitFor({ state: "detached" });
      await page.locator('button[title="切换供应商与模型"]').click();
      await rows.first().waitFor();
      assert.equal(await rowFor("test-model-2").getAttribute("aria-pressed"), "true");
      await page.keyboard.press("Escape");
    });

    await check("AI session rows are keyboard-selectable buttons exposing aria-pressed", async () => {
      await page.getByRole("button", { name: "对话历史" }).click();
      const other = page.getByRole("button", { name: "另一个", exact: true });
      await other.waitFor();
      assert.equal(await other.getAttribute("aria-pressed"), "false");
      await other.focus();
      await page.keyboard.press("Enter");
      await other.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "对话历史" }).click();
      const otherAgain = page.getByRole("button", { name: "另一个", exact: true });
      await otherAgain.waitFor();
      assert.equal(await otherAgain.getAttribute("aria-pressed"), "true");
      await page.keyboard.press("Escape");
    });

    await check("micro-cluster rows expose expanded state and toggle with Enter", async () => {
      const openInspector = page.locator('button[title="点击查看与调整预聚类微簇"]');
      await openInspector.waitFor();
      await openInspector.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert.ok((await dialog.getByRole("button", { name: "关闭" }).count()) >= 1, "inspector close button should be named");
      const firstRow = dialog.locator('[role="button"][aria-expanded]').first();
      await firstRow.waitFor();
      assert.equal(await firstRow.getAttribute("aria-expanded"), "false");
      await firstRow.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const row = document.querySelector('[role="dialog"] [role="button"][aria-expanded]');
        return row && row.getAttribute("aria-expanded") === "true";
      });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    });

    await page.context().close();
  }

  /* 5. Settings theme family cards */
  {
    const page = await createPage({ activePage: "settings" });
    await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor({ timeout: 120000 });

    await check("theme family cards are keyboard-selectable buttons exposing aria-pressed", async () => {
      const everforest = page.getByRole("button", { name: /Everforest/ }).first();
      const park = page.getByRole("button", { name: /Park Neutral/ }).first();
      await everforest.waitFor();
      assert.equal(await everforest.getAttribute("aria-pressed"), "false");
      assert.equal(await park.getAttribute("aria-pressed"), "true");
      await everforest.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => {
        const btn = Array.from(document.querySelectorAll("button[aria-pressed]")).find((el) =>
          (el.textContent || "").includes("Everforest")
        );
        return btn && btn.getAttribute("aria-pressed") === "true";
      });
      assert.equal(await park.getAttribute("aria-pressed"), "false");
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
