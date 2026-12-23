// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Thin handlers: resolve the caller's project and media (VideoProjectScope), call one engine or
// edit service method, map its errors. The Editor panel reaches the same services directly.
import {
  type CaptionsError,
  type CommentsError,
  type EditConflict,
  type EditDocument,
  type EditSnapshot,
  type EditUnavailableError,
  type EditVersion,
  type EngineError,
  type TranscriptError,
  type EngineJob,
  type EngineJobId,
  type LibraryError,
  type MediaLibraryError,
  OrchestratorMcpFailure,
  type SoundError,
  type ZoomError,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as AgentComments from "../../../comments/AgentComments.ts";
import { RE_DUCK_REMINDER } from "../../../edit/audioPlacement.ts";
import { editDurationFrames } from "../../../edit/editLength.ts";
import { changedItems, itemEditOps, listItems } from "../../../edit/itemEdits.ts";
import * as AudioTrackService from "../../../edit/AudioTrackService.ts";
import { CANVAS_FOR_RATIO } from "../../../edit/canvasForClip.ts";
import { parseCaptionCustom } from "../../../edit/captionCustom.ts";
import * as CaptionTrackService from "../../../edit/CaptionTrackService.ts";
import * as ClipPlacementService from "../../../edit/ClipPlacementService.ts";
import * as EditDocumentService from "../../../edit/EditDocumentService.ts";
import * as SilenceCutService from "../../../edit/SilenceCutService.ts";
import { parseZoomRange, ZOOM_RANGE_FORMAT } from "../../../edit/zoomOps.ts";
import * as ZoomService from "../../../edit/ZoomService.ts";
import * as EngineService from "../../../engine/EngineService.ts";
import type * as CaptionStillsService from "../../../export/CaptionStillsService.ts";
import * as ExportService from "../../../export/ExportService.ts";
import * as TranscriptService from "../../../transcript/TranscriptService.ts";
import * as LibraryService from "../../../library/LibraryService.ts";
import * as MediaLibraryService from "../../../media/MediaLibraryService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import {
  callerProject,
  resolveMedia,
  resolveSharedFile,
  type VideoProject,
} from "../../VideoProjectScope.ts";
import {
  VideoCommentPictureToolkit,
  VideoFrameToolkit,
  VideoStandardToolkit,
  type VideoToolkit,
} from "./tools.ts";

const DEFAULT_FRAME_WIDTH = 640;
const MAX_FRAME_WIDTH = 1920;
const CANCEL_WAIT = "5 seconds";
export const NO_CAPTIONS_TO_BURN_IN =
  "This video has no captions: the edit has none, and only the edit's captions are burned in. To add them, call video_add_captions, then export again.";
const MAX_JOB_WAIT_SECONDS = 30;
/** How many changed items `video_edit_items` lists back; a cut renumbers every caption after it. */
const CHANGED_ITEMS_MAX = 40;

export const NO_ROOM_TO_COPY =
  "There is not enough free space to copy this file into the project. Ask the user to add it in Media and choose to use the file where it is.";

/** The engine's messages are fixed text that tells the agent what to do next. */
const engineFailure = (error: EngineError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "rpc_error" ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

/** Refusals carry the scope's plain reason (not in this project); the rest the service's message. */
const transcriptFailure = (error: EngineError | TranscriptError) =>
  error._tag === "EngineError"
    ? engineFailure(error)
    : new OrchestratorMcpFailure({
        code: error.reason === "media_refused" ? "invalid_request" : "orchestration_error",
        message: error.message,
      });

/** Plain refusals (no such sound, frame cut, no transcript) are the agent's to fix; the rest is ours. */
const soundFailure = (error: SoundError | EngineError | EditDocumentService.EditApplyError) =>
  error._tag === "EngineError"
    ? engineFailure(error)
    : new OrchestratorMcpFailure({
        code:
          error._tag === "SoundError" ||
          error._tag === "EditConflict" ||
          error._tag === "EditValidationError"
            ? "invalid_request"
            : "orchestration_error",
        message: error._tag === "EditUnavailableError" ? error.explanation : error.message,
      });

/** A plain refusal (no transcript, cut, out of range) or a conflict is the agent's to fix. */
const editRefusal = (error: CaptionsError | ZoomError | EditDocumentService.EditApplyError) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "CaptionsError" ||
      error._tag === "ZoomError" ||
      error._tag === "EditConflict" ||
      error._tag === "EditValidationError"
        ? "invalid_request"
        : "orchestration_error",
    message: error._tag === "EditUnavailableError" ? error.explanation : error.message,
  });

/**
 * The looks for the agent's reply (S7V-099): each name, then its preview on a line of its own (a
 * hard break), so the four line up at any width. The preview is a markdown image of its real path,
 * which the chat draws through its own signed URL (Claude and Codex threads alike). A path that
 * would break the markdown is left out; the look is still named.
 */
const looksMessage = (looks: ReadonlyArray<CaptionStillsService.CaptionLookPreview>) =>
  [
    "Nothing changed. Put the lines between the rules in your reply exactly as they are, then ask which look the user wants, or what they have in mind (colours, size, top, middle or bottom).",
    "---",
    ...looks.map(({ name, path }) =>
      path === null || /[<>\r\n]/u.test(path)
        ? `**${name}**`
        : `**${name}**\\\n![${name}](<${path}>)`,
    ),
    "---",
  ].join("\n\n");

