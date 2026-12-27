"use client";

/**
 * "添加列 / 编辑列" dialog: every workbench filter condition plus the panel and
 * the search word, evaluated live against the whole snapshot. Nothing here
 * reads or writes the global workbench filters.
 */

import React, { useEffect, useMemo, useState } from "react";
import { Columns3, Trash2, X } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UnifiedSelect } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { useConfigStore } from "@/store/useConfigStore";
import { confirmAction } from "@/store/useFeedbackStore";
import { summarizeTabTags } from "@/services/aiTaggingService";
import {
  boardStaleMessage,
  buildBoardColumnName,
  collectBoardColumnTabIds,
  resolveBoardStaleReasons,
} from "@/services/boardColumns";
import {
  hasBoardConditions,
  normalizeBoardConditions,
  resolveClosedPanels,
} from "@/services/boardConditions";
import {
  deleteBoardColumn,
  saveBoardColumn,
  setBoardColumnClosed,
  setBoardPanelClosed,
} from "@/services/boardNavigation";
import { useBoardContext } from "./useBoardContext";
import type { BoardFilterColumn, BoardFilterConditions } from "@/types/board";

export interface BoardColumnDraft {
  id: string;
  conditions: BoardFilterConditions;
  name?: string;
}

interface BoardColumnDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The Filter Column being edited; absent means "add". */
  editing?: BoardColumnDraft | null;
  /** The board's search word, prefilled when adding a column. */
  initialQuery?: string;
}

const LABEL_CLASS = "mb-1 text-[0.72rem] text-muted-foreground";

