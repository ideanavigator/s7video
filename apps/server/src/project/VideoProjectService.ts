// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The editor's video projects (S7V-149): one summary per project for the Projects page, read from
 * each project's folder in one pass (no picture is drawn here); each project's poster, drawn once
 * per change and served from `.s7cache/posters/`; its description; and New video project.
 */
import {
  type EditVersion,
  LibraryId,
  type ProjectId,
  VideoProjectError,
  type VideoProjectCreateInput,
  type VideoProjectCreateResult,
  type VideoProjectPoster,
  type VideoProjectSummary,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { issueProjectPosterUrl } from "../assets/AssetAccess.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { COMMENTS_DIR, readVideoProjectFile } from "../edit/EditProjectLayout.ts";
import * as EditFrameService from "../export/EditFrameService.ts";
import * as LibraryService from "../library/LibraryService.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";

/** Projects read at once; each read is a few small files. */
const SUMMARY_CONCURRENCY = 8;

const decodeCommentStates = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ comments: Schema.Array(Schema.Struct({ state: Schema.String })) }),
  ),
);
const isLibraryId = Schema.is(LibraryId);

const fail = (reason: VideoProjectError["reason"], explanation: string) =>
  new VideoProjectError({ reason, explanation });

export class VideoProjectService extends Context.Service<
  VideoProjectService,
  {
    /** Every active video project's summary; other projects are left out. */
    readonly summaries: Effect.Effect<ReadonlyArray<VideoProjectSummary>, VideoProjectError>;
    readonly summary: (
      projectId: ProjectId,
    ) => Effect.Effect<VideoProjectSummary, VideoProjectError>;
    /** The poster's URL, or null while the edit shows no picture or the frame can't be drawn. */
    readonly poster: (projectId: ProjectId) => Effect.Effect<VideoProjectPoster, VideoProjectError>;
    /**
     * Makes a named video project and links the chosen library. A library that can't be linked
     * leaves the project made, with no library (`libraryId: null`).
     */
    readonly create: (
      input: VideoProjectCreateInput,
    ) => Effect.Effect<VideoProjectCreateResult, VideoProjectError>;
    readonly setDescription: (
      projectId: ProjectId,
      description: string,
    ) => Effect.Effect<VideoProjectSummary, VideoProjectError>;
  }
