import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type {
  AIConfig,
  AIChatMessage,
  ClusterCompressionReport,
  ReorganizationScheme,
  TabMicroCluster,
} from "../src/types/ai";
import type { SideberySnapshot } from "../src/types/sidebery";
import { shouldSubmitOnEnter } from "../src/utils/imeSubmit";
import {
  buildDeleteChatSessionConfirm,
  confirmAndDeleteAiChatSession,
} from "../src/services/aiChatSessionActions";
import {
  resolveActiveSchemeTarget,
  resolveMessageSelectedSchemeId,
  resolveSchemeForMessage,
  resolveSelectedScheme,
} from "../src/services/aiArchitectSchemeSelection";
import {
  buildSnapshotFingerprint,
  isSchemeSnapshotCompatible,
} from "../src/services/snapshotFingerprint";
import { sendArchitectDiagnosisRequest } from "../src/services/aiArchitectEngine";
import { repairSchemesIfNeeded } from "../src/services/schemeRepairService";
import { useSnapshotStore } from "../src/store/useSnapshotStore";
import { selectGeneratingSessionIds } from "../src/services/aiArchitectStreaming";
import { applyClusterOverrides, type ClusterOverrides } from "../src/services/clusterOverrides";
import {
  getChatScrollTrigger,
  isBatchSplitResultStale,
  resolveSnapshotLoadStats,
  resolveTailInspectionReport,
} from "../src/services/aiArchitectPageLogic";
import { indexTabsById, selectTabsByIds } from "../src/services/tabLookup";
import {
  MERGE_REPORT_FLAT_PAGE_SIZE,
  MERGE_REPORT_GROUP_PAGE_SIZE,
  buildMergeReportMarkdown,
  getMergeReportPagination,
} from "../src/services/mergeReportView";
import { isSafeOpenProtocol, safeOpenUrl } from "../src/utils/urlHelper";
import type { AIMergeReport, AIMergeReportItem } from "../src/types/ai";
import type { SideberyTab } from "../src/types/sidebery";

