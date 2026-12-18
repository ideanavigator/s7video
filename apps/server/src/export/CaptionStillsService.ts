// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The player's caption stills (S7V-075), drawn with the export's ASS and libass and cached in
 * `.s7cache/captions/`; the player fetches them by key (S7V-079, `captions.md`). The looks'
 * previews are drawn the same way, over the first clip's frame as `edit.frame` draws it
 * (S7V-107), and the agent shows them in the chat by their paths (S7V-099).
 */
import {
  CAPTION_PRESET_NAMES,
  CaptionPresetId,
  CaptionsPreviewResult,
  CaptionsRenderResult,
  type CaptionStillsResult,
  type EditDocument,
  EditFrameResult,
  type EditVideoItem,
  EditUnavailableError,
  type EngineError,
  type ProjectId,
} from "@t3tools/contracts";
import { transcriptCaptionTrackOf } from "@t3tools/shared/captionWords";
import { firstVideoTrack, toRate } from "@t3tools/shared/timelinePlacement";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import packageJson from "../../package.json" with { type: "json" };
import { issueCaptionStillsUrl } from "../assets/AssetAccess.ts";
import { openMediaFile } from "../assets/MediaFile.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { loadCaptionTranscripts } from "../edit/captionTrack.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { captionCacheDir, captionPreviewPath, isCaptionLookName } from "./captionStillFile.ts";
import { fallbackTranscripts, transcriptMediaFor } from "./ExportService.ts";

const encodeKeyInput = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** The quick-call limit, plus room for drawing each word's still on an 8 GB M1 Air. */
const BASE_TIMEOUT_MS = 30_000;
const TIMEOUT_MS_PER_WORD = 100;
/**
 * The previews' frame (S7V-107): drawn at most this size, as the comment pictures are; the look is
 * drawn over it at the canvas and shown 240 px wide, so a bigger frame shows nothing more.
 */
const PREVIEW_FRAME_MAX_SIDE = 960;
/** Frames kept for previews, about 0.5 MB each; the oldest go first, never the one in use. */
const PREVIEW_FRAME_FILES = 20;
/** Raise for a change to how the frame is picked or drawn, so no older frame answers. */
const PREVIEW_FRAME_VERSION = 2;
const PREVIEW_FRAME_NAME = /^[0-9a-f]{32}\.png$/;
/** A pause this long (in seconds) ends the clip's first spoken line. */
const LINE_PAUSE_SECONDS = 0.5;

export interface CaptionLookPreview {
  readonly id: CaptionPresetId;
  readonly name: string;
  /** The preview PNG's real path, or null when it could not be drawn. */
  readonly path: string | null;
}

export class CaptionStillsService extends Context.Service<
  CaptionStillsService,
  {
    readonly stills: (
      projectId: ProjectId,
    ) => Effect.Effect<CaptionStillsResult, EditUnavailableError | EngineError>;
    /** Each look's preview at the edit's canvas; a look that can't be drawn has no picture. */
    readonly previews: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<CaptionLookPreview>, EditUnavailableError>;
  }
>()("t3/export/CaptionStillsService") {}

const wordCount = (document: EditDocument, transcripts: ReadonlyArray<{ words: unknown[] }>) =>
  document.tracks
    .flatMap((track) => (track.kind === "caption" ? track.items : []))
    .reduce((sum, item) => sum + (item.words?.length ?? item.text.split(" ").length), 0) +
  transcripts.reduce((sum, transcript) => sum + transcript.words.length, 0);

type PreviewTranscripts = ReadonlyMap<
  string,
  {
    readonly fps: { readonly num: number; readonly den: number };
    readonly words: ReadonlyArray<{ readonly startFrame: number; readonly endFrame: number }>;
  }
>;

/** The edit's first clip, alone at the start: other tracks, captions and cuts never change it. */
const previewClip = (document: EditDocument) => {
  const track = firstVideoTrack(document);
  const item = [...(track?.items ?? [])]
    .filter((entry) => entry.duration > 0)
    .toSorted((a, b) => a.start - b.start)[0];
  if (track === undefined || item === undefined) return null;
  const alone: EditDocument = {
    ...document,
    tracks: [{ ...track, muted: false, items: [{ ...item, start: 0 }] }],
  };
  return { item, alone };
};

/**
 * The frame of the clip the previews are drawn over: the middle of its first spoken line, or of
 * the clip when it has no words. The key holds only what that frame's pixels depend on.
 */
