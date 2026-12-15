// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-084: which comments a delivered message carries, and marking them sent in a real store. */
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type ComposerContextRecord,
  MessageId,
  ProjectId,
  ThreadId,
  type VideoCommentContextRecord,
} from "@t3tools/contracts";
import type { ProviderAdapterV2SessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as CommentService from "./CommentService.ts";
import * as SentComments from "./SentComments.ts";
import * as SentCommentsReactor from "./SentCommentsReactor.ts";

const threadId = ThreadId.make("thread-a");
const anyProject = ProjectId.make("project-1");

const commentRecord = (commentId: string, projectId = anyProject): VideoCommentContextRecord => ({
  version: 1,
  kind: "video-comment",
  contextId: toKindScopedComposerContextId("video-comment", commentId),
  label: "0:04 cut this",
  projectId,
  commentId,
  timecode: "0:04.0",
  timelineFrame: 120,
  fps: { num: 30, den: 1 },
  note: "cut this",
  marks: [],
});

const tag = (record: ComposerContextRecord) => formatComposerContextReference(record);

const message = (
  id: string,
  records: ReadonlyArray<ComposerContextRecord>,
  text = `fix these ${records.map(tag).join(" ")}`,
  projectId = anyProject,
): SentComments.DeliveredMessage => ({
  projectId,
  threadId,
  messageId: MessageId.make(id),
  text,
  records,
});

describe("commentIdsOf", () => {
  it("names each comment the text still tags, once", () => {
    const first = commentRecord("c-1");
    const second = commentRecord("c-2");
    const skill: ComposerContextRecord = {
      version: 1,
      kind: "skill",
      contextId: toKindScopedComposerContextId("skill", "fix-comments"),
      label: "$fix-comments",
      name: "fix-comments",
    };
    assert.deepEqual(
      SentComments.commentIdsOf(
        message("m", [first, second, skill], `go ${tag(first)} and again ${tag(first)}`),
      ),
      ["c-1"],
    );
    assert.deepEqual(SentComments.commentIdsOf(message("m", [first, second])), ["c-1", "c-2"]);
    assert.deepEqual(SentComments.commentIdsOf(message("m", [skill])), []);
  });

  it("ignores a record that only looks like a comment", () => {
    const unknown = {
      ...commentRecord("c-1"),
      payload: {},
      commentId: "../../etc/passwd",
    } as unknown as ComposerContextRecord;
    assert.deepEqual(SentComments.commentIdsOf(message("m", [unknown])), []);
  });
});

describe("reportingAcceptedTurn", () => {
  const session = (startTurn: ProviderAdapterV2SessionRuntime["startTurn"]) =>
    ({ startTurn, steerTurn: () => Effect.void }) as unknown as ProviderAdapterV2SessionRuntime;
  const recorder = () => {
    const seen: string[] = [];
    const service = Option.some<SentComments.SentComments["Service"]>({
      delivered: (delivered) => Effect.sync(() => void seen.push(delivered.messageId)),
      take: Effect.never,
    });
    return { seen, service };
  };

  it.effect("reports after the provider accepted the turn, and never for a refused one", () =>
    Effect.gen(function* () {
      const { seen, service } = recorder();
      const withComments = message("m-1", [commentRecord("c-1")]);
      const accepted = SentComments.reportingAcceptedTurn(
        session(() => Effect.void),
        service,
        withComments,
      );
      yield* accepted.startTurn({} as never);
      assert.deepEqual(seen, ["m-1"]);

      const refused = SentComments.reportingAcceptedTurn(
        session(() => Effect.fail("refused" as never)),
        service,
        message("m-2", [commentRecord("c-2")]),
      );
      yield* refused.startTurn({} as never).pipe(Effect.flip);
      assert.deepEqual(seen, ["m-1"]);
    }),
  );

  it("leaves the session as it is with no comments or no service", () => {
    const { service } = recorder();
    const plain = session(() => Effect.void);
    assert.strictEqual(SentComments.reportingAcceptedTurn(plain, service, message("m", [])), plain);
    assert.strictEqual(
      SentComments.reportingAcceptedTurn(
        plain,
        Option.none(),
        message("m", [commentRecord("c-1")]),
      ),
      plain,
    );
  });
});

describe("SentCommentsReactor", () => {
  const media = {
    id: "cam",
    kind: "video",
    path: "assets/cam.mp4",
    fingerprint: { sha256: "ab".repeat(32), size: 4096 },
    probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
  } as const;

  /** A project whose edit plays 300 frames, with the store and the reactor over it. */
  const withProject = <A, E>(
    body: (project: {
      readonly projectId: ProjectId;
      readonly comment: (frame: number, note: string) => Effect.Effect<string>;
      readonly stateOf: (commentId: string) => Effect.Effect<unknown>;
      readonly comments: CommentService.CommentService["Service"];
    }) => Effect.Effect<A, E, SentComments.SentComments | CommentService.CommentService>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-sent-comments-" });
      return yield* Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const created = yield* folders.createNamedProject({ name: "Sent comments test" });
        const edits = yield* EditDocumentService.EditDocumentService;
        const comments = yield* CommentService.CommentService;
        const initial = yield* edits.read(created.projectId);
        yield* edits.apply(
          created.projectId,
          [
            { _tag: "putMedia", media },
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
        return yield* body({
          projectId: created.projectId,
          comments,
          comment: (timelineFrame, note) =>
            edits.read(created.projectId).pipe(
              Effect.flatMap((snapshot) =>
                comments.create(created.projectId, {
                  timelineFrame,
                  baseRevision: snapshot.revision,
                  note,
                }),
              ),
              Effect.map((view) => view.comment.id),
              Effect.orDie,
            ),
          stateOf: (commentId) =>
            comments.list(created.projectId).pipe(
              Effect.map((snapshot) => {
                const found = snapshot.comments.find((view) => view.comment.id === commentId);
                return [found?.comment.state, found?.comment.sent?.messageId];
              }),
              Effect.orDie,
            ),
        });
      }).pipe(
        // Wired as `server.ts` wires it: the side that reports (here the test, there the
        // orchestration) and the reactor are each given `SentComments.layer` on their own, and
        // must still share one queue. A second queue would leave every comment below `open`.
        Effect.provide(
          Layer.mergeAll(SentComments.layer, SentCommentsReactor.layerWithStore).pipe(
            Layer.provideMerge(layerEditTest(baseDir)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

  it.live("marks a delivered message's comments sent; a second send changes nothing", () =>
    withProject(({ projectId, comment, stateOf, comments }) =>
      Effect.gen(function* () {
        const sent = yield* SentComments.SentComments;
        const first = yield* comment(120, "cut this");
        const second = yield* comment(30, "too loud");
        const untagged = yield* comment(60, "not in the message");
        const records = [first, second].map((id) => commentRecord(id, projectId));
        // The reactor writes on its own fiber; the store's own stream says when it has. A wiring
        // that never writes fails here in seconds, not at the runner's two-minute limit (S7V-125).
        const until = (commentId: string, state: string) =>
          comments.subscribe(projectId).pipe(
            Stream.map((snapshot) => snapshot.comments.find((v) => v.comment.id === commentId)),
            Stream.filter((found) => found?.comment.state === state),
            Stream.take(1),
            Stream.runDrain,
            Effect.orDie,
            Effect.timeoutOrElse({
              duration: "10 seconds",
              orElse: () =>
                Effect.flatMap(stateOf(commentId), (now) =>
                  Effect.die(
                    `comment ${commentId} never became "${state}" within 10 s; it is ${JSON.stringify(now)}`,
                  ),
                ),
            }),
            Effect.andThen(stateOf(commentId)),
          );

        yield* sent.delivered(message("message-1", records, undefined, projectId));
        assert.deepEqual(yield* until(first, "sent"), ["sent", "message-1"]);
        assert.deepEqual(yield* until(second, "sent"), ["sent", "message-1"]);
        assert.deepEqual(yield* stateOf(untagged), ["open", undefined]);

        // The same comments in a later message: already sent, so nothing changes.
        yield* sent.delivered(message("message-2", records, undefined, projectId));
        // A comment that is gone, and a project that is: logged, and the reactor goes on.
        yield* sent.delivered(
          message("message-3", [commentRecord("gone-comment", projectId)], undefined, projectId),
        );
        yield* sent.delivered(message("message-4", [commentRecord("c-9")]));
        const third = yield* comment(90, "a later comment");
        yield* sent.delivered(
          message("message-5", [commentRecord(third, projectId)], undefined, projectId),
        );
        assert.deepEqual(yield* until(third, "sent"), ["sent", "message-5"]);
        assert.deepEqual(yield* stateOf(first), ["sent", "message-1"]);
        assert.deepEqual(yield* stateOf(second), ["sent", "message-1"]);
      }),
    ),
  );
});
