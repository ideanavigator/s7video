// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - E2E spec; no Effect runtime.
// S7V-102: a video project hides the coding controls a code project keeps, folds the coding
// surfaces under "More tools", and keeps notes in its notes file across a reload. Screenshots go
// to test-results/ux/video-project-shell-*.png for the UX review.
import * as NodeFS from "node:fs";

import type { Page } from "playwright/test";

import {
  composer,
  expect,
  openApp,
  screenshot,
  sendMockedTurn,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const VIDEO_PROJECT = "Pinball Stats";
const NOTE = "Use the second take of the intro.";

/** The coding controls around the chat, by accessible name (AC-1). */
function codingControls(page: Page) {
  return {
    terminalToggle: page.getByRole("button", { name: "Toggle terminal drawer" }),
    threadDetails: page.getByRole("button", { name: "Toggle thread details panel" }),
    workspaceChip: page.getByRole("combobox", { name: "Workspace" }),
    accessChip: page.getByRole("button", { name: /^Permissions:/ }),
    openIn: page.getByRole("group", { name: "Open in editor" }),
    scripts: page.getByRole("button", { name: "Add project script" }),
    versionControl: page.getByRole("region", { name: "Version Control" }),
  };
}

/** The editor sidebar's Recents row of a chat (S7V-148). */
function chatRow(page: Page, title: string) {
  return page
    .getByRole("navigation", { name: "Projects and chats" })
    .locator("[data-recent-chat]")
    .filter({ hasText: title });
}

/** Creates a video project from the command palette's New video project dialog (S7V-149). */
async function newVideoProject(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: "New video project" }).click();
  const dialog = page.getByRole("dialog", { name: "New video project" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(VIDEO_PROJECT);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByRole("navigation", { name: "Chat breadcrumb" })
      .getByRole("link", { name: `Open project ${VIDEO_PROJECT}` }),
  ).toBeVisible();
}

test.describe("video project shell", () => {
  test("should hide the coding controls in a video project and keep them in a code project", async ({
    app,
    server,
  }) => {
    const code = codingControls(app);
    for (const control of Object.values(code)) await expect(control).toBeVisible();
    await expect(composer(app)).toBeVisible();
    await expect(app.getByText("Ask anything.", { exact: false })).toBeVisible();
    await sendMockedTurn(app, "A code project turn");

    await newVideoProject(app);
    await expect(
      app.getByText("Tell me what to change, e.g. 'cut the pauses' or 'add captions'"),
    ).toBeVisible();
    const video = codingControls(app);
    for (const control of Object.values(video)) await expect(control).toHaveCount(0);
    await sendMockedTurn(app, "A video project turn");
    for (const control of Object.values(video)) await expect(control).toHaveCount(0);

    // A video thread opens on the Editor; the add menu leads with Editor and Notes (AC-2).
    await app.getByRole("button", { name: "Add panel surface" }).click();
    const menu = app.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: /^Notes/ })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^Terminal/ })).toHaveCount(0);
    await menu.getByRole("menuitem", { name: "More tools" }).hover();
    await expect(app.getByRole("menuitem", { name: /^Terminal/ })).toBeVisible();
    await screenshot(app, "video-project-shell-more-tools");
    await app.keyboard.press("Escape");
    await app.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await app.getByRole("button", { name: "Add panel surface" }).click();
    await menu.getByRole("menuitem", { name: /^Notes/ }).click();

    const notes = app.getByRole("textbox", { name: "Notes" });
    await expect(notes).toHaveValue(new RegExp(`^${VIDEO_PROJECT}\\n`));
    await notes.click();
    await app.keyboard.press("ControlOrMeta+End");
    await app.keyboard.type(NOTE);
    const readme = `${server.home}/projects/pinball-stats/README.md`;
    await expect.poll(() => NodeFS.readFileSync(readme, "utf8")).toContain(NOTE);

    await screenshot(app, "video-project-shell-notes");

    await app.reload();
    await expect(composer(app)).toBeVisible();
    await app.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(app.getByRole("textbox", { name: "Notes" })).toHaveValue(new RegExp(NOTE));

    // A project without a notes file starts with empty notes the editor can type in.
    NodeFS.rmSync(readme);
    await app.reload();
    await expect(composer(app)).toBeVisible();
    await app.getByRole("button", { name: "Notes", exact: true }).click();
    const emptyNotes = app.getByRole("textbox", { name: "Notes" });
    await expect(emptyNotes).toHaveValue("");
    await expect(emptyNotes).not.toHaveAttribute("readonly");
    await emptyNotes.fill(NOTE);
    await expect
      .poll(() => NodeFS.existsSync(readme) && NodeFS.readFileSync(readme, "utf8"))
      .toBe(NOTE);

    // A new chat in the project starts as a draft with the same video shell (S7V-102 AC-1).
    await app.getByRole("button", { name: `New chat in ${VIDEO_PROJECT}` }).click();
    await expect(app).toHaveURL(/\/draft\//);
    await expect(
      app.getByText("Tell me what to change, e.g. 'cut the pauses' or 'add captions'"),
    ).toBeVisible();
    const draft = codingControls(app);
    for (const control of Object.values(draft)) await expect(control).toHaveCount(0);
  });

  test("should follow the project when switching chats, with screenshots for the UX review", async ({
    browser,
    server,
    network,
  }) => {
    for (const size of Object.keys(WINDOW_SIZES) as WindowSize[]) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        const terminalToggle = page.getByRole("button", { name: "Toggle terminal drawer" });
        await chatRow(page, "A video project turn").click();
        await expect(composer(page)).toBeVisible();
        await expect(terminalToggle).toHaveCount(0);
        await screenshot(page, "video-project-shell-thread");
        await page.getByRole("button", { name: "Add panel surface" }).click();
        await page.getByRole("menuitem", { name: "More tools" }).hover();
        await expect(page.getByRole("menuitem", { name: /^Terminal/ })).toBeVisible();
        await screenshot(page, "video-project-shell-menu");
        await page.keyboard.press("Escape");
        await chatRow(page, "A code project turn").click();
        await expect(composer(page)).toBeVisible();
        await expect(terminalToggle).toBeVisible();
        await expect(page.getByText("Ask anything.", { exact: false })).toBeVisible();
        await screenshot(page, "video-project-shell-code-project");
        await context.close();
      }
    }
  });
});
