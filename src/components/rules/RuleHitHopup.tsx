"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Ban, Copy, Eye, ListFilter, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Input } from "@/components/ui/input";
import { SegmentGroup } from "@/components/ui/segment-group";
import {
  RULE_HIT_DETAILS_RENDER_LIMIT,
  collectRuleHitDetails,
  getRuleEffectiveHitLabel,
  getRuleEffectiveHitTooltip,
  getVisibleRuleHitRows,
  isDomainExcludedByRule,
  normalizeRuleToDSL,
  type RuleEligibilityOptions,
  type RuleHitRow,
} from "@/services/ruleEngine";
import { toast } from "@/store/useFeedbackStore";
import { copyTextToClipboard } from "@/utils/clipboard";
import type { CategorizationRule, SideberyPanel, SideberyTab } from "@/types/sidebery";

export type RuleHitFilter = "all" | "effective" | "shadowed";

export interface RuleHitHopupProps {
  rule: CategorizationRule;
  rules: CategorizationRule[];
  tabs: SideberyTab[];
  panels?: Record<string, SideberyPanel>;
  eligibility: RuleEligibilityOptions;
  isDraft?: boolean;
  initialFilter?: RuleHitFilter;
  onClose: () => void;
  onJumpToWorkbench?: (ruleId: string) => void;
  onExcludeDomain?: (domain: string) => void;
}

const FILTER_OPTIONS: readonly { value: RuleHitFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "effective", label: "生效" },
  { value: "shadowed", label: "被抢占" },
];

const STATUS_BADGE_BASE = "shrink-0 text-[0.66rem] font-semibold";
const EFFECTIVE_BADGE_CLASS = `${STATUS_BADGE_BASE} border-[var(--success-border)] bg-[var(--success-subtle)] text-[var(--success)]`;
const SHADOWED_BADGE_CLASS = `${STATUS_BADGE_BASE} max-w-[200px] border-[var(--warning-border)] bg-[var(--warning-subtle)] text-[var(--warning)]`;
const DISABLED_BADGE_CLASS = `${STATUS_BADGE_BASE} border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-muted-foreground`;
const DRAFT_BADGE_CLASS = `${STATUS_BADGE_BASE} border-[var(--accent-border)] bg-accent text-accent-foreground`;

function getTabDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function renderStatusBadge(row: RuleHitRow, rule: CategorizationRule): React.ReactNode {
  if (row.status === "effective") {
    return (
      <Badge
        variant="subtle"
        size="sm"
        title={getRuleEffectiveHitTooltip(rule)}
        className={EFFECTIVE_BADGE_CLASS}
      >
        {getRuleEffectiveHitLabel(rule)}
      </Badge>
    );
  }
  if (row.status === "shadowed") {
    const ownerName = row.ownerRuleName || "未知规则";
    return (
      <Badge
        variant="subtle"
        size="sm"
        title={`被「${ownerName}」抢占`}
        className={SHADOWED_BADGE_CLASS}
      >
        <span className="overflow-hidden text-ellipsis whitespace-nowrap">
          被「{ownerName}」抢占
        </span>
      </Badge>
    );
  }
  if (row.status === "disabled") {
    return (
      <Badge variant="subtle" size="sm" className={DISABLED_BADGE_CLASS}>
        已停用
      </Badge>
    );
  }
  return (
    <Badge variant="subtle" size="sm" className={DRAFT_BADGE_CLASS}>
      未创建
    </Badge>
  );
}

