/**
 * Dialog layout contract shared between the page shell and individual dialogs.
 *
 * `data-dialog-style="drawer"` (the default) turns every `.sr-dialog-positioner`
 * into a full-height side drawer. Small centered dialogs opt out by spreading
 * `CLASSIC_DIALOG_LAYOUT` onto their `Dialog.Positioner`, which emits the
 * `data-dialog-layout="classic"` attribute the drawer CSS excludes.
 */
export type DialogStyleMode = "classic" | "drawer";

export const CLASSIC_DIALOG_LAYOUT = { "data-dialog-layout": "classic" } as const;

export function resolveDialogStyleMode(mode?: string | null): DialogStyleMode {
  return mode === "classic" ? "classic" : "drawer";
}
