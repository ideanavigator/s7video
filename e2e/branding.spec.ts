// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-003 Tier 3: the web build shows the configured name, colours and upstream credits.
// `S7VIDEO_CONFIG=configs/example-whitelabel.config.ts pnpm e2e -- e2e/branding.spec.ts` runs the
// same checks against the white-label example.
import { loadBrandConfig } from "../scripts/lib/brand-config.ts";
import type { Page } from "playwright/test";

import { expect, openSettings, test, type Theme } from "./support/test.ts";

/** A CSS colour as sRGB bytes, drawn on a canvas so `oklch()` and hex compare alike. */
async function srgb(page: Page, color: string): Promise<ReadonlyArray<number>> {
  return page.evaluate((value) => {
    const probe = document.createElement("div");
    probe.style.color = value;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("No 2D canvas");
    context.fillStyle = resolved;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, color);
}

async function expectAccent(page: Page, theme: Theme) {
  const { config } = await loadBrandConfig();
  const expected = await srgb(page, config.theme[theme].colors.accent);
  const primary = await srgb(page, "var(--primary)");
  // oklch() round trips can move a channel by one step.
  primary.forEach((channel, index) => {
    expect(Math.abs(channel - (expected[index] ?? -10))).toBeLessThanOrEqual(1);
  });
}

test.describe("branding", () => {
  test("should show configured name and About credits", async ({ app }) => {
    const { config } = await loadBrandConfig();
    // A white-label name may hold regexp characters ("s7video+", "A.B").
    const name = config.app.productName.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await expect(app).toHaveTitle(new RegExp(name));

    await openSettings(app, "About");
    const credit = app.getByText(`Based on ${config.credits.upstreamName}`);
    await expect(credit).toBeVisible();
    await expect(
      app.getByText(`${config.app.productName} is built on ${config.credits.upstreamName}`),
    ).toBeVisible();
    await expect(
      app.getByRole("link", { name: `View ${config.credits.upstreamName}` }),
    ).toHaveAttribute("href", config.credits.upstreamUrl);
  });

  test.describe("dark theme", () => {
    test.use({ theme: "dark" });
    test("should use the theme's accent colour", ({ app }) => expectAccent(app, "dark"));
  });

  test.describe("light theme", () => {
    test.use({ theme: "light" });
    test("should use the theme's accent colour", ({ app }) => expectAccent(app, "light"));
  });
});
