// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { type EditVersion, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildVideoWorkLog,
  formatVideoSeconds,
  lengthChangeLabel,
  sameVideoWorkLog,
  versionForEntry,
} from "./videoWorkLog";

const threadId = ThreadId.make("chat");
const runId = RunId.make("reply");
const at = (second: number) => Date.UTC(2026, 0, 1, 0, 0, second);

const version = (n: number, second: number, extra: Partial<EditVersion> = {}): EditVersion => ({
  n,
  revision: n,
  at: at(second),
  author: "assistant",
  threadId,
  runId,
  changes: [`Change ${n}`],
  current: false,
  ...extra,
});

const toolRow = (second: number, tool: string, status: "completed" | "failed" = "completed") => ({
  runId,
  createdAt: new Date(at(second)).toISOString(),
  toolData: { toolName: `t3-code.${tool}` },
  toolLifecycleStatus: status,
});

describe("formatVideoSeconds", () => {
  it.each([
    [0.3, "0.3 s"],
    [0.7, "0.7 s"],
    [9.94, "9.9 s"],
    [14.2, "14 s"],
    [60, "1 min"],
    [65, "1 min 5 s"],
  ])("%s s reads %s", (seconds, expected) => {
    expect(formatVideoSeconds(seconds)).toBe(expected);
  });
});

describe("lengthChangeLabel", () => {
  it("uses the document's frame rate, including 29.97", () => {
    const versions = [version(1, 1, { framesBefore: 1000, frames: 580 })];
    expect(lengthChangeLabel(versions, { num: 30000, den: 1001 })).toBe("14 s shorter");
  });

  it("says nothing for older versions without lengths", () => {
    expect(lengthChangeLabel([version(1, 1)], { num: 30, den: 1 })).toBeNull();
  });
});

describe("versionForEntry", () => {
  it("links a video tool row to the version its reply made", () => {
    const log = buildVideoWorkLog([version(12, 5)], threadId, { num: 30, den: 1 });
    expect(versionForEntry(log, toolRow(3, "video_remove_silences"))).toBe(12);
  });

  it("links each row to its own version when a reply made two", () => {
    const log = buildVideoWorkLog([version(12, 5), version(14, 9)], threadId, null);
    expect(versionForEntry(log, toolRow(3, "video_assemble"))).toBe(12);
    expect(versionForEntry(log, toolRow(7, "video_add_captions"))).toBe(14);
  });

  it("gives a refused tool and a read-only tool no version", () => {
    const log = buildVideoWorkLog([version(12, 5)], threadId, null);
    expect(versionForEntry(log, toolRow(3, "video_remove_silences", "failed"))).toBeNull();
    expect(versionForEntry(log, toolRow(3, "video_edit_read"))).toBeNull();
    expect(versionForEntry(log, toolRow(3, "video_comment_resolve"))).toBeNull();
  });

  it("gives no version outside a video project", () => {
    expect(versionForEntry(null, toolRow(3, "video_assemble"))).toBeNull();
  });
});

describe("sameVideoWorkLog", () => {
  it("is the same for the same versions and different after a new one", () => {
    const first = buildVideoWorkLog([version(1, 1)], threadId, { num: 30, den: 1 });
    const again = buildVideoWorkLog([version(1, 1)], threadId, { num: 30, den: 1 });
    const later = buildVideoWorkLog([version(1, 1), version(2, 2)], threadId, { num: 30, den: 1 });
    expect(sameVideoWorkLog(first, again)).toBe(true);
    expect(sameVideoWorkLog(first, later)).toBe(false);
  });
});
