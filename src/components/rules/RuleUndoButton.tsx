"use client";

import { Button } from "@/components/ui/button";
import { useConfigStore } from "@/store/useConfigStore";
import { useRulesUndoStore } from "@/store/useRulesUndoStore";
import { toast } from "@/store/useFeedbackStore";
import { Undo2 } from "lucide-react";

export function RuleUndoButton() {
  const settings = useConfigStore(s => s.rulesSettings);
  const { entry, undo } = useRulesUndoStore();
  if (!entry || JSON.stringify(settings) !== JSON.stringify(entry.after)) return null;
  return (
    <Button variant="outline" size="xs" pill aria-label="撤销规则操作" title={`撤销：${entry.label}`} onClick={() => {
      if (undo()) toast.success("已撤销上次规则操作");
      else toast.warning("规则已有后续修改，未覆盖当前配置");
    }}>
      <Undo2 size={12} />
      <span>撤销规则操作</span>
    </Button>
  );
}