/**
 * S7V-099: clips placed after the captions whose picture shows its own keep it; the reply names
 * them, and "caption that clip too" is `video_add_captions` with `confirm: true`, in the same look.
 * S7V-109: so does `video_assemble` placing one, and a `confirm: false` that left one out.
 */
const keepsOwnCaptions = (clips: ReadonlyArray<string>) =>
  clips.length === 0
    ? ""
    : clips.length === 1
      ? `${clips[0]} keeps its own captions; say "caption that clip too" to add ours.`
      : `${CaptionTrackService.listed(clips)} keep their own captions; say "caption those clips too" to add ours.`;

/** The comment rules' own plain reasons; a store that could not be read or written is ours. */
const COMMENT_REFUSALS: ReadonlySet<CommentsError["reason"]> = new Set([
  "unknown-comment",
  "wrong-state",
  "empty-note",
  "no-picture",
]);
const commentFailure = (error: CommentsError) =>
  new OrchestratorMcpFailure({
    code: COMMENT_REFUSALS.has(error.reason) ? "invalid_request" : "orchestration_error",
    message: error.explanation,
  });

const noSuchJob = () =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: "There is no running video job with that id in this project.",
  });

export const KEEP_FORMAT =
  "keep is clip-frame ranges as video_transcript_read shows them, end exclusive: 9-30,60-90.";

export const KEEP_OVERLAP = "keep ranges overlap; give each pause once, for example 9-30,60-90.";

/** `"9-30, 60-90"` as frame ranges, or the plain reason it is not one. */
const parseKeep = (text: string) => {
  const ranges: Array<{ fromFrame: number; toFrame: number }> = [];
  for (const part of text.split(",")) {
    const match = /^\s*(\d+)\s*-\s*(\d+)\s*$/u.exec(part);
    if (match === null) return { error: KEEP_FORMAT };
    const [fromFrame, toFrame] = [Number(match[1]), Number(match[2])];
    if (!(fromFrame < toFrame)) return { error: KEEP_FORMAT };
    ranges.push({ fromFrame, toFrame });
  }
  ranges.sort((a, b) => a.fromFrame - b.fromFrame);
  if (ranges.some((range, index) => index > 0 && range.fromFrame < ranges[index - 1]!.toFrame)) {
    return { error: KEEP_OVERLAP };
  }
  return { ranges };
};

/** Running jobs are in the first event of a fresh subscription, its snapshot. */
const projectJobs = Effect.fn("VideoHandlers.projectJobs")(function* (project: VideoProject) {
  const engine = yield* EngineService.EngineService;
  const snapshot = yield* engine.subscribeJobs.pipe(Stream.runHead);
  const jobs =
    Option.isSome(snapshot) && snapshot.value.type === "snapshot" ? snapshot.value.jobs : [];
  return jobs.filter((job) => job.projectId === project.projectId);
});

/** The project's jobs that ended in the last few minutes, newest first (S7V-058). */
const finishedProjectJobs = Effect.fn("VideoHandlers.finishedProjectJobs")(function* (
  project: VideoProject,
) {
  const engine = yield* EngineService.EngineService;
  const recent = yield* engine.recentJobs;
  return recent.filter((job) => job.projectId === project.projectId).toReversed();
});

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const editSummary = ({ revision, document }: EditSnapshot) => {
  const items = document.tracks.reduce((total, track) => total + track.items.length, 0);
  const captions = document.tracks.some(
    (track) => track.kind === "caption" && track.items.length > 0,
  );
  return `revision ${revision}: ${count(items, "item")} on ${count(document.tracks.length, "track")}, ${count(editDurationFrames(document), "frame")}, captions ${captions ? "on" : "off"}`;
};

/**
 * S7V-050: one line on the result of a change that leaves the history past the cleanup size. No
 * tool cleans it (PO 2026-11-07): the user chooses in the Editor panel's banner.
 */
export const cleanupHint = ({ versions, bytes }: { versions: number; bytes: number }) =>
  `Cleanup due: ${versions} saved versions (${(bytes / (1024 * 1024)).toFixed(1)} MB). Once, end your reply asking if the user wants to keep only the last 20 or remove all old versions; they choose in the Editor panel.`;

const cleanupOf = (snapshot: EditSnapshot) =>
  snapshot.cleanup === undefined ? {} : { cleanup: cleanupHint(snapshot.cleanup) };

/** The hint for a change made through another service (an import, a silence cut). */
const cleanupAfterChange = Effect.fn("VideoHandlers.cleanupAfterChange")(function* (
  project: VideoProject,
  changed = true,
) {
  if (!changed) return {};
  const edits = yield* EditDocumentService.EditDocumentService;
  return yield* edits.read(project.projectId).pipe(
    Effect.map(cleanupOf),
    Effect.orElseSucceed(() => ({})),
  );
});

/**
 * Plan mode is read-only: a tool that changes the edit or writes into the project (import,
 * transcribe, silence cut, export, undo, redo) refuses a plan-mode thread. `actsAsCaller` only
 * refuses read-only clients and dead callers.
 */
const refusePlanMode = Effect.fn("VideoHandlers.refusePlanMode")(function* (action: string) {
  const caller = yield* loadCaller();
  if (caller.limits.interactionMode === "plan") {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: `This thread is in plan mode, so it cannot change the project. Switch out of plan mode to ${action}.`,
    });
  }
});

