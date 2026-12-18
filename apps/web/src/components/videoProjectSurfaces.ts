// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A video project's panel menus (S7V-102): Editor and Notes come first, and every other surface
 * folds under "More tools". Those still open, and their keys still work (PO, 2026-11-18).
 */
const VIDEO_PROJECT_SURFACES: ReadonlySet<string> = new Set(["Editor", "Notes"]);

export const MORE_TOOLS_LABEL = "More tools";

export function splitVideoProjectSurfaces<Action extends { readonly label: string }>(
  actions: ReadonlyArray<Action>,
  videoProject: boolean,
): { readonly primary: ReadonlyArray<Action>; readonly more: ReadonlyArray<Action> } {
  if (!videoProject) return { primary: actions, more: [] };
  return {
    primary: actions.filter((action) => VIDEO_PROJECT_SURFACES.has(action.label)),
    more: actions.filter((action) => !VIDEO_PROJECT_SURFACES.has(action.label)),
  };
}
