// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- The fake engine writes pictures; the tests plant files in the cache and make a clip.
/**
 * S7V-082: a frame's picture is drawn once and read back until something under that frame changes.
 * The engine is faked here; `test_edit_frame.py` and the `edit-frame-parity` golden cover the
 * drawing itself.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { EngineError, type EditOp, type ProjectId, type Transcript } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as EditFrameService from "./EditFrameService.ts";

interface FrameParams {
  readonly edit: { readonly tracks: ReadonlyArray<{ readonly kind: string }> };
  readonly projectDir: string;
  readonly timelineFrame: number;
  readonly outputPath: string;
  readonly maxSide: number;
  readonly transcripts?: ReadonlyArray<{ readonly media: string }>;
}

interface Calls {
  readonly frames: Array<FrameParams>;
  /** What the engine does instead of writing the picture. */
  instead?: "nothing" | "fail";
}

/** A PNG header for a 540×960 picture, then a note of which render wrote it. */
const png = (note: string) => {
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(540, 16);
  header.writeUInt32BE(960, 20);
  return Buffer.concat([header, Buffer.from(note)]);
};
const noteOf = (pngBase64: string) => Buffer.from(pngBase64, "base64").subarray(24).toString();

const fakeEngine = (calls: Calls) =>
  Layer.mock(EngineService.EngineService)({
    call: (method, params, success) =>
      Effect.gen(function* () {
        assert.strictEqual(method, "edit.frame");
        const input = params as unknown as FrameParams;
        calls.frames.push(input);
        if (calls.instead === "fail") {
          return yield* new EngineError({ reason: "rpc_error", method });
        }
        if (calls.instead !== "nothing") {
          NodeFS.mkdirSync(NodePath.dirname(input.outputPath), { recursive: true });
          NodeFS.writeFileSync(input.outputPath, png(`render ${calls.frames.length}`));
        }
        return yield* Schema.decodeEffect(success)({
          path: input.outputPath,
          timelineFrame: input.timelineFrame,
          width: 540,
          height: 960,
        }).pipe(Effect.orDie);
      }),
  });

const sha = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const clip = Buffer.from("a talking-head clip");
const clipFingerprint = { sha256: sha(clip.toString()), size: clip.length };
const media = {
  id: "cam",
  kind: "video",
  path: "assets/cam.mp4",
  fingerprint: clipFingerprint,
  probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
} as const;

/** Two clips of 90 frames; frame 100 is 10 frames into the second, source frame 310. */
const video: ReadonlyArray<EditOp> = [
  { _tag: "putMedia", media },
  {
    _tag: "addTrack",
    track: {
      kind: "video",
      id: "V1",
      items: [
        { id: "v1", media: "cam", start: 0, duration: 90, in: 0 },
        { id: "v2", media: "cam", start: 90, duration: 90, in: 300 },
      ],
    },
  },
];
const captionTrack = (text: string): ReadonlyArray<EditOp> => [
  { _tag: "addTrack", track: { kind: "caption", id: "C1", items: [] } },
  { _tag: "setCaptions", trackId: "C1", captions: [{ start: 95, duration: 20, text }] },
];

const writeTranscript = (root: string) => {
  NodeFS.mkdirSync(NodePath.join(root, "assets"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, "assets", "cam.mp4"), clip);
  const transcript: Transcript = {
    transcriptVersion: 1,
    mediaFingerprint: clipFingerprint,
    model: "test",
    revision: "test",
    fps: { num: 30, den: 1 },
    durationFrames: 900,
    words: [{ text: "hello", startFrame: 305, endFrame: 315, confidence: 1, speaker: "S1" }],
    createdAt: "2026-12-09T00:00:00.000Z",
  };
  const dir = NodePath.join(root, ".s7cache", "transcripts");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(dir, `${clipFingerprint.sha256}.json`),
    JSON.stringify(transcript),
  );
};

const apply = (
  edits: EditDocumentService.EditDocumentService["Service"],
  projectId: ProjectId,
  ops: ReadonlyArray<EditOp>,
) =>
  edits
    .read(projectId)
    .pipe(
      Effect.flatMap((snapshot) =>
        edits.apply(projectId, ops, { origin: "timeline", baseRevision: snapshot.revision }),
      ),
    );

