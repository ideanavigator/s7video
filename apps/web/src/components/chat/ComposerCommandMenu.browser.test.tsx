// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { ProviderDriverKind, ServerProviderSkill } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import "../../index.css";

import { render } from "../../../test/render";
import { ComposerCommandMenu, type ComposerCommandItem } from "./ComposerCommandMenu";

const skillItem = (skill: ServerProviderSkill): ComposerCommandItem => ({
  id: `skill:claudeAgent:${skill.name}`,
  type: "skill",
  provider: "claudeAgent" as ProviderDriverKind,
  skill,
  label: skill.displayName ?? `/skill:${skill.name}`,
  description: skill.description ?? "",
});

it("shows a built-in skill's friendly name in the / menu and keeps other skills' labels", async () => {
  await using screen = await render(
    <ComposerCommandMenu
      listId="composer-menu"
      items={[
        skillItem({
          name: "video:remove-silences",
          displayName: "Remove silences",
          description: "Cut the pauses from the clip.",
          path: "/app/skills/skills/remove-silences/SKILL.md",
          scope: "system",
          enabled: true,
        }),
        skillItem({
          name: "review",
          description: "Review changes.",
          path: "/home/.claude/skills/review/SKILL.md",
          scope: "user",
          enabled: true,
        }),
      ]}
      resolvedTheme="light"
      isLoading={false}
      triggerKind="slash-command"
      activeItemId={null}
      onHighlightedItemChange={() => {}}
      onSelect={() => {}}
    />,
    { router: false },
  );

  const row = (name: string) =>
    screen.container.querySelector(`[data-composer-item-id="skill:claudeAgent:${name}"]`)
      ?.textContent;
  await expect.poll(() => row("video:remove-silences")).toMatch(/^Remove silences/u);
  expect(row("video:remove-silences")).not.toContain("/skill:");
  expect(row("review")).toMatch(/^\/skill:review/u);
});

// S7V-085: the two comment skills, as the / menu lists them in a video project. The menu line
// is the skill's `shortDescription`, as `useComposerMenuItems` picks it.
const menuSkill = (skill: ServerProviderSkill): ComposerCommandItem => ({
  ...skillItem(skill),
  description: skill.shortDescription ?? skill.description ?? "",
});
const commentSkills = [
  menuSkill({
    name: "video:fix-comments",
    displayName: "Fix comments",
    shortDescription: "Make the changes your comments ask for",
    description: "Fix comments - make the changes the comments ask for. Use only if the user asks.",
    path: "/app/skills/skills/fix-comments/SKILL.md",
    scope: "system",
    enabled: true,
  }),
  menuSkill({
    name: "video:review-comments",
    displayName: "Review comments",
    shortDescription: "Answer each comment, change nothing",
    description:
      "Review comments - answer the comments and change nothing. Use only if the user asks.",
    path: "/app/skills/skills/review-comments/SKILL.md",
    scope: "system",
    enabled: true,
  }),
  // The creator's own skill, with a long code name: drawn as upstream draws it.
  menuSkill({
    name: "my-very-long-personal-skill-name-for-reviews",
    description: "Review changes.",
    path: "/home/.claude/skills/review/SKILL.md",
    scope: "user",
    enabled: true,
  }),
];

// 222 px is the menu beside the open Editor at 1180x760, 330 px at 1440x900 (UX review, B1).
it.each([222, 330, 640])(
  "shows the comment skills' whole name and menu line in a %i px menu",
  async (width) => {
    await using screen = await render(
      <div style={{ width }}>
        <ComposerCommandMenu
          listId="composer-menu"
          items={commentSkills}
          resolvedTheme="light"
          isLoading={false}
          triggerKind="slash-command"
          activeItemId={commentSkills[0]!.id}
          onHighlightedItemChange={() => {}}
          onSelect={() => {}}
        />
      </div>,
      { router: false },
    );
    const row = (name: string) =>
      screen.container.querySelector<HTMLElement>(
        `[data-composer-item-id="skill:claudeAgent:${name}"]`,
      )!;
    await expect
      .poll(() => row("video:fix-comments")?.textContent)
      .toBe("Fix commentsMake the changes your comments ask for");
    expect(row("video:review-comments").textContent).toBe(
      "Review commentsAnswer each comment, change nothing",
    );
    for (const name of ["video:fix-comments", "video:review-comments"]) {
      const [label, description] = [...row(name).querySelectorAll<HTMLElement>("span > span")];
      // Nothing of the name or of the line is cut, and neither says "System".
      expect(label!.scrollWidth).toBeLessThanOrEqual(label!.clientWidth);
      expect(description!.scrollWidth).toBeLessThanOrEqual(description!.clientWidth);
      expect(description!.scrollHeight).toBeLessThanOrEqual(description!.clientHeight + 1);
      const side = label!.getBoundingClientRect().top === description!.getBoundingClientRect().top;
      // In a narrow menu the line goes under the name; with room it stays beside it.
      if (width <= 222)
        expect(description!.getBoundingClientRect().top).toBeGreaterThan(
          label!.getBoundingClientRect().top,
        );
      if (width >= 640) expect(side).toBe(true);
    }
    // Another skill keeps upstream's row: a capped name and its source badge.
    const other = row("my-very-long-personal-skill-name-for-reviews");
    expect(other.textContent).toContain("Personal");
    const otherLabel = other.querySelector<HTMLElement>("span > span")!;
    expect(otherLabel.className).toContain("max-w-[45%]");
  },
);
