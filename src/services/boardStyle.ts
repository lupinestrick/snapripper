import { useConfigStore } from "@/store/useConfigStore";

/** Whether the board workbench style is the one on screen. */
export function isBoardWorkbenchStyle(): boolean {
  return useConfigStore.getState().uiSettings?.workbenchStyle === "board";
}
