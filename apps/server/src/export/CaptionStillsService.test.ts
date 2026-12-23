// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- The fake engine writes stills; the test writes a clip and its transcript.
/**
 * S7V-075: the player's caption stills are the captions the export burns in: the caption track's
 * (S7V-179: no track, no captions). The engine is faked here, keeping
 * one still per text as the real one does; `test_captions.py` covers the real drawing and cache.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CAPTION_LOOK_PARTS,
  CaptionPresetId,
  CaptionStillsResult,
  EngineError,
  type EditOp,
  type ProjectId,
  type Transcript,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as CaptionStillsService from "./CaptionStillsService.ts";

interface RenderParams {
  readonly edit: {
    readonly tracks: ReadonlyArray<{
      readonly kind: string;
      readonly muted?: boolean;
      readonly items: ReadonlyArray<{ start: number; duration: number; text: string }>;
    }>;
  };
  readonly cacheDir: string;
  readonly transcripts?: ReadonlyArray<{
    readonly media: string;
    readonly words: ReadonlyArray<{ text: string; startFrame: number; endFrame: number }>;
  }>;
}

interface Calls {
  readonly renders: Array<RenderParams>;
  drawn: number;
  /** The bytes of a new still; a short marker by default. */
  stillBytes?: (text: string) => Uint8Array;
  /** S7V-037: the looks asked for a preview, and the one whose drawing fails. */
  readonly previews?: Array<string>;
  failPreview?: string;
  /** S7V-107: each preview's `background`, and the frames `edit.frame` was asked to draw. */
  readonly backgrounds?: Array<unknown>;
  readonly frames?: Array<Record<string, unknown>>;
  failFrame?: boolean;
  /** S7V-107: every look fails when drawn over a frame, as over an unreadable one. */
  failOverFrame?: boolean;
}

const sha = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
/** Named as the engine names them: 32 hex digits for the look, and for each text. */
const LOOK = sha("look").slice(0, 32);
const stillName = (text: string) => `${sha(text).slice(0, 32)}.png`;

/** Answers `captions.render` as the engine does: the track's chunks, else the transcripts'. */
/** Answers `captions.preview` as the engine does: a PNG in the look's folder, by look. */
const previewOf = (calls: Calls, params: Record<string, unknown>) => {
  const preset = String(params["preset"]);
  calls.previews?.push(preset);
  calls.backgrounds?.push(params["background"]);
  if (preset === calls.failPreview) return null;
  if (calls.failOverFrame === true && params["background"] !== undefined) return null;
  const folder = sha(`look ${preset}`).slice(0, 32);
  const png = `preview-${sha(preset).slice(0, 16)}.png`;
  const file = NodePath.join(String(params["cacheDir"]), "previews", folder, png);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  // Drawn only when missing, as the engine does.
  if (!NodeFS.existsSync(file)) NodeFS.writeFileSync(file, `png:${preset}`);
  return { folder, png };
};

