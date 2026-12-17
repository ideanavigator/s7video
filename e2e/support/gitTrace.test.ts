// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { checkGitCommands, parseGitTrace } from "./gitTrace.ts";

const trace = (argv: ReadonlyArray<string>, worktree?: string) =>
  [
    JSON.stringify({ event: "version", evt: "4" }),
    JSON.stringify({ event: "start", argv }),
    ...(worktree === undefined ? [] : [JSON.stringify({ event: "def_repo", repo: 1, worktree })]),
    '{"event":"exit","co', // Cut short when the process was killed.
  ].join("\n");

const CHECKOUT = "/work/s7video-b-019";
const SHARED_GIT = "/work/s7video/.git";
const PROJECT = "/tmp/s7video-e2e-1/projects/e2e-project";
const policy = { project: PROJECT, forbidden: [CHECKOUT, SHARED_GIT, "/work/s7video"] };

describe("git trace edge cases", () => {
  it("should flag a server git command in this checkout or its shared .git", () => {
    const commands = [
      parseGitTrace(trace(["git", "-C", PROJECT, "status"], PROJECT)),
      // What a real app's thread view runs: fetch through the shared .git from anywhere.
      parseGitTrace(trace(["git", "--git-dir", SHARED_GIT, "fetch", "origin"], "/elsewhere")),
      parseGitTrace(trace(["git", `--work-tree=${CHECKOUT}/apps/server`, "status"])),
      parseGitTrace(trace(["git", "rev-parse", "HEAD"], "/work/s7video")),
      // A sibling folder whose name only starts with the checkout's is not inside it.
      parseGitTrace(trace(["git", "status"], `${CHECKOUT}-other`)),
    ].flatMap((command) => (command === undefined ? [] : [command]));
    const result = checkGitCommands(commands, policy);
    expect(result.inProject).toBe(1);
    expect(result.touched.map((command) => command.argv[1])).toEqual([
      "--git-dir",
      `--work-tree=${CHECKOUT}/apps/server`,
      "rev-parse",
    ]);
  });

  it("should not count a trace without commands in the synthetic project as a pass", () => {
    expect(parseGitTrace("")).toBeUndefined();
    const elsewhere = parseGitTrace(trace(["git", "--version"]));
    expect(checkGitCommands(elsewhere ? [elsewhere] : [], policy)).toEqual({
      inProject: 0,
      touched: [],
    });
  });
});
