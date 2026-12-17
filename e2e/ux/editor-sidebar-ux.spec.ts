// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148 UX: the editor's sidebar with chats in three projects, one pinned, and the chat header's
// breadcrumb, in both themes at both window sizes, into test-results/ux/editor-sidebar-*.png.
import type { Page } from "playwright/test";

import {
  composer,
  expect,
  openApp,
  sendMockedTurn,
  screenshot,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome({
  projects: [
    { folder: "founder-interview", title: "Founder interview" },
    { folder: "product-teaser", title: "Product teaser" },
  ],
});

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Projects and chats" });
const recentRows = (page: Page) => sidebar(page).locator("[data-recent-chat]");
const breadcrumb = (page: Page) => page.getByRole("navigation", { name: "Chat breadcrumb" });

/** Runs a command palette entry by its full name, from the sidebar's Search. */
async function runFromSearch(page: Page, entry: string): Promise<void> {
  await sidebar(page)
    .getByRole("button", { name: /^Search/ })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.type(entry);
  await dialog.getByText(entry, { exact: true }).first().click();
  await expect(dialog).toBeHidden();
}

async function chatIn(page: Page, project: string, message: string): Promise<void> {
  await runFromSearch(page, `New thread in ${project}`);
  await expect(composer(page)).toBeVisible();
  await expect(
    breadcrumb(page).getByRole("link", { name: `Open project ${project}` }),
  ).toBeVisible();
  await sendMockedTurn(page, message);
}

test.describe("editor sidebar UX", () => {
  test("should list recent chats across projects and lead the header with Projects", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(240_000);
    const setup = await openApp(browser, { server, network, size: "large", theme: "light" });
    await chatIn(setup.page, "E2E project", "Remove the silences");
    await chatIn(setup.page, "Founder interview", "Captions in brand font");
    await chatIn(setup.page, "Product teaser", "9:16 cut for Reels");
    await runFromSearch(setup.page, "Pin project");
    await expect(
      sidebar(setup.page).getByRole("treeitem", { name: "Product teaser, project" }),
    ).toBeVisible();
    await setup.context.close();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        await expect(sidebar(page).getByRole("link", { name: "Projects" })).toBeVisible();
        await expect(
          sidebar(page).getByRole("treeitem", { name: "Product teaser, project" }),
        ).toBeVisible();
        // Newest first, across all three projects.
        await expect(recentRows(page)).toHaveCount(3);
        await expect(recentRows(page).nth(0)).toHaveAccessibleName(/, in Product teaser/);
        await expect(recentRows(page).nth(1)).toHaveAccessibleName(/, in Founder interview/);
        await expect(recentRows(page).nth(2)).toHaveAccessibleName(/, in E2E project/);

        // One click opens a chat in another project; the header names that project.
        await recentRows(page).nth(1).click();
        await expect(
          breadcrumb(page).getByRole("link", { name: "Open project Founder interview" }),
        ).toBeVisible();
        await expect(recentRows(page).nth(1)).toHaveAttribute("aria-current", "page");
        await expect(composer(page)).toBeInViewport();
        await screenshot(page, "editor-sidebar-chat");

        // The project's colour names the project on hover.
        await recentRows(page).nth(2).locator("[data-project-swatch]").hover();
        await expect(
          page.locator("[data-slot=tooltip-popup]").filter({ hasText: "E2E project" }),
        ).toBeVisible();
        await screenshot(page, "editor-sidebar-swatch-tooltip");
        await context.close();
      }
    }

    // Unpinning from the sidebar takes the project out of Pinned, and the heading goes with it.
    const last = await openApp(browser, { server, network, newThread: false });
    const pinned = sidebar(last.page).getByRole("treeitem", { name: "Product teaser, project" });
    await pinned.hover();
    await sidebar(last.page).getByRole("button", { name: "Unpin Product teaser" }).click();
    await expect(pinned).toHaveCount(0);
    await expect(sidebar(last.page).getByRole("tree", { name: "Pinned" })).toHaveCount(0);
    await last.context.close();
  });

  test("should go back to the projects list from the header", async ({ app }) => {
    await breadcrumb(app).getByRole("link", { name: "Projects" }).click();
    // The projects list stands in for the Projects page until S7V-149.
    await expect(app).toHaveURL(/\/settings\/projects/);
  });
});
