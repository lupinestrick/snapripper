"use client";

import { Dialog } from "@/components/ui/dialog";
import { CLASSIC_DIALOG_LAYOUT } from "@/constants/dialogLayout";
import { Button } from "@/components/ui/button";
import type { RulesSettings, SideberyTab } from "@/types/sidebery";
import type { planDisableZeroHitRules, planRulesSort } from "@/services/ruleOperations";
import { summarizeRuleSortChanges } from "./ruleBatchReview";
import { X } from "lucide-react";

export type PendingRuleChange = {
  before: RulesSettings;
  tabs: SideberyTab[];
} & ({ kind: "disable"; plan: ReturnType<typeof planDisableZeroHitRules> }
  | { kind: "sort"; plan: ReturnType<typeof planRulesSort> });

export function RuleBatchReviewModal({ review, onClose, onConfirm }: {
  review: PendingRuleChange | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!review) return null;
  const sortSummary =
    review.kind === "sort" ? summarizeRuleSortChanges(review.plan.changes) : null;
  return (
    <Dialog.Root open onOpenChange={open => !open && onClose()}>
      <Dialog.Backdrop style={{ zIndex: 140 }} />
      <Dialog.Positioner {...CLASSIC_DIALOG_LAYOUT} style={{ zIndex: 150 }}>
        <Dialog.Content style={{ width: "min(560px, 94vw)", maxHeight: "82vh", display: "flex", flexDirection: "column",
          backgroundColor: "var(--bg-card)", color: "var(--text-main)", border: "1px solid var(--border-card)", borderRadius: "1rem", overflow: "hidden" }}>
          <header style={{ padding: "0.9rem 1.1rem", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--border-subtle)" }}>
            <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600 }}>
              {review.kind === "disable" ? "确认停用零匹配规则" : "确认调整规则优先级"}
            </Dialog.Title>
            <Button variant="ghost" size="xs" aria-label="关闭确认" onClick={onClose}><X size={15} aria-hidden="true" /></Button>
          </header>
          <div style={{ padding: "1rem 1.1rem", overflowY: "auto", fontSize: "0.8rem", display: "grid", gap: "0.8rem" }}>
            {review.kind === "disable" ? <>
              <Dialog.Description>将停用以下 {review.plan.candidates.length} 条在当前快照完全无匹配的已启用规则。</Dialog.Description>
              <p style={{ color: "var(--text-muted)", margin: 0 }}>保留 {review.plan.shadowedRules.length} 条存在匹配但被前置规则完全遮蔽的规则。不据单份快照自动删除规则。</p>
              <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>{review.plan.candidates.map(rule => <li key={rule.id} style={{ padding: "0.2rem 0" }}>{rule.name}</li>)}</ul>
            </> : <>
              <Dialog.Description>排序后，{review.plan.changes.length} 个普通非豁免标签的优先命中归属将发生变化。</Dialog.Description>
              <p style={{ color: "var(--text-muted)", margin: 0 }}>这里只比较条件归属，不代表实际移动数量；子树保护、成组阈值与最终变更仍以处理中心 Diff 为准。</p>
              <div style={{ overflowWrap: "anywhere" }}><strong>新顺序：</strong>{review.plan.rules.map(rule => rule.name).join(" → ")}</div>
              {sortSummary && sortSummary.transitions.length > 0 && (
                <div>
                  <div style={{ fontWeight: 600, marginBottom: "0.25rem" }}>归属变化汇总</div>
                  <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
                    {sortSummary.transitions.map((transition) => (
                      <li key={`${transition.fromRuleName}_${transition.toRuleName}`} style={{ padding: "0.1rem 0", color: "var(--text-muted)" }}>
                        {transition.fromRuleName} → {transition.toRuleName}：{transition.count} 个标签
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {sortSummary && sortSummary.visible.length > 0 && (
                <div>
                  <div style={{ fontWeight: 600, marginBottom: "0.25rem" }}>
                    变化明细（展示前 {sortSummary.visible.length} 条 / 共 {sortSummary.total} 条）
                  </div>
                  <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
                    {sortSummary.visible.map((change, i) => <li key={`${change.tabId}_${i}`} style={{ padding: "0.35rem 0" }}>
                      <div style={{ overflowWrap: "anywhere" }}>{change.title}</div>
                      <div style={{ color: "var(--text-muted)" }}>{change.fromRuleName} → {change.toRuleName}</div>
                    </li>)}
                  </ul>
                  {sortSummary.hiddenCount > 0 && (
                    <p style={{ color: "var(--text-muted)", margin: "0.35rem 0 0" }}>
                      另有 {sortSummary.hiddenCount} 个标签归属将变化（共 {sortSummary.total} 个）。
                    </p>
                  )}
                </div>
              )}
            </>}
          </div>
          <footer style={{ padding: "0.8rem 1.1rem", borderTop: "1px solid var(--border-subtle)", display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
            <Button variant="outline" size="sm" onClick={onClose}>取消</Button>
            <Button variant="solid" size="sm" onClick={onConfirm}>{review.kind === "disable" ? "确认停用" : "确认排序"}</Button>
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
