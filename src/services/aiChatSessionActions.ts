import { confirmAction, type ConfirmOptions } from "@/store/useFeedbackStore";
import { useSnapshotStore } from "@/store/useSnapshotStore";

/**
 * Build the confirmation dialog for deleting a chat history session.
 * Generating sessions warn that deleting also aborts the in-flight request.
 */
export function buildDeleteChatSessionConfirm(sessionTitle: string, isGenerating: boolean): ConfirmOptions {
  const title = sessionTitle.trim() || "此对话";
  return {
    title: isGenerating ? "停止生成并删除对话" : "删除对话",
    message: isGenerating
      ? `「${title}」正在生成中，删除将中止当前生成并永久移除该对话历史，是否继续？`
      : `确定删除对话「${title}」？删除后无法恢复。`,
    confirmLabel: isGenerating ? "停止并删除" : "删除",
    cancelLabel: "取消",
    destructive: true,
  };
}

/**
 * Single entry point for deleting a chat session from the AI page, history strip and sidebar.
 * Returns true only when the user confirmed and the session was deleted.
 */
export async function confirmAndDeleteAiChatSession(
  sessionId: string,
  isGenerating: boolean,
  options?: {
    title?: string;
    confirm?: (options: ConfirmOptions) => Promise<boolean>;
  }
): Promise<boolean> {
  const state = useSnapshotStore.getState();
  const session = (state.aiChatSessions || []).find((s) => s.id === sessionId);
  const title = options?.title ?? session?.title ?? "";
  const confirm = options?.confirm ?? confirmAction;
  const confirmed = await confirm(buildDeleteChatSessionConfirm(title, isGenerating));
  if (!confirmed) return false;
  useSnapshotStore.getState().deleteAiChatSession(sessionId);
  return true;
}
