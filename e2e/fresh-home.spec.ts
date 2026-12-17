// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - E2E spec; no Effect runtime.
// S7V-019: a spec file can ask for its own server on a new home (`useFreshHome`), and the app under
// test only ever opens the synthetic project inside that home, so test turns never write to this
// checkout's git folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { e2eServer, expect, sendMockedTurn, test, useFreshHome } from "./support/test.ts";

useFreshHome();

function checkpointRefs(project: string): number {
  return NodeChildProcess.execFileSync("git", ["for-each-ref", "--format=%(refname)", "refs/t3"], {
    cwd: project,
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line !== "").length;
}

test.describe("fresh home", () => {
  test("should keep test turns in the synthetic project", async ({ app, server }) => {
    expect(server.home).not.toBe(e2eServer().home);
    const home = NodeFS.realpathSync(server.home);
    expect(NodeFS.realpathSync(server.project).startsWith(`${home}${NodePath.sep}`)).toBe(true);
    await expect(app.getByText("E2E project").first()).toBeVisible();
    expect(checkpointRefs(server.project)).toBe(0);

    await sendMockedTurn(app, "Hello from a fresh home");
    // The turn's checkpoint is captured just after the reply settles.
    await expect.poll(() => checkpointRefs(server.project)).toBeGreaterThan(0);
  });
});
