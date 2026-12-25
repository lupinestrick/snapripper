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
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Menu } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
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
            style={{
              maxWidth: "740px",
              width: "94vw",
              height: "84vh",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 24px 48px rgba(0, 0, 0, 0.45)",
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: "0.75rem 1.15rem",
                borderBottom: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.6rem",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <Sparkles size={16} style={{ color: "var(--accent)" }} />
                <Dialog.Title style={{ fontSize: "0.94rem", fontWeight: 700 }}>
                  AI 规则生成助手
                </Dialog.Title>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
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
                      style={{
                        color: historyMenuOpen ? "var(--accent)" : "var(--text-muted)",
                        padding: "0.3rem 0.45rem",
                      }}
                    >
                      <History size={14} />
                      <ChevronDown size={11} />
                    </Button>
                  </Popover.Trigger>

                  <Popover.Positioner>
                    <Popover.Content
                      style={{
                        width: "290px",
                        maxWidth: "88vw",
                        overflow: "hidden",
                        display: "flex",
                        flexDirection: "column",
                        zIndex: 1300,
                      }}
                    >
                      <div
                        style={{
                          padding: "0.55rem 0.75rem",
                          borderBottom: "1px solid var(--border-subtle)",
                          fontSize: "0.72rem",
                          fontWeight: 600,
                          color: "var(--text-muted)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                        }}
                      >
                        <span>对话历史 ({sessions.length})</span>
                      </div>

                      <div
                        style={{
                          maxHeight: "280px",
                          overflowY: "auto",
                          padding: "0.35rem",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.2rem",
                        }}
                      >
                        {sessions.length === 0 ? (
                          <div
                            style={{
                              padding: "1rem 0.5rem",
                              textAlign: "center",
                              fontSize: "0.75rem",
                              color: "var(--text-muted)",
                            }}
                          >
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
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: "0.35rem",
                                  padding: "0.4rem 0.5rem",
                                  borderRadius: "0.45rem",
                                  cursor: isEditing ? "default" : "pointer",
                                  backgroundColor: isActive ? "var(--accent-subtle)" : "transparent",
                                  color: isActive ? "var(--accent-text)" : "var(--text-main)",
                                }}
                              >
                                {isEditing ? (
                                  <div
                                    style={{ display: "flex", alignItems: "center", gap: "0.25rem", flex: 1, minWidth: 0 }}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <input
                                      type="text"
                                      value={editingTitleValue}
                                      onChange={(e) => setEditingTitleValue(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") handleRenameSession(session.id, editingTitleValue);
                                        if (e.key === "Escape") setEditingSessionId(null);
                                      }}
                                      autoFocus
                                      style={{
                                        flex: 1,
                                        minWidth: 0,
                                        fontSize: "0.74rem",
                                        padding: "0.15rem 0.35rem",
                                        borderRadius: "4px",
                                        border: "1px solid var(--border-subtle)",
                                        backgroundColor: "var(--bg-card)",
                                        color: "var(--text-main)",
                                        outline: "none",
                                      }}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRenameSession(session.id, editingTitleValue)}
                                      style={{ background: "transparent", border: "none", color: "var(--accent)", cursor: "pointer", padding: "2px" }}
                                    >
                                      <Check size={12} />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div
                                        style={{
                                          fontSize: "0.75rem",
                                          fontWeight: isActive ? 600 : 500,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        {session.title}
                                      </div>
                                      <div style={{ fontSize: "0.66rem", color: "var(--text-muted)" }}>
                                        {session.messages.filter((m) => m.sender === "user").length} 轮对话
                                      </div>
                                    </div>
                                    <div
                                      style={{ display: "flex", alignItems: "center", gap: "2px", flexShrink: 0 }}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        title="重命名"
                                        onClick={() => {
                                          setEditingSessionId(session.id);
                                          setEditingTitleValue(session.title);
                                        }}
                                        style={{
                                          background: "transparent",
                                          border: "none",
                                          color: "var(--text-muted)",
                                          cursor: "pointer",
                                          padding: "3px",
                                          display: "flex",
                                        }}
                                      >
                                        <Edit3 size={12} />
                                      </button>
                                      <button
                                        type="button"
                                        title="删除"
                                        onClick={() => handleDeleteSession(session.id)}
                                        style={{
                                          background: "transparent",
                                          border: "none",
                                          color: "var(--text-muted)",
                                          cursor: "pointer",
                                          padding: "3px",
                                          display: "flex",
                                        }}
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
                  <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
                    <X size={15} aria-hidden="true" />
                  </Button>
                </Dialog.CloseTrigger>
              </div>
            </div>

            {/* Message Stream */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                padding: "1rem 1.15rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.95rem",
              }}
            >
              {messages.map((msg) => {
                const isUser = msg.sender === "user";

                return (
                  <div
                    key={msg.id}
                    style={{
                      display: "flex",
                      flexDirection: isUser ? "row-reverse" : "row",
                      alignItems: "flex-start",
                      gap: "0.65rem",
                    }}
                  >
                    <div
                      style={{
                        width: "28px",
                        height: "28px",
                        borderRadius: "50%",
                        backgroundColor: isUser ? "var(--accent-solid)" : "var(--bg-surface)",
                        border: isUser ? "none" : "1px solid var(--border-card)",
                        color: isUser ? "var(--accent-fg)" : "var(--accent)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {isUser ? <User size={14} /> : <Bot size={14} />}
                    </div>

                    <div
                      style={{
                        maxWidth: isUser ? "78%" : "100%",
                        flex: isUser ? "none" : 1,
                        minWidth: 0,
                        backgroundColor: isUser ? "var(--bg-surface)" : "transparent",
                        border: isUser ? "1px solid var(--border-card)" : "none",
                        borderRadius: isUser ? "1rem 1rem 0.25rem 1rem" : "0",
                        padding: isUser ? "0.55rem 0.9rem" : "0",
                      }}
                    >
                      {isUser && msg.referencedRuleNames && msg.referencedRuleNames.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginBottom: "0.35rem" }}>
                          {msg.referencedRuleNames.map((rName, idx) => (
                            <span
                              key={`${msg.id}_ref_${idx}`}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.2rem",
                                padding: "0.1rem 0.42rem",
                                borderRadius: "9999px",
                                fontSize: "0.66rem",
                                fontWeight: 600,
                                backgroundColor: "var(--accent-subtle)",
                                color: "var(--accent-text)",
                                border: "1px solid var(--accent-border)",
                              }}
                            >
                              <Paperclip size={10} />
                              <span>{rName}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      <MarkdownView content={msg.text} />
                      {!isUser && msg.thinkingTrace && (
                        <div style={{ marginTop: "0.45rem" }}>
                          <ThinkingTraceView trace={msg.thinkingTrace} />
                        </div>
                      )}
                      {!isUser && msg.validationErrorSummary && !isGenerating && (
                        <div style={{ marginTop: "0.45rem" }}>
                          <Button
                            variant="outline"
                            size="xs"
                            pill
                            onClick={() =>
                              handleSendMessage(
                                `请修正上一轮规则草案中的以下校验错误，并重新输出完整合法的 Rule DSL JSON：\n${msg.validationErrorSummary}`
                              )
                            }
                            style={{ gap: "0.3rem", fontSize: "0.72rem" }}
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
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", paddingLeft: "2.35rem" }}>
                  {includeSnapshotContext && snapshotContext && snapshotContext.unmatchedCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSendMessage(
                          `请根据摘要中的未命中高频域名（共 ${snapshotContext.unmatchedCount} 个未命中标签），提炼最实用的自动化归类规则。`
                        )
                      }
                      style={{
                        padding: "0.42rem 0.8rem",
                        borderRadius: "9999px",
                        border: "1px solid var(--accent-border)",
                        backgroundColor: "var(--accent-subtle)",
                        color: "var(--accent-text)",
                        fontSize: "0.75rem",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      ✨ 为当前 {snapshotContext.unmatchedCount} 个未命中标签推荐规则
                    </button>
                  )}

                  {CURATED_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => handleSendMessage(item.prompt)}
                      style={{
                        padding: "0.4rem 0.75rem",
                        borderRadius: "9999px",
                        border: "1px solid var(--border-subtle)",
                        backgroundColor: "var(--bg-surface)",
                        color: "var(--text-muted)",
                        fontSize: "0.74rem",
                        cursor: "pointer",
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}

              {isGenerating && (
                <div style={{ display: "flex", gap: "0.65rem", alignItems: "flex-start" }}>
                  <div
                    style={{
                      width: "28px",
                      height: "28px",
                      borderRadius: "50%",
                      backgroundColor: "var(--bg-surface)",
                      border: "1px solid var(--border-card)",
                      color: "var(--accent)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <Loader2 size={14} className="animate-spin" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {liveTrace && liveTraceTiming ? (
                      <LiveRuleThinkingTrace
                        trace={liveTrace}
                        startedAt={liveTraceTiming.startedAt}
                        modelStartedAt={liveTraceTiming.modelStartedAt}
                      />
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.78rem", color: "var(--text-muted)", paddingTop: "0.35rem" }}>
                        <span>正在生成 Rule DSL 规则...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {drafts.length > 0 && (() => {
                const includedCount = visibleDrafts.filter((r) => !addedRuleKeys.has(r.id) && !excluded.has(r.id)).length;
                return (
                <section aria-label="最新规则草案" style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: "0.5rem", flexWrap: "wrap" }}>
                      <h3 style={{ margin: 0, fontSize: "0.84rem", fontWeight: 700, color: "var(--text-main)" }}>
                        最新规则草案 · {drafts.length} 条
                      </h3>
                      <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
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
                          <Menu.Content style={{ maxHeight: "260px", overflowY: "auto", minWidth: "200px" }}>
                            <Menu.Item value="__new_group__">
                              <span style={{ fontWeight: 600, color: "var(--accent-text)" }}>
                                + 合并为新规则分组…
                              </span>
                            </Menu.Item>
                            {rulesSettings.rules.length > 0 && <Menu.Separator />}
                            {rulesSettings.rules.map((existingRule) => (
                              <Menu.Item key={existingRule.id} value={existingRule.id}>
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                  <span
                                    style={{
                                      width: 7,
                                      height: 7,
                                      borderRadius: "50%",
                                      backgroundColor: existingRule.color || "var(--accent)",
                                      flexShrink: 0,
                                    }}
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
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.45rem",
                        padding: "0.5rem 0.7rem",
                        borderRadius: "0.6rem",
                        border: "1px solid var(--accent-border)",
                        backgroundColor: "var(--bg-surface)",
                        flexWrap: "wrap",
                      }}
                    >
                      <Input
                        autoFocus
                        value={newMergedGroupName}
                        onChange={(e) => setNewMergedGroupName(e.target.value)}
                        placeholder={`输入新规则分组名称（将合并 ${includedCount} 条草案）`}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleMergeSelectedDraftsIntoNewRule(newMergedGroupName);
                          } else if (e.key === "Escape") {
                            setNewMergedGroupOpen(false);
                          }
                        }}
                        style={{ flex: 1, minWidth: "180px", fontSize: "0.78rem" }}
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
                    <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-muted)" }}>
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
                        style={{
                          padding: "0.75rem 0.9rem",
                          borderRadius: "0.75rem",
                          border: "1px solid",
                          borderColor: included ? "var(--accent-border)" : "var(--border-card)",
                          background: "var(--bg-surface)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.5rem",
                          opacity: saved ? 0.72 : 1,
                        }}
                      >
                        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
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
                              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
                                <span
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: "50%",
                                    backgroundColor: rule.color || "var(--accent)",
                                    flexShrink: 0,
                                  }}
                                />
                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {rule.name}
                                </span>
                              </span>
                            }
                            ariaLabel={`包含规则 ${rule.name}`}
                            style={{ flex: 1, minWidth: "160px", display: "inline-flex", alignItems: "center", gap: "0.45rem", cursor: saved ? "default" : "pointer", fontSize: "0.82rem", fontWeight: 600, color: "var(--text-main)" }}
                          />

                          <Badge variant="subtle" size="sm" style={{ fontSize: "0.68rem" }}>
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
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.25rem",
                              padding: "0.14rem 0.5rem",
                              borderRadius: "9999px",
                              border: "1px solid",
                              borderColor:
                                previewRuleId === rule.id
                                  ? "var(--accent-border)"
                                  : "transparent",
                              fontSize: "0.68rem",
                              fontWeight: 600,
                              color:
                                hits && hits.effectiveHits > 0
                                  ? "var(--accent-text)"
                                  : "var(--text-muted)",
                              backgroundColor:
                                hits && hits.effectiveHits > 0
                                  ? "var(--accent-subtle)"
                                  : "var(--bg-card)",
                              cursor:
                                hits && hits.potentialHits > 0 ? "pointer" : "default",
                            }}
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
                            <div style={{ display: "flex", alignItems: "center", gap: "0.2rem" }}>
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
                                      style={{ maxHeight: "220px", overflowY: "auto" }}
                                    >
                                      {rulesSettings.rules.map((existingRule) => (
                                        <Menu.Item key={existingRule.id} value={existingRule.id}>
                                          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                            <span
                                              style={{
                                                width: 7,
                                                height: 7,
                                                borderRadius: "50%",
                                                backgroundColor: existingRule.color || "var(--accent)",
                                                flexShrink: 0,
                                              }}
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

                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.35rem" }}>
                          {chips.map((chipText, idx) => (
                            <span
                              key={`${rule.id}_chip_${idx}`}
                              style={{
                                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                                fontSize: "0.7rem",
                                padding: "0.15rem 0.45rem",
                                borderRadius: "0.4rem",
                                border: "1px solid var(--border-subtle)",
                                backgroundColor: "var(--bg-card)",
                                color: "var(--text-main)",
                              }}
                            >
                              {chipText}
                            </span>
                          ))}
                          {!!hits?.shadowedHits && (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap", fontSize: "0.7rem", color: "var(--warning)" }}>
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
                                      style={{
                                        background: "var(--warning-subtle)",
                                        border: "1px solid var(--warning-border)",
                                        color: "var(--warning)",
                                        borderRadius: "9999px",
                                        padding: "0.08rem 0.45rem",
                                        fontSize: "0.66rem",
                                        fontWeight: 600,
                                        cursor: "pointer",
                                      }}
                                    >
                                      选择重叠规则合并…
                                    </button>
                                  </Menu.Trigger>
                                  <Menu.Positioner style={{ zIndex: 1400 }}>
                                    <Menu.Content style={{ maxHeight: "220px", overflowY: "auto" }}>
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
                                  style={{
                                    background: "var(--warning-subtle)",
                                    border: "1px solid var(--warning-border)",
                                    color: "var(--warning)",
                                    borderRadius: "9999px",
                                    padding: "0.08rem 0.45rem",
                                    fontSize: "0.66rem",
                                    fontWeight: 600,
                                    cursor: "pointer",
                                  }}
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
                            <div
                              style={{
                                marginTop: "0.2rem",
                                padding: "0.5rem 0.65rem",
                                borderRadius: "0.5rem",
                                backgroundColor: "var(--bg-card)",
                                border: "1px solid var(--border-subtle)",
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.28rem",
                                maxHeight: "170px",
                                overflowY: "auto",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "0.68rem", color: "var(--text-muted)", marginBottom: "0.1rem" }}>
                                <span>命中标签预览（共 {matchedTabs.length} 项，展示前 {sample.length} 项）</span>
                                <button
                                  type="button"
                                  onClick={() => setPreviewRuleId(null)}
                                  style={{ background: "transparent", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: "0.68rem" }}
                                >
                                  收起
                                </button>
                              </div>
                              {sample.map((tab) => (
                                <div
                                  key={tab.id}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "0.5rem",
                                    fontSize: "0.71rem",
                                    color: "var(--text-main)",
                                  }}
                                >
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                                    {tab.title || tab.url}
                                  </span>
                                  <span style={{ fontSize: "0.65rem", color: "var(--text-muted)", maxWidth: "42%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 0 }}>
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
            <div
              style={{
                flexShrink: 0,
                padding: "0.5rem 1.15rem 0.75rem",
                backgroundColor: "var(--bg-card)",
                display: "flex",
                flexDirection: "column",
                gap: "0.4rem",
              }}
            >
              {pendingApply && pendingApply.overwrites.length > 0 && (
                <div
                  role="alertdialog"
                  aria-label="确认覆盖同名规则"
                  style={{
                    pointerEvents: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.4rem",
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.75rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--warning-border, var(--border-card))",
                    fontSize: "0.72rem",
                    color: "var(--text-main)",
                    boxShadow: "0 2px 10px rgba(0, 0, 0, 0.08)",
                  }}
                >
                  <div style={{ fontWeight: 600 }}>以下同名规则将被覆盖，请确认字段差异：</div>
                  <div style={{ maxHeight: 150, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    {pendingApply.overwrites.map((overwrite) => (
                      <div key={overwrite.draft.id} style={{ display: "flex", flexDirection: "column", gap: "0.15rem" }}>
                        <strong style={{ color: "var(--warning)" }}>{overwrite.ruleName}</strong>
                        {overwrite.diffs.length === 0 ? (
                          <span style={{ color: "var(--text-muted)" }}>无字段差异</span>
                        ) : (
                          <ul style={{ margin: 0, paddingLeft: "1.1rem", color: "var(--text-muted)" }}>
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
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.4rem" }}>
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
                <div
                  style={{
                    pointerEvents: "auto",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    padding: "0.35rem 0.75rem",
                    borderRadius: "9999px",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: "0.74rem",
                    color: "var(--text-muted)",
                    boxShadow: "0 2px 10px rgba(0, 0, 0, 0.06)",
                  }}
                >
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
                <div
                  style={{
                    pointerEvents: "auto",
                    display: "flex",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.35rem",
                    padding: "0.25rem 0.6rem",
                    borderRadius: "0.75rem",
                    backgroundColor: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    fontSize: "0.71rem",
                  }}
                >
                  <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>已引用规则:</span>
                  {referencedRules.map((r) => (
                    <span
                      key={r.id}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.25rem",
                        padding: "0.14rem 0.48rem",
                        borderRadius: "9999px",
                        backgroundColor: "var(--accent-subtle)",
                        color: "var(--accent-text)",
                        border: "1px solid var(--accent-border)",
                        fontWeight: 600,
                      }}
                    >
                      <span>{r.name || r.id}</span>
                      <button
                        type="button"
                        onClick={() => toggleReferencedRule(r.id)}
                        title="取消引用"
                        style={{
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          cursor: "pointer",
                          padding: 0,
                          display: "inline-flex",
                        }}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setReferencedRuleIds([])}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "var(--text-muted)",
                      cursor: "pointer",
                      fontSize: "0.68rem",
                      marginLeft: "auto",
                    }}
                  >
                    清空
                  </button>
                </div>
              )}

              <div
                style={{
                  pointerEvents: "auto",
                  display: "flex",
                  alignItems: "flex-end",
                  gap: "0.5rem",
                  backgroundColor: "var(--bg-card)",
                  border: "1px solid var(--border-card)",
                  borderRadius: "1.5rem",
                  padding: "0.45rem 0.55rem 0.45rem 0.7rem",
                  boxShadow: "0 4px 16px rgba(0, 0, 0, 0.08)",
                }}
              >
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
                        style={{
                          height: "32px",
                          padding: referencedRules.length > 0 ? "0 0.55rem" : "0 0.45rem",
                          borderRadius: "9999px",
                          border: "1px solid",
                          borderColor:
                            referencedRules.length > 0
                              ? "var(--accent-border)"
                              : "var(--border-subtle)",
                          backgroundColor:
                            referencedRules.length > 0
                              ? "var(--accent-subtle)"
                              : "var(--bg-surface)",
                          color:
                            referencedRules.length > 0
                              ? "var(--accent-text)"
                              : "var(--text-muted)",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.25rem",
                          fontSize: "0.72rem",
                          fontWeight: 600,
                          cursor: isGenerating ? "not-allowed" : "pointer",
                          flexShrink: 0,
                        }}
                      >
                        <Paperclip size={13} />
                        {referencedRules.length > 0 && <span>{referencedRules.length}</span>}
                      </button>
                    </Popover.Trigger>
                    <Popover.Positioner style={{ zIndex: 1300 }}>
                      <Popover.Content
                        style={{
                          width: "300px",
                          maxWidth: "min(300px, 86vw)",
                          padding: "0.7rem",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.45rem",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <span style={{ fontSize: "0.78rem", fontWeight: 700 }}>
                            引用已有规则 ({rulesSettings.rules.length})
                          </span>
                          {referencedRuleIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setReferencedRuleIds([])}
                              style={{
                                background: "transparent",
                                border: "none",
                                color: "var(--text-muted)",
                                fontSize: "0.7rem",
                                cursor: "pointer",
                              }}
                            >
                              清空已选
                            </button>
                          )}
                        </div>
                        <div style={{ maxHeight: "220px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                          {rulesSettings.rules.map((r) => {
                            const checked = referencedRuleIds.includes(r.id);
                            return (
                              <Checkbox
                                key={r.id}
                                checked={checked}
                                onChange={() => toggleReferencedRule(r.id)}
                                label={
                                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", minWidth: 0, flex: 1 }}>
                                    <span
                                      style={{
                                        width: "7px",
                                        height: "7px",
                                        borderRadius: "50%",
                                        backgroundColor: r.color || "var(--accent)",
                                        flexShrink: 0,
                                      }}
                                    />
                                    <span
                                      style={{
                                        flex: 1,
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                        color: "var(--text-main)",
                                        fontWeight: checked ? 600 : 400,
                                      }}
                                    >
                                      {r.name || r.id}
                                    </span>
                                    {!r.enabled && (
                                      <span style={{ fontSize: "0.65rem", color: "var(--text-muted)", flexShrink: 0 }}>
                                        已停用
                                      </span>
                                    )}
                                  </span>
                                }
                                ariaLabel={`引用规则 ${r.name || r.id}`}
                                style={{ display: "flex", alignItems: "center", gap: "0.45rem", padding: "0.35rem 0.45rem", borderRadius: "0.45rem", backgroundColor: checked ? "var(--accent-subtle)" : "transparent", cursor: "pointer", fontSize: "0.74rem" }}
                              />
                            );
                          })}
                        </div>
                      </Popover.Content>
                    </Popover.Positioner>
                  </Popover.Root>
                )}
                <textarea
                  className="sr-ai-composer-input"
                  rows={1}
                  value={inputPrompt}
                  onChange={(e) => setInputPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="描述你的分类规则需求，支持多轮追问调整（Enter 发送，Shift+Enter 换行）..."
                  style={{
                    flex: 1,
                    resize: "none",
                    padding: "4px 0",
                    border: "none",
                    backgroundColor: "transparent",
                    color: "var(--text-main)",
                    fontSize: "0.84rem",
                    lineHeight: 1.45,
                    maxHeight: "120px",
                    overflowY: "auto",
                    outline: "none",
                    fontFamily: "inherit",
                  }}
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
                  style={{
                    height: "34px",
                    padding: "0 0.9rem",
                    flexShrink: 0,
                    ...(isGenerating
                      ? {
                          color: "var(--danger)",
                          borderColor: "var(--danger-border)",
                          backgroundColor: "var(--danger-subtle)",
                        }
                      : {}),
                  }}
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
            style={{
              width: "min(480px, 92vw)",
              maxHeight: "85vh",
              borderRadius: "1rem",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid var(--border-card)",
              backgroundColor: "var(--bg-card)",
              boxShadow: "0 18px 48px rgba(0, 0, 0, 0.16)",
            }}
          >
            <header
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.65rem",
                padding: "0.9rem 1.25rem",
                background: "var(--bg-surface)",
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "0.6rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                  color: "var(--accent)",
                  flexShrink: 0,
                }}
              >
                <Settings size={15} />
              </div>
              <Dialog.Title style={{ flex: 1, fontSize: "0.95rem", fontWeight: 700, color: "var(--text-main)", margin: 0 }}>
                规则助手设置
              </Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" title="关闭设置" style={{ width: 28, height: 28, padding: 0 }}>
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </header>

            <div style={{ padding: "1.25rem", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1.15rem" }}>
              {/* Section: Next Generation */}
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--text-main)", flexShrink: 0 }}>使用模型:</span>
                  <AIModelDropdown placement="bottom-end" compact />
                </div>

                <fieldset style={{ border: "none", padding: 0, margin: 0 }}>
                  <legend style={{ fontSize: "0.76rem", fontWeight: 600, color: "var(--text-muted)", marginBottom: "0.45rem" }}>
                    允许生成的动作（至少一项）
                  </legend>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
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

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.65rem" }}>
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
                  <details style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                    <summary style={{ cursor: "pointer", fontWeight: 600 }}>查看本次附带的摘要</summary>
                    <pre
                      style={{
                        marginTop: "0.45rem",
                        padding: "0.65rem",
                        borderRadius: "0.55rem",
                        backgroundColor: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                        maxHeight: "140px",
                        overflowY: "auto",
                      }}
                    >
                      {snapshotContext.contextText}
                    </pre>
                  </details>
                )}
              </div>

              {/* Section: Review & Save */}
              <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem", paddingTop: "0.85rem", borderTop: "1px solid var(--border-subtle)" }}>
                <span style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--text-main)" }}>审核与入库</span>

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
                    style={{
                      padding: "0.75rem 0.9rem",
                      borderRadius: "0.75rem",
                      border: "1px solid var(--border-subtle)",
                      backgroundColor: "var(--bg-surface)",
                      opacity: item.disabled ? 0.6 : 1,
                    }}
                  />
                ))}
              </div>
            </div>

            <footer
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "0.85rem 1.25rem",
                background: "var(--bg-surface)",
                borderTop: "1px solid var(--border-subtle)",
              }}
            >
              <Dialog.Description style={{ margin: 0, fontSize: "0.74rem", color: "var(--text-muted)" }}>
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
