// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Test-config helper; no Effect runtime.
// The Chromium builds browser tests launch (S7V-125). Other projects on the same Mac replace the
// shared `ms-playwright` cache with their own Playwright's builds, so tests use a folder of their
// own, filled by `pnpm test:browsers:install`.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/**
 * `$PLAYWRIGHT_BROWSERS_PATH` when set (CI sets it to the folder it caches), else
 * `s7video-playwright` in the user cache folder Playwright itself uses on this platform:
 * `~/Library/Caches` on macOS, `%LOCALAPPDATA%` on Windows, `$XDG_CACHE_HOME` or `~/.cache` elsewhere.
 */
export function playwrightBrowsersPath(
  env: NodeJS.ProcessEnv = process.env,
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Test-config tooling has no Effect runtime; tests pass the platform explicitly.
  platform: NodeJS.Platform = process.platform,
  home: string = NodeOS.homedir(),
): string {
  const override = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (override) return override;
  const cache =
    platform === "darwin"
      ? NodePath.join(home, "Library", "Caches")
      : platform === "win32"
        ? env.LOCALAPPDATA || NodePath.join(home, "AppData", "Local")
        : env.XDG_CACHE_HOME || NodePath.join(home, ".cache");
  return NodePath.join(cache, "s7video-playwright");
}

interface BrowsersJson {
  readonly browsers: ReadonlyArray<{ readonly name: string; readonly revision: string }>;
}

/** The folder of a package's `playwright` or `playwright-core`, e.g. for its `cli.js`. */
export function playwrightPackageDir(packageJson: string, playwrightPackage: string): string {
  const resolved = NodeModule.createRequire(packageJson).resolve(
    `${playwrightPackage}/package.json`,
  );
  return NodePath.dirname(resolved);
}

/** The headless Chromium folder a package's Playwright launches, e.g. `chromium_headless_shell-1223`. */
export function headlessShellFolder(packageJson: string, playwrightPackage: string): string {
  // `playwright` depends on `playwright-core`, which pnpm resolves only from inside it.
  const playwrightJson = NodePath.join(
    playwrightPackageDir(packageJson, playwrightPackage),
    "package.json",
  );
  const core =
    playwrightPackage === "playwright-core"
      ? NodePath.dirname(playwrightJson)
      : playwrightPackageDir(playwrightJson, "playwright-core");
  const browsers = JSON.parse(
    NodeFS.readFileSync(NodePath.join(core, "browsers.json"), "utf8"),
  ) as BrowsersJson;
  const shell = browsers.browsers.find((browser) => browser.name === "chromium-headless-shell");
  if (shell === undefined) throw new Error(`No chromium-headless-shell in ${playwrightPackage}`);
  return `chromium_headless_shell-${shell.revision}`;
}

/**
 * Points a test run's Playwright at the s7video folder; builds and dev servers are left alone.
 * Call it before Playwright loads: it reads the variable once, on import. Warns, naming the
 * install script, when the build is missing.
 */
export function useTestBrowsers(packageJson: string, playwrightPackage: string): void {
  if (process.env.VITEST === undefined) return;
  const dir = playwrightBrowsersPath();
  process.env.PLAYWRIGHT_BROWSERS_PATH = dir;
  const folder = headlessShellFolder(packageJson, playwrightPackage);
  if (!NodeFS.existsSync(NodePath.join(dir, folder))) {
    console.warn(
      `Browser tests need ${folder} in ${dir}. Run \`pnpm test:browsers:install\` once (S7V-125).`,
    );
  }
}
