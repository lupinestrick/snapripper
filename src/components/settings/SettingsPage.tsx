"use client";

import React, { useState, useRef, useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useConfigStore, DEFAULT_AI_TAGGING_CONFIG, DEFAULT_AI_STATUS_TAGS, DEFAULT_UI_SETTINGS, DEFAULT_AI_CALL_SETTINGS, getTodayAIUsage } from "@/store/useConfigStore";
import { DebouncedInput, DebouncedTextarea } from "@/components/ui/debounced-field";
import { AICallLimitsPanel } from "@/components/ai/AICallLimitsPanel";
import {
  normalizeTagVocabulary,
  getStatusTagSet,
  generateTagVocabularyWithAI,
} from "@/services/aiTaggingService";
import { clusterSnapshotTabs } from "@/services/tabClusterEngine";
import type { DedupKeepStrategy } from "@/services/treeOperations";
import { parseCustomExemptPatterns } from "@/utils/urlHelper";
import { resolveListboxKeyAction } from "@/utils/listbox";
import { CLEAR_CACHE_CONFIRM_MESSAGE, CLEAR_CACHE_CONFIRM_TITLE } from "@/constants/settingsDialogs";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import {
  CATPPUCCIN_ACCENT_LIST,
  CATPPUCCIN_ACCENTS,
  NORD_ACCENT_GROUPS,
  NORD_ACCENT_OPTIONS,
  PARK_ACCENT_LIST,
  PARK_ACCENTS,
  THEME_FAMILIES,
  getCatppuccinAccentHex,
  getCatppuccinFlavor,
  getContrastFg,
  getParkFlavor,
  getThemeFamilyByThemeId,
  mixHex,
  normalizeAppTheme,
  normalizeParkCustomAccent,
  parseParkCustomAccent,
} from "@/constants/themes";
import { useSnapshotStore, clearPersistedSnapshotStorage } from "@/store/useSnapshotStore";
import {
  normalizeDataPersistenceSettings,
  shouldClearDurableSnapshot,
  type DataPersistenceMode,
} from "@/store/snapshotPersistencePolicy";
import {
  testAIConnection,
  fetchAvailableModels,
  getAPIKeySlot,
  getOrderedModelsForSlot,
  getProviderMeta,
  isActiveModel,
  checkAICallLimits,
} from "@/services/aiService";
import { AIProviderKey, AIProtocolType } from "@/types/ai";
import { AddProviderModal } from "@/components/ai/AddProviderModal";
import { ConfigExportModal } from "@/components/settings/ConfigExportModal";
import { formatDisplayTime } from "@/utils/timeFormat";
import { ConfigImportModal } from "@/components/settings/ConfigImportModal";
import { CredentialBackupModal } from "@/components/settings/CredentialBackupModal";
import { SidebarDrawerTrigger } from "@/components/layout/AppSidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { SegmentGroup } from "@/components/ui/segment-group";
import { CollapsibleSection } from "@/components/ui/collapsible";
import { ProgressBar } from "@/components/ui/progress";
import { useGlobalAiTaggingRunner } from "@/hooks/useGlobalAiTaggingRunner";
import { Dialog } from "@/components/ui/dialog";
import { Popover } from "@/components/ui/popover";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  Bot,
  Sliders,
  Check,
  AlertCircle,
  Loader2,
  Download,
  Upload,
  Layers,
  ShieldCheck,
  FolderTree,
  Palette,
  Sun,
  Moon,
  Sparkles,
  RotateCcw,
  MessageSquareCode,
  Save,
  LayoutGrid,
  ChevronDown,
  Bell,
  RefreshCw,
  Trash2,
  Pin,
  Plus,
  Maximize2,
  Minimize2,
  X,
  Tag,
  SlidersHorizontal,
  KeyRound,
} from "lucide-react";
import {
  BUILTIN_PROMPT_PRESETS,
  DEFAULT_RULES_GENERATOR_PROMPT,
  DEFAULT_AI_ARCHITECT_PROMPT,
  DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT,
  DEFAULT_ARCHITECT_OUTLINE_PROMPT,
  DEFAULT_ARCHITECT_REFINEMENT_PROMPT,
  DEFAULT_CLUSTER_REFINE_PROMPT,
  DEFAULT_TAB_TAGGING_PROMPT,
} from "@/constants/aiPrompts";

const PROMPT_TEMPLATE_ITEMS = [
  {
    key: "rulesGeneratorPrompt",
    shortLabel: "规则生成",
    title: "1. 规则生成助手 (System Prompt)",
    usage: "在「规则管理 → AI 规则生成助手」中生效，决定自动提炼域名/标题规则的格式与保守度。",
    defaultVal: DEFAULT_RULES_GENERATOR_PROMPT,
    placeholder: "规则生成助手提示词...",
    rows: 10,
  },
  {
    key: "architectPrompt",
    shortLabel: "全量方案",
    title: "2. AI 架构师 - 全量方案 (System Prompt)",
    usage: "在「AI 架构师」生成完整分类方案时生效，控制分组风格、命名偏好与结构约束。",
    defaultVal: DEFAULT_AI_ARCHITECT_PROMPT,
    placeholder: "AI 架构师全量方案提示词...",
    rows: 10,
  },
  {
    key: "architectDiagnosisPrompt",
    shortLabel: "轻诊断反问",
    title: "3. AI 架构师 - 前置轻诊断与方向反问",
    usage: "在「AI 架构师」开场反问阶段生效，影响诊断提问角度与收敛节奏。",
    defaultVal: DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT,
    placeholder: "AI 架构师轻诊断提示词...",
    rows: 9,
  },
  {
    key: "architectRefinementPrompt",
    shortLabel: "多轮微调",
    title: "4. AI 架构师 - 多轮精准微调",
    usage: "在生成方案后输入自然语言微调要求时生效，控制局部增删合并的精准度。",
    defaultVal: DEFAULT_ARCHITECT_REFINEMENT_PROMPT,
    placeholder: "AI 架构师多轮微调提示词...",
    rows: 9,
  },
  {
    key: "architectOutlinePrompt",
    shortLabel: "大纲规划",
    title: "5. AI 架构师 - 分类大纲规划",
    usage: "在「AI 架构师」大纲规划与修订阶段生效，控制顶层分类骨架风格与边界。",
    defaultVal: DEFAULT_ARCHITECT_OUTLINE_PROMPT,
    placeholder: "AI 架构师大纲规划提示词...",
    rows: 8,
  },
  {
    key: "clusterRefinePrompt",
    shortLabel: "微簇聚拢",
    title: "6. 处理中心 - AI 微簇聚拢精炼",
    usage: "在处理中心/架构师执行「AI 聚拢」命名与合并建议时生效（仅命名模式走精简固定提示）。",
    defaultVal: DEFAULT_CLUSTER_REFINE_PROMPT,
    placeholder: "AI 微簇聚拢命名与合并提示词...",
    rows: 7,
  },
  {
    key: "tabTaggingPrompt",
    shortLabel: "逐页打标",
    title: "7. AI 逐页语义打标（主指导语）",
    usage: "在批量打标时生效，词表约束与 JSON 返回契约仍由系统动态追加以防解析出错。",
    defaultVal: DEFAULT_TAB_TAGGING_PROMPT,
    placeholder: "AI 逐页打标主指导语...",
    rows: 6,
  },
] as const;

type PromptTemplateKey = (typeof PROMPT_TEMPLATE_ITEMS)[number]["key"];

interface PromptProfile {
  id: string;
  name: string;
  prompts: Record<PromptTemplateKey, string>;
  updatedAt: number;
}

const PROMPT_PROFILES_STORAGE_KEY = "sr_prompt_profiles_v1";

function estimateRoughTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.max(1, Math.round(cjk * 0.65 + other * 0.28));
}

interface ThemePreviewMeta {
  colors: string[];
  labels: string[];
  /** Extra thin line under the strip, used by Nord Aurora (text-only accent). */
  textAccent?: { color: string; label: string };
}

function AccentSwatch({
  hex,
  label,
  selected,
  onClick,
}: {
  hex: string;
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "aspect-square w-full cursor-pointer rounded-full border-none p-0 transition-[box-shadow,transform] duration-150",
        selected
          ? "shadow-[0_0_0_2px_var(--bg-card),0_0_0_4px_var(--accent)]"
          : "shadow-[inset_0_0_0_1px_rgba(0,0,0,0.14)]"
      )}
      style={{ backgroundColor: hex }}
    />
  );
}

