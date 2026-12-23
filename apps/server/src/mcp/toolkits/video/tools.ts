// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The `video` toolkit (ADR-004). Claude finds these through ToolSearch, so names start with `video_`
// and descriptions say what they read: video, clip, frame, edit, job. Keep them short; every byte
// is sent with each turn (AgentContextBudget.test.ts).
import {
  CaptionPresetId,
  EditAspectRatio,
  EditRational,
  EditVersionAuthor,
  EngineJob,
  EngineJobId,
  EngineJobState,
  InterchangeCaptions,
  InterchangeFormat,
  LibraryItemKind,
  MediaProbeResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as AgentComments from "../../../comments/AgentComments.ts";
import * as ServerConfig from "../../../config.ts";
import * as AudioTrackService from "../../../edit/AudioTrackService.ts";
import * as CaptionTrackService from "../../../edit/CaptionTrackService.ts";
import * as ClipPlacementService from "../../../edit/ClipPlacementService.ts";
import * as EditDocumentService from "../../../edit/EditDocumentService.ts";
import * as SilenceCutService from "../../../edit/SilenceCutService.ts";
import * as ZoomService from "../../../edit/ZoomService.ts";
import * as EngineService from "../../../engine/EngineService.ts";
import * as ExportService from "../../../export/ExportService.ts";
import * as LibraryService from "../../../library/LibraryService.ts";
import * as MediaLibraryService from "../../../media/MediaLibraryService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as TranscriptService from "../../../transcript/TranscriptService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ProjectService.ProjectService,
  EditDocumentService.EditDocumentService,
  EngineService.EngineService,
  FileSystem.FileSystem,
  Path.Path,
];

const transcriptDependencies = [...dependencies, TranscriptService.TranscriptService];

const Media = Schema.String.annotate({
  description: "Media id or project file path.",
});

/** Every video tool is local and offered only to threads that have the `video` capability. */
const videoAnnotations = (readonly: boolean) =>
  Context.make(Tool.Readonly, readonly).pipe(
    Context.add(Tool.Destructive, false),
    Context.add(Tool.Idempotent, readonly),
    Context.add(Tool.OpenWorld, false),
    Context.add(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutVideo),
  );
const READS = videoAnnotations(true);

