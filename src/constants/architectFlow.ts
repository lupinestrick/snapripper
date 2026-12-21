export type ArchitectFlowMode = "grill" | "outline" | "direct";

export const ARCHITECT_FLOW_MODE_OPTIONS: readonly { value: ArchitectFlowMode; label: string }[] = [
  { value: "grill", label: "反问" },
  { value: "outline", label: "生成大纲" },
  { value: "direct", label: "直出方案" },
];

/**
 * Single source of truth for how the AI Architect starts a reorganization.
 * Legacy configs only stored `aiArchitectSkipOutline`, so an "outline" mode with that flag on
 * still means the direct flow; `setArchitectFlowMode` keeps both fields in sync from now on.
 */
export function resolveArchitectFlowMode(
  ui:
    | { aiArchitectFlowMode?: ArchitectFlowMode; aiArchitectSkipOutline?: boolean }
    | undefined
): ArchitectFlowMode {
  if (ui?.aiArchitectFlowMode === "grill" || ui?.aiArchitectFlowMode === "direct") {
    return ui.aiArchitectFlowMode;
  }
  return ui?.aiArchitectSkipOutline ? "direct" : "outline";
}