export function BoardColumnDialog({
  isOpen,
  onClose,
  editing,
  initialQuery = "",
}: BoardColumnDialogProps) {
  const { allTabs, panels, containers, rules, aiTabTags, nameContext, staleContext, evalContext } =
    useBoardContext();
  const { uiSettings } = useConfigStore();

  const [conditions, setConditions] = useState<BoardFilterConditions>({});
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const word = initialQuery.trim();
    setConditions(
      editing ? normalizeBoardConditions(editing.conditions) : word ? { query: word } : {}
    );
    setName(editing?.name || "");
    setError("");
  }, [isOpen, editing, initialQuery]);

  const panelOptions = useMemo(
    () => [
      { label: "全部面板", value: "all" },
      ...panels.map((panel) => ({ label: panel.name, value: `panel:${panel.id}` })),
    ],
    [panels]
  );
  const ruleOptions = useMemo(
    () => [
      { label: "全部规则（不限）", value: "all" },
      ...rules.map((rule) => ({
        label: rule.enabled ? rule.name : `${rule.name}（已停用）`,
        value: `rule:${rule.id}`,
      })),
    ],
    [rules]
  );
  const tagSummaries = useMemo(() => summarizeTabTags(aiTabTags || {}), [aiTabTags]);
  const tagOptions = useMemo(
    () => [
      { label: "全部 AI 标签", value: "all" },
      ...tagSummaries.map((item) => ({
        label: `#${item.tag} (${item.count})`,
        value: `tag:${item.tag}`,
      })),
    ],
    [tagSummaries]
  );
  const containerOptions = useMemo(
    () => [
      { label: "全部容器", value: "all" },
      ...Object.values(containers).map((container) => ({
        label: container.name || container.id,
        value: `container:${container.id}`,
      })),
    ],
    [containers]
  );

  const normalized = useMemo(() => normalizeBoardConditions(conditions), [conditions]);
  const canSave = hasBoardConditions(normalized);
  const previewCount = useMemo(
    () => collectBoardColumnTabIds(allTabs, normalized, evalContext).length,
    [allTabs, normalized, evalContext]
  );
  const automaticName = useMemo(
    () => buildBoardColumnName(normalized, nameContext),
    [normalized, nameContext]
  );
  const staleReasons = useMemo(
    () => resolveBoardStaleReasons(normalized, staleContext),
    [normalized, staleContext]
  );
  const pinnedExemptHint =
    previewCount === 0 &&
    Boolean(normalized.onlyPinned) &&
    Boolean(normalized.ruleId || normalized.onlyUnmatched) &&
    Boolean(evalContext.eligibility.exemptPinned);

  const closedPanels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of allTabs) {
      const pid = tab.panelId || "main";
      counts.set(pid, (counts.get(pid) || 0) + 1);
    }
    return resolveClosedPanels(uiSettings.boardClosedPanels || [], panels).filter(
      (mark) => (counts.get(mark.panelId) || 0) > 0
    );
  }, [uiSettings.boardClosedPanels, panels, allTabs]);
  const closedColumns = useMemo(
    () => (uiSettings.boardColumns || []).filter((column) => column.closed),
    [uiSettings.boardColumns]
  );

  const patch = (next: Partial<BoardFilterConditions>) => {
    setConditions((prev) => normalizeBoardConditions({ ...prev, ...next }));
    setError("");
  };

  const handleSave = () => {
    if (!canSave) return;
    const status = saveBoardColumn({ id: editing?.id, conditions: normalized, name });
    if (status === "conflict") {
      setError("已存在条件相同的列，无法保存");
      return;
    }
    if (status === "panel-only") {
      setError("只剩「面板」的条件属于面板列，无法保存为筛选列");
      return;
    }
    if (status === "invalid") {
      setError("该面板已不存在，无法定位");
      return;
    }
    onClose();
  };

  const handleDelete = async (column: BoardFilterColumn) => {
    const label = (column.name || "").trim() || buildBoardColumnName(column.conditions, nameContext);
    const confirmed = await confirmAction({
      title: "删除列",
      message: `确定要永久删除列「${label || "未命名列"}」吗？`,
      confirmLabel: "删除",
      destructive: true,
    });
    if (confirmed) deleteBoardColumn(column.id);
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 110 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 120 }}>
        {isOpen && (
          <Dialog.Content
            className="w-[92vw] max-w-[440px] max-h-[85vh] rounded-2xl border border-border bg-card text-foreground shadow-[0_20px_40px_rgba(0,0,0,0.45)]"
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-[0.8rem]">
              <div className="flex items-center gap-[0.45rem]">
                <Columns3 size={15} className="text-[var(--accent)]" />
                <Dialog.Title className="text-[0.9rem] font-semibold">
                  {editing ? "编辑列" : "添加列"}
                </Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={onClose}
                  className="p-1 text-muted-foreground"
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-[0.85rem] overflow-y-auto p-[1.1rem]">
              <div>
                <div className={LABEL_CLASS}>列名（留空则自动命名）</div>
                <Input
                  type="text"
                  value={name}
                  placeholder={automaticName || "自动命名"}
                  aria-label="列名"
                  onChange={(e) => setName(e.target.value)}
                  className="px-[0.6rem] py-[0.35rem] text-[0.8rem]"
                />
              </div>

              <UnifiedSelect
                label="面板"
                value={normalized.panelId ? `panel:${normalized.panelId}` : "all"}
                options={panelOptions}
                onChange={(value) =>
                  patch({ panelId: value.startsWith("panel:") ? value.slice("panel:".length) : undefined })
                }
                placeholder="全部面板"
                contentMaxHeight="220px"
              />

              <div>
                <div className={LABEL_CLASS}>搜索词（标题或网址）</div>
                <Input
                  type="text"
                  value={conditions.query || ""}
                  placeholder="不限"
                  aria-label="搜索词"
                  onChange={(e) => patch({ query: e.target.value })}
                  className="px-[0.6rem] py-[0.35rem] text-[0.8rem]"
                />
              </div>

              <UnifiedSelect
                label="按规则"
                value={normalized.ruleId ? `rule:${normalized.ruleId}` : "all"}
                options={ruleOptions}
                onChange={(value) => {
                  const ruleId = value.startsWith("rule:") ? value.slice("rule:".length) : undefined;
                  patch({ ruleId, ...(ruleId ? { onlyUnmatched: false } : {}) });
                }}
                placeholder="全部规则（不限）"
                contentMaxHeight="220px"
              />

              <UnifiedSelect
                label="按 AI 标签"
                value={normalized.aiTag ? `tag:${normalized.aiTag}` : "all"}
                options={tagOptions}
                onChange={(value) =>
                  patch({ aiTag: value.startsWith("tag:") ? value.slice("tag:".length) : undefined })
                }
                placeholder={tagSummaries.length > 0 ? "全部 AI 标签" : "尚未执行 AI 打标"}
                disabled={tagSummaries.length === 0}
                contentMaxHeight="220px"
              />

              {containerOptions.length > 1 && (
                <UnifiedSelect
                  label="容器"
                  value={normalized.containerId ? `container:${normalized.containerId}` : "all"}
                  options={containerOptions}
                  onChange={(value) =>
                    patch({
                      containerId: value.startsWith("container:")
                        ? value.slice("container:".length)
                        : undefined,
                    })
                  }
                  placeholder="全部容器"
                />
              )}

              <div className="flex flex-col gap-[0.65rem] border-t border-[var(--border-subtle)] pt-3">
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="仅规则未命中"
                  checked={Boolean(normalized.onlyUnmatched)}
                  onChange={(checked) =>
                    patch({ onlyUnmatched: checked, ...(checked ? { ruleId: undefined } : {}) })
                  }
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="仅置顶标签"
                  checked={Boolean(normalized.onlyPinned)}
                  onChange={(checked) =>
                    patch({ onlyPinned: checked, ...(checked ? { onlyDuplicates: false } : {}) })
                  }
                />
                <SwitchRow
                  variant="inline"
                  fontSize="0.78rem"
                  label="仅重复 URL"
                  checked={Boolean(normalized.onlyDuplicates)}
                  onChange={(checked) =>
                    patch({ onlyDuplicates: checked, ...(checked ? { onlyPinned: false } : {}) })
                  }
                />
              </div>

              <div className="flex flex-col gap-[0.3rem] border-t border-[var(--border-subtle)] pt-[0.7rem] text-[0.76rem] text-muted-foreground">
                <span>
                  预览：<b className="text-foreground">{previewCount}</b> 个标签页
                </span>
                {pinnedExemptHint && <span>置顶标签页被规则资格豁免，因此没有结果</span>}
                {staleReasons.length > 0 && (
                  <span className="text-[var(--warning)]">{boardStaleMessage(staleReasons)}</span>
                )}
                {error && <span className="text-destructive">{error}</span>}
              </div>

              {!editing && (
                <div className="flex flex-col gap-[0.35rem] border-t border-[var(--border-subtle)] pt-3">
                  <div className={LABEL_CLASS}>已关闭的列（勾选恢复）</div>
                  {closedPanels.length === 0 && closedColumns.length === 0 && (
                    <div className="text-[0.74rem] text-muted-foreground">
                      没有已关闭的列
                    </div>
                  )}
                  {closedPanels.map((mark) => (
                    <div
                      key={`panel:${mark.panelId}`}
                      className="flex items-center gap-2"
                    >
                      <Checkbox
                        size="sm"
                        checked={false}
                        ariaLabel={`恢复面板列 ${mark.panelName}`}
                        onChange={() => setBoardPanelClosed(mark.panelId, mark.panelName, false)}
                      />
                      <span className="min-w-0 flex-1 text-[0.78rem]">
                        {mark.panelName}
                      </span>
                      <span className="text-[0.68rem] text-muted-foreground">面板列</span>
                    </div>
                  ))}
                  {closedColumns.map((column) => {
                    const label =
                      (column.name || "").trim() ||
                      buildBoardColumnName(column.conditions, nameContext) ||
                      "未命名列";
                    return (
                      <div
                        key={column.id}
                        className="flex items-center gap-2"
                      >
                        <Checkbox
                          size="sm"
                          checked={false}
                          ariaLabel={`恢复列 ${label}`}
                          onChange={() => setBoardColumnClosed(column.id, false)}
                        />
                        <span
                          className="min-w-0 flex-1 truncate text-[0.78rem]"
                          title={label}
                        >
                          {label}
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => handleDelete(column)}
                          title="永久删除该列"
                          aria-label={`删除列 ${label}`}
                          className="px-1.5 py-0.5 text-muted-foreground"
                        >
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-[0.4rem] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[1.15rem] py-3">
              <Button variant="outline" size="xs" pill onClick={onClose}>
                取消
              </Button>
              <Button variant="solid" size="xs" pill disabled={!canSave} onClick={handleSave}>
                {editing ? "保存" : "添加列"}
              </Button>
            </div>
          </Dialog.Content>
        )}
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
