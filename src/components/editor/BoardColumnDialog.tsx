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

const LABEL_STYLE: React.CSSProperties = {
  fontSize: "0.72rem",
  color: "var(--text-muted)",
  marginBottom: "0.25rem",
};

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
            style={{
              maxWidth: "440px",
              width: "92vw",
              maxHeight: "85vh",
              backgroundColor: "var(--bg-card)",
              border: "1px solid var(--border-card)",
              borderRadius: "1rem",
              color: "var(--text-main)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              boxShadow: "0 20px 40px rgba(0,0,0,0.45)",
            }}
          >
            <div
              style={{
                padding: "0.8rem 1.15rem",
                borderBottom: "1px solid var(--border-subtle)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                <Columns3 size={15} style={{ color: "var(--accent)" }} />
                <Dialog.Title style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                  {editing ? "编辑列" : "添加列"}
                </Dialog.Title>
              </div>
              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  pill
                  onClick={onClose}
                  style={{ color: "var(--text-muted)", padding: "4px" }}
                >
                  <X size={15} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>

            <div
              style={{
                padding: "1.1rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.85rem",
                overflowY: "auto",
                flex: 1,
                minHeight: 0,
              }}
            >
              <div>
                <div style={LABEL_STYLE}>列名（留空则自动命名）</div>
                <Input
                  type="text"
                  value={name}
                  placeholder={automaticName || "自动命名"}
                  aria-label="列名"
                  onChange={(e) => setName(e.target.value)}
                  style={{ padding: "0.35rem 0.6rem", fontSize: "0.8rem" }}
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
                <div style={LABEL_STYLE}>搜索词（标题或网址）</div>
                <Input
                  type="text"
                  value={conditions.query || ""}
                  placeholder="不限"
                  aria-label="搜索词"
                  onChange={(e) => patch({ query: e.target.value })}
                  style={{ padding: "0.35rem 0.6rem", fontSize: "0.8rem" }}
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

              <div
                style={{
                  borderTop: "1px solid var(--border-subtle)",
                  paddingTop: "0.75rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.65rem",
                }}
              >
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

              <div
                style={{
                  borderTop: "1px solid var(--border-subtle)",
                  paddingTop: "0.7rem",
                  fontSize: "0.76rem",
                  color: "var(--text-muted)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.3rem",
                }}
              >
                <span>
                  预览：<b style={{ color: "var(--text-main)" }}>{previewCount}</b> 个标签页
                </span>
                {pinnedExemptHint && <span>置顶标签页被规则资格豁免，因此没有结果</span>}
                {staleReasons.length > 0 && (
                  <span style={{ color: "var(--warning)" }}>{boardStaleMessage(staleReasons)}</span>
                )}
                {error && <span style={{ color: "var(--danger)" }}>{error}</span>}
              </div>

              {!editing && (
                <div
                  style={{
                    borderTop: "1px solid var(--border-subtle)",
                    paddingTop: "0.75rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.35rem",
                  }}
                >
                  <div style={LABEL_STYLE}>已关闭的列（勾选恢复）</div>
                  {closedPanels.length === 0 && closedColumns.length === 0 && (
                    <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                      没有已关闭的列
                    </div>
                  )}
                  {closedPanels.map((mark) => (
                    <div
                      key={`panel:${mark.panelId}`}
                      style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
                    >
                      <Checkbox
                        size="sm"
                        checked={false}
                        ariaLabel={`恢复面板列 ${mark.panelName}`}
                        onChange={() => setBoardPanelClosed(mark.panelId, mark.panelName, false)}
                      />
                      <span style={{ flex: 1, minWidth: 0, fontSize: "0.78rem" }}>
                        {mark.panelName}
                      </span>
                      <span style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>面板列</span>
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
                        style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
                      >
                        <Checkbox
                          size="sm"
                          checked={false}
                          ariaLabel={`恢复列 ${label}`}
                          onChange={() => setBoardColumnClosed(column.id, false)}
                        />
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: "0.78rem",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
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
                          style={{ color: "var(--text-muted)", padding: "2px 6px" }}
                        >
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div
              style={{
                padding: "0.75rem 1.15rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.4rem",
              }}
            >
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