const fakeEngine = (calls: Calls) =>
  Layer.mock(EngineService.EngineService)({
    call: (method, params, success) =>
      Effect.gen(function* () {
        if (method === "captions.preview") {
          const preview = previewOf(calls, params);
          if (preview === null) {
            return yield* new EngineError({
              reason: "missing_tool",
              method,
              tool: "ffmpeg",
              feature: "libass",
            });
          }
          return yield* Schema.decodeEffect(success)(preview).pipe(Effect.orDie);
        }
        if (method === "edit.frame") {
          calls.frames?.push(params);
          if (calls.failFrame === true) {
            return yield* new EngineError({ reason: "rpc_error", method, rpcMessage: "no frame" });
          }
          NodeFS.writeFileSync(String(params["outputPath"]), `frame:${params["timelineFrame"]}`);
          return yield* Schema.decodeEffect(success)({
            path: params["outputPath"],
            timelineFrame: params["timelineFrame"],
            width: 540,
            height: 960,
          }).pipe(Effect.orDie);
        }
        const input = params as unknown as RenderParams;
        calls.renders.push(input);
        const items = input.edit.tracks
          .filter((track) => track.kind === "caption" && track.muted !== true)
          .flatMap((track) => track.items);
        const hasItems = input.edit.tracks.some(
          (track) => track.kind === "caption" && track.items.length > 0,
        );
        const chunks = hasItems
          ? items.map((item) => ({
              start: item.start,
              end: item.start + item.duration,
              text: item.text,
            }))
          : (input.transcripts ?? []).flatMap((transcript) =>
              transcript.words.map((word) => ({
                start: word.startFrame,
                end: word.endFrame,
                text: word.text,
              })),
            );
        const folder = NodePath.join(input.cacheDir, LOOK);
        NodeFS.mkdirSync(folder, { recursive: true });
        for (const text of new Set(chunks.map((chunk) => chunk.text))) {
          const file = NodePath.join(folder, stillName(text));
          if (NodeFS.existsSync(file)) continue;
          NodeFS.writeFileSync(file, calls.stillBytes?.(text) ?? `png:${text}`);
          calls.drawn += 1;
        }
        return yield* Schema.decodeEffect(success)({
          width: 1080,
          height: 1920,
          folder: LOOK,
          drawn: 0,
          chunks: chunks.map((chunk) => ({
            start: chunk.start,
            end: chunk.end,
            png: stillName(chunk.text),
          })),
        }).pipe(Effect.orDie);
      }),
  });

const clip = Buffer.from("a talking-head clip");
const clipFingerprint = { sha256: sha(clip.toString()), size: clip.length };

const media = {
  id: "cam",
  kind: "video",
  path: "assets/cam.mp4",
  label: "cam.mp4",
  fingerprint: clipFingerprint,
  probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
} as const;

/** `spoken` replaces the transcript's words and rate: [text, start, end] at `fps`. */
const writeClip = (
  root: string,
  transcribed: boolean,
  spoken?: { readonly fps: number; readonly words: ReadonlyArray<[string, number, number]> },
) => {
  NodeFS.mkdirSync(NodePath.join(root, "assets"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, "assets", "cam.mp4"), clip);
  if (!transcribed) return;
  const words: ReadonlyArray<[string, number, number]> = spoken?.words ?? [
    ["hello", 0, 10],
    ["there", 12, 20],
  ];
  const transcript: Transcript = {
    transcriptVersion: 1,
    mediaFingerprint: clipFingerprint,
    model: "test",
    revision: "test",
    fps: { num: spoken?.fps ?? 30, den: 1 },
    durationFrames: 900,
    words: words.map(([text, startFrame, endFrame]) => ({
      text,
      startFrame,
      endFrame,
      confidence: 1,
      speaker: "S1",
    })),
    createdAt: "2026-11-09T00:00:00.000Z",
  };
  const dir = NodePath.join(root, ".s7cache", "transcripts");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, `${clipFingerprint.sha256}.json`),
    JSON.stringify(transcript),
  );
};

/** S7V-109: a second clip whose transcript says (`found`) whether its picture shows captions. */
const burnt = Buffer.from("a clip with captions in its picture");
const burntFingerprint = { sha256: sha(burnt.toString()), size: burnt.length };
const burntMedia = {
  ...media,
  id: "burnt",
  path: "assets/burnt.mp4",
  label: "burnt.mp4",
  fingerprint: burntFingerprint,
} as const;
const writeBurnt = (root: string, found: boolean) => {
  NodeFS.mkdirSync(NodePath.join(root, "assets"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, "assets", "burnt.mp4"), burnt);
  const transcript: Transcript = {
    transcriptVersion: 1,
    mediaFingerprint: burntFingerprint,
    model: "test",
    revision: "test",
    fps: { num: 30, den: 1 },
    durationFrames: 900,
    words: [{ text: "theirs", startFrame: 0, endFrame: 10, confidence: 1, speaker: "S1" }],
    createdAt: "2026-11-09T00:00:00.000Z",
    burnedInCaptions: found
      ? { found: true, confidence: 0.9, region: { y0: 0.7, y1: 0.8 } }
      : { found: false, confidence: 0 },
  };
  const dir = NodePath.join(root, ".s7cache", "transcripts");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, `${burntFingerprint.sha256}.json`),
    JSON.stringify(transcript),
  );
};
/** The plain clip, then the burnt one after it. */
const twoClips: ReadonlyArray<EditOp> = [
  { _tag: "putMedia", media },
  { _tag: "putMedia", media: burntMedia },
  {
    _tag: "addTrack",
    track: {
      kind: "video",
      id: "V1",
      items: [
        { id: "v1", media: "cam", start: 0, duration: 90, in: 0 },
        { id: "v2", media: "burnt", start: 90, duration: 90, in: 0 },
      ],
    },
  },
];

