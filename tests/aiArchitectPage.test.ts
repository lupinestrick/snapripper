import assert from "node:assert/strict";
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

  console.log("AI Architect page logic tests passed.");
  return true;
}
