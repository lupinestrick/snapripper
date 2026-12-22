"use client";

import { useState } from "react";
import type { SideberyTab } from "@/types/sidebery";
import { DEFAULT_RULES_SETTINGS } from "@/services/ruleEngine";
import { planDisableZeroHitRules, planRulesSort } from "@/services/ruleOperations";
import { useConfigStore } from "@/store/useConfigStore";
import { confirmAction, toast } from "@/store/useFeedbackStore";
import { commitRuleSet, validateRuleCommit } from "./ruleCommitActions";
import type { PendingRuleChange } from "./RuleBatchReviewModal";

export interface RuleBatchActions {
  review: PendingRuleChange | null;
  closeReview: () => void;
  confirmReview: () => void;
  handleSortByHits: () => void;
  handleDisableZeroHits: () => void;
  handleResetDefaultRules: () => Promise<void>;
}

export function useRuleBatchActions(tabs: SideberyTab[]): RuleBatchActions {
  const { rulesSettings, exemptPinned, exemptInternalPages } = useConfigStore();
  const [review, setReview] = useState<PendingRuleChange | null>(null);

  const closeReview = () => setReview(null);

  const handleSortByHits = () => {
    const plan = planRulesSort(tabs, rulesSettings.rules, { exemptPinned, exemptInternalPages });
    if (plan.rules.every((rule, i) => rule.id === rulesSettings.rules[i].id)) {
      toast.info("当前规则已按命中数排序");
      return;
    }
    setReview({ kind: "sort", before: rulesSettings, tabs, plan });
  };

  const handleDisableZeroHits = () => {
    const plan = planDisableZeroHitRules(tabs, rulesSettings.rules, { exemptPinned, exemptInternalPages });
    if (!plan.candidates.length) {
      toast.info("没有可停用的零匹配规则，被遮蔽的规则会保留");
      return;
    }
    setReview({ kind: "disable", before: rulesSettings, tabs, plan });
  };

  const confirmReview = () => {
    if (!review) return;
    if (
      review.tabs !== tabs ||
      JSON.stringify(useConfigStore.getState().rulesSettings) !== JSON.stringify(review.before)
    ) {
      setReview(null);
      toast.warning("快照或规则已变化，请重新预览操作");
      return;
    }
    const label = review.kind === "sort" ? "按命中数排序" : "停用零匹配规则";
    const validation = validateRuleCommit(review.plan.rules);
    if (!validation.valid) {
      setReview(null);
      toast.warning(validation.error || "规则校验失败，未应用批量操作");
      return;
    }
    if (!commitRuleSet(review.plan.rules, label)) {
      setReview(null);
      toast.warning("批量操作未产生变更，未写入撤销记录");
      return;
    }
    setReview(null);
    toast.success("规则已更新，可撤销本次操作");
  };

  const handleResetDefaultRules = async () => {
    const confirmed = await confirmAction({
      title: "恢复默认规则",
      message: "确定恢复为默认预设规则列表？当前自定义规则将被替换。",
      confirmLabel: "恢复默认",
      destructive: true,
    });
    if (!confirmed) return;
    const validation = validateRuleCommit(DEFAULT_RULES_SETTINGS.rules);
    if (!validation.valid) {
      toast.warning(validation.error || "默认规则校验失败，未应用");
      return;
    }
    if (!commitRuleSet(DEFAULT_RULES_SETTINGS.rules, "恢复默认规则")) {
      toast.info("当前规则已是默认预设");
      return;
    }
    toast.success("已恢复默认预设规则");
  };

  return {
    review,
    closeReview,
    confirmReview,
    handleSortByHits,
    handleDisableZeroHits,
    handleResetDefaultRules,
  };
}
