// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off - Test harness; no Effect runtime.
// Which repositories the git commands of an E2E server touched (S7V-019). Each server runs with
// `GIT_TRACE2_EVENT=<folder>`, so git writes one JSON event file per command it runs.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** One git command a server ran, and every path it named as its repository or worktree. */
export interface GitCommand {
  readonly argv: ReadonlyArray<string>;
  readonly paths: ReadonlyArray<string>;
}

interface TraceEvent {
  readonly event?: string;
  readonly argv?: ReadonlyArray<string>;
  readonly worktree?: string;
}

const PATH_OPTIONS = new Set(["-C", "--git-dir", "--work-tree"]);

/** Parses one trace file (one git process): its argv, `-C`/`--git-dir`/`--work-tree` and worktree. */
export function parseGitTrace(text: string): GitCommand | undefined {
  let argv: ReadonlyArray<string> = [];
  const paths: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let entry: TraceEvent;
    try {
      entry = JSON.parse(line) as TraceEvent;
    } catch {
      continue; // A line cut short when the process was killed.
    }
    if (entry.event === "start" && entry.argv) {
      argv = entry.argv;
      for (const [index, arg] of argv.entries()) {
        const value = argv[index + 1];
        if (PATH_OPTIONS.has(arg) && value !== undefined) paths.push(value);
        const inline = /^--(?:git-dir|work-tree)=(.+)$/.exec(arg)?.[1];
        if (inline !== undefined) paths.push(inline);
      }
    }
    if (entry.event === "def_repo" && entry.worktree) paths.push(entry.worktree);
  }
  return argv.length === 0 && paths.length === 0 ? undefined : { argv, paths };
}

export function readGitTraces(folder: string): ReadonlyArray<GitCommand> {
  if (!NodeFS.existsSync(folder)) return [];
  return NodeFS.readdirSync(folder).flatMap((name) => {
    const command = parseGitTrace(NodeFS.readFileSync(NodePath.join(folder, name), "utf8"));
    return command === undefined ? [] : [command];
  });
}

function isInside(child: string, parent: string): boolean {
  const relative = NodePath.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

/**
 * Splits a server's git commands into those that touched a forbidden folder (this checkout, its
 * shared `.git`) and those that ran in the synthetic project. Relative paths are not resolved:
 * the server names repositories by absolute path.
 */
export function checkGitCommands(
  commands: ReadonlyArray<GitCommand>,
  { project, forbidden }: { readonly project: string; readonly forbidden: ReadonlyArray<string> },
): { readonly inProject: number; readonly touched: ReadonlyArray<GitCommand> } {
  const absolute = (command: GitCommand) => command.paths.filter((p) => NodePath.isAbsolute(p));
  return {
    inProject: commands.filter((c) => absolute(c).some((p) => isInside(p, project))).length,
    touched: commands.filter((c) =>
      absolute(c).some((p) => forbidden.some((root) => isInside(p, root))),
    ),
  };
}