export function SettingsPage() {
  const {
    theme,
    setTheme,
    themeFamilyVariants,
    selectThemeFamily,
    catppuccinAccent,
    setCatppuccinAccent,
    parkAccent,
    setParkAccent,
    parkCustomAccent,
    setParkCustomAccent,
    nordFrostAccent,
    setNordFrostAccent,
    nordAuroraAccent,
    setNordAuroraAccent,
    aiConfig,
    setAIConfig,
    togglePinnedModel,
    selectAIModel,
    switchAIProvider,
    updateCustomProvider,
    deleteCustomProvider,
    aiPrompts,
    uiSettings,
    setUISettings,
    setAIPrompt,
    resetAIPrompt,
    resetAllAIPrompts,
    exemptPinned,
    setExemptPinned,
    exemptInternalPages,
    setExemptInternalPages,
    preserveSubtrees,
    setPreserveSubtrees,
    cascadeSelectChildren,
    setCascadeSelectChildren,
    rulesSettings,
    setRulesSettings,
    aiTaggingConfig,
    setAITaggingConfig,
    resetAITaggingConfig,
    aiCallSettings,
    aiUsageStats,
  } = useConfigStore(
    useShallow((state) => ({
      theme: state.theme,
      setTheme: state.setTheme,
      themeFamilyVariants: state.themeFamilyVariants,
      selectThemeFamily: state.selectThemeFamily,
      catppuccinAccent: state.catppuccinAccent,
      setCatppuccinAccent: state.setCatppuccinAccent,
      parkAccent: state.parkAccent,
      setParkAccent: state.setParkAccent,
      parkCustomAccent: state.parkCustomAccent,
      setParkCustomAccent: state.setParkCustomAccent,
      nordFrostAccent: state.nordFrostAccent,
      setNordFrostAccent: state.setNordFrostAccent,
      nordAuroraAccent: state.nordAuroraAccent,
      setNordAuroraAccent: state.setNordAuroraAccent,
      aiConfig: state.aiConfig,
      setAIConfig: state.setAIConfig,
      togglePinnedModel: state.togglePinnedModel,
      selectAIModel: state.selectAIModel,
      switchAIProvider: state.switchAIProvider,
      updateCustomProvider: state.updateCustomProvider,
      deleteCustomProvider: state.deleteCustomProvider,
      aiPrompts: state.aiPrompts,
      uiSettings: state.uiSettings,
      setUISettings: state.setUISettings,
      setAIPrompt: state.setAIPrompt,
      resetAIPrompt: state.resetAIPrompt,
      resetAllAIPrompts: state.resetAllAIPrompts,
      exemptPinned: state.exemptPinned,
      setExemptPinned: state.setExemptPinned,
      exemptInternalPages: state.exemptInternalPages,
      setExemptInternalPages: state.setExemptInternalPages,
      preserveSubtrees: state.preserveSubtrees,
      setPreserveSubtrees: state.setPreserveSubtrees,
      cascadeSelectChildren: state.cascadeSelectChildren,
      setCascadeSelectChildren: state.setCascadeSelectChildren,
      rulesSettings: state.rulesSettings,
      setRulesSettings: state.setRulesSettings,
      aiTaggingConfig: state.aiTaggingConfig,
      setAITaggingConfig: state.setAITaggingConfig,
      resetAITaggingConfig: state.resetAITaggingConfig,
      aiCallSettings: state.aiCallSettings,
      aiUsageStats: state.aiUsageStats,
    }))
  );

  const taggingConfig = aiTaggingConfig || DEFAULT_AI_TAGGING_CONFIG;
  const statusTagList = Array.isArray(taggingConfig.statusTags)
    ? taggingConfig.statusTags
    : DEFAULT_AI_STATUS_TAGS;
  const statusTagSet = getStatusTagSet(taggingConfig);
  const [newVocabInput, setNewVocabInput] = useState("");
  const [newStatusTagInput, setNewStatusTagInput] = useState("");
  const [isGeneratingVocab, setIsGeneratingVocab] = useState(false);
  const [suggestedVocab, setSuggestedVocab] = useState<string[] | null>(null);
  const [selectedSuggestedVocab, setSelectedSuggestedVocab] = useState<string[]>([]);
  const [isModelSectionExpanded, setIsModelSectionExpanded] = useState(() => !aiConfig.apiKey);
  const [isCallLimitsExpanded, setIsCallLimitsExpanded] = useState(false);
  const [isPromptsExpanded, setIsPromptsExpanded] = useState(false);
  const [activePromptTab, setActivePromptTab] = useState<PromptTemplateKey>("rulesGeneratorPrompt");
  const [promptProfiles, setPromptProfiles] = useState<PromptProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>("__default__");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const profilesHydratedRef = useRef(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PROMPT_PROFILES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PromptProfile[];
        if (Array.isArray(parsed)) setPromptProfiles(parsed);
      }
    } catch {
      // ignore corrupted storage
    } finally {
      profilesHydratedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!profilesHydratedRef.current) return;
    try {
      window.localStorage.setItem(PROMPT_PROFILES_STORAGE_KEY, JSON.stringify(promptProfiles));
    } catch {
      // ignore quota errors
    }
  }, [promptProfiles]);

  const currentPromptSnapshot = (): Record<PromptTemplateKey, string> => ({
    rulesGeneratorPrompt: aiPrompts?.rulesGeneratorPrompt ?? DEFAULT_RULES_GENERATOR_PROMPT,
    architectPrompt: aiPrompts?.architectPrompt ?? DEFAULT_AI_ARCHITECT_PROMPT,
    architectDiagnosisPrompt: aiPrompts?.architectDiagnosisPrompt ?? DEFAULT_ARCHITECT_DIAGNOSIS_PROMPT,
    architectRefinementPrompt: aiPrompts?.architectRefinementPrompt ?? DEFAULT_ARCHITECT_REFINEMENT_PROMPT,
    architectOutlinePrompt: aiPrompts?.architectOutlinePrompt ?? DEFAULT_ARCHITECT_OUTLINE_PROMPT,
    clusterRefinePrompt: aiPrompts?.clusterRefinePrompt ?? DEFAULT_CLUSTER_REFINE_PROMPT,
    tabTaggingPrompt: aiPrompts?.tabTaggingPrompt ?? DEFAULT_TAB_TAGGING_PROMPT,
  });

  const handleApplyPromptProfile = (profileId: string) => {
    if (profileId === "__default__") {
      resetAllAIPrompts();
      setActiveProfileId("__default__");
      toast.success("已切换为「系统默认（均衡稳健）」配置");
      return;
    }
    const builtin = BUILTIN_PROMPT_PRESETS.find((p) => p.id === profileId);
    if (builtin) {
      for (const item of PROMPT_TEMPLATE_ITEMS) {
        setAIPrompt(item.key, builtin.prompts[item.key] ?? item.defaultVal);
      }
      setActiveProfileId(builtin.id);
      toast.success(`已切换提示词预设「${builtin.name}」`);
      return;
    }
    const found = promptProfiles.find((p) => p.id === profileId);
    if (!found) return;
    for (const item of PROMPT_TEMPLATE_ITEMS) {
      setAIPrompt(item.key, found.prompts[item.key] ?? item.defaultVal);
    }
    setActiveProfileId(found.id);
    toast.success(`已切换提示词配置「${found.name}」`);
  };

  const handleSavePromptProfile = () => {
    const trimmed = newProfileName.trim();
    if (!trimmed) {
      toast.warning("请输入配置名称");
      return;
    }
    const nextProfile: PromptProfile = {
      id: `pf-${Date.now().toString(36)}`,
      name: trimmed,
      prompts: currentPromptSnapshot(),
      updatedAt: Date.now(),
    };
    setPromptProfiles((prev) => [...prev, nextProfile]);
    setActiveProfileId(nextProfile.id);
    setNewProfileName("");
    setIsSavingProfile(false);
    toast.success(`已保存提示词配置「${trimmed}」`);
  };

  const handleUpdateActiveProfile = () => {
    const found = promptProfiles.find((p) => p.id === activeProfileId);
    if (!found) return;
    const snap = currentPromptSnapshot();
    setPromptProfiles((prev) =>
      prev.map((p) => (p.id === found.id ? { ...p, prompts: snap, updatedAt: Date.now() } : p))
    );
    toast.success(`已更新配置「${found.name}」`);
  };

  const handleDeleteActiveProfile = async () => {
    const found = promptProfiles.find((p) => p.id === activeProfileId);
    if (!found) return;
    const ok = await confirmAction({
      title: "删除提示词配置",
      message: `确定删除配置「${found.name}」吗？当前编辑器中的文本不会被清空。`,
      confirmLabel: "删除",
      destructive: true,
    });
    if (!ok) return;
    setPromptProfiles((prev) => prev.filter((p) => p.id !== found.id));
    setActiveProfileId("__default__");
    toast.info(`已删除配置「${found.name}」`);
  };

  const modifiedPromptKeys = new Set<PromptTemplateKey>(
    PROMPT_TEMPLATE_ITEMS.filter(
      (item) => (aiPrompts?.[item.key] ?? item.defaultVal).trim() !== item.defaultVal.trim()
    ).map((item) => item.key)
  );
  const modifiedPromptCount = modifiedPromptKeys.size;
  const activePromptItem =
    PROMPT_TEMPLATE_ITEMS.find((i) => i.key === activePromptTab) || PROMPT_TEMPLATE_ITEMS[0];
  const activePromptText = aiPrompts?.[activePromptItem.key] ?? activePromptItem.defaultVal;
  const activePromptModified = modifiedPromptKeys.has(activePromptItem.key);
  const activeSavedProfile = promptProfiles.find((p) => p.id === activeProfileId) || null;
  const activeBuiltinPreset = BUILTIN_PROMPT_PRESETS.find((p) => p.id === activeProfileId) || null;

  const { fileName, clearAllCache } = useSnapshotStore();
  const {
    rawSnapshot: taggingSnapshot,
    allTabs: taggingAllTabs,
    taggedCount: settingsTaggedCount,
    untaggedCount: settingsUntaggedCount,
    aiTaggingTask: settingsTaggingTask,
    isTagging: settingsIsTagging,
    progressText: settingsTagProgressText,
    progressPct: settingsTagProgressPct,
    runBatchTagging: handleSettingsRunBatchTagging,
    clearAiTabTags: clearSettingsAiTabTags,
  } = useGlobalAiTaggingRunner("settings", true);

  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const testAbortRef = useRef<AbortController | null>(null);
  const activeProviderSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
  useEffect(() => {
    return () => {
      const controller = testAbortRef.current;
      if (!controller) return;
      controller.abort();
      testAbortRef.current = null;
      setIsTesting(false);
      setTestResult(null);
    };
  }, [activeProviderSlot]);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const handleSaveAIConfig = () => {
    const currentAIConfig = useConfigStore.getState().aiConfig;
    const slot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
    const updatedApiKeys = {
      ...(currentAIConfig.apiKeys || {}),
      [slot]: currentAIConfig.apiKey,
    };
    const updatedBaseURLs = {
      ...(currentAIConfig.baseURLs || {}),
      [slot]: currentAIConfig.baseURL,
    };
    const updatedModels = {
      ...(currentAIConfig.models || {}),
      [slot]: currentAIConfig.model,
    };
    setAIConfig({
      ...currentAIConfig,
      apiKey: currentAIConfig.apiKey,
      baseURL: currentAIConfig.baseURL,
      model: currentAIConfig.model,
      apiKeys: updatedApiKeys,
      baseURLs: updatedBaseURLs,
      models: updatedModels,
    });
    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
    }, 2000);
  };

  const currentPreset = getProviderMeta(aiConfig, aiConfig.provider);

  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchModelsStatus, setFetchModelsStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [isSearchingModels, setIsSearchingModels] = useState(false);
  const [modelActiveIndex, setModelActiveIndex] = useState(-1);
  const [addProviderOpen, setAddProviderOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const skipModelFocusOpenRef = useRef(false);
  // Derive the dropdown models from the active provider on every render so
  // adding/deleting a provider (which switches aiConfig.provider directly in
  // the store) never leaves the previous provider's models behind.
  const orderedProviderModels = getOrderedModelsForSlot(aiConfig);
  const modelQuery = isSearchingModels ? (aiConfig.model || "").trim().toLowerCase() : "";
  const filteredSettingsModels = modelQuery
    ? orderedProviderModels.filter((m) => m.toLowerCase().includes(modelQuery))
    : orderedProviderModels;
  const [fullscreenPromptKey, setFullscreenPromptKey] = useState<PromptTemplateKey | null>(null);
  const [newExemptInput, setNewExemptInput] = useState("");
  const exemptPatternList = uiSettings?.customExemptPatterns || [];
  const handleGenerateVocab = async (excludeTags?: string[]) => {
    if (isGeneratingVocab) return;
    if (!taggingSnapshot || taggingAllTabs.length === 0) {
      toast.warning("请先在工作台导入或加载 Sidebery 快照");
      return;
    }
    const limitCheck = checkAICallLimits(aiCallSettings, aiUsageStats);
    if (!limitCheck.ok) {
      toast.warning(limitCheck.reason || "当前触发 AI 调用频率限制，请稍后重试");
      return;
    }
    setIsGeneratingVocab(true);
    try {
      const report = clusterSnapshotTabs(taggingAllTabs, taggingSnapshot.panels, "balanced");
      const suggested = await generateTagVocabularyWithAI(
        { ...aiConfig, callSettings: aiCallSettings },
        report,
        taggingConfig,
        {
          excludeTags,
          onUsage: (u) => useConfigStore.getState().recordAIUsage(u),
        }
      );
      if (suggested.length === 0) {
        toast.info("AI 未返回有效主题词，请稍后重试");
        return;
      }
      const existingSet = new Set(taggingConfig.vocabulary);
      setSuggestedVocab(suggested);
      setSelectedSuggestedVocab(suggested.filter((tag) => !existingSet.has(tag)));
    } catch (err: any) {
      toast.error(`生成词表失败: ${err?.message || "请求异常"}`);
    } finally {
      setIsGeneratingVocab(false);
    }
  };
  const modelDropdownRef = useRef<HTMLDivElement>(null);

  const activeFullscreenPrompt = fullscreenPromptKey
    ? PROMPT_TEMPLATE_ITEMS.find((item) => item.key === fullscreenPromptKey) ?? null
    : null;
  const activeFullscreenValue = activeFullscreenPrompt
    ? aiPrompts?.[activeFullscreenPrompt.key] ?? activeFullscreenPrompt.defaultVal
    : "";

  // Click outside to close model dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
        setModelActiveIndex(-1);
      }
    };
    if (modelDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [modelDropdownOpen]);

  useEffect(() => {
    setModelActiveIndex(-1);
  }, [aiConfig.model, aiConfig.provider, aiConfig.type, isSearchingModels]);

  const closeModelDropdown = () => {
    setModelDropdownOpen(false);
    setIsSearchingModels(false);
    setModelActiveIndex(-1);
  };

  const selectSettingsModel = (nextModel: string) => {
    const input = modelInputRef.current;
    const shouldRefocus = Boolean(input && document.activeElement === input);
    if (shouldRefocus && input) {
      // Flush any pending debounced filter text before applying the picked
      // option so it cannot overwrite the selection after the debounce window.
      input.blur();
    }
    const slot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
    setAIConfig({
      model: nextModel,
      models: {
        ...(aiConfig.models || {}),
        [slot]: nextModel,
      },
    });
    closeModelDropdown();
    if (shouldRefocus && input) {
      skipModelFocusOpenRef.current = true;
      input.focus();
      skipModelFocusOpenRef.current = false;
    }
  };

  const handleSettingsModelKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const action = resolveListboxKeyAction(e.key, {
      isOpen: modelDropdownOpen,
      count: filteredSettingsModels.length,
      activeIndex: modelActiveIndex,
    });
    if (action.type === "none") return;
    e.preventDefault();
    if (action.type === "open") {
      setIsSearchingModels(false);
      setModelDropdownOpen(true);
      setModelActiveIndex(action.index);
    } else if (action.type === "move") {
      setModelActiveIndex(action.index);
    } else if (action.type === "select") {
      const picked = filteredSettingsModels[action.index];
      if (picked) selectSettingsModel(picked);
    } else if (action.type === "close") {
      closeModelDropdown();
    }
  };

  const handleFetchModelsList = async () => {
    setIsFetchingModels(true);
    setFetchModelsStatus(null);
    try {
      const currentAIConfig = useConfigStore.getState().aiConfig;
      const models = await fetchAvailableModels(currentAIConfig);
      const slot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
      setAIConfig({
        cachedModels: {
          ...(currentAIConfig.cachedModels || {}),
          [slot]: models,
        },
      });
      setFetchModelsStatus({
        success: true,
        message: `已获取 ${models.length} 个模型`,
      });
      setModelDropdownOpen(true);
      setTimeout(() => setFetchModelsStatus(null), 3500);
    } catch (err: any) {
      setFetchModelsStatus({
        success: false,
        message: err.message || "获取模型列表失败",
      });
    } finally {
      setIsFetchingModels(false);
    }
  };

  const handleSelectProvider = (key: AIProviderKey) => {
    switchAIProvider(key);
    setTestResult(null);
    setFetchModelsStatus(null);
    setModelDropdownOpen(false);
    setIsSearchingModels(false);
    setModelActiveIndex(-1);
  };

  const handleTestConnection = async () => {
    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testAIConnection(useConfigStore.getState().aiConfig, {
        signal: controller.signal,
      });
      if (testAbortRef.current === controller) setTestResult(res);
    } catch (err: any) {
      if (testAbortRef.current === controller) {
        setTestResult({ success: false, message: err.message || "连接失败" });
      }
    } finally {
      if (testAbortRef.current === controller) {
        testAbortRef.current = null;
        setIsTesting(false);
      }
    }
  };

  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [importModalSource, setImportModalSource] = useState<{ fileName: string; raw: string } | null>(null);
  const [credentialModalOpen, setCredentialModalOpen] = useState(false);

  const handleExportAll = () => {
    setExportModalOpen(true);
  };

  const handleImportAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5_000_000) {
      toast.error("文件过大，超过 5MB 上限");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast.error("读取备份文件失败");
    reader.onload = (event) => {
      const content = String(event.target?.result || "");
      setImportModalSource({ fileName: file.name, raw: content });
    };
    reader.readAsText(file);
  };

  const handleClearSettingsAiTabTags = async () => {
    if (settingsIsTagging) return;
    const count = settingsTaggedCount;
    const confirmed = await confirmAction({
      title: "清空 AI 标签",
      message: `确定要清空全部 ${count} 个标签页的 AI 标签吗？此操作不可撤销。`,
      confirmLabel: "清空",
      destructive: true,
    });
    if (!confirmed) return;
    clearSettingsAiTabTags();
    toast.info("已清空 AI 标签");
  };

  const handleClearCache = async () => {
    const confirmed = await confirmAction({
      title: CLEAR_CACHE_CONFIRM_TITLE,
      message: CLEAR_CACHE_CONFIRM_MESSAGE,
      confirmLabel: "确认清除",
      destructive: true,
    });
    if (confirmed) {
      clearAllCache();
      toast.success("已成功清除缓存");
    }
  };

  const dataPersistence = normalizeDataPersistenceSettings({
    mode: uiSettings?.dataPersistenceMode,
    retentionDays: uiSettings?.dataRetentionDays,
  });
  const updateDataPersistence = (patch: {
    mode?: DataPersistenceMode;
    retentionDays?: number;
  }) => {
    const next = normalizeDataPersistenceSettings({ ...dataPersistence, ...patch });
    setUISettings({
      dataPersistenceMode: next.mode,
      dataRetentionDays: next.retentionDays,
    });
    if (shouldClearDurableSnapshot(dataPersistence, next)) {
      void clearPersistedSnapshotStorage();
    }
  };

  const [themeTuneOpen, setThemeTuneOpen] = useState(false);
  const tuneOpenOnPointerDownRef = useRef(false);
  const [customAccentValue, setCustomAccentValue] = useState(() =>
    normalizeParkCustomAccent(parkCustomAccent)
  );
  const customAccentDraftRef = useRef(customAccentValue);
  const customAccentCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customAccentSwatchRef = useRef<HTMLLabelElement>(null);
  const customAccentTextInputRef = useRef<HTMLInputElement>(null);
  const customAccentColorInputRef = useRef<HTMLInputElement>(null);

  const effectiveTheme = normalizeAppTheme(theme);
  const activeFamily = getThemeFamilyByThemeId(effectiveTheme);
  const activeVariant =
    activeFamily.variants.find((v) => v.id === effectiveTheme) || activeFamily.variants[0];
  const catppuccinFlavor = getCatppuccinFlavor(effectiveTheme);
  const parkFlavor = getParkFlavor(effectiveTheme);

  /**
   * 自定义强调色采用「本地草稿 + 直接改 CSS 变量预览」：
   * 拖动系统取色器时不写 store / 不触发整页重渲染，停止后（或取色器关闭时）再提交持久化。
   */
  const applyCustomAccentPreview = (hex: string) => {
    customAccentDraftRef.current = hex;
    if (customAccentSwatchRef.current) {
      customAccentSwatchRef.current.style.backgroundColor = hex;
    }
    if (parkAccent === "custom" && effectiveTheme.startsWith("park-")) {
      const root = document.documentElement;
      root.style.setProperty("--theme-accent", hex);
      root.style.setProperty("--theme-accent-fg", getContrastFg(hex));
    }
  };

  const commitCustomAccent = (raw: string) => {
    if (customAccentCommitTimerRef.current) {
      clearTimeout(customAccentCommitTimerRef.current);
      customAccentCommitTimerRef.current = null;
    }
    const normalized =
      parseParkCustomAccent(raw) ?? normalizeParkCustomAccent(customAccentDraftRef.current);
    applyCustomAccentPreview(normalized);
    if (customAccentTextInputRef.current) {
      customAccentTextInputRef.current.value = normalized;
    }
    setCustomAccentValue(normalized);
    if (useConfigStore.getState().parkCustomAccent !== normalized) {
      setParkCustomAccent(normalized);
    }
  };

  const scheduleCustomAccentCommit = () => {
    if (customAccentCommitTimerRef.current) {
      clearTimeout(customAccentCommitTimerRef.current);
    }
    customAccentCommitTimerRef.current = setTimeout(() => {
      customAccentCommitTimerRef.current = null;
      commitCustomAccent(customAccentDraftRef.current);
    }, 200);
  };

  const handleCustomAccentColorChange = (value: string) => {
    applyCustomAccentPreview(value);
    if (customAccentTextInputRef.current) {
      customAccentTextInputRef.current.value = value;
    }
    scheduleCustomAccentCommit();
  };

  const handleCustomAccentTextChange = (raw: string) => {
    const parsed = parseParkCustomAccent(raw);
    if (!parsed) return;
    applyCustomAccentPreview(parsed);
    scheduleCustomAccentCommit();
  };

  const handleCustomAccentTextCommit = () => {
    const raw = customAccentTextInputRef.current?.value ?? "";
    commitCustomAccent(raw);
  };

  useEffect(() => {
    const normalized = normalizeParkCustomAccent(parkCustomAccent);
    if (normalized !== customAccentDraftRef.current && !customAccentCommitTimerRef.current) {
      applyCustomAccentPreview(normalized);
      if (customAccentTextInputRef.current) {
        customAccentTextInputRef.current.value = normalized;
      }
    }
    setCustomAccentValue(normalized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parkCustomAccent]);

  useEffect(() => {
    const input = customAccentColorInputRef.current;
    if (!input) return;
    const handleNativeChange = () => {
      commitCustomAccent(customAccentDraftRef.current);
    };
    input.addEventListener("change", handleNativeChange);
    return () => input.removeEventListener("change", handleNativeChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeTuneOpen, parkAccent, effectiveTheme]);

  useEffect(() => {
    return () => {
      const timer = customAccentCommitTimerRef.current;
      if (!timer) return;
      clearTimeout(timer);
      customAccentCommitTimerRef.current = null;
      const latest = customAccentDraftRef.current;
      const store = useConfigStore.getState();
      if (store.parkCustomAccent !== latest) {
        store.setParkCustomAccent(latest);
      }
    };
  }, []);
  const activeAccentLabel = (() => {
    if (activeFamily.id === "catppuccin") {
      return (
        CATPPUCCIN_ACCENT_LIST.find((a) => a.name === catppuccinAccent)?.label ||
        "Mauve"
      );
    }
    if (activeFamily.id === "park") {
      if (parkAccent === "custom") return "Custom";
      return PARK_ACCENT_LIST.find((a) => a.name === parkAccent)?.label || "Crimson";
    }
    if (activeFamily.id === "nord") {
      const parts: string[] = [];
      if (nordFrostAccent !== "default") {
        const f = NORD_ACCENT_OPTIONS.find((o) => o.name === nordFrostAccent);
        if (f) parts.push(f.label);
      }
      if (nordAuroraAccent !== "none") {
        const a = NORD_ACCENT_OPTIONS.find((o) => o.name === nordAuroraAccent);
        if (a) parts.push(a.label);
      }
      return parts.length > 0 ? parts.join(" · ") : "默认";
    }
    return "";
  })();

  return (
    <div className="flex h-full w-full flex-col overflow-hidden text-foreground">
      {/* Unified Top Navbar for Settings */}
      <div className="sr-page-toolbar flex min-h-[50px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.55rem]">
        <div className="flex items-center gap-[0.45rem]">
          <SidebarDrawerTrigger />
          <h1 className="m-0 text-[1.05rem] font-bold tracking-[-0.02em]">
            系统设置
          </h1>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="sr-settings-stack">

      {/* Theme Section */}
      <Card.Root className="mb-5 rounded-[var(--radius-btn,8px)]">
        <div className="mb-[0.9rem] flex flex-wrap items-center justify-between gap-[0.65rem]">
          <div className="flex items-center gap-2">
            <Palette size={18} className="text-[var(--accent)]" />
            <h2 className="text-[0.95rem] font-semibold">界面主题</h2>
            <Badge
              variant="subtle"
              size="sm"
              className="border-none text-[0.72rem] font-semibold"
            >
              {activeFamily.name} · {activeVariant.label}
              {activeFamily.id === "catppuccin" ||
              activeFamily.id === "park" ||
              activeFamily.id === "nord"
                ? ` · ${activeAccentLabel}`
                : ""}
            </Badge>
          </div>

          <Popover.Root
            open={themeTuneOpen}
            onOpenChange={(details) => {
              if (!details.open && customAccentCommitTimerRef.current) {
                commitCustomAccent(customAccentDraftRef.current);
              }
              setThemeTuneOpen(details.open);
            }}
            positioning={{ placement: "bottom-end", offset: { mainAxis: 6 } }}
            lazyMount
            unmountOnExit
          >
            <Popover.Trigger asChild>
              <Button
                variant="outline"
                size="xs"
                pill
                title="主题调整"
                aria-label="主题调整"
                className="h-7 w-7 min-w-7 p-0"
              >
                <SlidersHorizontal size={13} />
              </Button>
            </Popover.Trigger>
            <Popover.Positioner>
              <Popover.Content className="flex w-[280px] flex-col gap-[0.65rem] p-[0.85rem]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.8rem] font-bold">
                    {activeFamily.name} Variants
                  </span>
                  <div className="flex items-center gap-[0.35rem]">
                    <span className="text-[0.7rem] text-muted-foreground">
                      {activeVariant.label}
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setThemeTuneOpen(false)}
                      title="关闭"
                      aria-label="关闭"
                      className="min-h-0 p-0.5 text-muted-foreground"
                    >
                      <X size={13} aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {activeFamily.id === "everforest" ? (() => {
                  const isEfLight = activeVariant.isLight;
                  const efContrast: "hard" | "medium" | "soft" = effectiveTheme.endsWith("-hard")
                    ? "hard"
                    : effectiveTheme.endsWith("-soft")
                      ? "soft"
                      : "medium";
                  const resolveEfTheme = (light: boolean, contrast: "hard" | "medium" | "soft") => {
                    const base = light ? "everforest-light" : "everforest-dark";
                    return (contrast === "medium" ? base : `${base}-${contrast}`) as typeof effectiveTheme;
                  };
                  return (
                    <div className="flex flex-col gap-[0.6rem]">
                      {/* Top: Light / Dark */}
                      <div className="grid grid-cols-2 gap-[0.4rem]">
                        {[
                          { label: "Light", light: true, icon: <Sun size={12} /> },
                          { label: "Dark", light: false, icon: <Moon size={12} /> },
                        ].map((mode) => {
                          const selected = isEfLight === mode.light;
                          return (
                            <button
                              key={mode.label}
                              type="button"
                              onClick={() => setTheme(resolveEfTheme(mode.light, efContrast))}
                              className={cn(
                                "flex cursor-pointer items-center justify-center gap-[0.35rem] rounded-[var(--radius-control,6px)] border px-[0.6rem] py-[0.42rem] text-[0.76rem]",
                                selected
                                  ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
                                  : "border-[var(--border-subtle)] bg-muted font-medium text-foreground"
                              )}
                            >
                              {mode.icon}
                              <span>{mode.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Bottom: Hard / Medium / Soft horizontal bar switch */}
                      <SegmentGroup
                        value={efContrast}
                        onChange={(next) => setTheme(resolveEfTheme(isEfLight, next))}
                        options={[
                          { value: "hard" as const, label: "Hard" },
                          { value: "medium" as const, label: "Medium" },
                          { value: "soft" as const, label: "Soft" },
                        ]}
                        size="sm"
                        fullWidth
                        ariaLabel="Everforest 对比度"
                      />
                    </div>
                  );
                })() : activeFamily.id === "park" || activeFamily.id === "nord" ? (
                  <div className="grid grid-cols-2 gap-[0.4rem]">
                    {activeFamily.variants.map((v) => {
                      const selected = v.id === effectiveTheme;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setTheme(v.id)}
                          className={cn(
                            "flex cursor-pointer items-center justify-center gap-[0.35rem] rounded-[var(--radius-control,6px)] border px-[0.6rem] py-[0.42rem] text-[0.76rem]",
                            selected
                              ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
                              : "border-[var(--border-subtle)] bg-muted font-medium text-foreground"
                          )}
                        >
                          {v.isLight ? <Sun size={12} /> : <Moon size={12} />}
                          <span>{v.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col gap-[0.4rem]">
                    {activeFamily.variants.map((v) => {
                      const selected = v.id === effectiveTheme;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setTheme(v.id)}
                          className={cn(
                            "flex cursor-pointer items-center justify-between gap-[0.55rem] rounded-[var(--radius-control,6px)] border px-[0.6rem] py-[0.42rem] text-[0.76rem]",
                            selected
                              ? "border-[var(--accent-border)] bg-accent font-semibold text-accent-foreground"
                              : "border-[var(--border-subtle)] bg-muted font-medium text-foreground"
                          )}
                        >
                          <span>{v.label}</span>
                          {selected && <Check size={13} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {(activeFamily.id === "catppuccin" ||
                  activeFamily.id === "park" ||
                  activeFamily.id === "nord") && (
                  <div className="flex flex-col gap-[0.45rem] border-t border-[var(--border-subtle)] pt-[0.6rem]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[0.8rem] font-bold">强调色</span>
                      <span className="text-[0.7rem] text-muted-foreground">
                        {activeAccentLabel}
                      </span>
                    </div>

                    {activeFamily.id === "catppuccin" && (
                      <div className="grid grid-cols-7 gap-[0.4rem]">
                        {CATPPUCCIN_ACCENT_LIST.map(({ name, label }) => (
                          <AccentSwatch
                            key={name}
                            hex={
                              catppuccinFlavor
                                ? CATPPUCCIN_ACCENTS[catppuccinFlavor][name]
                                : CATPPUCCIN_ACCENTS.mocha[name]
                            }
                            label={label}
                            selected={catppuccinAccent === name}
                            onClick={() => setCatppuccinAccent(name)}
                          />
                        ))}
                      </div>
                    )}

                    {activeFamily.id === "park" && (
                      <div className="flex flex-col gap-[0.45rem]">
                        <div className="grid grid-cols-8 gap-[0.35rem]">
                          {PARK_ACCENT_LIST.filter((a) => a.name !== "custom").map(({ name, label }) => (
                            <AccentSwatch
                              key={name}
                              hex={PARK_ACCENTS[parkFlavor][name as Exclude<typeof name, "custom">]}
                              label={label}
                              selected={parkAccent === name}
                              onClick={() => setParkAccent(name)}
                            />
                          ))}
                          <button
                            type="button"
                            title="自定义强调色"
                            aria-label="自定义强调色"
                            aria-pressed={parkAccent === "custom"}
                            onClick={() => setParkAccent("custom")}
                            className={cn(
                              "flex aspect-square w-full cursor-pointer items-center justify-center rounded-full border-none p-0 transition-[box-shadow,transform] duration-150",
                              parkAccent === "custom"
                                ? "shadow-[0_0_0_2px_var(--bg-card),0_0_0_4px_var(--accent)]"
                                : "shadow-[inset_0_0_0_1px_rgba(0,0,0,0.14)]"
                            )}
                            style={{
                              background:
                                parkAccent === "custom"
                                  ? parkCustomAccent
                                  : "conic-gradient(from 180deg, #e93d82, #f59e0b, #30a46c, #0090ff, #8e4ec6, #e93d82)",
                              color: "#ffffff",
                            }}
                          >
                            <Palette
                              size={12}
                              className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
                            />
                          </button>
                        </div>

                        {parkAccent === "custom" && (
                          <div className="flex items-center gap-[0.45rem] rounded-[var(--radius-control,6px)] border border-[var(--border-subtle)] bg-muted px-2 py-[0.35rem]">
                            <label
                              ref={customAccentSwatchRef}
                              title="点击打开系统取色器"
                              className="relative h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.16),0_1px_2px_rgba(0,0,0,0.08)]"
                              style={{ backgroundColor: customAccentValue }}
                            >
                              <input
                                ref={customAccentColorInputRef}
                                type="color"
                                aria-label="选择自定义强调色"
                                value={customAccentValue}
                                onChange={(e) => handleCustomAccentColorChange(e.target.value)}
                                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                              />
                            </label>

                            <Input
                              ref={customAccentTextInputRef}
                              type="text"
                              defaultValue={customAccentValue}
                              onChange={(e) => handleCustomAccentTextChange(e.target.value)}
                              onBlur={handleCustomAccentTextCommit}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleCustomAccentTextCommit();
                                }
                              }}
                              placeholder="#e93d82"
                              maxLength={7}
                              aria-label="自定义强调色 Hex"
                              className="min-w-0 flex-1 border-none bg-transparent px-[0.35rem] py-[0.2rem] font-mono text-[0.78rem] font-semibold uppercase"
                            />

                            <Button
                              variant="outline"
                              size="xs"
                              pill
                              onClick={() => setParkAccent("crimson")}
                              title="恢复默认 Crimson"
                              className="min-h-0 shrink-0 px-[0.45rem] py-[0.2rem] text-[0.68rem]"
                            >
                              <RotateCcw size={10} />
                              <span>重置</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {activeFamily.id === "nord" && (
                      <div className="flex flex-col gap-[0.55rem]">
                        {NORD_ACCENT_GROUPS.map((group) => {
                          const isFrost = group.id === "frost";
                          const currentVal = isFrost ? nordFrostAccent : nordAuroraAccent;
                          const defaultVal = isFrost ? "default" : "none";
                          const isDefault = currentVal === defaultVal;
                          return (
                            <div key={group.id}>
                              <div className="mb-1 flex items-center justify-between gap-2 text-[0.68rem] text-muted-foreground">
                                <span className="font-semibold">
                                  {group.label} · <span className="font-normal">{group.hint}</span>
                                </span>
                                <Button
                                  variant={isDefault ? "subtle" : "outline"}
                                  size="xs"
                                  pill
                                  onClick={() =>
                                    isFrost
                                      ? setNordFrostAccent("default")
                                      : setNordAuroraAccent("none")
                                  }
                                  className="min-h-0 px-1.5 py-px text-[0.64rem]"
                                >
                                  {isFrost ? "默认" : "关闭"}
                                </Button>
                              </div>
                              <div
                                className="grid gap-[0.4rem]"
                                style={{
                                  gridTemplateColumns: `repeat(${group.accents.length}, 1fr)`,
                                }}
                              >
                                {group.accents.map((opt) => {
                                  const selected = currentVal === opt.name;
                                  return (
                                    <AccentSwatch
                                      key={opt.name}
                                      hex={opt.hex}
                                      label={opt.label}
                                      selected={selected}
                                      onClick={() => {
                                        if (isFrost) {
                                          setNordFrostAccent(
                                            selected ? "default" : (opt.name as typeof nordFrostAccent)
                                          );
                                        } else {
                                          setNordAuroraAccent(
                                            selected ? "none" : (opt.name as typeof nordAuroraAccent)
                                          );
                                        }
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Popover.Content>
            </Popover.Positioner>
          </Popover.Root>
        </div>

        {/* Consolidated Theme Family Grid */}
        <div className="sr-cq">
          <div
            className="sr-grid-2 sr-grid-2--four-wide"
            style={{ gap: "0.65rem" }}
          >
          {THEME_FAMILIES.map((family) => {
            const isSelected = activeFamily.id === family.id;
            const rememberedId = themeFamilyVariants?.[family.id];
            const rememberedVariant =
              (rememberedId && family.variants.find((v) => v.id === rememberedId)) ||
              family.variants[0];
            const previewVariant = isSelected ? activeVariant : rememberedVariant;
            const previewMeta: ThemePreviewMeta = (() => {
              const baseColors = previewVariant.colors;
              const labels = ["背景", "表面", "强调色", "文字"];

              if (family.id === "catppuccin") {
                const hex =
                  getCatppuccinAccentHex(previewVariant.id, catppuccinAccent) ||
                  baseColors[2];
                return {
                  colors: baseColors.map((c, i) => (i === 2 ? hex : c)),
                  labels,
                };
              }

              if (family.id === "park") {
                const hex =
                  parkAccent === "custom"
                    ? parkCustomAccent
                    : PARK_ACCENTS[getParkFlavor(previewVariant.id)][parkAccent as Exclude<typeof parkAccent, "custom">];
                const textMain = previewVariant.isLight ? "#202020" : "#eeeeee";
                const accentText = mixHex(hex, textMain, 0.74);
                return {
                  colors: baseColors.map((c, i) =>
                    i === 2 ? hex : i === 3 ? accentText : c
                  ),
                  labels,
                };
              }

              if (family.id === "nord") {
                const frostOpt =
                  nordFrostAccent !== "default"
                    ? NORD_ACCENT_OPTIONS.find((o) => o.name === nordFrostAccent)
                    : undefined;
                const auroraOpt =
                  nordAuroraAccent !== "none"
                    ? NORD_ACCENT_OPTIONS.find((o) => o.name === nordAuroraAccent)
                    : undefined;
                return {
                  colors: frostOpt
                    ? baseColors.map((c, i) => (i === 2 ? frostOpt.hex : c))
                    : baseColors,
                  labels: auroraOpt
                    ? labels.map((l, i) => (i === 2 ? "强调色块（Frost）" : l))
                    : labels,
                  ...(auroraOpt
                    ? {
                        textAccent: {
                          color: auroraOpt.hex,
                          label: `文本强调 · ${auroraOpt.label}`,
                        },
                      }
                    : {}),
                };
              }

              return { colors: baseColors, labels };
            })();

            return (
              <button
                type="button"
                key={family.id}
                aria-pressed={isSelected}
                onPointerDown={() => {
                  tuneOpenOnPointerDownRef.current = themeTuneOpen;
                }}
                onClick={() => {
                  if (isSelected) {
                    if (tuneOpenOnPointerDownRef.current) {
                      tuneOpenOnPointerDownRef.current = false;
                      return;
                    }
                    setThemeTuneOpen(true);
                    return;
                  }
                  selectThemeFamily(family.id);
                }}
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-[0.4rem] rounded-[var(--radius-btn,6px)] border-[1.5px] px-[0.85rem] py-[0.7rem] text-left [font:inherit] text-inherit transition-all duration-150",
                  isSelected
                    ? "border-primary bg-accent"
                    : "border-[var(--border-subtle)] bg-muted"
                )}
              >
                <div className="flex items-center justify-between gap-[0.35rem]">
                  <span className="truncate text-[0.82rem] font-semibold text-foreground">
                    {family.name}
                  </span>
                  {isSelected && (
                    <Check size={13} aria-hidden="true" className="shrink-0 text-accent-foreground" />
                  )}
                </div>

                <div className="mt-[0.1rem] flex w-full flex-col gap-[3px]">
                  <div className="flex h-[7px] w-full overflow-hidden rounded-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text-main)_7%,transparent)]">
                    {previewMeta.colors.map((c, i) => (
                      <div
                        key={i}
                        className="h-full flex-1 transition-[background-color] duration-200"
                        style={{ backgroundColor: c }}
                        title={`${previewMeta.labels[i]} · ${c}`}
                      />
                    ))}
                  </div>

                  {previewMeta.textAccent && (
                    <div
                      className="h-0.5 w-full rounded-full transition-[background-color] duration-200"
                      style={{ backgroundColor: previewMeta.textAccent.color }}
                      title={previewMeta.textAccent.label}
                    />
                  )}
                </div>
              </button>
            );
          })}
          </div>
        </div>
      </Card.Root>

      {/* Section: UI Settings */}
      <Card.Root className="mb-5">
        <div className="mb-[0.9rem] flex items-center gap-2">
          <LayoutGrid size={18} className="text-[var(--accent)]" />
          <h2 className="text-[0.95rem] font-semibold">界面显示</h2>
        </div>

        <div className="sr-cq">
          <div className="sr-grid-3" style={{ gap: "0.55rem" }}>
            {[
            {
              label: "隐藏左下角数据总览卡片",
              description: "在侧栏底部隐藏快照统计卡片，腾出更多导航空间",
              checked: uiSettings?.hideSidebarOverviewCard || false,
              onChange: (checked: boolean) => setUISettings({ hideSidebarOverviewCard: checked }),
            },
            {
              label: "隐藏 0 标签页空面板",
              description: "工作台与面板筛选中自动隐藏没有标签页的空面板",
              checked: uiSettings?.hideEmptyPanels || false,
              onChange: (checked: boolean) => setUISettings({ hideEmptyPanels: checked }),
            },
            {
              label: "高亮显示最近变更行",
              description: "整理或移动标签后，在工作台短暂闪烁提示变更行",
              checked: uiSettings?.showChangedRowHighlight ?? true,
              onChange: (checked: boolean) => setUISettings({ showChangedRowHighlight: checked }),
            },
          ].map((item) => (
            <SwitchRow
              key={item.label}
              label={item.label}
              description={item.description}
              checked={item.checked}
              onChange={item.onChange}
            />
          ))}
          </div>
        </div>

        {/* Option C: Toast & Time Format Controls */}
        <div className="sr-cq mt-[0.85rem] border-t border-[var(--border-subtle)] pt-[0.85rem]">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-3">
          {/* Toast Mode */}
          <div className="flex flex-col gap-[0.35rem]">
            <span className="text-[0.78rem] font-medium text-muted-foreground">Toast 通知级别</span>
            <SegmentGroup
              fullWidth
              size="sm"
              ariaLabel="Toast 通知级别"
              value={uiSettings?.toastMode || "all"}
              onChange={(val) => setUISettings({ toastMode: val })}
              options={[
                { value: "all", label: "全部提示" },
                { value: "important", label: "仅警告与错误" },
              ]}
            />
          </div>

          {/* Toast Position */}
          <div className="flex flex-col gap-[0.35rem]">
            <div className="flex flex-wrap items-center justify-between gap-[0.4rem]">
              <span className="text-[0.78rem] font-medium text-muted-foreground">Toast 显示位置</span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => toast.warning("测试通知：当前位置与通知级别已生效")}
                className="min-h-0 p-0 text-[0.72rem] text-accent-foreground"
              >
                <Bell size={11} />
                <span>发送测试通知</span>
              </Button>
            </div>
            <SegmentGroup
              fullWidth
              size="sm"
              ariaLabel="Toast 显示位置"
              value={uiSettings?.toastPosition || "top-right"}
              onChange={(val) => setUISettings({ toastPosition: val })}
              options={[
                { value: "top-right", label: "右上角" },
                { value: "top-center", label: "顶部居中" },
                { value: "bottom-right", label: "右下角" },
              ]}
            />
          </div>

          {/* Time Format */}
          <div className="flex flex-col gap-[0.35rem]">
            <span className="text-[0.78rem] font-medium text-muted-foreground">时间显示格式</span>
            <SegmentGroup
              fullWidth
              size="sm"
              ariaLabel="时间显示格式"
              value={uiSettings?.timeDisplayFormat || "relative"}
              onChange={(val) => setUISettings({ timeDisplayFormat: val })}
              options={[
                { value: "relative", label: "相对时间" },
                { value: "absolute", label: "精确时间" },
              ]}
            />
          </div>
          </div>

        </div>

        {/* Dialog / Hop-up Style, Backdrop & Motion */}
        <div className="sr-cq mt-[0.85rem] border-t border-[var(--border-subtle)] pt-[0.85rem]">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-3">
            <div className="flex flex-col gap-[0.35rem]">
              <span className="text-[0.78rem] font-medium text-muted-foreground">弹窗界面风格</span>
              <SegmentGroup
                fullWidth
                size="sm"
                ariaLabel="弹窗界面风格"
                value={uiSettings?.dialogStyleMode === "classic" ? "classic" : "drawer"}
                onChange={(val) => setUISettings({ dialogStyleMode: val })}
                options={[
                  { value: "drawer", label: "抽屉侧边" },
                  { value: "classic", label: "经典居中" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-[0.35rem]">
              <span className="text-[0.78rem] font-medium text-muted-foreground">弹窗背景处理</span>
              <SegmentGroup
                fullWidth
                size="sm"
                ariaLabel="弹窗背景处理"
                value={uiSettings?.dialogBackdropMode || "blur"}
                onChange={(val) => setUISettings({ dialogBackdropMode: val })}
                options={[
                  { value: "glass", label: "毛玻璃" },
                  { value: "blur", label: "模糊" },
                  { value: "dim", label: "背景变黑" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-[0.35rem]">
              <span className="text-[0.78rem] font-medium text-muted-foreground">动效偏好</span>
              <SegmentGroup
                fullWidth
                size="sm"
                ariaLabel="动效偏好"
                value={uiSettings?.motionMode || "standard"}
                onChange={(val) => setUISettings({ motionMode: val })}
                options={[
                  { value: "standard", label: "标准" },
                  { value: "reduced", label: "精简" },
                  { value: "off", label: "关闭" },
                ]}
              />
            </div>
          </div>
        </div>
      </Card.Root>

      {/* Section 1: AI Model Services */}
      <CollapsibleSection
        open={isModelSectionExpanded}
        onOpenChange={setIsModelSectionExpanded}
        className="mb-5 rounded-[var(--radius-btn,8px)] border border-border bg-card px-5 py-[1.15rem]"
        headerStyle={{
          flexWrap: "wrap",
          marginBottom: isModelSectionExpanded ? "1rem" : 0,
        }}
        trigger={
          <div className="flex flex-wrap items-center gap-2">
            <Bot size={18} className="text-[var(--accent)]" />
            <h2 className="text-[0.95rem] font-semibold">模型服务配置</h2>
            {!isModelSectionExpanded && (
              <span className="text-[0.75rem] text-muted-foreground">
                · {currentPreset.name}
                {aiConfig.model ? ` / ${aiConfig.model}` : ""}
                {aiConfig.apiKey ? " · 已配置密钥" : " · 未配置密钥"}
              </span>
            )}
          </div>
        }
      >

        {/* Provider Pills */}
        <div className="mb-5">
          <label className="mb-2 block text-[0.8rem] text-muted-foreground">
            接口提供方
          </label>
          <div className="flex flex-wrap items-center gap-[0.45rem]">
            {(aiConfig.customProviders || []).length === 0 ? (
              <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-[0.85rem] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[1.1rem]">
                <div className="flex flex-col gap-[0.2rem]">
                  <span className="text-[0.84rem] font-semibold text-foreground">
                    尚未添加 AI 供应商
                  </span>
                  <span className="text-[0.74rem] text-muted-foreground">
                    点击添加，可通过快捷模板一键填入 DeepSeek、Claude、OpenAI、Gemini 或 Ollama。
                  </span>
                </div>
                <Button
                  type="button"
                  variant="solid"
                  size="xs"
                  pill
                  onClick={() => setAddProviderOpen(true)}
                >
                  <Plus size={13} />
                  <span>添加供应商</span>
                </Button>
              </div>
            ) : (
              <>
                {(aiConfig.customProviders || []).map((cp) => {
                  const isSelected = aiConfig.provider === cp.id;
                  return (
                    <Button
                      key={cp.id}
                      type="button"
                      variant={isSelected ? "solid" : "outline"}
                      size="xs"
                      onClick={() => handleSelectProvider(cp.id)}
                    >
                      {cp.name}
                    </Button>
                  );
                })}

                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  onClick={() => setAddProviderOpen(true)}
                  title="添加新的自定义供应商"
                  aria-label="添加供应商"
                  className="border-dashed"
                >
                  <Plus size={13} aria-hidden="true" />
                </Button>
              </>
            )}
          </div>

          {/* Selected Custom Provider Quick Metadata Editor */}
          {(() => {
            const activeCustom = (aiConfig.customProviders || []).find((c) => c.id === aiConfig.provider);
            if (!activeCustom) return null;
            return (
              <div className="mt-3 flex flex-wrap items-center gap-[0.65rem] rounded-[var(--radius-btn,6px)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.65rem]">
                <div className="flex items-center gap-[0.35rem]">
                  <span className="text-[0.74rem] text-muted-foreground">名称:</span>
                  <DebouncedInput
                    type="text"
                    aria-label="自定义供应商名称"
                    value={activeCustom.name}
                    onCommit={(value) => updateCustomProvider(activeCustom.id, { name: value })}
                    className="w-[140px] rounded-[4px] border border-[var(--border-subtle)] bg-muted px-2 py-1 text-[0.78rem] text-foreground outline-none"
                  />
                </div>

                <div className="flex items-center gap-[0.3rem]">
                  <span className="text-[0.74rem] text-muted-foreground">协议:</span>
                  {(["openai", "anthropic", "gemini"] as AIProtocolType[]).map((proto) => (
                    <Button
                      key={proto}
                      type="button"
                      variant={activeCustom.type === proto ? "subtle" : "outline"}
                      size="xs"
                      pill
                      onClick={() => updateCustomProvider(activeCustom.id, { type: proto })}
                      className="px-[0.55rem] py-[0.15rem] text-[0.7rem]"
                    >
                      {proto === "openai" ? "OpenAI" : proto === "anthropic" ? "Anthropic" : "Gemini"}
                    </Button>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Form Inputs (hidden when no provider exists) */}
        {(aiConfig.customProviders || []).length > 0 && (
        <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(240px,100%),1fr))] gap-4">
          <div>
            <div className="mb-[0.35rem] flex min-h-7 items-center justify-between">
              <label htmlFor="settings-api-base-url" className="text-[0.8rem] text-muted-foreground">
                API Base URL
              </label>

              {aiConfig.provider === "custom" && (
                <div className="flex items-center gap-[0.35rem]">
                  <Button
                    type="button"
                    variant={aiConfig.type === "anthropic" ? "outline" : "solid"}
                    size="xs"
                    pill
                    onClick={() => {
                      const currentSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
                      const apiKeysPool = { ...(aiConfig.apiKeys || {}), [currentSlot]: aiConfig.apiKey };
                      const baseURLsPool = { ...(aiConfig.baseURLs || {}), [currentSlot]: aiConfig.baseURL };
                      const modelsPool = { ...(aiConfig.models || {}), [currentSlot]: aiConfig.model };

                      const targetSlot = "custom_openai";
                      const targetKey = apiKeysPool[targetSlot] || "";
                      let targetBaseURL = baseURLsPool[targetSlot] || "";
                      if (!targetBaseURL || targetBaseURL.includes("api.custome.ai")) {
                        targetBaseURL = "https://api.openai.com/v1";
                      }
                      let targetModel = modelsPool[targetSlot] || "";
                      if (!targetModel || targetModel === "deepseek-flash") {
                        targetModel = "gpt-4o-mini";
                      }

                      baseURLsPool[targetSlot] = targetBaseURL;
                      modelsPool[targetSlot] = targetModel;
                      apiKeysPool[targetSlot] = targetKey;

                      setAIConfig({
                        type: "openai",
                        apiKey: targetKey,
                        baseURL: targetBaseURL,
                        model: targetModel,
                        apiKeys: apiKeysPool,
                        baseURLs: baseURLsPool,
                        models: modelsPool,
                      });
                    }}
                    title="切换为 OpenAI Compatible 协议 (/chat/completions)"
                    className="px-[0.55rem] py-[0.15rem] text-[0.72rem]"
                  >
                    OpenAI
                  </Button>
                  <Button
                    type="button"
                    variant={aiConfig.type === "anthropic" ? "solid" : "outline"}
                    size="xs"
                    pill
                    onClick={() => {
                      const currentSlot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
                      const apiKeysPool = { ...(aiConfig.apiKeys || {}), [currentSlot]: aiConfig.apiKey };
                      const baseURLsPool = { ...(aiConfig.baseURLs || {}), [currentSlot]: aiConfig.baseURL };
                      const modelsPool = { ...(aiConfig.models || {}), [currentSlot]: aiConfig.model };

                      const targetSlot = "custom_anthropic";
                      const targetKey = apiKeysPool[targetSlot] || "";
                      let targetBaseURL = baseURLsPool[targetSlot] || "";
                      if (!targetBaseURL || targetBaseURL.includes("api.custome.ai")) {
                        targetBaseURL = "https://api.anthropic.com/v1";
                      }
                      let targetModel = modelsPool[targetSlot] || "";
                      if (!targetModel || targetModel === "deepseek-flash") {
                        targetModel = "claude-3-7-sonnet-20250219";
                      }

                      baseURLsPool[targetSlot] = targetBaseURL;
                      modelsPool[targetSlot] = targetModel;
                      apiKeysPool[targetSlot] = targetKey;

                      setAIConfig({
                        type: "anthropic",
                        apiKey: targetKey,
                        baseURL: targetBaseURL,
                        model: targetModel,
                        apiKeys: apiKeysPool,
                        baseURLs: baseURLsPool,
                        models: modelsPool,
                      });
                    }}
                    title="切换为 Anthropic 协议 (/messages)"
                    className="px-[0.55rem] py-[0.15rem] text-[0.72rem]"
                  >
                    Anthropic
                  </Button>
                </div>
              )}
            </div>
            <DebouncedInput
              id="settings-api-base-url"
              type="text"
              placeholder={
                aiConfig.provider === "custom"
                  ? aiConfig.type === "anthropic"
                    ? "例如 https://api.anthropic.com/v1"
                    : "例如 https://api.openai.com/v1"
                  : "API Base URL"
              }
              value={aiConfig.baseURL || ""}
              onCommit={(val) => {
                const currentAIConfig = useConfigStore.getState().aiConfig;
                const slot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                setAIConfig({
                  baseURL: val,
                  baseURLs: {
                    ...(currentAIConfig.baseURLs || {}),
                    [slot]: val,
                  },
                });
              }}
            />
          </div>

          <div>
            <div className="mb-[0.35rem] flex min-h-7 flex-wrap items-center justify-between gap-[0.4rem]">
              <label htmlFor="settings-model-name" className="text-[0.8rem] text-muted-foreground">
                模型名称
              </label>

              <div className="flex flex-wrap items-center gap-[0.45rem]">
                {fetchModelsStatus && (
                  <span
                    className={cn(
                      "flex items-center gap-[0.2rem] text-[0.72rem]",
                      fetchModelsStatus.success ? "text-[var(--success)]" : "text-[var(--danger)]"
                    )}
                  >
                    {fetchModelsStatus.success ? <Check size={12} /> : <AlertCircle size={12} />}
                    {fetchModelsStatus.message}
                  </span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  onClick={handleFetchModelsList}
                  disabled={isFetchingModels}
                  title="向当前配置的 API 端点拉取可用模型列表"
                  className="px-2 py-[0.15rem] text-[0.72rem]"
                >
                  {isFetchingModels ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                  <span>获取模型列表</span>
                </Button>
              </div>
            </div>

            <div
              className="relative"
              ref={modelDropdownRef}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  closeModelDropdown();
                }
              }}
            >
              <DebouncedInput
                id="settings-model-name"
                ref={modelInputRef}
                type="text"
                role="combobox"
                aria-expanded={modelDropdownOpen}
                aria-controls="settings-model-listbox"
                aria-autocomplete="list"
                aria-activedescendant={
                  modelDropdownOpen && modelActiveIndex >= 0
                    ? `settings-model-option-${modelActiveIndex}`
                    : undefined
                }
                placeholder="输入以搜索或直接填写模型标识符"
                value={aiConfig.model || ""}
                onFocus={() => {
                  if (skipModelFocusOpenRef.current) return;
                  setModelActiveIndex(-1);
                  setModelDropdownOpen(true);
                }}
                onKeyDown={handleSettingsModelKeyDown}
                onCommit={(val) => {
                  const currentAIConfig = useConfigStore.getState().aiConfig;
                  const slot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                  setAIConfig({
                    model: val,
                    models: {
                      ...(currentAIConfig.models || {}),
                      [slot]: val,
                    },
                  });
                  setIsSearchingModels(true);
                  setModelDropdownOpen(true);
                }}
                className="w-full rounded-[var(--radius-btn,6px)] border border-[var(--border-subtle)] bg-muted py-2 pl-3 pr-[2.2rem] text-[0.85rem] text-foreground outline-none"
              />

              {/* Embedded dropdown button on the right inside the input */}
              <button
                type="button"
                aria-label="展开/收起模型列表"
                aria-expanded={modelDropdownOpen}
                aria-haspopup="listbox"
                aria-controls="settings-model-listbox"
                onClick={() => {
                  setIsSearchingModels(false);
                  setModelActiveIndex(-1);
                  setModelDropdownOpen((prev) => !prev);
                }}
                title={orderedProviderModels.length > 0 ? "展开模型列表下拉菜单" : "暂无获取到的模型，可点击右上角「获取模型列表」"}
                className={cn(
                  "absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[4px] border-none bg-transparent transition-all duration-150 hover:bg-card",
                  modelDropdownOpen ? "text-[var(--accent)]" : "text-muted-foreground"
                )}
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={cn(
                    "transition-transform duration-150",
                    modelDropdownOpen ? "rotate-180" : "rotate-0"
                  )}
                />
              </button>

              {/* Dropdown Menu Popup */}
              {modelDropdownOpen && (
                <div
                  id="settings-model-listbox"
                  role="listbox"
                  aria-label="可用模型"
                  className="absolute left-0 right-0 top-[calc(100%+4px)] z-[60] flex max-h-[220px] flex-col gap-[0.15rem] overflow-y-auto rounded-[var(--radius-btn,6px)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-[0.35rem] shadow-[0_10px_25px_-5px_rgba(0,0,0,0.4)]"
                >
                  {orderedProviderModels.length === 0 ? (
                    <div
                      role="presentation"
                      className="px-3 py-[0.6rem] text-center text-[0.78rem] text-muted-foreground"
                    >
                      暂无已获取的模型，请点击右上角「获取模型列表」
                    </div>
                  ) : (
                    <>
                      <div
                        role="presentation"
                        className="mb-[0.15rem] flex justify-between border-b border-[var(--border-subtle)] px-[0.45rem] py-[0.2rem] text-[0.68rem] font-semibold text-muted-foreground"
                      >
                        <span>
                          {modelQuery
                            ? `搜索 "${aiConfig.model?.trim()}" (${filteredSettingsModels.length})`
                            : `可用模型 (${filteredSettingsModels.length})`}
                        </span>
                      </div>

                      {filteredSettingsModels.length === 0 ? (
                        <div
                          role="presentation"
                          className="px-[0.65rem] py-[0.55rem] text-center text-[0.76rem] text-muted-foreground"
                        >
                          无匹配项，当前输入将作为自定义模型使用
                        </div>
                      ) : (
                        filteredSettingsModels.map((m, index) => {
                          const isSelected = aiConfig.model === m;
                          const isHighlighted = index === modelActiveIndex;
                          const slot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
                          const isPinned = (aiConfig.pinnedModels?.[slot] || []).includes(m);
                          return (
                            <div
                              key={m}
                              id={`settings-model-option-${index}`}
                              role="option"
                              aria-selected={isSelected}
                              onMouseDown={(e) => e.preventDefault()}
                              onMouseEnter={() => setModelActiveIndex(index)}
                              onClick={() => selectSettingsModel(m)}
                              className={cn(
                                "flex cursor-pointer items-center justify-between rounded-[var(--radius-btn,4px)] border px-[0.55rem] py-[0.35rem] text-left font-mono text-[0.78rem] outline-none transition-all duration-150",
                                isSelected || isHighlighted
                                  ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                                  : "border-transparent bg-transparent text-foreground"
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-[0.35rem]">
                                {isPinned && <Pin size={11} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />}
                                <span className="truncate">{m}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePinnedModel(slot, m);
                                  }}
                                  title={isPinned ? "取消置顶" : "置顶模型"}
                                  aria-label={isPinned ? `取消置顶模型 ${m}` : `置顶模型 ${m}`}
                                  className={cn(
                                    "flex cursor-pointer items-center border-none bg-transparent p-0.5",
                                    isPinned ? "text-[var(--accent)]" : "text-muted-foreground"
                                  )}
                                >
                                  <Pin size={12} aria-hidden="true" />
                                </button>
                                {isSelected && <Check size={13} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Pinned Models Quick Bar in SettingsPage */}
            {(() => {
              const slot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
              const pinnedList = aiConfig.pinnedModels?.[slot] || [];
              const curModel = (aiConfig.model || "").trim();
              const canPinCurrent = Boolean(curModel && !pinnedList.includes(curModel));
              if (pinnedList.length === 0 && !canPinCurrent) return null;
              return (
                <div className="mt-[0.45rem] flex flex-wrap items-center gap-[0.35rem]">
                  <span className="inline-flex items-center gap-[0.2rem] text-[0.7rem] text-muted-foreground">
                    <Pin size={10} />
                    置顶模型:
                  </span>
                  {pinnedList.map((pm) => {
                    const isActive = isActiveModel(aiConfig, pm);
                    return (
                      <Badge
                        key={pm}
                        variant={isActive ? "subtle" : "outline"}
                        size="sm"
                        className={cn(
                          "inline-flex items-center gap-1 px-[7px] py-px font-mono text-[0.7rem]",
                          !isActive && "bg-muted text-foreground"
                        )}
                      >
                        {isActive && (
                          <Check size={10} className="shrink-0 text-[var(--accent)]" />
                        )}
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => selectAIModel(pm)}
                          aria-label={`切换到模型 ${pm}`}
                          className="min-h-0 p-0 font-mono text-[inherit] text-inherit"
                        >
                          {pm}
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => togglePinnedModel(slot, pm)}
                          title="取消置顶"
                          aria-label={`取消置顶模型 ${pm}`}
                          className="min-h-0 p-0 text-[0.75rem] leading-none text-muted-foreground"
                        >
                          ×
                        </Button>
                      </Badge>
                    );
                  })}
                  {canPinCurrent && (
                    <Button
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => togglePinnedModel(slot, curModel)}
                      className="min-h-0 gap-[0.2rem] border-dashed border-border bg-transparent px-[7px] py-px text-[0.68rem] text-muted-foreground"
                    >
                      <Pin size={10} />
                      <span>置顶当前</span>
                    </Button>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="col-span-2">
            <label htmlFor="settings-api-key" className="mb-[0.35rem] block text-[0.8rem] text-muted-foreground">
              API Key {aiConfig.provider === "custom" ? "(根据自定义服务选填)" : ""}
            </label>
            <DebouncedInput
              id="settings-api-key"
              type="password"
              placeholder={
                aiConfig.provider === "claude" || (aiConfig.provider === "custom" && aiConfig.type === "anthropic")
                  ? "sk-ant-..."
                  : "sk-..."
              }
              value={aiConfig.apiKey || ""}
              onCommit={(val) => {
                const currentAIConfig = useConfigStore.getState().aiConfig;
                const slot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                setAIConfig({
                  apiKey: val,
                  apiKeys: {
                    ...(currentAIConfig.apiKeys || {}),
                    [slot]: val,
                  },
                });
              }}
            />
          </div>
        </div>

        {/* Actions: Save, Test Connection & Delete Custom Provider */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={handleSaveAIConfig}
              variant="solid"
              size="xs"
              pill
            >
              <Save size={13} />
              <span>保存</span>
            </Button>

            <Button
              type="button"
              onClick={handleTestConnection}
              disabled={isTesting}
              variant="outline"
              size="xs"
              pill
            >
              {isTesting ? <Loader2 size={13} className="animate-spin" /> : null}
              <span>测试连接</span>
            </Button>

            {saveSuccess && (
              <span className="flex items-center gap-[0.3rem] text-[0.8rem] text-[var(--success)]">
                <Check size={14} />
                已保存
              </span>
            )}

            {testResult && (
              <span
                className={cn(
                  "flex items-center gap-[0.3rem] text-[0.8rem]",
                  testResult.success ? "text-[var(--success)]" : "text-[var(--danger)]"
                )}
              >
                {testResult.success ? <Check size={14} /> : <AlertCircle size={14} />}
                {testResult.message}
              </span>
            )}
          </div>

          {(() => {
            const activeCustom = (aiConfig.customProviders || []).find((c) => c.id === aiConfig.provider);
            if (!activeCustom) return null;
            return (
              <Button
                type="button"
                variant="outline"
                size="xs"
                pill
                onClick={async () => {
                  const ok = await confirmAction({
                    title: "删除自定义供应商",
                    message: `确定要删除「${activeCustom.name}」吗？其对应的 API Key 与缓存模型也将一并移除。`,
                    confirmLabel: "删除",
                    destructive: true,
                  });
                  if (ok) {
                    deleteCustomProvider(activeCustom.id);
                    toast.info(`已删除供应商「${activeCustom.name}」`);
                  }
                }}
                title="删除此自定义供应商"
                className="border-[color-mix(in_srgb,var(--danger)_40%,transparent)] text-[var(--danger)]"
              >
                <Trash2 size={13} />
                <span>删除供应商</span>
              </Button>
            );
          })()}
        </div>
        </>
        )}
      </CollapsibleSection>

      {/* Section 2: AI Prompt Templates Configuration */}
      <CollapsibleSection
        open={isPromptsExpanded}
        onOpenChange={setIsPromptsExpanded}
        className="mb-5 rounded-[var(--radius-btn,8px)] border border-border bg-card px-5 py-[1.15rem]"
        headerStyle={{
          flexWrap: "wrap",
          marginBottom: isPromptsExpanded ? "0.9rem" : 0,
        }}
        trigger={
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquareCode size={18} className="text-[var(--accent)]" />
            <h2 className="text-[0.95rem] font-semibold">AI 提示词模板</h2>
            {!isPromptsExpanded && (
              <span className="text-[0.75rem] text-muted-foreground">
                · {modifiedPromptCount > 0 ? `已自定义 ${modifiedPromptCount} / ${PROMPT_TEMPLATE_ITEMS.length} 项` : "全部默认"}
                {activeSavedProfile
                  ? ` · 配置：${activeSavedProfile.name}`
                  : activeBuiltinPreset
                    ? ` · ${activeBuiltinPreset.name}`
                    : ""}
              </span>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-[0.85rem]">
          {/* Prompt Profile Switcher Bar */}
          <div className="sr-inset flex flex-wrap items-center justify-between gap-[0.6rem] px-[0.85rem] py-[0.65rem]">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="whitespace-nowrap text-[0.75rem] font-semibold text-muted-foreground">
                提示词配置
              </span>
              <div className="min-w-[180px]" title={activeBuiltinPreset?.description}>
                <UnifiedSelect
                  ariaLabel="选择提示词配置"
                  value={activeProfileId}
                  onChange={handleApplyPromptProfile}
                  options={[
                    { value: "__default__", label: "系统默认（均衡稳健）" },
                    ...BUILTIN_PROMPT_PRESETS.map((p) => ({ value: p.id, label: p.name })),
                    ...promptProfiles.map((p) => ({ value: p.id, label: p.name })),
                  ]}
                />
              </div>
              {activeSavedProfile && (
                <>
                  <Button size="xs" variant="outline" pill onClick={handleUpdateActiveProfile}>
                    <Save size={12} />
                    <span>更新当前</span>
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    pill
                    onClick={handleDeleteActiveProfile}
                    title="删除当前配置"
                    className="text-[var(--danger)]"
                  >
                    <Trash2 size={12} />
                    <span>删除</span>
                  </Button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-[0.4rem]">
              {isSavingProfile ? (
                <>
                  <Input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSavePromptProfile();
                      } else if (e.key === "Escape") {
                        setIsSavingProfile(false);
                        setNewProfileName("");
                      }
                    }}
                    placeholder="配置名称…"
                    aria-label="新配置名称"
                    className="h-7 w-[140px] text-[0.76rem]"
                  />
                  <Button size="xs" variant="solid" pill onClick={handleSavePromptProfile}>
                    保存
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    pill
                    onClick={() => {
                      setIsSavingProfile(false);
                      setNewProfileName("");
                    }}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <Button size="xs" variant="outline" pill onClick={() => setIsSavingProfile(true)}>
                  <Plus size={12} />
                  <span>另存为配置</span>
                </Button>
              )}

              {modifiedPromptCount > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={async () => {
                    const ok = await confirmAction({
                      title: "全部恢复默认提示词",
                      message: `确定将已自定义的 ${modifiedPromptCount} 项系统提示词全部恢复为默认吗？`,
                      confirmLabel: "全部恢复",
                      destructive: true,
                    });
                    if (!ok) return;
                    resetAllAIPrompts();
                    setActiveProfileId("__default__");
                    toast.info("已恢复全部默认提示词");
                  }}
                >
                  <RotateCcw size={12} />
                  <span>全部恢复默认</span>
                </Button>
              )}
            </div>
          </div>

          {/* Compact 4-Template Tab Switcher */}
          <div className="flex flex-wrap gap-[0.4rem]" role="tablist" aria-label="选择要编辑的提示词模板">
            {PROMPT_TEMPLATE_ITEMS.map((item) => {
              const isSelected = item.key === activePromptItem.key;
              const isMod = modifiedPromptKeys.has(item.key);
              return (
                <Button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  size="xs"
                  pill
                  variant={isSelected ? "solid" : "outline"}
                  onClick={() => setActivePromptTab(item.key)}
                  className="gap-[0.35rem]"
                >
                  <span>{item.shortLabel}</span>
                  {isMod && (
                    <span
                      title="已自定义"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        isSelected ? "bg-current opacity-90" : "bg-[var(--accent)] opacity-100"
                      )}
                    />
                  )}
                </Button>
              );
            })}
          </div>

          {/* Focused Single-Template Editor */}
          <div className="sr-inset flex flex-col gap-[0.6rem] px-4 py-[0.85rem]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-[0.45rem]">
                  <span className="text-[0.85rem] font-semibold text-foreground">
                    {activePromptItem.title}
                  </span>
                  <Badge variant={activePromptModified ? "subtle" : "outline"} size="sm" className="text-[0.68rem]">
                    {activePromptModified ? "已自定义" : "默认"}
                  </Badge>
                  <span className="text-[0.7rem] text-muted-foreground tabular-nums">
                    {activePromptText.length} 字 · ~{estimateRoughTokens(activePromptText)} tok
                  </span>
                </div>
                <div className="mt-[0.2rem] text-[0.73rem] text-muted-foreground">
                  {activePromptItem.usage}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-[0.4rem]">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  disabled={!activePromptModified}
                  onClick={async () => {
                    const ok = await confirmAction({
                      title: "恢复默认提示词",
                      message: `确定将「${activePromptItem.shortLabel}」恢复为系统默认内容吗？`,
                      confirmLabel: "恢复默认",
                      destructive: true,
                    });
                    if (!ok) return;
                    resetAIPrompt(activePromptItem.key);
                    toast.info(`已恢复「${activePromptItem.shortLabel}」默认提示词`);
                  }}
                  title={activePromptModified ? "恢复为系统默认" : "当前已是默认内容"}
                >
                  <RotateCcw size={12} />
                  <span>恢复默认</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  onClick={() => setFullscreenPromptKey(activePromptItem.key)}
                  title="全屏编辑"
                >
                  <Maximize2 size={12} />
                  <span>全屏编辑</span>
                </Button>
              </div>
            </div>

            <DebouncedTextarea
              key={activePromptItem.key}
              aria-label={activePromptItem.title}
              rows={activePromptItem.rows}
              value={activePromptText}
              onCommit={(value) => setAIPrompt(activePromptItem.key, value)}
              placeholder={activePromptItem.placeholder}
              className="block resize-y bg-card px-[0.8rem] py-[0.65rem] font-mono text-[0.78rem] leading-[1.55]"
            />
          </div>
        </div>
      </CollapsibleSection>

      {/* Section 2: Global AI Call Limits & Guardrails */}
      <CollapsibleSection
        open={isCallLimitsExpanded}
        onOpenChange={setIsCallLimitsExpanded}
        className="mb-5 rounded-[var(--radius-btn,8px)] border border-border bg-card px-5 py-[1.15rem]"
        headerStyle={{
          flexWrap: "wrap",
          marginBottom: isCallLimitsExpanded ? "1rem" : 0,
        }}
        trigger={
          <div className="flex flex-wrap items-center gap-2">
            <SlidersHorizontal size={18} className="text-[var(--accent)]" />
            <h2 className="text-[0.95rem] font-semibold">调用参数与安全限流</h2>
            {!isCallLimitsExpanded && (() => {
              const callCfg = aiCallSettings || DEFAULT_AI_CALL_SETTINGS;
              const usage = getTodayAIUsage(aiUsageStats);
              const tokensToday = (usage.promptTokensToday || 0) + (usage.completionTokensToday || 0);
              const presetLabel =
                callCfg.preset === "eco"
                  ? "省流快速"
                  : callCfg.preset === "deep"
                    ? "深度架构"
                    : callCfg.preset === "custom"
                      ? "自定义"
                      : "均衡默认";
              return (
                <span className="text-[0.75rem] text-muted-foreground">
                  · {presetLabel} · 今日 {usage.callsToday} 次 · {Math.round(tokensToday / 1000).toLocaleString()}K Tokens
                </span>
              );
            })()}
          </div>
        }
      >
        <AICallLimitsPanel />
      </CollapsibleSection>

      {/* Section 2.5: AI Batch Tab Tagging (Option A) */}
      <Card.Root className="mb-5">
        <div className="mb-[0.85rem] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Tag size={18} className="text-[var(--accent)]" />
            <h2 className="text-[0.95rem] font-semibold">AI 标签页打标</h2>
            <Badge variant="outline" size="sm" className="text-[0.68rem]">
              逐页分批 · 词表约束
            </Badge>
          </div>

          <SwitchRow
            variant="inline"
            fontSize="0.8rem"
            label={taggingConfig.enabled ? "已开启" : "未开启"}
            checked={taggingConfig.enabled}
            onChange={(checked) => setAITaggingConfig({ enabled: checked })}
          />
        </div>

        <p className="mb-3 text-[0.76rem] leading-[1.5] text-muted-foreground">
          开启后，可在工作台、处理中心与设置页按批次让 AI 为每个标签页打上多维标签，并在工作台按标签筛选或按主标签一键建组。
        </p>

        {/* Quick-Start Tagging Bar */}
        <div className="mb-[0.9rem] flex flex-col gap-[0.55rem] rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.7rem]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-[0.45rem]">
              <Button
                type="button"
                size="xs"
                pill
                variant={settingsIsTagging ? "subtle" : "solid"}
                disabled={(!settingsIsTagging && !taggingConfig.enabled) || !taggingSnapshot || taggingAllTabs.length === 0}
                onClick={() =>
                  void handleSettingsRunBatchTagging(
                    !settingsIsTagging && settingsTaggedCount > 0 && settingsUntaggedCount > 0
                  )
                }
                title={!settingsIsTagging && !taggingConfig.enabled ? "请先在右上角开启 AI 标签页打标" : undefined}
              >
                {settingsIsTagging ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
                <span>
                  {settingsIsTagging
                    ? settingsTaggingTask.phase === "verify"
                      ? `复核中 ${settingsTagProgressText}（点击中止）`
                      : `打标中 ${settingsTagProgressText}（点击中止）`
                    : settingsTaggedCount > 0 && settingsUntaggedCount > 0
                      ? `增量补标 (${settingsUntaggedCount})`
                      : settingsTaggedCount > 0
                        ? `重新打标（已标 ${settingsTaggedCount} 页）`
                        : "快捷开始打标"}
                </span>
              </Button>

              {!settingsIsTagging && settingsTaggedCount > 0 && settingsUntaggedCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  pill
                  variant="outline"
                  disabled={!taggingConfig.enabled || !taggingSnapshot || taggingAllTabs.length === 0}
                  onClick={() => void handleSettingsRunBatchTagging(false)}
                >
                  全量重标
                </Button>
              )}

              {settingsTaggedCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  pill
                  variant="ghost"
                  disabled={settingsIsTagging}
                  onClick={handleClearSettingsAiTabTags}
                  className="text-muted-foreground"
                >
                  <Trash2 size={12} />
                  <span>清空打标</span>
                </Button>
              )}
            </div>

            <span className="text-[0.74rem] text-muted-foreground tabular-nums">
              {!taggingSnapshot
                ? "当前未加载快照"
                : settingsTaggedCount > 0
                  ? `已标 ${settingsTaggedCount} 页 · 未标 ${settingsUntaggedCount} 页`
                  : `待打标 ${settingsUntaggedCount} 页`}
            </span>
          </div>

          {settingsIsTagging && (
            <ProgressBar
              size="sm"
              value={settingsTagProgressPct}
              label={
                settingsTaggingTask.phase === "verify"
                  ? `自检复核中 (${settingsTaggingTask.verifyCandidatesCount || 0} 疑难页)`
                  : "批处理打标中"
              }
              valueText={settingsTagProgressText}
            />
          )}
        </div>

        <div
          className={cn(
            "flex flex-col gap-[0.85rem] transition-opacity duration-150",
            taggingConfig.enabled ? "opacity-100" : "opacity-[0.65]"
          )}
        >
          {/* Parameter Selects */}
          <div className="sr-cq">
            <div className="sr-grid-3" style={{ gap: "0.75rem" }}>
              <UnifiedSelect
              label="每批处理页数"
              stackVertical
              value={String(taggingConfig.batchSize)}
              onChange={(val) => setAITaggingConfig({ batchSize: Number(val) })}
              options={[40, 60, 80, 100, 120, 160, 200].map((n) => ({
                label: `${n} 页 / 批`,
                value: String(n),
              }))}
            />

            <UnifiedSelect
              label="每页最多标签数"
              stackVertical
              value={String(taggingConfig.maxTagsPerTab)}
              onChange={(val) => setAITaggingConfig({ maxTagsPerTab: Number(val) })}
              options={[
                { label: "1 个（仅主标签）", value: "1" },
                { label: "2 个（推荐）", value: "2" },
                { label: "3 个（多维标签）", value: "3" },
              ]}
            />

            <UnifiedSelect
              label="词表约束模式"
              stackVertical
              value={taggingConfig.strictVocabulary ? "strict" : "extendable"}
              onChange={(val) => setAITaggingConfig({ strictVocabulary: val === "strict" })}
              options={[
                { label: "严格锁定词表（防漂移）", value: "strict" },
                { label: "词表优先，允许补充新标签", value: "extendable" },
              ]}
            />
            </div>
          </div>

          {/* Toggles */}
          <div className="sr-cq">
            <div className="sr-grid-2" style={{ gap: "0.55rem" }}>
              <SwitchRow
              label="跳过置顶与浏览器内部页"
              checked={taggingConfig.skipPinnedAndExempt}
              onChange={(checked) => setAITaggingConfig({ skipPinnedAndExempt: checked })}
              fontSize="0.8rem"
            />

            <SwitchRow
              label="附带域名与路径辅助判断"
              checked={taggingConfig.includeUrls}
              onChange={(checked) => setAITaggingConfig({ includeUrls: checked })}
              fontSize="0.8rem"
            />

            <SwitchRow
              label="微簇双向协同（簇先验加速并校准打标）"
              checked={taggingConfig.clusterCoupling ?? true}
              onChange={(checked) => setAITaggingConfig({ clusterCoupling: checked })}
              fontSize="0.8rem"
            />

            <SwitchRow
              label="簇冲突自检复核（高token消耗）"
              checked={Boolean(taggingConfig.verifyLowConfidenceTags)}
              onChange={(checked) => setAITaggingConfig({ verifyLowConfidenceTags: checked })}
              fontSize="0.8rem"
            />
            </div>
          </div>

          {/* Fixed Tag Vocabulary Editor */}
          <div className="sr-inset flex flex-col gap-[0.6rem] px-[0.85rem] py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[0.78rem] font-semibold text-foreground">
                固定标签词表 ({taggingConfig.vocabulary.length})
              </span>
              <div className="flex flex-wrap items-center gap-[0.35rem]">
                <Button
                  type="button"
                  variant="subtle"
                  size="xs"
                  pill
                  disabled={isGeneratingVocab || !taggingSnapshot}
                  onClick={() => handleGenerateVocab()}
                  title={!taggingSnapshot ? "请先在工作台加载快照" : "基于当前快照微簇摘要用 AI 提炼 10~15 个主题标签"}
                  className="text-[0.72rem]"
                >
                  {isGeneratingVocab ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                  <span>{isGeneratingVocab ? "生成中..." : "AI 生成词表"}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => {
                    resetAITaggingConfig();
                    setAITaggingConfig({ enabled: taggingConfig.enabled });
                    setSuggestedVocab(null);
                    setSelectedSuggestedVocab([]);
                    toast.info("已恢复默认打标参数与词表");
                  }}
                  className="text-[0.72rem] text-muted-foreground"
                >
                  <RotateCcw size={11} />
                  <span>恢复默认</span>
                </Button>
              </div>
            </div>

            {suggestedVocab && suggestedVocab.length > 0 && (() => {
              const existingSet = new Set(taggingConfig.vocabulary);
              const newTags = suggestedVocab.filter((tag) => !existingSet.has(tag));
              const selectedSet = new Set(selectedSuggestedVocab);
              const selectedCount = selectedSuggestedVocab.length;
              return (
                <div className="flex flex-col gap-2 rounded-md border border-border bg-card px-3 py-[0.65rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-[0.45rem]">
                      <span className="text-[0.73rem] font-semibold text-accent-foreground">
                        AI 建议词表（已选 {selectedCount}/{suggestedVocab.length}）
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedSuggestedVocab(newTags)}
                        className="cursor-pointer border-none bg-transparent p-0 text-[0.69rem] text-muted-foreground"
                      >
                        全选新词
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedSuggestedVocab([])}
                        className="cursor-pointer border-none bg-transparent p-0 text-[0.69rem] text-muted-foreground"
                      >
                        清空
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-[0.35rem]">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        pill
                        disabled={isGeneratingVocab}
                        onClick={() =>
                          handleGenerateVocab([...taggingConfig.vocabulary, ...suggestedVocab])
                        }
                        className="min-h-0 px-[0.45rem] py-[0.16rem] text-[0.7rem] text-muted-foreground"
                      >
                        换一批
                      </Button>
                      <Button
                        type="button"
                        variant="solid"
                        size="xs"
                        pill
                        disabled={selectedCount === 0}
                        onClick={() => {
                          const merged = normalizeTagVocabulary([...taggingConfig.vocabulary, ...selectedSuggestedVocab]);
                          setAITaggingConfig({ vocabulary: merged });
                          setSuggestedVocab(null);
                          setSelectedSuggestedVocab([]);
                          toast.success(`已添加 ${selectedCount} 个标签，当前词表共 ${merged.length} 项`);
                        }}
                        className="min-h-0 px-[0.55rem] py-[0.16rem] text-[0.7rem]"
                      >
                        添加所选 ({selectedCount})
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        disabled={selectedCount === 0}
                        onClick={() => {
                          const next = normalizeTagVocabulary(selectedSuggestedVocab);
                          setAITaggingConfig({ vocabulary: next });
                          setSuggestedVocab(null);
                          setSelectedSuggestedVocab([]);
                          toast.success(`已替换为所选的 ${next.length} 个标签`);
                        }}
                        className="min-h-0 px-[0.55rem] py-[0.16rem] text-[0.7rem]"
                      >
                        替换为所选 ({selectedCount})
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        pill
                        onClick={() => {
                          setSuggestedVocab(null);
                          setSelectedSuggestedVocab([]);
                        }}
                        className="min-h-0 px-[0.45rem] py-[0.16rem] text-[0.7rem] text-muted-foreground"
                      >
                        取消
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-[0.35rem]">
                    {suggestedVocab.map((tag) => {
                      const alreadyExists = existingSet.has(tag);
                      const isSelected = selectedSet.has(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() =>
                            setSelectedSuggestedVocab((prev) =>
                              prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
                            )
                          }
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-[0.28rem] rounded-full border px-[0.55rem] py-[0.2rem] text-[0.72rem]",
                            isSelected
                              ? "border-[var(--accent)] bg-accent font-semibold text-accent-foreground"
                              : "border-[var(--border-subtle)] bg-muted font-normal text-muted-foreground",
                            alreadyExists && !isSelected && "opacity-[0.65]"
                          )}
                        >
                          <span>{isSelected ? "✓" : "+"} #{tag}</span>
                          {alreadyExists && (
                            <span className="text-[0.62rem] opacity-80">已有</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div className="flex flex-wrap gap-[0.35rem]">
              {taggingConfig.vocabulary.map((tag) => {
                const isStatus = statusTagSet.has(tag);
                return (
                  <Badge
                    key={tag}
                    variant="outline"
                    size="sm"
                    className="inline-flex items-center gap-[0.3rem] bg-card px-[0.55rem] py-[0.2rem] text-[0.74rem] text-foreground"
                  >
                    <span>#{tag}</span>
                    {isStatus && (
                      <span className="text-[0.64rem] text-muted-foreground">
                        状态
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`删除标签 ${tag}`}
                      onClick={() =>
                        setAITaggingConfig({
                          vocabulary: taggingConfig.vocabulary.filter((t) => t !== tag),
                        })
                      }
                      className="min-h-0 p-0 text-muted-foreground"
                    >
                      <X size={11} aria-hidden="true" />
                    </Button>
                  </Badge>
                );
              })}
            </div>

            <div className="flex gap-[0.45rem]">
              <Input
                type="text"
                size="sm"
                aria-label="添加主题标签"
                value={newVocabInput}
                onChange={(e) => setNewVocabInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newVocabInput.trim()) {
                    e.preventDefault();
                    const merged = normalizeTagVocabulary([...taggingConfig.vocabulary, newVocabInput]);
                    setAITaggingConfig({ vocabulary: merged });
                    setNewVocabInput("");
                  }
                }}
                placeholder="输入新标签（支持逗号分隔批量添加）..."
                className="flex-1 bg-card text-[0.78rem]"
              />
              <Button
                type="button"
                variant="outline"
                size="xs"
                pill
                disabled={!newVocabInput.trim()}
                onClick={() => {
                  const merged = normalizeTagVocabulary([...taggingConfig.vocabulary, newVocabInput]);
                  setAITaggingConfig({ vocabulary: merged });
                  setNewVocabInput("");
                }}
              >
                <Plus size={12} />
                <span>添加</span>
              </Button>
            </div>

            <div className="mt-[0.15rem] flex flex-col gap-[0.45rem] border-t border-[var(--border-subtle)] pt-[0.55rem]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.74rem] font-semibold text-foreground">
                  状态标签过滤 ({statusTagList.length})
                </span>
                <span className="text-[0.68rem] text-muted-foreground">
                  仅用于工作台筛选，不参与 AI 架构师主题聚类
                </span>
              </div>

              <div className="flex flex-wrap gap-[0.35rem]">
                {statusTagList.map((tag) => (
                  <Badge
                    key={tag}
                    variant="subtle"
                    size="sm"
                    className="inline-flex items-center gap-[0.3rem] px-2 py-[0.18rem] text-[0.72rem]"
                  >
                    <span>#{tag}</span>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`移除状态标签 ${tag}`}
                      onClick={() =>
                        setAITaggingConfig({
                          statusTags: statusTagList.filter((t) => t !== tag),
                        })
                      }
                      className="min-h-0 p-0 text-muted-foreground"
                    >
                      <X size={11} aria-hidden="true" />
                    </Button>
                  </Badge>
                ))}
              </div>

              <div className="flex gap-[0.45rem]">
                <Input
                  type="text"
                  size="sm"
                  aria-label="添加状态标签"
                  value={newStatusTagInput}
                  onChange={(e) => setNewStatusTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newStatusTagInput.trim()) {
                      e.preventDefault();
                      const merged = normalizeTagVocabulary([...statusTagList, newStatusTagInput]);
                      setAITaggingConfig({ statusTags: merged });
                      setNewStatusTagInput("");
                    }
                  }}
                  placeholder="添加需要架构师忽略的状态词（如：稍后阅读）..."
                  className="flex-1 bg-card text-[0.76rem]"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  disabled={!newStatusTagInput.trim()}
                  onClick={() => {
                    const merged = normalizeTagVocabulary([...statusTagList, newStatusTagInput]);
                    setAITaggingConfig({ statusTags: merged });
                    setNewStatusTagInput("");
                  }}
                >
                  <Plus size={12} />
                  <span>添加</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </Card.Root>

      {/* Section 3: General & Interaction Preferences */}
      <Card.Root className="mb-5">
        <div className="mb-[0.9rem] flex items-center gap-2">
          <Sliders size={18} className="text-[var(--accent)]" />
          <h2 className="text-[0.95rem] font-semibold">整理偏好</h2>
        </div>

        <div className="sr-cq">
          <div className="sr-grid-balanced" style={{ gap: "0.55rem" }}>
            {[
            {
              label: "级联勾选子标签",
              description: "选中父节点时自动勾选其下所有子标签",
              checked: cascadeSelectChildren,
              onChange: (checked: boolean) => setCascadeSelectChildren(checked),
            },
            {
              label: "保持子树完整性",
              description: "规则或 AI 整理时尽量保持父子结构不被拆散",
              checked: preserveSubtrees,
              onChange: (checked: boolean) => setPreserveSubtrees(checked),
            },
            {
              label: "既有组视为整体",
              description: "将浏览器原生的标签组作为整体参与迁移",
              checked: rulesSettings.treatExistingGroupsAsUnit,
              onChange: (checked: boolean) => setRulesSettings({ treatExistingGroupsAsUnit: checked }),
            },
            {
              label: "豁免固定标签",
              description: "自动跳过已固定的标签页，不参与移动或分组",
              checked: exemptPinned,
              onChange: (checked: boolean) => setExemptPinned(checked),
            },
            {
              label: "豁免浏览器内部页",
              description: "自动跳过 about:、moz-extension: 等内部页面",
              checked: exemptInternalPages,
              onChange: (checked: boolean) => setExemptInternalPages(checked),
            },
            {
              label: "导出时重置快照 ID",
              description: "导出的 JSON 生成全新快照标识符",
              checked: uiSettings?.resetSnapshotIdOnExport || false,
              onChange: (checked: boolean) => setUISettings({ resetSnapshotIdOnExport: checked }),
            },
            {
              label: "导出时更新快照时间",
              description: "导出的 JSON 写入当前导出时间戳",
              checked: uiSettings?.resetSnapshotTimeOnExport || false,
              onChange: (checked: boolean) => setUISettings({ resetSnapshotTimeOnExport: checked }),
            },
            {
              label: "整理后自动清理空分组",
              description: "去重、规则与 AI 整理后自动移除已无子标签的空折叠组",
              checked: uiSettings?.autoCleanEmptyGroups || false,
              onChange: (checked: boolean) => setUISettings({ autoCleanEmptyGroups: checked }),
            },
          ].map((item) => (
            <SwitchRow
              key={item.label}
              label={item.label}
              description={item.description}
              checked={item.checked}
              onChange={item.onChange}
            />
          ))}
          </div>

          <div className="mt-[0.85rem] flex flex-col gap-[0.65rem]">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-muted px-[0.85rem] py-3">
              <div className="flex flex-col gap-[0.18rem]">
                <span className="text-[0.82rem] font-semibold text-foreground">
                  去重保留策略
                </span>
                <span className="text-[0.72rem] text-muted-foreground">
                  清理重复 URL 时优先保留哪一个副本
                </span>
              </div>
              <SegmentGroup
                size="sm"
                value={uiSettings?.dedupKeepStrategy || "first"}
                onChange={(val) => setUISettings({ dedupKeepStrategy: val as DedupKeepStrategy })}
                options={[
                  { value: "first", label: "保留最先" },
                  { value: "last", label: "保留最后" },
                  { value: "deepest", label: "优先已归类" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-[0.55rem] rounded-md border border-[var(--border-subtle)] bg-muted px-[0.85rem] py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.82rem] font-semibold text-foreground">
                  自定义豁免域名 / 前缀 ({exemptPatternList.length})
                </span>
                <span className="text-[0.71rem] text-muted-foreground">
                  命中后在工作台、规则、去重与 AI 流程中统一跳过
                </span>
              </div>

              {exemptPatternList.length > 0 && (
                <div className="flex flex-wrap gap-[0.35rem]">
                  {exemptPatternList.map((pattern) => (
                    <Badge
                      key={pattern}
                      variant="outline"
                      size="sm"
                      className="inline-flex items-center gap-[0.3rem] bg-card px-[0.55rem] py-[0.2rem] text-[0.74rem] text-foreground"
                    >
                      <span>{pattern}</span>
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={`删除豁免规则 ${pattern}`}
                        onClick={() =>
                          setUISettings({
                            customExemptPatterns: exemptPatternList.filter((p) => p !== pattern),
                          })
                        }
                        className="min-h-0 p-0 text-muted-foreground"
                      >
                        <X size={11} aria-hidden="true" />
                      </Button>
                    </Badge>
                  ))}
                </div>
              )}

              <div className="flex gap-[0.45rem]">
                <Input
                  type="text"
                  size="sm"
                  aria-label="添加自定义豁免域名或前缀"
                  value={newExemptInput}
                  onChange={(e) => setNewExemptInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newExemptInput.trim()) {
                      e.preventDefault();
                      const merged = parseCustomExemptPatterns([...exemptPatternList, newExemptInput].join(","));
                      setUISettings({ customExemptPatterns: merged });
                      setNewExemptInput("");
                    }
                  }}
                  placeholder="输入域名或前缀（如 localhost、192.168.、github.com/my-org，支持逗号批量添加）..."
                  className="flex-1 bg-card text-[0.78rem]"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  pill
                  disabled={!newExemptInput.trim()}
                  onClick={() => {
                    const merged = parseCustomExemptPatterns([...exemptPatternList, newExemptInput].join(","));
                    setUISettings({ customExemptPatterns: merged });
                    setNewExemptInput("");
                  }}
                >
                  <Plus size={12} />
                  <span>添加</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </Card.Root>

      {/* Section 4: Local Storage & Cache Persistence */}
      <Card.Root padding="1rem 1.25rem" className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[0.95rem] font-semibold">本地缓存</h2>
            {fileName && (
              <Badge
                variant="subtle"
                size="sm"
                className="border-[var(--success-border,rgba(16,185,129,0.25))] bg-[var(--success-subtle,rgba(16,185,129,0.12))] text-[0.72rem] font-medium text-[var(--success)]"
              >
                {fileName}
              </Badge>
            )}
          </div>

          <Button
            onClick={handleClearCache}
            variant="outline"
            size="xs"
            className="border-[var(--danger-border)] text-[var(--danger)]"
            title="清除快照与本地缓存"
          >
            <Trash2 size={13} />
            <span>清除缓存</span>
          </Button>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <p className="m-0 text-[0.72rem] leading-[1.5] text-muted-foreground">
            快照、AI 标签、AI 对话与撤销记录以明文保存在本机浏览器（IndexedDB / localStorage），不会上传服务器；规则助手对话保存在 localStorage。可改为仅本次会话保存或设置自动过期。
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <UnifiedSelect
              label="持久化方式"
              ariaLabel="快照与 AI 对话持久化方式"
              value={dataPersistence.mode}
              onChange={(val) => updateDataPersistence({ mode: val as DataPersistenceMode })}
              options={[
                { value: "persistent", label: "持久保存（IndexedDB）" },
                { value: "session-only", label: "仅本次会话（关闭浏览器即清除）" },
              ]}
              stackVertical
            />
            <UnifiedSelect
              label="自动过期"
              ariaLabel="快照自动过期时间"
              value={String(dataPersistence.retentionDays)}
              onChange={(val) => updateDataPersistence({ retentionDays: Number(val) })}
              options={[
                { value: "0", label: "永不自动清除" },
                { value: "1", label: "1 天后" },
                { value: "7", label: "7 天后" },
                { value: "30", label: "30 天后" },
              ]}
              stackVertical
              disabled={dataPersistence.mode === "session-only"}
            />
          </div>
        </div>
      </Card.Root>

      {/* Section 5: Backup & Restore */}
      <Card.Root padding="1rem 1.25rem">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-[0.2rem]">
            <h2 className="m-0 text-[0.95rem] font-semibold">配置备份</h2>
            <span className="text-[0.72rem] text-muted-foreground">
              上次配置备份：{uiSettings.lastConfigBackupAt ? formatDisplayTime(uiSettings.lastConfigBackupAt, uiSettings.timeDisplayFormat) : "尚未备份"}
              {" · "}
              上次凭据备份：{uiSettings.lastCredentialBackupAt ? formatDisplayTime(uiSettings.lastCredentialBackupAt, uiSettings.timeDisplayFormat) : "尚未备份"}
              {uiSettings.lastSnapshotDataBackupAt ? ` · 快照数据包：${formatDisplayTime(uiSettings.lastSnapshotDataBackupAt, uiSettings.timeDisplayFormat)}` : ""}
            </span>
          </div>

          <div className="flex flex-wrap gap-[0.6rem]">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => importInputRef.current?.click()}
              aria-label="导入配置或规则"
              title="支持导入配置备份（snapripper-config）或规则备份（snapripper-rules / 旧版规则文件）"
            >
              <Upload size={13} aria-hidden="true" />
              <span>导入配置 / 规则</span>
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json"
              onChange={handleImportAll}
              className="hidden"
              aria-hidden="true"
              tabIndex={-1}
            />

            <Button
              onClick={handleExportAll}
              variant="outline"
              size="xs"
              aria-label="导出配置"
              title="选择配置分区导出（默认排除 API 密钥与运行时数据）"
            >
              <Download size={13} />
              <span>导出配置</span>
            </Button>

            <Button
              onClick={() => setCredentialModalOpen(true)}
              variant="outline"
              size="xs"
              aria-label="凭据备份"
              title="加密导出 / 导入 API 密钥（需要设置密码，普通配置备份不包含密钥）"
            >
              <KeyRound size={13} />
              <span>凭据备份</span>
            </Button>
          </div>
        </div>
      </Card.Root>

      <AddProviderModal isOpen={addProviderOpen} onClose={() => setAddProviderOpen(false)} />
      <ConfigExportModal isOpen={exportModalOpen} onClose={() => setExportModalOpen(false)} />
      <CredentialBackupModal
        isOpen={credentialModalOpen}
        onClose={() => setCredentialModalOpen(false)}
      />
      {importModalSource && (
        <ConfigImportModal
          isOpen
          source={importModalSource}
          onClose={() => setImportModalSource(null)}
        />
      )}

      <Dialog.Root
        open={Boolean(activeFullscreenPrompt)}
        onOpenChange={(open) => !open && setFullscreenPromptKey(null)}
      >
        <Dialog.Backdrop style={{ zIndex: 130 }} />
        <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 140, padding: "0.75rem" }}>
          <Dialog.Content
            className="h-full w-full max-w-none max-h-none"
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            {activeFullscreenPrompt && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
                  <div className="flex min-w-0 items-center gap-[0.6rem]">
                    <MessageSquareCode size={16} className="shrink-0 text-[var(--accent)]" />
                    <Dialog.Title className="text-[0.95rem] font-semibold">
                      {activeFullscreenPrompt.title}
                    </Dialog.Title>
                    <Badge variant="outline" size="sm" className="whitespace-nowrap text-[0.72rem]">
                      {activeFullscreenValue ? activeFullscreenValue.split("\n").length : 0} 行 · {activeFullscreenValue.length} 字符
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => resetAIPrompt(activeFullscreenPrompt.key)}
                      title="恢复默认"
                    >
                      <RotateCcw size={12} />
                      <span>恢复默认</span>
                    </Button>

                    <Button
                      type="button"
                      variant="solid"
                      size="xs"
                      pill
                      onClick={() => setFullscreenPromptKey(null)}
                      title="退出全屏 (Esc)"
                    >
                      <Minimize2 size={12} />
                      <span>退出全屏</span>
                    </Button>

                    <Dialog.CloseTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        pill
                        onClick={() => setFullscreenPromptKey(null)}
                        className="p-1"
                        title="关闭"
                      >
                        <X size={15} aria-hidden="true" />
                      </Button>
                    </Dialog.CloseTrigger>
                  </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col bg-muted p-4 shadow-[var(--shadow-inset)]">
                  <DebouncedTextarea
                    key={activeFullscreenPrompt.key}
                    autoFocus
                    aria-label={`编辑${activeFullscreenPrompt.title}`}
                    value={activeFullscreenValue}
                    onCommit={(value) => setAIPrompt(activeFullscreenPrompt.key, value)}
                    placeholder={activeFullscreenPrompt.placeholder}
                    className="h-full w-full flex-1 resize-none rounded-[var(--radius-btn,8px)] border border-[var(--border-subtle)] bg-card px-4 py-[0.9rem] font-mono text-[0.84rem] leading-[1.6] text-foreground"
                  />
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
        </div>
      </div>
    </div>
  );
}
