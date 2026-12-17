// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Fixtures build PNG files and read the project folder.
/**
 * S7V-085: the assistant's comment tools through the MCP server, over the real comment store and
 * a real edit with its versions. The chat's messages and runs are scripted.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type CommentView,
  type ComposerContextRecord,
  EditUnavailableError,
  EnvironmentId,
  MessageId,
  type ProjectId,
  type ProviderInteractionMode,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type VideoCommentContextRecord,
} from "@t3tools/contracts";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { McpSchema, McpServer } from "effect/ai";
import * as TestClock from "effect/testing/TestClock";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as AgentComments from "../../../comments/AgentComments.ts";
import * as CommentService from "../../../comments/CommentService.ts";
import { soundPngSize } from "../../../comments/pngCheck.ts";
import * as AudioTrackService from "../../../edit/AudioTrackService.ts";
import * as CaptionTrackService from "../../../edit/CaptionTrackService.ts";
import * as ClipPlacementService from "../../../edit/ClipPlacementService.ts";
import * as EditDocumentService from "../../../edit/EditDocumentService.ts";
import { layerEditTest } from "../../../edit/editHarness.testkit.ts";
import * as SilenceCutService from "../../../edit/SilenceCutService.ts";
import * as ZoomService from "../../../edit/ZoomService.ts";
import * as EngineService from "../../../engine/EngineService.ts";
import * as EditFrameService from "../../../export/EditFrameService.ts";
import * as ExportService from "../../../export/ExportService.ts";
import * as LibraryService from "../../../library/LibraryService.ts";
import * as MediaLibraryService from "../../../media/MediaLibraryService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as TranscriptService from "../../../transcript/TranscriptService.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";

const threadId = ThreadId.make("thread-video-comments");
/** A second chat of the same project. */
const otherThreadId = ThreadId.make("thread-video-comments-other");
const run = (n: number) => RunId.make(`run:comments-${n}`);
const ENDED: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "rolled_back"]);