function readSource(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

function makeTestTab(id: string, overrides: Partial<SideberyTab> = {}): SideberyTab {
  return {
    id,
    panelId: "main",
    parentId: -1,
    lvl: 0,
    title: `Tab ${id}`,
    url: `https://example.test/${id}`,
    ...overrides,
  };
}

function makeMergeItem(idx: number): AIMergeReportItem {
  return {
    tabId: String(idx),
    title: `Merge tab ${idx}`,
    url: `https://example.test/${idx}`,
    domain: "example.test",
    fromPanelId: "main",
    fromPanelName: "主面板",
    toPanelId: "work",
    toPanelName: "工作",
    toCategoryName: "分类 A",
  };
}

function cluster(id: string, tabIds: string[]): TabMicroCluster {
  return {
    id,
    labelHint: id,
    tabIds,
    tabCount: tabIds.length,
    domains: [`${id}.test`],
    sampleTitles: [],
    sourcePanelIds: ["main"],
    sourcePanelNames: ["主面板"],
    cohesionReason: "domain_path",
    keywords: [],
  };
}

const report: ClusterCompressionReport = {
  totalTabs: 4,
  nonExemptCount: 4,
  exemptProtectedCount: 0,
  granularity: "balanced",
  clusters: [cluster("c1", ["1", "2"]), cluster("c2", ["3", "4"])],
  compressionRatio: 50,
  emptyPanelNames: [],
  activePanels: [],
  treeDepthDistribution: {},
};

function scheme(id: string, categories: ReorganizationScheme["categories"]): ReorganizationScheme {
  return { id, name: id, strategy: "测试", categories };
}

const badScheme = scheme("s0", [{ name: "A", clusterIds: ["ghost"] }]);
const goodScheme = scheme("s1", [
  { name: "A", clusterIds: ["c1"] },
  { name: "B", clusterIds: ["c2"] },
]);

const aiConfig: AIConfig = {
  provider: "custom",
  type: "openai",
  baseURL: "https://example.test/v1",
  apiKey: "test-key",
  model: "test-model",
};

function makeSnapshot(tabIds: string[]): SideberySnapshot {
  return {
    id: "fp-test",
    time: 1,
    panels: { main: { id: "main", name: "主面板" } },
    windows: {
      "1": {
        tabs: tabIds.map((id) => ({
          id,
          url: `https://example.test/${id}`,
          title: id,
          panelId: "main",
          parentId: -1,
          lvl: 0,
        })),
      },
    },
  };
}

export async function runAiArchitectPageTests(): Promise<boolean> {
  // UX(1): Enter during IME composition must not submit in any of the inputs.
  assert.equal(
    shouldSubmitOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: true, keyCode: 229 } }),
    false,
    "composing Enter is ignored"
  );
  assert.equal(
    shouldSubmitOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: false, keyCode: 229 } }),
    false,
    "keyCode 229 (IME processing) is ignored even when isComposing is false"
  );
  assert.equal(
    shouldSubmitOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: false, keyCode: 13 } }),
    true,
    "plain Enter submits"
  );
  assert.equal(
    shouldSubmitOnEnter({ key: "Enter", shiftKey: true, nativeEvent: { isComposing: false, keyCode: 13 } }),
    false,
    "Shift+Enter does not submit"
  );
  assert.equal(
    shouldSubmitOnEnter({ key: "a", shiftKey: false, nativeEvent: { isComposing: false, keyCode: 65 } }),
    false,
    "non-Enter keys do not submit"
  );

  // COR(8): deleting a chat session requires confirmation; generating sessions warn about abort.
  const generatingConfirm = buildDeleteChatSessionConfirm("旧对话", true);
  assert.equal(generatingConfirm.destructive, true);
  assert.ok(generatingConfirm.message.includes("中止"), "generating delete confirmation mentions aborting");
  assert.ok(generatingConfirm.title.includes("停止生成"), "generating delete title mentions stopping generation");
  const idleConfirm = buildDeleteChatSessionConfirm("旧对话", false);
  assert.equal(idleConfirm.destructive, true);
  assert.ok(!idleConfirm.message.includes("中止"), "idle delete confirmation does not mention aborting");

  const originalSessions = useSnapshotStore.getState().aiChatSessions;
  const originalActive = useSnapshotStore.getState().activeChatSessionId;
  const originalMessages = useSnapshotStore.getState().aiChatMessages;
  try {
    useSnapshotStore.setState({
      aiChatSessions: [{ id: "s1", title: "旧对话", updatedAt: 1, messages: [] }],
      activeChatSessionId: "s1",
      aiChatMessages: [],
    });
    let captured: { message?: string } | undefined;
    const cancelled = await confirmAndDeleteAiChatSession("s1", true, {
      confirm: async (opts) => {
        captured = opts;
        return false;
      },
    });
    assert.equal(cancelled, false, "cancelled confirmation returns false");
    assert.equal(useSnapshotStore.getState().aiChatSessions.length, 1, "cancelled confirmation keeps the session");
    assert.ok(captured?.message?.includes("中止"), "confirmation shown to the user mentions aborting");

    const confirmed = await confirmAndDeleteAiChatSession("s1", true, {
      confirm: async () => true,
    });
    assert.equal(confirmed, true, "confirmed deletion returns true");
    assert.equal(useSnapshotStore.getState().aiChatSessions.length, 0, "confirmed deletion removes the session");
    assert.equal(useSnapshotStore.getState().activeChatSessionId, null, "deleting the active session clears it");
  } finally {
    useSnapshotStore.setState({
      aiChatSessions: originalSessions,
      activeChatSessionId: originalActive,
      aiChatMessages: originalMessages,
    });
  }

  // COR(21): recommended scheme (not index 0) is the default target everywhere.
  const message: AIChatMessage = {
    id: "m1",
    sender: "assistant",
    timestamp: 1,
    text: "schemes",
    schemes: [badScheme, goodScheme],
    clusterReport: report,
  };
  assert.equal(resolveMessageSelectedSchemeId(message, null, report), "s1", "default selection is the recommended scheme");
  assert.equal(resolveSelectedScheme(message, null, report)?.id, "s1", "selected scheme resolves to recommended");
  assert.equal(resolveSchemeForMessage(message, null, report)?.id, "s1", "direct send target is the recommended scheme");
  const active = resolveActiveSchemeTarget([message], null, report);
  assert.equal(active?.messageId, "m1");
  assert.equal(active?.scheme.id, "s1", "active refine target is the recommended scheme, not schemes[0]");
  assert.equal(active?.isExplicit, false);

  const explicit = resolveActiveSchemeTarget([message], { messageId: "m1", schemeId: "s0" }, report);
  assert.equal(explicit?.scheme.id, "s0", "explicit tab selection overrides the recommended default");
  assert.equal(explicit?.isExplicit, true);
  assert.equal(resolveMessageSelectedSchemeId(message, { messageId: "m1", schemeId: "s0" }, report), "s0");
  assert.equal(resolveSchemeForMessage(message, { messageId: "m1", schemeId: "s0" }, report)?.id, "s0");

  // A stale target id/message falls back to the recommended scheme of the latest schemes message.
  assert.equal(resolveSchemeForMessage(message, { messageId: "m1", schemeId: "gone" }, report)?.id, "s1");
  const nextMessage: AIChatMessage = {
    id: "m2",
    sender: "assistant",
    timestamp: 2,
    text: "new schemes",
    schemes: [
      scheme("s2", [{ name: "A", clusterIds: ["ghost"] }]),
      scheme("s3", [
        { name: "A", clusterIds: ["c1"] },
        { name: "B", clusterIds: ["c2"] },
      ]),
    ],
    clusterReport: report,
  };
  const afterNewMessage = resolveActiveSchemeTarget([message, nextMessage], null, report);
  assert.equal(afterNewMessage?.messageId, "m2", "new message becomes the active target after selection reset");
  assert.equal(afterNewMessage?.scheme.id, "s3", "new message resets selection to its own recommended scheme");
  const staleOldTarget = resolveActiveSchemeTarget([message, nextMessage], { messageId: "m1", schemeId: "s1" }, report);
  assert.equal(staleOldTarget?.messageId, "m1", "an explicit older message selection is still honored until reset");

  // COR(22): scheme messages carry a snapshot fingerprint; cross-snapshot application is blocked.
  const snapA = makeSnapshot(["1", "2", "3"]);
  const snapB = makeSnapshot(["10", "11"]);
  const fpA = buildSnapshotFingerprint("snapA.json", 1000, snapA);
  assert.ok(fpA.length > 0, "fingerprint is non-empty for a snapshot");
  assert.equal(
    buildSnapshotFingerprint("snapA.json", 1000, makeSnapshot(["3", "1", "2"])),
    fpA,
    "fingerprint is independent of tab order"
  );
  assert.equal(isSchemeSnapshotCompatible(fpA, fpA), true, "same snapshot stays compatible");
  assert.equal(
    isSchemeSnapshotCompatible(fpA, buildSnapshotFingerprint("snapB.json", 1000, snapA)),
    false,
    "different file name is incompatible"
  );
  assert.equal(
    isSchemeSnapshotCompatible(fpA, buildSnapshotFingerprint("snapA.json", 2000, snapA)),
    false,
    "different load timestamp is incompatible"
  );
  assert.equal(
    isSchemeSnapshotCompatible(fpA, buildSnapshotFingerprint("snapA.json", 1000, snapB)),
    false,
    "different tab id set is incompatible"
  );
  assert.equal(isSchemeSnapshotCompatible(undefined, fpA), true, "legacy messages without fingerprint remain usable");
  assert.equal(isSchemeSnapshotCompatible(fpA, ""), false, "missing current snapshot is incompatible");

  // COR(7) / PFM(22): diagnosis and repair requests forward the abort signal to fetch.
  const originalFetch = globalThis.fetch;
  const observedSignals: Array<AbortSignal | undefined> = [];
  try {
    globalThis.fetch = (async (_input: any, init: any) => {
      observedSignals.push(init?.signal);
      throw new DOMException("Aborted", "AbortError");
    }) as any;

    const diagController = new AbortController();
    diagController.abort();
    await assert.rejects(
      () =>
        sendArchitectDiagnosisRequest(aiConfig, report, {
          signal: diagController.signal,
        }),
      (err: any) => err?.name === "AbortError",
      "diagnosis rejects with AbortError when the external signal is aborted"
    );
    assert.ok(observedSignals.length > 0, "diagnosis reached the network layer");
    assert.equal(observedSignals[0]?.aborted, true, "diagnosis forwards the abort signal to fetch");

    observedSignals.length = 0;
    const repairController = new AbortController();
    repairController.abort();
    await assert.rejects(
      () =>
        repairSchemesIfNeeded(aiConfig, report, [badScheme], {
          signal: repairController.signal,
        }),
      (err: any) => err?.name === "AbortError",
      "repair rethrows AbortError instead of swallowing it as a repair failure"
    );
    assert.ok(observedSignals.length > 0, "repair reached the network layer");
    assert.equal(observedSignals[0]?.aborted, true, "repair forwards the abort signal to fetch");
  } finally {
    globalThis.fetch = originalFetch;
  }

  // PFM(3): the page-level generating-session subscription only tracks session ids, not trace ticks.
  const before = { generatingAiSessions: { chat_a: { liveTrace: { durationMs: 1 }, statusText: "a" } } };
  const afterTraceTick = {
    generatingAiSessions: { chat_a: { liveTrace: { durationMs: 160 }, statusText: "a" } },
  };
  assert.deepEqual(selectGeneratingSessionIds(before), ["chat_a"]);
  assert.deepEqual(selectGeneratingSessionIds(afterTraceTick), ["chat_a"]);

  /* ------------------------------------------------------------------ */
  /* Ticket 17: AI Architect page & scheme UI (P2)                       */
  /* ------------------------------------------------------------------ */

  // COR(50): effective report with overrides is the single source for refine/tail/diagnosis/offline.
  const tailChild = cluster("tail_c1", ["1", "2"]);
  const tailParent: TabMicroCluster = {
    ...cluster("tail", ["1", "2", "3"]),
    cohesionReason: "tail_misc",
    members: [tailChild],
  };
  const baseReport: ClusterCompressionReport = {
    ...report,
    clusters: [cluster("c1", ["1", "2"]), tailParent],
  };
  const tailTabs = ["1", "2", "3"].map((id) => makeTestTab(id));
  const tailOverrides: ClusterOverrides = {
    refineNames: new Map([["tail_c1", "AI 子簇"]]),
    manualNames: new Map([["tail_c1", "手动子簇"]]),
    excludedClusterIds: [],
  };
  const inspected = resolveTailInspectionReport({
    report: baseReport,
    tailSelection: { parent: baseReport, id: "tail" },
    overrides: tailOverrides,
    allTabs: tailTabs,
    panels: { main: { id: "main", name: "主面板" } },
  });
  assert.ok(inspected, "tail inspection report is produced for the active tail selection");
  assert.equal(inspected!.clusters[0].labelHint, "手动子簇", "tail report applies manual/AI cluster renames");
  const excludedTail = resolveTailInspectionReport({
    report: baseReport,
    tailSelection: { parent: baseReport, id: "tail" },
    overrides: { ...tailOverrides, excludedClusterIds: ["tail"] },
    allTabs: tailTabs,
    panels: { main: { id: "main", name: "主面板" } },
  });
  assert.equal(excludedTail, null, "excluded tail cluster is not inspectable/refinable");
  const effectiveReport = applyClusterOverrides(baseReport, {
    refineNames: new Map(),
    manualNames: new Map([["c1", "重命名簇"]]),
    excludedClusterIds: ["tail"],
  });
  assert.equal(effectiveReport!.clusters.length, 1, "excluded clusters are dropped from the effective report");
  assert.equal(effectiveReport!.clusters[0].labelHint, "重命名簇", "renamed clusters carry the override name");

  const aiPageSource = readSource("src/components/ai/AIPage.tsx");
  assert.match(
    aiPageSource,
    /const scopedReport = buildScopedReport\(effectiveClusterReport \|\| clusterReport\)/,
    "diagnosis uses the effective (renamed/excluded) cluster report"
  );
  assert.match(
    aiPageSource,
    /const localReport = localClusterReport\(buildScopedReport\(effectiveClusterReport \|\| clusterReport\)\)/,
    "offline local schemes use the effective cluster report"
  );
  assert.match(
    aiPageSource,
    /const report = targetReport \?\? effectiveClusterReport \?\? clusterReport/,
    "micro-cluster refine defaults to the effective cluster report"
  );
  assert.match(aiPageSource, /resolveTailInspectionReport\(/, "tail report derives from the effective report helper");

  // COR(52): batch splitting drops stale results after session/scheme/snapshot changes.
  const splitScheme = scheme("s1", [{ name: "A", clusterIds: ["c1"] }]);
  const splitMessage: AIChatMessage = {
    id: "m-split",
    sender: "assistant",
    timestamp: 1,
    text: "schemes",
    schemes: [splitScheme],
  };
  const splitSnapshotA = makeSnapshot(["1", "2"]);
  const splitSnapshotB = makeSnapshot(["3", "4"]);
  const staleBase = {
    initialSnapshot: splitSnapshotA,
    currentSnapshot: splitSnapshotA,
    originSessionId: "sess-1" as string | null | undefined,
    currentActiveSessionId: "sess-1" as string | null | undefined,
    currentMessages: [splitMessage],
    msgId: splitMessage.id,
    schemeId: splitScheme.id,
    expectedScheme: splitScheme,
  };
  assert.equal(isBatchSplitResultStale(staleBase), false, "unchanged context keeps the split result");
  assert.equal(
    isBatchSplitResultStale({ ...staleBase, currentSnapshot: splitSnapshotB }),
    true,
    "snapshot change makes a pending batch split stale"
  );
  assert.equal(
    isBatchSplitResultStale({ ...staleBase, currentActiveSessionId: "sess-2" }),
    true,
    "session switch makes a pending batch split stale"
  );
  assert.equal(
    isBatchSplitResultStale({
      ...staleBase,
      currentMessages: [{ ...splitMessage, schemes: [{ ...splitScheme, name: "edited" }] }],
    }),
    true,
    "in-place scheme edit makes a pending batch split stale"
  );
  assert.equal(
    isBatchSplitResultStale({ ...staleBase, currentMessages: [] }),
    true,
    "removed message makes a pending batch split stale"
  );
  assert.equal(
    isBatchSplitResultStale({ ...staleBase, originSessionId: undefined, currentActiveSessionId: null }),
    false,
    "null and undefined active session ids are equivalent"
  );
  const batchSplitBlock = aiPageSource.slice(
    aiPageSource.indexOf("const handleBatchSplitLargeClusters"),
    aiPageSource.indexOf("const handleApplyScheme")
  );
  assert.match(batchSplitBlock, /isBatchSplitResultStale\(/, "batch split checks staleness after each AI await");
  assert.match(batchSplitBlock, /已中止剩余大簇拆分/, "batch split toasts when discarding stale results");
  assert.doesNotMatch(batchSplitBlock, /flattenTabTree\(/, "batch split reuses the memoized tab lookup");

  // COR(53): blueprint category cards write drag data for Firefox.
  const blueprintSource = readSource("src/components/ai/BlueprintCanvasModal.tsx");
  const categoryCardBlock = blueprintSource.slice(
    blueprintSource.indexOf("catClusters.map"),
    blueprintSource.indexOf("catClusters.map") + 1200
  );
  assert.match(categoryCardBlock, /e\.dataTransfer\.effectAllowed = "move"/, "category drag sets effectAllowed");
  assert.match(categoryCardBlock, /e\.dataTransfer\.setData\("text\/plain", c\.id\)/, "category drag writes text/plain data");

  // UX(4): only new messages and generation start/end trigger chat auto-scroll.
  const scrollMsgA: AIChatMessage = { id: "m1", sender: "user", timestamp: 1, text: "a" };
  const scrollMsgB: AIChatMessage = { id: "m2", sender: "assistant", timestamp: 2, text: "b" };
  assert.equal(
    getChatScrollTrigger([scrollMsgA], false),
    getChatScrollTrigger([{ ...scrollMsgA, text: "edited in place" }], false),
    "in-place message edits do not change the scroll trigger"
  );
  assert.notEqual(
    getChatScrollTrigger([scrollMsgA], false),
    getChatScrollTrigger([scrollMsgA, scrollMsgB], false),
    "new messages change the scroll trigger"
  );
  assert.notEqual(
    getChatScrollTrigger([scrollMsgA], false),
    getChatScrollTrigger([scrollMsgA], true),
    "generation start/end changes the scroll trigger"
  );
  assert.match(aiPageSource, /getChatScrollTrigger\(aiChatMessages, isGenerating\)/, "AIPage uses the scroll trigger helper");

  // UX(5): merge report pagination + explicit markdown scope.
  const groupPage = getMergeReportPagination(200, MERGE_REPORT_GROUP_PAGE_SIZE, MERGE_REPORT_GROUP_PAGE_SIZE);
  assert.equal(groupPage.visibleCount, 80);
  assert.equal(groupPage.hasMore, true);
  assert.equal(groupPage.summary, "已展示 80 / 共 200 条");
  const fullPage = getMergeReportPagination(200, 240, MERGE_REPORT_GROUP_PAGE_SIZE);
  assert.equal(fullPage.visibleCount, 200);
  assert.equal(fullPage.hasMore, false);
  assert.equal(fullPage.summary, "已展示 200 / 共 200 条");
  const flatPage = getMergeReportPagination(150, MERGE_REPORT_FLAT_PAGE_SIZE, MERGE_REPORT_FLAT_PAGE_SIZE);
  assert.equal(flatPage.visibleCount, 120);
  assert.equal(flatPage.hasMore, true);
  const mergeItems = Array.from({ length: 150 }, (_, idx) => makeMergeItem(idx + 1));
  const mergeReport: AIMergeReport = {
    id: "merge-1",
    timestamp: 1_700_000_000_000,
    totalTabs: 150,
    categorizedCount: 150,
    movedAcrossPanelsCount: 150,
    unchangedCount: 0,
    categories: [
      {
        categoryName: "分类 A",
        targetPanelId: "work",
        targetPanelName: "工作",
        tabCount: 150,
        movedAcrossPanelsCount: 150,
        sampleTitles: [],
      },
    ],
    items: mergeItems,
  };
  const markdown = buildMergeReportMarkdown(mergeReport);
  assert.match(markdown, /迁移明细（共 150 条）/, "markdown export states the full detail scope");
  assert.ok(markdown.includes("Merge tab 150"), "markdown export includes items past the old 100-item cap");
  assert.ok(!markdown.includes("前 100 条"), "markdown export no longer claims a silent 100-item truncation");
  const mergeSource = readSource("src/components/ai/AIMergeReportModal.tsx");
  assert.match(mergeSource, /getMergeReportPagination\(/, "merge report uses pagination helper");
  assert.match(mergeSource, /\{pagination\.summary\}/, "merge report displays grouped shown/total counts");
  assert.match(mergeSource, /\{flatPagination\.summary\}/, "merge report displays flat shown/total counts");
  assert.match(mergeSource, /加载更多/, "merge report offers load more");
  assert.match(mergeSource, /buildMergeReportMarkdown\(/, "merge report exports via shared markdown builder");
  assert.doesNotMatch(mergeSource, /slice\(0, 80\)|slice\(0, 120\)|slice\(0, 100\)/, "merge report has no silent truncation slices");

  // UX(6) + PFM(21) + PFM(8): page shell keeps AIPage alive, splits heavy modules, uses field selectors.
  const pageSource = readSource("src/app/page.tsx");
  assert.match(pageSource, /from "next\/dynamic"/, "page shell uses next/dynamic for code splitting");
  for (const name of ["ProcessPage", "RulesPage", "AIPage", "SettingsPage", "AIDiffModal", "AIMergeReportModal", "OverviewHopup"]) {
    assert.match(
      pageSource,
      new RegExp(`dynamic\\(\\s*\\(\\) => import\\("@/components/[^"]+"\\)[\\s\\S]{0,120}\\b${name}\\b`),
      `${name} is dynamically imported`
    );
  }
  assert.match(pageSource, /aiMounted/, "AIPage stays mounted across page switches");
  assert.match(pageSource, /display:\s*activePage === "ai" \? "flex" : "none"/, "AIPage is hidden rather than unmounted");
  assert.match(pageSource, /isAIDiffModalOpen &&\s*<AIDiffModal/, "AIDiffModal mounts only when open");
  assert.match(pageSource, /activeMergeReport &&\s*<AIMergeReportModal/, "AIMergeReportModal mounts only when open");
  assert.match(pageSource, /isOverviewHopupOpen &&\s*<OverviewHopup/, "OverviewHopup mounts only when open");
  assert.doesNotMatch(pageSource, /useSnapshotStore\(\)/, "page shell does not subscribe to the whole snapshot store");
  assert.doesNotMatch(pageSource, /useConfigStore\(\)/, "page shell does not subscribe to the whole config store");
  assert.match(pageSource, /useShallow\(/, "page shell uses shallow field selectors");
  assert.match(aiPageSource, /useConfigStore\(\s*useShallow\(/, "AIPage uses a field selector for config store");
  assert.doesNotMatch(mergeSource, /useSnapshotStore\(\)|useConfigStore\(\)/, "merge report uses field selectors");

  const hopupSource = readSource("src/components/ai/AIModelSettingsHopup.tsx");
  const hopupEarlyReturn = hopupSource.indexOf("if (!isOpen) return null");
  assert.ok(hopupEarlyReturn >= 0, "hopup wrapper returns null when closed");
  assert.ok(
    hopupEarlyReturn < hopupSource.indexOf("useState(") && hopupEarlyReturn < hopupSource.indexOf("useSnapshotStore("),
    "hopup closed state runs no hooks or store subscriptions"
  );
  const blueprintEarlyReturn = blueprintSource.indexOf("if (!isOpen) return null");
  assert.ok(blueprintEarlyReturn >= 0, "blueprint wrapper returns null when closed");
  assert.ok(
    blueprintEarlyReturn < blueprintSource.indexOf("useState(") && blueprintEarlyReturn < blueprintSource.indexOf("useMemo("),
    "blueprint closed state runs no hooks or heavy computation"
  );

  // PFM(13): scheme card caches flattened tabs and looks tabs up by id.
  const lookupTabs = [makeTestTab("1"), makeTestTab("2"), makeTestTab("3")];
  const tabIndex = indexTabsById(lookupTabs);
  assert.equal(tabIndex.get("2")?.id, "2");
  assert.deepEqual(
    selectTabsByIds(tabIndex, ["3", "missing", "1"]).map((t) => String(t.id)),
    ["3", "1"],
    "tab lookup preserves requested order and skips missing ids"
  );
  const schemeSource = readSource("src/components/ai/SchemeCard.tsx");
  assert.equal(
    (schemeSource.match(/flattenTabTree\(/g) || []).length,
    1,
    "SchemeCard flattens the tree only once inside a memo"
  );
  assert.match(schemeSource, /useMemo\(\(\) => flattenTabTree\(rootNodes\)/, "flattened tabs are memoized");
  assert.match(schemeSource, /selectTabsByIds\(/, "scheme card resolves cluster tabs through the cached lookup");

  // PFM(14): limits tab reuses AIPage clustering and hopup passes user eligibility.
  const pinnedTabs = [makeTestTab("p1", { pinned: true, url: "https://pinned.test/a" })];
  const reusedStats = resolveSnapshotLoadStats({
    clusterReport: baseReport,
    allTabs: tailTabs,
  });
  assert.deepEqual(reusedStats, { tabCount: 3, clusterCount: 2 }, "provided cluster report is reused without reclustering");
  const statsExempt = resolveSnapshotLoadStats({
    allTabs: pinnedTabs,
    rawSnapshot: makeSnapshot(["p1"]),
    panels: { main: { id: "main", name: "主面板" } },
    granularity: "balanced",
    eligibility: { exemptPinned: true, exemptInternalPages: true },
  });
  const statsIncludePinned = resolveSnapshotLoadStats({
    allTabs: pinnedTabs,
    rawSnapshot: makeSnapshot(["p1"]),
    panels: { main: { id: "main", name: "主面板" } },
    granularity: "balanced",
    eligibility: { exemptPinned: false, exemptInternalPages: true },
  });
  assert.ok(statsExempt && statsIncludePinned);
  assert.ok(
    statsIncludePinned!.clusterCount > statsExempt!.clusterCount,
    "snapshot load stats honor the user exemption settings when clustering"
  );
  assert.match(hopupSource, /resolveSnapshotLoadStats\(/, "hopup uses the shared stats helper");
  assert.match(hopupSource, /exemptPinned/, "hopup passes user exemptPinned setting");
  assert.match(hopupSource, /exemptInternalPages/, "hopup passes user exemptInternalPages setting");
  assert.match(aiPageSource, /clusterReport=\{effectiveClusterReport \|\| clusterReport\}/, "AIPage reuses its cluster report in the hopup");
  assert.match(aiPageSource, /allTabs=\{allTabs\}/, "AIPage passes flattened tabs to the hopup");
  assert.match(
    aiPageSource,
    /clusterSnapshotTabs\([\s\S]{0,260}\{ exemptPinned, exemptInternalPages \}/,
    "AIPage passes exemption eligibility to clustering"
  );
  assert.match(
    aiPageSource,
    /applySchemeToSnapshot\(rawSnapshot, scheme, \{[\s\S]{0,400}exemptPinned,[\s\S]{0,80}exemptInternalPages/,
    "AIPage passes exemption eligibility when applying a scheme"
  );
  const fallbackCalls = aiPageSource.split("getFallbackSchemes(").slice(1);
  assert.ok(fallbackCalls.length >= 3, "AIPage calls getFallbackSchemes in offline/fallback paths");
  for (const call of fallbackCalls) {
    assert.match(call.slice(0, 220), /\{ exemptPinned, exemptInternalPages \}/, "getFallbackSchemes receives exemption eligibility");
  }

  // SEC(9): only http(s) URLs can be opened from snapshot tabs.
  assert.equal(isSafeOpenProtocol("https://example.test/a"), true);
  assert.equal(isSafeOpenProtocol("http://example.test"), true);
  assert.equal(isSafeOpenProtocol("HTTPS://Example.test"), true);
  assert.equal(isSafeOpenProtocol("javascript:alert(1)"), false);
  assert.equal(isSafeOpenProtocol("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isSafeOpenProtocol("file:///C:/secret.txt"), false);
  assert.equal(isSafeOpenProtocol("about:blank"), false);
  assert.equal(isSafeOpenProtocol(""), false);
  assert.equal(isSafeOpenProtocol("not a url"), false);
  const openCalls: any[][] = [];
  const originalWindow = (globalThis as any).window;
  try {
    (globalThis as any).window = { open: (...args: any[]) => { openCalls.push(args); return null; } };
    assert.equal(safeOpenUrl("javascript:alert(1)"), false);
    assert.equal(safeOpenUrl("data:text/html,hi"), false);
    assert.equal(openCalls.length, 0, "unsafe protocols never call window.open");
    assert.equal(safeOpenUrl("https://example.test/a"), true);
    assert.deepEqual(openCalls[0], ["https://example.test/a", "_blank", "noopener,noreferrer"]);
  } finally {
    if (originalWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = originalWindow;
  }
  assert.match(schemeSource, /safeOpenUrl\(/, "SchemeCard opens tabs through safeOpenUrl");
  assert.doesNotMatch(schemeSource, /window\.open\(/, "SchemeCard never calls window.open directly");
  assert.match(schemeSource, /disabled=\{!isSafeOpenProtocol\(tab\.url\)\}/, "unsafe URLs disable the open button");

  // A11Y(13): excluded panel toggle buttons expose pressed state.
  const panelToggleBlock = aiPageSource.slice(
    aiPageSource.indexOf("clusterReport.activePanels.map"),
    aiPageSource.indexOf("clusterReport.activePanels.map") + 900
  );
  assert.match(panelToggleBlock, /aria-pressed=\{isLocked\}/, "excluded panel toggle exposes aria-pressed");

  // A11Y(15): chat stream is a live log and generating state is announced.
  assert.match(aiPageSource, /role="log"/, "chat messages render in a role=log region");
  assert.match(aiPageSource, /aria-live="polite"/, "chat log is politely announced");
  assert.match(aiPageSource, /aria-relevant="additions text"/, "chat log announces additions/text");
  assert.match(aiPageSource, /aria-busy=\{isGenerating\}/, "chat log exposes busy state while generating");
  assert.match(aiPageSource, /role="status"/, "generating indicator exposes role=status");

  // A11Y(12): hopup + merge report inputs have accessible names.
  assert.match(hopupSource, /aria-label="自定义置顶模型名称"/, "custom pin input has an accessible name");
  assert.match(hopupSource, /aria-label="供应商名称"/, "provider name input has an accessible name");
  assert.match(hopupSource, /htmlFor="ai-settings-base-url"/, "Base URL label is associated with its input");
  assert.match(hopupSource, /id="ai-settings-base-url"/, "Base URL input has matching id");
  assert.match(hopupSource, /htmlFor="ai-settings-api-key"/, "API Key label is associated with its input");
  assert.match(hopupSource, /id="ai-settings-api-key"/, "API Key input has matching id");
  assert.match(hopupSource, /htmlFor="ai-settings-model"/, "model label is associated with its input");
  assert.match(hopupSource, /id="ai-settings-model"/, "model input has matching id");
  assert.match(mergeSource, /aria-label="搜索合并报告标签"/, "merge report search input has an accessible name");

  console.log("AI Architect page logic tests passed.");
  return true;
}
