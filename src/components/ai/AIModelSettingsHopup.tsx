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

  const skeletonCategories = parseSkeletonDraftText(skeletonDraftText);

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
            <div
              style={{
                padding: "0.8rem 1.2rem",
                borderBottom: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                {addProviderOpen ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setAddProviderOpen(false)}
                      style={{ padding: "4px 6px" }}
                      title="返回模型设置"
                    >
                      <ArrowLeft size={14} />
                    </Button>
                    <Plus size={15} style={{ color: "var(--accent)" }} />
                    <Dialog.Title style={{ fontSize: "0.94rem", fontWeight: 600 }}>
                      添加自定义供应商
                    </Dialog.Title>
                  </>
                ) : (
                  <>
                    <SlidersHorizontal size={15} style={{ color: "var(--accent)" }} />
                    <Dialog.Title style={{ fontSize: "0.94rem", fontWeight: 600 }}>
                      AI 架构师与模型设置
                    </Dialog.Title>
                  </>
                )}
              </div>
              <Dialog.CloseTrigger asChild>
                <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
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
              className="sr-tab-panel-in"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                padding: "1.1rem 1.2rem",
                display: "flex",
                flexDirection: "column",
                gap: "1.1rem",
              }}
            >
              {activeTab === "dropdown" ? (
                <>
                  {/* 1. Visible Providers */}
                  <div>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.45rem" }}>
                      <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>下拉菜单显示的供应商</span>
                      <button
                        type="button"
                        onClick={() => setOnlyConfiguredProviders((prev) => !prev)}
                        style={{
                          fontSize: "0.7rem",
                          padding: "2px 8px",
                          borderRadius: "9999px",
                          border: "1px solid",
                          borderColor: onlyConfiguredProviders ? "var(--accent-border)" : "var(--border-subtle)",
                          backgroundColor: onlyConfiguredProviders ? "var(--accent-subtle)" : "var(--bg-surface)",
                          color: onlyConfiguredProviders ? "var(--accent-text)" : "var(--text-muted)",
                          cursor: "pointer",
                        }}
                      >
                        仅看已配置
                      </button>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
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
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.3rem",
                                padding: "0.3rem 0.7rem",
                                borderRadius: "9999px",
                                fontSize: "0.74rem",
                                border: "1px solid",
                                borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                                backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                                color: active ? "var(--accent-text)" : "var(--text-muted)",
                                cursor: "pointer",
                              }}
                            >
                              <Check size={11} style={{ opacity: active ? 1 : 0.25 }} />
                              <span>{meta.name}</span>
                              {configured && (
                                <span
                                  aria-label="已配置"
                                  style={{ width: 6, height: 6, borderRadius: "50%", backgroundColor: "var(--success)" }}
                                />
                              )}
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  {/* 2. Pinned Models Management */}
                  <div
                    style={{
                      borderTop: "1px solid var(--border-subtle)",
                      paddingTop: "0.95rem",
                      ...(isDrawerStyle
                        ? { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }
                        : {}),
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: "0.5rem",
                        gap: "0.5rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "0.78rem", fontWeight: 600, flexShrink: 0 }}>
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
                        style={{ fontSize: "0.7rem" }}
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
                        style={{
                          fontSize: "0.72rem",
                          color: fetchStatus.success ? "var(--success)" : "var(--danger)",
                          marginBottom: "0.45rem",
                        }}
                      >
                        {fetchStatus.message}
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "0.4rem", marginBottom: "0.6rem" }}>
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
                        style={{ fontSize: "0.76rem", flex: 1 }}
                      />
                      <Button type="button" variant="outline" size="xs" pill onClick={handleAddCustomPin}>
                        <Plus size={12} />
                        <span>置顶</span>
                      </Button>
                    </div>

                    <div
                      style={{
                        ...(isDrawerStyle
                          ? { flex: 1, minHeight: "220px" }
                          : { maxHeight: "40vh" }),
                        overflowY: "auto",
                        border: "1px solid var(--border-subtle)",
                        borderRadius: "0.6rem",
                        backgroundColor: "var(--bg-surface)",
                      }}
                    >
                      {orderedModels.length === 0 ? (
                        <div style={{ padding: "0.75rem", fontSize: "0.75rem", color: "var(--text-muted)", textAlign: "center" }}>
                          暂无候选模型，可上方手动输入置顶或点击拉取模型
                        </div>
                      ) : (
                        orderedModels.map((m, idx) => {
                          const isPinned = pinnedSet.has(m);
                          const isActive = isActiveModel(aiConfig, m);
                          return (
                            <div
                              key={m}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.35rem",
                                padding: "0.4rem 0.65rem",
                                borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                                fontSize: "0.76rem",
                                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                                backgroundColor: isActive ? "var(--accent-subtle)" : "transparent",
                                boxShadow: isActive ? "inset 3px 0 0 var(--accent-solid)" : "none",
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => selectAIModel(m)}
                                title={isActive ? "当前使用的模型" : `切换到模型 ${m}`}
                                aria-label={`切换到模型 ${m}`}
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "0.35rem",
                                  border: "none",
                                  background: "transparent",
                                  padding: "2px 0",
                                  cursor: "pointer",
                                  color: isActive ? "var(--accent-text)" : "var(--text-main)",
                                  fontSize: "inherit",
                                  fontFamily: "inherit",
                                  fontWeight: isActive ? 700 : 400,
                                  textAlign: "left",
                                }}
                              >
                                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {m}
                                </span>
                                {isActive && (
                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "0.2rem",
                                      padding: "1px 6px",
                                      borderRadius: "9999px",
                                      backgroundColor: "var(--accent-solid)",
                                      color: "var(--accent-fg)",
                                      fontSize: "0.64rem",
                                      fontFamily: "inherit",
                                      fontWeight: 600,
                                      flexShrink: 0,
                                    }}
                                  >
                                    <Check size={10} />
                                    <span>当前</span>
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => togglePinnedModel(slot, m)}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.25rem",
                                  padding: "2px 7px",
                                  borderRadius: "9999px",
                                  border: "1px solid",
                                  borderColor: isPinned ? "var(--accent-border)" : "var(--border-subtle)",
                                  backgroundColor: isPinned ? "var(--accent-subtle)" : "transparent",
                                  color: isPinned ? "var(--accent-text)" : "var(--text-muted)",
                                  fontSize: "0.68rem",
                                  fontFamily: "inherit",
                                  cursor: "pointer",
                                  flexShrink: 0,
                                }}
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
                    <div style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: "0.45rem" }}>
                      当前供应商
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.35rem" }}>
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
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: "50%",
                                  backgroundColor: active ? "#ffffff" : "var(--success)",
                                }}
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
                        style={{ borderStyle: "dashed" }}
                      >
                        <Plus size={12} />
                      </Button>
                    </div>
                  </div>

                  {activeCustom && (
                    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                      <DebouncedInput
                        type="text"
                        value={activeCustom.name}
                        onCommit={(value) => updateCustomProvider(activeCustom.id, { name: value })}
                        placeholder="供应商名称"
                        aria-label="供应商名称"
                        style={{ width: "145px", fontSize: "0.76rem" }}
                      />
                      <div style={{ display: "flex", gap: "0.25rem" }}>
                        {(["openai", "anthropic", "gemini"] as AIProtocolType[]).map((proto) => (
                          <Button
                            key={proto}
                            type="button"
                            variant={activeCustom.type === proto ? "subtle" : "outline"}
                            size="xs"
                            pill
                            onClick={() => updateCustomProvider(activeCustom.id, { type: proto })}
                            style={{ fontSize: "0.7rem" }}
                          >
                            {proto === "openai" ? "OpenAI" : proto === "anthropic" ? "Anthropic" : "Gemini"}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="ai-settings-base-url" style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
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
                    <label htmlFor="ai-settings-api-key" style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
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
                    <label htmlFor="ai-settings-model" style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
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
                      <div
                        style={{
                          marginTop: "0.35rem",
                          maxHeight: "130px",
                          overflowY: "auto",
                          borderRadius: "0.5rem",
                          border: "1px solid var(--border-subtle)",
                          backgroundColor: "var(--bg-surface)",
                          padding: "0.25rem",
                        }}
                      >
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
                            style={{
                              width: "100%",
                              textAlign: "left",
                              padding: "0.3rem 0.5rem",
                              borderRadius: "4px",
                              border: "none",
                              backgroundColor: aiConfig.model === m ? "var(--accent-subtle)" : "transparent",
                              color: aiConfig.model === m ? "var(--accent-text)" : "var(--text-main)",
                              fontSize: "0.74rem",
                              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                              cursor: "pointer",
                            }}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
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
                          style={{
                            fontSize: "0.74rem",
                            color: testResult.success ? "var(--success)" : "var(--danger)",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                          }}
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
                        style={{
                          color: "var(--danger)",
                          borderColor: "color-mix(in srgb, var(--danger) 40%, transparent)",
                        }}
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
                  <fieldset style={{ display: "grid", gap: 8, border: 0, margin: 0, padding: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <legend style={{ fontSize: "0.78rem", fontWeight: 600, margin: 0, display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span>聚类粒度</span>
                        {isCustomClusterPolicy && (
                          <Badge
                            variant="subtle"
                            size="sm"
                            style={{ fontSize: "0.66rem", backgroundColor: "var(--accent-subtle)", color: "var(--accent-text)" }}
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
                          style={{ fontSize: "0.7rem", color: "var(--accent-text)" }}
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

                  <fieldset style={{ display: "grid", gap: 8, border: 0, margin: 0, padding: 0 }}>
                    <legend style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: 6 }}>分类数量偏好</legend>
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

                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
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

                  <fieldset style={{ display: "grid", gap: 8, border: 0, margin: 0, padding: 0 }}>
                    <legend style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: 6 }}>目标分类骨架</legend>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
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
                      style={{ width: "100%", fontSize: "0.74rem", resize: "vertical" }}
                    />
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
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
                    </div>
                  </fieldset>
                  <div>
                    <div style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: "0.5rem" }}>
                      对话历史布局
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.55rem" }}>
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
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: "0.35rem",
                              padding: "0.75rem 0.5rem",
                              borderRadius: "0.65rem",
                              border: "1px solid",
                              borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)",
                              backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                              color: active ? "var(--accent-text)" : "var(--text-muted)",
                              fontSize: "0.78rem",
                              fontWeight: active ? 600 : 500,
                              cursor: "pointer",
                              transition: "all 0.12s ease",
                            }}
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
                <div
                  style={{
                    padding: "0.75rem 1.2rem",
                    borderTop: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-surface)",
                    display: "flex",
                    justifyContent: "flex-end",
                  }}
                >
                  <Button variant="solid" size="xs" pill onClick={onClose}>
                    完成
                  </Button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Positioner>
      </Dialog.Root>
    </>
  );
}