/** A whole PNG of one flat grey, built by hand so no fixture file is needed. */
const pngOf = (width: number, height: number) => {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(NodeZlib.crc32(typed));
    return Buffer.concat([head, typed, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let row = 0; row < height; row++) rows[row * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
const STILL = pngOf(48, 27);
const DRAWN = pngOf(32, 18);

interface Message {
  readonly threadId: ThreadId;
  readonly id: MessageId;
  readonly role: "user" | "assistant";
  readonly runId: RunId | null;
  readonly text: string;
  readonly context?: { readonly records: ReadonlyArray<ComposerContextRecord> };
  readonly createdAt: DateTime.Utc;
}

interface Chat {
  projectId: ProjectId;
  interactionMode: ProviderInteractionMode;
  activeRunId: RunId;
  /** The chat whose assistant calls the tools, and sends with `send`. */
  threadId: ThreadId;
  providerInstanceId: ProviderInstanceId;
  messages: Array<Message>;
  runs: Array<{
    readonly threadId: ThreadId;
    readonly id: RunId;
    readonly status: string;
    readonly startedAt: unknown;
    readonly completedAt: DateTime.Utc | null;
  }>;
  attempts: Array<{ readonly id: string; readonly runId: RunId }>;
  providerTurns: Array<{
    readonly runAttemptId: string;
    readonly status: string;
    readonly completedAt: DateTime.Utc | null;
  }>;
  /** What `edit.frame` answers; a string fails the render with that explanation. */
  frame: "drawn" | string;
  frameCalls: number;
  /** The chat's stored messages and runs cannot be read. */
  recordsFail: boolean;
}

const scopeOf = (chat: Chat): McpInvocationContext.McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("environment-video-comments"),
  requestNamespace: "session-video-comments",
  thread: {
    threadId: chat.threadId,
    providerSessionId: "session-video-comments",
    providerInstanceId: chat.providerInstanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration", "video"]),
  issuedAt: 1,
});

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1.0.0" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

const commentRecord = (view: CommentView, projectId: ProjectId): VideoCommentContextRecord => ({
  version: 1,
  kind: "video-comment",
  contextId: toKindScopedComposerContextId("video-comment", view.comment.id),
  label: "0:04 note",
  projectId,
  commentId: view.comment.id,
  timecode: "0:04.0",
  timelineFrame: view.comment.anchor.timelineFrame,
  fps: { num: 30, den: 1 },
  note: view.comment.note,
  marks: [],
});

interface Harness {
  readonly root: string;
  readonly chat: Chat;
  readonly edits: EditDocumentService.EditDocumentService["Service"];
  readonly comments: CommentService.CommentService["Service"];
  readonly call: (
    name: string,
    args?: Record<string, unknown>,
  ) => Effect.Effect<McpSchema.CallToolResult, McpSchema.InternalError | McpSchema.InvalidParams>;
  /** A comment at `frame` of the edit, with a saved picture unless `still` is false. */
  readonly comment: (frame: number, note: string, still?: boolean) => Effect.Effect<CommentView>;
  /** The user sends these comments in a message of the calling chat, in a run that started. */
  readonly send: (
    views: ReadonlyArray<CommentView>,
    options?: {
      readonly marked?: boolean;
      readonly run?: RunId;
      readonly status?: string;
      /** The user took these comments' pictures out of the message before it went. */
      readonly picturesRemoved?: boolean;
    },
  ) => Effect.Effect<MessageId>;
  /** The second chat calls from here on; `provider` puts it on another assistant. */
  readonly inOtherChat: (provider?: string) => void;
  readonly inFirstChat: () => void;
  /** Another project of the same server, with no comments. */
  readonly otherProject: Effect.Effect<ProjectId>;
  /** The reply changes the edit: the clip's first `frames` frames stay. */
  readonly cutTo: (frames: number, reply?: RunId) => Effect.Effect<void>;
}

/** A project whose edit (v1, made by hand) plays the clip's first 300 frames at 30 fps. */
const withProject = <A, E>(body: (harness: Harness) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-agent-comments-" });
    const chat: Chat = {
      projectId: "" as ProjectId,
      interactionMode: "default",
      activeRunId: run(1),
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
      messages: [],
      runs: [],
      attempts: [],
      providerTurns: [],
      frame: "drawn",
      frameCalls: 0,
      recordsFail: false,
    };
    const scripted = Layer.mergeAll(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) =>
          Effect.sync(() => ({
            ...McpToolAccessTestkit.liveThreadShell(id, {
              interactionMode: chat.interactionMode,
              activeRunId: chat.activeRunId,
            }),
            projectId: chat.projectId,
            providerInstanceId: chat.providerInstanceId,
          })),
        getProjectThreadRecords: (input) =>
          chat.recordsFail
            ? Effect.fail(
                new ThreadManagementService.ThreadManagementProjectionLoadError({
                  ...input,
                  cause: new Error("the chat's records cannot be read"),
                }),
              )
            : Effect.sync(
                () =>
                  ({
                    messages: chat.messages.filter((entry) => entry.threadId === input.threadId),
                    runs: chat.runs.filter((entry) => entry.threadId === input.threadId),
                    attempts: chat.attempts,
                    providerTurns: chat.providerTurns,
                  }) as never,
              ),
      }),
      Layer.mock(EditFrameService.EditFrameService)({
        render: (projectId, timelineFrame) =>
          Effect.suspend(() => {
            chat.frameCalls += 1;
            return chat.frame === "drawn"
              ? Effect.succeed({
                  pngBase64: DRAWN.toString("base64"),
                  width: 32,
                  height: 18,
                  timelineFrame,
                })
              : Effect.fail(
                  new EditUnavailableError({
                    projectId,
                    reason: "unreadable",
                    explanation: chat.frame,
                  }),
                );
          }),
      }),
      Layer.mock(ExportService.ExportService)({}),
      Layer.mock(MediaLibraryService.MediaLibraryService)({}),
      Layer.mock(LibraryService.LibraryService)({}),
      Layer.mock(CaptionTrackService.CaptionTrackService)({}),
      Layer.mock(ClipPlacementService.ClipPlacementService)({}),
      Layer.mock(EngineService.EngineService)({}),
      Layer.mock(TranscriptService.TranscriptService)({}),
      Layer.mock(SilenceCutService.SilenceCutService)({}),
      Layer.mock(AudioTrackService.AudioTrackService)({}),
      Layer.mock(ZoomService.ZoomService)({}),
    );
    const services = AgentComments.layer.pipe(
      Layer.provideMerge(CommentService.layer),
      Layer.provideMerge(scripted),
      Layer.provideMerge(layerEditTest(baseDir)),
    );
    return yield* Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const edits = yield* EditDocumentService.EditDocumentService;
      const comments = yield* CommentService.CommentService;
      const server = yield* McpServer.McpServer;
      const created = yield* folders.createNamedProject({ name: "Agent comments test" });
      chat.projectId = created.projectId;
      const initial = yield* edits.read(created.projectId);
      yield* edits.apply(
        created.projectId,
        [
          {
            _tag: "putMedia",
            media: {
              id: "cam",
              kind: "video",
              path: "assets/cam.mp4",
              fingerprint: { sha256: "ab".repeat(32), size: 4096 },
              probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
            },
          },
          { _tag: "addTrack", track: { kind: "video", id: "V1", items: [] } },
          {
            _tag: "setKeepRanges",
            trackId: "V1",
            mediaId: "cam",
            ranges: [{ in: 0, duration: 300 }],
          },
        ],
        { origin: "timeline", baseRevision: initial.revision },
      );
      let sentCount = 0;
      const harness: Harness = {
        root: created.workspaceRoot,
        chat,
        edits,
        comments,
        call: (name, args = {}) =>
          server
            .callTool({ name, arguments: args })
            .pipe(
              Effect.provideService(McpInvocationContext.McpInvocationContext, scopeOf(chat)),
              Effect.provideService(McpSchema.McpServerClient, client),
            ),
        comment: (frame, note, still = true) =>
          Effect.gen(function* () {
            const edit = yield* edits.read(created.projectId);
            return yield* comments.create(created.projectId, {
              timelineFrame: frame,
              baseRevision: edit.revision,
              note,
              annotation: [{ _tag: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
              ...(still ? { stillPng: STILL.toString("base64") } : {}),
            });
          }).pipe(Effect.orDie),
        send: (views, options = {}) =>
          Effect.gen(function* () {
            sentCount += 1;
            const messageId = MessageId.make(`message-${sentCount}`);
            const records = views.map((view) => ({
              ...commentRecord(view, created.projectId),
              ...(options.picturesRemoved === true
                ? { stillLeftOut: true, stillRemoved: true }
                : {}),
            }));
            const runId = options.run ?? chat.activeRunId;
            chat.messages.push({
              threadId: chat.threadId,
              id: messageId,
              role: "user",
              runId,
              text: `fix these ${records.map(formatComposerContextReference).join(" ")}`,
              context: { records },
              createdAt: yield* DateTime.now,
            });
            chat.runs = chat.runs.filter((entry) => entry.id !== runId);
            const status = options.status ?? "running";
            chat.runs.push({
              threadId: chat.threadId,
              id: runId,
              status,
              startedAt: status === "queued" ? null : yield* DateTime.now,
              completedAt: ENDED.has(status) ? yield* DateTime.now : null,
            });
            if (options.marked !== false) {
              yield* comments.markSent(
                created.projectId,
                views.map((view) => view.comment.id),
                { threadId: chat.threadId, messageId },
              );
            }
            return messageId;
          }).pipe(Effect.orDie),
        inOtherChat: (provider = "codex") => {
          chat.threadId = otherThreadId;
          chat.providerInstanceId = ProviderInstanceId.make(provider);
          chat.activeRunId = RunId.make("run:comments-other-chat");
        },
        inFirstChat: () => {
          chat.threadId = threadId;
          chat.providerInstanceId = ProviderInstanceId.make("codex");
          chat.activeRunId = run(1);
        },
        otherProject: folders.createNamedProject({ name: "Another project" }).pipe(
          Effect.map((other) => other.projectId),
          Effect.orDie,
        ),
        cutTo: (frames, reply = chat.activeRunId) =>
          Effect.gen(function* () {
            const edit = yield* edits.read(created.projectId);
            yield* edits.apply(
              created.projectId,
              [
                {
                  _tag: "setKeepRanges",
                  trackId: "V1",
                  mediaId: "cam",
                  ranges: [{ in: 0, duration: frames }],
                },
              ],
              {
                origin: "agent",
                baseRevision: edit.revision,
                reply: { threadId: chat.threadId, runId: reply },
              },
            );
          }).pipe(Effect.orDie),
      };
      return yield* body(harness);
    }).pipe(
      Effect.provide(
        McpHttpServer.layerVideoToolkit.pipe(
          Layer.provideMerge(McpServer.McpServer.layer),
          Layer.provideMerge(services),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const textOf = (result: McpSchema.CallToolResult) =>
  result.content.map((entry) => (entry.type === "text" ? entry.text : `[${entry.type}]`)).join("");
const listed = (result: McpSchema.CallToolResult) =>
  (
    result.structuredContent as {
      comments: ReadonlyArray<Record<string, unknown> & { id: string; state: string }>;
    }
  ).comments;
const stateOf = (harness: Harness, id: string) =>
  harness.comments
    .list(harness.chat.projectId)
    .pipe(Effect.map((all) => all.comments.find((view) => view.comment.id === id)!));

describe("video_comments", () => {
  it.effect("lists only the comments the user sent, at their current frames", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const sent = yield* harness.comment(120, "cut this look-away");
        const later = yield* harness.comment(250, "this moment goes");
        const draft = yield* harness.comment(60, "not sent yet");
        const closed = yield* harness.comment(90, "never mind");
        yield* harness.send([sent, later, closed]);
        yield* harness.comments.dismiss(harness.chat.projectId, closed.comment.id);
        // The reply cuts the end off: the second comment's moment is gone, in v2.
        yield* harness.cutTo(200);

        const result = yield* harness.call("video_comments");
        assert.isNotTrue(result.isError);
        assert.deepEqual(listed(result), [
          {
            id: sent.comment.id,
            state: "sent",
            time: "0:04.0",
            frame: 120,
            itemId: sent.comment.anchor.itemId,
            note: "cut this look-away",
            marks: "box at x 0.10-0.40, y 0.20-0.60",
            picture: true,
          },
          {
            id: later.comment.id,
            state: "sent",
            cut: "This moment was cut in v2.",
            note: "this moment goes",
            marks: "box at x 0.10-0.40, y 0.20-0.60",
            picture: true,
          },
        ]);
        assert.notInclude(textOf(result), draft.comment.id);
        assert.notInclude(textOf(result), "not sent yet");
        assert.notInclude(textOf(result), closed.comment.id);
      }),
    ),
  );

  it.effect("shows resolved comments only with all, and works in plan mode", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const fixed = yield* harness.comment(120, "trim the start");
        const byHand = yield* harness.comment(150, "resolved before sending");
        yield* harness.send([fixed]);
        yield* harness.cutTo(200);
        yield* harness.call("video_comment_resolve", {
          commentId: fixed.comment.id,
          note: "Cut the end",
        });
        yield* harness.comments.resolve(harness.chat.projectId, byHand.comment.id, { by: "you" });

        harness.chat.interactionMode = "plan";
        const waiting = yield* harness.call("video_comments");
        assert.deepEqual(listed(waiting), []);
        assert.include(textOf(waiting), "No sent comment is waiting for a fix.");
        const all = yield* harness.call("video_comments", { all: true });
        // A comment the user resolved without ever sending it stays theirs.
        assert.deepEqual(
          listed(all).map(({ id, state, resolved }) => ({ id, state, resolved })),
          [{ id: fixed.comment.id, state: "resolved", resolved: "Fixed in v2 · Cut the end" }],
        );
      }),
    ),
  );

  it.effect("counts a delivered comment the store still lists as open, but no queued one", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const unmarked = yield* harness.comment(120, "the mark was lost");
        const queued = yield* harness.comment(150, "waits in the queue");
        yield* harness.send([unmarked], { marked: false });
        yield* harness.send([queued], { marked: false, run: run(2), status: "queued" });

        assert.deepEqual(
          listed(yield* harness.call("video_comments")).map(({ id, state }) => ({ id, state })),
          [{ id: unmarked.comment.id, state: "sent" }],
        );
      }),
    ),
  );

  it.effect("a comment sent in one chat is not listed, shown or resolved in another chat", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const { projectId } = harness.chat;
        const here = yield* harness.comment(120, "sent in the first chat");
        const lost = yield* harness.comment(150, "sent in the first chat, the mark was lost");
        const done = yield* harness.comment(180, "fixed in the first chat");
        yield* harness.send([here, done]);
        yield* harness.send([lost], { marked: false });
        yield* harness.call("video_comment_resolve", { commentId: done.comment.id, note: "Done" });

        // The same project's second chat, on the same assistant and on another one.
        for (const provider of ["codex", "claudeAgent"]) {
          harness.inOtherChat(provider);
          const all = yield* harness.call("video_comments", { all: true });
          assert.deepEqual(listed(all), [], provider);
          assert.notInclude(textOf(all), "sent in the first chat");
          for (const view of [here, lost, done]) {
            const picture = yield* harness.call("video_comment_picture", {
              commentId: view.comment.id,
            });
            assert.isTrue(picture.isError, provider);
            assert.include(textOf(picture), "has not sent this comment to you in this chat");
            assert.deepEqual(
              picture.content.map((entry) => entry.type),
              ["text"],
            );
            const resolved = yield* harness.call("video_comment_resolve", {
              commentId: view.comment.id,
              note: "Done from the other chat",
            });
            assert.isTrue(resolved.isError, provider);
            assert.include(textOf(resolved), "has not sent this comment to you in this chat");
          }
        }
        assert.strictEqual(harness.chat.frameCalls, 0);
        assert.strictEqual((yield* stateOf(harness, here.comment.id)).comment.state, "sent");
        assert.strictEqual((yield* stateOf(harness, lost.comment.id)).comment.state, "open");
        assert.deepInclude((yield* stateOf(harness, done.comment.id)).comment.resolution, {
          threadId,
          note: "Done",
        });

        // The first chat still has all three.
        harness.inFirstChat();
        assert.sameMembers(
          listed(yield* harness.call("video_comments", { all: true })).map(({ id }) => id),
          [here.comment.id, lost.comment.id, done.comment.id],
        );
        assert.strictEqual((yield* harness.comments.list(projectId)).comments.length, 3);
      }),
    ),
  );

  it.effect("a comment sent in a second chat too is that chat's as well", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        // Queued in the first chat while the second chat sends it: the store's one mark names
        // the second chat, and the first chat's own message shows it got the comment later.
        const both = yield* harness.comment(120, "sent in both chats");
        harness.inOtherChat("claudeAgent");
        yield* harness.send([both]);
        assert.deepInclude((yield* stateOf(harness, both.comment.id)).comment.sent, {
          threadId: otherThreadId,
        });
        harness.inFirstChat();
        assert.deepEqual(listed(yield* harness.call("video_comments")), []);
        yield* harness.send([both], { marked: false });

        const ids = (result: McpSchema.CallToolResult) => listed(result).map(({ id }) => id);
        assert.deepEqual(ids(yield* harness.call("video_comments")), [both.comment.id]);
        harness.inOtherChat("claudeAgent");
        assert.deepEqual(ids(yield* harness.call("video_comments")), [both.comment.id]);

        // Resolved from the first chat: both chats see it resolved, and the mark stays.
        harness.inFirstChat();
        const resolved = yield* harness.call("video_comment_resolve", {
          commentId: both.comment.id,
          note: "Done",
        });
        assert.isNotTrue(resolved.isError);
        const { comment } = yield* stateOf(harness, both.comment.id);
        assert.deepInclude(comment.sent, { threadId: otherThreadId });
        assert.deepInclude(comment.resolution, { threadId });
        harness.inOtherChat("claudeAgent");
        assert.deepEqual(
          listed(yield* harness.call("video_comments", { all: true })).map(({ state }) => state),
          ["resolved"],
        );
      }),
    ),
  );

  it.effect("a start the provider refused is no delivery; one it answered is", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const refused = yield* harness.comment(120, "the provider never took this");
        const stopped = yield* harness.comment(150, "the run was stopped at once");
        const undone = yield* harness.comment(180, "the run was rolled back");
        const answered = yield* harness.comment(210, "the run failed after it answered");
        const turned = yield* harness.comment(240, "the run failed after its turn began");
        // S7V-124 (C7): Claude announces the turn, then queuing the message fails.
        const announced = yield* harness.comment(270, "the turn was announced, the start failed");
        // ...and the next start in the chat settles that turn `interrupted`, after the run ended.
        const repaired = yield* harness.comment(90, "the announced turn was settled later");
        // A refused start is written `running` with a start time first, and ends `failed`.
        yield* harness.send([refused], { marked: false, run: run(2), status: "failed" });
        yield* harness.send([stopped], { marked: false, run: run(3), status: "cancelled" });
        yield* harness.send([undone], { marked: false, run: run(4), status: "rolled_back" });
        yield* harness.send([answered], { marked: false, run: run(5), status: "failed" });
        yield* harness.send([turned], { marked: false, run: run(6), status: "failed" });
        yield* harness.send([announced], { marked: false, run: run(7), status: "failed" });
        yield* harness.send([repaired], { marked: false, run: run(8), status: "failed" });
        harness.chat.messages.push({
          threadId,
          id: MessageId.make("reply-5"),
          role: "assistant",
          runId: run(5),
          text: "I looked at it.",
          createdAt: yield* DateTime.now,
        });
        harness.chat.attempts.push({ id: "attempt-6", runId: run(6) });
        harness.chat.providerTurns.push({
          runAttemptId: "attempt-6",
          status: "failed",
          completedAt: yield* DateTime.now,
        });
        // The run's end left its turn as the start announced it: the provider never took it.
        harness.chat.attempts.push({ id: "attempt-7", runId: run(7) });
        harness.chat.providerTurns.push({
          runAttemptId: "attempt-7",
          status: "running",
          completedAt: null,
        });
        harness.chat.attempts.push({ id: "attempt-8", runId: run(8) });
        harness.chat.providerTurns.push({
          runAttemptId: "attempt-8",
          status: "interrupted",
          completedAt: DateTime.add(yield* DateTime.now, { minutes: 1 }),
        });

        assert.sameMembers(
          listed(yield* harness.call("video_comments")).map(({ id }) => id),
          [answered.comment.id, turned.comment.id],
        );
        for (const view of [refused, stopped, undone, announced, repaired]) {
          const result = yield* harness.call("video_comment_resolve", {
            commentId: view.comment.id,
            note: "Done",
          });
          assert.isTrue(result.isError);
          assert.include(textOf(result), "has not sent this comment");
          assert.strictEqual((yield* stateOf(harness, view.comment.id)).comment.state, "open");
        }
      }),
    ),
  );
});

