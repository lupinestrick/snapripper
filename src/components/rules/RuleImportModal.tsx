"use client";

import { useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Badge } from "@/components/ui/badge";
import { UnifiedSelect } from "@/components/ui/select";
import { useConfigStore } from "@/store/useConfigStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useRulesUndoStore } from "@/store/useRulesUndoStore";
import { toast } from "@/store/useFeedbackStore";
import { getRuleValidationContext, parseRulesImport, prepareRulesImport, type RuleImportMode } from "@/services/ruleValidation";
import { parseBackupJson } from "@/services/configBackup";
import { Upload, FileJson, AlertTriangle, CheckCircle2, X } from "lucide-react";

export function RuleImportModal({ source, onClose }: {
  source: { name: string; json: string };
  onClose: () => void;
}) {
  const [mode, setMode] = useState<RuleImportMode>("merge");
  const current = useConfigStore(s => s.rulesSettings);
  const snapshot = useSnapshotStore(s => s.rawSnapshot);
  const parsed = useMemo(() => parseRulesImport(source.json, getRuleValidationContext(snapshot)), [source.json, snapshot]);
  const backupKind = useMemo(() => parseBackupJson(source.json).kind, [source.json]);
  const plan = parsed.settings ? prepareRulesImport(current, parsed.settings, mode) : null;
  const errors = parsed.issues.filter(issue => issue.severity === "error");
  const warnings = parsed.issues.filter(issue => issue.severity === "warning");
  const apply = () => {
    const fresh = parseRulesImport(source.json, getRuleValidationContext(useSnapshotStore.getState().rawSnapshot));
    if (!fresh.valid || !fresh.settings) { toast.warning("快照或校验结果已变化，请重新检查导入文件"); return; }
    const next = prepareRulesImport(useConfigStore.getState().rulesSettings, fresh.settings, mode);
    const changed = useRulesUndoStore.getState().applyChange(next.settings, mode === "merge" ? "合并导入规则" : "替换导入规则");
    if (changed) toast.success("规则导入成功，可撤销本次操作");
    else toast.info("没有需要导入的变更");
    onClose();
  };
  return (
    <Dialog.Root open onOpenChange={open => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 140 }}>
        <Dialog.Content
          style={{
            width: "min(560px, 94vw)",
            maxHeight: "84vh",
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
                校验并导入规则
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
            style={{
              padding: "1rem 1.15rem",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "0.85rem",
              fontSize: "0.8rem",
            }}
          >
            <Dialog.Description
              style={{
                margin: 0,
                padding: "0.55rem 0.75rem",
                borderRadius: "0.6rem",
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.5rem",
                flexWrap: "wrap",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minWidth: 0, overflowWrap: "anywhere", fontWeight: 500 }}>
                <FileJson size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span>{source.name}</span>
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem" }}>
                  {backupKind === "rules" ? "规则备份 v1" : backupKind === "legacy-rules" ? "旧版规则文件" : backupKind === "config" ? "配置备份" : "未知格式"}
                </Badge>
                <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem" }}>
                  当前 {current.rules.length} 条规则
                </Badge>
              </span>
            </Dialog.Description>

            {errors.length > 0 && (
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
                  <span>校验未通过（{errors.length} 项），未修改现有规则</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.75rem" }}>
                  {errors.map((issue, i) => (
                    <div key={i} style={{ overflowWrap: "anywhere" }}>
                      · {issue.path}：{issue.message}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {warnings.length > 0 && (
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
                  <span>注意（{warnings.length} 项）</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", fontSize: "0.75rem" }}>
                  {warnings.map((issue, i) => (
                    <div key={i} style={{ overflowWrap: "anywhere" }}>
                      · {issue.path}：{issue.message}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {parsed.valid && plan && (
              <>
                <UnifiedSelect
                  label="导入方式"
                  value={mode}
                  onChange={value => setMode(value as RuleImportMode)}
                  controlWidth="100%"
                  options={[
                    { value: "merge", label: "合并 · 保留现有规则及设置" },
                    { value: "replace", label: "替换 · 使用文件中的规则及设置" },
                  ]}
                />

                <div
                  role="status"
                  style={{
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.6rem",
                    backgroundColor: mode === "replace" ? "var(--warning-subtle)" : "var(--accent-subtle)",
                    border: `1px solid ${mode === "replace" ? "var(--warning-border)" : "var(--accent-border)"}`,
                    color: mode === "replace" ? "var(--warning)" : "var(--accent-text)",
                    fontSize: "0.75rem",
                    lineHeight: 1.5,
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.25rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 600 }}>
                    {mode === "replace" ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                    <span>
                      {mode === "merge"
                        ? `新增 ${plan.addedCount} 条，跳过 ${plan.skippedCount} 条同 ID 规则；现有版本及其优先级不变。`
                        : `将现有 ${current.rules.length} 条替换为 ${plan.addedCount} 条规则，导入文件中的全局设置。`}
                    </span>
                  </div>
                  {mode === "replace" && (
                    <div style={{ opacity: 0.9 }}>
                      这会覆盖现有规则列表。确认后可在本次会话中撤销；后续编辑规则后不再撤销旧操作。
                    </div>
                  )}
                </div>

                <div
                  style={{
                    borderRadius: "0.65rem",
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-surface)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      padding: "0.45rem 0.75rem",
                      borderBottom: "1px solid var(--border-subtle)",
                      fontSize: "0.72rem",
                      fontWeight: 600,
                      color: "var(--text-muted)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>文件内规则列表</span>
                    <span>{parsed.settings!.rules.length} 条</span>
                  </div>
                  <div style={{ maxHeight: "200px", overflowY: "auto", padding: "0.4rem", display: "flex", flexDirection: "column", gap: "0.3rem" }}>
                    {parsed.settings!.rules.map(rule => (
                      <div
                        key={rule.id}
                        style={{
                          padding: "0.4rem 0.6rem",
                          borderRadius: "0.45rem",
                          backgroundColor: "var(--bg-card)",
                          border: "1px solid var(--border-subtle)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                        }}
                      >
                        <span style={{ fontSize: "0.78rem", fontWeight: 500, overflowWrap: "anywhere" }}>
                          {rule.name}
                        </span>
                        <Badge variant="subtle" size="sm" style={{ fontFamily: "monospace", fontSize: "0.66rem", flexShrink: 0 }}>
                          {rule.id}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <footer
            style={{
              padding: "0.8rem 1.15rem",
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.5rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              flexShrink: 0,
            }}
          >
            <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
            <Button variant="solid" size="sm" disabled={!parsed.valid || backupKind === "config"} onClick={apply}>
              {backupKind === "config" ? "请到系统设置导入" : mode === "merge" ? "确认合并导入" : "确认替换导入"}
            </Button>
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
