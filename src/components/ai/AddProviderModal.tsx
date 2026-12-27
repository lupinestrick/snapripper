"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useConfigStore } from "@/store/useConfigStore";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { fetchAvailableModels } from "@/services/aiService";
import {
  classifyModelFetchEndpoint,
  createLatestRequestGate,
  type LatestRequestGate,
} from "@/utils/providerModelFetch";
import { resolveListboxKeyAction } from "@/utils/listbox";
import { AI_PROVIDERS, AIProtocolType } from "@/types/ai";
import { createPortal } from "react-dom";
import { Dialog, useDialogPortalContainer } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SESSION_MODELS_CACHE_KEY } from "@/constants/storageKeys";
import { X, Plus, Check, RefreshCw, Loader2, ChevronDown } from "lucide-react";

interface AddProviderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface AddProviderFormProps {
  isActive: boolean;
  onCancel: () => void;
  onSuccess?: (providerId: string) => void;
  onModelDropdownOpenChange?: (open: boolean) => void;
  closeModelDropdownRef?: React.MutableRefObject<(() => void) | null>;
}

const memoryModelsCache = new Map<string, string[]>();

function getSessionCacheKey(type: AIProtocolType, baseUrl: string): string {
  return `${type}::${baseUrl.trim().replace(/\/+$/, "").toLowerCase()}`;
}