const withFrames = <A, E>(
  body: (input: {
    readonly projectId: ProjectId;
    readonly root: string;
    readonly calls: Calls;
    readonly edits: EditDocumentService.EditDocumentService["Service"];
    readonly frames: EditFrameService.EditFrameService["Service"];
    /** The service as the next app version runs it, on the same project and cache. */
    readonly updated: EditFrameService.EditFrameService["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-frames-" });
    const calls: Calls = { frames: [] };
    return yield* Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const created = yield* folders.createNamedProject({ name: "Frames test" });
      const edits = yield* EditDocumentService.EditDocumentService;
      const projectId = created.projectId;
      return yield* body({
        projectId,
        root: NodeFS.realpathSync(created.workspaceRoot),
        calls,
        edits,
        frames: yield* EditFrameService.EditFrameService,
        updated: yield* EditFrameService.EditFrameService.pipe(
          Effect.provide(EditFrameService.layerFor("next app version")),
        ),
      });
    }).pipe(
      Effect.provide(
        EditFrameService.layer.pipe(
          Layer.provideMerge(fakeEngine(calls)),
          Layer.provideMerge(layerEditTest(baseDir)),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const cacheFiles = (root: string) =>
  NodeFS.readdirSync(NodePath.join(root, ".s7cache", "frames")).toSorted();

describe("EditFrameService (S7V-082)", () => {
  it.effect("draws a frame once and serves it from the cache while the edit is unchanged", () =>
    withFrames(({ projectId, root, calls, frames, edits }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, [...video, ...captionTrack("hello")]);
        const first = yield* frames.render(projectId, 100);
        assert.deepStrictEqual(
          { ...first, pngBase64: noteOf(first.pngBase64) },
          { pngBase64: "render 1", width: 540, height: 960, timelineFrame: 100 },
        );
        const call = calls.frames[0]!;
        assert.deepStrictEqual(
          [call.projectDir, call.timelineFrame, call.maxSide, call.transcripts],
          [root, 100, 960, undefined],
        );
        assert.match(
          NodePath.relative(root, call.outputPath),
          /^\.s7cache\/frames\/[0-9a-f]{32}\.png$/,
        );
        // The same frame again, and again after the server's memory of it is gone: no render.
        assert.deepStrictEqual(yield* frames.render(projectId, 100), first);
        assert.strictEqual(calls.frames.length, 1);
        // Another frame is another picture.
        assert.strictEqual(noteOf((yield* frames.render(projectId, 101)).pngBase64), "render 2");
        assert.strictEqual(cacheFiles(root).length, 2);
      }),
    ),
  );

  it.effect("never serves a picture that another version of the app drew", () =>
    withFrames(({ projectId, root, calls, frames, updated, edits }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, [...video, ...captionTrack("hello")]);
        const before = yield* frames.render(projectId, 100);
        // After an update the export may draw the same edit differently: drawn again, kept apart.
        const after = yield* updated.render(projectId, 100);
        assert.deepStrictEqual(
          [noteOf(before.pngBase64), noteOf(after.pngBase64), calls.frames.length],
          ["render 1", "render 2", 2],
        );
        assert.notStrictEqual(calls.frames[0]!.outputPath, calls.frames[1]!.outputPath);
        assert.strictEqual(cacheFiles(root).length, 2);
        // Each version still reads its own picture back.
        assert.deepStrictEqual(yield* updated.render(projectId, 100), after);
        assert.deepStrictEqual(yield* frames.render(projectId, 100), before);
        assert.strictEqual(calls.frames.length, 2);
      }),
    ),
  );

  it.effect("redraws when the clip, zoom or caption under the frame changes, and only then", () =>
    withFrames(({ projectId, calls, edits, frames }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, [...video, ...captionTrack("hello")]);
        const drawn = (frame: number) =>
          frames.render(projectId, frame).pipe(Effect.map((still) => noteOf(still.pngBase64)));
        assert.strictEqual(yield* drawn(100), "render 1");

        // An edit elsewhere: the first clip loses its last 10 frames, with no ripple.
        yield* apply(edits, projectId, [
          { _tag: "trimItem", itemId: "v1", edge: "end", frame: 80 },
        ]);
        assert.strictEqual(yield* drawn(100), "render 1");
        // The clip under the frame now shows another source frame there.
        yield* apply(edits, projectId, [
          { _tag: "trimItem", itemId: "v2", edge: "start", frame: 95 },
        ]);
        yield* apply(edits, projectId, [{ _tag: "moveItem", itemId: "v2", start: 90 }]);
        assert.strictEqual(yield* drawn(100), "render 2");
        yield* edits.undo(projectId);
        yield* edits.undo(projectId);
        assert.strictEqual(yield* drawn(100), "render 1");

        yield* apply(edits, projectId, [
          {
            _tag: "setItemProps",
            itemId: "v2",
            props: { zoom: { scale: 1.5, anchorX: 0.5, anchorY: 0.3, rampFrames: 0 } },
          },
        ]);
        assert.strictEqual(yield* drawn(100), "render 3");
        // Muting never changes the picture (S7V-118): the export reads an MPEG-TS or MPEG-PS
        // clip's sound whether or not it is heard.
        yield* apply(edits, projectId, [
          { _tag: "setItemProps", itemId: "v2", props: { muted: true } },
          { _tag: "setItemProps", itemId: "v1", props: { muted: true } },
        ]);
        assert.strictEqual(yield* drawn(100), "render 3");
        yield* edits.undo(projectId);
        assert.strictEqual(yield* drawn(100), "render 3");
        yield* apply(edits, projectId, [
          {
            _tag: "setCaptions",
            trackId: "C1",
            captions: [{ start: 95, duration: 20, text: "other words" }],
          },
        ]);
        assert.strictEqual(yield* drawn(100), "render 4");
        yield* apply(edits, projectId, [
          { _tag: "setCanvas", canvas: { width: 1080, height: 1080 } },
        ]);
        assert.strictEqual(yield* drawn(100), "render 5");
        assert.strictEqual(calls.frames.length, 5);
      }),
    ),
  );

  it.effect("keys cached frames without the sound state, in a clip used out of order", () =>
    withFrames(({ projectId, calls, edits, frames }) =>
      Effect.gen(function* () {
        // The export opens the clip again when an item goes back in the source: "a" is one input,
        // "b" and "c" another. It reads the sound of each whether or not an item is heard.
        yield* apply(edits, projectId, [
          { _tag: "putMedia", media },
          {
            _tag: "addTrack",
            track: {
              kind: "video",
              id: "V1",
              items: [
                { id: "a", media: "cam", start: 0, duration: 60, in: 300 },
                { id: "b", media: "cam", start: 60, duration: 60, in: 0, muted: true },
                { id: "c", media: "cam", start: 120, duration: 60, in: 100, muted: true },
              ],
            },
          },
        ]);
        const drawn = (frame: number) =>
          frames.render(projectId, frame).pipe(Effect.map((still) => noteOf(still.pngBase64)));
        assert.strictEqual(yield* drawn(70), "render 1");
        yield* apply(edits, projectId, [
          { _tag: "setItemProps", itemId: "a", props: { muted: true } },
        ]);
        assert.strictEqual(yield* drawn(70), "render 1");
        yield* apply(edits, projectId, [
          { _tag: "setItemProps", itemId: "b", props: { muted: false } },
          { _tag: "setItemProps", itemId: "c", props: { muted: false } },
        ]);
        assert.strictEqual(yield* drawn(70), "render 1");
        yield* apply(edits, projectId, [
          { _tag: "setTrackProps", trackId: "V1", props: { muted: true } },
        ]);
        assert.strictEqual(yield* drawn(70), "render 1");
        assert.strictEqual(calls.frames.length, 1);
      }),
    ),
  );

  it.effect("with no caption items, sends the transcripts and follows every cut", () =>
    withFrames(({ projectId, root, calls, frames, edits }) =>
      Effect.gen(function* () {
        writeTranscript(root);
        yield* apply(edits, projectId, video);
        const first = yield* frames.render(projectId, 100);
        assert.deepStrictEqual(
          calls.frames[0]!.transcripts?.map((entry) => entry.media),
          ["cam"],
        );
        assert.deepStrictEqual(yield* frames.render(projectId, 100), first);
        // Transcript captions are placed through the cuts, so a cut elsewhere redraws.
        yield* apply(edits, projectId, [
          { _tag: "trimItem", itemId: "v1", edge: "end", frame: 80 },
        ]);
        assert.strictEqual(noteOf((yield* frames.render(projectId, 100)).pngBase64), "render 2");
      }),
    ),
  );

  it.effect("passes the engine's refusal on, and a gap's picture never answers past the end", () =>
    withFrames(({ projectId, calls, frames, edits }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, video);
        yield* apply(edits, projectId, [{ _tag: "moveItem", itemId: "v2", start: 120 }]);
        // Frame 100 is in the gap.
        assert.strictEqual(noteOf((yield* frames.render(projectId, 100)).pngBase64), "render 1");
        yield* apply(edits, projectId, [{ _tag: "deleteItem", itemIds: ["v2"], ripple: false }]);
        calls.instead = "fail";
        const refused = yield* frames.render(projectId, 100).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "EngineError");
        assert.strictEqual(calls.frames.length, 2);
      }),
    ),
  );

  it.effect("keeps the newest 200 pictures", () =>
    withFrames(({ projectId, root, frames, edits }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, video);
        const folder = NodePath.join(root, ".s7cache", "frames");
        NodeFS.mkdirSync(folder, { recursive: true });
        const old = Array.from(
          { length: 203 },
          (_, index) => `${sha(`old ${index}`).slice(0, 32)}.png`,
        );
        for (const [index, name] of old.entries()) {
          NodeFS.writeFileSync(NodePath.join(folder, name), png("old"));
          // Seconds since 1970: one second apart, on 1 January 2026.
          const written = 1_767_225_600 + index;
          NodeFS.utimesSync(NodePath.join(folder, name), written, written);
        }
        NodeFS.writeFileSync(NodePath.join(folder, "notes.txt"), "not a picture");
        const still = yield* frames.render(projectId, 100);
        const kept = cacheFiles(root);
        // The new picture, the 199 newest old ones, and the file that is not a picture.
        assert.strictEqual(kept.length, 201);
        assert.isTrue(kept.includes("notes.txt"));
        assert.deepStrictEqual(
          old.filter((name) => !kept.includes(name)),
          old.slice(0, 4),
        );
        assert.deepStrictEqual(yield* frames.render(projectId, 100), still);
      }),
    ),
  );

  it.effect("never reads a link or a file that is not a picture from the cache", () =>
    withFrames(({ projectId, root, calls, frames, edits }) =>
      Effect.gen(function* () {
        yield* apply(edits, projectId, video);
        yield* frames.render(projectId, 100);
        const file = calls.frames[0]!.outputPath;
        const secret = NodePath.join(root, "..", "secret.png");
        NodeFS.writeFileSync(secret, png("a file outside the project"));
        NodeFS.rmSync(file);
        NodeFS.symlinkSync(secret, file);
        // The engine replaces what is there with its picture; here it writes nothing.
        calls.instead = "nothing";
        const linked = yield* frames.render(projectId, 100).pipe(Effect.flip);
        assert.deepStrictEqual(
          [linked._tag, linked._tag === "EditUnavailableError" && linked.reason],
          ["EditUnavailableError", "unreadable"],
        );
        NodeFS.rmSync(file);
        NodeFS.writeFileSync(file, "not a png at all, but long enough to hold a header");
        assert.strictEqual(
          (yield* frames.render(projectId, 100).pipe(Effect.flip))._tag,
          "EditUnavailableError",
        );
        assert.strictEqual(calls.frames.length, 3);
      }),
    ),
  );
});

