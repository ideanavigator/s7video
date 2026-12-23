// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-003 / S7V-019 UX screenshots: the main screens in both themes at both window sizes, with
// only synthetic data, into test-results/ux/foundations-*.png for a reviewer.
import {
  composer,
  expect,
  openApp,
  openSettings,
  sendMockedTurn,
  screenshot,
  test,
  THEMES,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];

test.describe("foundations UX", () => {
  test("should capture the main screens", async ({ browser, server, network }) => {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, { server, network, size, theme });
        await expect(composer(page)).toBeInViewport();
        await screenshot(page, "foundations-new-thread");

        await sendMockedTurn(page, "Show me what a turn looks like");
        await expect(composer(page)).toBeInViewport();
        await screenshot(page, "foundations-thread");

        await openSettings(page);
        await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
        await screenshot(page, "foundations-settings");

        await openSettings(page, "About");
        await expect(page.getByText(/^Based on /)).toBeVisible();
        await screenshot(page, "foundations-about");
        await context.close();
      }
    }
  });
});