const previewMoment = (
  appVersion: string,
  document: EditDocument,
  item: EditVideoItem,
  transcripts: PreviewTranscripts,
) => {
  const transcript = transcripts.get(item.media);
  const words = (transcript?.words ?? [])
    .map((word) => ({
      start: Math.max(toRate(word.startFrame, transcript!.fps, document.fps), item.in),
      end: Math.min(toRate(word.endFrame, transcript!.fps, document.fps), item.in + item.duration),
    }))
    .filter((word) => word.end > word.start)
    .toSorted((a, b) => a.start - b.start);
  const pause = (LINE_PAUSE_SECONDS * document.fps.num) / document.fps.den;
  let line = words[0] === undefined ? { start: item.in, end: item.in + item.duration } : words[0];
  for (const word of words.slice(1)) {
    if (word.start - line.end >= pause) break;
    line = { start: line.start, end: Math.max(line.end, word.end) };
  }
  const offset = Math.floor((line.start + line.end - 1) / 2) - item.in;
  const media = document.media.find((entry) => entry.id === item.media);
  return {
    timelineFrame: offset,
    keyParts: [
      PREVIEW_FRAME_VERSION,
      appVersion,
      PREVIEW_FRAME_MAX_SIDE,
      document.fps,
      document.canvas,
      media === undefined
        ? null
        : {
            path: media.path ?? null,
            reference: media.reference ?? null,
            fingerprint: media.fingerprint,
            probe: media.probe,
          },
      item.in + offset,
      item.zoom ?? null,
      item.zoom === undefined ? null : Math.min(offset, item.zoom.rampFrames),
    ],
  };
};

