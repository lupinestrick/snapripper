"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/store/useConfigStore";
import { toast } from "@/store/useFeedbackStore";
import { formatDisplayTime } from "@/utils/timeFormat";
import { matchClusterPolicyPreset, normalizeClusterPolicy } from "@/types/ai";
import {
  CONFIG_BACKUP_EXCLUDED_PATHS,
  CONFIG_SECTION_INFO,
  CONFIG_SECTION_IDS,
  type ConfigSectionId,
} from "@/types/backup";
import {
  buildConfigBackupFilename,
  serializeConfigBackup,
} from "@/services/configBackup";
import { buildCurrentConfigBackup } from "@/store/configBackupActions";
import { Download, ShieldCheck, X } from "lucide-react";

interface ConfigExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function downloadJsonFile(content: string, fileName: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke after the browser has had a chance to start the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ConfigExportModal({ isOpen, onClose }: ConfigExportModalProps) {
  const [selected, setSelected] = useState<ConfigSectionId[]>([...CONFIG_SECTION_IDS]);
  const rulesCount = useConfigStore((state) => state.rulesSettings.rules.length);
  const customProvidersCount = useConfigStore((state) => state.aiConfig.customProviders?.length ?? 0);
  const aiPrompts = useConfigStore((state) => state.aiPrompts);
  const taggingConfig = useConfigStore((state) => state.aiTaggingConfig);
  const domainMergeConfig = useConfigStore((state) => state.domainMergeConfig);
  const uiSettings = useConfigStore((state) => state.uiSettings);
  const setUISettings = useConfigStore((state) => state.setUISettings);
  const activeTheme = useConfigStore((state) => state.theme);
  const isCustomCluster = matchClusterPolicyPreset(normalizeClusterPolicy(uiSettings.clusterPolicy)) === "custom";
  const modifiedPromptCount = useMemo(
    () => Object.values(aiPrompts || {}).filter((v) => typeof v === "string" && v.trim().length > 0).length,
    [aiPrompts]
  );

  const sectionBadgeText = (id: ConfigSectionId): string => {
    switch (id) {
      case "appearance":
        return activeTheme;
      case "ui":
        return isCustomCluster ? "含自定义微簇" : "默认微簇预设";
      case "ai":
        return `${customProvidersCount} 个供应商`;
      case "prompts":
        return modifiedPromptCount > 0 ? `${modifiedPromptCount} 项已配置` : "默认";
      case "tagging":
        return taggingConfig?.enabled ? `已启用 · 词表 ${(taggingConfig.vocabulary || []).length}` : "未启用";
      case "rules":
        return `${rulesCount} 条`;
      case "process":
        return "整理与保护";
      case "domainMerge":
        return `阈值 ≥${domainMergeConfig.minThreshold || 2}`;
    }
  };

  // The modal stays mounted while closed; re-select every section on each open.
  useEffect(() => {
    if (isOpen) setSelected([...CONFIG_SECTION_IDS]);
  }, [isOpen]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggleSection = (id: ConfigSectionId) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleExport = () => {
    if (selected.length === 0) {
      toast.warning("请至少选择一个配置分区");
      return;
    }
    try {
      const envelope = buildCurrentConfigBackup(selected);
      const fileName = buildConfigBackupFilename();
      downloadJsonFile(serializeConfigBackup(envelope), fileName);
      setUISettings({ lastConfigBackupAt: Date.now() });
      toast.success(`已导出配置：${selected.length} 个分区`);
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "导出配置失败");
    }
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 140 }}>
        <Dialog.Content
          className="w-[min(620px,94vw)] max-h-[86vh]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.85rem]">
            <div className="flex items-center gap-2">
              <Download size={16} className="text-[var(--accent)]" />
              <Dialog.Title className="m-0 text-[0.95rem] font-semibold">
                导出配置备份
              </Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                pill
                aria-label="关闭导出"
                onClick={onClose}
                className="h-7 w-7 p-0 text-muted-foreground"
              >
                <X size={15} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          <div className="flex flex-col gap-[0.8rem] overflow-y-auto px-[1.15rem] py-4 text-[0.8rem]">
            <Dialog.Description className="m-0 rounded-[0.6rem] border border-[var(--border-subtle)] bg-muted px-3 py-[0.55rem] leading-[1.55] text-muted-foreground">
              选择要写入备份文件的分区。导入时可逐分区恢复，不会覆盖未选择的配置。
            </Dialog.Description>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground">
                配置分区
              </span>
              <div className="flex items-center gap-[0.4rem]">
                <Badge variant="outline" size="sm" className="text-[0.68rem]">
                  {selected.length} / {CONFIG_SECTION_IDS.length}
                </Badge>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => setSelected([...CONFIG_SECTION_IDS])}
                >
                  全选
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={() => setSelected([])}
                >
                  清空
                </Button>
              </div>
            </div>

            <div className="flex flex-col overflow-hidden rounded-[0.65rem] border border-[var(--border-subtle)]">
              {CONFIG_SECTION_IDS.map((id, index) => {
                const info = CONFIG_SECTION_INFO[id];
                return (
                  <div
                    key={id}
                    className={cn(
                      "flex items-start gap-[0.6rem] px-3 py-[0.6rem]",
                      index > 0 && "border-t border-[var(--border-subtle)]",
                      selectedSet.has(id) ? "bg-muted" : "bg-transparent"
                    )}
                  >
                    <Checkbox
                      checked={selectedSet.has(id)}
                      onChange={() => toggleSection(id)}
                      ariaLabel={`包含${info.label}`}
                      className="mt-px"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center justify-between gap-[0.4rem] font-[550] text-foreground">
                        <span>{info.label}</span>
                        <Badge variant="subtle" size="sm" className="shrink-0 text-[0.66rem]">
                          {sectionBadgeText(id)}
                        </Badge>
                      </span>
                      <span className="leading-[1.45] text-muted-foreground">
                        {info.description}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              role="note"
              className="flex items-start gap-2 rounded-[0.6rem] border border-[var(--border-subtle)] bg-muted px-3 py-[0.6rem] leading-[1.5] text-muted-foreground"
            >
              <ShieldCheck
                size={14}
                className="mt-px shrink-0 text-[var(--success,var(--accent))]"
              />
              <div>
                <strong className="text-foreground">不会导出敏感数据。</strong>{" "}
                默认排除：{CONFIG_BACKUP_EXCLUDED_PATHS.slice(0, 3).join("、")} 等共{" "}
                {CONFIG_BACKUP_EXCLUDED_PATHS.length} 项，包括全部 API 密钥、用量统计、设备状态与模型缓存。
              </div>
            </div>
          </div>

          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
            <span className="text-[0.72rem] text-muted-foreground">
              上次配置备份：
              {uiSettings.lastConfigBackupAt
                ? formatDisplayTime(uiSettings.lastConfigBackupAt, uiSettings.timeDisplayFormat)
                : "尚未备份"}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="solid"
                size="sm"
                onClick={handleExport}
                disabled={selected.length === 0}
              >
                <Download size={13} />
                导出配置
              </Button>
            </div>
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
