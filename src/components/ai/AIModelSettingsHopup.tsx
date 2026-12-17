"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  useConfigStore,
  DEFAULT_AI_DROPDOWN_SETTINGS,
  DEFAULT_UI_SETTINGS,
  DEFAULT_AI_CALL_SETTINGS,
  DEFAULT_AI_USAGE_STATS,
  AI_CALL_PRESET_CONFIGS,
  AIChatHistoryLayout,
} from "@/store/useConfigStore";
import { BUILTIN_PROVIDER_KEYS, AIProtocolType, AICallPreset, AIReasoningEffort, ClusterGranularity } from "@/types/ai";
import {
  getAPIKeySlot,
  fetchAvailableModels,
  testAIConnection,
  getOrderedModelsForSlot,
  getProviderMeta,
} from "@/services/aiService";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { flattenTabTree } from "@/services/snapshotParser";
import { clusterSnapshotTabs } from "@/services/tabClusterEngine";
import { buildArchitectTagSignals } from "@/services/aiArchitectTagAdapter";
import { AddProviderForm } from "./AddProviderModal";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { UnifiedTabs } from "@/components/ui/tabs";
import { SegmentGroup } from "@/components/ui/segment-group";
import { ProgressBar } from "@/components/ui/progress";
import { CollapsibleSection } from "@/components/ui/collapsible";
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
  RotateCcw,
  ArrowLeft,
  AlertTriangle,
} from "lucide-react";

export type AIModelSettingsTab = "dropdown" | "api" | "architect" | "limits";

interface AIModelSettingsHopupProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AIModelSettingsTab;
  granularity: ClusterGranularity;
  onGranularityChange: (granularity: ClusterGranularity) => void;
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

interface DeferredNumberInputProps {
  value: number | undefined;
  onCommit: (next: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  allowEmpty?: boolean;
  fallbackValue?: number;
  placeholder?: string;
  style?: React.CSSProperties;
}

/**
 * 延迟校验数值输入框：合法值即时生效，非法值仅在停止输入超过 2 秒或失焦后自动修正填充
 */
function DeferredNumberInput({
  value,
  onCommit,
  min,
  max,
  step,
  integer = false,
  allowEmpty = false,
  fallbackValue,
  placeholder,
  style,
}: DeferredNumberInputProps) {
  const [draft, setDraft] = useState<string>(value === undefined ? "" : String(value));
  const isFocusedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(value === undefined ? "" : String(value));
    }
  }, [value]);

  useEffect(() => clearTimer, []);

  const clampValue = (num: number): number => {
    let next = num;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  const normalizeAndCommit = (rawInput: string) => {
    clearTimer();
    const raw = rawInput.trim();
    if (!raw) {
      if (allowEmpty) {
        setDraft("");
        onCommit(undefined);
      } else {
        const next = clampValue(fallbackValue ?? min ?? 0);
        setDraft(String(next));
        onCommit(next);
      }
      return;
    }

    const parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
    if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
      if (allowEmpty) {
        setDraft("");
        onCommit(undefined);
      } else {
        const next = clampValue(fallbackValue ?? min ?? 0);
        setDraft(String(next));
        onCommit(next);
      }
      return;
    }

    const next = clampValue(parsed);
    setDraft(String(next));
    onCommit(next);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextStr = e.target.value;
    setDraft(nextStr);
    clearTimer();

    const raw = nextStr.trim();
    if (!raw) {
      if (allowEmpty) {
        onCommit(undefined);
      } else {
        timerRef.current = window.setTimeout(() => normalizeAndCommit(nextStr), 2000);
      }
      return;
    }

    const parsed = integer ? (/^-?\d+$/.test(raw) ? parseInt(raw, 10) : NaN) : Number(raw);
    const hasTrailingDot = !integer && raw.endsWith(".");
    const inRange =
      !Number.isNaN(parsed) &&
      Number.isFinite(parsed) &&
      !hasTrailingDot &&
      (min === undefined || parsed >= min) &&
      (max === undefined || parsed <= max);

    if (inRange) {
      onCommit(parsed);
    } else {
      timerRef.current = window.setTimeout(() => normalizeAndCommit(nextStr), 2000);
    }
  };

  return (
    <Input
      type="number"
      step={step}
      min={min}
      max={max}
      placeholder={placeholder}
      value={draft}
      onFocus={() => {
        isFocusedRef.current = true;
      }}
      onChange={handleChange}
      onBlur={() => {
        isFocusedRef.current = false;
        normalizeAndCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          normalizeAndCommit(draft);
        }
      }}
      style={style}
    />
  );
}

