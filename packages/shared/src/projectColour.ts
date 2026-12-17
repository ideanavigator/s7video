// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// One colour per project (S7V-148). The server gives each new project the least-used colour and
// stores it (`colour` on the project shell); a project without one, from an older server, gets a
// colour from its id. The sidebar, the chat header, the Projects page and Search all call
// `projectColourVariable`, so a project shows the same colour everywhere. A project group (the
// sidebar's Pinned row) is coloured by the group's own snapshot, which is its representative project.

/** How many project colours each theme defines (`project` in `themes/*.json`). */
export const PROJECT_COLOUR_COUNT = 8;

/** What a project's colour is read from: any project shell or group snapshot. */
export interface ColouredProject {
  readonly id: string;
  readonly colour?: number | undefined;
}

/** FNV-1a over the project id: stable across runs and machines. Only for projects without a colour. */
function idColour(projectId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < projectId.length; index++) {
    hash ^= projectId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) % PROJECT_COLOUR_COUNT) + 1;
}

/** The project's 1-based palette slot: its stored colour, or one from its id. */
export function projectColour(project: ColouredProject): number {
  const stored = project.colour;
  return stored !== undefined &&
    Number.isInteger(stored) &&
    stored >= 1 &&
    stored <= PROJECT_COLOUR_COUNT
    ? stored
    : idColour(project.id);
}

/** The theme variable holding the project's colour, for a runtime `style` value. */
export function projectColourVariable(project: ColouredProject): string {
  return `var(--project-${projectColour(project)})`;
}

/** The colour for a new project: the one fewest projects use, the lowest slot on a tie. */
export function leastUsedProjectColour(used: Iterable<number | null | undefined>): number {
  const counts = Array.from({ length: PROJECT_COLOUR_COUNT }, () => 0);
  for (const colour of used) {
    if (colour != null && colour >= 1 && colour <= PROJECT_COLOUR_COUNT) counts[colour - 1]! += 1;
  }
  return counts.indexOf(Math.min(...counts)) + 1;
}
