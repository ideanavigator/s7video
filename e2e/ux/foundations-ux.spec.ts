// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-003 / S7V-019 UX screenshots: the main screens in both themes at both window sizes, with
// only synthetic data, into test-results/ux/foundations-*.png for a reviewer.
import {
  composer,
  expect,
  openApp,
  sendMockedTurn,
  screenshot,
  test,
  THEMES,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];

test.describe("foundations UX", () => {
  test("should capture the main screens", async ({ browser, network }) => {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, { size, theme, network });
        await expect(composer(page)).toBeInViewport();
        await screenshot(page, "foundations-new-thread");

        await sendMockedTurn(page, "Show me what a turn looks like");
        await expect(composer(page)).toBeInViewport();
        await screenshot(page, "foundations-thread");

        await page.goto(new URL("/settings/general", page.url()).href);
        await expect(page.getByRole("heading").first()).toBeVisible();
        await screenshot(page, "foundations-settings");

        await page.goto(new URL("/settings/about", page.url()).href);
        await expect(page.getByText(/^Based on /)).toBeVisible();
        await screenshot(page, "foundations-about");
        await context.close();
      }
    }
  });
});
