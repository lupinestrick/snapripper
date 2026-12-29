"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useConfigStore,
  DEFAULT_AI_DROPDOWN_SETTINGS,
  DEFAULT_UI_SETTINGS,
  AIChatHistoryLayout,
} from "@/store/useConfigStore";
import { DebouncedInput, useDebouncedDraft } from "@/components/ui/debounced-field";
import { AIProtocolType, CategorySkeletonPreset, ClusterCompressionReport, ClusterGranularity } from "@/types/ai";
import type { SideberyTab } from "@/types/sidebery";
import {
  getAPIKeySlot,
  fetchAvailableModels,
  testAIConnection,
  getOrderedModelsForSlot,
  getProviderMeta,
  isActiveModel,
} from "@/services/aiService";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { shouldSubmitOnEnter } from "@/utils/imeSubmit";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { resolveSnapshotLoadStats } from "@/services/aiArchitectPageLogic";
import { buildArchitectTagSignals } from "@/services/aiArchitectTagAdapter";
import { architectFlowModePatch, resolveArchitectFlowMode } from "@/constants/architectFlow";
import {
  formatSkeletonDraftText,
  importSkeletonFromSnapshot,
  nextSkeletonPresetName,
  parseSkeletonDraftText,
  resolveSkeletonDraftText,
} from "@/services/aiArchitectIntentAdapter";
import { buildContextPackFromSettings } from "@/services/architectContextPack";
import { ContextPackModal } from "./ContextPackModal";
import { AddProviderForm } from "./AddProviderModal";
import { AICallLimitsPanel } from "./AICallLimitsPanel";
import { Dialog } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { UnifiedTabs } from "@/components/ui/tabs";
import { SegmentGroup } from "@/components/ui/segment-group";
import { cn } from "@/lib/utils";
import {
  X,
  SlidersHorizontal,
  Pin,
  RefreshCw,
  Loader2,
  Check,
  AlertCircle,
  Plus,
  Trash2,
  ChevronDownSquare,
  LayoutList,
  PanelTop,
  ArrowLeft,
} from "lucide-react";

export type AIModelSettingsTab = "dropdown" | "api" | "architect" | "limits";

interface AIModelSettingsHopupProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AIModelSettingsTab;
  granularity: ClusterGranularity;
  isCustomClusterPolicy?: boolean;
  onGranularityChange: (granularity: ClusterGranularity) => void;
  onOpenClusterSettings?: () => void;
  clusterReport?: ClusterCompressionReport;
  allTabs?: SideberyTab[];
}

const GRANULARITY_OPTIONS = [
  { value: "coarse", label: "粗略" },
  { value: "balanced", label: "均衡" },
  { value: "fine", label: "细致" },
] as const;

const CATEGORY_BUDGET_OPTIONS = [
  { value: "auto" as const, label: "自动平衡" },
  { value: "compact" as const, label: "精简大类 (4~6)" },
  { value: "detailed" as const, label: "细致拆分 (7~12)" },
];

export function AIModelSettingsHopup({ isOpen, ...props }: AIModelSettingsHopupProps) {
  if (!isOpen) return null;
  return <AIModelSettingsHopupContent isOpen={isOpen} {...props} />;
}