describe("video_comment_resolve", () => {
  it.effect("records the reply; the version is the one that reply made, whenever it is made", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const { projectId } = harness.chat;
        const before = yield* harness.comment(120, "resolved before the fix");
        const after = yield* harness.comment(150, "resolved after the fix");
        const untouched = yield* harness.comment(60, "nothing to change here");
        yield* harness.send([before, after, untouched]);

        // Resolved first, fixed after: no version from this reply exists yet.
        const early = yield* harness.call("video_comment_resolve", {
          commentId: before.comment.id,
          note: "  Cut the\nend  ",
        });
        assert.isNotTrue(early.isError);
        assert.include(textOf(early), "has not changed the edit");
        assert.notProperty(yield* stateOf(harness, before.comment.id), "fixedInVersion");

        // The user edits by hand while the reply runs (v2), then the reply changes the edit (v3).
        const edit = yield* harness.edits.read(projectId);
        yield* harness.edits.apply(
          projectId,
          [{ _tag: "setCanvas", canvas: { width: 1080, height: 1080 } }],
          { origin: "timeline", baseRevision: edit.revision },
        );
        yield* harness.cutTo(250);
        const late = yield* harness.call("video_comment_resolve", {
          commentId: after.comment.id,
          note: "Cut the end",
        });
        assert.include(textOf(late), "fixed in v3");

        // Another reply resolves without changing anything, after the user made v4 by hand.
        harness.chat.activeRunId = run(2);
        const later = yield* harness.edits.read(projectId);
        yield* harness.edits.apply(
          projectId,
          [{ _tag: "setCanvas", canvas: { width: 1920, height: 1080 } }],
          { origin: "timeline", baseRevision: later.revision },
        );
        yield* harness.call("video_comment_resolve", {
          commentId: untouched.comment.id,
          note: "Already fine",
        });

        const first = yield* stateOf(harness, before.comment.id);
        assert.deepInclude(first.comment, { state: "resolved" });
        assert.deepInclude(first.comment.resolution, {
          by: "assistant",
          threadId,
          runId: run(1),
          note: "Cut the end",
        });
        assert.strictEqual(first.fixedInVersion, 3);
        assert.strictEqual((yield* stateOf(harness, after.comment.id)).fixedInVersion, 3);
        const none = yield* stateOf(harness, untouched.comment.id);
        assert.deepInclude(none.comment.resolution, { runId: run(2), note: "Already fine" });
        assert.notProperty(none, "fixedInVersion");
        // Resolving makes no version and no undo step.
        assert.strictEqual((yield* harness.edits.read(projectId)).version, 4);
      }),
    ),
  );

  it.effect("refuses a comment that was never sent, dismissed, unknown or already resolved", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const draft = yield* harness.comment(60, "not sent yet");
        const queued = yield* harness.comment(90, "waits in the queue");
        const dismissed = yield* harness.comment(120, "never mind");
        const done = yield* harness.comment(150, "fix me");
        yield* harness.send([queued], { marked: false, run: run(2), status: "queued" });
        yield* harness.send([dismissed, done]);
        yield* harness.comments.dismiss(harness.chat.projectId, dismissed.comment.id);
        const resolve = (commentId: string, note = "Done") =>
          harness.call("video_comment_resolve", { commentId, note });

        for (const [id, reason] of [
          [draft.comment.id, "has not sent this comment"],
          [queued.comment.id, "has not sent this comment"],
          [dismissed.comment.id, "dismissed this comment"],
          ["no-such-comment", "There is no comment no-such-comment"],
        ] as const) {
          const refused = yield* resolve(id);
          assert.isTrue(refused.isError, id);
          assert.include(textOf(refused), reason);
        }
        assert.isNotTrue((yield* resolve(done.comment.id)).isError);
        assert.include(textOf(yield* resolve(done.comment.id)), "already resolved");
        assert.include(textOf(yield* resolve(done.comment.id, "  ")), "what you changed");
        assert.include(textOf(yield* resolve(done.comment.id, "x".repeat(201))), "200 characters");
        assert.strictEqual((yield* stateOf(harness, draft.comment.id)).comment.state, "open");
        assert.strictEqual((yield* stateOf(harness, queued.comment.id)).comment.state, "open");
      }),
    ),
  );

  it.effect("resolves a delivered comment the store missed, and marks it sent in its message", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const unmarked = yield* harness.comment(120, "the mark was lost");
        const messageId = yield* harness.send([unmarked], { marked: false });
        assert.strictEqual((yield* stateOf(harness, unmarked.comment.id)).comment.state, "open");

        const result = yield* harness.call("video_comment_resolve", {
          commentId: unmarked.comment.id,
          note: "Done",
        });
        assert.isNotTrue(result.isError);
        const { comment } = yield* stateOf(harness, unmarked.comment.id);
        assert.strictEqual(comment.state, "resolved");
        assert.deepInclude(comment.sent, { threadId, messageId });
      }),
    ),
  );

  it.effect("a reopened comment must be sent again before it can be resolved", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const { projectId } = harness.chat;
        const comment = yield* harness.comment(120, "still not right");
        yield* harness.send([comment]);
        const resolve = () =>
          harness.call("video_comment_resolve", { commentId: comment.comment.id, note: "Done" });
        yield* resolve();
        yield* TestClock.adjust("1 minute");
        yield* harness.comments.reopen(projectId, comment.comment.id);

        // The old message still tags it, but the user reopened it after that message.
        const early = yield* resolve();
        assert.isTrue(early.isError);
        assert.include(textOf(early), "has not sent this comment");
        assert.deepEqual(listed(yield* harness.call("video_comments", { all: true })), []);

        // The user changes the note and resolves it by hand: the assistant was sent the old
        // note, so the new one and its picture are not its to read.
        yield* harness.comments.update(projectId, comment.comment.id, {
          note: "a new private note",
        });
        yield* harness.comments.resolve(projectId, comment.comment.id, { by: "you" });
        const byHand = yield* harness.call("video_comments", { all: true });
        assert.deepEqual(listed(byHand), []);
        assert.notInclude(textOf(byHand), "a new private note");
        const picture = yield* harness.call("video_comment_picture", {
          commentId: comment.comment.id,
        });
        assert.isTrue(picture.isError);
        assert.include(textOf(picture), "has not sent this comment");
        yield* harness.comments.reopen(projectId, comment.comment.id);

        harness.chat.activeRunId = run(2);
        yield* TestClock.adjust("1 minute");
        yield* harness.send([comment], { marked: false });
        assert.isNotTrue((yield* resolve()).isError);
        assert.strictEqual((yield* stateOf(harness, comment.comment.id)).comment.state, "resolved");
      }),
    ),
  );

  it.effect("refuses in plan mode, and resolves a comment whose moment was cut", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const comment = yield* harness.comment(250, "this part can go");
        yield* harness.send([comment]);
        yield* harness.cutTo(200);
        const resolve = () =>
          harness.call("video_comment_resolve", {
            commentId: comment.comment.id,
            note: "Cut that part",
          });

        harness.chat.interactionMode = "plan";
        const refused = yield* resolve();
        assert.isTrue(refused.isError);
        assert.include(textOf(refused), "plan mode");
        assert.strictEqual((yield* stateOf(harness, comment.comment.id)).comment.state, "sent");

        harness.chat.interactionMode = "default";
        assert.include(textOf(yield* resolve()), "fixed in v2");
        const view = yield* stateOf(harness, comment.comment.id);
        assert.deepInclude(view.place, { cut: true });
        assert.strictEqual(view.fixedInVersion, 2);
      }),
    ),
  );

  it.effect("a comment of another project is not found", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const comment = yield* harness.comment(120, "fix me");
        yield* harness.send([comment]);
        harness.chat.projectId = yield* harness.otherProject;
        const refused = yield* harness.call("video_comment_resolve", {
          commentId: comment.comment.id,
          note: "Done",
        });
        assert.isTrue(refused.isError);
        assert.include(textOf(refused), "There is no comment");
      }),
    ),
  );
});

