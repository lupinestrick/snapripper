import type { AIReasoningEffort } from "@/types/ai";

/** 思考强度（全局共享）的档位与文案，聊天框与调用参数设置共用 */
export const THINKING_EFFORT_OPTIONS: readonly { value: AIReasoningEffort; label: string }[] = [
  { value: "off", label: "关闭" },
  { value: "auto", label: "自动" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
];
