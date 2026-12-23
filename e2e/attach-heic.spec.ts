// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - E2E spec; no Effect runtime.
// S7V-014 Tier 3 on the web build. HEIC turns into JPEG only through the desktop app's macOS
// bridge, so in a browser it must explain itself without errors, while a PNG attaches and shows
// a thumbnail. The desktop HEIC path waits for the Electron launch (S7V-053); sending waits for a
// replay scenario that accepts images.
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { expect, test } from "./support/test.ts";

const IMAGES = NodePath.join(import.meta.dirname, "../fixtures/images");

function attachInput(page: Page) {
  return page.locator('input[type="file"]').first();
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test.describe("attach a photo", () => {
  test("should explain that HEIC needs the desktop app", async ({ app }) => {
    const errors = collectErrors(app);
    await attachInput(app).setInputFiles(NodePath.join(IMAGES, "landscape.heic"));
    await expect(app.getByText("Convert this photo to JPEG first.").first()).toBeVisible();
    await expect(app.getByRole("img", { name: "landscape.heic" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("should attach and preview a photo", async ({ app }) => {
    const errors = collectErrors(app);
    await attachInput(app).setInputFiles(NodePath.join(IMAGES, "landscape.expected.png"));
    await expect(app.getByRole("img", { name: "landscape.expected.png" }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
