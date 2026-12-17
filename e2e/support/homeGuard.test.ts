// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Tests build fake home folders on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { assertThrowawayHome } from "./homeGuard.ts";

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

function fakeMachine() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-home-guard-"));
  made.push(root);
  const userHome = NodePath.join(root, "user");
  const tempRoot = NodePath.join(root, "tmp");
  for (const dir of [userHome, tempRoot, NodePath.join(userHome, ".t3", "userdata")]) {
    NodeFS.mkdirSync(dir, { recursive: true });
  }
  return { userHome, tempRoot };
}

describe("E2E home guard edge cases", () => {
  it("should refuse a home dir inside ~/.t3 or ~/.s7video", () => {
    const machine = fakeMachine();
    expect(() =>
      assertThrowawayHome(NodePath.join(machine.userHome, ".t3", "userdata"), machine),
    ).toThrow(/inside .*\.t3/);
    expect(() => assertThrowawayHome(NodePath.join(machine.userHome, ".s7video"), machine)).toThrow(
      /inside .*\.s7video/,
    );
    // A temp folder that is a link into ~/.t3 is refused by where it really is.
    const link = NodePath.join(machine.tempRoot, "linked");
    NodeFS.symlinkSync(NodePath.join(machine.userHome, ".t3"), link);
    expect(() => assertThrowawayHome(link, machine)).toThrow(/inside .*\.t3/);
  });

  it("should refuse a home dir outside the temp folder, or the temp folder itself", () => {
    const machine = fakeMachine();
    expect(() => assertThrowawayHome(machine.userHome, machine)).toThrow(/must be a new folder/);
    expect(() => assertThrowawayHome(machine.tempRoot, machine)).toThrow(/must be a new folder/);
    const fresh = NodeFS.mkdtempSync(NodePath.join(machine.tempRoot, "s7video-e2e-"));
    expect(() => assertThrowawayHome(fresh, machine)).not.toThrow();
  });
});
