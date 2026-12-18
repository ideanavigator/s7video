// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// S7V-103 UX: a video project's chat log in editing words after a `video-showcase` replay turn
// (real video tools on a synthetic clip), "→ vN" opening Versions, and Settings with the Developer
// section closed and open, in both themes at both window sizes, into test-results/s7v-103/.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { ROOT } from "../support/paths.ts";
import {
  composer,
  expect,
  openApp,
  openSettings,
  screenshot,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
const PROJECT = "Charger reel";
const PROMPT = "Put my clip on the timeline and cut the long pauses";
const REPLY = "This turn is a video replay.";

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Projects and chats" });
const recentRows = (page: Page) => sidebar(page).locator("[data-recent-chat]");
const shot = (page: Page, name: string) => screenshot(page, `../s7v-103/${name}`);

/** A clip we make ourselves: tone, a long pause, tone, a long pause, tone (S7V-031 synth). */
function synthesizeClip(): string {
  const spec = {
    name: "s7v-103-showcase",
    width: 640,
    height: 360,
    audio: [
      { seconds: 2, toneHz: 440 },
      { seconds: 1.5 },
      { seconds: 2, toneHz: 660 },
      { seconds: 1.5 },
      { seconds: 2, toneHz: 550 },
    ],
  };
  return NodeChildProcess.execFileSync(
    process.execPath,
    ["fixtures/media/synth.ts", "--spec", JSON.stringify(spec)],
    { cwd: ROOT, encoding: "utf8" },
  ).trim();
}

/** The folder the app made for a new project: the only one holding a `project.json` by that name. */
function projectFolder(home: string, title: string): string {
  const found: string[] = [];
  const walk = (folder: string, depth: number) => {
    if (depth > 4) return;
    for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const path = NodePath.join(folder, entry.name);
      if (entry.name === title && NodeFS.existsSync(NodePath.join(path, "project.json"))) {
        found.push(path);
      } else walk(path, depth + 1);
    }
  };
  walk(home, 0);
  expect(found, `one "${title}" project folder in the test home`).toHaveLength(1);
  return found[0]!;
}

test.describe("video project words UX", () => {
  test("should tell a video turn in editing words and keep Developer settings closed", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(480_000);
    const setup = await openApp(browser, { server, network, newThread: false });
    const page = setup.page;
    await sidebar(page).getByRole("button", { name: "New video project" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("New project", { exact: true }).first().click();
    await page.keyboard.type(PROJECT);
    await page.keyboard.press("Enter");
    await expect(dialog.getByText(`Created ${PROJECT}`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(composer(page)).toBeVisible();

    NodeFS.copyFileSync(
      synthesizeClip(),
      NodePath.join(projectFolder(server.home, PROJECT), "showcase.mp4"),
    );

    await page.locator('[data-chat-provider-model-picker="true"]').first().click();
    await page.getByText("Video showcase", { exact: true }).first().click();
    await composer(page).click();
    await page.keyboard.type(PROMPT);
    await page.keyboard.press("Enter");
    await expect(page.getByText(REPLY)).toBeVisible({ timeout: 180_000 });

    // AC-3: the turn's row names what changed, not how long it worked or which files moved.
    const timeline = page.locator("[data-timeline-root]").first();
    await expect(timeline.getByText(/Worked for/)).toHaveCount(0);
    await expect(timeline.getByText(/changed files?/)).toHaveCount(0);
    await expect(timeline.getByText(/\d+ s shorter/).first()).toBeVisible();

    // AC-4: each tool row that made a version links to it in Versions.
    await timeline
      .getByText(/Made \d+ changes? to your video/)
      .first()
      .click();
    const marks = timeline.getByRole("button", { name: /^Open v\d+ in Versions$/ });
    await expect(marks.first()).toBeVisible();
    const last = marks.last();
    const label = (await last.getAttribute("aria-label")) ?? "";
    const version = /v(\d+)/.exec(label)?.[1];
    await last.click();
    const versions = page.getByRole("list", { name: "Versions" });
    await expect(versions).toBeVisible();
    await expect(versions.locator(`[data-version="${version}"]`)).toBeInViewport();

    // AC-5: the chat is named from the prompt.
    await expect(recentRows(page).first()).not.toContainText("showcase.mp4");
    await setup.context.close();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page: view } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        await recentRows(view).first().click();
        await expect(view.getByText(REPLY)).toBeVisible();
        await view
          .getByText(/Made \d+ changes? to your video/)
          .first()
          .click();
        await shot(view, "work-log");

        await openSettings(view);
        const settings = view.getByRole("dialog", { name: "Settings" });
        await expect(
          settings.getByRole("tree", { name: "Settings sections" }).getByRole("treeitem"),
        ).toHaveText([
          "Editing",
          "Assistant",
          "Speech model",
          "Appearance",
          "Storage",
          "Privacy",
          "About",
          "Archived chats",
        ]);
        await expect(settings.getByRole("button", { name: "Developer" })).toHaveAttribute(
          "aria-expanded",
          "false",
        );
        await shot(view, "settings-developer-closed");

        await settings.getByRole("button", { name: "Developer" }).click();
        await settings.getByRole("switch", { name: "Show developer settings" }).click();
        await expect(
          settings
            .getByRole("tree", { name: "Developer settings" })
            .getByRole("treeitem", { name: "Diffs" }),
        ).toBeVisible();
        await shot(view, "settings-developer-open");

        // AC-6: the switch is remembered across a reload, then put back for the next run.
        await view.reload();
        await openSettings(view);
        await settings.getByRole("button", { name: "Developer" }).click();
        const showDeveloper = settings.getByRole("switch", { name: "Show developer settings" });
        await expect(showDeveloper).toBeChecked();
        await showDeveloper.click();
        await expect(showDeveloper).not.toBeChecked();
        await context.close();
      }
    }
  });
});
