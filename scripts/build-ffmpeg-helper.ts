#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A build step; no Effect runtime.
// `node scripts/build-ffmpeg-helper.ts --out DIR`: the LGPL FFmpeg helper for the Mac app (S7V-016).
// Runs packages/engine/ffmpeg/build.sh under the helper cache's lock (the same `mkdir` lock as the
// engine runtime's cache, scripts/lib/cache-lock.ts), so worktrees sharing the cache never build
// or delete each other's folders, then checks the copy in DIR with check.sh (no test render).
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { withCacheLock } from "./lib/cache-lock.ts";

const RECIPE = NodePath.resolve(import.meta.dirname, "../packages/engine/ffmpeg");

function bash(args: ReadonlyArray<string>, env: NodeJS.ProcessEnv = process.env): string {
  return NodeChildProcess.execFileSync("/bin/bash", args, {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function buildFfmpegHelper(out: string): void {
  // build.sh --print-dir names <cache>/helper-<recipe hash>; the lock is on <cache>.
  const cacheRoot = NodePath.dirname(
    bash([NodePath.join(RECIPE, "build.sh"), "--print-dir"]).trim(),
  );
  withCacheLock(cacheRoot, () => {
    // build.sh takes this lock itself when run alone; here it sees this process holds it.
    const log = bash([NodePath.join(RECIPE, "build.sh"), "--out", out], {
      ...process.env,
      S7VIDEO_FFMPEG_CACHE_LOCKED: "1",
    });
    process.stdout.write(log);
  });
  process.stdout.write(bash([NodePath.join(RECIPE, "check.sh"), out]));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const index = args.indexOf("--out");
  const out = index === -1 ? undefined : args[index + 1];
  if (out === undefined) {
    console.error("usage: node scripts/build-ffmpeg-helper.ts --out DIR");
    process.exitCode = 2;
  } else {
    try {
      buildFfmpegHelper(NodePath.resolve(out));
    } catch (error) {
      console.error(
        `build-ffmpeg-helper: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    }
  }
}