const VideoProbeTool = Tool.make("video_probe", {
  description: "Read a video clip's length (frames), fps, size, codecs.",
  parameters: Schema.Struct({ media: Media }),
  success: Schema.Struct({ ...MediaProbeResult.fields, media: Schema.String }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Probe clip")
  .annotateMerge(READS);

export const VideoFrameTool = Tool.make("video_frame", {
  description: "View one video frame as a PNG (frame: 0-based, clip fps).",
  parameters: Schema.Struct({
    media: Schema.String,
    frame: Schema.Int,
    maxWidth: Schema.optional(Schema.Int),
  }),
  success: Schema.Struct({
    media: Schema.String,
    frame: Schema.Int,
    rate: EditRational,
    screenshot: Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "View frame")
  .annotateMerge(READS);

// S7V-086: `items` is text, a track id or edit frames "0-300", as a union would cost more bytes on
// every turn (AgentContextBudget). Without it the read is as small as before.
const ItemLine = Schema.Struct({
  id: Schema.String,
  trackId: Schema.String,
  start: Schema.Int,
  duration: Schema.Int,
  media: Schema.optional(Schema.String),
  in: Schema.optional(Schema.Int),
  text: Schema.optional(Schema.String),
  gainDb: Schema.optional(Schema.Number),
  muted: Schema.optional(Schema.Boolean),
});

const VideoEditReadTool = Tool.make("video_edit_read", {
  description:
    "Read the video edit: revision, fps, length, tracks, media ids. items: track id or frames 0-300 lists items.",
  parameters: Schema.Struct({ items: Schema.optional(Schema.String) }),
  success: Schema.Struct({
    revision: Schema.Int,
    fps: EditRational,
    canvas: Schema.Struct({ width: Schema.Int, height: Schema.Int }),
    durationFrames: Schema.Int,
    tracks: Schema.Array(
      Schema.Struct({ id: Schema.String, kind: Schema.String, items: Schema.Int }),
    ),
    media: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        durationFrames: Schema.optional(Schema.Int),
        label: Schema.optional(Schema.String),
      }),
    ),
    markers: Schema.Int,
    canUndo: Schema.Boolean,
    canRedo: Schema.Boolean,
    items: Schema.optional(Schema.Array(ItemLine)),
    note: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read edit")
  .annotateMerge(READS);

const VideoJobStatusTool = Tool.make("video_job_status", {
  description:
    "List video jobs, running or recently ended. waitSeconds (max 30) waits for jobId to end.",
  parameters: Schema.Struct({
    jobId: Schema.optional(EngineJobId),
    waitSeconds: Schema.optional(Schema.Int),
  }),
  success: Schema.Struct({ jobs: Schema.Array(EngineJob) }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Video job status")
  .annotateMerge(READS);

const VideoJobCancelTool = Tool.make("video_job_cancel", {
  description: "Stop a video job.",
  parameters: Schema.Struct({ jobId: EngineJobId }),
  success: Schema.Struct({
    jobId: EngineJobId,
    state: Schema.Union([EngineJobState, Schema.Literal("stopping")]),
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Cancel video job")
  .annotateMerge(videoAnnotations(false));

// Answers with the job at once; the agent follows it with video_job_status (S7V-028). User-triggered
// only (S7V-061). No preset: the export renders the edit's canvas, which video_canvas changes, so the
// video always has the shape the player shows.
const VideoExportTool = Tool.make("video_export", {
  description: "Export video to MP4 only if user asks. Returns a job.",
  parameters: Schema.Struct({ captions: Schema.optional(Schema.Boolean) }),
  success: Schema.Struct({
    jobId: EngineJobId,
    path: Schema.String,
    message: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, ExportService.ExportService],
})
  .annotate(Tool.Title, "Export video")
  .annotateMerge(videoAnnotations(false));

// S7V-040: user-triggered only, like video_export. `dropped` says in plain words what the format
// cannot carry; captions go in a file beside it, never in the timeline.
const VideoExportInterchangeTool = Tool.make("video_export_interchange", {
  description: "Export video edit for another editor only if user asks. Returns a job.",
  parameters: Schema.Struct({
    format: InterchangeFormat,
    captions: Schema.optional(InterchangeCaptions),
  }),
  success: Schema.Struct({
    jobId: EngineJobId,
    files: Schema.Array(Schema.String),
    dropped: Schema.Array(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, ExportService.ExportService],
})
  .annotate(Tool.Title, "Export for editors")
  .annotateMerge(videoAnnotations(false));

// Starts a job (S7V-026); the agent follows it with video_job_status. A cached clip answers at once.
const VideoTranscribeTool = Tool.make("video_transcribe", {
  description: "Transcribe a video clip's speech. Returns jobId, or cached.",
  parameters: Schema.Struct({ media: Schema.String }),
  success: Schema.Struct({
    jobId: Schema.optional(EngineJobId),
    cached: Schema.optional(Schema.Boolean),
    wordCount: Schema.optional(Schema.Int),
    durationFrames: Schema.optional(Schema.Int),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: transcriptDependencies,
})
  .annotate(Tool.Title, "Transcribe clip")
  .annotateMerge(videoAnnotations(false));

const VideoTranscriptReadTool = Tool.make("video_transcript_read", {
  // No frame range: it would cost about 55 more bytes on every turn (AgentContextBudget).
  description: "Read a video clip's transcript, frame-stamped lines.",
  parameters: Schema.Struct({ media: Schema.String }),
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  dependencies: transcriptDependencies,
})
  .annotate(Tool.Title, "Read transcript")
  .annotateMerge(READS);

const VideoImportTool = Tool.make("video_import", {
  description: "Import a file the user shared into the video project.",
  parameters: Schema.Struct({ path: Schema.String }),
  success: Schema.Struct({
    media: Schema.String,
    jobId: Schema.optional(EngineJobId),
    cleanup: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [
    ...dependencies,
    MediaLibraryService.MediaLibraryService,
    ServerConfig.ServerConfig,
  ],
})
  .annotate(Tool.Title, "Import clip")
  .annotateMerge(videoAnnotations(false));

/** `cleanup`: S7V-050's one-line hint, present when the history is due a cleanup question. */
const Cleanup = Schema.optional(Schema.String);
const EditStep = Schema.Struct({ revision: Schema.Int, message: Schema.String, cleanup: Cleanup });

const VideoUndoTool = Tool.make("video_undo", {
  description: "Undo the last edit to this video project. Use this, not git.",
  success: EditStep,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Undo edit")
  .annotateMerge(videoAnnotations(false));

const VideoRedoTool = Tool.make("video_redo", {
  description: "Redo the last undone edit to this video project. Use this, not git.",
  success: EditStep,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Redo edit")
  .annotateMerge(videoAnnotations(false));

// S7V-061: user-triggered only. One checkpoint, so undo puts the old shape back.
const VideoCanvasTool = Tool.make("video_canvas", {
  description: "Set video aspect ratio only if user asks.",
  parameters: Schema.Struct({ ratio: EditAspectRatio }),
  success: EditStep,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Set video shape")
  .annotateMerge(videoAnnotations(false));

// S7V-027: user-triggered only (PO rule). `keep` is text ("9-30,60-90", end exclusive) in clip
// frames, as video_transcript_read shows them: a list of objects would not fit the 250 B budget.
const VideoRemoveSilencesTool = Tool.make("video_remove_silences", {
  description: "Cut video silences only if user asks. keep: clip frames 9-30,60-90",
  parameters: Schema.Struct({
    media: Schema.optional(Schema.String),
    minGapSeconds: Schema.optional(Schema.Finite),
    keep: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({
    media: Schema.String,
    removedSeconds: Schema.Number,
    cuts: Schema.Int,
    keptSegments: Schema.Int,
    shortestSegmentFrames: Schema.Int,
    keptRequests: Schema.Int,
    message: Schema.String,
    revision: Schema.Int,
    changed: Schema.Boolean,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, SilenceCutService.SilenceCutService],
})
  .annotate(Tool.Title, "Remove silences")
  .annotateMerge(videoAnnotations(false));

// S7V-039: user-triggered only. Inserts the clips in order (one checkpoint), at `at` or after the
// video track's last item, pushing later items right. Frames are edit frames.
const VideoAssembleTool = Tool.make("video_assemble", {
  description: "Add video clip parts in order, only if user asks.",
  parameters: Schema.Struct({
    items: Schema.Array(
      Schema.Struct({ mediaId: Schema.String, in: Schema.Int, duration: Schema.Int }),
    ),
    at: Schema.optional(Schema.Int),
  }),
  success: Schema.Struct({
    revision: Schema.Int,
    itemIds: Schema.Array(Schema.String),
    message: Schema.optional(Schema.String),
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, ClipPlacementService.ClipPlacementService],
})
  .annotate(Tool.Title, "Assemble clips")
  .annotateMerge(videoAnnotations(false));

// S7V-075: user-triggered only. Writes the caption track from the clips' transcripts (one
// checkpoint); later cuts rebuild it. A clip with no transcript is refused: transcribe it first.
// S7V-099: a clip whose picture already shows captions needs `confirm`: true adds ours to it too,
// false captions only the other clips (S7V-109), and leaving it out refuses so the agent asks.
const Confirm = Schema.optional(Schema.Boolean);
const VideoAddCaptionsTool = Tool.make("video_add_captions", {
  description: "Add captions to the video edit only if user asks.",
  parameters: Schema.Struct({ confirm: Confirm }),
  success: EditStep,
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, CaptionTrackService.CaptionTrackService],
})
  .annotate(Tool.Title, "Add captions")
  .annotateMerge(videoAnnotations(false));

// S7V-036: user-triggered only. `at` is a clip frame as video_transcript_read shows it, mapped
// through the edit; `clip` names that clip when the edit has several. One checkpoint.
const VideoPlaceAudioTool = Tool.make("video_place_audio", {
  description: "Add SFX or music to video only if user asks. at: clip frame",
  parameters: Schema.Struct({
    media: Schema.String,
    at: Schema.optional(Schema.Int),
    clip: Schema.optional(Schema.String),
    track: Schema.optional(Schema.Literals(["sfx", "music"])),
    gainDb: Schema.optional(Schema.Finite),
  }),
  success: Schema.Struct({
    revision: Schema.Int,
    item: Schema.Struct({
      id: Schema.String,
      trackId: Schema.String,
      start: Schema.Int,
      duration: Schema.Int,
      gainDb: Schema.Number,
    }),
    message: Schema.String,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, AudioTrackService.AudioTrackService],
})
  .annotate(Tool.Title, "Place sound")
  .annotateMerge(videoAnnotations(false));

// S7V-036: user-triggered only. Fixed dips under the transcript's speech; run again after a cut.
const VideoDuckMusicTool = Tool.make("video_duck_music", {
  description: "Dip video music under speech only if user asks.",
  parameters: Schema.Struct({ depthDb: Schema.optional(Schema.Finite) }),
  success: Schema.Struct({
    revision: Schema.Int,
    ranges: Schema.Int,
    message: Schema.String,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, AudioTrackService.AudioTrackService],
})
  .annotate(Tool.Title, "Duck music")
  .annotateMerge(videoAnnotations(false));

// S7V-070: `version` is v12, 12 or the version's name (its tag in the Versions tab).
const VersionLine = Schema.Struct({
  n: Schema.Int,
  tag: Schema.optional(Schema.String),
  author: EditVersionAuthor,
  at: Schema.String,
  change: Schema.String,
  main: Schema.optional(Schema.Boolean),
});

const VideoVersionsTool = Tool.make("video_versions", {
  description: "List video edit versions, or one version's details (v12 or name).",
  parameters: Schema.Struct({ version: Schema.optional(Schema.String) }),
  success: Schema.Struct({
    versions: Schema.optional(Schema.Array(VersionLine)),
    version: Schema.optional(Schema.Struct({ ...VersionLine.fields, details: Schema.String })),
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "List versions")
  .annotateMerge(READS);

// S7V-070: S7V-069's make-current. Adds a version "Restored from vN"; never deletes or renumbers.
const VideoVersionRestoreTool = Tool.make("video_version_restore", {
  description: "Make a video edit version current (v12 or name). Use this, not git.",
  parameters: Schema.Struct({ version: Schema.String }),
  success: Schema.Struct({
    revision: Schema.Int,
    version: Schema.optional(Schema.Int),
    message: Schema.String,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Restore version")
  .annotateMerge(videoAnnotations(false));

// S7V-037: user-triggered only. `range` is clip frames as video_transcript_read shows them, mapped
// through the edit; `clip` names that clip when the edit has several. Splits and zooms in one checkpoint.
const VideoZoomTool = Tool.make("video_zoom", {
  description: "Zoom in on video only if user asks. range: clip frames 9-30",
  parameters: Schema.Struct({
    range: Schema.String,
    clip: Schema.optional(Schema.String),
    scale: Schema.optional(Schema.Finite),
    anchorX: Schema.optional(Schema.Finite),
    anchorY: Schema.optional(Schema.Finite),
  }),
  success: Schema.Struct({
    revision: Schema.Int,
    items: Schema.Int,
    message: Schema.String,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, ZoomService.ZoomService],
})
  .annotate(Tool.Title, "Zoom in")
  .annotateMerge(videoAnnotations(false));

// S7V-037: user-triggered only. Sets the caption track's look; adds the captions with it when the
// edit has none (PO 2026-11-12). One checkpoint. S7V-099: `custom` (colours, size, place) is
// checked by the handler with plain reasons and named in the skill, as its fields would cost about
// 250 B on every turn (AgentContextBudget); with neither `preset` nor `custom` it lists the looks.
const VideoCaptionStyleTool = Tool.make("video_caption_style", {
  description: "Set video caption look only if user asks.",
  parameters: Schema.Struct({
    preset: Schema.optional(CaptionPresetId),
    custom: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    confirm: Confirm,
  }),
  success: EditStep,
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, CaptionTrackService.CaptionTrackService],
})
  .annotate(Tool.Title, "Caption look")
  .annotateMerge(videoAnnotations(false));

// S7V-086: user-triggered only. The timeline's own item edits, several in one checkpoint. The ops
// are bare objects named in the description (the handler checks each with plain reasons): their
// schemas would cost about 600 B more on every turn (AgentContextBudget).
const VideoEditItemsTool = Tool.make("video_edit_items", {
  description:
    "Edit video items only if user asks; one undo. ops, each with op: trim{itemId,edge:start|end,frame} move{itemId,start,toTrackId?} split{itemId,atFrame} delete{itemIds,ripple} captionText{itemId,text} volume{itemId,gainDb?,muted?}",
  parameters: Schema.Struct({
    ops: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  success: Schema.Struct({
    revision: Schema.Int,
    durationFrames: Schema.Int,
    items: Schema.Array(ItemLine),
    message: Schema.String,
    cleanup: Cleanup,
  }),
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Edit items")
  .annotateMerge(videoAnnotations(false));

// S7V-085: the comments the user sent, with where they play now. Read-only. `all` is the only
// input: a state list would cost about 60 B more on every turn (AgentContextBudget).
const VideoCommentsTool = Tool.make("video_comments", {
  description: "List video comments the user sent, at their current frames. all: fixed ones too.",
  parameters: Schema.Struct({ all: Schema.optional(Schema.Boolean) }),
  success: Schema.Struct({
    fps: EditRational,
    comments: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        state: Schema.Literals(["sent", "resolved"]),
        time: Schema.optional(Schema.String),
        frame: Schema.optional(Schema.Int),
        itemId: Schema.optional(Schema.String),
        cut: Schema.optional(Schema.String),
        note: Schema.String,
        marks: Schema.optional(Schema.String),
        picture: Schema.Boolean,
        resolved: Schema.optional(Schema.String),
      }),
    ),
    message: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, AgentComments.AgentComments],
})
  .annotate(Tool.Title, "List comments")
  .annotateMerge(READS);

// S7V-085: the picture comes from the comment store by id, never from a path the agent gives.
export const VideoCommentPictureTool = Tool.make("video_comment_picture", {
  description: "View a video comment's frame as a PNG, with the user's marks.",
  parameters: Schema.Struct({ commentId: Schema.String }),
  success: Schema.Struct({
    commentId: Schema.String,
    marks: Schema.String,
    screenshot: Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, AgentComments.AgentComments],
})
  .annotate(Tool.Title, "View comment picture")
  .annotateMerge(READS);

// S7V-085: changes no edit and makes no version, but it is a change the user sees, so plan mode
// refuses it. Only a comment the user sent can be resolved. S7V-123: `open: true` leaves it open
// with the reason instead.
const VideoCommentResolveTool = Tool.make("video_comment_resolve", {
  description:
    "Mark a video comment fixed, only after you fixed it; note: what you changed. If you could not fix it: open: true, note: why.",
  parameters: Schema.Struct({
    commentId: Schema.String,
    note: Schema.String,
    open: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({ commentId: Schema.String, message: Schema.String }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, AgentComments.AgentComments],
})
  .annotate(Tool.Title, "Resolve comment")
  .annotateMerge(videoAnnotations(false));

/**
 * S7V-150: offered only when the project linked a library as the chat's session opened (PO,
 * 2026-12-17: no library, no extra bytes); every call reads the current link again.
 */
const LIBRARY = Context.make(Tool.Readonly, true).pipe(
  Context.add(Tool.Destructive, false),
  Context.add(Tool.Idempotent, true),
  Context.add(Tool.OpenWorld, false),
  Context.add(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutLibrary),
);

const VideoLibraryListTool = Tool.make("video_library_list", {
  description:
    "List this video project's brand library: name, colours, fonts, items (id, kind, name, seconds). kind filters.",
  parameters: Schema.Struct({ kind: Schema.optional(LibraryItemKind) }),
  success: Schema.Struct({
    library: Schema.String,
    colours: Schema.Array(Schema.String),
    fonts: Schema.Array(
      Schema.Struct({ item: Schema.String, family: Schema.String, weight: Schema.Int }),
    ),
    items: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: LibraryItemKind,
        name: Schema.String,
        seconds: Schema.optional(Schema.Number),
        missing: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, LibraryService.LibraryService],
})
  .annotate(Tool.Title, "Look in library")
  .annotateMerge(LIBRARY);

const VideoLibraryUseTool = Tool.make("video_library_use", {
  description:
    "Copy a library item into the video project. Music or sound: returns its media id; logo, font, template: its path.",
  parameters: Schema.Struct({ itemId: Schema.String }),
  success: Schema.Struct({
    message: Schema.String,
    media: Schema.optional(Schema.String),
    path: Schema.optional(Schema.String),
  }),
  failure: OrchestratorMcpFailure,
  dependencies: [...dependencies, LibraryService.LibraryService],
})
  .annotate(Tool.Title, "Bring in from library")
  .annotateMerge(
    Context.make(Tool.Readonly, false).pipe(
      Context.add(Tool.Destructive, false),
      Context.add(Tool.Idempotent, true),
      Context.add(Tool.OpenWorld, false),
      Context.add(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutLibrary),
    ),
  );

/** Tools that return JSON. A new tool goes here, with its handler in `handlers.ts`. */
export const VideoStandardToolkit = Toolkit.make(
  VideoImportTool,
  VideoProbeTool,
  VideoEditReadTool,
  VideoJobStatusTool,
  VideoJobCancelTool,
  VideoExportTool,
  VideoExportInterchangeTool,
  VideoTranscribeTool,
  VideoTranscriptReadTool,
  VideoUndoTool,
  VideoRedoTool,
  VideoRemoveSilencesTool,
  VideoCanvasTool,
  VideoAssembleTool,
  VideoAddCaptionsTool,
  VideoPlaceAudioTool,
  VideoDuckMusicTool,
  VideoVersionsTool,
  VideoVersionRestoreTool,
  VideoZoomTool,
  VideoCaptionStyleTool,
  VideoEditItemsTool,
  VideoCommentsTool,
  VideoCommentResolveTool,
  VideoLibraryListTool,
  VideoLibraryUseTool,
);

/** These return image content, so each registers on its own (`registerVideoImageTools`). */
export const VideoFrameToolkit = Toolkit.make(VideoFrameTool);
export const VideoCommentPictureToolkit = Toolkit.make(VideoCommentPictureTool);

/** Every video tool. A video project's thread is offered these and nothing else (S7V-072). */
export const VideoToolkit = Toolkit.make(
  VideoImportTool,
  VideoProbeTool,
  VideoEditReadTool,
  VideoJobStatusTool,
  VideoJobCancelTool,
  VideoExportTool,
  VideoExportInterchangeTool,
  VideoTranscribeTool,
  VideoTranscriptReadTool,
  VideoUndoTool,
  VideoRedoTool,
  VideoRemoveSilencesTool,
  VideoCanvasTool,
  VideoAssembleTool,
  VideoAddCaptionsTool,
  VideoPlaceAudioTool,
  VideoDuckMusicTool,
  VideoVersionsTool,
  VideoVersionRestoreTool,
  VideoZoomTool,
  VideoCaptionStyleTool,
  VideoEditItemsTool,
  VideoCommentsTool,
  VideoCommentResolveTool,
  VideoLibraryListTool,
  VideoLibraryUseTool,
  VideoFrameTool,
  VideoCommentPictureTool,
);

/**
 * s7video (S7V-072): the only tools a video project's thread is offered. Derived from the toolkits,
 * so a tool added to them shows up there with no other change.
 */
export const VIDEO_PROJECT_TOOL_NAMES: ReadonlySet<string> = new Set(
  [VideoToolkit, VideoStandardToolkit, VideoFrameToolkit, VideoCommentPictureToolkit].flatMap(
    (toolkit) => Object.keys(toolkit.tools),
  ),
);

/** S7V-150: offered only when the chat's project linked a library as its session opened. */
export const LIBRARY_TOOL_NAMES: ReadonlySet<string> = new Set([
  VideoLibraryListTool.name,
  VideoLibraryUseTool.name,
]);
