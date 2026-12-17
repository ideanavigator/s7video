// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// One colour per project (S7V-148): the sidebar's swatches, the chat header, the Projects page and
// Search all call these, so a project shows the same colour everywhere and after every restart.

/** How many project colours each theme defines (`project` in `themes/*.json`). */
export const PROJECT_COLOUR_COUNT = 8;

/** FNV-1a over the project id: stable across runs and machines, and spread across the palette. */
export function projectColourIndex(projectId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < projectId.length; index++) {
    hash ^= projectId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % PROJECT_COLOUR_COUNT;
}

/** The theme variable holding the project's colour, for a runtime `style` value. */
export function projectColourVariable(projectId: string): string {
  return `var(--project-${projectColourIndex(projectId) + 1})`;
}
