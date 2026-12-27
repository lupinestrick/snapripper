// Theme contrast & confirm-dialog layout browser verification (ticket 08).
// Run with: node tests/themeContrast.browser.cjs (or npx --yes --package playwright -c "node tests/themeContrast.browser.cjs")
// Uses its own isolated Next.js dev server on 3130-3150 and an isolated distDir.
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
const BASE_DEV_PORT = 3130;
const MAX_DEV_PORT = 3150;
const DIST_DIR = "dist/theme-contrast-check";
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

const seededSnapshot = {
  id: "theme-contrast-browser-test",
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

const seededSnapshotState = {
  rawSnapshot: seededSnapshot,
  initialSnapshot: seededSnapshot,
  initialLoadedAt: 1700000000000,
  fileName: "theme-check.json",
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

async function createPage(theme, activePageName) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const config = {
    activePage: activePageName,
    theme,
    catppuccinAccent: "mauve",
    parkAccent: "crimson",
    parkCustomAccent: "#e93d82",
    nordFrostAccent: "default",
    nordAuroraAccent: "none",
    uiSettings: {
      rulesLayoutMode: "list",
      toastMode: "important",
      workbenchDensity: "compact",
      dialogStyleMode: "drawer",
    },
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

async function readTokenContrasts(page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;left:-9999px;top:0;width:10px;height:10px;background-color:var(--accent-solid);color:var(--accent-fg)";
    document.body.appendChild(probe);
    const accent = getComputedStyle(probe);
    const result = {
      accentFg: accent.color,
      accentSolid: accent.backgroundColor,
    };
    probe.style.backgroundColor = "var(--danger)";
    probe.style.color = "var(--danger-fg)";
    const danger = getComputedStyle(probe);
    result.dangerFg = danger.color;
    result.danger = danger.backgroundColor;
    probe.style.backgroundColor = "var(--bg-card)";
    probe.style.color = "var(--text-muted)";
    const muted = getComputedStyle(probe);
    result.muted = muted.color;
    result.card = muted.backgroundColor;
    probe.remove();
    return result;
  });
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

  for (const theme of ["everforest-dark", "park-light"]) {
    const page = await createPage(theme, "settings");
    await page.getByRole("heading", { name: "系统设置", exact: true }).waitFor({ timeout: 120000 });

    await check(`${theme}: resolved theme tokens meet WCAG AA`, async () => {
      assert.equal(
        await page.evaluate(() => document.documentElement.getAttribute("data-dialog-style")),
        "drawer",
        "default dialog style should be drawer"
      );
      const tokens = await readTokenContrasts(page);
      const accent = contrast(tokens.accentFg, tokens.accentSolid);
      const danger = contrast(tokens.dangerFg, tokens.danger);
      const muted = contrast(tokens.muted, tokens.card);
      assert.ok(accent >= 4.5, `accent fg ${tokens.accentFg} on ${tokens.accentSolid}: ${accent.toFixed(2)}:1`);
      assert.ok(danger >= 4.5, `danger fg ${tokens.dangerFg} on ${tokens.danger}: ${danger.toFixed(2)}:1`);
      assert.ok(muted >= 4.5, `muted ${tokens.muted} on ${tokens.card}: ${muted.toFixed(2)}:1`);
      console.log(
        `  ${theme} contrasts: accent=${accent.toFixed(2)} danger=${danger.toFixed(2)} muted=${muted.toFixed(2)}`
      );
    });

    await check(`${theme}: confirm dialog is centered classic layout with readable danger button`, async () => {
      await page.getByRole("button", { name: "清除快照与本地缓存" }).first().click();
      const dialog = page.getByRole("alertdialog", { name: "清除本地缓存" });
      await dialog.waitFor();
      assert.ok(
        (await page.locator('[data-dialog-layout="classic"]').count()) >= 1,
        "confirm dialog positioner should declare data-dialog-layout=classic"
      );
      const box = await dialog.boundingBox();
      assert.ok(box, "confirm dialog should have a bounding box");
      const viewport = page.viewportSize();
      const centerX = box.x + box.width / 2;
      assert.ok(
        Math.abs(centerX - viewport.width / 2) < 30,
        `confirm dialog should be horizontally centered (centerX=${centerX}, viewport=${viewport.width})`
      );
      assert.ok(
        Math.abs(box.y + box.height / 2 - viewport.height / 2) < 60,
        `confirm dialog should be vertically centered (centerY=${box.y + box.height / 2})`
      );
      assert.ok(box.height < viewport.height * 0.6, `confirm dialog should not be full height (${box.height}px)`);
      assert.ok(box.x > 100 && box.x + box.width < viewport.width - 100, "confirm dialog should not hug the right edge");
      const radius = await dialog.evaluate((el) => getComputedStyle(el).borderTopRightRadius);
      assert.ok(parseFloat(radius) >= 10, `confirm dialog should keep rounded corners (got ${radius})`);

      const confirmButton = dialog.getByRole("button", { name: "确认清除" });
      const colors = await confirmButton.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { color: cs.color, backgroundColor: cs.backgroundColor };
      });
      const ratio = contrast(colors.color, colors.backgroundColor);
      assert.ok(
        ratio >= 4.5,
        `destructive confirm button text ${colors.color} on ${colors.backgroundColor} is ${ratio.toFixed(2)}:1`
      );
      console.log(`  ${theme} confirm dialog ${Math.round(box.width)}x${Math.round(box.height)} at x=${Math.round(box.x)}, danger contrast=${ratio.toFixed(2)}`);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" }).catch(() => {});
      await delay(150);
    });

    await check(`${theme}: workbench filter modal opts out of drawer mode`, async () => {
      const workbenchPage = await createPage(theme, "workbench");
      const filterButton = workbenchPage.getByRole("button", { name: "筛选", exact: true });
      await filterButton.waitFor({ timeout: 120000 });
      await filterButton.click();
      const dialog = workbenchPage.getByRole("dialog", { name: "工作台筛选" });
      await dialog.waitFor();
      assert.ok(
        (await workbenchPage.locator('[data-dialog-layout="classic"]').count()) >= 1,
        "workbench filter modal positioner should declare data-dialog-layout=classic"
      );
      const box = await dialog.boundingBox();
      const viewport = workbenchPage.viewportSize();
      assert.ok(box && box.width <= 460, `workbench filter modal should keep compact width (${box && box.width})`);
      assert.ok(box.height < viewport.height * 0.9, `workbench filter modal should not be full height (${box.height}px)`);
      assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) < 30, "workbench filter modal should be centered");
      const radius = await dialog.evaluate((el) => getComputedStyle(el).borderTopRightRadius);
      assert.ok(parseFloat(radius) >= 10, `workbench filter modal should keep rounded corners (got ${radius})`);
      await workbenchPage.keyboard.press("Escape");
      await workbenchPage.context().close();
      activePage = page;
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
