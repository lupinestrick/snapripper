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

const STATUS_BADGE_BASE: React.CSSProperties = {
  fontSize: "0.66rem",
  fontWeight: 600,
  flexShrink: 0,
};

const EFFECTIVE_BADGE: React.CSSProperties = {
  ...STATUS_BADGE_BASE,
  backgroundColor: "var(--success-subtle)",
  borderColor: "var(--success-border)",
  color: "var(--success)",
};

const SHADOWED_BADGE: React.CSSProperties = {
  ...STATUS_BADGE_BASE,
  backgroundColor: "var(--warning-subtle)",
  borderColor: "var(--warning-border)",
  color: "var(--warning)",
};

const DISABLED_BADGE: React.CSSProperties = {
  ...STATUS_BADGE_BASE,
  backgroundColor: "var(--bg-subtle)",
  borderColor: "var(--border-subtle)",
  color: "var(--text-muted)",
};

const DRAFT_BADGE: React.CSSProperties = {
  ...STATUS_BADGE_BASE,
  backgroundColor: "var(--accent-subtle)",
  borderColor: "var(--accent-border)",
  color: "var(--accent-text)",
};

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
        style={EFFECTIVE_BADGE}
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
        style={{ ...SHADOWED_BADGE, maxWidth: 200 }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          被「{ownerName}」抢占
        </span>
      </Badge>
    );
  }
  if (row.status === "disabled") {
    return (
      <Badge variant="subtle" size="sm" style={DISABLED_BADGE}>
        已停用
      </Badge>
    );
  }
  return (
    <Badge variant="subtle" size="sm" style={DRAFT_BADGE}>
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
          style={{
            width: "min(600px, 92vw)",
            maxHeight: "82vh",
            borderRadius: "1rem",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            border: "1px solid var(--border-card)",
            backgroundColor: "var(--bg-card)",
            boxShadow: "0 20px 44px rgba(0, 0, 0, 0.45)",
          }}
        >
          <header
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.65rem",
              padding: "0.9rem 1.25rem",
              background: "var(--bg-surface)",
              borderBottom: "1px solid var(--border-subtle)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", minWidth: 0 }}>
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "0.55rem",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)",
                  color: "var(--accent)",
                  flexShrink: 0,
                }}
              >
                <Eye size={14} aria-hidden="true" />
              </div>
              <Dialog.Title
                title={`${rule.name || "未命名规则"} · 命中标签`}
                style={{
                  fontSize: "0.95rem",
                  fontWeight: 700,
                  color: "var(--text-main)",
                  margin: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {rule.name || "未命名规则"} · 命中标签
              </Dialog.Title>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexShrink: 0 }}>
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
                  style={{ width: 28, height: 28, padding: 0 }}
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </Dialog.CloseTrigger>
            </div>
          </header>

          <div
            style={{
              padding: "0.75rem 1.25rem",
              borderBottom: "1px solid var(--border-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: "0.55rem",
              backgroundColor: "var(--bg-card)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
              <Input
                type="text"
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="按标题或 URL 搜索命中标签..."
                aria-label="搜索命中标签"
                style={{ flex: 1, fontSize: "0.78rem" }}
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

          <div
            style={{
              padding: "1rem 1.25rem",
              overflowY: "auto",
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
            }}
          >
            {filteredRows.length === 0 ? (
              <div
                style={{
                  fontSize: "0.8rem",
                  color: "var(--text-muted)",
                  textAlign: "center",
                  padding: "1.5rem 0",
                }}
              >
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
                    style={{
                      padding: "0.65rem 0.85rem",
                      borderRadius: "0.65rem",
                      border: "1px solid var(--border-subtle)",
                      backgroundColor: "var(--bg-surface)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.75rem",
                    }}
                  >
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.2rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", minWidth: 0 }}>
                        <span
                          title={tab.title || "(无标题)"}
                          style={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color: "var(--text-main)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {tab.title || "(无标题)"}
                        </span>
                        <Badge
                          variant="subtle"
                          size="sm"
                          style={{ fontSize: "0.65rem", flexShrink: 0 }}
                        >
                          {panelLabel}
                        </Badge>
                      </div>
                      <div
                        title={tab.url}
                        style={{
                          fontSize: "0.72rem",
                          color: "var(--text-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {tab.url}
                      </div>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.35rem",
                        flexShrink: 0,
                      }}
                    >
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
                        style={{ width: 26, height: 26, padding: 0 }}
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
                            style={{
                              height: 26,
                              padding: "0 0.5rem",
                              fontSize: "0.68rem",
                              color: "var(--text-muted)",
                            }}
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
                            style={{ width: 26, height: 26, padding: 0, color: "var(--danger)" }}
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
                            style={{ width: 26, height: 26, padding: 0, color: "var(--danger)" }}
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
            <div
              style={{
                padding: "0.55rem 1.25rem",
                borderTop: "1px solid var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
                fontSize: "0.72rem",
                color: "var(--text-muted)",
              }}
            >
              另有 {details.excludedMatches} 个已固定/内部页面/分组标签符合条件，不参与归类
            </div>
          )}
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