// S7V-123: `open: true` keeps a sent comment waiting and records why the assistant left it.
describe("video_comment_resolve with open", () => {
  it.effect(
    "should leave a sent comment open with a reason, in a fix turn that fixes the rest",
    () =>
      withProject((harness) =>
        Effect.gen(function* () {
          const fixable = yield* harness.comment(250, "this part can go");
          const brighter = yield* harness.comment(60, "make this brighter");
          yield* harness.send([fixable, brighter]);

          // The fix-comments turn, scripted: one cut and its resolve, one comment left open.
          yield* harness.cutTo(200);
          const fixed = yield* harness.call("video_comment_resolve", {
            commentId: fixable.comment.id,
            note: "Cut that part",
          });
          assert.include(textOf(fixed), "fixed in v2");
          const left = yield* harness.call("video_comment_resolve", {
            commentId: brighter.comment.id,
            note: " I can't make the\npicture brighter yet ",
            open: true,
          });
          assert.isNotTrue(left.isError);
          assert.include(textOf(left), "Left open");
          assert.include(textOf(left), "Still say why in your reply");

          const view = yield* stateOf(harness, brighter.comment.id);
          assert.strictEqual(view.comment.state, "sent");
          assert.deepInclude(view.comment.leftOpen, {
            threadId,
            runId: run(1),
            note: "I can't make the picture brighter yet",
          });
          assert.notProperty(view.comment, "resolution");
          // Still waiting for the assistant: listed as sent, and no version was made for it.
          assert.deepEqual(
            listed(yield* harness.call("video_comments", {})).map((line) => [line.id, line.state]),
            [[brighter.comment.id, "sent"]],
          );
          assert.strictEqual((yield* harness.edits.read(harness.chat.projectId)).version, 2);

          // A later reply that can do it resolves it, and the reason goes.
          harness.chat.activeRunId = run(2);
          yield* harness.call("video_comment_resolve", {
            commentId: brighter.comment.id,
            note: "Brightened it",
          });
          const resolved = yield* stateOf(harness, brighter.comment.id);
          assert.strictEqual(resolved.comment.state, "resolved");
          assert.notProperty(resolved.comment, "leftOpen");
        }),
      ),
  );

  it.effect("should refuse it in plan mode, in another chat, and for what resolve refuses", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const draft = yield* harness.comment(30, "not sent yet");
        const comment = yield* harness.comment(120, "make this brighter");
        const done = yield* harness.comment(150, "fix me");
        yield* harness.send([comment, done]);
        yield* harness.call("video_comment_resolve", { commentId: done.comment.id, note: "Done" });
        const leave = (commentId: string, note = "Can't do colour yet") =>
          harness.call("video_comment_resolve", { commentId, note, open: true });
        const unchanged = () =>
          stateOf(harness, comment.comment.id).pipe(
            Effect.map((view) => {
              assert.strictEqual(view.comment.state, "sent");
              assert.notProperty(view.comment, "leftOpen");
            }),
          );

        harness.chat.interactionMode = "plan";
        const planned = yield* leave(comment.comment.id);
        assert.isTrue(planned.isError);
        assert.include(textOf(planned), "plan mode");
        assert.include(textOf(planned), "leave a comment open");
        yield* unchanged();
        harness.chat.interactionMode = "default";

        for (const [id, note, reason] of [
          [draft.comment.id, "Can't do it", "has not sent this comment"],
          [done.comment.id, "Can't do it", "already resolved"],
          ["no-such-comment", "Can't do it", "There is no comment no-such-comment"],
          [comment.comment.id, "  ", "why you could not fix it"],
          [comment.comment.id, "x".repeat(201), "200 characters"],
        ] as const) {
          const refused = yield* leave(id, note);
          assert.isTrue(refused.isError, `${id}: ${note}`);
          assert.include(textOf(refused), reason);
        }
        yield* unchanged();
        assert.strictEqual((yield* stateOf(harness, draft.comment.id)).comment.state, "open");

        // A chat the comment was never sent in cannot leave it open either.
        harness.inOtherChat();
        const elsewhere = yield* leave(comment.comment.id);
        assert.isTrue(elsewhere.isError);
        assert.include(textOf(elsewhere), "has not sent this comment");
        yield* unchanged();
      }),
    ),
  );
});

