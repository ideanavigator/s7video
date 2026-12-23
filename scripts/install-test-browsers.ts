// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A dev install script; no Effect runtime.
// `pnpm test:browsers:install`: installs the Chromium builds the web browser tests and `pnpm e2e`
// (`playwright`) and the server's browser tests (`playwright-core`) launch into s7video's own Playwright folder
// (S7V-125), then prints the folder and its size. Run once per machine, and again after a
// Playwright upgrade; a second run downloads nothing.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  headlessShellFolder,
  playwrightBrowsersPath,
  playwrightPackageDir,
} from "./lib/playwright-browsers.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");

/** Each package whose tests launch Chromium, with the Playwright package it launches it through. */
const BROWSER_TEST_PACKAGES = [
  { packageJson: NodePath.join(ROOT, "apps/web/package.json"), playwright: "playwright" },
  { packageJson: NodePath.join(ROOT, "apps/server/package.json"), playwright: "playwright-core" },
  { packageJson: NodePath.join(ROOT, "e2e/package.json"), playwright: "playwright" },
] as const;

/** Disk use as `du` counts it: the app bundles inside hold symlinks and cloned files. */
function folderMegabytes(dir: string): number {
  const kilobytes = NodeChildProcess.execFileSync("du", ["-sk", dir], { encoding: "utf8" });
  return Math.round(Number.parseInt(kilobytes, 10) / 1024);
}

function main(): number {
  const dir = playwrightBrowsersPath();
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: dir };
  for (const { packageJson, playwright } of BROWSER_TEST_PACKAGES) {
    const cli = NodePath.join(playwrightPackageDir(packageJson, playwright), "cli.js");
    console.log(`test:browsers:install: chromium for ${NodePath.relative(ROOT, packageJson)}`);
    const result = NodeChildProcess.spawnSync(process.execPath, [cli, "install", "chromium"], {
      cwd: NodePath.dirname(packageJson),
      env,
      stdio: "inherit",
    });
    if (result.status !== 0) {
      console.error(
        `test:browsers:install: ${playwright} install failed (${result.status ?? result.signal})`,
      );
      return 1;
    }
    const folder = headlessShellFolder(packageJson, playwright);
    if (!NodeFS.existsSync(NodePath.join(dir, folder))) {
      console.error(`test:browsers:install: ${folder} is still missing from ${dir}`);
      return 1;
    }
  }
  const folders = NodeFS.readdirSync(dir).filter((name) => !name.startsWith("."));
  const megabytes = folderMegabytes(dir);
  console.log(`test:browsers:install: ${dir} (${megabytes} MB): ${folders.join(", ")}`);
  return 0;
}

if (import.meta.main) process.exitCode = main();
