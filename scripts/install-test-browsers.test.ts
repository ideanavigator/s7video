// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { playwrightBrowsersPath } from "./lib/playwright-browsers.ts";

describe("playwrightBrowsersPath", () => {
  it("uses a set PLAYWRIGHT_BROWSERS_PATH, as CI does, else the platform's user cache", () => {
    const home = "/home/dev";
    const cases: ReadonlyArray<[NodeJS.ProcessEnv, NodeJS.Platform, string]> = [
      [{ PLAYWRIGHT_BROWSERS_PATH: "/ci/ms-playwright" }, "linux", "/ci/ms-playwright"],
      [{}, "darwin", "/home/dev/Library/Caches/s7video-playwright"],
      [{}, "linux", "/home/dev/.cache/s7video-playwright"],
      [{ XDG_CACHE_HOME: "/xdg" }, "linux", "/xdg/s7video-playwright"],
    ];
    for (const [env, platform, expected] of cases) {
      expect(playwrightBrowsersPath(env, platform, home)).toBe(expected);
    }
  });
});
