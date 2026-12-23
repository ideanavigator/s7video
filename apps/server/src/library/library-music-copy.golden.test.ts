// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsoleInEffect:off -- Compares the exports with ffmpeg, outside the code under test; prints the result for the ticket.
/**
 * Golden `library-music-copy` (S7V-150 AC-5): talking-head-01 with a synthetic CC0 tone used from a
 * library through the real library, media, sound, export and engine services. Deleting the library
 * afterwards changes nothing: the second export matches the first (frame SSIM, audio checksum).
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type EditDocument, type ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { synthesize } from "../../../../fixtures/media/synth.ts";
import * as AudioTrackService from "../edit/AudioTrackService.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EditProjectLayout from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ExportService from "../export/ExportService.ts";
import * as MediaLibraryService from "../media/MediaLibraryService.ts";
import { toEditProbe } from "../media/MediaLibraryService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as TranscriptService from "../transcript/TranscriptService.ts";
import * as LibraryService from "./LibraryService.ts";

const CLIP = NodePath.join(
  process.env.S7VIDEO_TEST_MEDIA_DIR ??
    NodePath.join(NodeOS.homedir(), "Library/Caches/s7video-test-media"),
  "talking-head-01.webm",
);
const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((candidate) =>
  NodeFS.existsSync(candidate),
);
const available =
  NodeFS.existsSync(CLIP) &&
  FFMPEG !== undefined &&
  ["uv", "ffprobe"].every((name) =>
    ["/opt/homebrew/bin", "/usr/local/bin"].some((folder) =>
      NodeFS.existsSync(`${folder}/${name}`),
    ),
  );
const FPS = { num: 30, den: 1 };
const CUT_FRAMES = 150;

const ffmpeg = (args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(FFMPEG!, ["-v", "error", "-nostdin", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The decoded audio's MD5: identical sound gives an identical checksum. */
const audioChecksum = (file: string) =>
  ffmpeg(["-i", file, "-map", "0:a:0", "-f", "md5", "-"]).trim();