const video: ReadonlyArray<EditOp> = [
  { _tag: "putMedia", media },
  {
    _tag: "addTrack",
    track: {
      kind: "video",
      id: "V1",
      items: [{ id: "v1", media: "cam", start: 0, duration: 90, in: 0 }],
    },
  },
];
/** A caption track written by hand: never rebuilt from the transcripts. */
const captionTrack: EditOp = { _tag: "addTrack", track: { kind: "caption", id: "C1", items: [] } };
/** The track "add captions" writes, with items that name their clip. */
const transcriptTrack: EditOp = {
  _tag: "addTrack",
  track: { kind: "caption", id: "C1", metadata: { s7: { source: "transcript" } }, items: [] },
};

const captions = (texts: ReadonlyArray<string>, metadata?: { s7: { media: string } }): EditOp => ({
  _tag: "setCaptions",
  trackId: "C1",
  captions: texts.map((text, index) => ({
    start: index * 20,
    duration: 15,
    text,
    ...(metadata === undefined ? {} : { metadata }),
  })),
});

/** S7V-075's measured 10-minute talk: 534 chunks over 452 texts, about 21 KB per PNG still. */
const TEN_MINUTES = 10 * 60 * 30;
const LONG_CHUNKS = 534;
const LONG_TEXTS = 452;
const longEdit: ReadonlyArray<EditOp> = [
  { _tag: "putMedia", media: { ...media, probe: { ...media.probe, durationFrames: TEN_MINUTES } } },
  {
    _tag: "addTrack",
    track: {
      kind: "video",
      id: "V1",
      items: [{ id: "v1", media: "cam", start: 0, duration: TEN_MINUTES, in: 0 }],
    },
  },
  captionTrack,
  {
    _tag: "setCaptions",
    trackId: "C1",
    captions: Array.from({ length: LONG_CHUNKS }, (_, index) => ({
      start: index * 33,
      duration: 30,
      text: `spoken words number ${index % LONG_TEXTS}`,
    })),
  },
];

