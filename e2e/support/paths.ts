// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// Where an E2E run writes (all under the gitignored `test-results/`) and how `run.ts` tells the
// Playwright workers about the server it started.
import * as NodePath from "node:path";

export const ROOT = NodePath.resolve(import.meta.dirname, "../..");
export const TEST_RESULTS = NodePath.join(ROOT, "test-results");
/** Server log, network logs and the host summary of the last run; cleared when a run starts. */
export const RUN_DIR = NodePath.join(TEST_RESULTS, "e2e");
export const BROWSER_NETWORK_LOG = NodePath.join(RUN_DIR, "network-browser.jsonl");
/** UX screenshots, kept between runs so a reviewer can open them. */
export const SCREENSHOT_DIR = NodePath.join(TEST_RESULTS, "ux");

export const E2E_ENV = {
  baseUrl: "S7VIDEO_E2E_BASE_URL",
  token: "S7VIDEO_E2E_TOKEN",
  networkLog: "S7VIDEO_E2E_NETWORK_LOG",
  home: "S7VIDEO_E2E_HOME",
  project: "S7VIDEO_E2E_PROJECT",
} as const;
