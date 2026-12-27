"use client";

import React, { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/store/useConfigStore";
import { X, SlidersHorizontal, Check, Globe } from "lucide-react";
import {
  createDiffSettingsDraft,
  type DiffSettingsDraft,
} from "@/services/processSettingsDraft";

export interface DiffSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activePanelId?: string;
  panels?: Array<{ id: string; name: string }>;
  onSave?: () => void;
}

export function DiffSettingsModal({
  isOpen,
  onClose,
  panels = [],
  onSave,
}: DiffSettingsModalProps) {
  const {
    processScope,
    setProcessScope,
    selectedProcessPanelIds,
    setSelectedProcessPanelIds,
    domainMergeConfig,
    setDomainMergeConfig,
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
  } = useConfigStore();

  const buildDraft = () =>
    createDiffSettingsDraft({
      processScope,
      selectedProcessPanelIds,
      domainMergeConfig,
      exemptPinned,
      exemptInternalPages,
      preserveSubtrees,
      cascadeSelectChildren,
      rulesSettings,
      panels,
    });

  // Draft is rebuilt from the current store values every time the dialog opens.
  const [draft, setDraft] = useState<DiffSettingsDraft>(buildDraft);
  useEffect(() => {
    if (!isOpen) return;
    setDraft(
      createDiffSettingsDraft({
        processScope: useConfigStore.getState().processScope,
        selectedProcessPanelIds: useConfigStore.getState().selectedProcessPanelIds,
        domainMergeConfig: useConfigStore.getState().domainMergeConfig,
        exemptPinned: useConfigStore.getState().exemptPinned,
        exemptInternalPages: useConfigStore.getState().exemptInternalPages,
        preserveSubtrees: useConfigStore.getState().preserveSubtrees,
        cascadeSelectChildren: useConfigStore.getState().cascadeSelectChildren,
        rulesSettings: useConfigStore.getState().rulesSettings,
        panels,
      })
    );
    // Reset only when the dialog opens; edits while open must not be clobbered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const updateDraft = <K extends keyof DiffSettingsDraft>(
    key: K,
    value: DiffSettingsDraft[K]
  ) => setDraft((prev) => ({ ...prev, [key]: value }));

  const localScope = draft.processScope;
  const localSelectedPanels = draft.selectedProcessPanelIds;
  const localMatchMode = draft.domainMatchMode;
  const localCustomPattern = draft.domainCustomPattern;
  const localMinThreshold = draft.domainMinThreshold;
  const localExemptPinned = draft.exemptPinned;
  const localExemptInternal = draft.exemptInternalPages;
  const localPreserveSubtrees = draft.preserveSubtrees;
  const localCascade = draft.cascadeSelectChildren;
  const localTreatGroupAsUnit = draft.treatExistingGroupsAsUnit;
  const localCrossPanelMerge = draft.crossPanelMerge;
  const localCreateGroupTabs = draft.createGroupTabs;
  const setLocalScope = (value: DiffSettingsDraft["processScope"]) =>
    updateDraft("processScope", value);
  const setLocalSelectedPanels = (value: string[]) =>
    updateDraft("selectedProcessPanelIds", value);
  const setLocalMatchMode = (value: DiffSettingsDraft["domainMatchMode"]) =>
    updateDraft("domainMatchMode", value);
  const setLocalCustomPattern = (value: string) =>
    updateDraft("domainCustomPattern", value);
  const setLocalMinThreshold = (value: number) =>
    updateDraft("domainMinThreshold", value);
  const setLocalExemptPinned = (value: boolean) =>
    updateDraft("exemptPinned", value);
  const setLocalExemptInternal = (value: boolean) =>
    updateDraft("exemptInternalPages", value);
  const setLocalPreserveSubtrees = (value: boolean) =>
    updateDraft("preserveSubtrees", value);
  const setLocalCascade = (value: boolean) =>
    updateDraft("cascadeSelectChildren", value);
  const setLocalTreatGroupAsUnit = (value: boolean) =>
    updateDraft("treatExistingGroupsAsUnit", value);
  const setLocalCrossPanelMerge = (value: boolean) =>
    updateDraft("crossPanelMerge", value);
  const setLocalCreateGroupTabs = (value: boolean) =>
    updateDraft("createGroupTabs", value);

  const handleTogglePanelSelect = (pId: string) => {
    if (localSelectedPanels.includes(pId)) {
      setLocalSelectedPanels(localSelectedPanels.filter((id) => id !== pId));
    } else {
      setLocalSelectedPanels([...localSelectedPanels, pId]);
    }
  };

  const handleSaveAndApply = () => {
    setProcessScope(draft.processScope);
    setSelectedProcessPanelIds(draft.selectedProcessPanelIds);
    setDomainMergeConfig({
      matchMode: draft.domainMatchMode,
      customPattern: draft.domainCustomPattern,
      minThreshold: draft.domainMinThreshold,
    });
    setExemptPinned(draft.exemptPinned);
    setExemptInternalPages(draft.exemptInternalPages);
    setPreserveSubtrees(draft.preserveSubtrees);
    setCascadeSelectChildren(draft.cascadeSelectChildren);
    setRulesSettings({
      treatExistingGroupsAsUnit: draft.treatExistingGroupsAsUnit,
      crossPanelMerge: draft.crossPanelMerge,
      createGroupTabs: draft.createGroupTabs,
    });

    onSave?.();
    onClose();
  };

  if (!isOpen) return null;

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        <Dialog.Content
          className="w-[92vw] max-w-[540px] max-h-[85vh]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.85rem]">
            <div className="flex items-center gap-2">
              <SlidersHorizontal size={16} className="text-[var(--accent)]" />
              <Dialog.Title className="text-[0.95rem] font-semibold">处理与整理设置</Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1 text-muted-foreground">
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Body */}
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
            {/* 1. Scope Option */}
            <div>
              <label className="mb-2 block text-[0.8rem] font-semibold text-foreground">
                应用范围
              </label>
              <div className="mb-[0.6rem] flex flex-wrap gap-[0.4rem]">
                {(
                  [
                    { id: "current", label: "当前面板" },
                    { id: "all", label: "所有面板" },
                    { id: "selected", label: "多项面板" },
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.id}
                    type="button"
                    variant={localScope === opt.id ? "subtle" : "outline"}
                    size="xs"
                    pill
                    aria-pressed={localScope === opt.id}
                    onClick={() => setLocalScope(opt.id)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>

              {localScope === "selected" && panels.length > 0 && (
                <div className="flex max-h-[130px] flex-col gap-[0.45rem] overflow-y-auto rounded-[0.65rem] border border-[var(--border-subtle)] bg-muted px-[0.85rem] py-[0.65rem]">
                  <div className="text-[0.72rem] text-muted-foreground">选择要参与处理的面板:</div>
                  <div className="flex flex-wrap gap-[0.35rem]">
                    {panels.map((p) => {
                      const isChecked = localSelectedPanels.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={isChecked}
                          onClick={() => handleTogglePanelSelect(p.id)}
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-[0.3rem] rounded-full border px-[0.65rem] py-[0.26rem] text-[0.74rem]",
                            isChecked
                              ? "border-[var(--accent-border)] bg-accent text-accent-foreground"
                              : "border-[var(--border-subtle)] bg-card text-muted-foreground"
                          )}
                        >
                          <Check size={11} className={isChecked ? "opacity-100" : "opacity-25"} />
                          <span>{p.name || p.id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 2. Organization Settings */}
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <label className="mb-[0.6rem] block text-[0.8rem] font-semibold text-foreground">
                标签整理常规设置
              </label>
              <div className="flex flex-col gap-[0.45rem]">
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="豁免固定标签"
                  checked={localExemptPinned}
                  onChange={setLocalExemptPinned}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="豁免关于与内建页"
                  checked={localExemptInternal}
                  onChange={setLocalExemptInternal}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="保持子树完整性"
                  checked={localPreserveSubtrees}
                  onChange={setLocalPreserveSubtrees}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="原有 Group 视为整体"
                  checked={localTreatGroupAsUnit}
                  onChange={setLocalTreatGroupAsUnit}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="勾选标签时默认级联包含子标签"
                  checked={localCascade}
                  onChange={setLocalCascade}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="跨面板合并分类（默认合并到此类标签最多的面板）"
                  checked={localCrossPanelMerge}
                  onChange={setLocalCrossPanelMerge}
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="生成 Sidebery 原生 Group 组标签（放入可折叠分组）"
                  checked={localCreateGroupTabs}
                  onChange={setLocalCreateGroupTabs}
                />
              </div>
            </div>

            {/* 3. Domain Merge Scheme */}
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <div className="mb-2 flex items-center gap-[0.4rem]">
                <Globe size={14} className="text-[var(--accent)]" />
                <label className="text-[0.8rem] font-semibold text-foreground">
                  同域名合并方案
                </label>
              </div>

              <div className="mb-[0.6rem] flex flex-wrap gap-[0.4rem]">
                {(
                  [
                    { id: "full", label: "匹配完整域名" },
                    { id: "suffix", label: "匹配域名后缀" },
                    { id: "keyword", label: "域名关键字匹配" },
                    { id: "custom", label: "自定义选项" },
                  ] as const
                ).map((mode) => (
                  <Button
                    key={mode.id}
                    type="button"
                    variant={localMatchMode === mode.id ? "subtle" : "outline"}
                    size="xs"
                    pill
                    aria-pressed={localMatchMode === mode.id}
                    onClick={() => setLocalMatchMode(mode.id)}
                  >
                    {mode.label}
                  </Button>
                ))}
              </div>

              {localMatchMode === "custom" && (
                <div className="mb-[0.6rem]">
                  <Input
                    type="text"
                    size="sm"
                    aria-label="自定义正则提取规则"
                    placeholder="自定义正则提取规则，如 (?:https?:\/\/)?([^\/]+)"
                    value={localCustomPattern}
                    onChange={(e) => setLocalCustomPattern(e.target.value)}
                    className="text-[0.78rem]"
                  />
                </div>
              )}

              <div className="flex items-center gap-2">
                <span className="text-[0.75rem] text-muted-foreground">同域名成组阈值:</span>
                <Input
                  type="number"
                  size="sm"
                  aria-label="同域名成组阈值"
                  min={1}
                  max={50}
                  value={localMinThreshold}
                  onChange={(e) => setLocalMinThreshold(Math.max(1, parseInt(e.target.value) || 2))}
                  className="w-[60px] px-[0.4rem] py-1 text-center text-[0.75rem]"
                />
                <span className="text-[0.75rem] text-muted-foreground">个标签</span>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.85rem]">
            <Button variant="ghost" size="xs" pill onClick={onClose}>
              取消
            </Button>
            <Button
              variant="solid"
              size="xs"
              pill
              onClick={handleSaveAndApply}
            >
              <Check size={13} />
              <span>保存并应用</span>
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}

export default DiffSettingsModal;
