"use client";

import React, { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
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
    crossPanelMerge,
    setCrossPanelMerge,
    createGroupTabs,
    setCreateGroupTabs,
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
      crossPanelMerge,
      createGroupTabs,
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
        crossPanelMerge: useConfigStore.getState().crossPanelMerge,
        createGroupTabs: useConfigStore.getState().createGroupTabs,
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
    setCrossPanelMerge(draft.crossPanelMerge);
    setCreateGroupTabs(draft.createGroupTabs);

    onSave?.();
    onClose();
  };

  if (!isOpen) return null;

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner style={{ zIndex: 120 }}>
        <Dialog.Content
          style={{
            maxWidth: "540px",
            width: "92vw",
            maxHeight: "85vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 40px rgba(0,0,0,0.5)",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "0.85rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: "var(--bg-surface)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <SlidersHorizontal size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600 }}>处理与整理设置</Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} style={{ color: "var(--text-muted)", padding: "4px" }}>
                <X size={16} />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Body */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: "1.25rem",
              display: "flex",
              flexDirection: "column",
              gap: "1.25rem",
            }}
          >
            {/* 1. Scope Option */}
            <div>
              <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.5rem" }}>
                应用范围
              </label>
              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.6rem" }}>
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
                    onClick={() => setLocalScope(opt.id)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>

              {localScope === "selected" && panels.length > 0 && (
                <div
                  style={{
                    padding: "0.65rem 0.85rem",
                    borderRadius: "0.65rem",
                    backgroundColor: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.45rem",
                    maxHeight: "130px",
                    overflowY: "auto",
                  }}
                >
                  <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>选择要参与处理的面板:</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                    {panels.map((p) => {
                      const isChecked = localSelectedPanels.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleTogglePanelSelect(p.id)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.3rem",
                            padding: "0.26rem 0.65rem",
                            borderRadius: "9999px",
                            fontSize: "0.74rem",
                            border: "1px solid",
                            borderColor: isChecked ? "var(--accent-border)" : "var(--border-subtle)",
                            backgroundColor: isChecked ? "var(--accent-subtle)" : "var(--bg-card)",
                            color: isChecked ? "var(--accent-text)" : "var(--text-muted)",
                            cursor: "pointer",
                          }}
                        >
                          <Check size={11} style={{ opacity: isChecked ? 1 : 0.25 }} />
                          <span>{p.name || p.id}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 2. Organization Settings */}
            <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "1rem" }}>
              <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.6rem" }}>
                标签整理常规设置
              </label>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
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
            <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "1rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", marginBottom: "0.5rem" }}>
                <Globe size={14} style={{ color: "var(--accent)" }} />
                <label style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-main)" }}>
                  同域名合并方案
                </label>
              </div>

              <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", marginBottom: "0.6rem" }}>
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
                    onClick={() => setLocalMatchMode(mode.id)}
                  >
                    {mode.label}
                  </Button>
                ))}
              </div>

              {localMatchMode === "custom" && (
                <div style={{ marginBottom: "0.6rem" }}>
                  <Input
                    type="text"
                    size="sm"
                    placeholder="自定义正则提取规则，如 (?:https?:\/\/)?([^\/]+)"
                    value={localCustomPattern}
                    onChange={(e) => setLocalCustomPattern(e.target.value)}
                    style={{ fontSize: "0.78rem" }}
                  />
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>同域名成组阈值:</span>
                <Input
                  type="number"
                  size="sm"
                  min={1}
                  max={50}
                  value={localMinThreshold}
                  onChange={(e) => setLocalMinThreshold(Math.max(1, parseInt(e.target.value) || 2))}
                  style={{
                    width: "60px",
                    padding: "0.25rem 0.4rem",
                    fontSize: "0.75rem",
                    textAlign: "center",
                  }}
                />
                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>个标签</span>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              padding: "0.85rem 1.25rem",
              borderTop: "1px solid var(--border-subtle)",
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: "0.5rem",
              backgroundColor: "var(--bg-surface)",
            }}
          >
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
