// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { assert, describe, it } from "@effect/vitest";
import {
  type ChatAttachment,
  EditUnavailableError,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as MediaLibraryService from "./MediaLibraryService.ts";
import * as SentMediaImport from "./SentMediaImport.ts";

const ATTACHMENTS = "/attachments";
const videoProject = ProjectId.make("video-project");
const codeProject = ProjectId.make("code-project");
const videoThread = ThreadId.make("thread-video");
const codeThread = ThreadId.make("thread-code");
const damagedProject = ProjectId.make("damaged-project");
const damagedThread = ThreadId.make("thread-damaged");
const projectOf = (threadId: ThreadId) =>
  threadId === videoThread
    ? videoProject
    : threadId === damagedThread
      ? damagedProject
      : codeProject;

const file = (id: string, name: string, mimeType: string): ChatAttachment => ({
  type: "file",
  id,
  name,
  mimeType,
  sizeBytes: 1024,
});

const message = (
  threadId: ThreadId,
  attachments: ReadonlyArray<ChatAttachment>,
  role: "user" | "assistant" = "user",
) =>
  ({
    type: "message.updated",
    payload: { id: `message-${attachments[0]?.id ?? "none"}`, threadId, role, attachments },
  }) as unknown as OrchestrationV2DomainEvent;

/** Runs the reactor over sent messages; every import it asks for lands in `imports`. */
const withReactor = <A, E>(
  body: (input: {
    readonly send: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly imports: Array<MediaLibraryService.MediaAttachmentSource>;
    /** Settles once `count` imports were asked for. */
    readonly awaitImports: (count: number) => Effect.Effect<void>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const imports: Array<MediaLibraryService.MediaAttachmentSource> = [];
    const waiters: Array<{ count: number; done: Deferred.Deferred<void> }> = [];
    const layer = SentMediaImport.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
            getThreadShell: (threadId) =>
              Effect.succeed({
                id: threadId,
                projectId: projectOf(threadId),
              } as unknown as OrchestrationV2ThreadShell),
          }),
          Layer.mock(MediaLibraryService.MediaLibraryService)({
            importAttachment: (source) =>
              Effect.gen(function* () {
                imports.push(source);
                for (const waiter of waiters) {
                  if (imports.length >= waiter.count) yield* Deferred.succeed(waiter.done, void 0);
                }
                return { mediaId: `media-${imports.length}` };
              }),
          }),
          Layer.mock(EditDocumentService.EditDocumentService)({
            read: (projectId) =>
              projectId === videoProject
                ? Effect.succeed({} as never)
                : Effect.fail(
                    new EditUnavailableError({
                      projectId,
                      reason: projectId === damagedProject ? "unreadable" : "not-an-edit-project",
                      explanation: "Not readable.",
                    }),
                  ),
          }),
          Layer.succeed(ServerConfig.ServerConfig, {
            attachmentsDir: ATTACHMENTS,
          } as ServerConfig.ServerConfig["Service"]),
        ),
      ),
    );
    return yield* body({
      send: (event) => Queue.offer(events, event).pipe(Effect.asVoid),
      imports,
      awaitImports: (count) =>
        Effect.gen(function* () {
          if (imports.length >= count) return;
          const done = yield* Deferred.make<void>();
          waiters.push({ count, done });
          yield* Deferred.await(done);
        }),
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped);

describe("SentMediaImport", () => {
  it.effect("media attachments import at send in a video project, with no model turn", () =>
    withReactor(({ send, imports, awaitImports }) =>
      Effect.gen(function* () {
        yield* send(
          message(videoThread, [
            file("thread-video-clip", "Interview.mp4", "video/mp4"),
            file("thread-video-notes", "notes.txt", "text/plain"),
            {
              type: "image",
              id: "thread-video-frame",
              name: "frame.png",
              mimeType: "image/png",
              sizeBytes: 10,
            },
          ]),
        );
        yield* awaitImports(1);
        assert.deepEqual(imports, [
          {
            projectId: videoProject,
            attachmentId: "thread-video-clip",
            name: "Interview.mp4",
            sourcePath: `${ATTACHMENTS}/thread-video-clip.mp4`,
          },
        ]);
      }),
    ),
  );

  it.effect("three clips in one message make three imports", () =>
    withReactor(({ send, imports, awaitImports }) =>
      Effect.gen(function* () {
        yield* send(
          message(videoThread, [
            file("thread-video-a", "a.mp4", "video/mp4"),
            file("thread-video-b", "b.mov", "video/quicktime"),
            file("thread-video-c", "voice.wav", "audio/wav"),
          ]),
        );
        yield* awaitImports(3);
        assert.deepEqual(
          imports.map((entry) => entry.attachmentId),
          ["thread-video-a", "thread-video-b", "thread-video-c"],
        );
      }),
    ),
  );

  it.effect("code projects, assistant messages and repeated updates don't import", () =>
    withReactor(({ send, imports, awaitImports }) =>
      Effect.gen(function* () {
        const clip = file("thread-video-once", "once.mp4", "video/mp4");
        yield* send(message(codeThread, [file("thread-code-clip", "code.mp4", "video/mp4")]));
        yield* send(
          message(videoThread, [file("thread-video-reply", "r.mp4", "video/mp4")], "assistant"),
        );
        yield* send(message(videoThread, [clip]));
        yield* send(message(videoThread, [clip]));
        // A video project whose edit can't be read still tries, so the chip says why it failed.
        yield* send(message(damagedThread, [file("thread-damaged-clip", "d.mp4", "video/mp4")]));
        // Events are handled in order, so this one landing means the ones before it were seen.
        yield* send(message(videoThread, [file("thread-video-last", "last.mp4", "video/mp4")]));
        yield* awaitImports(3);
        assert.deepEqual(
          imports.map((entry) => entry.attachmentId),
          ["thread-video-once", "thread-damaged-clip", "thread-video-last"],
        );
      }),
    ),
  );
});
