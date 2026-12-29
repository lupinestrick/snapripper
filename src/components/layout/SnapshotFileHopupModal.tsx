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
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  buildSnapshotDataBackupFilename,
  buildCurrentSnapshotDataBackup,
  parseSnapshotDataBackup,
  restoreSnapshotDataBackup,
  serializeSnapshotDataBackup,
} from "@/services/snapshotDataBackup";
import {
  ArrowLeft,
  BarChart3,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileCode,
  FileJson,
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
    setIsOverviewHopupOpen,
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
  const lastDataBackupAt = uiSettings?.lastSnapshotDataBackupAt;
  const loadedTimeLabel = initialLoadedAt
    ? formatDisplayTime(initialLoadedAt, timeDisplayFormat, { timeOnly: true })
    : null;

  const pastePreview = useMemo(() => {
    const trimmed = pasteJsonText.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed) as { panels?: Record<string, unknown>; tabs?: unknown[] };
      if (!parsed || typeof parsed !== "object") {
        return { ok: false as const, message: "JSON 根节点需为对象" };
      }
      const panelCount = parsed.panels && typeof parsed.panels === "object" ? Object.keys(parsed.panels).length : 0;
      const tabCount = Array.isArray(parsed.tabs) ? parsed.tabs.length : 0;
      return {
        ok: true as const,
        message: tabCount > 0 || panelCount > 0 ? `有效 JSON · ${panelCount} 面板 · ${tabCount} 标签` : "有效 JSON 对象",
      };
    } catch {
      return { ok: false as const, message: "JSON 格式有误，请检查括号或逗号" };
    }
  }, [pasteJsonText]);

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
          className="sr-dialog-content w-[94vw] max-w-[880px] max-h-[88vh] border border-border bg-card text-foreground"
          style={{
            height: "min(660px, 86vh)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={handleFileChange}
          />
          <input
            ref={snapshotDataFileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={handleSnapshotDataFileChange}
          />

          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.85rem]">
            <div className="flex min-w-0 items-center gap-[0.6rem]">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-[var(--accent)]">
                <FolderArchive size={16} />
              </div>

              <div className="min-w-0">
                <Dialog.Title className="text-[0.95rem] font-semibold">
                  快照文件与数据中心
                </Dialog.Title>
                <div className="flex flex-wrap items-center gap-[0.45rem] text-[0.72rem] text-muted-foreground">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{fileName || "暂未载入快照文件"}</span>
                  {loadedTimeLabel && <span>· 载入于 {loadedTimeLabel}</span>}
                  {rawSnapshot && (
                    <Badge
                      variant={baselineDiff.hasChanges ? "subtle" : "outline"}
                      className={cn(
                        "px-1.5 py-0 text-[0.65rem]",
                        baselineDiff.hasChanges ? "text-accent-foreground" : "text-muted-foreground"
                      )}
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
              <Button variant="ghost" size="xs" pill onClick={onClose} className="p-1">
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
              className="sr-tab-panel-in flex flex-1 flex-col gap-[0.9rem] overflow-y-auto px-5 py-[1.1rem]"
            >
              {/* Summary & Search Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[0.7rem] border border-[var(--border-subtle)] bg-secondary px-[0.9rem] py-[0.7rem]">
                <div className="flex flex-wrap items-center gap-[0.6rem] text-[0.76rem]">
                  <span>
                    总标签：<b>{baselineDiff.totalBeforeTabs}</b> → <b>{baselineDiff.totalAfterTabs}</b>
                  </span>
                  <Badge variant="outline" className="text-[0.68rem] text-destructive">
                    移除/删重 -{baselineDiff.removedCount}
                  </Badge>
                  <Badge variant="outline" className="text-[0.68rem] text-accent-foreground">
                    迁入/重排 {baselineDiff.movedInCount}
                  </Badge>
                  <Badge variant="outline" className="text-[0.68rem] text-[var(--success)]">
                    新建分组 +{baselineDiff.newGroupsCount}
                  </Badge>
                </div>

                <div className="relative w-[220px] max-w-full">
                  <Search
                    size={13}
                    className="absolute left-[0.6rem] top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    type="text"
                    value={compareSearch}
                    onChange={(e) => setCompareSearch(e.target.value)}
                    aria-label="过滤变更标签"
                    placeholder="过滤变更标签..."
                    className="h-[30px] pl-[1.8rem] text-[0.76rem]"
                  />
                </div>
              </div>

              {/* Panel Pills */}
              <div className="flex flex-wrap gap-[0.35rem]">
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
                      <span className="opacity-80">({p.changeCount})</span>
                    </Button>
                  ))}
              </div>

              {/* Panel Diff Cards */}
              {filteredComparePanels.length === 0 ? (
                <div className="rounded-xl bg-secondary p-8 text-center text-[0.82rem] text-muted-foreground">
                  {baselineDiff.hasChanges
                    ? "当前过滤条件下暂无面板变更项"
                    : "当前修改态与最初导入原件完全一致"}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {filteredComparePanels.map((panel) => (
                    <div
                      key={panel.panelId}
                      className="flex flex-col gap-[0.55rem] rounded-xl border border-border bg-[var(--bg-surface)] px-[0.95rem] py-[0.8rem]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[0.84rem] font-semibold">
                          {panel.panelName}
                        </div>
                        <div className="text-[0.72rem] text-muted-foreground">
                          {panel.beforeCount} → {panel.afterCount} 标签
                        </div>
                      </div>

                      {panel.newGroups.length > 0 && (
                        <div className="text-[0.74rem]">
                          <div className="mb-1 font-semibold text-[var(--success)]">
                            + 新建分组 ({panel.newGroups.length})
                          </div>
                          <div className="flex flex-wrap gap-[0.3rem]">
                            {panel.newGroups.map((g) => (
                              <Badge key={g.id} variant="subtle" className="text-[0.7rem]">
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
                          <div className="text-[0.74rem]">
                            <div className="mb-1 font-semibold text-accent-foreground">
                              → 迁入本面板 ({visibleMoved.length})
                            </div>
                            <div className="block max-h-[140px] overflow-y-auto pr-1">
                              {visibleMoved.slice(0, 30).map((t) => (
                                <div
                                  key={t.id}
                                  title={t.url}
                                  className="truncate py-px text-[0.72rem] leading-[1.55] text-foreground"
                                >
                                  • {t.title || t.url}
                                </div>
                              ))}
                              {visibleMoved.length > 30 && (
                                <div className="pt-0.5 text-[0.68rem] leading-[1.5] text-muted-foreground">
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
                          <div className="text-[0.74rem]">
                            <div className="mb-1 font-semibold text-destructive">
                              - 移出或删除 ({visibleRemoved.length})
                            </div>
                            <div className="block max-h-[140px] overflow-y-auto pr-1">
                              {visibleRemoved.slice(0, 30).map((t) => (
                                <div
                                  key={t.id}
                                  title={t.url}
                                  className="truncate py-px text-[0.72rem] leading-[1.55] text-muted-foreground"
                                >
                                  • {t.title || t.url}
                                </div>
                              ))}
                              {visibleRemoved.length > 30 && (
                                <div className="pt-0.5 text-[0.68rem] leading-[1.5] text-muted-foreground">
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
            <div className="grid flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,330px),1fr))] items-start gap-4 overflow-y-auto px-5 py-[1.1rem]">
              {/* LEFT COLUMN: Multi-source Safe Import */}
              <div className="flex flex-col gap-3">
                {/* Multi-source Safe Import */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={handleDropFile}
                  className={cn(
                    "flex flex-col gap-[0.55rem] rounded-[0.85rem] border border-dashed px-4 py-[0.85rem] transition-all duration-150",
                    isDragOver
                      ? "border-primary bg-accent"
                      : "border-border bg-secondary"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-[0.45rem] text-[0.82rem] font-semibold">
                      <Upload size={14} className="text-[var(--accent)]" />
                      <span>导入新快照</span>
                    </div>
                    <span
                      className={cn(
                        "text-[0.69rem]",
                        isDragOver ? "text-accent-foreground" : "text-muted-foreground"
                      )}
                    >
                      {isDragOver ? "松开以载入 JSON" : "支持拖拽 .json 到此"}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-[0.4rem]">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      pill
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full justify-center"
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
                      className="w-full justify-center"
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
                      className="w-full justify-center"
                    >
                      <span>手动粘贴</span>
                    </Button>
                  </div>

                  {pasteMode && (
                    <div className="flex flex-col gap-[0.45rem]">
                      <Textarea
                        rows={4}
                        value={pasteJsonText}
                        onChange={(e) => setPasteJsonText(e.target.value)}
                        aria-label="粘贴 Sidebery 快照 JSON 内容"
                        placeholder="在此粘贴 Sidebery 导出的快照 JSON 内容..."
                        className="max-h-[140px] resize-y bg-card px-[0.65rem] py-2 font-mono text-[0.75rem]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={cn(
                            "text-[0.7rem]",
                            pastePreview
                              ? pastePreview.ok
                                ? "text-[var(--success)]"
                                : "text-destructive"
                              : "text-muted-foreground"
                          )}
                        >
                          {pastePreview ? pastePreview.message : "等待粘贴内容"}
                        </span>
                        <div className="flex justify-end gap-[0.4rem]">
                          <Button variant="ghost" size="xs" pill onClick={() => setPasteMode(false)}>
                            取消
                          </Button>
                          <Button
                            variant="solid"
                            size="xs"
                            pill
                            disabled={Boolean(pastePreview && !pastePreview.ok)}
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
                    </div>
                  )}
                </div>

                {/* Compact File Summary Strip (detailed stats live in OverviewHopup) */}
                {rawSnapshot && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-secondary px-[0.85rem] py-[0.6rem]">
                    <div className="text-[0.73rem] tabular-nums text-muted-foreground">
                      原 <strong className="text-foreground">{formatBytes(rawFileSize)}</strong> → 当前{" "}
                      <strong className="text-foreground">{formatBytes(health.estimatedJsonBytes)}</strong>
                      {" · "}有效 <strong className="text-foreground">{health.effectiveTabs}</strong>
                      {health.duplicateTabCount > 0 && (
                        <>
                          {" · "}重复{" "}
                          <strong className="text-[var(--warning)]">{health.duplicateTabCount}</strong>
                        </>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      pill
                      onClick={() => {
                        onClose();
                        setIsOverviewHopupOpen(true);
                      }}
                      className="min-h-0 px-2 py-0.5 text-[0.71rem] text-accent-foreground"
                    >
                      <BarChart3 size={12} />
                      <span>查看多维分析</span>
                    </Button>
                  </div>
                )}

                {/* Snapshot Data Package — full-fidelity restore file, kept apart from the Sidebery exports */}
                <div className="flex flex-col gap-2 rounded-[0.85rem] border border-border bg-card px-[0.95rem] py-[0.85rem]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-[0.45rem] text-[0.82rem] font-semibold">
                      <FileArchive size={14} className="text-[var(--accent)]" />
                      <span>快照数据包</span>
                    </div>
                    <Badge variant="outline" className="text-[0.66rem] text-destructive">
                      含浏览数据
                    </Badge>
                  </div>
                  <div className="text-[0.72rem] leading-[1.55] text-muted-foreground">
                    一次性备份当前快照的标签标题与网址、AI 标签、分类分析报告及全部聊天记录，可整包迁移到另一台设备并完整恢复。文件为未加密 JSON，请勿外传。
                  </div>
                  <div className="text-[0.7rem] text-muted-foreground">
                    {lastDataBackupAt
                      ? `上次备份：${formatDisplayTime(lastDataBackupAt, timeDisplayFormat)}`
                      : "尚未备份数据包"}
                  </div>
                  <div className="flex flex-wrap gap-[0.4rem]">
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

                {/* Compact Local Cache & Baseline Restore Card */}
                {rawSnapshot && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[0.85rem] border border-[var(--border-subtle)] bg-secondary px-[0.9rem] py-[0.65rem]">
                    <div className="min-w-0">
                      <div className="text-[0.78rem] font-semibold">本地快照缓存</div>
                      <div className="text-[0.68rem] text-muted-foreground">
                        {baselineDiff.hasChanges
                          ? `已变更 (-${baselineDiff.removedCount} / 迁 ${baselineDiff.movedInCount} / +${baselineDiff.newGroupsCount}组)`
                          : "与初始原件一致"}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-[0.35rem]">
                      {baselineDiff.hasChanges && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          pill
                          onClick={handleRestoreInitial}
                          className="border-[var(--warning-border)] text-[var(--accent-secondary,var(--warning))]"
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
                        className="border-[color-mix(in_srgb,var(--danger)_40%,transparent)] text-destructive"
                      >
                        <Trash2 size={12} />
                        <span>清空缓存</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: Filtered Multi-Format Export Studio */}
              <div className="flex flex-col gap-[0.9rem]">
                {rawSnapshot && exportPreview ? (
                  <div className="flex flex-col gap-3 rounded-[0.85rem] border border-[var(--border-subtle)] bg-secondary px-4 py-[0.95rem]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-[0.45rem] text-[0.84rem] font-semibold">
                        <Download size={15} className="text-[var(--accent)]" />
                        <span>精准导出工作台</span>
                      </div>
                      <span className="text-[0.72rem] font-semibold text-accent-foreground">
                        {exportPreview.effectiveTabCount} 有效标签 · {formatBytes(exportPreview.byteSize)}
                      </span>
                    </div>

                    {/* Export Scope */}
                    <div>
                      <div className="mb-[0.35rem] text-[0.72rem] text-muted-foreground">
                        导出范围
                      </div>
                      <div className={cn("flex gap-[0.4rem]", scopeMode === "selected" ? "mb-[0.45rem]" : "mb-0")}>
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
                        <div className="flex max-h-24 flex-wrap gap-[0.3rem] overflow-y-auto">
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
                                className="min-h-0 px-2 py-0.5 text-[0.7rem]"
                              >
                                {p.name} ({p.count})
                                {p.inNav === false && (
                                  <Badge variant="outline" size="sm" className="ml-1 px-1 py-0 text-[0.6rem] text-muted-foreground">
                                    隐藏
                                  </Badge>
                                )}
                              </Button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Export Processing Toggles (2x2 Checkbox Grid) */}
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-[0.45rem]">
                      {[
                        {
                          checked: dedupOnExport,
                          onChange: setDedupOnExport,
                          label:
                            dedupOnExport && exportPreview.removedDuplicateCount > 0
                              ? `自动去重 URL (-${exportPreview.removedDuplicateCount})`
                              : "导出前自动去重 URL",
                        },
                        {
                          checked: compactJson,
                          onChange: setCompactJson,
                          label: "JSON 紧凑压缩",
                        },
                        {
                          checked: resetSnapshotIdOnExport,
                          onChange: (next: boolean) => setUISettings({ resetSnapshotIdOnExport: next }),
                          label: "重置快照 ID",
                        },
                        {
                          checked: resetSnapshotTimeOnExport,
                          onChange: (next: boolean) => setUISettings({ resetSnapshotTimeOnExport: next }),
                          label: "更新时间戳",
                        },
                      ].map((opt) => (
                        <div
                          key={opt.label}
                          className={cn(
                            "rounded-[0.55rem] border px-[0.6rem] py-[0.42rem] transition-[border-color,background-color] duration-150",
                            opt.checked
                              ? "border-primary bg-accent"
                              : "border-[var(--border-subtle)] bg-card"
                          )}
                        >
                          <Checkbox
                            size="sm"
                            checked={opt.checked}
                            onChange={opt.onChange}
                            label={
                              <span
                                className={cn(
                                  "text-[0.72rem]",
                                  opt.checked ? "font-semibold text-accent-foreground" : "font-normal text-foreground"
                                )}
                              >
                                {opt.label}
                              </span>
                            }
                          />
                        </div>
                      ))}
                    </div>

                    {/* Filename Input */}
                    <div>
                      <label htmlFor="snapshot-export-base-name" className="mb-1 block text-[0.72rem] text-muted-foreground">
                        导出文件名称
                      </label>
                      <Input
                        id="snapshot-export-base-name"
                        type="text"
                        value={exportBaseName}
                        onChange={(e) => setExportBaseName(e.target.value)}
                        aria-label="导出文件名称"
                        placeholder="sidebery-snapshot-organized"
                        className="text-[0.78rem]"
                      />
                    </div>

                    {/* Real-time Export Preview Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-[0.4rem] rounded-[0.55rem] border border-[var(--border-subtle)] bg-card px-[0.7rem] py-2 text-[0.72rem] text-muted-foreground">
                      <span>
                        预计导出：<strong className="text-foreground">{Object.keys(exportPreview.snapshot.panels || {}).length}</strong> 面板 ·{" "}
                        <strong className="text-foreground">{exportPreview.effectiveTabCount}</strong> 有效标签
                        {exportPreview.removedDuplicateCount > 0 ? `（去重跳过 ${exportPreview.removedDuplicateCount} 项）` : ""}
                      </span>
                      <span className="font-semibold text-accent-foreground">
                        {formatBytes(exportPreview.byteSize)}
                      </span>
                    </div>

                    {/* Primary & Secondary Downloads */}
                    <div className="flex flex-col gap-[0.45rem]">
                      <Button
                        type="button"
                        variant="solid"
                        size="sm"
                        pill
                        onClick={handleDownloadJson}
                        className="w-full justify-center"
                      >
                        <FileJson size={14} />
                        <span>下载 Sidebery Snapshot (.json)</span>
                      </Button>

                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,130px),1fr))] gap-[0.4rem]">
                        <Button type="button" variant="outline" size="xs" pill onClick={handleDownloadMarkdown}>
                          <FileCode size={12} />
                          <span>下载 .md 清单</span>
                        </Button>
                        <Button type="button" variant="outline" size="xs" pill onClick={handleDownloadBookmarksHtml}>
                          <Globe size={12} />
                          <span>下载书签 .html</span>
                        </Button>
                      </div>

                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,130px),1fr))] gap-[0.4rem]">
                        <Button type="button" variant="ghost" size="xs" pill onClick={() => handleCopyList("txt")}>
                          {copiedType === "txt" ? <Check size={12} className="text-[var(--accent)]" /> : <Copy size={12} />}
                          <span>{copiedType === "txt" ? "已复制网址" : "复制纯网址"}</span>
                        </Button>
                        <Button type="button" variant="ghost" size="xs" pill onClick={() => handleCopyList("md")}>
                          {copiedType === "md" ? <Check size={12} className="text-[var(--accent)]" /> : <Copy size={12} />}
                          <span>{copiedType === "md" ? "已复制 MD" : "复制 Markdown"}</span>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[0.85rem] border border-[var(--border-subtle)] bg-secondary px-4 py-6 text-center text-[0.8rem] text-muted-foreground">
                    导入 Sidebery 快照 JSON 后，可在此筛选面板范围并导出为 JSON、Markdown 或浏览器书签 HTML。
                  </div>
                )}

              </div>
            </div>
          )}

          {/* Footer */}
          <div
            className={cn(
              "flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.7rem]",
              viewMode === "compare" ? "justify-between" : "justify-end"
            )}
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
