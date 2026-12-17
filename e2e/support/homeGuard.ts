// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// The E2E server's data folder must be a throwaway one (S7V-019): never T3 Code's `~/.t3` nor the
// developer's real `~/.s7video`.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

function realOrResolved(path: string): string {
  const resolved = NodePath.resolve(path);
  try {
    return NodeFS.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function isInside(child: string, parent: string): boolean {
  const relative = NodePath.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

/** Throws unless `dir` is inside `tempRoot` and outside the protected data folders. */
export function assertThrowawayHome(
  dir: string,
  { userHome, tempRoot }: { readonly userHome: string; readonly tempRoot: string },
): void {
  const home = realOrResolved(dir);
  for (const protectedDir of [".t3", ".s7video"]) {
    const root = realOrResolved(NodePath.join(userHome, protectedDir));
    if (isInside(home, root)) {
      throw new Error(`Refusing E2E home ${dir}: it is inside ${root}.`);
    }
  }
  const temp = realOrResolved(tempRoot);
  if (home === temp || !isInside(home, temp)) {
    throw new Error(`Refusing E2E home ${dir}: it must be a new folder inside ${temp}.`);
  }
}

/** Throws unless `path` is strictly inside `parent`, after following links. */
export function assertInside(path: string, parent: string): void {
  const child = realOrResolved(path);
  const root = realOrResolved(parent);
  if (child === root || !isInside(child, root)) {
    throw new Error(`Refusing ${path}: it must be inside ${root}.`);
  }
}
