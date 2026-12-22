"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { SegmentGroup } from "@/components/ui/segment-group";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { toast } from "@/store/useFeedbackStore";
import {
  CONFIG_SECTION_INFO,
  CONFIG_SECTION_IDS,
  type ConfigSectionId,
} from "@/types/backup";
import {
  applyConfigSections,
  CONFIG_BACKUP_MAX_FILE_SIZE,
  parseBackupJson,
  previewConfigImport,
} from "@/services/configBackup";
import { getRuleValidationContext, type RuleImportMode } from "@/services/ruleValidation";
import { useRulesUndoStore } from "@/store/useRulesUndoStore";
import { RuleImportModal } from "@/components/rules/RuleImportModal";
import { AlertTriangle, CheckCircle2, FileJson, ShieldCheck, Upload, X } from "lucide-react";

export interface ConfigImportSource {
  fileName: string;
  raw: string;
}

interface ConfigImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  source: ConfigImportSource;
}

function rulesCountOf(raw: unknown): number {
  if (Array.isArray(raw)) return raw.length;
  if (raw && typeof raw === "object" && Array.isArray((raw as { rules?: unknown }).rules)) {
    return (raw as { rules: unknown[] }).rules.length;
  }
  return 0;
}

export function ConfigImportModal({ isOpen, onClose, source }: ConfigImportModalProps) {
  const [activeSource, setActiveSource] = useState<ConfigImportSource>(source);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setShowRulesImport(false);
      return;
    }
    setActiveSource(source);
    setIsDragOver(false);
    setShowRulesImport(false);
  }, [isOpen, source]);

  const parsed = useMemo(() => parseBackupJson(activeSource.raw), [activeSource.raw]);
  const envelope = parsed.kind === "config" ? parsed.envelope : null;

  const [selectedSections, setSelectedSections] = useState<ConfigSectionId[]>(() =>
    envelope
      ? CONFIG_SECTION_IDS.filter(
          (id) => (envelope.sections as Record<string, unknown>)[id] !== undefined
        )
      : []
  );

  useEffect(() => {
    setSelectedSections(
      envelope
        ? CONFIG_SECTION_IDS.filter(
            (id) => (envelope.sections as Record<string, unknown>)[id] !== undefined
          )
        : []
    );
  }, [envelope]);

  const handleReplaceFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > CONFIG_BACKUP_MAX_FILE_SIZE) {
      toast.error("文件过大，超过 5MB 上限");
      return;
    }
    try {
      const raw = await file.text();
      setActiveSource({ fileName: file.name, raw });
    } catch {
      toast.error("读取文件失败");
    }
  };
  const [ruleMode, setRuleMode] = useState<RuleImportMode>("merge");
  const [showRulesImport, setShowRulesImport] = useState(false);

  const currentConfig = useConfigStore.getState();
  const snapshotContext = useMemo(
    () => getRuleValidationContext(useSnapshotStore.getState().rawSnapshot),
    [isOpen]
  );
  const preview = useMemo(() => {
    if (!envelope) return null;
    return previewConfigImport(currentConfig, envelope, snapshotContext, selectedSections);
  }, [envelope, snapshotContext, selectedSections]);

  const selectedSet = useMemo(() => new Set(selectedSections), [selectedSections]);
  const toggleSection = (id: ConfigSectionId) => {
    setSelectedSections((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const canApply = Boolean(
    envelope && preview && preview.errors.length === 0 && selectedSections.length > 0
  );

  const handleApply = () => {
    if (!envelope || !preview || preview.errors.length > 0) return;

    const context = getRuleValidationContext(useSnapshotStore.getState().rawSnapshot);
    const { rules: incomingRules, ...nonRuleSections } = envelope.sections;
    const chosenRules = selectedSet.has("rules");
    const sectionsToApply: Partial<Record<ConfigSectionId, unknown>> = {};
    for (const id of selectedSections) {
      if (id === "rules") continue;
      sectionsToApply[id] = (envelope.sections as Record<string, unknown>)[id];
    }

    const rulesPlan = chosenRules && incomingRules !== undefined
      ? applyConfigSections(useConfigStore.getState(), { rules: incomingRules }, {
          mode: ruleMode,
          context,
        })
      : null;

    const applyErrors = [...preview.errors, ...(rulesPlan?.errors ?? [])];
    if (applyErrors.length > 0) {
      toast.error(`无法导入：存在 ${applyErrors.length} 项错误`);
      return;
    }

    void nonRuleSections; // normalize happens inside applyConfigSections below.

    // Non-rule sections first (process may mirror into rulesSettings).
    const nonRulePlan = applyConfigSections(useConfigStore.getState(), sectionsToApply, {
      mode: ruleMode,
      context,
    });
    if (Object.keys(nonRulePlan.patch).length > 0) {
      useConfigStore.getState().applyConfigPatch(nonRulePlan.patch);
    }

    // Rules last, via the undo store, so nothing overwrites them.
    let rulesChanged = false;
    if (rulesPlan?.patch.rulesSettings) {
      const base = useConfigStore.getState().rulesSettings;
      const target = { ...base, ...rulesPlan.patch.rulesSettings };
      rulesChanged = useRulesUndoStore.getState().applyChange(target, "导入配置备份");
    }

    const summary = [
      `${selectedSections.length} 个分区`,
      chosenRules && rulesChanged ? "规则已更新（可撤销）" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    toast.success(`已导入配置备份：${summary}`);
    onClose();
  };

  const headerTitle = envelope ? "导入配置备份" : "请选择要导入的文件";

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 140 }}>
        <Dialog.Content
          style={{
            width: "min(620px, 94vw)",
            maxHeight: "86vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            backgroundColor: "var(--bg-card)",
            color: "var(--text-main)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            boxShadow: "0 20px 40px rgba(0, 0, 0, 0.45)",
          }}
        >
          <header
            style={{
              padding: "0.85rem 1.15rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <Upload size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600, margin: 0 }}>
                {headerTitle}
              </Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                pill
                aria-label="关闭导入"
                onClick={onClose}
                style={{ width: 28, height: 28, padding: 0, color: "var(--text-muted)" }}
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              void handleReplaceFile(e.dataTransfer.files?.[0]);
            }}
            style={{
              padding: "1rem 1.15rem",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "0.8rem",
              fontSize: "0.8rem",
              outline: isDragOver ? "2px dashed var(--accent)" : "none",
              outlineOffset: "-6px",
              transition: "outline 0.12s ease",
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={(e) => {
                void handleReplaceFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Dialog.Description
              style={{
                margin: 0,
                padding: "0.55rem 0.75rem",
                borderRadius: "0.6rem",
                backgroundColor: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-muted)",
                lineHeight: 1.55,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "0.5rem",
                flexWrap: "wrap",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minWidth: 0, overflowWrap: "anywhere", fontWeight: 500 }}>
                <FileJson size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span>{activeSource.fileName}</span>
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                {envelope && (
                  <span style={{ fontSize: "0.72rem" }}>
                    版本 v{envelope.version}
                    {envelope.exportedAt ? ` · 导出于 ${envelope.exportedAt}` : ""}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => fileInputRef.current?.click()}
                  style={{ fontSize: "0.7rem", height: 22, padding: "0 8px" }}
                >
                  重新选择文件
                </Button>
              </span>
            </Dialog.Description>

            {parsed.kind === "unknown" && (
              <div
                role="alert"
                style={{
                  padding: "0.65rem 0.8rem",
                  borderRadius: "0.6rem",
                  backgroundColor: "var(--danger-subtle)",
                  border: "1px solid var(--danger-border)",
                  color: "var(--danger)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.35rem",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 600 }}>
                  <AlertTriangle size={14} />
                  <span>无法识别此文件</span>
                </div>
                <div style={{ fontSize: "0.75rem" }}>{parsed.error}</div>
              </div>
            )}

            {parsed.kind === "credentials" && (
              <div
                role="note"
                style={{
                  padding: "0.65rem 0.8rem",
                  borderRadius: "0.6rem",
                  backgroundColor: "var(--warning-subtle)",
                  border: "1px solid var(--warning-border)",
                  color: "var(--warning)",
                  fontSize: "0.78rem",
                  lineHeight: 1.55,
                }}
              >
                这是加密凭据备份，请使用凭据导入功能（需要设置密码）。
              </div>
            )}

            {parsed.kind === "snapshot-data" && (
              <div
                role="note"
                style={{
                  padding: "0.65rem 0.8rem",
                  borderRadius: "0.6rem",
                  backgroundColor: "var(--warning-subtle)",
                  border: "1px solid var(--warning-border)",
                  color: "var(--warning)",
                  fontSize: "0.78rem",
                  lineHeight: 1.55,
                }}
              >
                这是快照数据备份，请在工作台文件菜单中导入。
              </div>
            )}

            {(parsed.kind === "legacy-rules" || parsed.kind === "rules") && (
              <div
                role="note"
                style={{
                  padding: "0.65rem 0.8rem",
                  borderRadius: "0.6rem",
                  backgroundColor: "var(--accent-subtle)",
                  border: "1px solid var(--accent-border)",
                  color: "var(--accent-text)",
                  fontSize: "0.78rem",
                  lineHeight: 1.55,
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                }}
              >
                <span>
                  这是仅含规则的备份文件（{rulesCountOf(parsed.kind === "legacy-rules" ? parsed.settings : parsed.envelope.settings)} 条规则），
                  请使用规则导入（支持合并 / 替换，并可撤销）。
                </span>
                <span>
                  <Button
                    variant="solid"
                    size="xs"
                    onClick={() => setShowRulesImport(true)}
                  >
                    打开规则导入
                  </Button>
                </span>
              </div>
            )}

            {preview && envelope && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <span style={{ fontWeight: 600, color: "var(--text-main)" }}>
                    选择要导入的分区
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                    <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem" }}>
                      {selectedSections.length} / {preview.available.length}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setSelectedSections([...preview.available])}
                    >
                      全选
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => setSelectedSections([])}
                    >
                      清空
                    </Button>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    borderRadius: "0.65rem",
                    border: "1px solid var(--border-subtle)",
                    overflow: "hidden",
                  }}
                >
                  {preview.available.map((id, index) => {
                    const info = CONFIG_SECTION_INFO[id];
                    const summary = preview.summaries[id];
                    return (
                      <div
                        key={id}
                        style={{
                          display: "flex",
                          alignItems: "flex-start",
                          gap: "0.6rem",
                          padding: "0.6rem 0.75rem",
                          borderTop: index === 0 ? "none" : "1px solid var(--border-subtle)",
                          backgroundColor: selectedSet.has(id) ? "var(--bg-subtle)" : "transparent",
                        }}
                      >
                        <Checkbox
                          checked={selectedSet.has(id)}
                          onChange={() => toggleSection(id)}
                          ariaLabel={`导入${info.label}`}
                          style={{ marginTop: 1 }}
                        />
                        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                          <span
                            style={{
                              fontWeight: 550,
                              color: "var(--text-main)",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.4rem",
                              flexWrap: "wrap",
                            }}
                          >
                            {info.label}
                            {summary && (
                              <Badge variant="outline" size="sm" style={{ fontSize: "0.66rem" }}>
                                {summary}
                              </Badge>
                            )}
                          </span>
                          <span style={{ color: "var(--text-muted)", lineHeight: 1.45 }}>
                            {info.description}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {selectedSet.has("rules") && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                    <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", fontWeight: 500 }}>
                      规则导入方式
                    </span>
                    <SegmentGroup
                      fullWidth
                      size="sm"
                      ariaLabel="规则导入方式"
                      value={ruleMode}
                      onChange={(val) => setRuleMode(val as RuleImportMode)}
                      options={[
                        { value: "merge", label: "合并 · 保留现有规则" },
                        { value: "replace", label: "替换 · 使用文件规则" },
                      ]}
                    />
                    <span style={{ fontSize: "0.72rem", color: "var(--text-muted)", lineHeight: 1.5 }}>
                      {ruleMode === "merge"
                        ? "仅新增文件中不存在的规则 ID；已有规则保留，优先级不变。"
                        : "用文件中的规则替换现有规则列表（全局设置以文件为准）。"}
                    </span>
                  </div>
                )}

                {preview.errors.length > 0 && (
                  <div
                    role="alert"
                    style={{
                      padding: "0.65rem 0.8rem",
                      borderRadius: "0.6rem",
                      backgroundColor: "var(--danger-subtle)",
                      border: "1px solid var(--danger-border)",
                      color: "var(--danger)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.35rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 600 }}>
                      <AlertTriangle size={14} />
                      <span>校验未通过（{preview.errors.length} 项），暂时无法导入</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.75rem" }}>
                      {preview.errors.map((message, i) => (
                        <div key={i} style={{ overflowWrap: "anywhere" }}>· {message}</div>
                      ))}
                    </div>
                  </div>
                )}

                {preview.warnings.length > 0 && (
                  <div
                    role="status"
                    style={{
                      padding: "0.65rem 0.8rem",
                      borderRadius: "0.6rem",
                      backgroundColor: "var(--warning-subtle)",
                      border: "1px solid var(--warning-border)",
                      color: "var(--warning)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.35rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 600 }}>
                      <AlertTriangle size={14} />
                      <span>注意（{preview.warnings.length} 项）</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.75rem" }}>
                      {preview.warnings.map((message, i) => (
                        <div key={i} style={{ overflowWrap: "anywhere" }}>· {message}</div>
                      ))}
                    </div>
                  </div>
                )}

                <div
                  role="note"
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    padding: "0.6rem 0.75rem",
                    borderRadius: "0.6rem",
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-subtle)",
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  <ShieldCheck
                    size={14}
                    style={{ color: "var(--success, var(--accent))", flexShrink: 0, marginTop: 1 }}
                  />
                  <span>
                    本机 API 密钥不会被文件覆盖；规则导入后可通过规则页的撤销按钮一次撤回。
                  </span>
                </div>
              </>
            )}
          </div>

          <footer
            style={{
              padding: "0.75rem 1.15rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: "0.5rem",
              flexShrink: 0,
            }}
          >
            <Button variant="ghost" size="sm" onClick={onClose}>
              取消
            </Button>
            {envelope && preview && preview.errors.length === 0 && (
              <Button variant="solid" size="sm" onClick={handleApply} disabled={!canApply}>
                <CheckCircle2 size={13} />
                确认导入
              </Button>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>

      {showRulesImport && (parsed.kind === "legacy-rules" || parsed.kind === "rules") && (
        <RuleImportModal
          source={{ name: activeSource.fileName, json: activeSource.raw }}
          onClose={() => {
            setShowRulesImport(false);
            onClose();
          }}
        />
      )}
    </Dialog.Root>
  );
}
