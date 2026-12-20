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
  showSidebar,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
const PROJECT = "Charger reel";
// Short, so a title that kept the attached clip's name would show it within 50 characters.
const PROMPT = "Make it vertical";
const REPLY = "This turn is a video replay.";
const SECOND_PROMPT = "Trim the end";
const ATTACHED_CLIP = "talking-head-01.mp4";
const SECOND_REPLY = "This second turn is a video replay too.";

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

/** The folder the app made for the new project: the one in `projects/` besides the main one. */
function projectFolder(home: string): string {
  const root = NodePath.join(home, "projects");
  const made = NodeFS.readdirSync(root, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && entry.name !== "e2e-project",
  );
  expect(
    made.map((entry) => entry.name),
    "one new project folder",
  ).toHaveLength(1);
  return NodePath.join(root, made[0]!.name);
}

/** Opens a collapsed "Made N changes to your video" group, if the expanded turn shows one. */
async function expandVideoWork(page: Page): Promise<void> {
  const group = page.getByRole("button", { name: /^Made \d+ changes? to your video/ });
  if ((await group.count()) > 0 && (await group.last().getAttribute("aria-expanded")) === "false") {
    await group.last().click();
  }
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
    // S7V-149's dialog; creating the project opens its first chat.
    const dialog = page.getByRole("dialog", { name: "New video project" });
    await dialog.getByRole("textbox", { name: "Name" }).fill(PROJECT);
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(dialog).toBeHidden();
    await expect(composer(page)).toBeVisible();

    const clip = synthesizeClip();
    NodeFS.copyFileSync(clip, NodePath.join(projectFolder(server.home), "showcase.mp4"));
    const attached = NodePath.join(server.home, ATTACHED_CLIP);
    NodeFS.copyFileSync(clip, attached);

    await page.locator('[data-chat-provider-model-picker="true"]').first().click();
    await page.getByRole("option", { name: /^Video showcase\b/ }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-chat-provider-model-picker="true"]').first()).toContainText(
      "Video showcase",
    );
    await composer(page).click();
    await page.keyboard.type(PROMPT);
    await page.locator('input[type="file"]').first().setInputFiles(attached);
    await expect(page.getByRole("button", { name: ATTACHED_CLIP }).first()).toBeVisible();
    await composer(page).click();
    await page.keyboard.press("Enter");
    await expect(page.getByText(REPLY)).toBeVisible({ timeout: 180_000 });
    await composer(page).click();
    await page.keyboard.type(SECOND_PROMPT);
    await page.keyboard.press("Enter");
    await expect(page.getByText(SECOND_REPLY)).toBeVisible({ timeout: 120_000 });

    // AC-3: each turn's row names what changed (and the length change), not time or files.
    // The sent clip went to Media at send (S7V-105), so importing its same-bytes copy gives that
    // clip back without a new version, and the turn's first change is placing it (S7V-177).
    const timeline = page.getByRole("region", { name: "Conversation" });
    await expect(
      timeline.getByRole("button", {
        name: /^Added 1 clip part to the timeline, then made the video 9:16 \(1080×1920\)/,
      }),
    ).toBeVisible();
    const trimFold = timeline.getByRole("button", { name: / · 3 s shorter$/ });
    await expect(trimFold).toBeVisible();
    await expect(timeline.getByText(/Worked for/)).toHaveCount(0);
    await expect(timeline.getByText(/changed files?/)).toHaveCount(0);

    // AC-4: the tool row that made v3 links to it in Versions. v1 is the sent clip landing in
    // Media, and turn 1 (v2) stays folded.
    await trimFold.click();
    await expandVideoWork(page);
    const mark = timeline.getByRole("button", { name: "Open v3 in Versions" });
    await expect(mark).toBeVisible();
    await expect(timeline.getByRole("button", { name: "Open v2 in Versions" })).toHaveCount(0);
    await mark.click();
    const versions = page.getByRole("list", { name: "Versions" });
    await expect(versions).toBeVisible();
    await expect(versions.locator('[data-version="3"]')).toBeInViewport();

    // AC-5: the chat is named from the prompt, not the clip attached to it.
    await expect(recentRows(page).first()).toContainText(PROMPT);
    await expect(recentRows(page).first()).not.toContainText("talking-head");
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
          .getByRole("region", { name: "Conversation" })
          .getByRole("button", { name: / · 3 s shorter$/ })
          .click();
        await expandVideoWork(view);
        await shot(view, "work-log");

        // The small window folds the sidebar while the Editor is open (S7V-105).
        await showSidebar(view);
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
        for (const [page, name] of [
          ["Assistant", "settings-assistant"],
          ["Speech model", "settings-speech-model"],
          ["Storage", "settings-storage"],
          ["Appearance", "settings-appearance"],
        ] as const) {
          await openSettings(view, page);
          await shot(view, name);
        }

        await settings.getByRole("button", { name: "Developer" }).click();
        await settings.getByRole("switch", { name: "Show developer settings" }).click();
        const diffs = settings
          .getByRole("tree", { name: "Developer settings" })
          .getByRole("treeitem", { name: "Diffs" });
        await expect(diffs).toBeVisible();
        await shot(view, "settings-developer-open");
        // With the switch on, the Developer list stays open from page to page.
        await diffs.click();
        await expect(settings.getByRole("button", { name: "Developer" })).toHaveAttribute(
          "aria-expanded",
          "true",
        );

        // AC-6: the switch is remembered across a reload, then put back for the next run.
        await view.reload();
        // The reload reopens Settings at its page, behind the app's splash screen.
        await expect(settings).toBeVisible({ timeout: 60_000 });
        await expect(settings.getByRole("button", { name: "Developer" })).toHaveAttribute(
          "aria-expanded",
          "true",
        );
        const showDeveloper = settings.getByRole("switch", { name: "Show developer settings" });
        await expect(showDeveloper).toBeChecked();
        await showDeveloper.click();
        await expect(showDeveloper).not.toBeChecked();
        await context.close();
      }
    }
  });
});