export function RuleHitHopup({
  rule,
  rules,
  tabs,
  panels,
  eligibility,
  isDraft = false,
  initialFilter = "all",
  onClose,
  onJumpToWorkbench,
  onExcludeDomain,
}: RuleHitHopupProps): React.ReactElement | null {
  const [filter, setFilter] = useState<RuleHitFilter>(initialFilter);
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(RULE_HIT_DETAILS_RENDER_LIMIT);

  // 切换规则或外部预选筛选变化时，重置本地筛选与搜索
  useEffect(() => {
    setFilter(initialFilter);
    setSearch("");
  }, [rule.id, initialFilter]);

  const normalizedRule = useMemo(() => normalizeRuleToDSL(rule), [rule]);

  const details = useMemo(
    () => collectRuleHitDetails(tabs, rules, normalizedRule, eligibility, { draft: isDraft }),
    [tabs, rules, normalizedRule, eligibility, isDraft]
  );

  const panelNameMap = useMemo(() => {
    const map = new Map<string, string>();
    Object.values(panels || {}).forEach((panel) => {
      if (panel?.id) {
        map.set(panel.id, panel.name || panel.id);
      }
    });
    return map;
  }, [panels]);

  const activeFilter: RuleHitFilter = isDraft ? "all" : filter;
  const query = search.trim().toLowerCase();

  const filteredRows = useMemo(() => {
    return details.rows.filter((row) => {
      if (activeFilter !== "all" && row.status !== activeFilter) return false;
      if (!query) return true;
      return (
        (row.tab.title || "").toLowerCase().includes(query) ||
        (row.tab.url || "").toLowerCase().includes(query)
      );
    });
  }, [details.rows, activeFilter, query]);

  useEffect(() => {
    setVisibleCount(RULE_HIT_DETAILS_RENDER_LIMIT);
  }, [rule.id, initialFilter, activeFilter, query]);

  const visibleRows = useMemo(
    () => getVisibleRuleHitRows(filteredRows, visibleCount),
    [filteredRows, visibleCount]
  );

  const excludedDomains = useMemo(() => {
    const set = new Set<string>();
    if (isDraft) return set;
    for (const row of details.rows) {
      const domain = row.domain ?? getTabDomain(row.tab.url);
      if (domain && isDomainExcludedByRule(normalizedRule, domain)) set.add(domain);
    }
    return set;
  }, [details.rows, isDraft, normalizedRule]);

  const isOrRule = normalizedRule.matchMode === "any";

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 140 }}>
        <Dialog.Content
          className="max-h-[82vh] w-[min(600px,92vw)] rounded-2xl border border-border bg-card shadow-[0_20px_44px_rgba(0,0,0,0.45)]"
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <header className="flex items-center justify-between gap-[0.65rem] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.9rem]">
            <div className="flex min-w-0 items-center gap-[0.55rem]">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[0.55rem] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]">
                <Eye size={14} aria-hidden="true" />
              </div>
              <Dialog.Title
                title={`${rule.name || "未命名规则"} · 命中标签`}
                className="m-0 overflow-hidden text-ellipsis whitespace-nowrap text-[0.95rem] font-bold text-foreground"
              >
                {rule.name || "未命名规则"} · 命中标签
              </Dialog.Title>
            </div>
            <div className="flex shrink-0 items-center gap-[0.4rem]">
              {!isDraft && onJumpToWorkbench && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  title="在工作台筛选命中标签页"
                  onClick={() => onJumpToWorkbench(rule.id)}
                >
                  <ListFilter size={12} aria-hidden="true" />
                  <span>在工作台筛选</span>
                </Button>
              )}
              <Dialog.CloseTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  title="关闭"
                  aria-label="关闭"
                  className="h-7 w-7 p-0"
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>
          </header>

          <div className="flex flex-col gap-[0.55rem] border-b border-[var(--border-subtle)] bg-card px-5 py-3">
            <div className="flex items-center gap-[0.6rem]">
              <Input
                type="text"
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="按标题或 URL 搜索命中标签..."
                aria-label="搜索命中标签"
                className="flex-1 text-[0.78rem]"
              />
              <Badge
                variant="subtle"
                size="sm"
                title={`显示 ${filteredRows.length} / 共 ${details.rows.length}`}
              >
                {filteredRows.length}/{details.rows.length}
              </Badge>
            </div>
            {!isDraft && (
              <SegmentGroup
                value={filter}
                onChange={(value) => setFilter(value)}
                options={FILTER_OPTIONS.map((option) =>
                  option.value === "effective"
                    ? { ...option, label: getRuleEffectiveHitLabel(normalizedRule) }
                    : option
                )}
                size="sm"
                ariaLabel="按命中状态筛选"
              />
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-5 py-4">
            {filteredRows.length === 0 ? (
              <div className="py-6 text-center text-[0.8rem] text-muted-foreground">
                {details.rows.length === 0
                  ? "当前快照中没有命中该规则的标签页"
                  : "没有符合筛选或搜索条件的标签页"}
              </div>
            ) : (
              <>
                {visibleRows.map((row, idx) => {
                const tab = row.tab;
                const domain = row.domain ?? getTabDomain(tab.url);
                const panelLabel =
                  panelNameMap.get(tab.panelId) || panels?.[tab.panelId]?.name || tab.panelId || "默认";
                const excluded = !isDraft && domain ? excludedDomains.has(domain) : false;

                return (
                  <div
                    key={`${tab.id}_${idx}`}
                    data-hit-row={row.status}
                    className="flex items-center justify-between gap-3 rounded-[0.65rem] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-[0.85rem] py-[0.65rem]"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-[0.2rem]">
                      <div className="flex min-w-0 items-center gap-[0.45rem]">
                        <span
                          title={tab.title || "(无标题)"}
                          className="overflow-hidden text-ellipsis whitespace-nowrap text-[0.8rem] font-semibold text-foreground"
                        >
                          {tab.title || "(无标题)"}
                        </span>
                        <Badge
                          variant="subtle"
                          size="sm"
                          className="shrink-0 text-[0.65rem]"
                        >
                          {panelLabel}
                        </Badge>
                      </div>
                      <div
                        title={tab.url}
                        className="overflow-hidden text-ellipsis whitespace-nowrap text-[0.72rem] text-muted-foreground"
                      >
                        {tab.url}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-[0.35rem]">
                      {renderStatusBadge(row, normalizedRule)}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        title="复制 URL"
                        aria-label="复制 URL"
                        onClick={async () => {
                          const copied = await copyTextToClipboard(tab.url);
                          if (copied) {
                            toast.success("已复制 URL");
                          } else {
                            toast.error("复制失败，请手动复制");
                          }
                        }}
                        className="h-[26px] w-[26px] p-0"
                      >
                        <Copy size={13} aria-hidden="true" />
                      </Button>
                      {!isDraft &&
                        domain &&
                        (excluded ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled
                            title="已排除"
                            aria-label={`域名 ${domain} 已排除`}
                            className="h-[26px] px-2 text-[0.68rem] text-muted-foreground"
                          >
                            已排除
                          </Button>
                        ) : isOrRule ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled
                            title="先改为全部条件满足（AND）才能排除域名"
                            aria-label="先改为全部条件满足（AND）才能排除域名"
                            className="h-[26px] w-[26px] p-0 text-[var(--danger)]"
                          >
                            <Ban size={13} aria-hidden="true" />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            title={`排除域名 ${domain}`}
                            aria-label={`排除域名 ${domain}`}
                            onClick={() => onExcludeDomain?.(domain)}
                            className="h-[26px] w-[26px] p-0 text-[var(--danger)]"
                          >
                            <Ban size={13} aria-hidden="true" />
                          </Button>
                        ))}
                    </div>
                  </div>
                );
              })}
                {filteredRows.length > visibleRows.length && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setVisibleCount((count) => count + RULE_HIT_DETAILS_RENDER_LIMIT)
                    }
                  >
                    显示更多（还有 {filteredRows.length - visibleRows.length} 条）
                  </Button>
                )}
              </>
            )}
          </div>

          {details.excludedMatches > 0 && (
            <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-[0.55rem] text-[0.72rem] text-muted-foreground">
              另有 {details.excludedMatches} 个已固定/内部页面/分组标签符合条件，不参与归类
            </div>
          )}
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