/**
 * S7V-063: undo keeps clips in Assets (S7V-059), so a step over an import can leave the edit as
 * it was. The step is still taken (one undo, one redo); the reply says nothing visible changed.
 */
const unchangedStep = (direction: "undo" | "redo", snapshot: EditSnapshot) => {
  const more = direction === "undo" ? snapshot.canUndo : snapshot.canRedo;
  const next =
    direction === "undo"
      ? more
        ? "Say undo again to go back further."
        : "There is nothing more to undo."
      : more
        ? "Say redo again to go forward."
        : "There is nothing more to redo.";
  return `Nothing on the timeline changed: that step only added or removed a clip in Media, and clips stay in Media when you undo or redo. ${next}`;
};

/** Undo and redo through the same service method as the edit.undo / edit.redo RPCs. */
const stepEdit = (direction: "undo" | "redo") =>
  McpToolAccess.actsAsCaller(() =>
    Effect.gen(function* () {
      yield* refusePlanMode(direction);
      const project = yield* callerProject();
      const edits = yield* EditDocumentService.EditDocumentService;
      return yield* edits.step(project.projectId, direction, { reply: project.reply }).pipe(
        Effect.map(({ snapshot, changed }) => ({
          revision: snapshot.revision,
          message: changed
            ? `${direction === "undo" ? "Undone" : "Redone"}. The edit is now ${editSummary(snapshot)}.`
            : unchangedStep(direction, snapshot),
        })),
        Effect.catchTags({
          EditUnavailableError: (error) =>
            error.reason === "nothing-to-undo" || error.reason === "nothing-to-redo"
              ? Effect.succeed({ revision: project.snapshot.revision, message: error.explanation })
              : Effect.fail(
                  new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: error.explanation,
                  }),
                ),
        }),
      );
    }),
  );

const VERSION_LIST_SIZE = 20;

/** A version's line: its first change, and how many more it made. */
const versionLine = (version: EditVersion) => ({
  n: version.n,
  ...(version.tag === undefined ? {} : { tag: version.tag }),
  author: version.author,
  at: DateTime.formatIso(DateTime.makeUnsafe(version.at)),
  change:
    version.changes.length > 1
      ? `${version.changes[0]} (+${version.changes.length - 1} more)`
      : (version.changes[0] ?? ""),
  ...(version.current ? { main: true } : {}),
});

const MADE_BY = {
  assistant: "the assistant",
  you: "the user",
  outside: "a change outside the app",
} as const;

/** S7V-070: the details a chat gets for one version. Cuts are counted as kept pieces of video. */
const versionDetails = (version: EditVersion, document: EditDocument) => {
  const frames = editDurationFrames(document);
  const seconds = (frames * document.fps.den) / document.fps.num;
  const pieces = document.tracks
    .filter((track) => track.kind === "video")
    .reduce((total, track) => total + track.items.length, 0);
  const captions = document.tracks.some(
    (track) => track.kind === "caption" && track.items.length > 0,
  );
  return [
    `v${version.n}${version.tag === undefined ? "" : ` "${version.tag}"`}${version.current ? " (main)" : ""}, by ${MADE_BY[version.author]}${version.restoredFrom === undefined ? "" : `, restored from v${version.restoredFrom}`}.`,
    `Changes: ${version.changes.join("; ")}.`,
    `${count(pieces, "kept piece")} of video, ${count(frames, "frame")} (${seconds.toFixed(1)} s), captions ${captions ? "on" : "off"}.`,
  ].join(" ");
};

/** A number won over a version whose name reads the same: say which was used. */
const alsoNamedNote = (alsoNamed: number | undefined) =>
  alsoNamed === undefined
    ? ""
    : ` v${alsoNamed} also has this name; say v${alsoNamed} for that one.`;

const versionFailure = (error: EditUnavailableError | EditConflict) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "EditConflict" ||
      error.reason === "unknown-version" ||
      error.reason === "library-conflict" ||
      error.reason === "outside-change-refused"
        ? "invalid_request"
        : "orchestration_error",
    message: error._tag === "EditUnavailableError" ? error.explanation : error.message,
  });

/** The library this chat's session opened with (S7V-150); null when it had none. */
const chatLibrary = McpInvocationContext.McpInvocationContext.pipe(
  Effect.map((scope) => scope.libraryId ?? null),
);

/** "Not linked" and "no such item" are the agent's to fix; a failed copy is ours. */
const libraryFailure = (error: LibraryError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "copy-failed" ||
      error.reason === "write-failed" ||
      error.reason === "import-failed" ||
      error.reason === "unreadable"
        ? "orchestration_error"
        : "invalid_request",
    message: error.explanation,
  });