const make = Effect.fn("CaptionStillsService.make")(function* (appVersion: string) {
  const edits = yield* EditDocumentService.EditDocumentService;
  const projects = yield* ProjectService.ProjectService;
  const engine = yield* EngineService.EngineService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  // One render at a time: the player asks again after each change.
  const rendering = yield* Semaphore.make(1);

  const rootOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(project)) {
      return yield* new EditUnavailableError({
        projectId,
        reason: "unknown-project",
        explanation: "This project no longer exists.",
      });
    }
    return path.resolve(project.value.workspaceRoot);
  });

  const unreadable = (projectId: ProjectId) =>
    new EditUnavailableError({
      projectId,
      reason: "unreadable",
      explanation: "Could not read the caption pictures for the player.",
    });

  const stills: CaptionStillsService["Service"]["stills"] = Effect.fn(
    "CaptionStillsService.stills",
  )(function* (projectId) {
    const { document } = yield* edits.read(projectId);
    const root = yield* rootOf(projectId);
    const loaded = yield* loadCaptionTranscripts(root, document).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    // The export's rule: transcripts caption the edit only while no caption track has items.
    const fallbackMedia = new Set(transcriptMediaFor(document, true));
    const transcripts = fallbackTranscripts(
      [...loaded.transcripts].filter(([media]) => fallbackMedia.has(media)),
    ).map(([media, transcript]) => ({ media, fps: transcript.fps, words: [...transcript.words] }));
    const labelOf = (id: string) => {
      const media = document.media.find((entry) => entry.id === id);
      return media?.label ?? path.basename(media?.path ?? media?.reference ?? id);
    };
    // Clips whose captions can't follow the edit: under the transcript track, or in the fallback.
    const missing =
      transcriptCaptionTrackOf(document) !== undefined || fallbackMedia.size > 0
        ? loaded.missing.map(labelOf)
        : [];
    const drawable =
      transcripts.length > 0 ||
      document.tracks.some(
        (track) => track.kind === "caption" && track.muted !== true && track.items.length > 0,
      );
    const { width, height } = document.canvas;
    if (!drawable) {
      return {
        key: "none",
        width,
        height,
        chunks: [],
        folder: "",
        stillsUrl: "",
        stills: [],
        missing,
      };
    }
    const cacheDir = captionCacheDir(path, root);
    const timeout = Duration.millis(
      BASE_TIMEOUT_MS + TIMEOUT_MS_PER_WORD * wordCount(document, transcripts),
    );
    const rendered = yield* rendering.withPermit(
      engine.call(
        "captions.render",
        { edit: document, cacheDir, ...(transcripts.length > 0 ? { transcripts } : {}) },
        CaptionsRenderResult,
        timeout,
      ),
    );
    // The route serves only the engine's own names; anything else would show as a blank still.
    if (!isCaptionLookName(rendered.folder)) return yield* unreadable(projectId);
    const names = [...new Set(rendered.chunks.map((chunk) => path.basename(chunk.png)))];
    const at = new Map(names.map((name, number) => [name, number]));
    const chunks = rendered.chunks.map((chunk) => ({
      start: chunk.start,
      end: chunk.end,
      still: at.get(path.basename(chunk.png))!,
    }));
    // The look folder and the chunks name everything the player shows.
    const keyText = yield* encodeKeyInput([rendered.folder, rendered.chunks]).pipe(Effect.orDie);
    const keyBytes = new TextEncoder().encode(keyText);
    const key = yield* crypto
      .digest("SHA-256", keyBytes)
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    const stillsUrl = yield* issueCaptionStillsUrl(projectId, rendered.folder).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
      Effect.mapError(() => unreadable(projectId)),
    );
    return {
      key: chunks.length === 0 ? "none" : key,
      width: rendered.width,
      height: rendered.height,
      chunks,
      folder: rendered.folder,
      stillsUrl,
      stills: names,
      missing,
    };
  });

  /** Keeps the newest `PREVIEW_FRAME_FILES` frames and `keep`; a file it cannot stat stays. */
  const pruneFrames = Effect.fnUntraced(function* (folder: string, keep: string) {
    const names = (yield* fileSystem.readDirectory(folder)).filter(
      (name) => PREVIEW_FRAME_NAME.test(name) && name !== keep,
    );
    if (names.length < PREVIEW_FRAME_FILES) return;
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
    yield* Effect.forEach(oldestFirst.slice(0, -(PREVIEW_FRAME_FILES - 1)), (entry) =>
      fileSystem.remove(path.join(folder, entry.name)).pipe(Effect.ignore),
    );
  });

  /** Whether `file` is a regular file of ours: a link swapped in for it is never drawn from. */
  const isOurFile = (file: string) =>
    Effect.scoped(openMediaFile(file).pipe(Effect.map((opened) => opened !== null))).pipe(
      Effect.orElseSucceed(() => false),
    );

  /**
   * The first clip's frame for the previews, drawn once per clip and moment, or null when the edit
   * has no clip or the frame can't be drawn: the looks then show on S7V-099's grey card.
   */
  const previewFrame = Effect.fnUntraced(function* (root: string, document: EditDocument) {
    const clip = previewClip(document);
    if (clip === null) return null;
    const loaded = yield* loadCaptionTranscripts(root, clip.alone).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.map((found) => found.transcripts),
      Effect.orElseSucceed(() => new Map()),
    );
    const moment = previewMoment(appVersion, document, clip.item, loaded);
    const keyText = yield* encodeKeyInput(moment.keyParts).pipe(Effect.orDie);
    const key = yield* crypto
      .digest("SHA-256", new TextEncoder().encode(keyText))
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    // At its real path: `openMediaFile` refuses a path with a link on the way.
    const realRoot = yield* fileSystem.realPath(root);
    const folder = path.join(captionCacheDir(path, realRoot), "previews", "frames");
    const name = `${key.slice(0, 32)}.png`;
    const file = path.join(folder, name);
    if (yield* isOurFile(file)) return file;
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    yield* engine.call(
      "edit.frame",
      {
        edit: clip.alone,
        projectDir: root,
        timelineFrame: moment.timelineFrame,
        outputPath: file,
        maxSide: PREVIEW_FRAME_MAX_SIDE,
      },
      EditFrameResult,
    );
    yield* pruneFrames(folder, name).pipe(Effect.ignore);
    return (yield* isOurFile(file)) ? file : null;
  });

  const previews: CaptionStillsService["Service"]["previews"] = Effect.fn(
    "CaptionStillsService.previews",
  )(function* (projectId) {
    const { document } = yield* edits.read(projectId);
    const root = yield* rootOf(projectId);
    const cacheDir = captionCacheDir(path, root);
    const { width, height } = document.canvas;
    const background = yield* rendering.withPermit(
      previewFrame(root, document).pipe(Effect.orElseSucceed(() => null)),
    );
    const draw = (preset: CaptionPresetId, over: string | null) =>
      rendering.withPermit(
        engine.call(
          "captions.preview",
          { preset, width, height, cacheDir, ...(over === null ? {} : { background: over }) },
          CaptionsPreviewResult,
        ),
      );
    return yield* Effect.forEach(CaptionPresetId.literals, (id) =>
      (background === null
        ? draw(id, null)
        : // A frame the engine can't read still leaves the look its grey card.
          draw(id, background).pipe(Effect.catch(() => draw(id, null)))
      ).pipe(
        Effect.flatMap((drawn) => captionPreviewPath(projectId, drawn.folder, drawn.png)),
        Effect.provideService(ProjectService.ProjectService, projects),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        // No libass, or a failed draw: the look is named without its picture.
        Effect.orElseSucceed(() => null),
        Effect.map((path): CaptionLookPreview => ({ id, name: CAPTION_PRESET_NAMES[id], path })),
      ),
    );
  });

  return CaptionStillsService.of({ stills, previews });
});

/** The service for one app version: a preview frame drawn by another version is never used. */
const layerFor = (appVersion: string) => Layer.effect(CaptionStillsService, make(appVersion));

export const layer = layerFor(packageJson.version);