export function AIModelSettingsHopup({ isOpen, onClose, initialTab = "dropdown", granularity, onGranularityChange }: AIModelSettingsHopupProps) {
  const {
    aiConfig,
    setAIConfig,
    aiDropdownSettings,
    setAIDropdownSettings,
    aiCallSettings,
    setAICallSettings,
    applyAICallPreset,
    aiUsageStats,
    resetTodayAIUsage,
    uiSettings,
    setUISettings,
    aiTaggingConfig,
    createGroupTabs,
    setCreateGroupTabs,
    togglePinnedModel,
    switchAIProvider,
    updateCustomProvider,
    deleteCustomProvider,
  } = useConfigStore();

  const { rawSnapshot, rootNodes, aiTabTags } = useSnapshotStore();
  const [activeTab, setActiveTab] = useState<AIModelSettingsTab>(initialTab);
  const [advancedLimitsOpen, setAdvancedLimitsOpen] = useState(false);
  const [onlyConfiguredProviders, setOnlyConfiguredProviders] = useState(false);

  const tagSignals = useMemo(() => {
    if (!isOpen || !rawSnapshot) {
      return { taggedTabCount: 0, rawTaggedTabCount: 0, filteredStatusTagCount: 0 };
    }
    const tabs = flattenTabTree(rootNodes);
    return buildArchitectTagSignals(tabs, aiTabTags, aiTaggingConfig, { enabled: true });
  }, [isOpen, rawSnapshot, rootNodes, aiTabTags, aiTaggingConfig]);
  const taggedCount = tagSignals.taggedTabCount;
  const snapshotLoadStats = useMemo(() => {
    if (!isOpen || activeTab !== "limits" || !rawSnapshot) return null;
    const allTabs = flattenTabTree(rootNodes);
    const report = clusterSnapshotTabs(allTabs, rawSnapshot.panels, granularity);
    return {
      tabCount: allTabs.length,
      clusterCount: report.clusters.length,
    };
  }, [isOpen, activeTab, rawSnapshot, rootNodes, granularity]);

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
  const [addProviderOpen, setAddProviderOpen] = useState(false);
  const [isSearchingApiModels, setIsSearchingApiModels] = useState(false);

  if (!isOpen) return null;

  const allProviderIds = [
    ...BUILTIN_PROVIDER_KEYS,
    ...(aiConfig.customProviders || []).map((c) => c.id),
  ];
  const dropdownCfg = aiDropdownSettings || DEFAULT_AI_DROPDOWN_SETTINGS;
  const visibleProviders = dropdownCfg.visibleProviders?.length
    ? dropdownCfg.visibleProviders.filter((id) => allProviderIds.includes(id))
    : allProviderIds;

  const slot = getAPIKeySlot(aiConfig.provider, aiConfig.type);
  const activeMeta = getProviderMeta(aiConfig, aiConfig.provider);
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
      const models = await fetchAvailableModels(aiConfig);
      setAIConfig({
        cachedModels: {
          ...(aiConfig.cachedModels || {}),
          [slot]: models,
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
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testAIConnection(aiConfig);
      setTestResult(res);
    } catch (err: any) {
      setTestResult({ success: false, message: err.message || "连接失败" });
    } finally {
      setIsTesting(false);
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
                  <X size={15} />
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
                  <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "0.95rem" }}>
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
                        onChange={(e) => setCustomPinInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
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
                        maxHeight: "180px",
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
                          return (
                            <div
                              key={m}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "0.4rem 0.65rem",
                                borderTop: idx === 0 ? "none" : "1px solid var(--border-subtle)",
                                fontSize: "0.76rem",
                                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                              }}
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {m}
                              </span>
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
                      <Input
                        type="text"
                        value={activeCustom.name}
                        onChange={(e) => updateCustomProvider(activeCustom.id, { name: e.target.value })}
                        placeholder="供应商名称"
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
                    <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
                      Base URL
                    </label>
                    <Input
                      type="text"
                      value={aiConfig.baseURL || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAIConfig({
                          baseURL: val,
                          baseURLs: { ...(aiConfig.baseURLs || {}), [slot]: val },
                        });
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
                      API Key
                    </label>
                    <Input
                      type="password"
                      value={aiConfig.apiKey || ""}
                      placeholder="sk-..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setAIConfig({
                          apiKey: val,
                          apiKeys: { ...(aiConfig.apiKeys || {}), [slot]: val },
                        });
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
                      当前模型（输入即搜索过滤）
                    </label>
                    <Input
                      type="text"
                      value={aiConfig.model || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        setIsSearchingApiModels(true);
                        setAIConfig({
                          model: val,
                          models: { ...(aiConfig.models || {}), [slot]: val },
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
                    <legend style={{ fontSize: "0.78rem", fontWeight: 600, marginBottom: 6 }}>聚类粒度</legend>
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
                      onChange={setCreateGroupTabs}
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
                  </div>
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
                <>
                  {(() => {
                    const callCfg = aiCallSettings || DEFAULT_AI_CALL_SETTINGS;
                    const usage = aiUsageStats || DEFAULT_AI_USAGE_STATS;
                    const presets: {
                      id: Exclude<AICallPreset, "custom">;
                      title: string;
                      summary: string;
                    }[] = [
                      { id: "eco", title: "省流快速", summary: "低温 0.1 · 低推理 · 3 轮 · 1s 冷却" },
                      { id: "balanced", title: "均衡默认", summary: "低温 0.2 · 自动推理 · 6 轮 · 120s" },
                      { id: "deep", title: "深度架构", summary: "16K 输出 · 高推理 · 12 轮 · 240s" },
                    ];

                    return (
                      <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                        {/* 1. Scenario Presets */}
                        <div>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              marginBottom: "0.45rem",
                            }}
                          >
                            <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>场景预设</span>
                            {callCfg.preset === "custom" && (
                              <span
                                style={{
                                  fontSize: "0.68rem",
                                  padding: "1px 7px",
                                  borderRadius: "9999px",
                                  backgroundColor: "var(--accent-subtle)",
                                  color: "var(--accent-text)",
                                  border: "1px solid var(--accent-border)",
                                  fontWeight: 600,
                                }}
                              >
                                已自定义
                              </span>
                            )}
                          </div>

                          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.45rem" }}>
                            {presets.map((p) => {
                              const active = callCfg.preset === p.id;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => applyAICallPreset(p.id)}
                                  style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    alignItems: "flex-start",
                                    gap: "0.2rem",
                                    padding: "0.6rem 0.65rem",
                                    borderRadius: "0.6rem",
                                    border: "1px solid",
                                    borderColor: active ? "var(--accent-solid)" : "var(--border-subtle)",
                                    backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-surface)",
                                    color: active ? "var(--accent-text)" : "var(--text-main)",
                                    cursor: "pointer",
                                    textAlign: "left",
                                    transition: "all 0.12s ease",
                                  }}
                                >
                                  <span style={{ fontSize: "0.78rem", fontWeight: 600 }}>{p.title}</span>
                                  <span style={{ fontSize: "0.66rem", color: "var(--text-muted)", lineHeight: 1.3 }}>
                                    {p.summary}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 2. Today's Usage Strip with Progress Bar (Option C) */}
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "0.45rem",
                            padding: "0.65rem 0.8rem",
                            borderRadius: "0.6rem",
                            backgroundColor: "var(--bg-surface)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", fontSize: "0.74rem", flexWrap: "wrap" }}>
                              <span>
                                今日调用:{" "}
                                <strong style={{ color: "var(--accent-text)" }}>
                                  {usage.callsToday}
                                  {callCfg.dailyCallLimit > 0 ? ` / ${callCfg.dailyCallLimit}` : ""}
                                </strong>
                              </span>
                              <span style={{ color: "var(--text-muted)" }}>
                                Tokens: {((usage.promptTokensToday || 0) + (usage.completionTokensToday || 0)).toLocaleString()}
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              pill
                              onClick={resetTodayAIUsage}
                              title="重置今日调用计数"
                              style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}
                            >
                              <RotateCcw size={11} />
                              <span>重置</span>
                            </Button>
                          </div>

                          {callCfg.dailyCallLimit > 0 && (() => {
                            const ratio = Math.min(1, usage.callsToday / callCfg.dailyCallLimit);
                            const tone = ratio >= 1 ? "danger" : ratio >= 0.8 ? "warning" : "accent";
                            return (
                              <ProgressBar
                                value={Math.round(ratio * 100)}
                                max={100}
                                tone={tone}
                                height="5px"
                              />
                            );
                          })()}
                        </div>

                        {/* 2.5 Snapshot Estimated Load & Guardrail (Option C) */}
                        {snapshotLoadStats && (
                          <div
                            style={{
                              padding: "0.65rem 0.8rem",
                              borderRadius: "0.6rem",
                              backgroundColor: "var(--bg-surface)",
                              border: "1px solid var(--border-subtle)",
                              display: "flex",
                              flexDirection: "column",
                              gap: "0.45rem",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap", fontSize: "0.74rem" }}>
                              <span>
                                当前快照预估负载：
                                <strong style={{ color: "var(--text-main)" }}>{snapshotLoadStats.tabCount}</strong> 标签 → 约{" "}
                                <strong style={{ color: "var(--accent-text)" }}>{snapshotLoadStats.clusterCount}</strong> 个微簇
                              </span>
                              <span style={{ fontSize: "0.69rem", color: "var(--text-muted)" }}>
                                {snapshotLoadStats.tabCount > 600
                                  ? "重度体量 · 推荐深度架构"
                                  : snapshotLoadStats.tabCount > 200
                                    ? "中等体量 · 推荐均衡默认"
                                    : "轻量体量 · 省流/均衡均可"}
                              </span>
                            </div>

                            {snapshotLoadStats.tabCount > 600 && callCfg.preset === "eco" && (
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: "0.5rem",
                                  padding: "0.45rem 0.6rem",
                                  borderRadius: "0.5rem",
                                  backgroundColor: "var(--warning-subtle)",
                                  border: "1px solid var(--warning-border)",
                                  color: "var(--warning)",
                                  fontSize: "0.71rem",
                                  flexWrap: "wrap",
                                }}
                              >
                                <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                                  <AlertTriangle size={13} style={{ flexShrink: 0 }} />
                                  <span>当前快照超过 600 个标签，「省流快速」模式可能发生输出截断。</span>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  pill
                                  onClick={() => applyAICallPreset("balanced")}
                                  style={{ fontSize: "0.68rem" }}
                                >
                                  切换均衡
                                </Button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* 3. Collapsible Advanced Parameters & Guardrails (Option C grouped) */}
                        <CollapsibleSection
                          open={advancedLimitsOpen}
                          onOpenChange={setAdvancedLimitsOpen}
                          trigger={<span>高级参数与调用限制</span>}
                          showChevron
                          chevronPosition="right"
                          style={{
                            borderRadius: "0.65rem",
                            border: "1px solid var(--border-subtle)",
                            backgroundColor: "var(--bg-surface)",
                            overflow: "hidden",
                          }}
                          headerStyle={{
                            padding: "0.6rem 0.75rem",
                            borderBottom: advancedLimitsOpen ? "1px solid var(--border-subtle)" : "none",
                          }}
                          contentStyle={{
                            padding: "0.75rem",
                          }}
                        >
                          <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                          {/* Group 1: Generation Quality & Reasoning Budget */}
                          <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                            <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--text-main)" }}>
                              生成质量与推理预算
                            </span>

                            <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", fontSize: "0.72rem" }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>推理强度 (Reasoning Effort)</span>
                                <span style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>
                                  遇 max_tokens 耗尽时可调低
                                </span>
                              </div>
                              <SegmentGroup
                                size="sm"
                                ariaLabel="推理强度"
                                value={callCfg.reasoningEffort || "auto"}
                                onChange={(val) =>
                                  setAICallSettings({ reasoningEffort: val as AIReasoningEffort })
                                }
                                options={[
                                  { value: "off", label: "关闭" },
                                  { value: "auto", label: "自动" },
                                  { value: "low", label: "极低" },
                                  { value: "medium", label: "均衡" },
                                  { value: "high", label: "深度" },
                                ]}
                              />
                            </div>

                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.7rem" }}>
                              {/* Max Tokens with quick preset pills */}
                              <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>最大输出 Token (含推理预算)</span>
                                <DeferredNumberInput
                                  integer
                                  allowEmpty
                                  min={128}
                                  max={65536}
                                  step={512}
                                  placeholder="不限制 (推荐)"
                                  value={callCfg.maxTokens}
                                  onCommit={(next) => setAICallSettings({ maxTokens: next })}
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap", marginTop: "0.1rem" }}>
                                  {[
                                    { label: "不限", val: undefined },
                                    { label: "8K", val: 8192 },
                                    { label: "16K", val: 16384 },
                                    { label: "32K", val: 32768 },
                                  ].map((opt) => {
                                    const active =
                                      opt.val === undefined
                                        ? !callCfg.maxTokens
                                        : callCfg.maxTokens === opt.val;
                                    return (
                                      <button
                                        key={opt.label}
                                        type="button"
                                        onClick={() => setAICallSettings({ maxTokens: opt.val })}
                                        style={{
                                          padding: "0.18rem 0.5rem",
                                          borderRadius: "9999px",
                                          border: "1px solid",
                                          borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                                          backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
                                          color: active ? "var(--accent-text)" : "var(--text-muted)",
                                          fontSize: "0.68rem",
                                          fontWeight: active ? 600 : 500,
                                          cursor: "pointer",
                                        }}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {/* Temperature */}
                              <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>Temperature (0 ~ 1.5)</span>
                                <DeferredNumberInput
                                  step={0.05}
                                  min={0}
                                  max={1.5}
                                  fallbackValue={DEFAULT_AI_CALL_SETTINGS.temperature}
                                  value={callCfg.temperature}
                                  onCommit={(next) =>
                                    setAICallSettings({
                                      temperature: next ?? DEFAULT_AI_CALL_SETTINGS.temperature,
                                    })
                                  }
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                              </label>
                            </div>
                          </div>

                          {/* Group 2: Context & Guardrails */}
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: "0.65rem",
                              paddingTop: "0.7rem",
                              borderTop: "1px solid var(--border-subtle)",
                            }}
                          >
                            <span style={{ fontSize: "0.72rem", fontWeight: 700, color: "var(--text-main)" }}>
                              上下文与安全限流
                            </span>

                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.7rem" }}>
                              {/* Timeout */}
                              <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>请求超时 (10 ~ 300 秒)</span>
                                <DeferredNumberInput
                                  integer
                                  min={10}
                                  max={300}
                                  step={10}
                                  fallbackValue={DEFAULT_AI_CALL_SETTINGS.timeoutSeconds}
                                  value={callCfg.timeoutSeconds}
                                  onCommit={(next) =>
                                    setAICallSettings({
                                      timeoutSeconds: next ?? DEFAULT_AI_CALL_SETTINGS.timeoutSeconds,
                                    })
                                  }
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                              </label>

                              {/* Max History Turns */}
                              <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>携带历史轮数 (0 ~ 20)</span>
                                <DeferredNumberInput
                                  integer
                                  min={0}
                                  max={20}
                                  fallbackValue={DEFAULT_AI_CALL_SETTINGS.maxHistoryTurns}
                                  value={callCfg.maxHistoryTurns}
                                  onCommit={(next) =>
                                    setAICallSettings({
                                      maxHistoryTurns: next ?? DEFAULT_AI_CALL_SETTINGS.maxHistoryTurns,
                                    })
                                  }
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                              </label>

                              {/* Min Interval */}
                              <label style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>最小冷却间隔 (0 ~ 60 秒)</span>
                                <DeferredNumberInput
                                  integer
                                  min={0}
                                  max={60}
                                  fallbackValue={DEFAULT_AI_CALL_SETTINGS.minIntervalSeconds}
                                  value={callCfg.minIntervalSeconds}
                                  onCommit={(next) =>
                                    setAICallSettings({
                                      minIntervalSeconds: next ?? DEFAULT_AI_CALL_SETTINGS.minIntervalSeconds,
                                    })
                                  }
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                              </label>

                              {/* Context Window Limit (default 128K) */}
                              <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.72rem" }}>
                                <span style={{ color: "var(--text-muted)" }}>上下文上限 (K · 默认 128K)</span>
                                <DeferredNumberInput
                                  integer
                                  min={8}
                                  max={2048}
                                  step={16}
                                  fallbackValue={128}
                                  value={Math.round((callCfg.maxContextTokens || 131072) / 1024)}
                                  onCommit={(next) =>
                                    setAICallSettings({
                                      maxContextTokens: (next ?? 128) * 1024,
                                    })
                                  }
                                  style={{ fontSize: "0.76rem", padding: "0.3rem 0.5rem" }}
                                />
                                <div style={{ display: "flex", alignItems: "center", gap: "0.3rem", flexWrap: "wrap", marginTop: "0.1rem" }}>
                                  {[
                                    { label: "64K", k: 64 },
                                    { label: "128K", k: 128 },
                                    { label: "256K", k: 256 },
                                    { label: "512K", k: 512 },
                                  ].map((opt) => {
                                    const currentK = Math.round((callCfg.maxContextTokens || 131072) / 1024);
                                    const active = currentK === opt.k;
                                    return (
                                      <button
                                        key={opt.label}
                                        type="button"
                                        onClick={() => setAICallSettings({ maxContextTokens: opt.k * 1024 })}
                                        style={{
                                          padding: "0.18rem 0.5rem",
                                          borderRadius: "9999px",
                                          border: "1px solid",
                                          borderColor: active ? "var(--accent-border)" : "var(--border-subtle)",
                                          backgroundColor: active ? "var(--accent-subtle)" : "var(--bg-card)",
                                          color: active ? "var(--accent-text)" : "var(--text-muted)",
                                          fontSize: "0.68rem",
                                          fontWeight: active ? 600 : 500,
                                          cursor: "pointer",
                                        }}
                                      >
                                        {opt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          </div>
                          </div>
                        </CollapsibleSection>
                      </div>
                    );
                  })()}
                </>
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
