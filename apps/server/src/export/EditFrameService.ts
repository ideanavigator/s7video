// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * One frame of the edit as the export draws it (S7V-082), for the picture a comment sends to the
 * agent. The engine's `edit.frame` renders it through the export's own filter graph; the PNG is
 * kept in `.s7cache/frames/` under a key of everything its pixels depend on, so an unchanged frame
 * is read back and an edit elsewhere in the timeline keeps it.
 */
import {
  type EditDocument,
  EditFrameResult,
  type EditFrameStill,
  EditUnavailableError,
  type EngineError,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import packageJson from "../../package.json" with { type: "json" };
import { openMediaFile } from "../assets/MediaFile.ts";
import { loadCaptionTranscripts } from "../edit/captionTrack.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { CACHE_DIR } from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { fallbackTranscripts, transcriptMediaFor } from "./ExportService.ts";

const encodeKeyInput = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** The picture's long side in pixels (PRD-003 §7): a batch of them stays under provider limits. */
const FRAME_MAX_SIDE = 960;
/** Pictures kept per project; the oldest go first. One is 200 to 600 KB. */
const FRAME_CACHE_FILES = 200;
/**
 * The app's version is in the key too, so an update that changes a caption look, the export graph
 * or the bundled FFmpeg leaves no older picture answering. Raise this for such a change between
 * two versions, in development.
 */
const RENDER_VERSION = 1;
const FRAME_NAME = /^[0-9a-f]{32}\.png$/;
/** A 960 px PNG is well under 2 MB; anything much bigger is not one of ours. */
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

type FrameTranscripts = ReadonlyArray<{
  readonly media: string;
  readonly fps: { readonly num: number; readonly den: number };
  readonly words: ReadonlyArray<{
    readonly text: string;
    readonly startFrame: number;
    readonly endFrame: number;
  }>;
}>;

/** What decides which of a clip's inputs an item is drawn from, and whether it is heard. */
interface PlacedClip {
  readonly id: string;
  readonly media: string;
  readonly start: number;
  readonly duration: number;
  readonly in?: number;
  readonly muted?: boolean;
}

/**
 * Whether the export reads the sound of the input `item` is drawn from. As the engine's
 * `assign_inputs` does, a clip is opened again when an item goes back in the source, so the items
 * of one clip split into runs in source order, and only an unmuted item of the same run counts.
 */
const inputIsHeard = (items: ReadonlyArray<PlacedClip>, item: PlacedClip): boolean => {
  let reach = 0;
  let run: Array<PlacedClip> = [];
  let found: ReadonlyArray<PlacedClip> | undefined;
  for (const entry of items.toSorted((left, right) => left.start - right.start)) {
    if (entry.media !== item.media) continue;
    if (run.length > 0 && (entry.in ?? 0) < reach) {
      if (found !== undefined) break;
      run = [];
    }
    run.push(entry);
    reach = (entry.in ?? 0) + entry.duration;
    if (entry.id === item.id) found = run;
  }
  return (found ?? []).some((entry) => entry.muted !== true);
};

/**
 * Everything the frame's pixels depend on: the canvas, the source frame under it with its zoom,
 * and the captions. A cut, trim or move elsewhere leaves it as it was. Transcript captions (an
 * edit with no caption items) are placed through every cut, so then the whole video track counts.
 */
const frameKeyParts = (
  appVersion: string,
  document: EditDocument,
  timelineFrame: number,
  transcripts: FrameTranscripts,
) => {
  const videoTracks = document.tracks.filter((track) => track.kind === "video");
  const items = videoTracks[0]?.items ?? [];
  const item = items.find(
    (entry) => entry.start <= timelineFrame && timelineFrame < entry.start + entry.duration,
  );
  const media = document.media.find((entry) => entry.id === item?.media);
  const into = item === undefined ? 0 : timelineFrame - item.start;
  return {
    version: RENDER_VERSION,
    appVersion,
    maxSide: FRAME_MAX_SIDE,
    fps: document.fps,
    canvas: document.canvas,
    timelineFrame,
    // Past the end the engine refuses; a gap frame cached before a trim must not answer for it.
    inside: items.some((entry) => timelineFrame < entry.start + entry.duration),
    under:
      item === undefined
        ? null
        : {
            sourceFrame: item.in + into,
            zoom: item.zoom ?? null,
            rampFrame: item.zoom === undefined ? 0 : Math.min(into, item.zoom.rampFrames),
            media: media ?? null,
            // The export reads a clip's sound when one item of the same input is heard, and on
            // MPEG-TS and MPEG-PS that moves which source frame it draws, so a mute or unmute
            // redraws.
            heard: videoTracks[0]?.muted !== true && inputIsHeard(items, item),
          },
    // What the export refuses to draw is refused here too, never served from an older picture.
    otherTracks: [
      ...videoTracks.slice(1),
      ...document.tracks.filter((track) => track.kind === "overlay"),
    ].some((track) => track.items.length > 0 && track.muted !== true),
    captions: document.tracks.filter((track) => track.kind === "caption"),
    transcripts:
      transcripts.length === 0
        ? null
        : {
            transcripts,
            cuts: items.map((entry) => [entry.media, entry.start, entry.duration, entry.in]),
          },
  };
};

/** A PNG's size from its header, or null when the bytes are not a PNG. */
const pngSize = (bytes: Uint8Array) => {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
};

export class EditFrameService extends Context.Service<
  EditFrameService,
  {
    /** Frame `timelineFrame` of the project's edit, from the cache when nothing under it changed. */
    readonly render: (
      projectId: ProjectId,
      timelineFrame: number,
    ) => Effect.Effect<EditFrameStill, EditUnavailableError | EngineError>;
  }
>()("t3/export/EditFrameService") {}

const make = Effect.fn("EditFrameService.make")(function* (appVersion: string) {
  const edits = yield* EditDocumentService.EditDocumentService;
  const projects = yield* ProjectService.ProjectService;
  const engine = yield* EngineService.EngineService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  // One render at a time: a frame takes a few tenths of a second, and the export may be running.
  const rendering = yield* Semaphore.make(1);

  const unreadable = (projectId: ProjectId) =>
    new EditUnavailableError({
      projectId,
      reason: "unreadable",
      explanation: "Could not read the picture of this frame.",
    });

  const rootOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(project)) {
      return yield* new EditUnavailableError({
        projectId,
        reason: "unknown-project",
        explanation: "This project no longer exists.",
      });
    }
    // The real path: the picture is opened with no link on the way, as the asset routes do.
    return yield* fileSystem
      .realPath(path.resolve(project.value.workspaceRoot))
      .pipe(Effect.mapError(() => unreadable(projectId)));
  });

  /** The picture at its real path, or null when it is missing, a link, or not a PNG of ours. */
  const readFrame = (file: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* openMediaFile(file);
        if (opened === null || opened.info.size > BigInt(MAX_FRAME_BYTES)) return null;
        const bytes = new Uint8Array(yield* Effect.promise(() => opened.handle.readFile()));
        const size = pngSize(bytes);
        return size === null ? null : { ...size, pngBase64: Base64.encode(bytes) };
      }),
    ).pipe(Effect.orElseSucceed(() => null));

  /** Keeps the newest `FRAME_CACHE_FILES` pictures; a file it cannot stat or remove is left. */
  const prune = Effect.fnUntraced(function* (folder: string) {
    const names = (yield* fileSystem.readDirectory(folder)).filter((name) => FRAME_NAME.test(name));
    if (names.length <= FRAME_CACHE_FILES) return;
    const dated = yield* Effect.forEach(names, (name) =>
      fileSystem.stat(path.join(folder, name)).pipe(
        Effect.map((info) => ({
          name,
          written: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
        })),
        Effect.orElseSucceed(() => null),
      ),
    );
    const oldestFirst = dated
      .filter((entry) => entry !== null)
      .toSorted((a, b) => a.written - b.written || a.name.localeCompare(b.name));
    yield* Effect.forEach(oldestFirst.slice(0, -FRAME_CACHE_FILES), (entry) =>
      fileSystem.remove(path.join(folder, entry.name)).pipe(Effect.ignore),
    );
  });

  const render: EditFrameService["Service"]["render"] = Effect.fn("EditFrameService.render")(
    function* (projectId, timelineFrame) {
      const { document } = yield* edits.read(projectId);
      const root = yield* rootOf(projectId);
      // The export's rule: transcripts caption the edit only while no caption track has items.
      const fallbackMedia = new Set(transcriptMediaFor(document, true));
      const loaded =
        fallbackMedia.size === 0
          ? []
          : [
              ...(yield* loadCaptionTranscripts(root, document).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.provideService(Path.Path, path),
              )).transcripts,
            ];
      const transcripts = fallbackTranscripts(
        loaded.filter(([media]) => fallbackMedia.has(media)),
      ).map(([media, transcript]) => ({
        media,
        fps: transcript.fps,
        words: transcript.words.map(({ text, startFrame, endFrame }) => ({
          text,
          startFrame,
          endFrame,
        })),
      }));
      const keyText = yield* encodeKeyInput(
        frameKeyParts(appVersion, document, timelineFrame, transcripts),
      ).pipe(Effect.orDie);
      const key = yield* crypto
        .digest("SHA-256", new TextEncoder().encode(keyText))
        .pipe(Effect.map(Hex.encode), Effect.orDie);
      const folder = path.join(root, CACHE_DIR, "frames");
      const file = path.join(folder, `${key.slice(0, 32)}.png`);

      const cached = yield* readFrame(file);
      if (cached !== null) return { ...cached, timelineFrame };
      const drawn = yield* rendering.withPermit(
        Effect.gen(function* () {
          // A second request for the frame waited for the first one's picture.
          const waited = yield* readFrame(file);
          if (waited !== null) return waited;
          yield* engine.call(
            "edit.frame",
            {
              edit: document,
              projectDir: root,
              timelineFrame,
              outputPath: file,
              maxSide: FRAME_MAX_SIDE,
              ...(transcripts.length > 0 ? { transcripts } : {}),
            },
            EditFrameResult,
          );
          yield* prune(folder).pipe(Effect.ignore);
          return yield* readFrame(file);
        }),
      );
      if (drawn === null) return yield* unreadable(projectId);
      return { ...drawn, timelineFrame };
    },
  );

  return EditFrameService.of({ render });
});

/** The service for one app version: a picture drawn by another version is never served. */
export const layerFor = (appVersion: string) => Layer.effect(EditFrameService, make(appVersion));

export const layer = layerFor(packageJson.version);
