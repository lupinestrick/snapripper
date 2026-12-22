// Narrow-viewport browser verification for ticket 20 (rules P3).
// Run with: node tests/rulesP3.browser.cjs (Playwright resolved from PATH or the npx cache).
// Uses an isolated Next.js dev server + distDir and restores tsconfig.json / next-env.d.ts afterwards.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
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

const { chromium } = (() => {
  try {
    return resolvePlaywright();
  } catch (error) {
    console.error("FAIL: Playwright could not be resolved:", error && error.message);
    process.exit(1);
  }
})();

const PROJECT_ROOT = path.resolve(__dirname, "..");
const DIST_DIR = "dist/rules-p3-check";
const BASE_PORT = 3126;
const MAX_PORT = 3140;
const CONFIG_KEY = "snapripper_config_storage_v9";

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
  ],
  defaultMinThreshold: 2,
  treatExistingGroupsAsUnit: true,
};

const snapshot = {
  id: "rules-p3-browser-test",
  time: 0,
  panels: { main: { id: "main", name: "Main" } },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "Docs Home", url: "https://github.com/docs", panelId: "main", parentId: -1 },
        { id: "2", title: "Issues", url: "https://github.com/issues", panelId: "main", parentId: -1 },
      ],
    },
  },
};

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

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function pickFreePort() {
  for (let port = BASE_PORT; port <= MAX_PORT; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free port in ${BASE_PORT}..${MAX_PORT}`);
}

let app = null;
let server = null;
let serverPort = null;
let browser = null;
let page = null;
const pageErrors = [];

async function startServer() {
  installDistDirOverride();
  const port = await pickFreePort();
  const candidateApp = require("next")({
    dev: true,
    dir: PROJECT_ROOT,
    hostname: "127.0.0.1",
    port,
    conf: { distDir: DIST_DIR },
  });
  let candidateServer = null;
  await candidateApp.prepare();
  candidateServer = http.createServer(candidateApp.getRequestHandler());
  await new Promise((resolve, reject) => {
    candidateServer.once("error", reject);
    candidateServer.once("listening", resolve);
    candidateServer.listen(port, "127.0.0.1");
  });
  return { app: candidateApp, server: candidateServer, port };
}

async function main() {
  snapshotNextManagedFiles();
  ({ app, server, port: serverPort } = await startServer());
  console.log(`INFO: isolated Next.js server on http://127.0.0.1:${serverPort}`);

  browser = await chromium.launch({ channel: "chrome", headless: true }).catch(() =>
    chromium.launch({ headless: true })
  );
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(
    ({ seededSettings, seededSnapshot, configKey }) => {
      localStorage.setItem(
        configKey,
        JSON.stringify({
          state: {
            activePage: "rules",
            theme: "park-light",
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
            uiSettings: { rulesLayoutMode: "grid", toastMode: "important" },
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
    { seededSettings: settings, seededSnapshot: snapshot, configKey: CONFIG_KEY }
  );
  page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${serverPort}`, { waitUntil: "networkidle", timeout: 180000 });
  await page.getByRole("heading", { name: "规则管理", exact: true }).waitFor({ timeout: 120000 });

  // UI(10): URL tester stays inside the narrow viewport.
  await page.getByRole("button", { name: "单条 URL / 标题规则测试", exact: true }).click();
  const urlInput = page.locator('input[aria-label="测试 URL"]');
  await urlInput.waitFor();
  const testerGrid = page.locator("[data-rule-tester-grid]");
  const testerFit = await testerGrid.evaluate((el) => ({
    clientWidth: el.clientWidth,
    scrollWidth: el.scrollWidth,
    right: el.getBoundingClientRect().right,
  }));
  assert.ok(testerFit.scrollWidth <= testerFit.clientWidth + 1, "URL 测试区不得横向溢出");
  assert.ok(testerFit.right <= 390 + 1, "URL 测试区不得超出窄屏视口");
  const urlBox = await urlInput.boundingBox();
  const titleBox = await page.locator('input[aria-label="测试标题"]').boundingBox();
  assert.ok(urlBox && urlBox.width >= 180, `URL 输入不得被挤压（实际 ${urlBox && urlBox.width}）`);
  assert.ok(titleBox && titleBox.width >= 180, `标题输入不得被挤压（实际 ${titleBox && titleBox.width}）`);
  console.log(`PASS: URL tester fits 390px viewport (input widths ${Math.round(urlBox.width)}/${Math.round(titleBox.width)})`);

  // UI(7): the rule editor condition row stacks value below field/operator.
  await page.getByRole("button", { name: "添加规则", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建规则", exact: true });
  await editor.waitFor();
  const row = editor.locator("[data-condition-row]").first();
  await row.waitFor();
  const rowFit = await row.evaluate((el) => ({ clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
  assert.ok(rowFit.scrollWidth <= rowFit.clientWidth + 1, "条件行不得横向溢出");
  const valueInput = editor.locator('input[aria-label="条件 1 的值"]');
  const fieldSelect = editor.locator('[aria-label="条件 1 字段"]').first();
  const valueBox = await valueInput.boundingBox();
  const fieldBox = await fieldSelect.boundingBox();
  assert.ok(valueBox && valueBox.width >= 200, `窄屏下条件值输入不得被挤压（实际 ${valueBox && valueBox.width}）`);
  assert.ok(fieldBox && valueBox.y > fieldBox.y + fieldBox.height - 2, "条件值输入应堆叠在字段/操作符下一行");
  console.log(`PASS: condition value input stacks full-width (value ${Math.round(valueBox.width)}px, field ${Math.round(fieldBox.width)}px)`);

  assert.deepEqual(pageErrors, [], "浏览器不能出现未处理的运行时错误");
  console.log("PASS: no uncaught page errors");
}

main()
  .catch(async (error) => {
    console.error("FAIL:", error && error.message ? error.message : error);
    if (page) {
      await page.screenshot({ path: path.join(require("node:os").tmpdir(), "snapripper-rules-p3-failure.png") }).catch(() => {});
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    const cleanup = setTimeout(() => process.exit(process.exitCode || 0), 4000);
    cleanup.unref();
    if (browser) await browser.close().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      server.close();
    }
    if (app) await app.close().catch(() => {});
    restoreNextManagedFiles();
  });