function readCachedModelsForUrl(type: AIProtocolType, baseUrl: string): string[] | null {
  const key = getSessionCacheKey(type, baseUrl);
  if (memoryModelsCache.has(key)) {
    return memoryModelsCache.get(key) || null;
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_MODELS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, string[]>;
    if (Array.isArray(parsed[key]) && parsed[key].length > 0) {
      memoryModelsCache.set(key, parsed[key]);
      return parsed[key];
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedModelsForUrl(type: AIProtocolType, baseUrl: string, models: string[]) {
  const key = getSessionCacheKey(type, baseUrl);
  memoryModelsCache.set(key, models);
  if (typeof window === "undefined") return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_MODELS_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    parsed[key] = models;
    window.sessionStorage.setItem(SESSION_MODELS_CACHE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

const QUICK_PROVIDER_PRESETS: {
  name: string;
  type: AIProtocolType;
  baseUrl: string;
}[] = [
  {
    name: AI_PROVIDERS.deepseek.name,
    type: AI_PROVIDERS.deepseek.type,
    baseUrl: AI_PROVIDERS.deepseek.baseUrl,
  },
  {
    name: AI_PROVIDERS.claude.name,
    type: AI_PROVIDERS.claude.type,
    baseUrl: AI_PROVIDERS.claude.baseUrl,
  },
  {
    name: AI_PROVIDERS.openai.name,
    type: AI_PROVIDERS.openai.type,
    baseUrl: AI_PROVIDERS.openai.baseUrl,
  },
  {
    name: AI_PROVIDERS.gemini.name,
    type: AI_PROVIDERS.gemini.type,
    baseUrl: AI_PROVIDERS.gemini.baseUrl,
  },
  {
    name: "Ollama",
    type: "openai",
    baseUrl: "http://localhost:11434/v1",
  },
];

/**
 * 可复用的自定义供应商表单（支持独立弹窗与设置弹窗内嵌子视图，避免双层弹窗堆叠）
 */
export function AddProviderForm({
  isActive,
  onCancel,
  onSuccess,
  onModelDropdownOpenChange,
  closeModelDropdownRef,
}: AddProviderFormProps) {
  const { addCustomProvider } = useConfigStore();

  const [name, setName] = useState("");
  const [type, setType] = useState<AIProtocolType>("openai");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchHint, setFetchHint] = useState<string | null>(null);
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
  const [isSearchingModel, setIsSearchingModel] = useState(false);
  const [activeModelIndex, setActiveModelIndex] = useState(-1);
  const requestGateRef = useRef<LatestRequestGate | null>(null);
  if (!requestGateRef.current) {
    requestGateRef.current = createLatestRequestGate();
  }
  const modelFieldRef = useRef<HTMLDivElement>(null);
  const modelInputRef = useRef<HTMLInputElement>(null);
  const modelListboxRef = useRef<HTMLDivElement>(null);
  const dialogPortalContainer = useDialogPortalContainer();
  const [listboxCoords, setListboxCoords] = useState<{
    position: "fixed" | "absolute";
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);

  const updateListboxCoords = useCallback(() => {
    const inputEl = modelInputRef.current;
    if (!inputEl) return;
    const inputRect = inputEl.getBoundingClientRect();
    const spaceAbove = inputRect.top - 12;
    const spaceBelow = window.innerHeight - inputRect.bottom - 12;
    const openAbove = spaceAbove >= 160 || spaceAbove >= spaceBelow;
    const maxHeight = Math.max(100, Math.min(230, openAbove ? spaceAbove : spaceBelow));

    const portalEl = dialogPortalContainer?.current;
    const containingBlock = portalEl
      ? portalEl.closest<HTMLElement>(".sr-dialog-content") || (portalEl.offsetParent as HTMLElement | null)
      : null;

    if (containingBlock) {
      const dialogRect = containingBlock.getBoundingClientRect();
      setListboxCoords({
        position: "absolute",
        left: inputRect.left - dialogRect.left,
        width: inputRect.width,
        ...(openAbove
          ? { bottom: dialogRect.bottom - inputRect.top + 4 }
          : { top: inputRect.bottom - dialogRect.top + 4 }),
        maxHeight,
      });
    } else {
      setListboxCoords({
        position: "fixed",
        left: inputRect.left,
        width: inputRect.width,
        ...(openAbove
          ? { bottom: window.innerHeight - inputRect.top + 4 }
          : { top: inputRect.bottom + 4 }),
        maxHeight,
      });
    }
  }, [dialogPortalContainer]);

  useEffect(() => {
    if (!isModelDropdownOpen || fetchedModels.length === 0) {
      setListboxCoords(null);
      return;
    }
    updateListboxCoords();
    const handleReposition = () => updateListboxCoords();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isModelDropdownOpen, fetchedModels.length, updateListboxCoords]);

  const runFetchModels = useCallback(
    async (
      targetType: AIProtocolType,
      targetBaseUrl: string,
      targetApiKey: string,
      openDropdownOnSuccess: boolean = false
    ): Promise<boolean> => {
      const cleanUrl = targetBaseUrl.trim();
      const cleanKey = targetApiKey.trim();
      const policy = classifyModelFetchEndpoint(cleanUrl, cleanKey);
      if (!policy.allowed) {
        setFetchHint(policy.reason || "请输入有效的 API Base URL");
        return false;
      }

      const gate = requestGateRef.current!;
      const token = gate.begin();
      setIsFetchingModels(true);
      setFetchHint(null);
      try {
        const models = await fetchAvailableModels({
          provider: "custom",
          type: targetType,
          baseURL: cleanUrl,
          apiKey: cleanKey,
          model: "",
        });
        if (!gate.isLatest(token)) return false;
        setFetchedModels(models);
        writeCachedModelsForUrl(targetType, cleanUrl, models);
        setActiveModelIndex(-1);
        setFetchHint(
          models.length > 0
            ? `已获取 ${models.length} 个模型（本会话内已缓存），请选择模型`
            : "接口返回 0 个可用模型，可手动输入模型 ID"
        );
        if (openDropdownOnSuccess && models.length > 0) {
          setIsSearchingModel(false);
          setIsModelDropdownOpen(true);
        }
        return true;
      } catch (err: any) {
        if (!gate.isLatest(token)) return false;
        setFetchHint(err?.message || "获取模型失败");
        return false;
      } finally {
        if (gate.isLatest(token)) {
          setIsFetchingModels(false);
        }
      }
    },
    []
  );

  const handleManualFetchModels = useCallback(async () => {
    const cleanUrl = baseUrl.trim();
    const cleanKey = apiKey.trim();
    const policy = classifyModelFetchEndpoint(cleanUrl, cleanKey);
    if (!policy.allowed) {
      setFetchHint(policy.reason || "请输入有效的 API Base URL");
      return;
    }
    if (policy.requiresConfirmation) {
      const confirmed = await confirmAction({
        title: "确认发送 API Key",
        message: `即将向非官方地址 ${policy.host} 发送 API Key 并获取模型列表，请确认该地址可信。`,
        confirmLabel: "确认获取",
        destructive: true,
      });
      if (!confirmed) return;
    }
    await runFetchModels(type, cleanUrl, cleanKey, true);
  }, [apiKey, baseUrl, runFetchModels, type]);

  useEffect(() => {
    if (!isActive) return;
    const cleanUrl = baseUrl.trim();
    if (!/^https?:\/\/.+/i.test(cleanUrl)) return;

    const cached = readCachedModelsForUrl(type, cleanUrl);
    if (cached && cached.length > 0) {
      setFetchedModels(cached);
      setFetchHint(`已从本会话缓存恢复 ${cached.length} 个模型`);
      return;
    }

    // Auto-fetch only for official provider hosts or local runtimes; any other
    // endpoint needs an explicit, confirmed "fetch models" click.
    const policy = classifyModelFetchEndpoint(cleanUrl, apiKey);
    if (!policy.allowed || policy.requiresConfirmation) {
      return;
    }
    const timer = setTimeout(() => {
      void runFetchModels(type, cleanUrl, apiKey);
    }, 650);
    return () => {
      clearTimeout(timer);
      requestGateRef.current?.invalidate();
      setIsFetchingModels(false);
    };
  }, [isActive, type, baseUrl, apiKey, runFetchModels]);

  const filteredModels = (() => {
    const q = isSearchingModel ? model.trim().toLowerCase() : "";
    return q ? fetchedModels.filter((m) => m.toLowerCase().includes(q)) : fetchedModels;
  })();
  const visibleModels = filteredModels.slice(0, 60);

  useEffect(() => {
    setActiveModelIndex(-1);
  }, [model, isSearchingModel]);

  const selectModel = (nextModel: string) => {
    setModel(nextModel);
    setIsSearchingModel(false);
    setIsModelDropdownOpen(false);
    setActiveModelIndex(-1);
  };

  const closeModelDropdown = useCallback(() => {
    setIsModelDropdownOpen(false);
    setIsSearchingModel(false);
    setActiveModelIndex(-1);
  }, []);

  useEffect(() => {
    onModelDropdownOpenChange?.(isModelDropdownOpen && fetchedModels.length > 0);
  }, [isModelDropdownOpen, fetchedModels.length, onModelDropdownOpenChange]);

  useEffect(() => {
    if (!closeModelDropdownRef) return;
    closeModelDropdownRef.current = closeModelDropdown;
    return () => {
      if (closeModelDropdownRef.current === closeModelDropdown) {
        closeModelDropdownRef.current = null;
      }
    };
  }, [closeModelDropdownRef, closeModelDropdown]);

  // Close only the open model listbox on Escape without dismissing an enclosing dialog.
  useEffect(() => {
    if (!isActive || !isModelDropdownOpen || fetchedModels.length === 0) return;
    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as Node | null;
      if (
        target &&
        !modelFieldRef.current?.contains(target) &&
        !modelListboxRef.current?.contains(target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      closeModelDropdown();
    };
    document.addEventListener("keydown", handleCaptureKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleCaptureKeyDown, true);
    };
  }, [isActive, isModelDropdownOpen, fetchedModels.length, closeModelDropdown]);

  const handleModelKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const action = resolveListboxKeyAction(e.key, {
      isOpen: isModelDropdownOpen,
      count: visibleModels.length,
      activeIndex: activeModelIndex,
    });
    if (action.type === "none") return;
    e.preventDefault();
    if (action.type === "open") {
      setIsSearchingModel(false);
      setIsModelDropdownOpen(true);
      setActiveModelIndex(action.index);
    } else if (action.type === "move") {
      setActiveModelIndex(action.index);
    } else if (action.type === "select") {
      const picked = visibleModels[action.index];
      if (picked) selectModel(picked);
    } else if (action.type === "close") {
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation?.();
      closeModelDropdown();
    }
  };

  const handleProtocolChange = (nextType: AIProtocolType) => {
    setType(nextType);
    if (
      baseUrl === "https://api.openai.com/v1" ||
      baseUrl === "https://api.anthropic.com/v1" ||
      baseUrl === "https://generativelanguage.googleapis.com/v1beta"
    ) {
      setBaseUrl(
        nextType === "anthropic"
          ? "https://api.anthropic.com/v1"
          : nextType === "gemini"
            ? "https://generativelanguage.googleapis.com/v1beta"
            : "https://api.openai.com/v1"
      );
    }
  };

  const handleSubmit = () => {
    if (!name.trim()) {
      toast.warning("请输入供应商名称");
      return;
    }
    if (!baseUrl.trim()) {
      toast.warning("请输入 API Base URL");
      return;
    }
    if (!model.trim()) {
      if (fetchedModels.length > 0) {
        toast.warning("请从列表中选择一个模型");
        setIsSearchingModel(false);
        setIsModelDropdownOpen(true);
      } else {
        toast.warning("请先获取并选择模型，或手动输入模型 ID");
      }
      return;
    }

    const cleanUrl = baseUrl.trim();
    const cleanKey = apiKey.trim();
    const newId = addCustomProvider(
      {
        name: name.trim(),
        type,
        baseUrl: cleanUrl,
        model: model.trim(),
      },
      cleanKey,
      fetchedModels
    );

    // 若添加时尚未拉取到模型列表，仅在官方/本地端点后台补拉并缓存到新供应商槽位
    if (fetchedModels.length === 0) {
      const policy = classifyModelFetchEndpoint(cleanUrl, cleanKey);
      if (policy.allowed && !policy.requiresConfirmation) {
        fetchAvailableModels({
          provider: newId,
          type,
          baseURL: cleanUrl,
          apiKey: cleanKey,
          model: model.trim(),
        })
          .then((models) => {
            if (models.length > 0) {
              const curr = useConfigStore.getState().aiConfig;
              useConfigStore.getState().setAIConfig({
                cachedModels: {
                  ...(curr.cachedModels || {}),
                  [newId]: models,
                },
              });
            }
          })
          .catch(() => {});
      }
    }

    setName("");
    setApiKey("");
    setModel("");
    setFetchedModels([]);
    setFetchHint(null);
    onSuccess?.(newId);
  };

  return (
    <>
      <div className="flex flex-1 flex-col gap-[0.85rem] overflow-y-auto p-[1.1rem]">
        {/* Quick Presets */}
        <div>
          <span
            id="add-provider-presets-label"
            className="mb-[0.3rem] block text-[0.72rem] text-muted-foreground"
          >
            常用快捷模板
          </span>
          <div role="group" aria-labelledby="add-provider-presets-label" className="flex flex-wrap gap-[0.3rem]">
            {QUICK_PROVIDER_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                aria-pressed={name === p.name}
                onClick={() => {
                  setName(p.name);
                  setType(p.type);
                  setBaseUrl(p.baseUrl);
                  setModel("");
                  setFetchedModels([]);
                  setFetchHint(null);
                }}
                className={cn(
                  "cursor-pointer rounded-full border px-2 py-0.5 text-[0.7rem]",
                  name === p.name
                    ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-muted-foreground"
                )}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="add-provider-name" className="mb-1 block text-xs text-muted-foreground">
            供应商名称
          </label>
          <Input
            id="add-provider-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如: DeepSeek / OpenAI / Ollama"
          />
        </div>

        <div>
          <span
            id="add-provider-protocol-label"
            className="mb-[0.3rem] block text-xs text-muted-foreground"
          >
            接口协议
          </span>
          <div role="group" aria-labelledby="add-provider-protocol-label" className="flex gap-[0.35rem]">
            {(["openai", "anthropic", "gemini"] as AIProtocolType[]).map((p) => (
              <Button
                key={p}
                type="button"
                variant={type === p ? "subtle" : "outline"}
                size="xs"
                pill
                aria-pressed={type === p}
                onClick={() => handleProtocolChange(p)}
              >
                {p === "openai" ? "OpenAI" : p === "anthropic" ? "Anthropic" : "Gemini"}
              </Button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="add-provider-base-url" className="mb-1 block text-xs text-muted-foreground">
            API Base URL
          </label>
          <Input
            id="add-provider-base-url"
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.openai.com/v1"
          />
        </div>

        <div>
          <label htmlFor="add-provider-api-key" className="mb-1 block text-xs text-muted-foreground">
            API Key
          </label>
          <Input
            id="add-provider-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-...（本地服务可留空）"
          />
        </div>

        <div
          className="relative"
          ref={modelFieldRef}
          onBlur={(e) => {
            const nextFocus = e.relatedTarget as Node | null;
            if (
              !e.currentTarget.contains(nextFocus) &&
              !modelListboxRef.current?.contains(nextFocus)
            ) {
              closeModelDropdown();
            }
          }}
        >
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="add-provider-model" className="text-xs text-muted-foreground">
              选择模型
            </label>
            <button
              type="button"
              onClick={() => void handleManualFetchModels()}
              disabled={isFetchingModels}
              className={cn(
                "inline-flex items-center gap-1 border-0 bg-transparent p-0 text-[0.7rem] text-accent-foreground",
                isFetchingModels ? "cursor-not-allowed" : "cursor-pointer"
              )}
            >
              {isFetchingModels ? <Loader2 size={11} className="animate-spin" aria-hidden="true" /> : <RefreshCw size={11} aria-hidden="true" />}
              <span>{isFetchingModels ? "获取中..." : "获取模型列表"}</span>
            </button>
          </div>
          <div className="relative">
            <Input
              id="add-provider-model"
              ref={modelInputRef}
              type="text"
              role="combobox"
              aria-expanded={isModelDropdownOpen}
              aria-controls="add-provider-model-listbox"
              aria-autocomplete="list"
              aria-activedescendant={
                isModelDropdownOpen && activeModelIndex >= 0
                  ? `add-provider-model-option-${activeModelIndex}`
                  : undefined
              }
              value={model}
              onFocus={() => {
                setIsSearchingModel(false);
                setActiveModelIndex(-1);
                if (fetchedModels.length > 0) setIsModelDropdownOpen(true);
              }}
              onKeyDown={handleModelKeyDown}
              onChange={(e) => {
                setModel(e.target.value);
                setIsSearchingModel(true);
                if (fetchedModels.length > 0) setIsModelDropdownOpen(true);
              }}
              placeholder={
                fetchedModels.length > 0
                  ? `点击选择模型（已获取 ${fetchedModels.length} 个），或输入筛选`
                  : "点击「获取模型列表」后选择，或手动输入模型 ID"
              }
              className="pr-8"
            />
            {fetchedModels.length > 0 && (
              <button
                type="button"
                aria-label="展开/收起模型列表"
                aria-expanded={isModelDropdownOpen}
                aria-controls="add-provider-model-listbox"
                onClick={() => {
                  setIsSearchingModel(false);
                  setActiveModelIndex(-1);
                  setIsModelDropdownOpen((prev) => !prev);
                }}
                onMouseDown={(e) => e.preventDefault()}
                title="展开/收起模型列表"
                className="absolute right-[0.45rem] top-1/2 flex -translate-y-1/2 cursor-pointer items-center border-0 bg-transparent p-0.5 text-muted-foreground"
              >
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={cn(
                    "transition-transform duration-150 ease-in-out",
                    isModelDropdownOpen ? "rotate-180" : "rotate-0"
                  )}
                />
              </button>
            )}
          </div>
          {fetchHint && (
            <div
              role="status"
              className={cn(
                "mt-1 text-[0.7rem]",
                fetchedModels.length > 0 ? "text-[var(--success,#10b981)]" : "text-muted-foreground"
              )}
            >
              {fetchHint}
            </div>
          )}
          {isModelDropdownOpen && fetchedModels.length > 0 && listboxCoords && typeof document !== "undefined" &&
            createPortal(
              <div
                ref={modelListboxRef}
                id="add-provider-model-listbox"
                role="listbox"
                aria-label="可用模型"
                className="z-[1350] flex flex-col gap-0.5 overflow-y-auto rounded-[0.65rem] border border-border bg-card p-[0.35rem] shadow-[var(--shadow-popover)]"
                style={{
                  position: listboxCoords.position,
                  left: listboxCoords.left,
                  width: listboxCoords.width,
                  ...(listboxCoords.top !== undefined ? { top: listboxCoords.top } : {}),
                  ...(listboxCoords.bottom !== undefined ? { bottom: listboxCoords.bottom } : {}),
                  maxHeight: listboxCoords.maxHeight,
                }}
              >
                {visibleModels.length === 0 ? (
                  <div role="presentation" className="px-[0.65rem] py-2 text-[0.76rem] text-muted-foreground">
                    无匹配模型
                  </div>
                ) : (
                  visibleModels.map((m, index) => {
                    const isHighlighted = index === activeModelIndex;
                    const isSelected = m === model;
                    return (
                      <button
                        key={m}
                        id={`add-provider-model-option-${index}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={-1}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveModelIndex(index)}
                        onClick={() => selectModel(m)}
                        className={cn(
                          "block w-full shrink-0 cursor-pointer overflow-hidden text-ellipsis whitespace-nowrap rounded-[0.45rem] border px-[0.65rem] py-[0.45rem] text-left font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[0.8rem] leading-[1.4]",
                          isHighlighted ? "border-[var(--accent-border)]" : "border-transparent",
                          isHighlighted || isSelected
                            ? "bg-accent text-accent-foreground"
                            : "bg-transparent text-foreground"
                        )}
                        title={m}
                      >
                        {m}
                      </button>
                    );
                  })
                )}
              </div>,
              dialogPortalContainer?.current ?? document.body
            )}
        </div>
      </div>

      <div className="flex justify-end gap-[0.45rem] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
        <Button variant="outline" size="xs" pill onClick={onCancel}>
          取消
        </Button>
        <Button variant="solid" size="xs" pill onClick={handleSubmit}>
          <Check size={13} />
          <span>添加</span>
        </Button>
      </div>
    </>
  );
}

export function AddProviderModal({ isOpen, onClose }: AddProviderModalProps) {
  const isModelDropdownOpenRef = useRef(false);
  const closeModelDropdownRef = useRef<(() => void) | null>(null);

  const handleModelDropdownOpenChange = useCallback((open: boolean) => {
    isModelDropdownOpenRef.current = open;
  }, []);

  useEffect(() => {
    if (!isOpen) {
      isModelDropdownOpenRef.current = false;
    }
  }, [isOpen]);

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 140 }}>
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            if (isModelDropdownOpenRef.current) {
              e.preventDefault();
              closeModelDropdownRef.current?.();
            }
          }}
          style={{
            maxWidth: "520px",
            width: "92vw",
            maxHeight: "88vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 40px rgba(0,0,0,0.28)",
          }}
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.8rem]">
            <div className="flex items-center gap-[0.4rem]">
              <Plus size={15} className="text-[var(--accent)]" />
              <Dialog.Title className="text-[0.92rem] font-semibold">
                添加自定义供应商
              </Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1">
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          <AddProviderForm
            isActive={isOpen}
            onCancel={onClose}
            onSuccess={() => onClose()}
            onModelDropdownOpenChange={handleModelDropdownOpenChange}
            closeModelDropdownRef={closeModelDropdownRef}
          />
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
