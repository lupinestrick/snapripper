"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, FileUp, Package, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/input";
import { SegmentGroup } from "@/components/ui/segment-group";
import { Alert } from "@/components/ui/alert";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { copyTextToClipboard } from "@/utils/clipboard";
import { toast } from "@/store/useFeedbackStore";
import { useConfigStore } from "@/store/useConfigStore";
import {
  ARCHITECT_CONTEXT_PACK_MAX_BYTES,
  applyContextPack,
  formatContextPackAsMarkdown,
  parseContextPack,
  type ArchitectContextPack,
  type ContextPackSelection,
} from "@/services/architectContextPack";

interface ContextPackModalProps {
  open: boolean;
  mode: "export" | "import";
  pack?: ArchitectContextPack | null;
  onClose: () => void;
}

const FORMAT_OPTIONS = [
  { value: "json" as const, label: "JSON（导入用）" },
  { value: "markdown" as const, label: "Markdown（外发用）" },
];

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Modal for exporting (JSON/Markdown) or non-destructively importing a framework context pack. */
export function ContextPackModal({ open, mode, pack, onClose }: ContextPackModalProps) {
  const [exportFormat, setExportFormat] = useState<"json" | "markdown">("json");
  const [copied, setCopied] = useState(false);
  const [rawImportText, setRawImportText] = useState("");
  const [selection, setSelection] = useState<ContextPackSelection>({
    categories: true,
    corrections: true,
    vocabulary: true,
    policy: true,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setExportFormat("json");
    setCopied(false);
    setRawImportText("");
    setSelection({ categories: true, corrections: true, vocabulary: true, policy: true });
  }, [open, mode]);

  const exportText = useMemo(() => {
    if (!pack) return "";
    return exportFormat === "json"
      ? JSON.stringify(pack, null, 2)
      : formatContextPackAsMarkdown(pack);
  }, [pack, exportFormat]);

  const parseResult = useMemo(() => {
    if (mode !== "import" || !rawImportText.trim()) return null;
    return parseContextPack(rawImportText);
  }, [mode, rawImportText]);

  const parsedPack = parseResult?.ok ? parseResult.pack : undefined;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(exportText);
    if (ok) {
      setCopied(true);
      toast.success(exportFormat === "json" ? "已复制框架上下文 JSON" : "已复制 Markdown 上下文");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error("复制失败，请手动选中复制");
    }
  };

  const handleDownload = () => {
    if (!pack) return;
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    if (exportFormat === "json") {
      downloadTextFile(`snapripper-context-${dateStamp}.json`, exportText, "application/json;charset=utf-8");
    } else {
      downloadTextFile(`snapripper-context-${dateStamp}.md`, exportText, "text/markdown;charset=utf-8");
    }
    toast.success("已导出框架上下文包");
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > ARCHITECT_CONTEXT_PACK_MAX_BYTES) {
      toast.error("上下文包超过 1MB 上限，已拒绝读取");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setRawImportText(String(reader.result || ""));
    reader.onerror = () => toast.error("读取文件失败");
    reader.readAsText(file, "utf-8");
  };

  const handleConfirmImport = () => {
    if (!parsedPack) return;
    const state = useConfigStore.getState();
    const { uiPatch, taggingPatch, appliedSummary } = applyContextPack(parsedPack, selection, {
      skeletonPresets: state.uiSettings?.aiArchitectSkeletonPresets || [],
      corrections: state.uiSettings?.aiArchitectCorrections || [],
      vocabulary: state.aiTaggingConfig?.vocabulary || [],
      statusTags: state.aiTaggingConfig?.statusTags || [],
    });
    if (appliedSummary.length === 0) {
      toast.warning("请至少勾选一项要导入的框架内容");
      return;
    }
    if (Object.keys(uiPatch).length > 0) {
      state.setUISettings(uiPatch);
    }
    if (Object.keys(taggingPatch).length > 0) {
      state.setAITaggingConfig(taggingPatch);
    }
    toast.success(`已导入框架上下文：${appliedSummary.join("、")}`);
    onClose();
  };

  const hasSelectedContent =
    Boolean(parsedPack) &&
    ((selection.categories && (parsedPack?.categories.length || 0) > 0) ||
      (selection.corrections && (parsedPack?.corrections.length || 0) > 0) ||
      (selection.vocabulary &&
        ((parsedPack?.vocabulary.length || 0) > 0 || (parsedPack?.statusTags.length || 0) > 0)) ||
      (selection.policy && Boolean(parsedPack?.policy)));

  if (!open) return null;

  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 140 }}>
        <Dialog.Content
          className="w-[min(560px,92vw)] max-h-[84vh]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <header className="flex items-center gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.85rem]">
            <div className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
              <Package size={14} aria-hidden="true" />
            </div>
            <Dialog.Title className="m-0 flex-1 text-[0.92rem] font-semibold text-foreground">
              {mode === "export" ? "导出框架上下文" : "导入框架上下文"}
            </Dialog.Title>
            <Dialog.CloseTrigger asChild>
              <Button variant="ghost" size="xs" pill aria-label="关闭上下文弹窗" className="h-7 w-7 p-0">
                <X size={14} aria-hidden="true" />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
            {mode === "export" ? (
              pack ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SegmentGroup
                    size="sm"
                    ariaLabel="导出格式"
                    value={exportFormat}
                    onChange={setExportFormat}
                    options={FORMAT_OPTIONS}
                  />
                  <span className="text-[0.72rem] text-muted-foreground tabular-nums">
                    {pack.categories.length} 类 · {pack.corrections.length} 条纠偏 · {pack.vocabulary.length + pack.statusTags.length} 个词表
                  </span>
                </div>
                <Textarea
                  readOnly
                  rows={12}
                  value={exportText}
                  aria-label="导出的框架上下文内容"
                  className="w-full resize-none font-mono text-[0.72rem]"
                />
                <div className="flex items-center justify-end gap-2">
                  <Button variant="outline" size="xs" pill onClick={() => void handleCopy()}>
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copied ? "已复制" : "复制"}</span>
                  </Button>
                  <Button variant="solid" size="xs" pill onClick={handleDownload}>
                    <Download size={12} />
                    <span>下载 {exportFormat === "json" ? ".json" : ".md"}</span>
                  </Button>
                </div>
              </>
              ) : (
                <Alert variant="warning">当前没有可导出的框架上下文</Alert>
              )
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                  <Button
                    variant="outline"
                    size="xs"
                    pill
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <FileUp size={12} />
                    <span>选择 JSON 文件</span>
                  </Button>
                  <span className="text-[0.7rem] text-muted-foreground">≤ 1MB · 非破坏性合并</span>
                </div>
                <Textarea
                  rows={7}
                  value={rawImportText}
                  onChange={(e) => setRawImportText(e.target.value)}
                  placeholder="粘贴 snapripper-context JSON 内容…"
                  aria-label="粘贴框架上下文 JSON"
                  className="w-full resize-y font-mono text-[0.72rem]"
                />
                {parseResult && !parseResult.ok && (
                  <Alert variant="destructive">{parseResult.errors.join("；")}</Alert>
                )}
                {parseResult && parseResult.warnings.length > 0 && (
                  <Alert variant="warning">{parseResult.warnings.join("；")}</Alert>
                )}
                {parsedPack && (
                  <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-muted/40 p-3">
                    <span className="text-[0.74rem] font-semibold text-foreground">
                      已识别：{parsedPack.name}
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(
                        [
                          {
                            key: "categories" as const,
                            label: `分类骨架（${parsedPack.categories.length} 类）`,
                            disabled: parsedPack.categories.length === 0,
                          },
                          {
                            key: "corrections" as const,
                            label: `纠偏样例（${parsedPack.corrections.length} 条）`,
                            disabled: parsedPack.corrections.length === 0,
                          },
                          {
                            key: "vocabulary" as const,
                            label: `标签词表（${parsedPack.vocabulary.length + parsedPack.statusTags.length} 项）`,
                            disabled: parsedPack.vocabulary.length + parsedPack.statusTags.length === 0,
                          },
                          {
                            key: "policy" as const,
                            label: "聚拢策略偏好",
                            disabled: !parsedPack.policy,
                          },
                        ]
                      ).map((item) => (
                        <Checkbox
                          key={item.key}
                          checked={selection[item.key] && !item.disabled}
                          disabled={item.disabled}
                          onChange={(checked) =>
                            setSelection((prev) => ({ ...prev, [item.key]: Boolean(checked) }))
                          }
                          label={item.label}
                        />
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <Button variant="ghost" size="xs" pill onClick={onClose}>
                    取消
                  </Button>
                  <Button
                    variant="solid"
                    size="xs"
                    pill
                    disabled={!hasSelectedContent}
                    onClick={handleConfirmImport}
                  >
                    <span>确认导入</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