>()("t3/project/VideoProjectService") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const edits = yield* EditDocumentService.EditDocumentService;
  const frames = yield* EditFrameService.EditFrameService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const libraries = yield* LibraryService.LibraryService;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const readProjectFile = readVideoProjectFile(fileSystem);
  // New video project's "Show in Finder" opens this folder before any project is made in it.
  // Making a project creates it too and reports a failure there, so one here is only logged.
  yield* fileSystem
    .makeDirectory(folders.namedProjectsRoot, { recursive: true })
    .pipe(Effect.ignore({ log: true }));

  const openComments = (root: string) =>
    fileSystem.readFileString(path.join(root, COMMENTS_DIR, "comments.json")).pipe(
      Effect.map((text) =>
        Option.match(decodeCommentStates(text), {
          onNone: () => 0,
          // The Editor's "waiting": open, or sent to the assistant and not yet resolved.
          onSome: (file) =>
            file.comments.filter((comment) => comment.state === "open" || comment.state === "sent")
              .length,
        }),
      ),
      Effect.orElseSucceed(() => 0),
    );

  /** The summary of the project at `root`, or none when it is not a video project. */
  const summaryAt = Effect.fnUntraced(function* (projectId: ProjectId, root: string) {
    const file = yield* readProjectFile(root);
    if (Option.isNone(file)) return Option.none<VideoProjectSummary>();
    const edit = yield* edits.read(projectId).pipe(Effect.option);
    const versions = yield* edits
      .versions(projectId)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<EditVersion> => []));
    const document = Option.getOrUndefined(edit)?.document;
    const endFrame =
      document === undefined
        ? 0
        : Math.max(
            0,
            ...document.tracks.flatMap((track) =>
              track.items.map((item) => item.start + item.duration),
            ),
          );
    const durationMs =
      document === undefined
        ? 0
        : Math.round((endFrame * document.fps.den * 1000) / document.fps.num);
    const current = versions.find((version) => version.current) ?? versions[0];
    const libraryId = (file.value.libraryIds ?? []).find(isLibraryId) ?? null;
    const description = file.value.description;
    return Option.some<VideoProjectSummary>({
      projectId,
      durationMs,
      hasPicture: document !== undefined && EditFrameService.posterFrameOf(document) !== null,
      versionCount: versions.length,
      ...(current === undefined ? {} : { currentVersion: current.n, currentVersionAt: current.at }),
      openComments: yield* openComments(root),
      libraryId,
      ...(description === undefined || description.length === 0 ? {} : { description }),
    });
  });

  const rootOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(() => fail("unreadable", "The project could not be read.")));
    if (Option.isNone(project)) {
      return yield* fail("not-found", "That project no longer exists.");
    }
    return project.value.workspaceRoot;
  });

  const summaries: VideoProjectService["Service"]["summaries"] = Effect.gen(function* () {
    const shells = yield* projects
      .listShells()
      .pipe(Effect.mapError(() => fail("unreadable", "The projects could not be read.")));
    const found = yield* Effect.forEach(
      shells.filter((shell) => shell.archivedAt == null),
      (shell) => summaryAt(shell.id, shell.workspaceRoot),
      { concurrency: SUMMARY_CONCURRENCY },
    );
    return found.flatMap((summary) => (Option.isSome(summary) ? [summary.value] : []));
  }).pipe(Effect.withSpan("VideoProjectService.summaries"));

  const summary: VideoProjectService["Service"]["summary"] = Effect.fn(
    "VideoProjectService.summary",
  )(function* (projectId) {
    const found = yield* summaryAt(projectId, yield* rootOf(projectId));
    if (Option.isNone(found)) {
      return yield* fail("not-a-video-project", "This project has no video edit.");
    }
    return found.value;
  });

  const poster: VideoProjectService["Service"]["poster"] = Effect.fn("VideoProjectService.poster")(
    function* (projectId) {
      yield* rootOf(projectId);
      // A frame that can't be drawn (no edit, a missing clip, the engine down) shows the colour.
      const file = yield* frames.poster(projectId).pipe(Effect.orElseSucceed(Option.none<string>));
      if (Option.isNone(file)) return { url: null };
      const url = yield* issueProjectPosterUrl(projectId, path.basename(file.value)).pipe(
        Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
        Effect.orElseSucceed(() => null),
      );
      return { url };
    },
  );

  const create: VideoProjectService["Service"]["create"] = Effect.fn("VideoProjectService.create")(
    function* (input) {
      const created = yield* folders
        .createNamedProject({ name: input.name })
        .pipe(
          Effect.mapError(() =>
            fail("create-failed", "The project could not be made. Nothing was saved."),
          ),
        );
      const wanted = input.libraryId ?? null;
      if (wanted === null) return { projectId: created.projectId, libraryId: null };
      const linked = yield* libraries
        .linkProject({ projectId: created.projectId, libraryId: wanted })
        .pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.logWarning("New video project: the library was not linked.", {
              projectId: created.projectId,
              reason: error.reason,
            }).pipe(Effect.as(false)),
          ),
        );
      return { projectId: created.projectId, libraryId: linked ? wanted : null };
    },
  );

  const setDescription: VideoProjectService["Service"]["setDescription"] = Effect.fn(
    "VideoProjectService.setDescription",
  )(function* (projectId, description) {
    yield* rootOf(projectId);
    yield* edits
      .setDescription(projectId, description.trim())
      .pipe(Effect.mapError(() => fail("write-failed", "The description could not be saved.")));
    return yield* summary(projectId);
  });

  return VideoProjectService.of({ summaries, summary, poster, create, setDescription });
});

export const layer = Layer.effect(VideoProjectService, make);
