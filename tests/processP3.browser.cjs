// Process / clustering / diff P3 browser verification (ticket 22).
// Run with: node tests/processP3.browser.cjs
// Uses its own isolated Next.js dev server on 3171-3185 and an isolated distDir.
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

function resolveChromiumExecutable() {
  const root = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "ms-playwright") : null;
  if (!root || !fs.existsSync(root)) return undefined;
  const chromiumDirs = fs
    .readdirSync(root)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort()
    .reverse();
  for (const dir of chromiumDirs) {
    for (const candidate of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe"]) {
      const executable = path.join(root, dir, candidate);
      if (fs.existsSync(executable)) return executable;
    }
  }
  return undefined;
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
const MAX_DEV_PORT = 3185;
const DIST_DIR = "dist/process-p3-check";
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

const seededSnapshot = {
  id: "process-p3-browser-test",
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
        { id: "3", title: "Example A", url: "https://example.test/a", panelId: "research", parentId: -1, containerId: "firefox-default" },
        { id: "4", title: "Example B", url: "https://example.test/b", panelId: "research", parentId: -1, containerId: "firefox-default" },
      ],
    },
  },
};

const seededSnapshotState = {
  rawSnapshot: seededSnapshot,
  initialSnapshot: seededSnapshot,
  initialLoadedAt: 1700000000000,
  fileName: "process-p3-check.json",
  rawFileSize: 1024,
  activeWindowId: "1",
  activePanelId: null,
  proportionReport: null,
  aiTabTags: {},
  aiChatMessages: [],
  aiChatSessions: [],
  activeChatSessionId: null,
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
        .screenshot({ path: path.join(os.tmpdir(), `snapripper-process-p3-${safeName}.png`) })
        .catch(() => {});
    }
  }
}

async function createPage({ activePage: pageName = "process", viewport = { width: 1280, height: 800 } } = {}) {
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
      cachedModels: { "test-ai": ["test-model"] },
      pinnedModels: { "test-ai": [] },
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
      rules: [seedRule("rule-a", "规则 A")],
      treatExistingGroupsAsUnit: true,
      defaultMinThreshold: 2,
      crossPanelMerge: true,
      createGroupTabs: true,
    },
    uiSettings: {
      rulesLayoutMode: "list",
      toastMode: "important",
      workbenchDensity: "compact",
      dialogStyleMode: "classic",
      aiChatHistoryLayout: "dropdown",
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
  page.setDefaultTimeout(60000);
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
  browser = await chromium.launch({ headless: true, executablePath: resolveChromiumExecutable() });

  /* 1. Micro-cluster inspector: spinner animates, clear button keeps focus. */
  {
    const page = await createPage({ activePage: "process" });
    const openInspector = page.locator('[title="点击查看与调整预聚类微簇"]').first();
    await openInspector.waitFor({ timeout: 120000 });
    await openInspector.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();

    await check("inspector clear search returns focus to the search input", async () => {
      const input = dialog.getByRole("textbox", { name: "搜索簇 ID、名称、域名或标题" });
      await input.fill("git");
      const clear = dialog.getByRole("button", { name: "清空搜索", exact: true });
      await clear.waitFor();
      await clear.click();
      assert.equal(await input.inputValue(), "");
      const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
      assert.equal(focused, "搜索簇 ID、名称、域名或标题", "clear button must restore focus to the search input");
    });

    await check("inspector AI refine spinner uses a real spin animation", async () => {
      let heldRoute = null;
      await page.route("**/api/ai/proxy", async (route) => {
        heldRoute = route;
      });
      try {
        const refine = dialog.getByRole("button", { name: /AI 精炼/ });
        await refine.click();
        await dialog.getByText("精炼中…").waitFor({ timeout: 30000 });
        const spinner = dialog.locator("svg.animate-spin").first();
        await spinner.waitFor({ timeout: 10000 });
        const animation = await spinner.evaluate((el) => {
          const style = getComputedStyle(el);
          return { name: style.animationName, duration: style.animationDuration };
        });
        assert.notEqual(animation.name, "none", "spinner animation must be defined");
        assert.notEqual(animation.duration, "0s", "spinner animation must keep moving");
        const cancel = dialog.getByRole("button", { name: /取消精炼/ });
        await cancel.click();
      } finally {
        await page.unroute("**/api/ai/proxy").catch(() => {});
        if (heldRoute) {
          await heldRoute.abort().catch(() => {});
        }
      }
    });

    await page.keyboard.press("Escape");
    await page.context().close();
  }

  /* 2. Menu/Popover inside a dialog: portal stays inside Dialog.Content,
        popover is visible and not clipped (UI(11) verification). */
  {
    const page = await createPage({ activePage: "rules" });
    await page.getByRole("button", { name: "AI 生成" }).waitFor({ timeout: 120000 });
    await page.getByRole("button", { name: "AI 生成" }).click();
    const dialog = page.getByRole("dialog", { name: "AI 规则生成助手", exact: true });
    await dialog.waitFor();

    await check("in-dialog history popover stays inside the dialog and is not clipped", async () => {
      await dialog.getByRole("button", { name: "对话历史" }).click();
      const popover = page.locator(".sr-popover").first();
      await popover.waitFor();
      const geometry = await popover.evaluate((el) => {
        const content = el.closest(".sr-dialog-content");
        if (!content) return { insideDialogContent: false };
        const rect = el.getBoundingClientRect();
        const parentRect = content.getBoundingClientRect();
        const style = getComputedStyle(el);
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(centerX, centerY);
        return {
          insideDialogContent: el.parentElement?.closest(".sr-dialog-content") === content,
          inset:
            rect.left >= parentRect.left - 1 &&
            rect.top >= parentRect.top - 1 &&
            rect.right <= parentRect.right + 1 &&
            rect.bottom <= parentRect.bottom + 1,
          visible: style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0,
          hitInside: Boolean(hit && (el.contains(hit) || el === hit)),
        };
      });
      assert.equal(geometry.insideDialogContent, true, "popover portal container should be the dialog content");
      assert.equal(geometry.visible, true, "history popover should be visible");
      assert.equal(geometry.inset, true, "history popover should sit inside the dialog bounds");
      assert.equal(geometry.hitInside, true, "history popover must not be clipped by the dialog surface");
    });

    await page.keyboard.press("Escape");
    await page.context().close();
  }

  /* 3. Overview dialog surface uses the theme dialog tokens (UI(12) verification). */
  {
    const page = await createPage({ activePage: "process" });
    const overviewTrigger = page.locator('button[title^="点击查看快照多维分析"]').first();
    await overviewTrigger.waitFor({ timeout: 120000 });
    await overviewTrigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();

    await check("overview dialog radius/shadow come from theme tokens", async () => {
      const computed = await dialog.evaluate((el) => {
        const root = getComputedStyle(document.documentElement);
        const style = getComputedStyle(el);
        return {
          radius: style.borderRadius,
          radiusToken: root.getPropertyValue("--radius-dialog").trim(),
          shadow: style.boxShadow,
          shadowToken: root.getPropertyValue("--shadow-dialog").trim(),
        };
      });
      assert.equal(computed.radius, computed.radiusToken, "dialog radius should match --radius-dialog");
      assert.notEqual(computed.shadow, "none", "dialog shadow should be present");
      assert.ok(computed.shadowToken.length > 0, "--shadow-dialog token should be defined");
    });

    await page.keyboard.press("Escape");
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
