"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { getRuleValidationContext, validateRules } from "@/services/ruleValidation";
import { toast } from "@/store/useFeedbackStore";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useRulesUndoStore } from "@/store/useRulesUndoStore";
import { CategorizationRule, RuleActionType } from "@/types/sidebery";
import { flattenTabTree } from "@/services/snapshotParser";
import {
  buildUnmatchedSnapshotContext,
  compileRule,
  formatRuleConditionsCompact,
  getRuleEffectiveHitTooltip,
  isTabEligibleForRules,
  matchTabWithCompiledRule,
  mergeRuleConditions,
  previewRulesOnTabs,
  parseAIRulesFromResponse,
} from "@/services/ruleEngine";
import {
  checkAICallLimits,
  getProviderMeta,
  sendAIConversationRequest,
} from "@/services/aiService";
import { ThinkingTrace } from "@/types/ai";
import { DEFAULT_RULES_GENERATOR_PROMPT } from "@/constants/aiPrompts";
import { MarkdownView } from "@/components/ai/MarkdownView";
import { ThinkingTraceView } from "@/components/ai/ThinkingTraceView";
import { AIModelDropdown } from "@/components/ai/AIModelDropdown";
import { RuleEditorModal } from "./RuleEditorModal";
import {
  applyRuleDraftPlan,
  planRuleDraftApply,
  type RuleDraftApplyPlan,
} from "./ruleCommitActions";
import {
  createRuleChatGenerationController,
  shouldComputeRuleChatSnapshotContext,
  type RuleChatGenerationController,
} from "./ruleChatGeneration";
import {
  useRuleChatSessionsStore,
  type RuleChatMessage,
  type RuleChatSession,
} from "@/store/useRuleChatSessionsStore";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { Checkbox } from "@/components/ui/checkbox";
import { Menu } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { shouldSubmitOnEnter } from "@/utils/imeSubmit";
import {
  X,
  Sparkles,
  Send,
  Loader2,
  Bot,
  User,
  Edit3,
  Plus,
  Settings,
  History,
  ChevronDown,
  Trash2,
  Check,
  GitMerge,
  Square,
  Eye,
  Wrench,
  Paperclip,
} from "lucide-react";

interface AIRulesChatModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type ChatMessage = RuleChatMessage;
const WELCOME_MESSAGE: ChatMessage = {
  id: "welcome",
  sender: "assistant",
  text: "描述你想整理的标签主题或域名条件，我将生成新版 **Rule DSL** 规则（支持组合条件、排除项与动作），并实时试算当前快照的命中数量。",
};

const ACTION_LABELS: Record<RuleActionType, string> = {
  group: "建组",
  moveToPanel: "移面板",
  groupAndMove: "建组+移面板",
  exempt: "跳过保护",
};

const LIVE_TRACE_TICK_MS = 500;

/**
 * 实时思考链路计时与渲染拆到独立子组件：每 500ms 仅重渲染此子树，
 * 不再让整个规则助手模态在流式生成期间随计时器高频重渲染。
 */
const LiveRuleThinkingTrace = React.memo(function LiveRuleThinkingTrace({
  trace,
  startedAt,
  modelStartedAt,
}: {
  trace: ThinkingTrace;
  startedAt: number;
  modelStartedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), LIVE_TRACE_TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  const liveTrace = useMemo<ThinkingTrace>(
    () => ({
      ...trace,
      durationMs: Math.max(trace.durationMs || 0, now - startedAt),
      steps: trace.steps.map((step) =>
        step.stage === "model" && step.status === "running"
          ? { ...step, durationMs: now - modelStartedAt }
          : step
      ),
    }),
    [trace, now, startedAt, modelStartedAt]
  );
  return <ThinkingTraceView trace={liveTrace} isLive />;
});

const CURATED_PROMPTS = [
  {
    label: "GitHub Issues / PR 分组",
    prompt: "帮我生成两条规则：把 github.com 下路径包含 /issues 或 /pull 的页面分别归组，并排除 /settings 页面。",
  },
  {
    label: "视频与播客媒体",
    prompt: "帮我生成视频与播客媒体规则（如 B站、YouTube、Twitch），按 OR 匹配并自动建组。",
  },
  {
    label: "前端文档与开源库",
    prompt: "帮我生成前端技术文档与开源库规则（React、Next.js、Tailwind、MDN、Vite 等），合并为技术文档组。",
  },
];

