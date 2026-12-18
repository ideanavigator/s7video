// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-103: a video project's chat log in editing words; a code project's keeps today's words.
import { type EditVersion, MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildVideoWorkLog, type VideoWorkLog } from "../../editor/videoWorkLog";
import type { TimelineEntry } from "../../session-logic";
import { deriveMessagesTimelineRows } from "./MessagesTimeline.logic";

const threadId = ThreadId.make("video-thread");
const runId = RunId.make("video-run");
const time = (second: number) =>
  new Date(Date.UTC(2026, 0, 1) + Math.round(second * 1000)).toISOString();
const fps = { num: 30, den: 1 };

const message = (id: string, second: number, role: "user" | "assistant"): TimelineEntry => ({
  kind: "message",
  id,
  createdAt: time(second),
  message: {
    id: MessageId.make(id),
    role,
    text: id,
    runId,
    ...(role === "user" ? { inputIntent: "turn_start" as const } : {}),
    createdAt: time(second),
    updatedAt: time(second),
    streaming: false,
  },
});

const work = (
  id: string,
  second: number,
  extra: Partial<Extract<TimelineEntry, { kind: "work" }>["entry"]> = {},
): TimelineEntry => ({
  kind: "work",
  id,
  createdAt: time(second),
  entry: { id, createdAt: time(second), runId, label: "Ran command", tone: "tool", ...extra },
});

const videoTool = (id: string, second: number, tool: string, failed = false) =>
  work(id, second, {
    label: tool,
    itemType: "dynamic_tool",
    toolData: { toolName: `t3-code.${tool}` },
    toolLifecycleStatus: failed ? "failed" : "completed",
  });

const version = (overrides: Partial<EditVersion> & Pick<EditVersion, "n">): EditVersion => ({
  revision: overrides.n,
  at: Date.parse(time(20)),
  author: "assistant",
  threadId,
  runId,
  changes: ["Changed the edit"],
  current: false,
  ...overrides,
});

const rows = (entries: ReadonlyArray<TimelineEntry>, videoWorkLog: VideoWorkLog | null) =>
  deriveMessagesTimelineRows({
    timelineEntries: entries,
    latestRun: { runId, status: "completed", startedAt: time(0), completedAt: time(5.3) },
    isWorking: false,
    turnDiffSummaries: [],
    supportsConversationRollback: false,
    videoWorkLog,
  });

const turn = [
  message("prompt", 0, "user"),
  work("read", 1, { label: "Read edit.json", changedFiles: ["edit.json"] }),
  videoTool("silences", 2, "video_remove_silences"),
  message("final", 5, "assistant"),
];

const foldLabel = (result: ReturnType<typeof rows>) =>
  result.find((row) => row.kind === "turn-fold")?.label;

describe("video project chat log", () => {
  it("names the turn's change and the length change on its fold row", () => {
    const log = buildVideoWorkLog(
      [
        version({
          n: 4,
          changes: ["Removed 14 s of silence in 27 cuts"],
          frames: 900,
          framesBefore: 1320,
        }),
      ],
      threadId,
      fps,
    );
    const fold = rows(turn, log).find((row) => row.kind === "turn-fold");
    expect(fold).toMatchObject({
      label: "Removed 14 s of silence in 27 cuts · 14 s shorter",
      lengthChange: "14 s shorter",
    });
  });

  it("joins two versions of one turn and leaves out an unchanged length", () => {
    const log = buildVideoWorkLog(
      [
        version({ n: 5, changes: ["Added music"], frames: 900, framesBefore: 900 }),
        version({ n: 4, changes: ["Added captions"], frames: 900, framesBefore: 900 }),
      ],
      threadId,
      fps,
    );
    expect(foldLabel(rows(turn, log))).toBe("Added captions, then added music");
  });

  it("names an undo version's own line", () => {
    const log = buildVideoWorkLog(
      [version({ n: 6, changes: ["Undid the last change"], frames: 1320, framesBefore: 900 })],
      threadId,
      fps,
    );
    expect(foldLabel(rows(turn, log))).toBe("Undid the last change · 14 s longer");
  });

  it("keeps 'Worked for' in whole seconds when the turn made no version", () => {
    const log = buildVideoWorkLog([], threadId, fps);
    expect(foldLabel(rows(turn, log))).toBe("Worked for 5 s");
  });

  it("says 'Continued for' in whole seconds after a steer", () => {
    const steer = message("steer", 1, "user");
    const steered = [
      message("prompt", 0, "user"),
      work("before", 0.5),
      {
        ...steer,
        message: {
          ...(steer as Extract<TimelineEntry, { kind: "message" }>).message,
          inputIntent: "steer",
        },
      } as TimelineEntry,
      work("after", 4.3),
      message("final", 5, "assistant"),
    ];
    const labels = rows(steered, buildVideoWorkLog([], threadId, fps))
      .filter((row) => row.kind === "turn-fold")
      .map((row) => row.label);
    expect(labels).toEqual(["Worked for 5 s", "Continued for 4 s"]);
  });

  it("leaves out another chat's versions", () => {
    const log = buildVideoWorkLog(
      [version({ n: 7, threadId: ThreadId.make("other-chat"), changes: ["Added music"] })],
      threadId,
      fps,
    );
    expect(foldLabel(rows(turn, log))).toBe("Worked for 5 s");
  });

  it("counts edits, not files or commands, in an opened turn", () => {
    const log = buildVideoWorkLog([version({ n: 4 })], threadId, fps);
    const opened = deriveMessagesTimelineRows({
      timelineEntries: [
        message("prompt", 0, "user"),
        work("read", 1, { label: "Read edit.json", changedFiles: ["edit.json"] }),
        work("command", 1.5),
        videoTool("assemble", 2, "video_assemble"),
        videoTool("silences", 3, "video_remove_silences"),
        message("final", 5, "assistant"),
      ],
      latestRun: { runId, status: "completed", startedAt: time(0), completedAt: time(5) },
      isWorking: false,
      expandedRunIds: new Set([runId]),
      turnDiffSummaries: [],
      supportsConversationRollback: false,
      videoWorkLog: log,
    });
    const summaries = opened.flatMap((row) => (row.kind === "work-toggle" ? [row.summary] : []));
    expect(summaries.length).toBeGreaterThan(0);
    for (const summary of summaries) {
      expect(summary).not.toMatch(/file|command/iu);
    }
    expect(summaries.join(" ")).toMatch(/Made 2 changes to your video/u);
  });

  it("keeps a code project's wording", () => {
    expect(foldLabel(rows(turn, null))).toBe("Worked for 5.3s");
  });
});
