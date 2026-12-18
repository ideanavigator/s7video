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
    workspaceChip: page.getByRole("combobox", { name: "Workspace" }),
    accessChip: page.getByRole("button", { name: /^Permissions:/ }),
    openIn: page.getByRole("group", { name: "Open in editor" }),
    scripts: page.getByRole("button", { name: "Add project script" }),
    versionControl: page.getByRole("region", { name: "Version Control" }),
  };
}

/** The sidebar row of the one thread in `project`. */
function threadRow(page: Page, project: string) {
  return page
    .getByRole("treeitem")
    .filter({ hasText: project, has: page.getByRole("button", { name: "Snooze thread" }) });
}

/** Creates a named project from the command palette, as a new user does. */
async function newVideoProject(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: "New project" }).click();
  await page.keyboard.type(VIDEO_PROJECT);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: `Created ${VIDEO_PROJECT}` })).toBeVisible();
  await expect(
    page.getByRole("button", { name: `New thread in ${VIDEO_PROJECT}`, exact: true }),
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

    await expect(threadRow(app, "E2E project")).toContainText("main");
    await expect(threadRow(app, VIDEO_PROJECT)).not.toContainText("main");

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
  });

  test("should capture a video project for the UX review", async ({ browser, server, network }) => {
    for (const size of Object.keys(WINDOW_SIZES) as WindowSize[]) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        await threadRow(page, VIDEO_PROJECT).click();
        await expect(composer(page)).toBeVisible();
        await screenshot(page, "video-project-shell-thread");
        await page.getByRole("button", { name: "Add panel surface" }).click();
        await page.getByRole("menuitem", { name: "More tools" }).hover();
        await expect(page.getByRole("menuitem", { name: /^Terminal/ })).toBeVisible();
        await screenshot(page, "video-project-shell-menu");
        await page.keyboard.press("Escape");
        await threadRow(page, "E2E project").click();
        await expect(composer(page)).toBeVisible();
        await screenshot(page, "video-project-shell-code-project");
        await context.close();
      }
    }
  });
});