export function AIRulesChatModal({ isOpen, onClose }: AIRulesChatModalProps) {
  const {
    aiConfig,
    setAIConfig,
    aiCallSettings,
    aiUsageStats,
    recordAIUsage,
    aiPrompts,
    rulesSettings,
    uiSettings, setUISettings,
    setRulesSettings,
    exemptPinned,
    exemptInternalPages,
  } = useConfigStore();
  const { rawSnapshot, rootNodes, activePanelId } = useSnapshotStore();
  const { ruleAssistantActions: actions, ruleAssistantLimit: limit, ruleAssistantCurrentPanel: currentOnly,
    ruleAssistantSaveDisabled: saveDisabled, ruleAssistantOnlyNewHits: onlyNewHits } = uiSettings;

  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const sessions = useRuleChatSessionsStore((state) => state.sessions);
  const sessionsRevision = useRuleChatSessionsStore((state) => state.revision);
  const hydrateSessions = useRuleChatSessionsStore((state) => state.hydrate);
  const upsertSession = useRuleChatSessionsStore((state) => state.upsertSession);
  const updateSession = useRuleChatSessionsStore((state) => state.updateSession);
  const deleteSession = useRuleChatSessionsStore((state) => state.deleteSession);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState("");
  const [inputPrompt, setInputPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [liveTrace, setLiveTrace] = useState<ThinkingTrace | null>(null);
  const [liveTraceTiming, setLiveTraceTiming] = useState<{
    startedAt: number;
    modelStartedAt: number;
  } | null>(null);
  const [includeSnapshotContext, setIncludeSnapshotContext] = useState(true);
  const [includeExistingRules, setIncludeExistingRules] = useState(true);
  const [referencedRuleIds, setReferencedRuleIds] = useState<string[]>([]);
  const [refMenuOpen, setRefMenuOpen] = useState(false);
  const [addedRuleKeys, setAddedRuleKeys] = useState<Set<string>>(new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mergeMenuRuleId, setMergeMenuRuleId] = useState<string | null>(null);
  const [newMergedGroupOpen, setNewMergedGroupOpen] = useState(false);
  const [newMergedGroupName, setNewMergedGroupName] = useState("");
  const [previewRuleId, setPreviewRuleId] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [editingDraft, setEditingDraft] = useState<{
    key: string;
    rule: Omit<CategorizationRule, "id">;
  } | null>(null);
  const [pendingApply, setPendingApply] = useState<RuleDraftApplyPlan | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const generationRef = useRef<RuleChatGenerationController | null>(null);
  const getGeneration = () => {
    if (!generationRef.current) {
      generationRef.current = createRuleChatGenerationController();
    }
    return generationRef.current;
  };

  const referencedRules = useMemo(
    () => rulesSettings.rules.filter((r) => referencedRuleIds.includes(r.id)),
    [rulesSettings.rules, referencedRuleIds]
  );

  const toggleReferencedRule = (ruleId: string) => {
    setReferencedRuleIds((prev) =>
      prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId]
    );
  };

  const allTabs = useMemo(
    () => (isOpen && rawSnapshot ? flattenTabTree(rootNodes) : []),
    [isOpen, rawSnapshot, rootNodes]
  );

  const snapshotContext = useMemo(() => {
    if (
      !shouldComputeRuleChatSnapshotContext({
        isOpen,
        hasSnapshot: Boolean(rawSnapshot),
        tabCount: allTabs.length,
      })
    ) {
      return null;
    }
    const snapshot = rawSnapshot!;
    const tabs = currentOnly ? allTabs.filter(t => (t.panelId || "main") === activePanelId) : allTabs;
    if (!tabs.length) return null;
    const containerIds = new Set(tabs.map(t => t.containerId));
    return buildUnmatchedSnapshotContext(
      tabs,
      rulesSettings.rules,
      currentOnly ? Object.fromEntries(Object.entries(snapshot.panels || {}).filter(([id]) => id === activePanelId)) : snapshot.panels,
      currentOnly ? Object.fromEntries(Object.entries(snapshot.containers || {}).filter(([id]) => containerIds.has(id))) : snapshot.containers,
      { exemptPinned, exemptInternalPages }
    );
  }, [isOpen, rawSnapshot, allTabs, rulesSettings.rules, activePanelId, currentOnly, exemptPinned, exemptInternalPages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isGenerating]);

  // Abort any in-flight rule generation if the modal closes
  useEffect(() => {
    if (!isOpen && getGeneration().isGenerating()) {
      getGeneration().stop();
      setLiveTrace(null);
      setLiveTraceTiming(null);
      setIsGenerating(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Ensure open "合并到" menu always closes when clicking blank space inside or outside the dialog
  useEffect(() => {
    if (!mergeMenuRuleId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest?.('[data-sr-merge-menu="true"]') ||
        target?.closest?.('[data-sr-merge-trigger="true"]')
      ) {
        return;
      }
      setMergeMenuRuleId(null);
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    return () => window.removeEventListener("pointerdown", handlePointerDown, true);
  }, [mergeMenuRuleId]);

  useEffect(() => {
    hydrateSessions();
  }, [hydrateSessions]);

  // A snapshot-data restore replaces the session store; reload the mounted
  // modal instead of keeping stale local state that would overwrite it.
  const lastSessionsRevisionRef = useRef(sessionsRevision);
  useEffect(() => {
    if (lastSessionsRevisionRef.current === sessionsRevision) return;
    lastSessionsRevisionRef.current = sessionsRevision;
    getGeneration().stop();
    setLiveTrace(null);
    setLiveTraceTiming(null);
    setIsGenerating(false);
    setActiveSessionId(null);
    setMessages([WELCOME_MESSAGE]);
    setAddedRuleKeys(new Set());
    setExcluded(new Set());
    setPreviewRuleId(null);
    setReferencedRuleIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionsRevision]);

  // Auto-persist & incrementally update active rule chat session
  useEffect(() => {
    const firstUserMsg = messages.find((m) => m.sender === "user");
    if (!firstUserMsg) return;

    const now = Date.now();
    const fallbackTitle = firstUserMsg.text.trim().slice(0, 28) || "规则生成对话";
    const addedArr = Array.from(addedRuleKeys);
    const currentSessions = useRuleChatSessionsStore.getState().sessions;

    if (activeSessionId && currentSessions.some((s) => s.id === activeSessionId)) {
      updateSession(activeSessionId, { updatedAt: now, messages, addedRuleKeys: addedArr });
    } else {
      const newId = activeSessionId || `rcs_${now}`;
      if (!activeSessionId) setActiveSessionId(newId);
      upsertSession({
        id: newId,
        title: fallbackTitle,
        updatedAt: now,
        messages,
        addedRuleKeys: addedArr,
      });
    }
  }, [messages, addedRuleKeys, activeSessionId, updateSession, upsertSession]);

  const batch = useMemo(() => [...messages].reverse().find(m => m.suggestedRules !== undefined), [messages]);
  const drafts = useMemo(() => (batch?.suggestedRules || []).map((rule, i) => ({ ...rule, id: `${batch!.id}_${i}` })), [batch]);
  const selected = useMemo(() => drafts.filter(rule => !excluded.has(rule.id) && !addedRuleKeys.has(rule.id)), [drafts, excluded, addedRuleKeys]);
  const stats = useMemo(() => isOpen && rawSnapshot && selected.length
    ? previewRulesOnTabs(allTabs, [...rulesSettings.rules, ...selected.map(rule => saveDisabled ? { ...rule, enabled: true } : rule)], { exemptPinned, exemptInternalPages }) : null,
    [isOpen, rawSnapshot, selected, allTabs, rulesSettings.rules, saveDisabled, exemptPinned, exemptInternalPages]);
  const visibleDrafts = onlyNewHits && rawSnapshot ? drafts.filter(rule => (stats?.get(rule.id)?.effectiveHits || 0) > 0) : drafts;
  const hiddenSelected = selected.length - visibleDrafts.filter(rule => !excluded.has(rule.id) && !addedRuleKeys.has(rule.id)).length;

  useEffect(() => {
    setPendingApply(null);
  }, [selected]);

  const incrementalSummary = useMemo(() => {
    const existingNames = new Set(rulesSettings.rules.map((r) => r.name.trim().toLowerCase()));
    let updateCount = 0;
    let addCount = 0;
    selected.forEach((rule) => {
      if (existingNames.has(rule.name.trim().toLowerCase())) updateCount++;
      else addCount++;
    });
    return { addCount, updateCount };
  }, [selected, rulesSettings.rules]);

  if (!isOpen) return null;

  const providerMeta = getProviderMeta(aiConfig, aiConfig.provider);
  const activeModel = aiConfig.model || providerMeta.model;

  const abortCurrentGeneration = () => {
    getGeneration().stop();
    setLiveTrace(null);
    setLiveTraceTiming(null);
    setIsGenerating(false);
  };

  const handleResetChat = () => {
    abortCurrentGeneration();
    setActiveSessionId(null);
    setMessages([
      {
        ...WELCOME_MESSAGE,
        text: "已开启新对话。描述你想整理的标签主题或域名条件，我将为你生成可试算的 **Rule DSL** 规则。",
      },
    ]);
    setAddedRuleKeys(new Set());
    setExcluded(new Set());
    setPreviewRuleId(null);
    setReferencedRuleIds([]);
    setInputPrompt("");
  };

  const handleSelectSession = (session: RuleChatSession) => {
    abortCurrentGeneration();
    setActiveSessionId(session.id);
    setMessages(session.messages.length > 0 ? session.messages : [WELCOME_MESSAGE]);
    setAddedRuleKeys(new Set(session.addedRuleKeys || []));
    setExcluded(new Set());
    setPreviewRuleId(null);
    setReferencedRuleIds([]);
    setHistoryMenuOpen(false);
  };

  const handleRenameSession = (sessionId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    setEditingSessionId(null);
    if (!trimmed) return;
    updateSession(sessionId, { title: trimmed });
  };

  const handleDeleteSession = (sessionId: string) => {
    if (activeSessionId === sessionId) {
      abortCurrentGeneration();
    }
    deleteSession(sessionId);
    if (activeSessionId === sessionId) {
      handleResetChat();
    }
  };

  const handleSendMessage = async (textToSend?: string) => {
    const prompt = (textToSend || inputPrompt).trim();
    if (!prompt || isGenerating) return;

    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai_limit_${Date.now()}`,
          sender: "assistant",
          text: `⏳ **已触发调用限制**：${limitCheck.reason}`,
        },
      ]);
      return;
    }

    const activeRefs = referencedRules;
    const referencedRulesPayload =
      activeRefs.length > 0
        ? `\n\n【用户本次点名引用的已有规则（请优先基于这些规则进行扩展、精简或合并）】:\n\`\`\`json\n${JSON.stringify(
            activeRefs.map((r) => ({
              id: r.id,
              name: r.name,
              enabled: r.enabled,
              scope: r.scope,
              targetScopeId: r.targetScopeId,
              matchMode: r.matchMode,
              conditions: r.conditions,
              action: r.action,
            })),
            null,
            2
          )}\n\`\`\``
        : undefined;

    const userMsg: ChatMessage = {
      id: `user_${Date.now()}`,
      sender: "user",
      text: prompt,
      referencedRuleNames: activeRefs.length > 0 ? activeRefs.map((r) => r.name || r.id) : undefined,
      referencedRulesPayload,
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    if (!textToSend) {
      setInputPrompt("");
    }
    setIsGenerating(true);

    const controller = getGeneration().start();
    const turnStartedAt = Date.now();
    const modelCallStartedAt = Date.now();
    let turnPromptTokens = 0;
    let turnCompletionTokens = 0;
    let streamReasoning = "";
    let usageRecorded = false;

    const contextSummary = [
      includeSnapshotContext && snapshotContext
        ? `附带 ${snapshotContext.unmatchedCount} 个未命中标签摘要`
        : "未附带快照摘要",
      includeExistingRules
        ? `附带 ${rulesSettings.rules.filter((r) => r.enabled).length} 条启用规则边界`
        : "未附带全局规则摘要",
      activeRefs.length > 0 ? `点名引用 ${activeRefs.length} 条完整规则` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    setLiveTrace({
      modelName: activeModel,
      providerName: providerMeta.name,
      durationMs: 0,
      steps: [
        {
          stage: "cluster",
          title: "快照与规则上下文准备",
          summary: contextSummary,
          status: "done",
        },
        {
          stage: "model",
          title: `${providerMeta.name} (${activeModel})`,
          summary: "正在连接并等待模型输出 Rule DSL…",
          status: "running",
        },
        {
          stage: "verify",
          title: "DSL 校验与试算",
          summary: "等待模型输出后校验语法并试算命中数",
          status: "pending",
        },
      ],
    });
    setLiveTraceTiming({ startedAt: turnStartedAt, modelStartedAt: modelCallStartedAt });

    try {
      const existingRuleSummaries = includeExistingRules
        ? rulesSettings.rules
            .filter((r) => r.enabled)
            .slice(0, 25)
            .map((r, idx) => {
              const conds = formatRuleConditionsCompact(r).slice(0, 3).join(" & ") || "无条件";
              const target = r.action?.targetPanelName ? ` -> ${r.action.targetPanelName}` : "";
              return `#${idx + 1} [${r.action?.type || "group"}] ${r.name || r.id}: ${conds}${target}`;
            })
        : [];

      const baseSystemPrompt = [
        aiPrompts?.rulesGeneratorPrompt || DEFAULT_RULES_GENERATOR_PROMPT,
        `只可生成以下动作：${actions.join("、")}。`,
        limit ? `最多生成 ${limit} 条，不要凑数。` : "",
        currentOnly && includeSnapshotContext ? "参考范围不等于规则生效范围，不要仅因参考当前面板就限制规则作用域。" : "",
        "若用户在多轮对话中要求修改或补充，请基于上一轮规则草案进行增量调整，避免与已有规则重复；若需更新同名已有规则，请沿用其准确名称。",
        existingRuleSummaries.length > 0
          ? `当前已启用的规则边界参考（按优先级排序）：\n${existingRuleSummaries.join("\n")}`
          : "",
      ].filter(Boolean).join("\n");
      const systemPrompt =
        includeSnapshotContext && snapshotContext
          ? `${baseSystemPrompt}\n\n【当前快照上下文（未命中高频域名与可用面板/容器）】:\n${snapshotContext.contextText}`
          : baseSystemPrompt;

      const turns = nextMessages
        .filter((m) => m.id !== "welcome")
        .map((m) => {
          if (m.sender === "assistant" && m.suggestedRules && m.suggestedRules.length > 0) {
            return {
              role: "assistant" as const,
              content: `${m.text}\n\n\`\`\`json\n${JSON.stringify({ rules: m.suggestedRules }, null, 2)}\n\`\`\``,
            };
          }
          return {
            role: m.sender as "user" | "assistant",
            content: m.referencedRulesPayload ? `${m.text}${m.referencedRulesPayload}` : m.text,
          };
        });

      const rawResponse = await sendAIConversationRequest(
        { ...aiConfig, callSettings: aiCallSettings },
        systemPrompt,
        turns,
        {
          stream: true,
          signal: controller.signal,
          onReasoningChunk: (_chunk, fullReasoning) => {
            streamReasoning = fullReasoning;
            setLiveTrace((prev) =>
              prev
                ? {
                    ...prev,
                    reasoning: fullReasoning,
                    steps: prev.steps.map((st) =>
                      st.stage === "model"
                        ? { ...st, summary: `实时推理中（已输出 ${fullReasoning.length} 字）` }
                        : st
                    ),
                  }
                : prev
            );
          },
          onContentChunk: (_chunk, fullContent) => {
            if (!streamReasoning) {
              setLiveTrace((prev) =>
                prev
                  ? {
                      ...prev,
                      steps: prev.steps.map((st) =>
                        st.stage === "model"
                          ? { ...st, summary: `正在接收规则输出（${fullContent.length} 字）` }
                          : st
                      ),
                    }
                  : prev
              );
            }
          },
          onReasoning: (fullReasoning) => {
            if (fullReasoning && !streamReasoning) {
              streamReasoning = fullReasoning;
            }
          },
          onUsage: (u) => {
            usageRecorded = true;
            turnPromptTokens += u.promptTokens || 0;
            turnCompletionTokens += u.completionTokens || 0;
            recordAIUsage(u);
          },
        }
      );
      if (controller.signal.aborted) return;
      const modelDurationMs = Date.now() - modelCallStartedAt;
      if (!usageRecorded) {
        recordAIUsage({ promptTokens: 0, completionTokens: 0 });
      }

      const { rules, cleanedText, validationIssues } = parseAIRulesFromResponse(
        rawResponse,
        getRuleValidationContext(useSnapshotStore.getState().rawSnapshot)
      );
      const validationErrors = validationIssues?.filter((issue) => issue.severity === "error") || [];
      const validationErrorSummary =
        validationErrors.length > 0
          ? validationErrors.map((issue) => `${issue.path}：${issue.message}`).join("\n")
          : undefined;
      const allowed = rules?.filter((rule) => actions.includes(rule.action?.type ?? "group"));
      const suggestedRules = limit ? allowed?.slice(0, limit) : allowed;

      const finalTrace: ThinkingTrace = {
        modelName: activeModel,
        providerName: providerMeta.name,
        durationMs: Date.now() - turnStartedAt,
        promptTokens: turnPromptTokens,
        completionTokens: turnCompletionTokens,
        reasoning: streamReasoning || undefined,
        steps: [
          {
            stage: "cluster",
            title: "快照与规则上下文准备",
            summary: contextSummary,
            status: "done",
          },
          {
            stage: "model",
            title: `${providerMeta.name} (${activeModel})`,
            summary: streamReasoning
              ? `返回 ${streamReasoning.length} 字推理过程`
              : "模型响应已完成",
            durationMs: modelDurationMs,
            status: "done",
          },
          {
            stage: "verify",
            title: "DSL 校验与试算",
            summary: validationErrors.length
              ? `发现 ${validationErrors.length} 处校验错误`
              : suggestedRules?.length
                ? `校验通过 · 生成 ${suggestedRules.length} 条可用草案`
                : "未解析出可执行规则草案",
            status: validationErrors.length ? "error" : "done",
          },
        ],
      };

      setMessages((prev) => [
        ...prev,
        {
          id: `ai_${Date.now()}`,
          sender: "assistant",
          text:
            validationErrors.length
              ? `规则草案校验未通过：\n${validationErrorSummary}`
              : rules?.length === 0
                ? cleanedText || "本次没有可可靠生成的规则，未修改现有规则。"
                : rules?.length && !suggestedRules?.length
                  ? "本次没有符合允许动作的草案。可调整请求设置后重新生成。"
                  : cleanedText ||
                    (suggestedRules?.length
                      ? `已为你生成 **${suggestedRules.length}** 条 Rule DSL 规则，可直接试算并添加：`
                      : "未能解析出规则 JSON，请尝试更具体地描述域名、路径或关键词条件。"),
          suggestedRules,
          thinkingTrace: finalTrace,
          validationErrorSummary,
        },
      ]);
    } catch (err: any) {
      if (controller.signal.aborted) {
        toast.info("已停止当前规则生成");
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `ai_err_${Date.now()}`,
          sender: "assistant",
          text: `⚠️ **生成失败**：${err.message || "请检查模型接口与 API Key 配置。"}`,
        },
      ]);
    } finally {
      if (getGeneration().settle(controller)) {
        setLiveTrace(null);
        setLiveTraceTiming(null);
        setIsGenerating(false);
      }
    }
  };

  const applySelectedPlan = (plan: RuleDraftApplyPlan) => {
    const currentSettings = useConfigStore.getState().rulesSettings;
    const mergedRules = applyRuleDraftPlan(currentSettings.rules, plan, { saveDisabled });
    const validation = validateRules(mergedRules, { ...getRuleValidationContext(useSnapshotStore.getState().rawSnapshot), requireIds: true });
    if (!validation.valid) { toast.warning(validation.issues.find(issue => issue.severity === "error")?.message || "规则校验失败"); return; }
    const overwrittenCount = plan.overwrites.length;
    const addedCount = plan.additions.length;
    useRulesUndoStore.getState().applyChange(
      { ...currentSettings, rules: validation.rules },
      overwrittenCount > 0 ? "AI 增量更新规则" : "AI 添加规则"
    );
    const appliedKeys = [
      ...plan.overwrites.map((overwrite) => overwrite.draft.id),
      ...plan.additions.map((addition) => addition.id),
    ];
    setAddedRuleKeys(prev => new Set([...prev, ...appliedKeys]));
    setPendingApply(null);
    if (overwrittenCount > 0 && addedCount > 0) {
      toast.success(`已增量应用：新增 ${addedCount} 条，更新 ${overwrittenCount} 条规则`);
    } else if (overwrittenCount > 0) {
      toast.success(`已增量更新 ${overwrittenCount} 条已有规则`);
    } else {
      toast.success(`已添加 ${addedCount} 条新规则`);
    }
  };

  const addSelected = () => {
    if (!selected.length) return;
    const currentSettings = useConfigStore.getState().rulesSettings;
    const plan = planRuleDraftApply(currentSettings.rules, selected);
    if (plan.overwrites.length > 0) {
      setPendingApply(plan);
      return;
    }
    applySelectedPlan(plan);
  };

  const handleMergeDraftIntoRule = (
    draftKey: string,
    incoming: Omit<CategorizationRule, "id">,
    targetRuleId: string
  ) => {
    const currentSettings = useConfigStore.getState().rulesSettings;
    const targetIdx = currentSettings.rules.findIndex((r) => r.id === targetRuleId);
    if (targetIdx === -1) return;
    const target = currentSettings.rules[targetIdx];
    const merged = mergeRuleConditions(target, incoming);
    const nextRules = currentSettings.rules.map((r, i) => (i === targetIdx ? merged : r));
    const validation = validateRules(nextRules, {
      ...getRuleValidationContext(useSnapshotStore.getState().rawSnapshot),
      requireIds: true,
    });
    if (!validation.valid) {
      toast.warning(validation.issues.find((issue) => issue.severity === "error")?.message || "规则校验失败");
      return;
    }
    useRulesUndoStore.getState().applyChange(
      { ...currentSettings, rules: validation.rules },
      `AI 合并规则到「${target.name}」`
    );
    setAddedRuleKeys((prev) => new Set([...prev, draftKey]));
    toast.success(`已将条件合并到「${target.name}」`);
  };

  const getIncludedDrafts = () =>
    visibleDrafts.filter((r) => !addedRuleKeys.has(r.id) && !excluded.has(r.id));

  const handleMergeSelectedDraftsIntoRule = (targetRuleId: string) => {
    const selected = getIncludedDrafts();
    if (selected.length === 0) {
      toast.warning("请先勾选至少 1 条未添加的规则草案");
      return;
    }
    const currentSettings = useConfigStore.getState().rulesSettings;
    const targetIdx = currentSettings.rules.findIndex((r) => r.id === targetRuleId);
    if (targetIdx === -1) return;
    let merged = currentSettings.rules[targetIdx];
    for (const draft of selected) {
      merged = mergeRuleConditions(merged, draft);
    }
    const nextRules = currentSettings.rules.map((r, i) => (i === targetIdx ? merged : r));
    const validation = validateRules(nextRules, {
      ...getRuleValidationContext(useSnapshotStore.getState().rawSnapshot),
      requireIds: true,
    });
    if (!validation.valid) {
      toast.warning(validation.issues.find((issue) => issue.severity === "error")?.message || "规则校验失败");
      return;
    }
    useRulesUndoStore.getState().applyChange(
      { ...currentSettings, rules: validation.rules },
      `AI 批量合并 ${selected.length} 条草案到「${merged.name}」`
    );
    setAddedRuleKeys((prev) => {
      const next = new Set(prev);
      for (const d of selected) next.add(d.id);
      return next;
    });
    toast.success(`已将 ${selected.length} 条草案合并到「${merged.name}」`);
  };

  const handleMergeSelectedDraftsIntoNewRule = (rawName: string) => {
    const selected = getIncludedDrafts();
    if (selected.length < 1) {
      toast.warning("请先勾选至少 1 条未添加的规则草案");
      return;
    }
    const name = rawName.trim() || selected.map((d) => d.name).slice(0, 2).join(" / ") || "合并规则组";
    const first = selected[0];
    let merged: CategorizationRule = {
      ...first,
      id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      enabled: true,
    };
    for (let i = 1; i < selected.length; i++) {
      merged = mergeRuleConditions(merged, selected[i]);
    }
    const currentSettings = useConfigStore.getState().rulesSettings;
    const nextRules = [...currentSettings.rules, merged];
    const validation = validateRules(nextRules, {
      ...getRuleValidationContext(useSnapshotStore.getState().rawSnapshot),
      requireIds: true,
    });
    if (!validation.valid) {
      toast.warning(validation.issues.find((issue) => issue.severity === "error")?.message || "规则校验失败");
      return;
    }
    useRulesUndoStore.getState().applyChange(
      { ...currentSettings, rules: validation.rules },
      `AI 合并 ${selected.length} 条草案为新规则「${name}」`
    );
    setAddedRuleKeys((prev) => {
      const next = new Set(prev);
      for (const d of selected) next.add(d.id);
      return next;
    });
    setNewMergedGroupOpen(false);
    setNewMergedGroupName("");
    toast.success(`已合并 ${selected.length} 条草案为新规则「${name}」`);
  };

  return (
    <>
      <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <Dialog.Backdrop style={{ zIndex: 110 }} />
        <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
          <Dialog.Content
            className="h-[84vh] w-[94vw] max-w-[740px] rounded-2xl border border-border bg-card text-foreground shadow-[0_24px_48px_rgba(0,0,0,0.45)]"
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-[0.6rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles size={16} className="text-[var(--accent)]" />
                <Dialog.Title className="text-[0.94rem] font-bold">
                  AI 规则生成助手
                </Dialog.Title>
              </div>

              <div className="flex items-center gap-[0.4rem]">
                <Popover.Root
                  open={historyMenuOpen}
                  onOpenChange={(d) => {
                    setHistoryMenuOpen(d.open);
                    if (!d.open) setEditingSessionId(null);
                  }}
                  positioning={{ placement: "bottom-end", gutter: 6 }}
                  lazyMount
                  unmountOnExit
                >
                  <Popover.Trigger asChild>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      title="对话历史"
                      className={cn(
                        "px-[0.45rem] py-[0.3rem]",
                        historyMenuOpen ? "text-[var(--accent)]" : "text-muted-foreground"
                      )}
                    >
                      <History size={14} />
                      <ChevronDown size={11} />
                    </Button>
                  </Popover.Trigger>

                  <Popover.Positioner>
                    <Popover.Content
                      className="flex w-[290px] max-w-[88vw] flex-col overflow-hidden"
                      style={{ zIndex: 1300 }}
                    >
                      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-[0.55rem] text-[0.72rem] font-semibold text-muted-foreground">
                        <span>对话历史 ({sessions.length})</span>
                      </div>

                      <div className="flex max-h-[280px] flex-col gap-[0.2rem] overflow-y-auto p-[0.35rem]">
                        {sessions.length === 0 ? (
                          <div className="px-2 py-4 text-center text-[0.75rem] text-muted-foreground">
                            暂无历史对话
                          </div>
                        ) : (
                          sessions.map((session) => {
                            const isActive = session.id === activeSessionId;
                            const isEditing = editingSessionId === session.id;
                            return (
                              <div
                                key={session.id}
                                onClick={() => {
                                  if (!isEditing) handleSelectSession(session);
                                }}
                                className={cn(
                                  "flex items-center justify-between gap-[0.35rem] rounded-[0.45rem] px-2 py-[0.4rem]",
                                  isEditing ? "cursor-default" : "cursor-pointer",
                                  isActive
                                    ? "bg-accent text-accent-foreground"
                                    : "bg-transparent text-foreground"
                                )}
                              >
                                {isEditing ? (
                                  <div
                                    className="flex min-w-0 flex-1 items-center gap-1"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <Input
                                      size="xs"
                                      type="text"
                                      value={editingTitleValue}
                                      onChange={(e) => setEditingTitleValue(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (shouldSubmitOnEnter(e)) handleRenameSession(session.id, editingTitleValue);
                                        if (e.key === "Escape") setEditingSessionId(null);
                                      }}
                                      autoFocus
                                      className="min-w-0 flex-1 rounded-[4px] bg-card px-[0.35rem] py-[0.15rem] text-[0.74rem]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRenameSession(session.id, editingTitleValue)}
                                      className="cursor-pointer border-0 bg-transparent p-[2px] text-[var(--accent)]"
                                    >
                                      <Check size={12} />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <div className="min-w-0 flex-1">
                                      <div
                                        className={cn(
                                          "overflow-hidden text-ellipsis whitespace-nowrap text-[0.75rem]",
                                          isActive ? "font-semibold" : "font-medium"
                                        )}
                                      >
                                        {session.title}
                                      </div>
                                      <div className="text-[0.66rem] text-muted-foreground">
                                        {session.messages.filter((m) => m.sender === "user").length} 轮对话
                                      </div>
                                    </div>
                                    <div
                                      className="flex shrink-0 items-center gap-[2px]"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        title="重命名"
                                        onClick={() => {
                                          setEditingSessionId(session.id);
                                          setEditingTitleValue(session.title);
                                        }}
                                        className="flex cursor-pointer border-0 bg-transparent p-[3px] text-muted-foreground"
                                      >
                                        <Edit3 size={12} />
                                      </button>
                                      <button
                                        type="button"
                                        title="删除"
                                        onClick={() => handleDeleteSession(session.id)}
                                        className="flex cursor-pointer border-0 bg-transparent p-[3px] text-muted-foreground"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </Popover.Content>
                  </Popover.Positioner>
                </Popover.Root>

                <Button
                  title="规则助手设置"
                  aria-haspopup="dialog"
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings size={14} />
                </Button>
                <Button variant="ghost" size="xs" pill disabled={isGenerating} onClick={handleResetChat} title="新对话">
                  <Plus size={15} />
                </Button>

                <Dialog.CloseTrigger asChild>
                  <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1">
                    <X size={15} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </div>
            </div>

            {/* Message Stream */}
            <div className="flex min-h-0 flex-1 flex-col gap-[0.95rem] overflow-y-auto px-[1.15rem] py-4">
              {messages.map((msg) => {
                const isUser = msg.sender === "user";

                return (
                  <div
                    key={msg.id}
                    className={cn(
                      "flex items-start gap-[0.65rem]",
                      isUser ? "flex-row-reverse" : "flex-row"
                    )}
                  >
                    <div
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                        isUser
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-[var(--bg-surface)] text-[var(--accent)]"
                      )}
                    >
                      {isUser ? <User size={14} /> : <Bot size={14} />}
                    </div>

                    <div
                      className={cn(
                        "min-w-0",
                        isUser
                          ? "max-w-[78%] flex-none rounded-[1rem_1rem_0.25rem_1rem] border border-border bg-[var(--bg-surface)] px-[0.9rem] py-[0.55rem]"
                          : "max-w-full flex-1 rounded-none border-0 bg-transparent p-0"
                      )}
                    >
                      {isUser && msg.referencedRuleNames && msg.referencedRuleNames.length > 0 && (
                        <div className="mb-[0.35rem] flex flex-wrap gap-[0.28rem]">
                          {msg.referencedRuleNames.map((rName, idx) => (
                            <span
                              key={`${msg.id}_ref_${idx}`}
                              className="inline-flex items-center gap-[0.2rem] rounded-full border border-[var(--accent-border)] bg-accent px-[0.42rem] py-[0.1rem] text-[0.66rem] font-semibold text-accent-foreground"
                            >
                              <Paperclip size={10} />
                              <span>{rName}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <MarkdownView content={msg.text} />
                      {!isUser && msg.thinkingTrace && (
                        <div className="mt-[0.45rem]">
                          <ThinkingTraceView trace={msg.thinkingTrace} />
                        </div>
                      )}
                      {!isUser && msg.validationErrorSummary && !isGenerating && (
                        <div className="mt-[0.45rem]">
                          <Button
                            variant="outline"
                            size="xs"
                            pill
                            onClick={() =>
                              handleSendMessage(
                                `请修正上一轮规则草案中的以下校验错误，并重新输出完整合法的 Rule DSL JSON：\n${msg.validationErrorSummary}`
                              )
                            }
                            className="gap-[0.3rem] text-[0.72rem]"
                          >
                            <Wrench size={11} />
                            <span>让 AI 自动修正</span>
                          </Button>
                        </div>
                      )}

                    </div>
                  </div>
                );
              })}

              {/* Quick Prompts on Empty Conversation */}
              {messages.length <= 1 && !isGenerating && (
                <div className="flex flex-wrap gap-[0.45rem] pl-[2.35rem]">
                  {includeSnapshotContext && snapshotContext && snapshotContext.unmatchedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSendMessage(
                          `请根据摘要中的未命中高频域名（共 ${snapshotContext.unmatchedCount} 个未命中标签），提炼最实用的自动化归类规则。`
                        )
                      }
                      className="cursor-pointer rounded-full border border-[var(--accent-border)] bg-accent px-[0.8rem] py-[0.42rem] text-[0.75rem] font-semibold text-accent-foreground"
                    >
                      ✨ 为当前 {snapshotContext.unmatchedCount} 个未命中标签推荐规则
                    </button>
                  )}

                  {CURATED_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => handleSendMessage(item.prompt)}
                      className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-[0.4rem] text-[0.74rem] text-muted-foreground"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}

              {isGenerating && (
                <div className="flex items-start gap-[0.65rem]">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-[var(--bg-surface)] text-[var(--accent)]">
                    <Loader2 size={14} className="animate-spin" />
                  </div>
                  <div className="min-w-0 flex-1">
                    {liveTrace && liveTraceTiming ? (
                      <LiveRuleThinkingTrace
                        trace={liveTrace}
                        startedAt={liveTraceTiming.startedAt}
                        modelStartedAt={liveTraceTiming.modelStartedAt}
                      />
                    ) : (
                      <div className="flex items-center gap-2 pt-[0.35rem] text-[0.78rem] text-muted-foreground">
                        <span>正在生成 Rule DSL 规则...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {drafts.length > 0 && (() => {
                const includedCount = visibleDrafts.filter((r) => !addedRuleKeys.has(r.id) && !excluded.has(r.id)).length;
                return (
                <section aria-label="最新规则草案" className="flex flex-col gap-[0.55rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h3 className="m-0 text-[0.84rem] font-bold text-foreground">
                        最新规则草案 · {drafts.length} 条
                      </h3>
                      <span className="text-[0.72rem] text-muted-foreground">
                        已有规则优先，勾选后按顺序试算
                      </span>
                    </div>
                    {includedCount > 0 && (
                      <Menu.Root
                        onSelect={(details) => {
                          if (details.value === "__new_group__") {
                            setNewMergedGroupName("");
                            setNewMergedGroupOpen(true);
                          } else {
                            handleMergeSelectedDraftsIntoRule(details.value);
                          }
                        }}
                        positioning={{ placement: "bottom-end", gutter: 4 }}
                        lazyMount
                        unmountOnExit
                      >
                        <Menu.Trigger asChild>
                          <Button variant="outline" size="xs" pill disabled={isGenerating}>
                            <GitMerge size={12} />
                            <span>合并已选 ({includedCount}) 到…</span>
                          </Button>
                        </Menu.Trigger>
                        <Menu.Positioner style={{ zIndex: 1400 }}>
                          <Menu.Content className="max-h-[260px] min-w-[200px] overflow-y-auto">
                            <Menu.Item value="__new_group__">
                              <span className="font-semibold text-accent-foreground">
                                + 合并为新规则分组…
                              </span>
                            </Menu.Item>
                            {rulesSettings.rules.length > 0 && <Menu.Separator />}
                            {rulesSettings.rules.map((existingRule) => (
                              <Menu.Item key={existingRule.id} value={existingRule.id}>
                                <span className="inline-flex items-center gap-[0.4rem]">
                                  <span
                                    className="h-[7px] w-[7px] shrink-0 rounded-full"
                                    style={{ backgroundColor: existingRule.color || "var(--accent)" }}
                                  />
                                  <span>{existingRule.name || existingRule.id}</span>
                                </span>
                              </Menu.Item>
                            ))}
                          </Menu.Content>
                        </Menu.Positioner>
                      </Menu.Root>
                    )}
                  </div>

                  {newMergedGroupOpen && includedCount > 0 && (
                    <div className="flex flex-wrap items-center gap-[0.45rem] rounded-[0.6rem] border border-[var(--accent-border)] bg-[var(--bg-surface)] px-[0.7rem] py-2">
                      <Input
                        autoFocus
                        value={newMergedGroupName}
                        onChange={(e) => setNewMergedGroupName(e.target.value)}
                        placeholder={`输入新规则分组名称（将合并 ${includedCount} 条草案）`}
                        onKeyDown={(e) => {
                          if (shouldSubmitOnEnter(e)) {
                            e.preventDefault();
                            handleMergeSelectedDraftsIntoNewRule(newMergedGroupName);
                          } else if (e.key === "Escape") {
                            setNewMergedGroupOpen(false);
                          }
                        }}
                        className="min-w-[180px] flex-1 text-[0.78rem]"
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        pill
                        onClick={() => setNewMergedGroupOpen(false)}
                      >
                        取消
                      </Button>
                      <Button
                        variant="solid"
                        size="xs"
                        pill
                        onClick={() => handleMergeSelectedDraftsIntoNewRule(newMergedGroupName)}
                      >
                        创建并合并
                      </Button>
                    </div>
                  )}

                  {visibleDrafts.length === 0 && (
                    <p className="m-0 text-[0.78rem] text-muted-foreground">
                      当前筛选下没有可显示的草案。可在齿轮设置中关闭筛选。
                    </p>
                  )}

                  {visibleDrafts.map((rule) => {
                    const saved = addedRuleKeys.has(rule.id);
                    const included = !saved && !excluded.has(rule.id);
                    const hits = stats?.get(rule.id);
                    const chips = formatRuleConditionsCompact(rule);
                    const actionLabel = ACTION_LABELS[rule.action?.type || "group"];

                    return (
                      <article
                        key={rule.id}
                        className={cn(
                          "flex flex-col gap-2 rounded-xl border bg-[var(--bg-surface)] px-[0.9rem] py-3",
                          included ? "border-[var(--accent-border)]" : "border-border",
                          saved && "opacity-[0.72]"
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Checkbox
                            checked={included}
                            disabled={saved || isGenerating}
                            onChange={() =>
                              setExcluded((prev) => {
                                const next = new Set(prev);
                                if (next.has(rule.id)) next.delete(rule.id);
                                else next.add(rule.id);
                                return next;
                              })
                            }
                            label={
                              <span className="inline-flex min-w-0 items-center gap-[0.45rem]">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: rule.color || "var(--accent)" }}
                                />
                                <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                                  {rule.name}
                                </span>
                              </span>
                            }
                            ariaLabel={`包含规则 ${rule.name}`}
                            className={cn(
                              "inline-flex min-w-[160px] flex-1 items-center gap-[0.45rem] text-[0.82rem] font-semibold text-foreground",
                              saved ? "cursor-default" : "cursor-pointer"
                            )}
                          />

                          <Badge variant="subtle" size="sm" className="text-[0.68rem]">
                            {actionLabel}
                          </Badge>

                          <button
                            type="button"
                            disabled={!hits || hits.potentialHits === 0}
                            onClick={() =>
                              setPreviewRuleId((prev) => (prev === rule.id ? null : rule.id))
                            }
                            title={
                              hits && hits.potentialHits > 0
                                ? `点击预览匹配的标签页 · ${getRuleEffectiveHitTooltip(rule)}`
                                : undefined
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full border px-2 py-[0.14rem] text-[0.68rem] font-semibold",
                              previewRuleId === rule.id ? "border-[var(--accent-border)]" : "border-transparent",
                              hits && hits.effectiveHits > 0
                                ? "bg-accent text-accent-foreground"
                                : "bg-card text-muted-foreground",
                              hits && hits.potentialHits > 0 ? "cursor-pointer" : "cursor-default"
                            )}
                          >
                            {hits && hits.potentialHits > 0 && <Eye size={11} />}
                            <span>
                              {saved
                                ? "已加入"
                                : !included
                                  ? "未选中"
                                  : !hits
                                    ? "未试算"
                                    : rule.action?.type === "exempt"
                                      ? `保护 ${hits.effectiveHits} 页 (总命中 ${hits.potentialHits})`
                                      : `+${hits.effectiveHits} 页 (总命中 ${hits.potentialHits})`}
                            </span>
                          </button>

                          {!saved && (
                            <div className="flex items-center gap-[0.2rem]">
                              {rulesSettings.rules.length > 0 && (
                                <Menu.Root
                                  open={mergeMenuRuleId === rule.id}
                                  onOpenChange={(d) => setMergeMenuRuleId(d.open ? rule.id : null)}
                                  positioning={{ placement: "bottom-end", gutter: 4 }}
                                  lazyMount
                                  unmountOnExit
                                  onSelect={({ value }) => {
                                    handleMergeDraftIntoRule(rule.id, rule, value);
                                    setMergeMenuRuleId(null);
                                  }}
                                >
                                  <Menu.Trigger asChild>
                                    <Button
                                      data-sr-merge-trigger="true"
                                      variant="ghost"
                                      size="xs"
                                      disabled={isGenerating}
                                      title="将此草案条件合并到现有规则"
                                    >
                                      <GitMerge size={12} />
                                      <span>合并到</span>
                                    </Button>
                                  </Menu.Trigger>
                                  <Menu.Positioner style={{ zIndex: 1400 }}>
                                    <Menu.Content
                                      data-sr-merge-menu="true"
                                      className="max-h-[220px] overflow-y-auto"
                                    >
                                      {rulesSettings.rules.map((existingRule) => (
                                        <Menu.Item key={existingRule.id} value={existingRule.id}>
                                          <span className="inline-flex items-center gap-[0.4rem]">
                                            <span
                                              className="h-[7px] w-[7px] shrink-0 rounded-full"
                                              style={{ backgroundColor: existingRule.color || "var(--accent)" }}
                                            />
                                            <span>{existingRule.name || existingRule.id}</span>
                                          </span>
                                        </Menu.Item>
                                      ))}
                                    </Menu.Content>
                                  </Menu.Positioner>
                                </Menu.Root>
                              )}
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={isGenerating}
                                onClick={() => setEditingDraft({ key: rule.id, rule })}
                              >
                                <Edit3 size={12} />
                                <span>编辑</span>
                              </Button>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-[0.35rem]">
                          {chips.map((chipText, idx) => (
                            <span
                              key={`${rule.id}_chip_${idx}`}
                              className="rounded-[0.4rem] border border-[var(--border-subtle)] bg-card px-[0.45rem] py-[0.15rem] font-mono text-[0.7rem] text-foreground"
                            >
                              {chipText}
                            </span>
                          ))}
                          {!!hits?.shadowedHits && (
                            <span className="inline-flex flex-wrap items-center gap-[0.35rem] text-[0.7rem] text-[var(--warning)]">
                              <span>
                                ⚠ {hits.shadowedHits} 页已被更靠前规则优先命中
                                {hits.shadowedBy && hits.shadowedBy.length > 0 && `：${hits.shadowedBy.map(s => `${s.ruleName} (${s.count})`).join("、")}`}
                              </span>
                              {!saved && hits.shadowedBy && hits.shadowedBy.length > 1 ? (
                                <Menu.Root
                                  onSelect={(details) => handleMergeDraftIntoRule(rule.id, rule, details.value)}
                                  positioning={{ placement: "bottom-start", gutter: 4 }}
                                  lazyMount
                                  unmountOnExit
                                >
                                  <Menu.Trigger asChild>
                                    <button
                                      type="button"
                                      className="cursor-pointer rounded-full border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-[0.45rem] py-[0.08rem] text-[0.66rem] font-semibold text-[var(--warning)]"
                                    >
                                      选择重叠规则合并…
                                    </button>
                                  </Menu.Trigger>
                                  <Menu.Positioner style={{ zIndex: 1400 }}>
                                    <Menu.Content className="max-h-[220px] overflow-y-auto">
                                      {hits.shadowedBy.map((s) => (
                                        <Menu.Item key={s.ruleId} value={s.ruleId}>
                                          <span>{s.ruleName} ({s.count})</span>
                                        </Menu.Item>
                                      ))}
                                    </Menu.Content>
                                  </Menu.Positioner>
                                </Menu.Root>
                              ) : !saved && hits.shadowedBy?.[0] && (
                                <button
                                  type="button"
                                  onClick={() => handleMergeDraftIntoRule(rule.id, rule, hits.shadowedBy![0].ruleId)}
                                  className="cursor-pointer rounded-full border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-[0.45rem] py-[0.08rem] text-[0.66rem] font-semibold text-[var(--warning)]"
                                >
                                  合并到「{hits.shadowedBy[0].ruleName}」
                                </button>
                              )}
                            </span>
                          )}
                        </div>

                        {previewRuleId === rule.id && (() => {
                          const compiledPreviewRule = compileRule(rule);
                          const matchedTabs = allTabs.filter(
                            (t) =>
                              isTabEligibleForRules(t, { exemptPinned, exemptInternalPages }) &&
                              matchTabWithCompiledRule(t, compiledPreviewRule)
                          );
                          const sample = matchedTabs.slice(0, 15);
                          return (
                            <div className="mt-[0.2rem] flex max-h-[170px] flex-col gap-[0.28rem] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-card px-[0.65rem] py-2">
                              <div className="mb-[0.1rem] flex items-center justify-between text-[0.68rem] text-muted-foreground">
                                <span>命中标签预览（共 {matchedTabs.length} 项，展示前 {sample.length} 项）</span>
                                <button
                                  type="button"
                                  onClick={() => setPreviewRuleId(null)}
                                  className="cursor-pointer border-0 bg-transparent text-[0.68rem] text-muted-foreground"
                                >
                                  收起
                                </button>
                              </div>
                              {sample.map((tab) => (
                                <div
                                  key={tab.id}
                                  className="flex items-center justify-between gap-2 text-[0.71rem] text-foreground"
                                >
                                  <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                                    {tab.title || tab.url}
                                  </span>
                                  <span className="max-w-[42%] shrink-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.65rem] text-muted-foreground">
                                    {tab.url}
                                  </span>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </article>
                    );
                  })}
                </section>
                );
              })()}
              <div ref={messagesEndRef} />
            </div>

            {/* Bottom Composer (normal flex flow so it never covers messages or drafts) */}
            <div className="flex shrink-0 flex-col gap-[0.4rem] bg-card px-[1.15rem] pt-2 pb-3">
              {pendingApply && pendingApply.overwrites.length > 0 && (
                <div
                  role="alertdialog"
                  aria-label="确认覆盖同名规则"
                  className="pointer-events-auto flex flex-col gap-[0.4rem] rounded-xl border border-[var(--warning-border,var(--border-card))] bg-[var(--bg-surface)] px-3 py-[0.55rem] text-[0.72rem] text-foreground shadow-[0_2px_10px_rgba(0,0,0,0.08)]"
                >
                  <div className="font-semibold">以下同名规则将被覆盖，请确认字段差异：</div>
                  <div className="flex max-h-[150px] flex-col gap-[0.35rem] overflow-y-auto">
                    {pendingApply.overwrites.map((overwrite) => (
                      <div key={overwrite.draft.id} className="flex flex-col gap-[0.15rem]">
                        <strong className="text-[var(--warning)]">{overwrite.ruleName}</strong>
                        {overwrite.diffs.length === 0 ? (
                          <span className="text-muted-foreground">无字段差异</span>
                        ) : (
                          <ul className="m-0 pl-[1.1rem] text-muted-foreground">
                            {overwrite.diffs.map((diff) => (
                              <li key={diff.field}>
                                {diff.label}：{diff.before || "（空）"} → {diff.after || "（空）"}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end gap-[0.4rem]">
                    <Button variant="outline" size="xs" pill onClick={() => setPendingApply(null)}>
                      取消
                    </Button>
                    <Button variant="solid" size="xs" pill onClick={() => applySelectedPlan(pendingApply)}>
                      确认覆盖
                    </Button>
                  </div>
                </div>
              )}

              {(drafts.length > 0 || hiddenSelected > 0) && (
                <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-[0.35rem] text-[0.74rem] text-muted-foreground shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
                  <span>
                    {[
                      includeSnapshotContext && snapshotContext ? "附带快照摘要" : "",
                      includeExistingRules && rulesSettings.rules.length > 0 ? "附带规则摘要" : "",
                      referencedRules.length > 0 ? `已引用 ${referencedRules.length} 条规则` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "仅发送对话"}
                  </span>
                  {hiddenSelected > 0 && <span>已选 {selected.length} 条，其中 {hiddenSelected} 条被筛选隐藏</span>}
                  {drafts.length > 0 && (
                    <Button variant="solid" size="xs" pill disabled={!selected.length || isGenerating} onClick={addSelected}>
                      {incrementalSummary.updateCount > 0
                        ? `增量应用 (新增 ${incrementalSummary.addCount} · 更新 ${incrementalSummary.updateCount})`
                        : `将选中的 ${selected.length} 条加入规则库`}
                    </Button>
                  )}
                </div>
              )}

              {referencedRules.length > 0 && (
                <div className="pointer-events-auto flex flex-wrap items-center gap-[0.35rem] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.6rem] py-1 text-[0.71rem]">
                  <span className="font-semibold text-muted-foreground">已引用规则:</span>
                  {referencedRules.map((r) => (
                    <span
                      key={r.id}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-accent px-[0.48rem] py-[0.14rem] font-semibold text-accent-foreground"
                    >
                      <span>{r.name || r.id}</span>
                      <button
                        type="button"
                        onClick={() => toggleReferencedRule(r.id)}
                        title="取消引用"
                        className="inline-flex cursor-pointer border-0 bg-transparent p-0 text-inherit"
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setReferencedRuleIds([])}
                    className="ml-auto cursor-pointer border-0 bg-transparent text-[0.68rem] text-muted-foreground"
                  >
                    清空
                  </button>
                </div>
              )}

              <div className="pointer-events-auto flex items-end gap-2 rounded-3xl border border-border bg-card py-[0.45rem] pr-[0.55rem] pl-[0.7rem] shadow-[0_4px_16px_rgba(0,0,0,0.08)]">
                {rulesSettings.rules.length > 0 && (
                  <Popover.Root
                    open={refMenuOpen}
                    onOpenChange={(d) => setRefMenuOpen(d.open)}
                    positioning={{ placement: "top-start", offset: { mainAxis: 8 } }}
                    lazyMount
                    unmountOnExit
                  >
                    <Popover.Trigger asChild>
                      <button
                        type="button"
                        disabled={isGenerating}
                        title="引用已有规则发送给 AI（用于定向扩充、精简或合并）"
                        className={cn(
                          "inline-flex h-8 shrink-0 items-center gap-1 rounded-full border text-[0.72rem] font-semibold",
                          referencedRules.length > 0
                            ? "border-[var(--accent-border)] bg-accent px-[0.55rem] text-accent-foreground"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.45rem] text-muted-foreground",
                          isGenerating ? "cursor-not-allowed" : "cursor-pointer"
                        )}
                      >
                        <Paperclip size={13} />
                        {referencedRules.length > 0 && <span>{referencedRules.length}</span>}
                      </button>
                    </Popover.Trigger>
                    <Popover.Positioner style={{ zIndex: 1300 }}>
                      <Popover.Content className="flex w-[300px] max-w-[min(300px,86vw)] flex-col gap-[0.45rem] p-[0.7rem]">
                        <div className="flex items-center justify-between">
                          <span className="text-[0.78rem] font-bold">
                            引用已有规则 ({rulesSettings.rules.length})
                          </span>
                          {referencedRuleIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setReferencedRuleIds([])}
                              className="cursor-pointer border-0 bg-transparent text-[0.7rem] text-muted-foreground"
                            >
                              清空已选
                            </button>
                          )}
                        </div>
                        <div className="flex max-h-[220px] flex-col gap-1 overflow-y-auto">
                          {rulesSettings.rules.map((r) => {
                            const checked = referencedRuleIds.includes(r.id);
                            return (
                              <Checkbox
                                key={r.id}
                                checked={checked}
                                onChange={() => toggleReferencedRule(r.id)}
                                label={
                                  <span className="inline-flex min-w-0 flex-1 items-center gap-[0.45rem]">
                                    <span
                                      className="h-[7px] w-[7px] shrink-0 rounded-full"
                                      style={{ backgroundColor: r.color || "var(--accent)" }}
                                    />
                                    <span
                                      className={cn(
                                        "flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-foreground",
                                        checked ? "font-semibold" : "font-normal"
                                      )}
                                    >
                                      {r.name || r.id}
                                    </span>
                                    {!r.enabled && (
                                      <span className="shrink-0 text-[0.65rem] text-muted-foreground">
                                        已停用
                                      </span>
                                    )}
                                  </span>
                                }
                                ariaLabel={`引用规则 ${r.name || r.id}`}
                                className={cn(
                                  "flex cursor-pointer items-center gap-[0.45rem] rounded-[0.45rem] px-[0.45rem] py-[0.35rem] text-[0.74rem]",
                                  checked ? "bg-accent" : "bg-transparent"
                                )}
                              />
                            );
                          })}
                        </div>
                      </Popover.Content>
                    </Popover.Positioner>
                  </Popover.Root>
                )}
                <Textarea
                  className="sr-ai-composer-input max-h-[120px] flex-1 resize-none overflow-y-auto border-0 bg-transparent px-0 py-1 font-[inherit] text-[0.84rem] leading-[1.45] text-foreground focus-visible:outline-none"
                  rows={1}
                  value={inputPrompt}
                  onChange={(e) => setInputPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (shouldSubmitOnEnter(e)) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="描述你的分类规则需求，支持多轮追问调整（Enter 发送，Shift+Enter 换行）..."
                />
                <Button
                  variant={isGenerating ? "outline" : "solid"}
                  size="sm"
                  pill
                  disabled={!isGenerating && !inputPrompt.trim()}
                  onClick={() => {
                    if (isGenerating) {
                      abortCurrentGeneration();
                    } else {
                      handleSendMessage();
                    }
                  }}
                  className={cn(
                    "h-[34px] shrink-0 px-[0.9rem]",
                    isGenerating && "border-[var(--danger-border)] bg-[var(--danger-subtle)] text-[var(--danger)]"
                  )}
                >
                  {isGenerating ? (
                    <>
                      <Square size={11} fill="currentColor" />
                      <span>停止</span>
                    </>
                  ) : (
                    <>
                      <Send size={13} />
                      <span>生成</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>

      {/* Edit Before Adding */}
      <RuleEditorModal
        isOpen={Boolean(editingDraft)}
        initialRule={editingDraft?.rule || null}
        isNew
        panels={rawSnapshot?.panels || {}}
        containers={rawSnapshot?.containers || {}}
        snapshotTabs={allTabs}
        validationContext={getRuleValidationContext(rawSnapshot)}
        existingRules={rulesSettings.rules}
        onClose={() => setEditingDraft(null)}
        onSave={(saved) => {
          if (editingDraft) {
            setMessages(prev => prev.map(msg => msg.id === batch?.id ? { ...msg,
              suggestedRules: msg.suggestedRules?.map((rule, i) => `${msg.id}_${i}` === editingDraft.key ? saved : rule),
            } : msg));
            setEditingDraft(null);
          }
        }}
        onMergeIntoExisting={(targetId, incoming) => {
          if (editingDraft) {
            handleMergeDraftIntoRule(editingDraft.key, incoming, targetId);
            setEditingDraft(null);
          }
        }}
      />

      {/* Rule Assistant Settings Hop-up */}
      <Dialog.Root open={settingsOpen} onOpenChange={(open) => setSettingsOpen(open)}>
        <Dialog.Backdrop style={{ zIndex: 130 }} />
        <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 140 }}>
          <Dialog.Content
            className="max-h-[85vh] w-[min(480px,92vw)] rounded-2xl border border-border bg-card shadow-[0_18px_48px_rgba(0,0,0,0.16)]"
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            <header className="flex items-center gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.9rem]">
              <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[0.6rem] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
                <Settings size={15} />
              </div>
              <Dialog.Title className="m-0 flex-1 text-[0.95rem] font-bold text-foreground">
                规则助手设置
              </Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" title="关闭设置" className="h-7 w-7 p-0">
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </header>

            <div className="flex flex-col gap-[1.15rem] overflow-y-auto p-5">
              {/* Section: Next Generation */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="shrink-0 text-[0.8rem] font-bold text-foreground">使用模型:</span>
                  <AIModelDropdown placement="bottom-end" compact />
                </div>

                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-[0.45rem] text-[0.76rem] font-semibold text-muted-foreground">
                    允许生成的动作（至少一项）
                  </legend>
                  <div className="flex flex-wrap gap-[0.45rem]">
                    {(Object.keys(ACTION_LABELS) as RuleActionType[]).map((action) => (
                      <Button
                        key={action}
                        size="xs"
                        pill
                        aria-pressed={actions.includes(action)}
                        variant={actions.includes(action) ? "solid" : "outline"}
                        disabled={actions.length === 1 && actions.includes(action)}
                        onClick={() =>
                          setUISettings({
                            ruleAssistantActions: actions.includes(action)
                              ? actions.filter((a) => a !== action)
                              : [...actions, action],
                          })
                        }
                      >
                        {ACTION_LABELS[action]}
                      </Button>
                    ))}
                  </div>
                </fieldset>

                <div className="grid grid-cols-2 gap-[0.65rem]">
                  <UnifiedSelect
                    label="每次最多生成"
                    stackVertical
                    value={String(limit)}
                    onChange={(val) => setUISettings({ ruleAssistantLimit: Number(val) as 0 | 3 | 5 })}
                    options={[
                      { value: "0", label: "不限" },
                      { value: "3", label: "3 条" },
                      { value: "5", label: "5 条" },
                    ]}
                  />

                  <UnifiedSelect
                    label="摘要参考范围"
                    stackVertical
                    disabled={!includeSnapshotContext}
                    value={currentOnly ? "current" : "all"}
                    onChange={(val) => setUISettings({ ruleAssistantCurrentPanel: val === "current" })}
                    options={[
                      { value: "all", label: "全部面板未命中" },
                      { value: "current", label: "当前面板未命中" },
                    ]}
                  />
                </div>

                <SwitchRow
                  label="附带当前快照摘要"
                  description="仅限制本次附带的摘要，不改变规则生效范围。"
                  checked={includeSnapshotContext}
                  onChange={setIncludeSnapshotContext}
                  fontSize="0.8rem"
                />

                <SwitchRow
                  label="附带现有规则摘要"
                  description="将已启用规则的边界摘要发给 AI，避免重复生成并辅助增量合并。"
                  checked={includeExistingRules}
                  onChange={setIncludeExistingRules}
                  fontSize="0.8rem"
                />

                {includeSnapshotContext && snapshotContext && (
                  <CollapsibleSection
                    chevronPosition="left"
                    className="text-[0.74rem] text-muted-foreground"
                    trigger={<span className="font-semibold">查看本次附带的摘要</span>}
                  >
                    <pre className="mt-[0.45rem] max-h-[140px] overflow-y-auto rounded-[0.55rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-[0.65rem] whitespace-pre-wrap wrap-anywhere">
                      {snapshotContext.contextText}
                    </pre>
                  </CollapsibleSection>
                )}
              </div>

              {/* Section: Review & Save */}
              <div className="flex flex-col gap-[0.6rem] border-t border-[var(--border-subtle)] pt-[0.85rem]">
                <span className="text-[0.8rem] font-bold text-foreground">审核与入库</span>

                {[
                  {
                    label: "入库时统一停用",
                    desc: "关闭时保留草案原有的启用状态",
                    checked: saveDisabled,
                    disabled: false,
                    onChange: (checked: boolean) => setUISettings({ ruleAssistantSaveDisabled: checked }),
                  },
                  {
                    label: "只看有新增覆盖的草案",
                    desc: rawSnapshot ? "过滤掉未命中任何新页面的草案" : "需要先导入快照才能启用",
                    checked: !!rawSnapshot && onlyNewHits,
                    disabled: !rawSnapshot,
                    onChange: (checked: boolean) => setUISettings({ ruleAssistantOnlyNewHits: checked }),
                  },
                ].map((item) => (
                  <SwitchRow
                    key={item.label}
                    label={item.label}
                    description={item.desc}
                    checked={item.checked}
                    disabled={item.disabled}
                    onChange={item.onChange}
                    fontSize="0.8rem"
                    className={cn(
                      "rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.9rem] py-3",
                      item.disabled ? "opacity-60" : "opacity-100"
                    )}
                  />
                ))}
              </div>
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.85rem]">
              <Dialog.Description className="m-0 text-[0.74rem] text-muted-foreground">
                设置自动保存在本机。
              </Dialog.Description>
              <Button variant="solid" size="sm" onClick={() => setSettingsOpen(false)}>
                完成
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
    </>
  );
}
