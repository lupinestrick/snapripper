// Run with: npx --yes --package playwright -c "node tests/aiArchitectPage.browser.cjs"
// Exercises AI Architect page state retention across page switches and the
// accessible chat log region in a headless browser. No real AI calls are made.
const assert = require("node:assert/strict");
const path = require("node:path");
const http = require("node:http");
const candidates = (process.env.PATH || "")
  .split(path.delimiter)
  .map((bin) => path.join(path.dirname(bin), "playwright"));
const packageDir = candidates.find((dir) => require("node:fs").existsSync(path.join(dir, "package.json")));
const { chromium } = packageDir ? require(packageDir) : require("playwright");

const CONFIG_KEY = "snapripper_config_storage_v9";
const SNAPSHOT_KEY = "snapripper-snapshot-storage";
const PORT = 3110;
const BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;

const seededSnapshot = {
  id: "ai-page-ui-test",
  time: 1700000000000,
  panels: {
    main: { id: "main", name: "主面板" },
    work: { id: "work", name: "工作面板" },
  },
  windows: {
    "1": {
      tabs: [
        { id: "1", title: "GitHub Docs", url: "https://github.com/docs", panelId: "main", parentId: -1 },
        { id: "2", title: "GitHub Issues", url: "https://github.com/issues", panelId: "main", parentId: -1 },
        { id: "3", title: "Example", url: "https://example.test/a", panelId: "work", parentId: -1 },
      ],
    },
  },
};

const seededConfig = {
  activePage: "ai",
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
    apiKeys: { deepseek: "sk-seeded-secret" },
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
  aiDropdownSettings: { visibleProviders: ["deepseek"], maxDropdownModels: 8 },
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
  rulesSettings: { rules: [], treatExistingGroupsAsUnit: true, defaultMinThreshold: 2 },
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
  aiTabTags: {},
  aiChatMessages: [
    {
      id: "m1",
      sender: "assistant",
      timestamp: 1,
      text: "已有方案",
      schemes: [
        {
          id: "s1",
          name: "方案 A",
          strategy: "测试",
          categories: [{ name: "分类 A", clusterIds: ["c1"] }],
        },
      ],
      clusterReport: {
        totalTabs: 3,
        nonExemptCount: 3,
        exemptProtectedCount: 0,
        granularity: "balanced",
        clusters: [
          {
            id: "c1",
            labelHint: "GitHub 簇",
            tabIds: ["1", "2"],
            tabCount: 2,
            domains: ["github.com"],
            sampleTitles: ["GitHub Docs", "GitHub Issues"],
            sourcePanelIds: ["main"],
            sourcePanelNames: ["主面板"],
            cohesionReason: "domain_path",
            keywords: [],
          },
        ],
        compressionRatio: 66.7,
        emptyPanelNames: [],
        activePanels: [
          { id: "main", name: "主面板", count: 2, pct: "66.7%" },
          { id: "work", name: "工作面板", count: 1, pct: "33.3%" },
        ],
        treeDepthDistribution: {},
      },
    },
  ],
  aiChatSessions: [],
  activeChatSessionId: null,
  undoStack: [],
  redoStack: [],
};

let app;
let server;
let browser;
const errors = [];

async function main() {
  app = require("next")({
    dev: true,
    dir: process.cwd(),
    hostname: "127.0.0.1",
    port: PORT,
    conf: { distDir: "dist/ai-architect-ui" },
  });
  await app.prepare();
  server = http.createServer(app.getRequestHandler());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, "127.0.0.1", resolve);
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1360, height: 960 } });
  await context.addInitScript(
    ({ CONFIG_KEY, SNAPSHOT_KEY, seededConfig, seededSnapshotStoreState }) => {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({ state: seededConfig, version: 0 }));
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ state: seededSnapshotStoreState, version: 0 }));
    },
    { CONFIG_KEY, SNAPSHOT_KEY, seededConfig, seededSnapshotStoreState }
  );
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(60000);
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 90000 });

  // A11Y(15): chat stream exposes a live log region.
  const log = page.getByRole("log");
  await log.waitFor();
  assert.equal(await log.getAttribute("aria-live"), "polite", "chat log is aria-live polite");
  assert.equal(await log.getAttribute("aria-relevant"), "additions text", "chat log announces additions/text");
  assert.equal(await log.getAttribute("aria-busy"), "false", "idle chat log is not busy");

  // UX(6): unsent draft and panel lock survive page switches.
  const composer = page.locator(".sr-ai-composer-input");
  await composer.fill("我的未发送草稿");
  const scopeButton = page.getByRole("button", { name: "本次会话范围与快捷工具" });
  await scopeButton.click();
  const mainPanelButton = page.getByRole("button", { name: /主面板/ }).first();
  await mainPanelButton.waitFor();
  assert.equal(await mainPanelButton.getAttribute("aria-pressed"), "false", "panel starts unlocked");
  await mainPanelButton.click();
  assert.equal(await mainPanelButton.getAttribute("aria-pressed"), "true", "panel lock exposes aria-pressed");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "规则管理" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "AI 架构师" }).click();
  await page.waitForTimeout(300);
  assert.equal(await composer.inputValue(), "我的未发送草稿", "unsent draft survives page switch");
  if (!(await mainPanelButton.isVisible())) {
    await scopeButton.click();
  }
  assert.equal(await mainPanelButton.getAttribute("aria-pressed"), "true", "locked panel survives page switch");
  await page.keyboard.press("Escape");

  // COR(53): category cards write drag data on dragstart (Firefox requires setData).
  await page.getByRole("button", { name: "蓝图画布" }).click();
  const blueprintDialog = page.getByRole("dialog", { name: /蓝图画布/ });
  await blueprintDialog.waitFor();
  const dragResult = await blueprintDialog.locator('[draggable="true"]').first().evaluate((el) => {
    const dataTransfer = new DataTransfer();
    el.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer }));
    return { data: dataTransfer.getData("text/plain") };
  });
  assert.equal(dragResult.data, "c1", "category card drag writes cluster id to dataTransfer");

  assert.deepEqual(errors, [], `no page errors: ${errors.join("; ")}`);
  console.log("AI Architect page browser checks passed.");
  await browser.close();
  browser = null;
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
