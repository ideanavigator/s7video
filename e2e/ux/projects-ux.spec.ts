// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-149 UX: the Projects page empty and with two video projects, the New video project dialog and
// a project page, in both themes at both window sizes, into test-results/ux/projects-*.png.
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

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];

const projectsHeading = (page: Page) => page.getByRole("heading", { name: "Projects", level: 1 });
const cards = (page: Page) => page.locator("[data-project-card]");
const newProjectDialog = (page: Page) => page.getByRole("dialog", { name: "New video project" });

async function goToProjects(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("link", { name: "Projects" })
    .click();
  await expect(projectsHeading(page)).toBeVisible();
}

/** Creates a video project from the Projects page and sends a first message in its chat. */
async function createProject(
  page: Page,
  name: string,
  library: { readonly create: string } | { readonly pick: string },
  message: string,
): Promise<void> {
  await goToProjects(page);
  await page.getByRole("main").getByRole("button", { name: "New video project" }).first().click();
  const dialog = newProjectDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  const picker = dialog.getByRole("combobox", { name: "Library" });
  // The browser remembers the last library used; a new browser context starts with No library.
  if ("pick" in library) await expect(picker).toContainText(library.pick);
  await picker.click();
  if ("create" in library) {
    await page.getByRole("option", { name: "New library…" }).click();
    await dialog.getByRole("textbox", { name: "New library name" }).fill(library.create);
  } else {
    await page.getByRole("option", { name: new RegExp(`^${library.pick}`) }).click();
  }
  await dialog.getByRole("button", { name: "Create project" }).click();
  // Creating the project opens its first chat.
  await expect(dialog).toBeHidden();
  await expect(composer(page)).toBeVisible();
  await sendMockedTurn(page, message);
}

test.describe("projects UX", () => {
  test("should show the empty Projects page, then two projects and a project page", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(300_000);

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        // The start page is Projects; the synthetic code project is not a video project.
        await expect(projectsHeading(page)).toBeVisible();
        await expect(page.getByText("No projects yet.")).toBeVisible();
        await screenshot(page, "projects-empty");
        await context.close();
      }
    }

    const setup = await openApp(browser, { server, network, newThread: false });
    await createProject(
      setup.page,
      "Spring launch film",
      { create: "Acme studio" },
      "Cut the pauses",
    );
    await createProject(setup.page, "Founder interview", { pick: "Acme studio" }, "Add captions");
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
        await expect(projectsHeading(page)).toBeVisible();
        await expect(cards(page)).toHaveCount(2);
        // Newest first.
        await expect(
          cards(page).nth(0).getByRole("link", { name: "Founder interview" }),
        ).toBeVisible();
        await expect(cards(page).nth(1)).toContainText("Acme studio");
        await screenshot(page, "projects-grid");

        await page
          .getByRole("main")
          .getByRole("button", { name: "New video project" })
          .first()
          .click();
        const dialog = newProjectDialog(page);
        await expect(dialog).toBeVisible();
        await expect(dialog).not.toContainText(/Git|repository|folder/i);
        await screenshot(page, "projects-new-video-project");
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();

        await cards(page).nth(1).click();
        await expect(
          page.getByRole("heading", { name: "Spring launch film", level: 1 }),
        ).toBeVisible();
        await expect(page.getByRole("region", { name: "Library" })).toContainText("Acme studio");
        await expect(page.locator("[data-project-chat]")).toHaveCount(1);
        await expect(
          page.getByRole("textbox", { name: "Start a new chat in this project" }),
        ).toBeInViewport();
        await screenshot(page, "projects-project-page");

        await page.getByRole("link", { name: "All projects" }).click();
        await expect(projectsHeading(page)).toBeVisible();
        await context.close();
      }
    }
  });
});
