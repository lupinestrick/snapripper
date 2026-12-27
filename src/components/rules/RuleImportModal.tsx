"use client";

import { useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Badge } from "@/components/ui/badge";
import { UnifiedSelect } from "@/components/ui/select";
import { cn } from "@/lib/utils";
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
          className="max-h-[84vh] w-[min(560px,94vw)] rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_40px_rgba(0,0,0,0.45)]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.85rem]">
            <div className="flex items-center gap-2">
              <Upload size={16} className="text-[var(--accent)]" />
              <Dialog.Title className="m-0 text-[0.95rem] font-semibold">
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
                className="h-7 w-7 p-0 text-muted-foreground"
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          <div className="flex flex-col gap-[0.85rem] overflow-y-auto px-[1.15rem] py-4 text-[0.8rem]">
            <Dialog.Description className="m-0 flex flex-wrap items-center justify-between gap-2 rounded-[0.6rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-[0.55rem]">
              <span className="inline-flex min-w-0 items-center gap-[0.4rem] font-medium wrap-anywhere">
                <FileJson size={14} className="shrink-0 text-[var(--accent)]" />
                <span>{source.name}</span>
              </span>
              <span className="inline-flex items-center gap-[0.4rem]">
                <Badge variant="outline" size="sm" className="text-[0.68rem]">
                  {backupKind === "rules" ? "规则备份 v1" : backupKind === "legacy-rules" ? "旧版规则文件" : backupKind === "config" ? "配置备份" : "未知格式"}
                </Badge>
                <Badge variant="outline" size="sm" className="text-[0.68rem]">
                  当前 {current.rules.length} 条规则
                </Badge>
              </span>
            </Dialog.Description>

            {errors.length > 0 && (
              <div
                role="alert"
                className="flex flex-col gap-[0.35rem] rounded-[0.6rem] border border-[var(--danger-border)] bg-[var(--danger-subtle)] px-[0.8rem] py-[0.65rem] text-[var(--danger)]"
              >
                <div className="flex items-center gap-[0.4rem] font-semibold">
                  <AlertTriangle size={14} />
                  <span>校验未通过（{errors.length} 项），未修改现有规则</span>
                </div>
                <div className="flex flex-col gap-[0.2rem] text-[0.75rem]">
                  {errors.map((issue, i) => (
                    <div key={i} className="wrap-anywhere">
                      · {issue.path}：{issue.message}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {warnings.length > 0 && (
              <div
                role="status"
                className="flex flex-col gap-[0.35rem] rounded-[0.6rem] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-[0.8rem] py-[0.65rem] text-[var(--warning)]"
              >
                <div className="flex items-center gap-[0.4rem] font-semibold">
                  <AlertTriangle size={14} />
                  <span>注意（{warnings.length} 项）</span>
                </div>
                <div className="flex flex-col gap-[0.2rem] text-[0.75rem]">
                  {warnings.map((issue, i) => (
                    <div key={i} className="wrap-anywhere">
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
                  className={cn(
                    "flex flex-col gap-1 rounded-[0.6rem] border px-3 py-[0.55rem] text-[0.75rem] leading-[1.5]",
                    mode === "replace"
                      ? "border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]"
                      : "border-[var(--accent-border)] bg-accent text-accent-foreground"
                  )}
                >
                  <div className="flex items-center gap-[0.35rem] font-semibold">
                    {mode === "replace" ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                    <span>
                      {mode === "merge"
                        ? `新增 ${plan.addedCount} 条，跳过 ${plan.skippedCount} 条同 ID 规则；现有版本及其优先级不变。`
                        : `将现有 ${current.rules.length} 条替换为 ${plan.addedCount} 条规则，导入文件中的全局设置。`}
                    </span>
                  </div>
                  {mode === "replace" && (
                    <div className="opacity-90">
                      这会覆盖现有规则列表。确认后可在本次会话中撤销；后续编辑规则后不再撤销旧操作。
                    </div>
                  )}
                </div>

                <div className="overflow-hidden rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-[0.45rem] text-[0.72rem] font-semibold text-muted-foreground">
                    <span>文件内规则列表</span>
                    <span>{parsed.settings!.rules.length} 条</span>
                  </div>
                  <div className="flex max-h-[200px] flex-col gap-[0.3rem] overflow-y-auto p-[0.4rem]">
                    {parsed.settings!.rules.map(rule => (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between gap-2 rounded-[0.45rem] border border-[var(--border-subtle)] bg-card px-[0.6rem] py-[0.4rem]"
                      >
                        <span className="text-[0.78rem] font-medium wrap-anywhere">
                          {rule.name}
                        </span>
                        <Badge variant="subtle" size="sm" className="shrink-0 font-mono text-[0.66rem]">
                          {rule.id}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <footer className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.8rem]">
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