const withStills = <A, E>(
  body: (input: {
    readonly projectId: ProjectId;
    readonly root: string;
    readonly calls: Calls;
    readonly edits: EditDocumentService.EditDocumentService["Service"];
    readonly stills: CaptionStillsService.CaptionStillsService["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-stills-" });
    const calls: Calls = { renders: [], drawn: 0 };
    return yield* Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const created = yield* folders.createNamedProject({ name: "Stills test" });
      return yield* body({
        projectId: created.projectId,
        root: created.workspaceRoot,
        calls,
        edits: yield* EditDocumentService.EditDocumentService,
        stills: yield* CaptionStillsService.CaptionStillsService,
      });
    }).pipe(
      Effect.provide(
        CaptionStillsService.layer.pipe(
          Layer.provide(fakeEngine(calls)),
          Layer.provide(ServerSecretStore.layer),
          Layer.provideMerge(layerEditTest(baseDir)),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const apply = (
  edits: EditDocumentService.EditDocumentService["Service"],
  projectId: ProjectId,
  ops: ReadonlyArray<EditOp>,
) =>
  edits
    .read(projectId)
    .pipe(
      Effect.flatMap((snapshot) =>
        edits.apply(projectId, ops, { origin: "agent", baseRevision: snapshot.revision }),
      ),
    );

const encodeReply = Schema.encodeSync(CaptionStillsResult);
const replyBytes = (result: CaptionStillsResult) =>
  Buffer.byteLength(JSON.stringify(encodeReply(result)));

/** The stills the reply names, read where the asset route serves them from. */
const decoded = (root: string, result: CaptionStillsResult) =>
  result.stills.map((name) =>
    NodeFS.readFileSync(NodePath.join(root, ".s7cache", "captions", result.folder, name), "utf8"),
  );

describe("CaptionStillsService (S7V-075)", () => {
  it.effect("serves the track's stills, one per text, and serves undo without drawing", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, true);
        yield* apply(edits, projectId, [
          ...video,
          captionTrack,
          captions(["hello there", "again", "hello there"]),
        ]);
        const first = yield* stills.stills(projectId);
        assert.deepStrictEqual(first.chunks, [
          { start: 0, end: 15, still: 0 },
          { start: 20, end: 35, still: 1 },
          { start: 40, end: 55, still: 0 },
        ]);
        assert.deepStrictEqual(decoded(root, first), ["png:hello there", "png:again"]);
        // S7V-079: the reply names the stills, and one signed URL serves the look's folder.
        assert.strictEqual(first.folder, LOOK);
        assert.match(first.stillsUrl, /^\/api\/assets\/[\w-]+\.[\w-]+\/$/);
        assert.deepStrictEqual(first.missing, []);
        // A track with items never sends the transcripts.
        assert.isUndefined(calls.renders[0]!.transcripts);
        assert.strictEqual(calls.renders[0]!.cacheDir, NodePath.join(root, ".s7cache", "captions"));
        assert.strictEqual(calls.drawn, 2);

        yield* apply(edits, projectId, [captions(["new words"])]);
        const changed = yield* stills.stills(projectId);
        assert.notStrictEqual(changed.key, first.key);
        assert.strictEqual(calls.drawn, 3);
        yield* edits.undo(projectId);
        assert.deepStrictEqual(yield* stills.stills(projectId), first);
        assert.strictEqual(calls.drawn, 3);
      }),
    ),
  );

  // S7V-179 (PO, 2026-12-23): captions show only when the editor asked for them (a caption
  // track with items), whether or not a clip has a transcript.
  it.effect("S7V-179: with no caption items, a transcript alone shows no captions", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, true);
        yield* apply(edits, projectId, video);
        const none = yield* stills.stills(projectId);
        assert.deepStrictEqual(
          { key: none.key, chunks: none.chunks, missing: none.missing },
          { key: "none", chunks: [], missing: [] },
        );
        yield* apply(edits, projectId, [transcriptTrack]);
        assert.deepStrictEqual((yield* stills.stills(projectId)).chunks, []);
        assert.strictEqual(calls.renders.length, 0);
      }),
    ),
  );

  it.effect("S7V-179: a never-transcribed clip isn't missing while nobody asked for captions", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        yield* apply(edits, projectId, video);
        assert.deepStrictEqual((yield* stills.stills(projectId)).missing, []);
        // An empty "add captions" track has no captions to follow the cut either.
        yield* apply(edits, projectId, [transcriptTrack]);
        assert.deepStrictEqual((yield* stills.stills(projectId)).missing, []);
        assert.strictEqual(calls.renders.length, 0);
      }),
    ),
  );

  it.effect("S7V-109: a burned-in clip the caption track covers keeps its captions", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, true);
        writeBurnt(root, true);
        yield* apply(edits, projectId, twoClips);
        // The user said yes: the transcript track captions it, so the track's items show.
        yield* apply(edits, projectId, [
          transcriptTrack,
          captions(["ours over theirs"], { s7: { media: "burnt" } }),
        ]);
        const result = yield* stills.stills(projectId);
        assert.deepStrictEqual(decoded(root, result), ["png:ours over theirs"]);
        assert.isUndefined(calls.renders[0]!.transcripts);
      }),
    ),
  );

  it.effect("S7V-109: with only a burned-in clip and no caption track, nothing is drawn", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeBurnt(root, true);
        yield* apply(edits, projectId, [
          { _tag: "putMedia", media: burntMedia },
          {
            _tag: "addTrack",
            track: {
              kind: "video",
              id: "V1",
              items: [{ id: "v1", media: "burnt", start: 0, duration: 90, in: 0 }],
            },
          },
        ]);
        const result = yield* stills.stills(projectId);
        assert.deepStrictEqual(
          { key: result.key, chunks: result.chunks },
          { key: "none", chunks: [] },
        );
        assert.strictEqual(calls.renders.length, 0);
      }),
    ),
  );

  it.effect("names a captioned clip whose transcript can't be read any more", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        yield* apply(edits, projectId, video);
        yield* apply(edits, projectId, [
          transcriptTrack,
          captions(["kept words"], { s7: { media: "cam" } }),
        ]);
        const result = yield* stills.stills(projectId);
        assert.deepStrictEqual(result.missing, [{ name: "cam.mp4", transcribedBefore: true }]);
        assert.deepStrictEqual(decoded(root, result), ["png:kept words"]);
        assert.strictEqual(calls.renders.length, 1);
      }),
    ),
  );

  it.effect("S7V-179: in a captioned edit, names a clip that was never transcribed", () =>
    withStills(({ projectId, root, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, true);
        NodeFS.writeFileSync(NodePath.join(root, "assets", "burnt.mp4"), burnt);
        yield* apply(edits, projectId, twoClips);
        yield* apply(edits, projectId, [
          transcriptTrack,
          captions(["hello there"], { s7: { media: "cam" } }),
        ]);
        const result = yield* stills.stills(projectId);
        assert.deepStrictEqual(result.missing, [{ name: "burnt.mp4", transcribedBefore: false }]);
      }),
    ),
  );

  it.effect("a muted caption track, or nothing to caption, calls no engine", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        yield* apply(edits, projectId, video);
        const none = yield* stills.stills(projectId);
        assert.deepStrictEqual({ chunks: none.chunks, key: none.key }, { chunks: [], key: "none" });
        yield* apply(edits, projectId, [
          captionTrack,
          captions(["hello"]),
          { _tag: "setTrackProps", trackId: "C1", props: { muted: true } },
        ]);
        assert.deepStrictEqual((yield* stills.stills(projectId)).stills, []);
        assert.strictEqual(calls.renders.length, 0);
      }),
    ),
  );

  it("S7V-037: the app's caption looks are the engine's style files", () => {
    const styles = NodePath.join(
      import.meta.dirname,
      "../../../../packages/engine/src/s7engine/styles/captions",
    );
    const files = NodeFS.readdirSync(styles)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length));
    assert.deepStrictEqual(files.toSorted(), [...CaptionPresetId.literals].toSorted());
    // S7V-099: the parts a custom colour can change are the ones each style file draws.
    for (const id of CaptionPresetId.literals) {
      const style = JSON.parse(NodeFS.readFileSync(NodePath.join(styles, `${id}.json`), "utf8"));
      const parts = (["box", "highlight"] as const).filter((part) => part in style);
      assert.deepStrictEqual(parts, [...CAPTION_LOOK_PARTS[id]], id);
    }
  });

  // S7V-037: the highlighted look draws one still per word being said, so the reply has an entry
  // per word: at most 4 per chunk (the looks' maxWords), each word state its own still.
  it.effect("S7V-037: the 10-minute reply in the highlighted look stays under 200 KB", (context) =>
    withStills(({ projectId, root, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        const states = LONG_CHUNKS * 4;
        yield* apply(edits, projectId, [
          ...longEdit.slice(0, 3),
          {
            _tag: "setCaptions",
            trackId: "C1",
            captions: Array.from({ length: states }, (_, index) => ({
              start: index * 8,
              duration: 8,
              text: `spoken words number ${index % (LONG_TEXTS * 4)}`,
            })),
          },
        ]);
        const result = yield* stills.stills(projectId);
        assert.strictEqual(result.chunks.length, states);
        assert.strictEqual(result.stills.length, LONG_TEXTS * 4);
        const bytes = replyBytes(result);
        yield* Effect.promise(() =>
          context.annotate(
            `captions.stills for 10 minutes, one entry per word: ${states} entries, ${result.stills.length} stills, ${(bytes / 1000).toFixed(1)} KB`,
          ),
        );
        assert.isBelow(bytes, 200_000);
      }),
    ),
  );

  it.effect(
    "S7V-099: each look's preview by its real path, or its name alone when it can't be drawn",
    () =>
      withStills(({ projectId, root, calls, edits, stills }) =>
        Effect.gen(function* () {
          writeClip(root, false);
          yield* apply(edits, projectId, video);
          const asked: Array<string> = [];
          Object.assign(calls, { previews: asked, failPreview: "s7-minimal" });
          const previewPath = (preset: string) =>
            NodePath.join(
              NodeFS.realpathSync(root),
              ".s7cache",
              "captions",
              "previews",
              sha(`look ${preset}`).slice(0, 32),
              `preview-${sha(preset).slice(0, 16)}.png`,
            );
          const previews = yield* stills.previews(projectId);
          // The look that fails over the clip's frame is asked once more, on the grey card.
          assert.deepStrictEqual(asked, [
            "s7-neutral",
            "s7-box",
            "s7-karaoke",
            "s7-minimal",
            "s7-minimal",
          ]);
          assert.deepStrictEqual(previews, [
            { id: "s7-neutral", name: "Plain", path: previewPath("s7-neutral") },
            { id: "s7-box", name: "Boxed", path: previewPath("s7-box") },
            { id: "s7-karaoke", name: "Highlighted word", path: previewPath("s7-karaoke") },
            { id: "s7-minimal", name: "Minimal", path: null },
          ]);
          assert.strictEqual(NodeFS.readFileSync(previews[1]!.path!, "utf8"), "png:s7-box");
          // A preview swapped for a link is never shown: it could point anywhere on the machine.
          const secret = NodePath.join(root, "secret.txt");
          NodeFS.writeFileSync(secret, "not a preview");
          NodeFS.rmSync(previewPath("s7-box"));
          NodeFS.symlinkSync(secret, previewPath("s7-box"));
          const again = yield* stills.previews(projectId);
          assert.deepStrictEqual(
            again.map((entry) => [entry.id, entry.path]),
            [
              ["s7-neutral", previewPath("s7-neutral")],
              ["s7-box", null],
              ["s7-karaoke", previewPath("s7-karaoke")],
              ["s7-minimal", null],
            ],
          );
        }),
      ),
  );

  it.effect(
    "S7V-107: the looks are drawn over the first clip's first spoken line, once per clip and moment",
    () =>
      withStills(({ projectId, root, calls, edits, stills }) =>
        Effect.gen(function* () {
          writeClip(root, true);
          writeBurnt(root, false);
          yield* apply(edits, projectId, twoClips);
          const frames: Array<Record<string, unknown>> = [];
          const backgrounds: Array<unknown> = [];
          Object.assign(calls, { frames, backgrounds });
          const framesDir = NodePath.join(root, ".s7cache", "captions", "previews", "frames");
          const drawn = () =>
            frames.map((frame) => {
              const edit = frame["edit"] as {
                readonly tracks: ReadonlyArray<{
                  readonly kind: string;
                  readonly items: ReadonlyArray<{ media: string; start: number; in: number }>;
                }>;
              };
              return {
                tracks: edit.tracks.map((track) => [
                  track.kind,
                  track.items.map((item) => [item.media, item.start, item.in]),
                ]),
                timelineFrame: frame["timelineFrame"],
                maxSide: frame["maxSide"],
                transcripts: frame["transcripts"],
              };
            });

          // "hello" (0-10) and "there" (12-20) are one line: its middle is frame 9.
          yield* stills.previews(projectId);
          assert.deepStrictEqual(drawn(), [
            {
              tracks: [["video", [["cam", 0, 0]]]],
              timelineFrame: 9,
              maxSide: 960,
              transcripts: undefined,
            },
          ]);
          const first = String(frames[0]!["outputPath"]);
          assert.strictEqual(NodePath.dirname(first), NodeFS.realpathSync(framesDir));
          assert.deepStrictEqual(backgrounds, [first, first, first, first]);

          // Captions, or a trim elsewhere, keep the frame.
          yield* apply(edits, projectId, [transcriptTrack, captions(["hello there"])]);
          yield* apply(edits, projectId, [
            { _tag: "trimItem", itemId: "v2", edge: "end", frame: 150 },
          ]);
          yield* stills.previews(projectId);
          assert.strictEqual(frames.length, 1);
          assert.deepStrictEqual(backgrounds.slice(4), [first, first, first, first]);

          // A trim that cuts the words out: the clip's middle, (30 + 90 - 1) / 2 - 30.
          yield* apply(edits, projectId, [
            { _tag: "trimItem", itemId: "v1", edge: "start", frame: 30 },
          ]);
          yield* stills.previews(projectId);
          assert.deepStrictEqual(drawn()[1], {
            tracks: [["video", [["cam", 0, 30]]]],
            timelineFrame: 29,
            maxSide: 960,
            transcripts: undefined,
          });

          // A new first clip draws its own frame: "theirs" (0-10) has its middle at 4.
          yield* apply(edits, projectId, [{ _tag: "deleteItem", itemIds: ["v1"], ripple: true }]);
          yield* stills.previews(projectId);
          assert.deepStrictEqual(drawn()[2]?.tracks, [["video", [["burnt", 0, 0]]]]);
          assert.strictEqual(drawn()[2]?.timelineFrame, 4);
          assert.strictEqual(new Set(frames.map((frame) => frame["outputPath"])).size, 3);
          assert.deepStrictEqual(backgrounds.slice(-4), Array(4).fill(frames[2]!["outputPath"]));
        }),
      ),
  );

  it.effect(
    "S7V-107: a pause of half a second ends the line, at the transcript's own rate, within the trim",
    () =>
      withStills(({ projectId, root, calls, edits, stills }) =>
        Effect.gen(function* () {
          // At 60 fps: "one" 0-10 and "two" 12-20 in the edit's frames, then "three" 15 frames
          // (half a second at 30 fps) after "two" ends.
          writeClip(root, true, {
            fps: 60,
            words: [
              ["one", 0, 20],
              ["two", 24, 40],
              ["three", 70, 100],
            ],
          });
          yield* apply(edits, projectId, video);
          const frames: Array<Record<string, unknown>> = [];
          Object.assign(calls, { frames });
          // The line is 0-20, so frame 9; across the pause it would be 24, at 30 fps 19.
          yield* stills.previews(projectId);
          assert.strictEqual(frames[0]?.["timelineFrame"], 9);

          // Trimmed to frame 5, inside "one": the line is 5-20, its middle 12, so 7 into the clip.
          yield* apply(edits, projectId, [
            { _tag: "trimItem", itemId: "v1", edge: "start", frame: 5 },
          ]);
          yield* stills.previews(projectId);
          assert.strictEqual(frames[1]?.["timelineFrame"], 7);
        }),
      ),
  );

  it.effect("S7V-107: only what the frame shows draws it again", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        yield* apply(edits, projectId, video);
        const frames: Array<Record<string, unknown>> = [];
        Object.assign(calls, { frames });
        yield* stills.previews(projectId);
        yield* apply(edits, projectId, [
          { _tag: "setItemProps", itemId: "v1", props: { gainDb: -6, label: "Intro" } },
          { _tag: "putMedia", media: { ...media, label: "renamed.mp4" } },
        ]);
        yield* stills.previews(projectId);
        assert.strictEqual(frames.length, 1);

        const zoom = { scale: 1.5, anchorX: 0.5, anchorY: 0.5, rampFrames: 0 };
        yield* apply(edits, projectId, [{ _tag: "setItemProps", itemId: "v1", props: { zoom } }]);
        yield* stills.previews(projectId);
        assert.strictEqual(frames.length, 2);
        assert.notStrictEqual(frames[1]?.["outputPath"], frames[0]?.["outputPath"]);
      }),
    ),
  );

  it.effect("S7V-107: with no clip, or no frame, the looks show on the grey card", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        const frames: Array<Record<string, unknown>> = [];
        const backgrounds: Array<unknown> = [];
        Object.assign(calls, { previews: [], frames, backgrounds });
        const noClip = yield* stills.previews(projectId);
        assert.deepStrictEqual(frames, []);
        assert.deepStrictEqual(backgrounds, [undefined, undefined, undefined, undefined]);
        assert.isTrue(noClip.every((preview) => preview.path !== null));

        writeClip(root, false);
        yield* apply(edits, projectId, video);
        calls.failFrame = true;
        const failed = yield* stills.previews(projectId);
        assert.strictEqual(frames.length, 1);
        assert.deepStrictEqual(backgrounds.slice(4), [undefined, undefined, undefined, undefined]);
        assert.isTrue(failed.every((preview) => preview.path !== null));

        // A frame the engine draws but can't read: each look is drawn again on the card.
        Object.assign(calls, { failFrame: false, failOverFrame: true });
        const overFrame = yield* stills.previews(projectId);
        const frame = frames.at(-1)!["outputPath"];
        assert.deepStrictEqual(backgrounds.slice(8), [
          frame,
          undefined,
          frame,
          undefined,
          frame,
          undefined,
          frame,
          undefined,
        ]);
        assert.isTrue(overFrame.every((preview) => preview.path !== null));
      }),
    ),
  );

  it.effect("S7V-107: keeps the newest frames and never the one in use", () =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        yield* apply(edits, projectId, video);
        const frames: Array<Record<string, unknown>> = [];
        Object.assign(calls, { frames });
        const framesDir = NodePath.join(root, ".s7cache", "captions", "previews", "frames");
        NodeFS.mkdirSync(framesDir, { recursive: true });
        const old = Array.from({ length: 25 }, (_, index) => {
          const file = NodePath.join(framesDir, `${sha(`old ${index}`).slice(0, 32)}.png`);
          NodeFS.writeFileSync(file, "old frame");
          // Newer than the frame drawn next, so the one in use is the oldest of all.
          NodeFS.utimesSync(file, 4_000_000_000 + index, 4_000_000_000 + index);
          return file;
        });
        const other = NodePath.join(framesDir, "notes.txt");
        NodeFS.writeFileSync(other, "not a frame");
        yield* stills.previews(projectId);
        const inUse = NodePath.basename(String(frames[0]!["outputPath"]));
        const left = NodeFS.readdirSync(framesDir).toSorted();
        assert.strictEqual(left.length, 21);
        assert.include(left, inUse);
        assert.include(left, "notes.txt");
        // The 19 newest old ones stay.
        assert.deepStrictEqual(
          old.filter((file) => NodeFS.existsSync(file)),
          old.slice(-19),
        );
      }),
    ),
  );

  it.effect("S7V-079: the reply for a 10-minute edit stays under 200 KB", (context) =>
    withStills(({ projectId, root, calls, edits, stills }) =>
      Effect.gen(function* () {
        writeClip(root, false);
        calls.stillBytes = () => NodeCrypto.randomBytes(21_000);
        yield* apply(edits, projectId, longEdit);
        const result = yield* stills.stills(projectId);
        assert.strictEqual(result.chunks.length, LONG_CHUNKS);
        assert.strictEqual(calls.drawn, LONG_TEXTS);
        const bytes = replyBytes(result);
        // Shown in the test report: the size S7V-079's AC-1 records.
        yield* Effect.promise(() =>
          context.annotate(
            `captions.stills for 10 minutes: ${LONG_CHUNKS} chunks, ${LONG_TEXTS} stills, ${(bytes / 1000).toFixed(1)} KB`,
          ),
        );
        assert.isBelow(bytes, 200_000);
      }),
    ),
  );
});