function AIModelSettingsHopupContent({ isOpen, onClose, initialTab = "dropdown", granularity, isCustomClusterPolicy, onGranularityChange, onOpenClusterSettings, clusterReport, allTabs }: AIModelSettingsHopupProps) {
  const {
    aiConfig,
    setAIConfig,
    aiDropdownSettings,
    setAIDropdownSettings,
    uiSettings,
    setUISettings,
    aiTaggingConfig,
    rulesSettings,
    setRulesSettings,
    togglePinnedModel,
    selectAIModel,
    switchAIProvider,
    updateCustomProvider,
    deleteCustomProvider,
    exemptPinned,
    exemptInternalPages,
  } = useConfigStore(
    useShallow((state) => ({
      aiConfig: state.aiConfig,
      setAIConfig: state.setAIConfig,
      aiDropdownSettings: state.aiDropdownSettings,
      setAIDropdownSettings: state.setAIDropdownSettings,
      uiSettings: state.uiSettings,
      setUISettings: state.setUISettings,
      aiTaggingConfig: state.aiTaggingConfig,
      rulesSettings: state.rulesSettings,
      setRulesSettings: state.setRulesSettings,
      togglePinnedModel: state.togglePinnedModel,
      selectAIModel: state.selectAIModel,
      switchAIProvider: state.switchAIProvider,
      updateCustomProvider: state.updateCustomProvider,
      deleteCustomProvider: state.deleteCustomProvider,
      exemptPinned: state.exemptPinned,
      exemptInternalPages: state.exemptInternalPages,
    }))
  );
  const createGroupTabs = rulesSettings.createGroupTabs ?? true;

  const rawSnapshot = useSnapshotStore((s) => s.rawSnapshot);
  const rootNodes = useSnapshotStore((s) => s.rootNodes);
  const aiTabTags = useSnapshotStore((s) => s.aiTabTags);
  const [activeTab, setActiveTab] = useState<AIModelSettingsTab>(initialTab);
  const [onlyConfiguredProviders, setOnlyConfiguredProviders] = useState(false);

  const tagSignals = useMemo(() => {
    if (!isOpen || !rawSnapshot) {
      return { taggedTabCount: 0, rawTaggedTabCount: 0, filteredStatusTagCount: 0 };
    }
    const tabs = allTabs ?? flattenTabTree(rootNodes);
    return buildArchitectTagSignals(tabs, aiTabTags, aiTaggingConfig, { enabled: true });
  }, [isOpen, rawSnapshot, rootNodes, aiTabTags, aiTaggingConfig, allTabs]);
  const taggedCount = tagSignals.taggedTabCount;
  const snapshotLoadStats = useMemo(() => {
    if (!isOpen || activeTab !== "limits" || !rawSnapshot) return null;
    return resolveSnapshotLoadStats({
      clusterReport,
      allTabs: allTabs ?? flattenTabTree(rootNodes),
      rawSnapshot,
      granularity,
      eligibility: { exemptPinned, exemptInternalPages },
    });
  }, [isOpen, activeTab, rawSnapshot, rootNodes, granularity, clusterReport, allTabs, exemptPinned, exemptInternalPages]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setAddProviderOpen(false);
    }
  }, [isOpen, initialTab]);
  const [customPinInput, setCustomPinInput] = useState("");
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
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
  const [addProviderOpen, setAddProviderOpen] = useState(false);
  const [isSearchingApiModels, setIsSearchingApiModels] = useState(false);
  const [contextModalMode, setContextModalMode] = useState<"export" | "import" | null>(null);

  const skeletonPresets = uiSettings?.aiArchitectSkeletonPresets || [];
  const activeSkeletonId = uiSettings?.aiArchitectActiveSkeletonId || "";
  const activeSkeletonPreset = skeletonPresets.find((p) => p.id === activeSkeletonId) || null;
  const persistedSkeletonDraftText = resolveSkeletonDraftText(
    uiSettings?.aiArchitectSkeletonDraft,
    activeSkeletonPreset
  );
  const {
    draft: skeletonDraftText,
    setDraft: setSkeletonDraftText,
    flush: flushSkeletonDraft,
    reset: resetSkeletonDraft,
  } = useDebouncedDraft<string>({
    value: persistedSkeletonDraftText,
    onCommit: (text) => {
      // Manual edits detach the draft from the selected preset (it becomes a custom skeleton).
      setUISettings({ aiArchitectSkeletonDraft: text, aiArchitectActiveSkeletonId: "" });
    },
  });
  useEffect(() => {
    if (!isOpen) flushSkeletonDraft();
  }, [isOpen, flushSkeletonDraft]);

  if (!isOpen) return null;

  const skeletonCategories =
    uiSettings?.aiArchitectSkeletonDraft === undefined && activeSkeletonPreset
      ? activeSkeletonPreset.categories
      : parseSkeletonDraftText(skeletonDraftText);

  const handleSkeletonDraftChange = (text: string) => {
    setSkeletonDraftText(text);
  };
  const handleSkeletonPresetSelect = (id: string) => {
    if (!id) {
      // Materialize the preset-backed text so switching to 自定义骨架 keeps it.
      const text = skeletonDraftText;
      resetSkeletonDraft(text);
      setUISettings({
        aiArchitectActiveSkeletonId: "",
        aiArchitectSkeletonDraft: text,
      });
      return;
    }
    const preset = skeletonPresets.find((p) => p.id === id);
    if (!preset) return;
    const text = formatSkeletonDraftText(preset.categories);
    resetSkeletonDraft(text);
    setUISettings({
      aiArchitectActiveSkeletonId: preset.id,
      aiArchitectSkeletonDraft: text,
    });
  };
  const handleSkeletonSavePreset = () => {
    if (skeletonCategories.length === 0) return;
    const presetName = nextSkeletonPresetName(skeletonPresets);
    const newPreset: CategorySkeletonPreset = {
      id: `skel_${Date.now()}`,
      name: presetName,
      categories: skeletonCategories,
    };
    resetSkeletonDraft();
    setUISettings({
      aiArchitectSkeletonPresets: [...skeletonPresets, newPreset],
      aiArchitectActiveSkeletonId: newPreset.id,
      aiArchitectSkeletonDraft: skeletonDraftText,
    });
    toast.success(`已保存预设「${presetName}」`);
  };
  const handleSkeletonDeletePreset = () => {
    if (!activeSkeletonPreset) return;
    resetSkeletonDraft();
    setUISettings({
      aiArchitectSkeletonPresets: skeletonPresets.filter((p) => p.id !== activeSkeletonPreset.id),
      aiArchitectActiveSkeletonId: "",
      // Materialize the preset text so the skeleton survives as a custom draft.
      aiArchitectSkeletonDraft: skeletonDraftText,
    });
  };
  const handleSkeletonImport = () => {
    const imported = importSkeletonFromSnapshot(flattenTabTree(rootNodes), rawSnapshot?.panels);
    if (imported.length === 0) {
      toast.info("当前快照暂无非主面板或顶级分组可导入");
      return;
    }
    const text = formatSkeletonDraftText(imported);
    resetSkeletonDraft(text);
    setUISettings({
      aiArchitectSkeletonDraft: text,
      aiArchitectActiveSkeletonId: "",
    });
  };
  const handleSkeletonClear = () => {
    resetSkeletonDraft("");
    setUISettings({ aiArchitectSkeletonDraft: "", aiArchitectActiveSkeletonId: "" });
  };

  const allProviderIds = (aiConfig.customProviders || []).map((c) => c.id);
  const dropdownCfg = aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS;
  const visibleProviders = dropdownCfg.visibleProviders?.length
    ? dropdownCfg.visibleProviders.filter((id) => allProviderIds.includes(id))
    : allProviderIds;

  const slot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
  const isProviderConfigured = (pKey: string) => {
    if (pKey === "ollama") return true;
    const meta = getProviderMeta(aiConfig, pKey);
    const pSlot = getAPIKeySlot(pKey, meta.type);
    return Boolean(
      aiConfig.apiKeys?.[pSlot]?.trim() ||
        (aiConfig.provider === pKey && aiConfig.apiKey?.trim())
    );
  };
  const activeCustom = (aiConfig.customProviders || []).find((c) => c.id === aiConfig.provider);
  const pinnedList = aiConfig.pinnedModels?.[slot] || [];
  const pinnedSet = new Set(pinnedList);
  const orderedModels = getOrderedModelsForSlot(aiConfig);
  const isDrawerStyle = (uiSettings?.dialogStyleMode ?? "drawer") !== "classic";

  const apiSearchQuery = isSearchingApiModels ? (aiConfig.model || "").trim().toLowerCase() : "";
  const apiFilteredModels = apiSearchQuery
    ? orderedModels.filter((m) => m.toLowerCase().includes(apiSearchQuery))
    : orderedModels;

  const handleToggleVisibleProvider = (pKey: string) => {
    const exists = visibleProviders.includes(pKey);
    if (exists && visibleProviders.length <= 1) return;
    const next = exists
      ? visibleProviders.filter((k) => k !== pKey)
      : [...visibleProviders, pKey];
    setAIDropdownSettings({ visibleProviders: next });
  };

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setFetchStatus(null);
    try {
      const currentAIConfig = useConfigStore.getState().aiConfig;
      const currentSlot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
      const models = await fetchAvailableModels(currentAIConfig);
      setAIConfig({
        cachedModels: {
          ...(currentAIConfig.cachedModels || {}),
          [currentSlot]: models,
        },
      });
      setFetchStatus({ success: true, message: `已获取 ${models.length} 个模型` });
    } catch (err: any) {
      setFetchStatus({ success: false, message: err.message || "获取失败" });
    } finally {
      setIsFetchingModels(false);
    }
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

  const handleAddCustomPin = () => {
    const val = customPinInput.trim();
    if (!val) return;
    if (!pinnedSet.has(val)) {
      togglePinnedModel(slot, val);
    }
    setCustomPinInput("");
  };

  return (
    <>
      <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <Dialog.Backdrop style={{ zIndex: 110 }} />
        <Dialog.Positioner style={{ zIndex: 120 }}>
          <Dialog.Content
            style={{
              maxWidth: "560px",
              width: "94vw",
              maxHeight: "86vh",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 20px 40px rgba(0,0,0,0.45)",
            }}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.2rem] py-[0.8rem]">
              <div className="flex items-center gap-2">
                {addProviderOpen ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setAddProviderOpen(false)}
                      className="px-1.5 py-1"
                      title="返回模型设置"
                    >
                      <ArrowLeft size={14} />
                    </Button>
                    <Plus size={15} className="text-[var(--accent)]" />
                    <Dialog.Title className="text-[0.94rem] font-semibold">
                      添加自定义供应商
                    </Dialog.Title>
                  </>
                ) : (
                  <>
                    <SlidersHorizontal size={15} className="text-[var(--accent)]" />
                    <Dialog.Title className="text-[0.94rem] font-semibold">
                      AI 架构师与模型设置
                    </Dialog.Title>
                  </>
                )}
              </div>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1">
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            {addProviderOpen ? (
              <AddProviderForm
                isActive={isOpen && addProviderOpen}
                onCancel={() => setAddProviderOpen(false)}
                onSuccess={() => {
                  setAddProviderOpen(false);
                  setActiveTab("api");
                  setTestResult(null);
                  setFetchStatus(null);
                  setIsSearchingApiModels(false);
                }}
              />
            ) : (
              <>
                {/* Underline Tab Switcher */}
                <UnifiedTabs
                  value={activeTab}
                  onChange={setActiveTab}
                  size="sm"
                  listStyle={{ padding: "0 1.2rem" }}
                  items={[
                    { value: "dropdown", label: "下拉菜单与置顶模型" },
                    { value: "api", label: "模型 API 设置" },
                    { value: "architect", label: "架构师策略与布局" },
                    { value: "limits", label: "调用参数与限制" },
                  ]}
                />

            {/* Body */}
            <div
              key={activeTab}
              className="sr-tab-panel-in flex min-h-0 flex-1 flex-col gap-[1.1rem] overflow-y-auto px-[1.2rem] py-[1.1rem]"
            >
              {activeTab === "dropdown" ? (
                <>
                  {/* 1. Visible Providers */}
                  <div>
                    <div className="mb-[0.45rem] flex items-center justify-between gap-2">
                      <span className="text-[0.78rem] font-semibold">下拉菜单显示的供应商</span>
                      <button
                        type="button"
                        onClick={() => setOnlyConfiguredProviders((prev) => !prev)}
                        className={cn(
                          "cursor-pointer rounded-full border px-2 py-0.5 text-[0.7rem]",
                          onlyConfiguredProviders
                            ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-muted-foreground"
                        )}
                      >
                        仅看已配置
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-[0.35rem]">
                      {allProviderIds
                        .filter((pKey) => !onlyConfiguredProviders || isProviderConfigured(pKey))
                        .map((pKey) => {
                          const active = visibleProviders.includes(pKey);
                          const configured = isProviderConfigured(pKey);
                          const meta = getProviderMeta(aiConfig, pKey);
                          return (
                            <button
                              key={pKey}
                              type="button"
                              onClick={() => handleToggleVisibleProvider(pKey)}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-[0.3rem] rounded-full border px-[0.7rem] py-[0.3rem] text-[0.74rem]",
                                active
                                  ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-muted-foreground"
                              )}
                            >
                              <Check size={11} className={active ? "opacity-100" : "opacity-25"} />
                              <span>{meta.name}</span>
                              {configured && (
                                <span
                                  aria-label="已配置"
                                  className="h-1.5 w-1.5 rounded-full bg-[var(--success)]"
                                />
                              )}
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  {/* 2. Pinned Models Management */}
                  <div
                    className={cn(
                      "border-t border-[var(--border-subtle)] pt-[0.95rem]",
                      isDrawerStyle && "flex min-h-0 flex-1 flex-col"
                    )}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-[0.55rem]">
                        <span className="shrink-0 text-[0.78rem] font-semibold">
                          置顶模型
                        </span>
                        <UnifiedSelect
                          value={aiConfig.provider}
                          controlWidth="170px"
                          onChange={(val) => {
                            switchAIProvider(val);
                            setFetchStatus(null);
                          }}
                          options={allProviderIds
                            .filter((pKey) => !onlyConfiguredProviders || isProviderConfigured(pKey) || pKey === aiConfig.provider)
                            .map((pKey) => {
                              const meta = getProviderMeta(aiConfig, pKey);
                              return {
                                value: pKey,
                                label: meta.name,
                              };
                            })}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        onClick={handleFetchModels}
                        disabled={isFetchingModels}
                        className="text-[0.7rem]"
                      >
                        {isFetchingModels ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <RefreshCw size={11} />
                        )}
                        <span>拉取模型</span>
                      </Button>
                    </div>

                    {fetchStatus && (
                      <div
                        className={cn(
                          "mb-[0.45rem] text-[0.72rem]",
                          fetchStatus.success ? "text-[var(--success)]" : "text-[var(--danger)]"
                        )}
                      >
                        {fetchStatus.message}
                      </div>
                    )}

                    <div className="mb-[0.6rem] flex gap-[0.4rem]">
                      <Input
                        type="text"
                        value={customPinInput}
                        aria-label="自定义置顶模型名称"
                        onChange={(e) => setCustomPinInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (shouldSubmitOnEnter(e)) {
                            e.preventDefault();
                            handleAddCustomPin();
                          }
                        }}
                        placeholder="输入模型名称并置顶..."
                        className="flex-1 text-[0.76rem]"
                      />
                      <Button type="button" variant="outline" size="xs" pill onClick={handleAddCustomPin}>
                        <Plus size={12} />
                        <span>置顶</span>
                      </Button>
                    </div>

                    <div
                      className={cn(
                        "overflow-y-auto rounded-[0.6rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)]",
                        isDrawerStyle ? "min-h-[220px] flex-1" : "max-h-[40vh]"
                      )}
                    >
                      {orderedModels.length === 0 ? (
                        <div className="p-3 text-center text-xs text-muted-foreground">
                          暂无候选模型，可上方手动输入置顶或点击拉取模型
                        </div>
                      ) : (
                        orderedModels.map((m, idx) => {
                          const isPinned = pinnedSet.has(m);
                          const isActive = isActiveModel(aiConfig, m);
                          return (
                            <div
                              key={m}
                              className={cn(
                                "flex items-center justify-between gap-[0.35rem] px-[0.65rem] py-[0.4rem] font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[0.76rem]",
                                idx === 0 ? "border-t-0" : "border-t border-[var(--border-subtle)]",
                                isActive
                                  ? "bg-accent shadow-[inset_3px_0_0_var(--accent-solid)]"
                                  : "bg-transparent shadow-none"
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => selectAIModel(m)}
                                title={isActive ? "当前使用的模型" : `切换到模型 ${m}`}
                                aria-label={`切换到模型 ${m}`}
                                className={cn(
                                  "flex min-w-0 flex-1 cursor-pointer items-center gap-[0.35rem] border-0 bg-transparent py-0.5 text-left font-[inherit] text-[length:inherit]",
                                  isActive
                                    ? "font-bold text-accent-foreground"
                                    : "font-normal text-foreground"
                                )}
                              >
                                <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                                  {m}
                                </span>
                                {isActive && (
                                  <span className="inline-flex shrink-0 items-center gap-[0.2rem] rounded-full bg-primary px-1.5 py-px font-[inherit] text-[0.64rem] font-semibold text-primary-foreground">
                                    <Check size={10} />
                                    <span>当前</span>
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => togglePinnedModel(slot, m)}
                                className={cn(
                                  "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-[7px] py-0.5 font-[inherit] text-[0.68rem]",
                                  isPinned
                                    ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                                    : "border-[var(--border-subtle)] bg-transparent text-muted-foreground"
                                )}
                              >
                                <Pin size={10} />
                                <span>{isPinned ? "已置顶" : "置顶"}</span>
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </>
              ) : activeTab === "api" ? (
                /* Tab 2: Model API Settings */
                <>
                  <div>
                    <div className="mb-[0.45rem] text-[0.78rem] font-semibold">
                      当前供应商
                    </div>
                    <div className="flex flex-wrap items-center gap-[0.35rem]">
                      {allProviderIds.map((pKey) => {
                        const active = aiConfig.provider === pKey;
                        const configured = isProviderConfigured(pKey);
                        const meta = getProviderMeta(aiConfig, pKey);
                        return (
                          <Button
                            key={pKey}
                            type="button"
                            variant={active ? "solid" : "outline"}
                            size="xs"
                            pill
                            onClick={() => {
                              switchAIProvider(pKey);
                              setTestResult(null);
                              setFetchStatus(null);
                              setIsSearchingApiModels(false);
                            }}
                          >
                            {configured && (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  active ? "bg-primary-foreground" : "bg-[var(--success)]"
                                )}
                              />
                            )}
                            <span>{meta.name}</span>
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
                        className="border-dashed"
                      >
                        <Plus size={12} />
                      </Button>
                    </div>
                  </div>

                  {activeCustom && (
                    <div className="flex flex-wrap items-center gap-2">
                      <DebouncedInput
                        type="text"
                        value={activeCustom.name}
                        onCommit={(value) => updateCustomProvider(activeCustom.id, { name: value })}
                        placeholder="供应商名称"
                        aria-label="供应商名称"
                        className="w-[145px] text-[0.76rem]"
                      />
                      <div className="flex gap-1">
                        {(["openai", "anthropic", "gemini"] as AIProtocolType[]).map((proto) => (
                          <Button
                            key={proto}
                            type="button"
                            variant={activeCustom.type === proto ? "subtle" : "outline"}
                            size="xs"
                            pill
                            onClick={() => updateCustomProvider(activeCustom.id, { type: proto })}
                            className="text-[0.7rem]"
                          >
                            {proto === "openai" ? "OpenAI" : proto === "anthropic" ? "Anthropic" : "Gemini"}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="ai-settings-base-url" className="mb-1 block text-xs text-muted-foreground">
                      Base URL
                    </label>
                    <DebouncedInput
                      id="ai-settings-base-url"
                      type="text"
                      aria-label="Base URL"
                      value={aiConfig.baseURL || ""}
                      onCommit={(val) => {
                        const currentAIConfig = useConfigStore.getState().aiConfig;
                        const currentSlot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                        setAIConfig({
                          baseURL: val,
                          baseURLs: { ...(currentAIConfig.baseURLs || {}), [currentSlot]: val },
                        });
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor="ai-settings-api-key" className="mb-1 block text-xs text-muted-foreground">
                      API Key
                    </label>
                    <DebouncedInput
                      id="ai-settings-api-key"
                      type="password"
                      aria-label="API Key"
                      value={aiConfig.apiKey || ""}
                      placeholder="sk-..."
                      onCommit={(val) => {
                        const currentAIConfig = useConfigStore.getState().aiConfig;
                        const currentSlot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                        setAIConfig({
                          apiKey: val,
                          apiKeys: { ...(currentAIConfig.apiKeys || {}), [currentSlot]: val },
                        });
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor="ai-settings-model" className="mb-1 block text-xs text-muted-foreground">
                      当前模型（输入即搜索过滤）
                    </label>
                    <DebouncedInput
                      id="ai-settings-model"
                      type="text"
                      aria-label="当前模型"
                      value={aiConfig.model || ""}
                      onFocus={() => setIsSearchingApiModels(true)}
                      onCommit={(val) => {
                        const currentAIConfig = useConfigStore.getState().aiConfig;
                        const currentSlot = getAPIKeySlot(currentAIConfig.provider, currentAIConfig.type);
                        setIsSearchingApiModels(true);
                        setAIConfig({
                          model: val,
                          models: { ...(currentAIConfig.models || {}), [currentSlot]: val },
                        });
                      }}
                    />
                    {isSearchingApiModels && apiFilteredModels.length > 0 && (
                      <div className="mt-[0.35rem] max-h-[130px] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
                        {apiFilteredModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setAIConfig({
                                model: m,
                                models: { ...(aiConfig.models || {}), [slot]: m },
                              });
                              setIsSearchingApiModels(false);
                            }}
                            className={cn(
                              "w-full cursor-pointer rounded border-0 px-2 py-[0.3rem] text-left font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[0.74rem]",
                              aiConfig.model === m
                                ? "bg-accent text-accent-foreground"
                                : "bg-transparent text-foreground"
                            )}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        onClick={handleTestConnection}
                        disabled={isTesting}
                      >
                        {isTesting && <Loader2 size={12} className="animate-spin" />}
                        <span>测试连接</span>
                      </Button>

                      {testResult && (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 text-[0.74rem]",
                            testResult.success ? "text-[var(--success)]" : "text-[var(--danger)]"
                          )}
                        >
                          {testResult.success ? <Check size={12} /> : <AlertCircle size={12} />}
                          {testResult.message}
                        </span>
                      )}
                    </div>

                    {activeCustom && (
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
                        <Trash2 size={12} />
                        <span>删除供应商</span>
                      </Button>
                    )}
                  </div>
                </>
              ) : activeTab === "architect" ? (
                /* Tab 3: Architect options and chat history layout */
                <>
                  <fieldset className="m-0 grid gap-2 border-0 p-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <legend className="m-0 inline-flex items-center gap-1.5 text-[0.78rem] font-semibold">
                        <span>聚类粒度</span>
                        {isCustomClusterPolicy && (
                          <Badge
                            variant="subtle"
                            size="sm"
                            className="bg-accent text-[0.66rem] text-accent-foreground"
                          >
                            自定义
                          </Badge>
                        )}
                      </legend>
                      {onOpenClusterSettings && (
                        <Button
                          variant="ghost"
                          size="xs"
                          pill
                          onClick={() => {
                            onClose();
                            onOpenClusterSettings();
                          }}
                          className="text-[0.7rem] text-accent-foreground"
                        >
                          高级聚拢参数…
                        </Button>
                      )}
                    </div>
                    <div>
                      <SegmentGroup
                        size="sm"
                        ariaLabel="聚类粒度"
                        value={granularity}
                        onChange={onGranularityChange}
                        options={GRANULARITY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      />
                    </div>
                  </fieldset>

                  <fieldset className="m-0 grid gap-2 border-0 p-0">
                    <legend className="mb-1.5 text-[0.78rem] font-semibold">分类数量偏好</legend>
                    <div>
                      <SegmentGroup
                        size="sm"
                        ariaLabel="分类数量偏好"
                        value={uiSettings?.aiArchitectCategoryBudget || "auto"}
                        onChange={(value) => setUISettings({ aiArchitectCategoryBudget: value })}
                        options={CATEGORY_BUDGET_OPTIONS}
                      />
                    </div>
                  </fieldset>

                  <div className="flex flex-col gap-2">
                    <SwitchRow
                      label="生成 Sidebery 原生折叠组"
                      description="在应用方案时为每个分类自动创建可折叠的原生 Group 标签页"
                      checked={createGroupTabs}
                      onChange={(checked) => setRulesSettings({ createGroupTabs: checked })}
                    />
                    <SwitchRow
                      label="联动 AI 标签页打标"
                      description={
                        taggedCount > 0
                          ? `当前有 ${taggedCount} 页主题标签信号（已自动过滤工作流状态词），生成方案与拆簇时将结合`
                          : tagSignals.rawTaggedTabCount > 0
                            ? "当前仅命中状态标签；开启后主题标签将自动参与架构聚类与拆簇"
                            : "当前暂无打标数据；开启后主题标签将自动参与架构聚类与拆簇"
                      }
                      checked={uiSettings?.aiArchitectUseAiTags ?? true}
                      onChange={(checked) => setUISettings({ aiArchitectUseAiTags: checked })}
                    />
                    <SwitchRow
                      label="参考规则引擎先验（软提示）"
                      description="默认关闭；开启后将启用规则的命中分布作为只读参考传给 AI 架构师，不强制锁死分类"
                      checked={uiSettings?.aiArchitectUseRulePriors ?? false}
                      onChange={(checked) => setUISettings({ aiArchitectUseRulePriors: checked })}
                    />
                    <SwitchRow
                      label="跳过方案大纲直出全量方案"
                      description="默认开启两阶段（先确认分类大纲，再映射微簇）；开启后直接生成完整方案。与起始卡片的「生成流程」是同一设置"
                      checked={resolveArchitectFlowMode(uiSettings) === "direct"}
                      onChange={(checked) =>
                        setUISettings(architectFlowModePatch(checked ? "direct" : "outline"))
                      }
                    />
                  </div>

                  <fieldset className="m-0 grid gap-2 border-0 p-0">
                    <legend className="mb-1.5 text-[0.78rem] font-semibold">目标分类骨架</legend>
                    <div className="flex flex-wrap items-center gap-[0.4rem]">
                      <UnifiedSelect
                        value={activeSkeletonId}
                        onChange={handleSkeletonPresetSelect}
                        controlWidth="12rem"
                        ariaLabel="骨架预设"
                        options={[
                          { value: "", label: "自定义骨架" },
                          ...skeletonPresets.map((p) => ({ value: p.id, label: p.name })),
                        ]}
                      />
                      <Button
                        variant="outline"
                        size="xs"
                        pill
                        disabled={skeletonCategories.length === 0}
                        onClick={handleSkeletonSavePreset}
                      >
                        保存为预设
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        pill
                        disabled={!activeSkeletonPreset}
                        onClick={handleSkeletonDeletePreset}
                      >
                        删除当前预设
                      </Button>
                    </div>
                    <Textarea
                      rows={4}
                      value={skeletonDraftText}
                      onChange={(e) => handleSkeletonDraftChange(e.target.value)}
                      onBlur={flushSkeletonDraft}
                      placeholder="留空自动规划，或每行写一个分类名"
                      aria-label="目标分类骨架"
                      className="w-full resize-y text-[0.74rem]"
                    />
                    <div className="flex flex-wrap items-center gap-[0.4rem]">
                      <Button variant="ghost" size="xs" pill disabled={!rawSnapshot} onClick={handleSkeletonImport}>
                        导入
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        pill
                        disabled={skeletonDraftText.length === 0 && !activeSkeletonId}
                        onClick={handleSkeletonClear}
                      >
                        清空
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        pill
                        onClick={() => setContextModalMode("export")}
                      >
                        导出上下文
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        pill
                        onClick={() => setContextModalMode("import")}
                      >
                        导入上下文
                      </Button>
                    </div>
                  </fieldset>
                  <div>
                    <div className="mb-2 text-[0.78rem] font-semibold">
                      对话历史布局
                    </div>
                    <div className="grid grid-cols-3 gap-[0.55rem]">
                      {(
                        [
                          {
                            id: "horizontal" as AIChatHistoryLayout,
                            label: "横向排布",
                            icon: <PanelTop size={15} />,
                          },
                          {
                            id: "dropdown" as AIChatHistoryLayout,
                            label: "下拉菜单",
                            icon: <ChevronDownSquare size={15} />,
                          },
                          {
                            id: "sidebar" as AIChatHistoryLayout,
                            label: "插入导航栏",
                            icon: <LayoutList size={15} />,
                          },
                        ] as const
                      ).map((opt) => {
                        const currentLayout =
                          uiSettings?.aiChatHistoryLayout ||
                          DEFAULT_UI_SETTINGS.aiChatHistoryLayout ||
                          "sidebar";
                        const active = currentLayout === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setUISettings({ aiChatHistoryLayout: opt.id })}
                            className={cn(
                              "flex cursor-pointer flex-col items-center justify-center gap-[0.35rem] rounded-[0.65rem] border px-2 py-3 text-[0.78rem] transition-all duration-[120ms] ease-in-out",
                              active
                                ? "border-[var(--accent-solid)] bg-accent font-semibold text-accent-foreground"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] font-medium text-muted-foreground"
                            )}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                /* Tab 4: Call Presets, Parameters & Limits */
                <AICallLimitsPanel snapshotLoadStats={snapshotLoadStats} />
              )}
            </div>

                {/* Footer */}
                <div className="flex justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.2rem] py-3">
                  <Button variant="solid" size="xs" pill onClick={onClose}>
                    完成
                  </Button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
      {contextModalMode && (
        <ContextPackModal
          open
          mode={contextModalMode}
          pack={
            contextModalMode === "export"
              ? buildContextPackFromSettings(
                  activeSkeletonPreset?.name || "当前整理框架",
                  skeletonCategories,
                  {
                    corrections: uiSettings?.aiArchitectCorrections,
                    taggingConfig: useConfigStore.getState().aiTaggingConfig,
                    clusterPolicy: uiSettings?.clusterPolicy,
                    refineGoal: uiSettings?.refineGoal,
                  }
                )
              : null
          }
          onClose={() => setContextModalMode(null)}
        />
      )}
    </>
  );
}