const toolPath = (name: string) =>
  ["/opt/homebrew/bin", "/usr/local/bin"]
    .map((directory) => `${directory}/${name}`)
    .find((candidate) => NodeFS.existsSync(candidate));
const realEngineAvailable = ["uv", "ffmpeg", "ffprobe"].every((name) => toolPath(name));

describe.skipIf(!realEngineAvailable)("EditFrameService with the real engine", () => {
  it.live("draws a captioned frame of a project's edit and refuses one past its end", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-frames-real-" });
      yield* Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const edits = yield* EditDocumentService.EditDocumentService;
        const frames = yield* EditFrameService.EditFrameService;
        const { projectId, workspaceRoot } = yield* folders.createNamedProject({ name: "Real" });
        const root = NodeFS.realpathSync(workspaceRoot);
        NodeFS.mkdirSync(NodePath.join(root, "assets"), { recursive: true });
        NodeChildProcess.execFileSync(toolPath("ffmpeg")!, [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=320x240:r=30:d=2",
          "-c:v",
          "mpeg4",
          NodePath.join(root, "assets", "cam.mp4"),
        ]);
        const snapshot = yield* edits.read(projectId);
        yield* edits.apply(
          projectId,
          [
            { _tag: "setCanvas", canvas: { width: 1080, height: 1920 } },
            {
              _tag: "putMedia",
              media: { ...media, probe: { ...media.probe, durationFrames: 60 } },
            },
            {
              _tag: "addTrack",
              track: {
                kind: "video",
                id: "V1",
                items: [{ id: "v1", media: "cam", start: 0, duration: 40, in: 10 }],
              },
            },
            { _tag: "addTrack", track: { kind: "caption", id: "C1", items: [] } },
            {
              _tag: "setCaptions",
              trackId: "C1",
              captions: [{ start: 5, duration: 20, text: "hello there" }],
            },
          ],
          { origin: "timeline", baseRevision: snapshot.revision },
        );
        const still = yield* frames.render(projectId, 12);
        assert.deepStrictEqual([still.width, still.height, still.timelineFrame], [540, 960, 12]);
        const bytes = Buffer.from(still.pngBase64, "base64");
        assert.strictEqual(bytes.subarray(1, 4).toString("latin1"), "PNG");
        // PRD-003 §7 wants a batch of ten well under provider limits.
        assert.isBelow(bytes.length, 1024 * 1024);
        const [name] = cacheFiles(root);
        const written = NodeFS.statSync(NodePath.join(root, ".s7cache", "frames", name!)).mtimeMs;
        assert.deepStrictEqual(yield* frames.render(projectId, 12), still);
        assert.strictEqual(
          NodeFS.statSync(NodePath.join(root, ".s7cache", "frames", name!)).mtimeMs,
          written,
        );
        const past = yield* frames.render(projectId, 40).pipe(Effect.flip);
        assert.strictEqual(past._tag, "EngineError");
        assert.deepStrictEqual(cacheFiles(root), [name]);
      }).pipe(
        Effect.provide(
          EditFrameService.layer.pipe(
            Layer.provide(EngineService.layerWith({})),
            Layer.provideMerge(layerEditTest(baseDir)),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("posterFrameOf (S7V-149)", () => {
  const edit = (items: ReadonlyArray<{ start: number; duration: number }>) =>
    ({
      version: 1,
      fps: { num: 30, den: 1 },
      canvas: { width: 1080, height: 1920 },
      media: [],
      tracks: [
        {
          kind: "video",
          id: "V1",
          items: items.map((item, index) => ({ id: `v${index}`, media: "cam", in: 0, ...item })),
        },
      ],
      markers: [],
      metadata: {},
    }) as unknown as Parameters<typeof EditFrameService.posterFrameOf>[0];

  it("is about one second in, the last frame of a shorter edit, or a clip's first after a gap", () => {
    assert.strictEqual(EditFrameService.posterFrameOf(edit([{ start: 0, duration: 300 }])), 30);
    assert.strictEqual(EditFrameService.posterFrameOf(edit([{ start: 0, duration: 12 }])), 11);
    assert.strictEqual(EditFrameService.posterFrameOf(edit([{ start: 45, duration: 60 }])), 45);
    assert.strictEqual(EditFrameService.posterFrameOf(edit([])), null);
  });
});
