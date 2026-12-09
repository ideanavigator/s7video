// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { ProviderDriverKind, ServerProviderSkill } from "@t3tools/contracts";
import { page } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "../../index.css";

import { render } from "../../../test/render";
import { applyThemePalette } from "../../themePalette";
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

// S7V-085: the two comment skills, as the / menu lists them in a video project.
const commentSkills = [
  skillItem({
    name: "video:fix-comments",
    displayName: "Fix comments",
    description: "Fix comments - make the changes the comments ask for. Use only if the user asks.",
    path: "/app/skills/skills/fix-comments/SKILL.md",
    scope: "system",
    enabled: true,
  }),
  skillItem({
    name: "video:remove-silences",
    displayName: "Remove silences",
    description:
      "Remove silences - cut the pauses from the user's clip. Use only when the user asks for it.",
    path: "/app/skills/skills/remove-silences/SKILL.md",
    scope: "system",
    enabled: true,
  }),
  skillItem({
    name: "video:review-comments",
    displayName: "Review comments",
    description:
      "Review comments - answer the comments and change nothing. Use only if the user asks.",
    path: "/app/skills/skills/review-comments/SKILL.md",
    scope: "system",
    enabled: true,
  }),
];

it.each([
  ["dark", 1440, 900],
  ["light", 1440, 900],
  ["dark", 1180, 760],
  ["light", 1180, 760],
] as const)("lists Fix comments and Review comments by name (%s, %i)", async (theme, w, h) => {
  await page.viewport(w, h);
  applyThemePalette("system", theme);
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    await using screen = await render(
      <div className="flex h-screen w-screen items-end bg-background p-6 text-foreground">
        <div className="w-[640px] max-w-full">
          <ComposerCommandMenu
            listId="composer-menu"
            items={commentSkills}
            resolvedTheme={theme}
            isLoading={false}
            triggerKind="slash-command"
            activeItemId={commentSkills[0]!.id}
            onHighlightedItemChange={() => {}}
            onSelect={() => {}}
          />
        </div>
      </div>,
      { router: false },
    );
    const rows = () =>
      [...screen.container.querySelectorAll("[data-composer-item-id]")].map(
        (row) => row.textContent ?? "",
      );
    await expect.poll(() => rows().length).toBe(3);
    expect(rows()[0]).toMatch(/^Fix comments/u);
    expect(rows()[2]).toMatch(/^Review comments/u);
    expect(rows().join(" ")).not.toContain("/skill:");
    await page.screenshot({
      path: `../../../../../test-results/S7V-085/01-slash-menu-comment-skills-${theme}-${w}.png`,
    });
  } finally {
    applyThemePalette("system", "light");
    document.documentElement.classList.remove("dark");
  }
});
