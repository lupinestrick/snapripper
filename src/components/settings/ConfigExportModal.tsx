"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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
              <Download size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600, margin: 0 }}>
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
              gap: "0.8rem",
              fontSize: "0.8rem",
            }}
          >
            <Dialog.Description
              style={{
                margin: 0,
                padding: "0.55rem 0.75rem",
                borderRadius: "0.6rem",
                backgroundColor: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-muted)",
                lineHeight: 1.55,
              }}
            >
              选择要写入备份文件的分区。导入时可逐分区恢复，不会覆盖未选择的配置。
            </Dialog.Description>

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
                配置分区
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem" }}>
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

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                borderRadius: "0.65rem",
                border: "1px solid var(--border-subtle)",
                overflow: "hidden",
              }}
            >
              {CONFIG_SECTION_IDS.map((id, index) => {
                const info = CONFIG_SECTION_INFO[id];
                return (
                  <div
                    key={id}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "0.6rem",
                      padding: "0.6rem 0.75rem",
                      borderTop: index === 0 ? "none" : "1px solid var(--border-subtle)",
                      backgroundColor: selectedSet.has(id)
                        ? "var(--bg-subtle)"
                        : "transparent",
                    }}
                  >
                    <Checkbox
                      checked={selectedSet.has(id)}
                      onChange={() => toggleSection(id)}
                      ariaLabel={`包含${info.label}`}
                      style={{ marginTop: 1 }}
                    />
                    <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                      <span
                        style={{
                          fontWeight: 550,
                          color: "var(--text-main)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.4rem",
                        }}
                      >
                        <span>{info.label}</span>
                        <Badge variant="subtle" size="sm" style={{ fontSize: "0.66rem", flexShrink: 0 }}>
                          {sectionBadgeText(id)}
                        </Badge>
                      </span>
                      <span style={{ color: "var(--text-muted)", lineHeight: 1.45 }}>
                        {info.description}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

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
              <div>
                <strong style={{ color: "var(--text-main)" }}>不会导出敏感数据。</strong>{" "}
                默认排除：{CONFIG_BACKUP_EXCLUDED_PATHS.slice(0, 3).join("、")} 等共{" "}
                {CONFIG_BACKUP_EXCLUDED_PATHS.length} 项，包括全部 API 密钥、用量统计、设备状态与模型缓存。
              </div>
            </div>
          </div>

          <footer
            style={{
              padding: "0.75rem 1.15rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.5rem",
              flexWrap: "wrap",
              flexShrink: 0,
            }}
          >
            <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
              上次配置备份：
              {uiSettings.lastConfigBackupAt
                ? formatDisplayTime(uiSettings.lastConfigBackupAt, uiSettings.timeDisplayFormat)
                : "尚未备份"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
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