/** The mean SSIM of every frame of `a` against `b`. */
const meanSsim = (a: string, b: string) => {
  const run = NodeChildProcess.spawnSync(
    FFMPEG!,
    ["-nostdin", "-i", a, "-i", b, "-lavfi", "[0:v][1:v]ssim", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const match = /SSIM .*All:([0-9.]+)/.exec(run.stderr);
  if (match === null) throw new Error(`no SSIM in ffmpeg output: ${run.stderr.slice(-400)}`);
  return Number(match[1]);
};

const services = (baseDir: string) =>
  Layer.mergeAll(
    LibraryService.layer,
    AudioTrackService.layer,
    ExportService.layer.pipe(Layer.provide(Layer.mock(TranscriptService.TranscriptService)({}))),
  ).pipe(
    Layer.provideMerge(MediaLibraryService.layer),
    Layer.provideMerge(EngineService.layer),
    Layer.provideMerge(layerEditTest(baseDir)),
  );

/** A project with the first five seconds of talking-head-01, recorded by reference. */
const newProject = Effect.gen(function* () {
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const edits = yield* EditDocumentService.EditDocumentService;
  const engine = yield* EngineService.EngineService;
  const created = yield* folders.createNamedProject({ name: "Acme spot" });
  const probe = yield* engine.probe({ path: CLIP });
  const empty: EditDocument = {
    version: 1,
    fps: FPS,
    canvas: { width: 360, height: 640 },
    media: [],
    tracks: [],
    markers: [],
    metadata: {},
  };
  NodeFS.writeFileSync(
    NodePath.join(created.workspaceRoot, EditProjectLayout.EDIT_FILE),
    EditProjectLayout.editFileContents(empty),
  );
  const opened = yield* edits.read(created.projectId);
  const sha256 = "0".repeat(64);
  yield* edits.apply(
    created.projectId,
    [
      {
        _tag: "putMedia",
        media: {
          id: "cam",
          kind: "video",
          reference: CLIP,
          fingerprint: { sha256, size: NodeFS.statSync(CLIP).size },
          probe: toEditProbe(probe, FPS),
        },
      },
      {
        _tag: "addTrack",
        track: {
          kind: "video",
          id: "V1",
          items: [{ id: "c1", media: "cam", start: 0, in: 0, duration: CUT_FRAMES }],
        },
      },
    ],
    { origin: "import", baseRevision: opened.revision },
  );
  return { projectId: created.projectId, root: created.workspaceRoot };
});

const exportOnce = (projectId: ProjectId, root: string, keepAs: string) =>
  Effect.gen(function* () {
    const exports = yield* ExportService.ExportService;
    const started = yield* exports.start({ projectId, captions: false });
    const finished = yield* exports.wait(started.jobId);
    if (finished?.state !== "succeeded" || finished.result === undefined) {
      throw new Error(`export did not succeed: ${JSON.stringify(finished)}`);
    }
    NodeFS.copyFileSync(NodePath.join(root, finished.result.path), keepAs);
    return keepAs;
  });

describe.skipIf(!available)("library-music-copy golden", () => {
  it.live("an export after deleting the library matches the one before", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-library-golden-" }),
      );
      // Our own synthetic tone (CC0), made into the test-media cache, never the repo.
      const tone = synthesize(
        {
          name: "library-music-tone",
          container: "wav",
          audio: [{ seconds: 12, toneHz: 440, dbfs: -18 }],
        },
        { ffmpeg: FFMPEG! },
      );
      const brandFolder = NodePath.join(baseDir, "Acme brand");
      NodeFS.mkdirSync(brandFolder);
      NodeFS.copyFileSync(tone, NodePath.join(brandFolder, "Acme theme.wav"));

      yield* Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const sounds = yield* AudioTrackService.AudioTrackService;
        const edits = yield* EditDocumentService.EditDocumentService;
        const { projectId, root } = yield* newProject;
        const library = yield* libraries.create({ name: "Acme" });
        yield* Stream.runDrain(libraries.addFiles({ id: library.id, paths: [brandFolder] }));
        yield* libraries.linkProject({ projectId, libraryId: library.id });
        const listed = yield* libraries.forProject(projectId);
        const music = listed.items.find((item) => item.kind === "music");
        expect(music?.name).toBe("Acme theme.wav");

        const used = yield* libraries.useItem({ projectId, itemId: music!.id });
        if (used.kind !== "music") throw new Error(`expected music, got ${used.kind}`);
        yield* sounds.placeAudio(projectId, { media: used.mediaId, track: "music" }, {});
        const editText = NodeFS.readFileSync(
          NodePath.join(root, EditProjectLayout.EDIT_FILE),
          "utf8",
        );
        // edit.json refers only to the project's own copy, on the music track.
        expect(editText).not.toContain("libraries");
        const { document } = yield* edits.read(projectId);
        const copy = document.media.find((media) => media.id === used.mediaId);
        expect(copy?.path).toMatch(/^assets\//);
        expect(copy?.reference).toBeUndefined();
        expect(
          document.tracks.some(
            (track) =>
              track.kind === "music" && track.items.some((item) => item.media === used.mediaId),
          ),
        ).toBe(true);

        const before = yield* exportOnce(projectId, root, NodePath.join(baseDir, "before.mp4"));
        const deleted = yield* libraries.delete({ id: library.id, confirm: true });
        expect(deleted).toMatchObject({ deleted: true, linkedProjects: [projectId] });
        expect(NodeFS.existsSync(NodePath.join(baseDir, "libraries", library.id))).toBe(false);
        const after = yield* exportOnce(projectId, root, NodePath.join(baseDir, "after.mp4"));

        const ssim = meanSsim(before, after);
        const checksums = [audioChecksum(before), audioChecksum(after)];
        console.log(
          `library-music-copy: SSIM ${ssim.toFixed(4)}, audio ${checksums[0]} vs ${checksums[1]}`,
        );
        expect(ssim).toBeGreaterThanOrEqual(0.98);
        expect(checksums[1]).toBe(checksums[0]);

        // The music is really in both exports: with its track muted the sound changes.
        const musicTrack = document.tracks.find((track) => track.kind === "music")!;
        const current = yield* edits.read(projectId);
        yield* edits.apply(
          projectId,
          [{ _tag: "setTrackProps", trackId: musicTrack.id, props: { muted: true } }],
          { origin: "timeline", baseRevision: current.revision },
        );
        const muted = yield* exportOnce(projectId, root, NodePath.join(baseDir, "muted.mp4"));
        expect(audioChecksum(muted)).not.toBe(checksums[0]);
      }).pipe(Effect.provide(services(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
