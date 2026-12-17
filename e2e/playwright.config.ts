// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test config; no Effect runtime.
// Run through `pnpm e2e` (e2e/run.ts), which starts the server these specs drive.
import * as NodePath from "node:path";

import { defineConfig } from "playwright/test";

import { RUN_DIR } from "./support/paths.ts";

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: "**/*.spec.ts",
  outputDir: NodePath.join(RUN_DIR, "playwright"),
  // One server per run, and specs share its database: run them one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  timeout: 120_000,
  // A replay turn streams for about five seconds.
  expect: { timeout: 20_000 },
  use: {
    // Fail a step that cannot happen instead of waiting out the whole test.
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    browserName: "chromium",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
