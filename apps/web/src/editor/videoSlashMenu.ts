// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The / menu in a video project (S7V-102, follow-up C1): the built-in video skills come first and
 * every coding command and personal skill follows, still there for whoever wants it.
 */
const VIDEO_SKILL_PREFIX = "video:";

/**
 * The skills in `apps/server/skills/skills/`. Claude lists them as `video:<name>` (a plugin);
 * Codex lists the bare folder names (an extra skills root). A test keeps this list in step.
 */
export const BUILT_IN_VIDEO_SKILLS: ReadonlySet<string> = new Set([
  "add-captions",
  "add-sound-and-music",
  "caption-style",
  "fix-comments",
  "punch-in-zoom",
  "remove-silences",
  "review-comments",
]);

export function videoSkillsFirst<
  Item extends { readonly type: string; readonly skill?: { readonly name: string } },
>(items: ReadonlyArray<Item>): Item[] {
  const isVideoSkill = (item: Item) => {
    const name = item.type === "skill" ? item.skill?.name : undefined;
    return (
      name !== undefined && (name.startsWith(VIDEO_SKILL_PREFIX) || BUILT_IN_VIDEO_SKILLS.has(name))
    );
  };
  return [...items.filter(isVideoSkill), ...items.filter((item) => !isVideoSkill(item))];
}
