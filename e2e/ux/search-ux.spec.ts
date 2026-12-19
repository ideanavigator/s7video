// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-152 UX: Search with chats in three projects. It lists every chat by day with its project,
// finds a chat in another project by a word said in it and opens it, lists projects, and shows
// its empty states, in both themes at both window sizes, into test-results/ux/search-*.png.
import type { Page } from "playwright/test";

import {
  expect,
  openApp,
  newVideoProject,
  screenshot,
  sendMockedTurn,
  showSidebar,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Projects and chats" });
const breadcrumb = (page: Page) => page.getByRole("navigation", { name: "Chat breadcrumb" });
const search = (page: Page) => page.getByTestId("search-dialog");
const rows = (page: Page) => search(page).locator("[data-slot=command-item]");

/** A video project made with the New video project dialog, with a first message in its chat. */
async function videoProjectChat(page: Page, project: string, message: string): Promise<void> {
  await newVideoProject(page, project);
  await expect(
    breadcrumb(page).getByRole("link", { name: `Open project ${project}` }),
  ).toBeVisible();
  await sendMockedTurn(page, message);
}

async function openSearch(page: Page): Promise<void> {
  await showSidebar(page);
  await sidebar(page)
    .getByRole("button", { name: /^Search/ })
    .click();
  await expect(search(page)).toBeVisible();
}

test.describe("search UX", () => {
  test("should find a chat in another project by a word said in it", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(300_000);
    // The app opens a chat in the synthetic code project; the other two are video projects.
    const setup = await openApp(browser, { server, network, size: "large", theme: "light" });
    await sendMockedTurn(setup.page, "Remove the silences");
    await videoProjectChat(setup.page, "Founder interview", "Make a lower-third with Aika's name");
    await videoProjectChat(setup.page, "Product teaser", "Swap the music for something calmer");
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
        // Every chat from every project, newest first, each with its project.
        await openSearch(page);
        await expect(search(page).getByText("Today", { exact: true })).toBeVisible();
        await expect(rows(page)).toHaveCount(3);
        for (const [index, project] of [
          "Product teaser",
          "Founder interview",
          "E2E project",
        ].entries()) {
          await expect(rows(page).nth(index).locator("[data-search-project]")).toHaveAttribute(
            "data-search-project",
            project,
          );
        }
        // No coding commands in Search.
        await expect(search(page)).not.toContainText(/New thread|Add project|Git URL|Branch/);
        await screenshot(page, "search-chats");

        // A word said in a chat in another project finds it; Enter opens it (two steps from any
        // chat: Search, then the chat).
        await page.keyboard.type("lower");
        const found = rows(page).filter({ hasText: "Founder interview" }).first();
        await expect(found).toBeVisible();
        await expect(found.locator("mark").first()).toHaveText(/lower/i);
        await screenshot(page, "search-found");
        await page.keyboard.press("Enter");
        await expect(search(page)).toBeHidden();
        await expect(
          breadcrumb(page).getByRole("link", { name: "Open project Founder interview" }),
        ).toBeVisible();

        // Projects by name: the two video projects, not the synthetic code project, which has no
        // project page in the editor shell.
        await openSearch(page);
        await search(page).getByRole("button", { name: "Projects", exact: true }).click();
        await expect(rows(page)).toHaveCount(2);
        await expect(rows(page).filter({ hasText: "E2E project" })).toHaveCount(0);
        await screenshot(page, "search-projects");

        // One project, and the way back to all of them.
        await search(page).getByRole("button", { name: "Chats", exact: true }).click();
        await search(page).getByRole("button", { name: "All projects" }).click();
        await page.getByRole("menuitemradio", { name: "Product teaser" }).click();
        await expect(rows(page)).toHaveCount(1);
        await search(page).getByRole("combobox").fill("lower");
        await expect(search(page).getByTestId("search-empty")).toHaveText(
          "No chats match “lower”.",
        );
        await screenshot(page, "search-no-match");
        await search(page).getByRole("button", { name: "Search all projects" }).click();
        await expect(rows(page).filter({ hasText: "Founder interview" }).first()).toBeVisible();

        // Media: these projects hold no clips yet.
        await search(page).getByRole("combobox").fill("");
        await search(page).getByRole("button", { name: "Media", exact: true }).click();
        await expect(search(page).getByTestId("search-empty")).toBeVisible();
        await screenshot(page, "search-media-empty");
        await page.keyboard.press("Escape");
        await expect(search(page)).toBeHidden();
        await context.close();
      }
    }
  });
});
