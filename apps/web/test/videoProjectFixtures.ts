// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Video projects, libraries and media for the Projects page tests (S7V-149): three video projects
// (one with open comments, one with no library), a code project, and two libraries, answered by
// the in-process environment as the server would.
import {
  type LibraryId,
  type LibrarySummary,
  type MediaAsset,
  type MediaLibrarySnapshot,
  type OrchestrationProjectShell,
  ProjectId,
  type VideoProjectSummary,
  WS_METHODS,
  type CommentsSnapshot,
  type EditSnapshot,
  type EditVersion,
  emptyEditDocument,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import {
  fakeProject,
  threadWithHistory,
  type FakeRpcHandlers,
  type FakeThread,
} from "./fakeEnvironment";

export const SPRING = fakeProject("project-spring", "Spring launch film", {
  pinnedAt: "2026-12-01T09:00:00.000Z",
  colour: 1,
});
export const FOUNDER = fakeProject("project-founder", "Founder interview", { colour: 2 });
export const TEASER = fakeProject("project-teaser", "Product teaser", { colour: 3 });
/** A code project: no `project.json` of a video project, so no summary and no card. */
export const WEBSITE = fakeProject("project-website", "Website", { colour: 4 });
export const VIDEO_PROJECTS: ReadonlyArray<OrchestrationProjectShell> = [SPRING, FOUNDER, TEASER];

export const ACME = "acme-studio" as LibraryId;
export const NORTHWIND = "northwind-client" as LibraryId;

export const LIBRARIES: ReadonlyArray<LibrarySummary> = [
  {
    id: ACME,
    name: "Acme Studio",
    colour: "#E4572E",
    createdAt: "2026-12-01T09:00:00.000Z",
    itemCount: 9,
    missingCount: 0,
    linkedProjects: [SPRING.id, FOUNDER.id],
    holds: { brand: 4, templates: 5, music: 0, sounds: 0 },
  },
  {
    id: NORTHWIND,
    name: "Northwind client",
    colour: "#3F51B5",
    createdAt: "2026-12-02T09:00:00.000Z",
    itemCount: 1,
    missingCount: 0,
    linkedProjects: [],
    holds: { brand: 1, templates: 0, music: 0, sounds: 0 },
  },
];

const at = (iso: string) => Date.parse(iso);

export const SUMMARIES: ReadonlyArray<VideoProjectSummary> = [
  {
    projectId: SPRING.id,
    durationMs: 124_000,
    hasPicture: false,
    versionCount: 14,
    currentVersion: 14,
    currentVersionAt: at("2026-12-15T11:00:00.000Z"),
    openComments: 3,
    libraryId: ACME,
    description: "Brand film for the spring launch",
  },
  {
    projectId: FOUNDER.id,
    durationMs: 391_000,
    hasPicture: false,
    versionCount: 6,
    currentVersion: 6,
    currentVersionAt: at("2026-12-16T09:00:00.000Z"),
    openComments: 0,
    libraryId: NORTHWIND,
  },
  {
    projectId: TEASER.id,
    durationMs: 30_000,
    hasPicture: false,
    versionCount: 3,
    currentVersion: 3,
    currentVersionAt: at("2026-12-01T09:00:00.000Z"),
    openComments: 0,
    libraryId: null,
  },
];

function chat(id: string, title: string, projectId: ProjectId, latest: string): FakeThread {
  return { ...threadWithHistory(id, 1), title, projectId, latestUserMessageAt: latest };
}

export const CHATS: ReadonlyArray<FakeThread> = [
  chat("chat-silences", "Remove the silences", SPRING.id, "2026-12-14T10:00:00.000Z"),
  chat("chat-notes", "Client notes on v12", SPRING.id, "2026-12-15T10:00:00.000Z"),
  chat("chat-captions", "Captions in brand font", FOUNDER.id, "2026-12-10T10:00:00.000Z"),
  chat("chat-site", "Fix the header", WEBSITE.id, "2026-12-17T10:00:00.000Z"),
];

export const VERSIONS: ReadonlyArray<EditVersion> = [
  {
    n: 14,
    revision: 40,
    at: at("2026-12-15T10:30:00.000Z"),
    author: "assistant",
    threadId: ThreadId.make("chat-notes"),
    changes: ["Fixed 3 of 4 notes", "Tightened the intro"],
    current: true,
  },
  {
    n: 2,
    revision: 5,
    at: at("2026-12-14T10:30:00.000Z"),
    author: "assistant",
    threadId: ThreadId.make("chat-silences"),
    changes: ["Removed 41 pauses"],
    current: false,
  },
];

export const SPRING_MEDIA: MediaLibrarySnapshot = {
  projectId: SPRING.id,
  fps: { num: 30, den: 1 },
  importing: [],
  items: ["interview.mov", "b-roll-city.mov", "spring-theme.wav", "logo-sting.mov"].map(
    (label, index) => ({
      id: `media-${index}` as MediaAsset["id"],
      kind: label.endsWith(".wav") ? ("audio" as const) : ("video" as const),
      label,
      storage: "reference" as const,
      location: `/footage/${label}`,
      state: "ready" as const,
      sizeBytes: 1_000_000,
      durationFrames: (index + 1) * 900,
      fps: { num: 30, den: 1 },
      hasVideo: !label.endsWith(".wav"),
      hasAudio: true,
      hasThumbnail: false,
      proxy: { status: "none" as const },
    }),
  ),
};

const editSnapshot = (revision: number, version?: number): EditSnapshot => ({
  revision,
  document: emptyEditDocument({ fps: { num: 30, den: 1 }, canvas: { width: 1920, height: 1080 } }),
  canUndo: revision > 1,
  canRedo: false,
  ...(version === undefined ? {} : { version }),
});

const editStreams = new Map<ProjectId, Queue.Queue<EditSnapshot>>();

/** Sends a newer edit to whatever follows the project's edit, as a cut in a chat would. */
export async function emitEdit(projectId: ProjectId, revision: number, version: number) {
  const queue = editStreams.get(projectId);
  if (queue === undefined) throw new Error(`Nothing follows ${projectId}'s edit.`);
  await Effect.runPromise(Queue.offer(queue, editSnapshot(revision, version)));
}

const commentStreams = new Map<ProjectId, Queue.Queue<CommentsSnapshot>>();

const commentsSnapshot = (revision: number): CommentsSnapshot => ({
  revision,
  editRevision: 1,
  comments: [],
});

/** Sends the comment list again, as the server does after a comment is added or resolved. */
export async function emitComments(projectId: ProjectId, revision: number) {
  const queue = commentStreams.get(projectId);
  if (queue === undefined) throw new Error(`Nothing follows ${projectId}'s comments.`);
  await Effect.runPromise(Queue.offer(queue, commentsSnapshot(revision)));
}

/** The RPCs the Projects page, the project page and the dialog use, answered from fixtures. */
export function videoProjectRpc(
  state: {
    summaries: ReadonlyArray<VideoProjectSummary>;
    libraries: ReadonlyArray<LibrarySummary>;
  },
  extra: FakeRpcHandlers = {},
): FakeRpcHandlers {
  return {
    [WS_METHODS.videoProjectSummaries]: () => Effect.succeed(state.summaries),
    [WS_METHODS.videoProjectPoster]: () => Effect.succeed({ url: null }),
    [WS_METHODS.libraryList]: () => Effect.succeed(state.libraries),
    [WS_METHODS.libraryGet]: (input: { readonly id: LibraryId }) => {
      const library = state.libraries.find((candidate) => candidate.id === input.id)!;
      return Effect.succeed({
        ...library,
        format: 1,
        brand: { colours: [library.colour ?? "#000000", "#1F2933"], fonts: [], logos: [] },
        items: [],
      });
    },
    [WS_METHODS.editVersions]: () => Effect.succeed({ versions: VERSIONS }),
    // Every project here has an edit, so a chat in one opens with the Editor.
    [WS_METHODS.editSubscribe]: (input: { readonly projectId: ProjectId }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<EditSnapshot>();
          yield* Queue.offer(queue, editSnapshot(1));
          editStreams.set(input.projectId, queue);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (editStreams.get(input.projectId) === queue) editStreams.delete(input.projectId);
            }),
          );
          return Stream.fromQueue(queue);
        }),
      ),
    [WS_METHODS.commentsSubscribe]: (input: { readonly projectId: ProjectId }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<CommentsSnapshot>();
          yield* Queue.offer(queue, commentsSnapshot(1));
          commentStreams.set(input.projectId, queue);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (commentStreams.get(input.projectId) === queue) {
                commentStreams.delete(input.projectId);
              }
            }),
          );
          return Stream.fromQueue(queue);
        }),
      ),
    [WS_METHODS.mediaSubscribe]: (input: { readonly projectId: ProjectId }) =>
      Stream.concat(
        Stream.make(
          input.projectId === SPRING.id
            ? SPRING_MEDIA
            : { ...SPRING_MEDIA, projectId: input.projectId, items: [] },
        ),
        Stream.never,
      ),
    ...extra,
  };
}