describe("video_comment_picture", () => {
  it.effect("returns the saved picture as image content, like video_frame's", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const comment = yield* harness.comment(120, "what is this in the corner?");
        yield* harness.send([comment]);
        harness.chat.interactionMode = "plan";

        const result = yield* harness.call("video_comment_picture", {
          commentId: comment.comment.id,
        });
        assert.isNotTrue(result.isError);
        assert.deepEqual(result.structuredContent, {
          commentId: comment.comment.id,
          marks: "drawn on the picture: box at x 0.10-0.40, y 0.20-0.60",
          screenshot: { mimeType: "image/png", width: 48, height: 27 },
        });
        // The shape `registerImageTool` gives every picture tool: text, then the image itself.
        assert.deepEqual(
          result.content.map((entry) => entry.type),
          ["text", "image"],
        );
        const image = result.content[1]!;
        assert.isTrue(image.type === "image" && image.mimeType === "image/png");
        assert.deepEqual(
          Buffer.from(image.type === "image" ? image.data : new Uint8Array()),
          STILL,
        );
        assert.strictEqual(harness.chat.frameCalls, 0);
      }),
    ),
  );

  it.effect(
    "draws the frame once when no sound picture was saved, and says the marks are not on it",
    () =>
      withProject((harness) =>
        Effect.gen(function* () {
          const bare = yield* harness.comment(120, "no picture was saved", false);
          const damaged = yield* harness.comment(150, "its picture is damaged");
          yield* harness.send([bare, damaged]);
          // A PNG signature over other bytes: the store accepts it, a provider would not.
          NodeFS.writeFileSync(
            NodePath.join(harness.root, damaged.comment.stillPath!),
            Buffer.concat([STILL.subarray(0, 8), Buffer.from("not a picture at all, just text")]),
          );

          for (const view of [bare, damaged]) {
            const result = yield* harness.call("video_comment_picture", {
              commentId: view.comment.id,
            });
            assert.isNotTrue(result.isError);
            assert.deepInclude(result.structuredContent, {
              marks:
                "not drawn on this picture (it is the frame as the edit shows it now): box at x 0.10-0.40, y 0.20-0.60",
              screenshot: { mimeType: "image/png", width: 32, height: 18 },
            });
            const image = result.content[1]!;
            assert.deepEqual(
              Buffer.from(image.type === "image" ? image.data : new Uint8Array()),
              DRAWN,
            );
          }
          assert.strictEqual(harness.chat.frameCalls, 2);
        }),
      ),
  );

  it.effect("fails plainly, after one attempt, when the frame cannot be drawn or was cut", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const slow = yield* harness.comment(120, "far into a long clip", false);
        const gone = yield* harness.comment(250, "this moment goes", false);
        const draft = yield* harness.comment(60, "not sent yet");
        yield* harness.send([slow, gone]);
        yield* harness.cutTo(200);
        harness.chat.frame = "ffmpeg took too long";

        const failed = yield* harness.call("video_comment_picture", {
          commentId: slow.comment.id,
        });
        assert.isTrue(failed.isError);
        assert.include(textOf(failed), "could not be drawn (ffmpeg took too long)");
        assert.include(textOf(failed), "Do not try again");
        assert.strictEqual(harness.chat.frameCalls, 1);

        const cut = yield* harness.call("video_comment_picture", { commentId: gone.comment.id });
        assert.isTrue(cut.isError);
        assert.include(textOf(cut), "no longer in the edit");
        assert.strictEqual(harness.chat.frameCalls, 1);

        const unsent = yield* harness.call("video_comment_picture", {
          commentId: draft.comment.id,
        });
        assert.isTrue(unsent.isError);
        assert.include(textOf(unsent), "has not sent this comment");
      }),
    ),
  );
});

