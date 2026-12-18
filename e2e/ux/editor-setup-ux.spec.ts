// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147 UX: s7video's set-up on a fresh home, each step in both themes at both window sizes into
// test-results/ux/editor-setup-*.png, then the sample clip made into a project end to end. The
// harness's assistants are switched off, so no sign-in or model turn ever starts.
import type { Page } from "playwright/test";

import {
  composer,
  expect,
  openApp,
  screenshot,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
/** AC-5: from Create video project to the chat with the sample in Media, at most. */
const SAMPLE_READY_MS = 10_000;

const setup = (page: Page) => page.getByRole("dialog", { name: /^Set up / });

/** Waits out the step's height animation, so the shot shows the step as it rests. */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => {
    const panels = [...document.querySelectorAll<HTMLElement>("[data-slot=animated-height]")];
    const sized = panels.every((panel) => {
      const content = panel.firstElementChild as HTMLElement | null;
      return (
        content === null ||
        Math.abs(panel.getBoundingClientRect().height - content.scrollHeight) <= 1
      );
    });
    const moving = document
      .getAnimations()
      .some(
        (animation) =>
          animation.playState === "running" &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      );
    return sized && !moving;
  });
  await screenshot(page, name);
}

async function openSetup(page: Page, baseUrl: string): Promise<void> {
  // The fresh home has one synthetic code project, so set-up doesn't open by itself here.
  await page.goto(`${baseUrl}/welcome`);
  await expect(setup(page).getByText("Edit video by talking to it")).toBeVisible();
}

/** Welcome, then past Assistant and Library without signing in or making a library. */
async function skipToFirstVideo(page: Page): Promise<void> {
  await setup(page).getByRole("button", { name: "Get started" }).click();
  await expect(setup(page).getByText("Who should edit with you?")).toBeVisible();
  await setup(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(setup(page).getByText("Create your first library")).toBeVisible();
  await setup(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(setup(page).getByText("Start your first video")).toBeVisible();
}

test.describe("editor set-up UX", () => {
  test("should show each step of set-up at both sizes in both themes", async ({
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
        await openSetup(page, server.baseUrl);
        await setup(page).getByRole("button", { name: "Editor", exact: true }).click();
        await shot(page, "editor-setup-1-welcome");

        await setup(page).getByRole("button", { name: "Get started" }).click();
        await expect(setup(page).getByText("Who should edit with you?")).toBeVisible();
        // No coding words outside Advanced.
        await expect(setup(page)).not.toContainText(/repositor|branch|checkout|environment/i);
        await shot(page, "editor-setup-2-assistant");
        await setup(page)
          .getByRole("button", { name: /Advanced: use a command-line agent/ })
          .click();
        await shot(page, "editor-setup-2-assistant-advanced");

        await setup(page).getByRole("button", { name: "Skip for now" }).click();
        await setup(page)
          .getByRole("textbox", { name: "Library name" })
          .fill("Northwind Traders international spring campaign brand kit, 2027 edition");
        await shot(page, "editor-setup-3-library");

        await setup(page).getByRole("button", { name: "Skip for now" }).click();
        await setup(page)
          .getByRole("button", { name: /Try a sample clip/ })
          .click();
        await expect(setup(page).getByText(/CC BY 4\.0/)).toBeVisible();
        await shot(page, "editor-setup-4-first-video");
        // The dialog fits the window: nothing to scroll to reach Create video project.
        await expect(
          setup(page).getByRole("button", { name: "Create video project" }),
        ).toBeInViewport({ ratio: 1 });
        await context.close();
      }
    }
  });

  test("should make the sample into a project that opens with the Editor", async ({
    browser,
    server,
    network,
  }) => {
    const { context, page } = await openApp(browser, { server, network, newThread: false });
    await openSetup(page, server.baseUrl);
    await skipToFirstVideo(page);
    await setup(page)
      .getByRole("button", { name: /Try a sample clip/ })
      .click();
    await expect(setup(page).getByRole("textbox", { name: "Video name" })).toHaveValue(
      "Sample interview",
    );

    // AC-5: the chat opens, then the sample shows in Media within 10 s.
    await setup(page).getByRole("button", { name: "Create video project" }).click();
    await expect(setup(page)).toBeHidden();
    await expect(composer(page)).toBeVisible();
    await page.getByRole("tab", { name: "Media" }).click();
    await expect(
      page
        .getByRole("tabpanel")
        .getByText(/sample-interview/)
        .first(),
    ).toBeVisible({
      timeout: SAMPLE_READY_MS,
    });
    await shot(page, "editor-setup-5-sample-project");

    // Set-up is done: the app opens on Projects, with the sample's card.
    await page.goto(`${server.baseUrl}/projects`);
    await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sample interview" })).toBeVisible();
    await expect(setup(page)).toBeHidden();
    await context.close();
  });
});
