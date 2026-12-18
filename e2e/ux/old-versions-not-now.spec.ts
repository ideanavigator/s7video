// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-108: "Not now" on the old-versions question hides it at once, and a reload keeps it hidden.
// Screenshots for the UX review go to test-results/ux/old-versions-*.png.
import type { Browser, Page } from "playwright/test";

import {
  type E2eServer,
  expect,
  type NetworkRecorder,
  openApp,
  screenshot,
  sendMockedTurn,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";
import { makeVersions, makeVideoProject, projectIdOf } from "../support/videoProject.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
/** One past the 50 versions after which the Editor asks (CLEANUP_ASK_VERSIONS, S7V-050). */
const VERSIONS_TO_ASK = 51;

/** Opens the thread at `url` (its Editor opens by default in a video project, here with no clips). */
async function openThread(
  browser: Browser,
  options: {
    server: E2eServer;
    network: NetworkRecorder;
    size?: WindowSize;
    theme?: "dark" | "light";
  },
  url: string,
): Promise<{ readonly close: () => Promise<void>; readonly page: Page }> {
  const { context, page } = await openApp(browser, { ...options, newThread: false });
  await page.goto(url);
  await expect(page.getByTestId("editor-player-area").getByText("No clips yet")).toBeVisible();
  return { close: () => context.close(), page };
}

/** Opens the notices the Editor folds away when they do not fit (S7V-101, at 1180x760). */
async function showAllNotices(page: Page): Promise<void> {
  const more = page.getByRole("button", { name: /^Show \d+ more notices?$/ });
  if (await more.isVisible()) await more.click();
}

test.describe("old versions: Not now", () => {
  test("hides the question at once and after a reload", async ({ browser, server, network }) => {
    test.setTimeout(240_000);
    makeVideoProject(server);
    const { context, page } = await openApp(browser, { server, network });
    const projectId = await projectIdOf(page);
    await makeVersions(page, projectId, VERSIONS_TO_ASK);
    // A thread of its own (a free Replay turn): a new draft thread does not open the Editor.
    await sendMockedTurn(page, "Show me the edit");
    await expect(page.getByTestId("editor-player-area").getByText("No clips yet")).toBeVisible();
    const threadUrl = page.url();
    await context.close();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const opened = await openThread(browser, { server, network, size, theme }, threadUrl);
        await showAllNotices(opened.page);
        await expect(opened.page.getByRole("region", { name: "Old versions" })).toBeVisible();
        await screenshot(opened.page, "old-versions-asking");
        await opened.close();
      }
    }

    // At the minimum size, where the notices are paged and closing one makes room (S7V-101).
    const { close: closeAsked, page: editor } = await openThread(
      browser,
      { server, network, size: "minimum", theme: "light" },
      threadUrl,
    );
    await showAllNotices(editor);
    const question = editor.getByRole("region", { name: "Old versions" });
    await expect(question).toBeVisible();
    // By keyboard: focus must not fall to the page, where the Editor's keys stop working.
    await question.getByRole("button", { name: "Not now" }).focus();
    await editor.keyboard.press("Enter");
    // At once: well inside the server's reply time, with no reload in between.
    await expect(question).toHaveCount(0, { timeout: 2_000 });
    await expect(editor.locator("[data-editor-keys] :focus")).toHaveCount(1);
    await screenshot(editor, "old-versions-dismissed");

    await editor.reload();
    await expect(editor.getByTestId("editor-player-area").getByText("No clips yet")).toBeVisible();
    await expect(question).toHaveCount(0);
    await closeAsked();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const opened = await openThread(browser, { server, network, size, theme }, threadUrl);
        await expect(opened.page.getByRole("region", { name: "Old versions" })).toHaveCount(0);
        await screenshot(opened.page, "old-versions-dismissed");
        await opened.close();
      }
    }
  });
});