describe("video_comment_picture and a picture the user removed", () => {
  it.effect("is not shown for that message, and is shown again once sent with it", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const { projectId } = harness.chat;
        const removed = yield* harness.comment(120, "the user took the picture out");
        const leftOut = yield* harness.comment(150, "past the tenth, no room for it");
        yield* harness.send([removed], { picturesRemoved: true });
        // Left out for room: the record says only `stillLeftOut`.
        yield* harness.send([leftOut], { run: run(2) });
        const pictureOf = (view: CommentView) =>
          harness.call("video_comment_picture", { commentId: view.comment.id });

        const refused = yield* pictureOf(removed);
        assert.isTrue(refused.isError);
        assert.include(textOf(refused), "took this comment's picture out of their message");
        assert.deepEqual(
          refused.content.map((entry) => entry.type),
          ["text"],
        );
        // No frame is drawn in its place either.
        assert.strictEqual(harness.chat.frameCalls, 0);
        assert.isNotTrue((yield* pictureOf(leftOut)).isError);
        // The comment itself is still listed and can be resolved.
        assert.include(textOf(yield* harness.call("video_comments")), removed.comment.id);

        // Reopened and sent again with its picture: that message's delivery decides.
        yield* harness.call("video_comment_resolve", {
          commentId: removed.comment.id,
          note: "Done",
        });
        yield* TestClock.adjust("1 minute");
        yield* harness.comments.reopen(projectId, removed.comment.id);
        yield* TestClock.adjust("1 minute");
        yield* harness.send([removed], { run: run(3) });
        assert.isNotTrue((yield* pictureOf(removed)).isError);
      }),
    ),
  );

  // S7V-120 case A: with nothing to read, the removal can't be checked, so no picture is served.
  it.effect("should refuse a removed picture when the chat's messages cannot be read", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const removed = yield* harness.comment(120, "the user took the picture out");
        const kept = yield* harness.comment(150, "sent with its picture");
        const bare = yield* harness.comment(180, "no picture was saved", false);
        const both = yield* harness.comment(210, "sent in both chats");
        yield* harness.send([removed], { picturesRemoved: true });
        yield* harness.send([kept, bare], { run: run(2) });
        // The store's one mark names the other chat; only this chat's own message shows it.
        harness.inOtherChat();
        yield* harness.send([both]);
        harness.inFirstChat();
        yield* harness.send([both], { marked: false, run: run(3) });
        const pictureOf = (view: CommentView) =>
          harness.call("video_comment_picture", { commentId: view.comment.id });

        harness.chat.recordsFail = true;
        for (const view of [removed, kept, bare]) {
          const refused = yield* pictureOf(view);
          assert.isTrue(refused.isError, view.comment.note);
          assert.include(textOf(refused), "can't check this comment's message now");
          assert.include(textOf(refused), "Go on from its note");
          assert.deepEqual(
            refused.content.map((entry) => entry.type),
            ["text"],
          );
        }
        // Without its message, a comment marked for another chat can't be told from an unsent one.
        for (const tool of ["video_comment_picture", "video_comment_resolve"]) {
          const unsure = yield* harness.call(tool, { commentId: both.comment.id, note: "Done" });
          assert.isTrue(unsure.isError, tool);
          assert.include(textOf(unsure), "can't tell whether the user sent you this comment");
          assert.notInclude(textOf(unsure), "has not sent");
        }
        assert.strictEqual(harness.chat.frameCalls, 0);
        assert.strictEqual((yield* stateOf(harness, both.comment.id)).comment.state, "sent");
        // Listing keeps its fallback: the store's sent mark names this chat.
        assert.sameMembers(
          listed(yield* harness.call("video_comments")).map(({ id }) => id),
          [removed.comment.id, kept.comment.id, bare.comment.id],
        );

        // Once the messages can be read again, each comment's own message decides.
        harness.chat.recordsFail = false;
        assert.include(
          textOf(yield* pictureOf(removed)),
          "took this comment's picture out of their message",
        );
        assert.isNotTrue((yield* pictureOf(kept)).isError);
        assert.isNotTrue((yield* pictureOf(bare)).isError);
        assert.isNotTrue((yield* pictureOf(both)).isError);
        assert.strictEqual(harness.chat.frameCalls, 1);
      }),
    ),
  );

  /**
   * S7V-120 case B: the removal rides in a queued message; the creator dismisses and reopens the
   * comment before the turn starts, so that message is older than the reopen, and the turn's sent
   * mark lands after it. `markedIn` names another message for the mark; `whileOpen` runs between
   * the reopen and the turn's start.
   */
  const queuedRemovalThenReopen = (
    harness: Harness,
    view: CommentView,
    options: { readonly markedIn?: MessageId; readonly whileOpen?: Effect.Effect<void> } = {},
  ) =>
    Effect.gen(function* () {
      const { projectId } = harness.chat;
      const messageId = yield* harness.send([view], {
        picturesRemoved: true,
        marked: false,
        run: run(2),
        status: "queued",
      });
      yield* TestClock.adjust("1 minute");
      yield* harness.comments.dismiss(projectId, view.comment.id);
      yield* harness.comments.reopen(projectId, view.comment.id);
      if (options.whileOpen !== undefined) yield* options.whileOpen;
      yield* TestClock.adjust("1 minute");
      // The queued turn starts, and the provider takes the message as it was queued.
      const startedAt = yield* DateTime.now;
      harness.chat.runs = harness.chat.runs.map((entry) =>
        entry.id === run(2) ? { ...entry, status: "running", startedAt } : entry,
      );
      yield* harness.comments.markSent(projectId, [view.comment.id], {
        threadId,
        messageId: options.markedIn ?? messageId,
      });
    });

  it.effect("should keep a removal through dismiss and reopen of a queued comment", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const removed = yield* harness.comment(120, "the user took the picture out");
        yield* queuedRemovalThenReopen(harness, removed);
        const { comment } = yield* stateOf(harness, removed.comment.id);
        assert.strictEqual(comment.state, "sent");
        assert.isAbove(comment.sent!.at, comment.reopenedAt!);

        // The mark is newer than the reopen, but its message is older: it doesn't count.
        const refused = yield* harness.call("video_comment_picture", {
          commentId: removed.comment.id,
        });
        assert.isTrue(refused.isError);
        assert.include(textOf(refused), "has not sent this comment");
        assert.deepEqual(
          refused.content.map((entry) => entry.type),
          ["text"],
        );
        assert.strictEqual(harness.chat.frameCalls, 0);
        assert.deepEqual(listed(yield* harness.call("video_comments", { all: true })), []);

        // A mark whose message the chat's records don't hold falls back on its own time; the
        // removal still holds, read from the newest message that carried the comment.
        const lost = yield* harness.comment(150, "its mark names a message not in the records");
        yield* queuedRemovalThenReopen(harness, lost, {
          markedIn: MessageId.make("message-not-in-the-records"),
        });
        const removedToo = yield* harness.call("video_comment_picture", {
          commentId: lost.comment.id,
        });
        assert.isTrue(removedToo.isError);
        assert.include(textOf(removedToo), "took this comment's picture out of their message");
        assert.strictEqual(harness.chat.frameCalls, 0);
      }),
    ),
  );

  it.effect("should read the removed flag from the latest delivered record", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const comment = yield* harness.comment(120, "sent three times");
        const pictureOf = () =>
          harness.call("video_comment_picture", { commentId: comment.comment.id });
        // The newest message is older than the reopen and removed the picture: it still counts.
        yield* queuedRemovalThenReopen(harness, comment, {
          markedIn: MessageId.make("message-not-in-the-records"),
        });
        assert.include(
          textOf(yield* pictureOf()),
          "took this comment's picture out of their message",
        );

        // A later message of this chat that carried the picture decides next, then a later one
        // that took it out again.
        yield* TestClock.adjust("1 minute");
        yield* harness.send([comment], { run: run(3), marked: false });
        assert.isNotTrue((yield* pictureOf()).isError);
        yield* TestClock.adjust("1 minute");
        yield* harness.send([comment], { run: run(4), marked: false, picturesRemoved: true });
        assert.include(
          textOf(yield* pictureOf()),
          "took this comment's picture out of their message",
        );
        assert.strictEqual(harness.chat.frameCalls, 0);
      }),
    ),
  );

  it.effect("should serve the picture again after a reopen and a send that keeps it", () =>
    withProject((harness) =>
      Effect.gen(function* () {
        const { projectId } = harness.chat;
        const comment = yield* harness.comment(120, "the user changed their mind");
        yield* queuedRemovalThenReopen(harness, comment);
        assert.isTrue(
          (yield* harness.call("video_comment_picture", { commentId: comment.comment.id })).isError,
        );

        yield* TestClock.adjust("1 minute");
        yield* harness.comments.dismiss(projectId, comment.comment.id);
        yield* harness.comments.reopen(projectId, comment.comment.id);
        yield* TestClock.adjust("1 minute");
        yield* harness.send([comment], { run: run(3) });
        const served = yield* harness.call("video_comment_picture", {
          commentId: comment.comment.id,
        });
        assert.isNotTrue(served.isError);
        assert.deepEqual(
          served.content.map((entry) => entry.type),
          ["text", "image"],
        );
      }),
    ),
  );

  // S7V-120 review: the queued message carried the old note, so the new one is not the agent's.
  it.effect(
    "should not list a note changed after a reopen when an older queued message starts",
    () =>
      withProject((harness) =>
        Effect.gen(function* () {
          const { projectId } = harness.chat;
          const comment = yield* harness.comment(120, "the note the message carried");
          yield* queuedRemovalThenReopen(harness, comment, {
            whileOpen: harness.comments
              .update(projectId, comment.comment.id, { note: "a new private note" })
              .pipe(Effect.asVoid, Effect.orDie),
          });
          assert.strictEqual((yield* stateOf(harness, comment.comment.id)).comment.state, "sent");

          const all = yield* harness.call("video_comments", { all: true });
          assert.deepEqual(listed(all), []);
          assert.notInclude(textOf(all), "a new private note");
          const resolved = yield* harness.call("video_comment_resolve", {
            commentId: comment.comment.id,
            note: "Done",
          });
          assert.isTrue(resolved.isError);
          assert.include(textOf(resolved), "has not sent this comment");

          // Sent again, with the new note: now it is the agent's.
          yield* TestClock.adjust("1 minute");
          yield* harness.send([comment], { run: run(3), marked: false });
          assert.include(textOf(yield* harness.call("video_comments")), "a new private note");
        }),
      ),
  );
});

describe("soundPngSize", () => {
  it("accepts a whole PNG and refuses a cut, altered or oversized one", () => {
    assert.deepEqual(soundPngSize(STILL), { width: 48, height: 27 });
    assert.isNull(soundPngSize(STILL.subarray(0, STILL.length - 5)));
    const flipped = Buffer.from(STILL);
    flipped[40] = flipped[40]! ^ 0xff;
    assert.isNull(soundPngSize(flipped));
    assert.isNull(soundPngSize(Buffer.concat([STILL, Buffer.from("extra")])));
    assert.isNull(soundPngSize(pngOf(4097, 1)));
    assert.isNull(soundPngSize(Buffer.from("plain text, not a picture, long enough to be read")));
    // The header says 27 rows; these pixels are 26.
    const short = pngOf(48, 26);
    const lying = Buffer.from(short);
    lying.writeUInt32BE(27, 20);
    lying.writeUInt32BE(NodeZlib.crc32(lying.subarray(12, 29)), 29);
    assert.isNull(soundPngSize(lying));
  });
});
