// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The / menu in a video project (S7V-102, follow-up C1): the built-in video skills come first and
 * every coding command and personal skill follows, still there for whoever wants it.
 */
const VIDEO_SKILL_PREFIX = "video:";

export function videoSkillsFirst<
  Item extends { readonly type: string; readonly skill?: { readonly name: string } },
>(items: ReadonlyArray<Item>): Item[] {
  const isVideoSkill = (item: Item) =>
    item.type === "skill" && item.skill?.name.startsWith(VIDEO_SKILL_PREFIX) === true;
  return [...items.filter(isVideoSkill), ...items.filter((item) => !isVideoSkill(item))];
}
