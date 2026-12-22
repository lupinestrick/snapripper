"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSnapshotStore } from "@/store/useSnapshotStore";
import { useConfigStore } from "@/store/useConfigStore";
import { formatDisplayTime } from "@/utils/timeFormat";
import { serializeSnapshot } from "@/services/snapshotParser";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import {
  buildFilteredExportSnapshot,
  compareSnapshotsBaseline,
  computeSnapshotHealth,
  estimateSerializedBytes,
  formatTabsAsBookmarksHtml,
  formatTabsAsMarkdown,
  formatTabsAsPlainUrls,
  resolveExportPanelIds,
} from "@/services/snapshotDataService";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UnifiedTabs } from "@/components/ui/tabs";
import { Input, Textarea } from "@/components/ui/input";
import { PanelLoadBar } from "@/components/ui/PanelLoadBar";
import {
  buildSnapshotDataBackupFilename,
  buildCurrentSnapshotDataBackup,
  parseSnapshotDataBackup,
  restoreSnapshotDataBackup,
  serializeSnapshotDataBackup,
} from "@/services/snapshotDataBackup";
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileCode,
  FileJson,
  FileText,
  FolderArchive,
  GitCompare,
  Globe,
  RotateCcw,
  Database,
  FileArchive,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

interface SnapshotFileHopupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
}

function downloadTextFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // COR(68): Firefox/Safari may not have started the download yet; revoke later.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SnapshotFileHopupModal({ isOpen, onClose }: SnapshotFileHopupModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const snapshotDataFileInputRef = useRef<HTMLInputElement>(null);
  const {
    rawSnapshot,
    initialSnapshot,
    initialLoadedAt,
    fileName,
    rawFileSize,
    activeWindowId,
    rootNodes,
    duplicateUrls,
    undoStack,
    loadSnapshot,
    resetToInitialSnapshot,
    clearAllCache,
  } = useSnapshotStore();

  const { uiSettings, setUISettings } = useConfigStore();
  const [viewMode, setViewMode] = useState<"io" | "compare">("io");
  const [isDragOver, setIsDragOver] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteJsonText, setPasteJsonText] = useState("");

  // Export configuration
  const defaultExportBase = useMemo(
    () =>
      fileName
        ? `${fileName.replace(/\.json$/i, "")}-organized`
        : `sidebery-snapshot-${new Date().toISOString().slice(0, 10)}`,
    [fileName]
  );
  const [exportBaseName, setExportBaseName] = useState(defaultExportBase);
  const [scopeMode, setScopeMode] = useState<"all" | "selected">("all");
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]);
  const [dedupOnExport, setDedupOnExport] = useState(false);
  const [compactJson, setCompactJson] = useState(false);
  const [copiedType, setCopiedType] = useState<"txt" | "md" | null>(null);

  // Baseline comparison subview filter
  const [comparePanelFilter, setComparePanelFilter] = useState<string>("all");
  const [compareSearch, setCompareSearch] = useState("");

  useEffect(() => {
    if (isOpen) {
      setViewMode("io");
      setPasteMode(false);
      setIsDragOver(false);
      setExportBaseName(defaultExportBase);
      setScopeMode("all");
      setSelectedPanelIds([]);
      setDedupOnExport(false);
      setCompactJson(false);
      setComparePanelFilter("all");
      setCompareSearch("");
    }
  }, [isOpen, defaultExportBase, rawSnapshot]);

  const health = useMemo(
    () =>
      computeSnapshotHealth(
        isOpen ? rawSnapshot : null,
        isOpen ? rootNodes : [],
        duplicateUrls,
        activeWindowId
      ),
    [isOpen, rawSnapshot, rootNodes, duplicateUrls, activeWindowId]
  );

  const baselineDiff = useMemo(
    () =>
      compareSnapshotsBaseline(
        isOpen ? initialSnapshot : null,
        isOpen ? rawSnapshot : null,
        activeWindowId
      ),
    [isOpen, initialSnapshot, rawSnapshot, activeWindowId]
  );

  const resetSnapshotIdOnExport = Boolean(uiSettings?.resetSnapshotIdOnExport);
  const resetSnapshotTimeOnExport = Boolean(uiSettings?.resetSnapshotTimeOnExport);

  const exportPreview = useMemo(() => {
    if (!isOpen || !rawSnapshot || viewMode !== "io") return null;
    // COR(69): stale panel ids from a previous snapshot must not survive.
    const panelFilter = resolveExportPanelIds(
      scopeMode,
      selectedPanelIds,
      health.panelStats.map((p) => p.id)
    );
    const res = buildFilteredExportSnapshot(rawSnapshot, rootNodes, {
      activeWindowId,
      panelIds: panelFilter,
      dedupUrls: dedupOnExport,
    });
    // Size preview uses compact serialization only; the pretty JSON string is
    // produced on demand when downloading, so toggling compactJson stays cheap.
    const compactPreview = serializeSnapshot(res.snapshot, true, {
      resetId: resetSnapshotIdOnExport,
      resetTime: resetSnapshotTimeOnExport,
    });
    return {
      ...res,
      byteSize: estimateSerializedBytes(compactPreview),
    };
  }, [
    isOpen,
    rawSnapshot,
    rootNodes,
    activeWindowId,
    health.panelStats,
    viewMode,
    scopeMode,
    selectedPanelIds,
    dedupOnExport,
    resetSnapshotIdOnExport,
    resetSnapshotTimeOnExport,
  ]);

  const handleImportJson = async (content: string, sourceName: string) => {
    const trimmed = content.trim();
    if (!trimmed) {
      toast.warning("请提供有效的 JSON 内容");
      return;
    }

    if (rawSnapshot && (baselineDiff.hasChanges || undoStack.length > 0)) {
      const ok = await confirmAction({
        title: "覆盖当前快照确认",
        message: "当前工作台存在未保存或未导出的修改，导入新快照将覆盖当前状态并重置撤销记录。确定继续吗？",
        confirmLabel: "确认导入",
        destructive: true,
      });
      if (!ok) return;
    }

    try {
      loadSnapshot(trimmed, sourceName);
      setPasteMode(false);
      setPasteJsonText("");
      toast.success(`已载入快照「${sourceName}」`);
    } catch (err: any) {
      toast.error(err?.message || "解析快照失败");
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      handleImportJson(String(ev.target?.result || ""), file.name);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      handleImportJson(String(ev.target?.result || ""), file.name);
    };
    reader.readAsText(file);
  };

  const handleDownloadSnapshotData = () => {
    try {
      const envelope = buildCurrentSnapshotDataBackup();
      const filename = buildSnapshotDataBackupFilename();
      downloadTextFile(serializeSnapshotDataBackup(envelope), filename, "application/json");
      setUISettings({ lastSnapshotDataBackupAt: Date.now() });
      toast.success(`已导出快照数据包 ${filename}`);
    } catch (err: any) {
      toast.error(err?.message || "导出快照数据包失败");
    }
  };

  const handleImportSnapshotDataJson = async (content: string, sourceName: string) => {
    const parsed = parseSnapshotDataBackup(content);
    if (!parsed.ok) {
      // strict is off in this repo, so match the codebase's `any` error idiom
      // instead of relying on discriminated-union narrowing.
      toast.error((parsed as { error: string }).error);
      return;
    }

    const ok = await confirmAction({
      title: "导入快照数据包确认",
      message:
        "导入将以数据包替换当前快照（含 AI 标签与聊天记录），并重置撤销记录，当前未保存的修改将丢失。确定继续吗？",
      confirmLabel: "替换并导入",
      destructive: true,
    });
    if (!ok) return;

    const result = restoreSnapshotDataBackup(parsed.envelope);
    if (!result.ok) {
      toast.error(result.error || "恢复快照数据失败");
      return;
    }
    const allWarnings = [...(parsed.warnings || []), ...result.warnings];
    if (allWarnings.length > 0) {
      toast.warning(allWarnings.join("；"));
    }
    toast.success(`已载入快照数据包「${sourceName}」`);
  };

  const handleSnapshotDataFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      void handleImportSnapshotDataJson(String(ev.target?.result || ""), file.name);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleRestoreInitial = async () => {
    if (!baselineDiff.hasChanges) return;
    const ok = await confirmAction({
      title: "还原至最初导入原件",
      message: "确定将当前工作台恢复到最初导入时的快照状态吗？（还原操作本身可随时通过顶部「撤销」恢复）",
      confirmLabel: "确认还原",
      destructive: true,
    });
    if (!ok) return;
    const done = resetToInitialSnapshot();
    if (done) {
      setViewMode("io");
      toast.success("已还原至最初导入原件（AI 标签已按原快照剪枝保留）");
    }
  };

  const handleQuickClipboardImport = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        setPasteMode(true);
        toast.info("当前浏览器不支持直接读取剪贴板，请手动粘贴");
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast.warning("剪贴板内容为空");
        return;
      }
      await handleImportJson(text, `clipboard-snapshot-${new Date().toISOString().slice(0, 10)}.json`);
    } catch {
      setPasteMode(true);
      toast.info("未能读取剪贴板权限，请手动粘贴 JSON");
    }
  };

  const handleClearCache = async () => {
    const ok = await confirmAction({
      title: "清空本地快照缓存",
      message: "确定清空当前载入的快照、AI 对话历史与撤消缓存吗？（规则配置与 API 密钥将被保留）",
      confirmLabel: "确认清空",
      destructive: true,
    });
    if (!ok) return;
    clearAllCache();
    toast.info("已清空本地快照缓存");
    onClose();
  };

  const toggleExportPanel = (panelId: string) => {
    setSelectedPanelIds((prev) =>
      prev.includes(panelId) ? prev.filter((id) => id !== panelId) : [...prev, panelId]
    );
  };

  const cleanBaseName = (exportBaseName.trim() || "sidebery-snapshot").replace(/\.(json|md|html|txt)$/i, "");

  const handleDownloadJson = () => {
    if (!exportPreview) return;
    const jsonString = serializeSnapshot(exportPreview.snapshot, compactJson, {
      resetId: resetSnapshotIdOnExport,
      resetTime: resetSnapshotTimeOnExport,
    });
    downloadTextFile(jsonString, `${cleanBaseName}.json`, "application/json");
    toast.success(`已导出 ${cleanBaseName}.json`);
  };

  const handleDownloadMarkdown = () => {
    if (!exportPreview || !rawSnapshot) return;
    const md = formatTabsAsMarkdown(exportPreview.tabs, rawSnapshot.panels);
    downloadTextFile(md, `${cleanBaseName}.md`, "text/markdown;charset=utf-8");
    toast.success(`已导出 ${cleanBaseName}.md`);
  };

  const handleDownloadBookmarksHtml = () => {
    if (!exportPreview || !rawSnapshot) return;
    const html = formatTabsAsBookmarksHtml(exportPreview.tabs, rawSnapshot.panels);
    downloadTextFile(html, `${cleanBaseName}.html`, "text/html;charset=utf-8");
    toast.success(`已导出书签文件 ${cleanBaseName}.html`);
  };

  const handleCopyList = async (format: "txt" | "md") => {
    if (!exportPreview || !rawSnapshot) return;
    const output =
      format === "txt"
        ? formatTabsAsPlainUrls(exportPreview.tabs)
        : formatTabsAsMarkdown(exportPreview.tabs, rawSnapshot.panels);
    await navigator.clipboard.writeText(output);
    setCopiedType(format);
    toast.success(format === "txt" ? "已复制有效网址列表" : "已复制 Markdown 清单");
    setTimeout(() => setCopiedType(null), 1800);
  };

  const timeDisplayFormat = useConfigStore((s) => s.uiSettings?.timeDisplayFormat || "relative");
  const loadedTimeLabel = initialLoadedAt
    ? formatDisplayTime(initialLoadedAt, timeDisplayFormat, { timeOnly: true })
    : null;

  const filteredComparePanels = useMemo(() => {
    const q = compareSearch.trim().toLowerCase();
    return baselineDiff.panelDiffs
      .filter((p) => comparePanelFilter === "all" || p.panelId === comparePanelFilter)
      .filter((p) => {
        if (!q) return p.changeCount > 0;
        return (
          p.panelName.toLowerCase().includes(q) ||
          p.removedTabs.some((t) => (t.title + t.url).toLowerCase().includes(q)) ||
          p.movedInTabs.some((t) => (t.title + t.url).toLowerCase().includes(q)) ||
          p.newGroups.some((g) => (g.categoryName || g.tab.title || "").toLowerCase().includes(q))
        );
      });
  }, [baselineDiff.panelDiffs, comparePanelFilter, compareSearch]);

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner data-dialog-layout="classic" style={{ zIndex: 120 }}>
        <Dialog.Content
          style={{
            width: "94vw",
            maxWidth: "880px",
            maxHeight: "88vh",
            backgroundColor: "var(--bg-card)",
            border: "1px solid var(--border-card)",
            borderRadius: "1rem",
            color: "var(--text-main)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <input
            ref={snapshotDataFileInputRef}
            type="file"
            accept=".json"
            style={{ display: "none" }}
            onChange={handleSnapshotDataFileChange}
          />

          {/* Header */}
          <div
            style={{
              padding: "0.85rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", minWidth: 0 }}>
              <div
                style={{
                  width: "32px",
                  height: "32px",
                  borderRadius: "9999px",
                  backgroundColor: "var(--accent-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--accent)",
                  flexShrink: 0,
                }}
              >
                <FolderArchive size={16} />
              </div>

              <div style={{ minWidth: 0 }}>
                <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600 }}>
                  快照文件与数据中心
                </Dialog.Title>
                <div
                  style={{
                    fontSize: "0.72rem",
                    color: "var(--text-muted)",
                    display: "flex",
                    alignItems: "center",
                    gap: "0.45rem",
                    flexWrap: "wrap",
                  }}
                >
                  <span>{fileName || "暂未载入快照文件"}</span>
                  {loadedTimeLabel && <span>· 载入于 {loadedTimeLabel}</span>}
                  {rawSnapshot && (
                    <Badge
                      variant={baselineDiff.hasChanges ? "subtle" : "outline"}
                      style={{
                        fontSize: "0.65rem",
                        padding: "0 6px",
                        color: baselineDiff.hasChanges ? "var(--accent-text)" : "var(--text-muted)",
                      }}
                    >
                      {baselineDiff.hasChanges
                        ? `已修改${undoStack.length > 0 ? ` (${undoStack.length}步)` : ""}`
                        : "与原件一致"}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill onClick={onClose} style={{ padding: "4px" }}>
                <X size={16} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </div>

          {/* Underline Tabs */}
          <UnifiedTabs
            value={viewMode}
            onChange={setViewMode}
            size="sm"
            listStyle={{ padding: "0 1.25rem", flexShrink: 0 }}
            items={[
              { value: "io", label: "导入 / 导出", icon: <Upload size={13} /> },
              {
                value: "compare",
                disabled: !rawSnapshot,
                icon: <GitCompare size={13} />,
                label: (
                  <>
                    原件差异对比
                    {baselineDiff.hasChanges
                      ? ` (${baselineDiff.removedCount + baselineDiff.movedInCount + baselineDiff.newGroupsCount})`
                      : ""}
                  </>
                ),
              },
            ]}
          />

          {/* Body */}
          {viewMode === "compare" ? (
            <div
              key="compare"
              className="sr-tab-panel-in"
              style={{
                flex: 1,
                overflowY: "auto",
                padding: "1.1rem 1.25rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.9rem",
              }}
            >
              {/* Summary & Search Strip */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                  flexWrap: "wrap",
                  padding: "0.7rem 0.9rem",
                  borderRadius: "0.7rem",
                  backgroundColor: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", fontSize: "0.76rem" }}>
                  <span>
                    总标签：<b>{baselineDiff.totalBeforeTabs}</b> → <b>{baselineDiff.totalAfterTabs}</b>
                  </span>
                  <Badge variant="outline" style={{ fontSize: "0.68rem", color: "var(--danger)" }}>
                    移除/删重 -{baselineDiff.removedCount}
                  </Badge>
                  <Badge variant="outline" style={{ fontSize: "0.68rem", color: "var(--accent-text)" }}>
                    迁入/重排 {baselineDiff.movedInCount}
                  </Badge>
                  <Badge variant="outline" style={{ fontSize: "0.68rem", color: "var(--success)" }}>
                    新建分组 +{baselineDiff.newGroupsCount}
                  </Badge>
                </div>

                <div style={{ position: "relative", width: "220px", maxWidth: "100%" }}>
                  <Search
                    size={13}
                    style={{
                      position: "absolute",
                      left: "0.6rem",
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--text-muted)",
                    }}
                  />
                  <Input
                    type="text"
                    value={compareSearch}
                    onChange={(e) => setCompareSearch(e.target.value)}
                    aria-label="过滤变更标签"
                    placeholder="过滤变更标签..."
                    style={{ paddingLeft: "1.8rem", fontSize: "0.76rem", height: "30px" }}
                  />
                </div>
              </div>

              {/* Panel Pills */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                <Button
                  type="button"
                  variant={comparePanelFilter === "all" ? "solid" : "outline"}
                  size="xs"
                  pill
                  aria-pressed={comparePanelFilter === "all"}
                  onClick={() => setComparePanelFilter("all")}
                >
                  全部变更面板
                </Button>
                {baselineDiff.panelDiffs
                  .filter((p) => p.changeCount > 0)
                  .map((p) => (
                    <Button
                      key={p.panelId}
                      type="button"
                      variant={comparePanelFilter === p.panelId ? "solid" : "outline"}
                      size="xs"
                      pill
                      aria-pressed={comparePanelFilter === p.panelId}
                      onClick={() => setComparePanelFilter(p.panelId)}
                    >
                      <span>{p.panelName}</span>
                      <span style={{ opacity: 0.8 }}>({p.changeCount})</span>
                    </Button>
                  ))}
              </div>

              {/* Panel Diff Cards */}
              {filteredComparePanels.length === 0 ? (
                <div
                  style={{
                    padding: "2rem",
                    textAlign: "center",
                    fontSize: "0.82rem",
                    color: "var(--text-muted)",
                    backgroundColor: "var(--bg-subtle)",
                    borderRadius: "0.75rem",
                  }}
                >
                  {baselineDiff.hasChanges
                    ? "当前过滤条件下暂无面板变更项"
                    : "当前修改态与最初导入原件完全一致"}
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  {filteredComparePanels.map((panel) => (
                    <div
                      key={panel.panelId}
                      style={{
                        borderRadius: "0.75rem",
                        border: "1px solid var(--border-card)",
                        backgroundColor: "var(--bg-surface)",
                        padding: "0.8rem 0.95rem",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.55rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                        <div style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                          {panel.panelName}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                          {panel.beforeCount} → {panel.afterCount} 标签
                        </div>
                      </div>

                      {panel.newGroups.length > 0 && (
                        <div style={{ fontSize: "0.74rem" }}>
                          <div style={{ color: "var(--success)", fontWeight: 600, marginBottom: "0.25rem" }}>
                            + 新建分组 ({panel.newGroups.length})
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                            {panel.newGroups.map((g) => (
                              <Badge key={g.id} variant="subtle" style={{ fontSize: "0.7rem" }}>
                                📁 {g.categoryName || g.tab.title} ({g.children.length})
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}

                      {panel.movedInTabs.length > 0 && (() => {
                        const q = compareSearch.trim().toLowerCase();
                        const visibleMoved = q
                          ? panel.movedInTabs.filter((t) => (t.title + t.url).toLowerCase().includes(q))
                          : panel.movedInTabs;
                        if (visibleMoved.length === 0) return null;
                        return (
                          <div style={{ fontSize: "0.74rem" }}>
                            <div style={{ color: "var(--accent-text)", fontWeight: 600, marginBottom: "0.25rem" }}>
                              → 迁入本面板 ({visibleMoved.length})
                            </div>
                            <div style={{ display: "block", maxHeight: "140px", overflowY: "auto", paddingRight: "0.25rem" }}>
                              {visibleMoved.slice(0, 30).map((t) => (
                                <div
                                  key={t.id}
                                  title={t.url}
                                  style={{
                                    fontSize: "0.72rem",
                                    lineHeight: 1.55,
                                    padding: "1px 0",
                                    color: "var(--text-main)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  • {t.title || t.url}
                                </div>
                              ))}
                              {visibleMoved.length > 30 && (
                                <div style={{ fontSize: "0.68rem", lineHeight: 1.5, color: "var(--text-muted)", paddingTop: "2px" }}>
                                  ...等共 {visibleMoved.length} 项
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                      {panel.removedTabs.length > 0 && (() => {
                        const q = compareSearch.trim().toLowerCase();
                        const visibleRemoved = q
                          ? panel.removedTabs.filter((t) => (t.title + t.url).toLowerCase().includes(q))
                          : panel.removedTabs;
                        if (visibleRemoved.length === 0) return null;
                        return (
                          <div style={{ fontSize: "0.74rem" }}>
                            <div style={{ color: "var(--danger)", fontWeight: 600, marginBottom: "0.25rem" }}>
                              - 移出或删除 ({visibleRemoved.length})
                            </div>
                            <div style={{ display: "block", maxHeight: "140px", overflowY: "auto", paddingRight: "0.25rem" }}>
                              {visibleRemoved.slice(0, 30).map((t) => (
                                <div
                                  key={t.id}
                                  title={t.url}
                                  style={{
                                    fontSize: "0.72rem",
                                    lineHeight: 1.55,
                                    padding: "1px 0",
                                    color: "var(--text-muted)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  • {t.title || t.url}
                                </div>
                              ))}
                              {visibleRemoved.length > 30 && (
                                <div style={{ fontSize: "0.68rem", lineHeight: 1.5, color: "var(--text-muted)", paddingTop: "2px" }}>
                                  ...等共 {visibleRemoved.length} 项
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* Import & Export 2-Column Tab */
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                padding: "1.1rem 1.25rem",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))",
                gap: "1rem",
                alignItems: "start",
              }}
            >
              {/* LEFT COLUMN: Multi-source Safe Import */}
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                {/* Multi-source Safe Import */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleDropFile}
                  style={{
                    padding: "0.85rem 1rem",
                    borderRadius: "0.85rem",
                    backgroundColor: isDragOver ? "var(--accent-subtle)" : "var(--bg-subtle)",
                    border: "1px dashed",
                    borderColor: isDragOver ? "var(--accent-solid)" : "var(--border-card)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.55rem",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.82rem", fontWeight: 600 }}>
                      <Upload size={14} style={{ color: "var(--accent)" }} />
                      <span>导入新快照</span>
                    </div>
                    <span style={{ fontSize: "0.69rem", color: isDragOver ? "var(--accent-text)" : "var(--text-muted)" }}>
                      {isDragOver ? "松开以载入 JSON" : "支持拖拽 .json 到此"}
                    </span>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "0.4rem" }}>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => fileInputRef.current?.click()}
                      style={{ justifyContent: "center", width: "100%" }}
                    >
                      <Upload size={12} />
                      <span>选择文件</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={handleQuickClipboardImport}
                      style={{ justifyContent: "center", width: "100%" }}
                    >
                      <ClipboardPaste size={12} />
                      <span>读取剪贴板</span>
                    </Button>
                    <Button
                      type="button"
                      variant={pasteMode ? "subtle" : "outline"}
                      size="xs"
                      pill
                      onClick={() => setPasteMode((prev) => !prev)}
                      style={{ justifyContent: "center", width: "100%" }}
                    >
                      <span>手动粘贴</span>
                    </Button>
                  </div>

                  {pasteMode && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                      <Textarea
                        rows={4}
                        value={pasteJsonText}
                        onChange={(e) => setPasteJsonText(e.target.value)}
                        aria-label="粘贴 Sidebery 快照 JSON 内容"
                        placeholder="在此粘贴 Sidebery 导出的快照 JSON 内容..."
                        style={{
                          padding: "0.5rem 0.65rem",
                          backgroundColor: "var(--bg-card)",
                          fontSize: "0.75rem",
                          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                          resize: "vertical",
                          maxHeight: "140px",
                        }}
                      />
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.4rem" }}>
                        <Button variant="ghost" size="xs" pill onClick={() => setPasteMode(false)}>
                          取消
                        </Button>
                        <Button
                          variant="solid"
                          size="xs"
                          pill
                          onClick={() =>
                            handleImportJson(
                              pasteJsonText,
                              `pasted-snapshot-${new Date().toISOString().slice(0, 10)}.json`
                            )
                          }
                        >
                          <Check size={12} />
                          <span>载入粘贴内容</span>
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Compact Snapshot Health Card */}
                {rawSnapshot && (
                  <div
                    style={{
                      padding: "0.75rem 0.9rem",
                      borderRadius: "0.85rem",
                      backgroundColor: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.55rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.79rem", fontWeight: 600 }}>
                        <FileText size={14} style={{ color: "var(--accent)" }} />
                        <span>快照健康体检</span>
                      </div>
                      <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                        原 {formatBytes(rawFileSize)} · 当前 {formatBytes(health.estimatedJsonBytes)}
                      </span>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "0.4rem" }}>
                      <div
                        style={{
                          padding: "0.45rem 0.6rem",
                          borderRadius: "0.5rem",
                          backgroundColor: "var(--bg-card)",
                          border: "1px solid var(--border-card)",
                        }}
                      >
                        <div style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>有效 / 保护</div>
                        <div style={{ fontSize: "0.86rem", fontWeight: 700, marginTop: "0.05rem" }}>
                          {health.effectiveTabs}
                          <span style={{ fontSize: "0.68rem", fontWeight: 400, color: "var(--text-muted)", marginLeft: "4px" }}>
                            / {health.exemptPinnedCount + health.exemptInternalCount}
                          </span>
                        </div>
                      </div>

                      <div
                        style={{
                          padding: "0.45rem 0.6rem",
                          borderRadius: "0.5rem",
                          backgroundColor: "var(--bg-card)",
                          border: "1px solid var(--border-card)",
                        }}
                      >
                        <div style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>重复 URL</div>
                        <div
                          style={{
                            fontSize: "0.86rem",
                            fontWeight: 700,
                            marginTop: "0.05rem",
                            color: health.duplicateTabCount > 0 ? "var(--accent-secondary, var(--warning))" : "var(--text-main)",
                          }}
                        >
                          {health.duplicateTabCount} 个
                        </div>
                      </div>

                      <div
                        style={{
                          padding: "0.45rem 0.6rem",
                          borderRadius: "0.5rem",
                          backgroundColor: "var(--bg-card)",
                          border: "1px solid var(--border-card)",
                        }}
                      >
                        <div style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>折叠分组 / 顶层根</div>
                        <div style={{ fontSize: "0.86rem", fontWeight: 700, marginTop: "0.05rem" }}>
                          {health.groupCount} 组 · {health.rootNodeCount} 根
                        </div>
                      </div>

                      <div
                        style={{
                          padding: "0.45rem 0.6rem",
                          borderRadius: "0.5rem",
                          backgroundColor: "var(--bg-card)",
                          border: "1px solid var(--border-card)",
                        }}
                      >
                        <div style={{ fontSize: "0.67rem", color: "var(--text-muted)" }}>面板数</div>
                        <div style={{ fontSize: "0.86rem", fontWeight: 700, marginTop: "0.05rem" }}>
                          {health.panelCount} 面板
                          {health.emptyPanelCount > 0 && (
                            <span style={{ fontSize: "0.68rem", fontWeight: 400, color: "var(--text-muted)", marginLeft: "4px" }}>
                              ({health.emptyPanelCount}空)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Compact Panel Load Distribution */}
                    {health.panelStats.length > 0 && (
                      <div style={{ paddingTop: "0.25rem", borderTop: "1px solid var(--border-subtle)" }}>
                        <div style={{ fontSize: "0.7rem", fontWeight: 600, color: "var(--text-muted)", marginBottom: "0.35rem" }}>
                          面板负载分布
                        </div>
                        <PanelLoadBar
                          compact
                          panels={health.panelStats.map((p) => ({
                            id: p.id,
                            name: p.name,
                            count: p.count,
                            color: rawSnapshot.panels?.[p.id]?.color || rawSnapshot.sidebar?.panels?.[p.id]?.color,
                          }))}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Compact Local Cache & Baseline Restore Card */}
                {rawSnapshot && (
                  <div
                    style={{
                      padding: "0.65rem 0.9rem",
                      borderRadius: "0.85rem",
                      backgroundColor: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.5rem",
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "0.78rem", fontWeight: 600 }}>本地快照缓存</div>
                      <div style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                        {baselineDiff.hasChanges
                          ? `已变更 (-${baselineDiff.removedCount} / 迁 ${baselineDiff.movedInCount} / +${baselineDiff.newGroupsCount}组)`
                          : "与初始原件一致"}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                      {baselineDiff.hasChanges && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          pill
                          onClick={handleRestoreInitial}
                          style={{
                            color: "var(--accent-secondary, var(--warning))",
                            borderColor: "var(--warning-border)",
                          }}
                        >
                          <RotateCcw size={12} />
                          <span>还原原件</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        pill
                        onClick={handleClearCache}
                        style={{
                          color: "var(--danger)",
                          borderColor: "color-mix(in srgb, var(--danger) 40%, transparent)",
                        }}
                      >
                        <Trash2 size={12} />
                        <span>清空缓存</span>
                      </Button>
                    </div>
                  </div>
                )}

                {/* Snapshot Data Package — full-fidelity restore file, kept apart from the Sidebery exports */}
                <div
                  style={{
                    padding: "0.8rem 0.95rem",
                    borderRadius: "0.85rem",
                    backgroundColor: "var(--bg-card)",
                    border: "1px solid var(--border-card)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.45rem",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.82rem", fontWeight: 600 }}>
                      <FileArchive size={14} style={{ color: "var(--accent)" }} />
                      <span>快照数据包</span>
                    </div>
                    <Badge variant="outline" style={{ fontSize: "0.66rem", color: "var(--danger)" }}>
                      含浏览数据
                    </Badge>
                  </div>
                  <div style={{ fontSize: "0.72rem", lineHeight: 1.6, color: "var(--text-muted)" }}>
                    一次性备份当前快照的标签标题与网址、AI 标签、分类分析报告及全部聊天记录，可整包迁移到另一台设备并完整恢复。
                    文件为未加密的 JSON，请勿外传。
                  </div>
                  <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                    <Button
                      type="button"
                      variant="solid"
                      size="xs"
                      pill
                      disabled={!rawSnapshot && !initialSnapshot}
                      onClick={handleDownloadSnapshotData}
                    >
                      <Database size={12} />
                      <span>导出数据包</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => snapshotDataFileInputRef.current?.click()}
                    >
                      <Upload size={12} />
                      <span>导入数据包</span>
                    </Button>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Filtered Multi-Format Export Studio */}
              <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
                {rawSnapshot && exportPreview ? (
                  <div
                    style={{
                      padding: "0.95rem 1rem",
                      borderRadius: "0.85rem",
                      backgroundColor: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.75rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.84rem", fontWeight: 600 }}>
                        <Download size={15} style={{ color: "var(--accent)" }} />
                        <span>精准导出工作台</span>
                      </div>
                      <span style={{ fontSize: "0.72rem", color: "var(--accent-text)", fontWeight: 600 }}>
                        {exportPreview.effectiveTabCount} 有效标签 · {formatBytes(exportPreview.byteSize)}
                      </span>
                    </div>

                    {/* Export Scope */}
                    <div>
                      <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "0.35rem" }}>
                        导出范围
                      </div>
                      <div style={{ display: "flex", gap: "0.4rem", marginBottom: scopeMode === "selected" ? "0.45rem" : 0 }}>
                        <Button
                          type="button"
                          variant={scopeMode === "all" ? "subtle" : "outline"}
                          size="xs"
                          pill
                          aria-pressed={scopeMode === "all"}
                          onClick={() => setScopeMode("all")}
                        >
                          全部面板
                        </Button>
                        <Button
                          type="button"
                          variant={scopeMode === "selected" ? "subtle" : "outline"}
                          size="xs"
                          pill
                          aria-pressed={scopeMode === "selected"}
                          onClick={() => {
                            setScopeMode("selected");
                            if (selectedPanelIds.length === 0 && health.panelStats.length > 0) {
                              setSelectedPanelIds([health.panelStats[0].id]);
                            }
                          }}
                        >
                          仅指定面板
                        </Button>
                      </div>

                      {scopeMode === "selected" && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", maxHeight: "96px", overflowY: "auto" }}>
                          {health.panelStats.map((p) => {
                            const active = selectedPanelIds.includes(p.id);
                            return (
                              <Button
                                key={p.id}
                                variant={active ? "subtle" : "outline"}
                                size="xs"
                                pill
                                aria-pressed={active}
                                onClick={() => toggleExportPanel(p.id)}
                                style={{ padding: "2px 8px", fontSize: "0.7rem", minHeight: "auto" }}
                              >
                                {p.name} ({p.count})
                              </Button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Export Processing Toggles */}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                      <Button
                        variant={dedupOnExport ? "subtle" : "outline"}
                        size="xs"
                        pill
                        aria-pressed={dedupOnExport}
                        onClick={() => setDedupOnExport((prev) => !prev)}
                        style={{ padding: "3px 9px", fontSize: "0.71rem", minHeight: "auto" }}
                      >
                        <Check size={11} style={{ opacity: dedupOnExport ? 1 : 0.3 }} />
                        <span>
                          导出前自动去重 URL
                          {dedupOnExport && exportPreview.removedDuplicateCount > 0
                            ? ` (-${exportPreview.removedDuplicateCount})`
                            : ""}
                        </span>
                      </Button>

                      <Button
                        variant={compactJson ? "subtle" : "outline"}
                        size="xs"
                        pill
                        aria-pressed={compactJson}
                        onClick={() => setCompactJson((prev) => !prev)}
                        style={{ padding: "3px 9px", fontSize: "0.71rem", minHeight: "auto" }}
                      >
                        <Check size={11} style={{ opacity: compactJson ? 1 : 0.3 }} />
                        <span>JSON 紧凑压缩</span>
                      </Button>

                      <Button
                        variant={resetSnapshotIdOnExport ? "subtle" : "outline"}
                        size="xs"
                        pill
                        aria-pressed={resetSnapshotIdOnExport}
                        onClick={() => setUISettings({ resetSnapshotIdOnExport: !resetSnapshotIdOnExport })}
                        style={{ padding: "3px 9px", fontSize: "0.71rem", minHeight: "auto" }}
                      >
                        <Check size={11} style={{ opacity: resetSnapshotIdOnExport ? 1 : 0.3 }} />
                        <span>重置快照 ID</span>
                      </Button>

                      <Button
                        variant={resetSnapshotTimeOnExport ? "subtle" : "outline"}
                        size="xs"
                        pill
                        aria-pressed={resetSnapshotTimeOnExport}
                        onClick={() => setUISettings({ resetSnapshotTimeOnExport: !resetSnapshotTimeOnExport })}
                        style={{ padding: "3px 9px", fontSize: "0.71rem", minHeight: "auto" }}
                      >
                        <Check size={11} style={{ opacity: resetSnapshotTimeOnExport ? 1 : 0.3 }} />
                        <span>更新时间戳</span>
                      </Button>
                    </div>

                    {/* Filename Input */}
                    <div>
                      <label htmlFor="snapshot-export-base-name" style={{ display: "block", fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "0.25rem" }}>
                        导出文件名称
                      </label>
                      <Input
                        id="snapshot-export-base-name"
                        type="text"
                        value={exportBaseName}
                        onChange={(e) => setExportBaseName(e.target.value)}
                        aria-label="导出文件名称"
                        placeholder="sidebery-snapshot-organized"
                        style={{ fontSize: "0.78rem" }}
                      />
                    </div>

                    {/* Real-time Export Preview Strip */}
                    <div
                      style={{
                        padding: "0.5rem 0.7rem",
                        borderRadius: "0.55rem",
                        backgroundColor: "var(--bg-card)",
                        border: "1px solid var(--border-subtle)",
                        fontSize: "0.72rem",
                        color: "var(--text-muted)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.4rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <span>
                        预计导出：<strong style={{ color: "var(--text-main)" }}>{Object.keys(exportPreview.snapshot.panels || {}).length}</strong> 面板 ·{" "}
                        <strong style={{ color: "var(--text-main)" }}>{exportPreview.effectiveTabCount}</strong> 有效标签
                        {exportPreview.removedDuplicateCount > 0 ? `（去重跳过 ${exportPreview.removedDuplicateCount} 项）` : ""}
                      </span>
                      <span style={{ color: "var(--accent-text)", fontWeight: 600 }}>
                        {formatBytes(exportPreview.byteSize)}
                      </span>
                    </div>

                    {/* Primary & Secondary Downloads */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                      <Button
                        type="button"
                        variant="solid"
                        size="sm"
                        pill
                        onClick={handleDownloadJson}
                        style={{ width: "100%", justifyContent: "center" }}
                      >
                        <FileJson size={14} />
                        <span>下载 Sidebery Snapshot (.json)</span>
                      </Button>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.4rem" }}>
                        <Button type="button" variant="outline" size="xs" pill onClick={handleDownloadMarkdown}>
                          <FileCode size={12} />
                          <span>下载 .md 清单</span>
                        </Button>
                        <Button type="button" variant="outline" size="xs" pill onClick={handleDownloadBookmarksHtml}>
                          <Globe size={12} />
                          <span>下载书签 .html</span>
                        </Button>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.4rem" }}>
                        <Button type="button" variant="ghost" size="xs" pill onClick={() => handleCopyList("txt")}>
                          {copiedType === "txt" ? <Check size={12} style={{ color: "var(--accent)" }} /> : <Copy size={12} />}
                          <span>{copiedType === "txt" ? "已复制网址" : "复制纯网址"}</span>
                        </Button>
                        <Button type="button" variant="ghost" size="xs" pill onClick={() => handleCopyList("md")}>
                          {copiedType === "md" ? <Check size={12} style={{ color: "var(--accent)" }} /> : <Copy size={12} />}
                          <span>{copiedType === "md" ? "已复制 MD" : "复制 Markdown"}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      padding: "1.5rem 1rem",
                      borderRadius: "0.85rem",
                      backgroundColor: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      textAlign: "center",
                      fontSize: "0.8rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    导入 Sidebery 快照 JSON 后，可在此筛选面板范围并导出为 JSON、Markdown 或浏览器书签 HTML。
                  </div>
                )}

              </div>
            </div>
          )}

          {/* Footer */}
          <div
            style={{
              padding: "0.7rem 1.25rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              justifyContent: viewMode === "compare" ? "space-between" : "flex-end",
              alignItems: "center",
              gap: "0.5rem",
              flexShrink: 0,
            }}
          >
            {viewMode === "compare" ? (
              <>
                <Button type="button" variant="outline" size="xs" pill onClick={() => setViewMode("io")}>
                  <ArrowLeft size={13} />
                  <span>返回导入 / 导出</span>
                </Button>
                <Button
                  type="button"
                  variant="solid"
                  size="xs"
                  pill
                  disabled={!baselineDiff.hasChanges}
                  onClick={handleRestoreInitial}
                >
                  <RotateCcw size={13} />
                  <span>还原至最初原件</span>
                </Button>
              </>
            ) : (
              <Button type="button" variant="solid" size="xs" pill onClick={onClose}>
                完成
              </Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