const handlers = {
  // Always a copy: chat attachments live in the app's store, which may clean them up later.
  video_import: McpToolAccess.actsAsCaller(({ path }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("import");
      const project = yield* callerProject();
      const { path: file, label } = yield* resolveSharedFile(project, path);
      const library = yield* MediaLibraryService.MediaLibraryService;
      const libraryFailure = (error: MediaLibraryError) =>
        new OrchestratorMcpFailure({
          code:
            error.reason === "edit-failed" || error.reason === "busy"
              ? "orchestration_error"
              : "invalid_request",
          message: error.explanation,
        });
      // A copy that would leave less than the free-space margin is refused, not made.
      const plan = yield* library
        .plan({ projectId: project.projectId, sourcePaths: [file] })
        .pipe(Effect.mapError(libraryFailure));
      if (plan.suggestedMode !== "copy") {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: NO_ROOM_TO_COPY,
        });
      }
      const imported = yield* library
        .import({
          projectId: project.projectId,
          sourcePath: file,
          mode: "copy",
          origin: "agent",
          reply: project.reply,
          ...(label === undefined ? {} : { label }),
        })
        .pipe(Effect.mapError(libraryFailure));
      return {
        media: imported.mediaId,
        ...(imported.jobId === undefined ? {} : { jobId: imported.jobId }),
        ...(yield* cleanupAfterChange(project)),
      };
    }),
  ),
  video_probe: McpToolAccess.readsAsCaller(({ media }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const scoped = yield* resolveMedia(project, media);
      const engine = yield* EngineService.EngineService;
      const probe = yield* engine.probe({ path: scoped.path }).pipe(Effect.mapError(engineFailure));
      return { ...probe, path: scoped.label, media: scoped.label };
    }),
  ),
  video_frame: McpToolAccess.readsAsCaller(({ media, frame, maxWidth }) =>
    Effect.gen(function* () {
      if (frame < 0) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "frame counts from 0.",
        });
      }
      const project = yield* callerProject();
      const scoped = yield* resolveMedia(project, media);
      const engine = yield* EngineService.EngineService;
      const fileSystem = yield* FileSystem.FileSystem;
      // A path the edit has not imported has no recorded rate, so the probe supplies it.
      const rate =
        scoped.fps ??
        (yield* engine.probe({ path: scoped.path }).pipe(Effect.mapError(engineFailure))).video
          ?.frameRate;
      if (rate === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `${scoped.label} has no video to show a frame from.`,
        });
      }
      const grabbed = yield* engine
        .frame({
          path: scoped.path,
          frame,
          rate,
          maxWidth: Math.min(Math.max(maxWidth ?? DEFAULT_FRAME_WIDTH, 16), MAX_FRAME_WIDTH),
        })
        .pipe(Effect.mapError(engineFailure));
      const png = yield* fileSystem.readFile(grabbed.path).pipe(
        Effect.ensuring(fileSystem.remove(grabbed.path, { force: true }).pipe(Effect.ignore)),
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "The video engine's frame could not be read. Try again.",
            }),
        ),
      );
      return {
        media: scoped.label,
        frame: grabbed.frame,
        rate: grabbed.rate,
        screenshot: {
          mimeType: "image/png" as const,
          data: Buffer.from(png).toString("base64"),
          width: grabbed.width,
          height: grabbed.height,
        },
      };
    }),
  ),
  video_edit_read: McpToolAccess.readsAsCaller(({ items }) =>
    Effect.gen(function* () {
      const { snapshot } = yield* callerProject();
      const { document } = snapshot;
      const listed = items === undefined ? { items: undefined } : listItems(document, items);
      if ("error" in listed) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: listed.error,
        });
      }
      return {
        ...(listed.items === undefined ? {} : listed),
        revision: snapshot.revision,
        fps: document.fps,
        canvas: document.canvas,
        durationFrames: editDurationFrames(document),
        tracks: document.tracks.map((track) => ({
          id: track.id,
          kind: track.kind,
          items: track.items.length,
        })),
        media: document.media.map((entry) => ({
          id: entry.id,
          kind: entry.kind,
          ...(entry.probe.durationFrames === undefined
            ? {}
            : { durationFrames: entry.probe.durationFrames }),
          ...(entry.label === undefined ? {} : { label: entry.label }),
        })),
        markers: document.markers.length,
        canUndo: snapshot.canUndo,
        canRedo: snapshot.canRedo,
      };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_edit_items: McpToolAccess.actsAsCaller(({ ops }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("edit the timeline");
      const project = yield* callerProject();
      const before = project.snapshot;
      const planned = itemEditOps(before.document, ops);
      if (planned._tag === "refused") {
        const which = planned.index === null ? "" : `Op ${planned.index + 1}: `;
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Nothing changed. ${which}${planned.reason}`,
        });
      }
      const edits = yield* EditDocumentService.EditDocumentService;
      const after = yield* edits
        .apply(project.projectId, planned.ops, {
          origin: "agent",
          baseRevision: before.revision,
          reply: project.reply,
          summary: planned.summary,
        })
        .pipe(Effect.mapError(editRefusal));
      const changed = changedItems(before.document, after.document);
      return {
        revision: after.revision,
        durationFrames: editDurationFrames(after.document),
        items: changed.slice(0, CHANGED_ITEMS_MAX),
        message:
          after.revision === before.revision
            ? "Nothing changed: the edit already is that way."
            : `${planned.summary}. ${changed.length > CHANGED_ITEMS_MAX ? `items shows the first ${CHANGED_ITEMS_MAX} of ${changed.length} changed items. ` : ""}Captions get new ids after a cut, so read them again before editing one. Say undo to put it back.`,
        ...cleanupOf(after),
      };
    }),
  ),
  video_job_status: McpToolAccess.readsAsCaller(({ jobId, waitSeconds }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const seconds = Math.min(waitSeconds ?? 0, MAX_JOB_WAIT_SECONDS);
      if (jobId === undefined || seconds <= 0) {
        const running = yield* projectJobs(project);
        const ended = yield* finishedProjectJobs(project);
        const jobs = [...running.filter((job) => !ended.some((e) => e.id === job.id)), ...ended];
        return { jobs: jobId === undefined ? jobs : jobs.filter((job) => job.id === jobId) };
      }
      // S7V-058: one call that waits saves the agent from polling a long transcription.
      const engine = yield* EngineService.EngineService;
      let latest: EngineJob | undefined;
      yield* engine.subscribeJobs.pipe(
        Stream.map((event) => {
          if (event.type === "snapshot") {
            latest = event.jobs.find(
              (job) => job.id === jobId && job.projectId === project.projectId,
            );
            return latest === undefined;
          }
          if (latest === undefined || event.job.id !== jobId) return false;
          latest = event.job;
          return event.job.state !== "running";
        }),
        Stream.filter((done) => done),
        Stream.runHead,
        Effect.timeoutOption(Duration.seconds(seconds)),
      );
      if (latest !== undefined) return { jobs: [latest] };
      // Not running: it may have ended before this call.
      const ended = (yield* finishedProjectJobs(project)).find((job) => job.id === jobId);
      return { jobs: ended === undefined ? [] : [ended] };
    }),
  ),
  // Reads-level access on purpose: it stops only the caller's own project's job, which a
  // plan-mode or read-only-sandbox thread may also need to do.
  video_job_cancel: McpToolAccess.readsAsCaller(({ jobId }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const engine = yield* EngineService.EngineService;
      // One subscription: its snapshot proves the job is this project's and still running, and
      // its later updates carry the job's final state, so none can slip between check and wait.
      const final = yield* engine.subscribeJobs.pipe(
        Stream.mapEffect((event) => {
          if (event.type === "snapshot") {
            const owned = event.jobs.some(
              (job) => job.id === jobId && job.projectId === project.projectId,
            );
            return owned
              ? engine.cancelJob(jobId).pipe(Effect.as(Option.none()))
              : Effect.fail(noSuchJob());
          }
          return Effect.succeed(
            event.job.id === jobId && event.job.state !== "running"
              ? Option.some(event.job.state)
              : Option.none(),
          );
        }),
        Stream.filter(Option.isSome),
        Stream.map((state) => state.value),
        Stream.runHead,
        Effect.timeoutOption(CANCEL_WAIT),
        Effect.map(Option.flatten),
      );
      return {
        jobId: jobId as EngineJobId,
        state: Option.getOrElse(final, () => "stopping" as const),
      };
    }),
  ),
  // Writes a file into the project, so plan-mode and read-only callers are refused.
  video_export: McpToolAccess.actsAsCaller(({ captions }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("export");
      const project = yield* callerProject();
      const exports = yield* ExportService.ExportService;
      const started = yield* exports
        .start({
          projectId: project.projectId,
          ...(captions === undefined ? {} : { captions }),
        })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "EngineError"
              ? engineFailure(error)
              : new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      // S7V-179: captions asked for but none in the edit; say so, or the reply claims them.
      return captions === true && !started.captions
        ? { jobId: started.jobId, path: started.path, message: NO_CAPTIONS_TO_BURN_IN }
        : { jobId: started.jobId, path: started.path };
    }),
  ),
  // S7V-040: writes into exports/ like video_export, so plan-mode and read-only callers are refused.
  video_export_interchange: McpToolAccess.actsAsCaller(({ format, captions }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("export");
      const project = yield* callerProject();
      const exports = yield* ExportService.ExportService;
      const started = yield* exports
        .startInterchange({
          projectId: project.projectId,
          format,
          ...(captions === undefined ? {} : { captions }),
        })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "EngineError"
              ? engineFailure(error)
              : new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      if (started.jobId === undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "The export did not start. Try again.",
        });
      }
      return { jobId: started.jobId, files: started.files, dropped: started.dropped };
    }),
  ),
  // Acts on the environment: it loads a 4-6 GB model and writes the project's .s7cache, and the
  // matching transcribe.run RPC needs operate scope, so plan-mode and read-only callers are refused.
  video_transcribe: McpToolAccess.actsAsCaller(({ media }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("transcribe");
      const project = yield* callerProject();
      const transcripts = yield* TranscriptService.TranscriptService;
      return yield* transcripts
        .start({ projectId: project.projectId, media })
        .pipe(Effect.mapError(transcriptFailure));
    }),
  ),
  video_transcript_read: McpToolAccess.readsAsCaller(({ media }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const transcripts = yield* TranscriptService.TranscriptService;
      const text = yield* transcripts
        .readText({ projectId: project.projectId, media })
        .pipe(Effect.mapError(transcriptFailure));
      if (text === null) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `${media} has no transcript yet. Run video_transcribe first.`,
        });
      }
      return { text };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_canvas: McpToolAccess.actsAsCaller(({ ratio }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("change the video's shape");
      const project = yield* callerProject();
      const canvas = CANVAS_FOR_RATIO[ratio];
      const shape = `${ratio} (${canvas.width}×${canvas.height})`;
      const { revision, document } = project.snapshot;
      const same =
        document.canvas.width === canvas.width && document.canvas.height === canvas.height;
      // A shape equal to the default must still be recorded as chosen, or the first cut resets it.
      if (same && document.metadata.canvasChosen === true) {
        return { revision, message: `The video is already ${shape}.` };
      }
      const edits = yield* EditDocumentService.EditDocumentService;
      return yield* edits
        .apply(project.projectId, [{ _tag: "setCanvas", canvas }], {
          origin: "agent",
          baseRevision: revision,
          reply: project.reply,
          summary: `Made the video ${shape}`,
        })
        .pipe(
          Effect.map((after) => ({
            revision: after.revision,
            message: `The video is now ${shape}. Say undo to put it back.`,
            ...cleanupOf(after),
          })),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: error._tag === "EditConflict" ? "invalid_request" : "orchestration_error",
                message: error._tag === "EditUnavailableError" ? error.explanation : error.message,
              }),
          ),
        );
    }),
  ),
  video_undo: stepEdit("undo"),
  video_redo: stepEdit("redo"),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_remove_silences: McpToolAccess.actsAsCaller(({ media, minGapSeconds, keep }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("remove silences");
      const parsed = keep === undefined ? undefined : parseKeep(keep);
      if (parsed !== undefined && "error" in parsed) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: parsed.error,
        });
      }
      const ranges = parsed?.ranges;
      if (minGapSeconds !== undefined && (minGapSeconds <= 0 || minGapSeconds > 60)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "minGapSeconds is a pause length in seconds, above 0 and at most 60.",
        });
      }
      const project = yield* callerProject();
      const silences = yield* SilenceCutService.SilenceCutService;
      return yield* silences
        .removeSilences({
          projectId: project.projectId,
          ...(media === undefined ? {} : { media }),
          ...(minGapSeconds === undefined ? {} : { minGapSeconds }),
          ...(ranges === undefined ? {} : { keep: ranges }),
          reply: project.reply,
        })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "EngineError"
              ? engineFailure(error)
              : new OrchestratorMcpFailure({
                  code:
                    error._tag === "SilenceCutError" || error._tag === "EditConflict"
                      ? "invalid_request"
                      : "orchestration_error",
                  message:
                    error._tag === "EditUnavailableError" ? error.explanation : error.message,
                }),
          ),
          Effect.flatMap((result) =>
            cleanupAfterChange(project, result.changed).pipe(
              Effect.map((hint) => ({ ...result, ...hint })),
            ),
          ),
        );
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_assemble: McpToolAccess.actsAsCaller(({ items, at }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("assemble clips");
      const project = yield* callerProject();
      // Scope check first: refuses anything outside the project, without saying whether it exists.
      for (const item of items) yield* resolveMedia(project, item.mediaId);
      const clips = yield* ClipPlacementService.ClipPlacementService;
      return yield* clips
        .addClips(
          project.projectId,
          { parts: items, ...(at === undefined ? {} : { at }) },
          { origin: "agent", reply: project.reply },
        )
        .pipe(
          Effect.map(({ snapshot, itemIds, reDuck, uncaptioned }) => {
            const message = [reDuck ? RE_DUCK_REMINDER : "", keepsOwnCaptions(uncaptioned)]
              .filter(Boolean)
              .join(" ");
            return {
              revision: snapshot.revision,
              itemIds,
              ...(message === "" ? {} : { message }),
              ...cleanupOf(snapshot),
            };
          }),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code:
                  error._tag === "ClipPlacementError" ||
                  error._tag === "EditConflict" ||
                  error._tag === "EditValidationError"
                    ? "invalid_request"
                    : "orchestration_error",
                message: error._tag === "EditUnavailableError" ? error.explanation : error.message,
              }),
          ),
        );
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_add_captions: McpToolAccess.actsAsCaller(({ confirm }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("add captions");
      const project = yield* callerProject();
      const captions = yield* CaptionTrackService.CaptionTrackService;
      const result = yield* captions
        .addCaptions(project.projectId, { reply: project.reply, confirm })
        .pipe(Effect.mapError(editRefusal));
      const hint = yield* cleanupAfterChange(project, result.changed);
      const message =
        result.captioned.length > 0
          ? `Added captions to ${CaptionTrackService.listed(result.captioned)} in ${result.look}. They follow later cuts; say undo to remove them.`
          : result.changed
            ? "Added captions to the edit. They follow later cuts; say undo to remove them."
            : "The edit already has these captions.";
      return {
        revision: result.revision,
        // S7V-109: with the user's no, the other clips are captioned and that one keeps its own.
        message: [message, keepsOwnCaptions(result.uncaptioned)].filter(Boolean).join(" "),
        ...hint,
      };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_place_audio: McpToolAccess.actsAsCaller(({ media, at, clip, track, gainDb }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("add sound");
      const project = yield* callerProject();
      // Scope check first: refuses anything outside the project, without saying whether it exists.
      yield* resolveMedia(project, media);
      if (clip !== undefined) yield* resolveMedia(project, clip);
      const sounds = yield* AudioTrackService.AudioTrackService;
      const placed = yield* sounds
        .placeAudio(project.projectId, { media, at, clip, track, gainDb }, { reply: project.reply })
        .pipe(Effect.mapError(soundFailure));
      return {
        ...placed,
        message: `${placed.message} Say undo to take it out.`,
        ...(yield* cleanupAfterChange(project)),
      };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_duck_music: McpToolAccess.actsAsCaller(({ depthDb }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("duck the music");
      const project = yield* callerProject();
      const sounds = yield* AudioTrackService.AudioTrackService;
      const ducked = yield* sounds
        .duckMusic(project.projectId, { depthDb }, { reply: project.reply })
        .pipe(Effect.mapError(soundFailure));
      return {
        revision: ducked.revision,
        ranges: ducked.ranges,
        message: ducked.changed ? `${ducked.message} Say undo to take it out.` : ducked.message,
        ...(yield* cleanupAfterChange(project, ducked.changed)),
      };
    }),
  ),
  // Read-only: works in plan mode and for read-only clients.
  video_versions: McpToolAccess.readsAsCaller(({ version }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const edits = yield* EditDocumentService.EditDocumentService;
      if (version === undefined || version.trim() === "") {
        const all = yield* edits.versions(project.projectId).pipe(Effect.mapError(versionFailure));
        return { versions: all.slice(0, VERSION_LIST_SIZE).map(versionLine) };
      }
      const found = yield* edits
        .findVersion(project.projectId, version)
        .pipe(Effect.mapError(versionFailure));
      return {
        version: {
          ...versionLine(found.version),
          details: `${versionDetails(found.version, found.document)}${alsoNamedNote(found.alsoNamed)}`,
        },
      };
    }),
  ),
  // Writes the edit (one checkpoint, one version), so plan-mode and read-only callers are refused.
  video_version_restore: McpToolAccess.actsAsCaller(({ version }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("restore a version");
      if (version.trim() === "") {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Say which version to make main: v12 or its name.",
        });
      }
      const project = yield* callerProject();
      const edits = yield* EditDocumentService.EditDocumentService;
      const restored = yield* edits
        .restoreVersionRef(project.projectId, version, {
          reply: project.reply,
          baseRevision: project.snapshot.revision,
        })
        .pipe(Effect.mapError(versionFailure));
      const { snapshot } = restored;
      const chosen = `v${restored.version.n}`;
      const note = alsoNamedNote(restored.alsoNamed);
      const saved = snapshot.version === undefined ? {} : { version: snapshot.version };
      if (!restored.changed) {
        return {
          revision: snapshot.revision,
          ...saved,
          message: restored.version.current
            ? `${chosen} is already the main version; nothing changed.${note}`
            : `${chosen} is the same as the main version${snapshot.version === undefined ? "" : ` (v${snapshot.version})`}; nothing changed.${note}`,
        };
      }
      return {
        revision: snapshot.revision,
        ...saved,
        message: `${chosen} is now the main version${snapshot.version === undefined ? "" : `, saved as v${snapshot.version}`}: ${editSummary(snapshot)}. Say undo to go back.${note}`,
        ...cleanupOf(snapshot),
      };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused.
  video_zoom: McpToolAccess.actsAsCaller(({ range, clip, scale, anchorX, anchorY }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("zoom in");
      const project = yield* callerProject();
      if (clip !== undefined) yield* resolveMedia(project, clip);
      const frames = parseZoomRange(range);
      if (frames === null) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: ZOOM_RANGE_FORMAT,
        });
      }
      const zooms = yield* ZoomService.ZoomService;
      const zoomed = yield* zooms
        .zoom(
          project.projectId,
          { ...frames, clip, scale, anchorX, anchorY },
          { reply: project.reply },
        )
        .pipe(Effect.mapError(editRefusal));
      return {
        ...zoomed,
        message: `${zoomed.message} Say undo to take it out.`,
        ...(yield* cleanupAfterChange(project)),
      };
    }),
  ),
  // Writes the edit (one checkpoint), so plan-mode and read-only callers are refused; listing the
  // looks changes nothing and works in plan mode too.
  video_caption_style: McpToolAccess.actsAsCaller(({ preset, custom, confirm }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const captions = yield* CaptionTrackService.CaptionTrackService;
      if (preset === undefined && custom === undefined) {
        const listed = yield* captions
          .looks(project.projectId, { confirm })
          .pipe(Effect.mapError(editRefusal));
        return {
          revision: listed.revision,
          // The note is its own paragraph after the closing rule, which stays a rule.
          message: [looksMessage(listed.looks), keepsOwnCaptions(listed.uncaptioned)]
            .filter(Boolean)
            .join("\n\n"),
        };
      }
      yield* refusePlanMode("change the caption look");
      const parsed = custom === undefined ? undefined : parseCaptionCustom(custom);
      if (parsed !== undefined && "error" in parsed) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: parsed.error,
        });
      }
      const result = yield* captions
        .setStyle(
          project.projectId,
          { preset, ...(parsed === undefined ? {} : { custom: parsed.custom }) },
          { reply: project.reply, origin: "agent", confirm },
        )
        .pipe(Effect.mapError(editRefusal));
      const { look } = result;
      // No count: it is caption items, one per run of a clip, not the lines the player shows.
      const message = result.added
        ? `Added captions in ${look}. Say undo to take them out.`
        : result.captioned.length > 0
          ? `Added captions to ${CaptionTrackService.listed(result.captioned)} in ${look}. Say undo to take them out.`
          : result.changed
            ? `The captions now use ${look}, over the player and in the export. Say undo to go back.`
            : `The captions already use ${look}.`;
      return {
        revision: result.revision,
        message: [message, keepsOwnCaptions(result.uncaptioned)].filter(Boolean).join(" "),
        ...(yield* cleanupAfterChange(project, result.changed)),
      };
    }),
  ),
  // S7V-085. Read-only: works in plan mode. Only comments the user sent are listed.
  video_comments: McpToolAccess.readsAsCaller(({ all }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const comments = yield* AgentComments.AgentComments;
      return yield* comments
        .list(project, { all: all === true })
        .pipe(Effect.mapError(commentFailure));
    }),
  ),
  // Read-only. The picture is found by the comment's id; the agent names no file.
  video_comment_picture: McpToolAccess.readsAsCaller(({ commentId }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const comments = yield* AgentComments.AgentComments;
      const { pngBase64, width, height, ...rest } = yield* comments
        .picture(project, commentId)
        .pipe(Effect.mapError(commentFailure));
      return {
        ...rest,
        screenshot: { mimeType: "image/png" as const, data: pngBase64, width, height },
      };
    }),
  ),
  // No version and no undo step, but the user sees it, so plan-mode and read-only callers are refused.
  // With `open`, the comment stays sent and shows the assistant's reason (S7V-123).
  video_comment_resolve: McpToolAccess.actsAsCaller(({ commentId, note, open }) =>
    Effect.gen(function* () {
      yield* refusePlanMode(open === true ? "leave a comment open" : "resolve a comment");
      const project = yield* callerProject();
      const comments = yield* AgentComments.AgentComments;
      return yield* (open === true ? comments.leaveOpen : comments.resolve)(
        project,
        commentId,
        note,
      ).pipe(Effect.mapError(commentFailure));
    }),
  ),
  // S7V-150: both read the project's link now, so an open chat never reaches another library.
  video_library_list: McpToolAccess.readsAsCaller(({ kind }) =>
    Effect.gen(function* () {
      const project = yield* callerProject();
      const libraries = yield* LibraryService.LibraryService;
      const library = yield* libraries
        .forProject(project.projectId, yield* chatLibrary)
        .pipe(Effect.mapError(libraryFailure));
      const items = library.items.filter((item) => kind === undefined || item.kind === kind);
      return {
        library: library.name,
        colours: library.brand.colours,
        fonts: library.items.flatMap((item) =>
          item.kind === "font" && item.meta.family !== undefined
            ? [{ item: item.id, family: item.meta.family, weight: item.meta.weight ?? 400 }]
            : [],
        ),
        items: items.map((item) => ({
          id: item.id,
          kind: item.kind,
          name: item.name,
          ...(item.meta.durationMs === undefined
            ? {}
            : { seconds: Math.round(item.meta.durationMs / 100) / 10 }),
          ...(item.state === "missing" ? { missing: true } : {}),
        })),
      };
    }),
  ),
  video_library_use: McpToolAccess.actsAsCaller(({ itemId }) =>
    Effect.gen(function* () {
      yield* refusePlanMode("bring in library items");
      const project = yield* callerProject();
      const libraries = yield* LibraryService.LibraryService;
      const used = yield* libraries
        .useItem({
          projectId: project.projectId,
          itemId,
          origin: "agent",
          reply: project.reply,
          chatLibraryId: yield* chatLibrary,
        })
        .pipe(Effect.mapError(libraryFailure));
      return "mediaId" in used
        ? {
            media: used.mediaId,
            message: `Brought ${itemId} into Media as ${used.mediaId}. Place it with video_place_audio.`,
          }
        : {
            path: used.path,
            message: `Copied ${itemId} into the project at ${used.path} (not in Media).`,
          };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof VideoToolkit.tools>;

export const layerStandard = McpToolAccess.toLayer(VideoStandardToolkit, {
  video_import: handlers.video_import,
  video_probe: handlers.video_probe,
  video_edit_read: handlers.video_edit_read,
  video_edit_items: handlers.video_edit_items,
  video_job_status: handlers.video_job_status,
  video_job_cancel: handlers.video_job_cancel,
  video_export: handlers.video_export,
  video_export_interchange: handlers.video_export_interchange,
  video_transcribe: handlers.video_transcribe,
  video_transcript_read: handlers.video_transcript_read,
  video_undo: handlers.video_undo,
  video_redo: handlers.video_redo,
  video_remove_silences: handlers.video_remove_silences,
  video_canvas: handlers.video_canvas,
  video_assemble: handlers.video_assemble,
  video_add_captions: handlers.video_add_captions,
  video_place_audio: handlers.video_place_audio,
  video_duck_music: handlers.video_duck_music,
  video_versions: handlers.video_versions,
  video_version_restore: handlers.video_version_restore,
  video_zoom: handlers.video_zoom,
  video_caption_style: handlers.video_caption_style,
  video_comments: handlers.video_comments,
  video_comment_resolve: handlers.video_comment_resolve,
  video_library_list: handlers.video_library_list,
  video_library_use: handlers.video_library_use,
});

export const layerFrame = McpToolAccess.toLayer(VideoFrameToolkit, {
  video_frame: handlers.video_frame,
});

export const layerCommentPicture = McpToolAccess.toLayer(VideoCommentPictureToolkit, {
  video_comment_picture: handlers.video_comment_picture,
});
