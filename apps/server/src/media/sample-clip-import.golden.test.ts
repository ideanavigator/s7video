// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsoleInEffect:off -- Compares frames with ffmpeg, outside the code under test; prints the result for the ticket.
/**
 * Golden `sample-clip-import` (S7V-147): the sample clip the app ships, found the way the server
 * finds it, comes into a new project through the real media import as a copy. The project's copy
 * is the same file, probes exactly as the clip was made, and its first frame matches (SSIM).
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { EditDocument } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EditProjectLayout from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as MediaLibraryService from "./MediaLibraryService.ts";
import { resolveSampleClipPath } from "./SampleClip.ts";

const FFMPEG = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((candidate) =>
  NodeFS.existsSync(candidate),
);
const available =
  FFMPEG !== undefined &&
  ["uv", "ffprobe"].every((name) =>
    ["/opt/homebrew/bin", "/usr/local/bin"].some((folder) =>
      NodeFS.existsSync(`${folder}/${name}`),
    ),
  );

/** As fixtures/media/SOURCES.md records the re-encode. */
const SAMPLE = {
  bytes: 7_504_136,
  sha256: "bf5afa75aca02519ae0ec3578509ee76c6532bd2d294afb44db6685ce182f285",
  fps: { num: 24_000, den: 1001 },
  frames: 3356,
  width: 1280,
  height: 720,
} as const;

const sha256Of = (file: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");

/** The SSIM of the first frame of `a` against the first frame of `b`. */
const firstFrameSsim = (a: string, b: string) => {
  const run = NodeChildProcess.spawnSync(
    FFMPEG!,
    [
      "-nostdin",
      "-i",
      a,
      "-i",
      b,
      "-lavfi",
      "[0:v]trim=end_frame=1[x];[1:v]trim=end_frame=1[y];[x][y]ssim",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  const match = /SSIM .*All:([0-9.]+)/.exec(run.stderr);
  if (match === null) throw new Error(`no SSIM in ffmpeg output: ${run.stderr.slice(-400)}`);
  return Number(match[1]);
};

const services = (baseDir: string) =>
  MediaLibraryService.layer.pipe(
    Layer.provideMerge(EngineService.layer),
    Layer.provideMerge(layerEditTest(baseDir)),
  );

describe.skipIf(!available)("sample-clip-import golden", () => {
  it.live("the bundled sample comes into a new project as an exact copy", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.realPath(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-sample-golden-" }),
      );
      // No S7VIDEO_SAMPLE_DIR: the server finds the clip in the source tree, as in development.
      const sample = yield* resolveSampleClipPath({});
      expect(sample).toBeDefined();
      expect(NodeFS.statSync(sample!).size).toBe(SAMPLE.bytes);

      yield* Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const edits = yield* EditDocumentService.EditDocumentService;
        const media = yield* MediaLibraryService.MediaLibraryService;
        const created = yield* folders.createNamedProject({ name: "Sample interview" });
        const empty: EditDocument = {
          version: 1,
          fps: SAMPLE.fps,
          canvas: { width: SAMPLE.width, height: SAMPLE.height },
          media: [],
          tracks: [],
          markers: [],
          metadata: {},
        };
        NodeFS.writeFileSync(
          NodePath.join(created.workspaceRoot, EditProjectLayout.EDIT_FILE),
          EditProjectLayout.editFileContents(empty),
        );

        const plan = yield* media.plan({ projectId: created.projectId, sourcePaths: [sample!] });
        expect(plan.totalBytes).toBe(SAMPLE.bytes);
        const imported = yield* media.import({
          projectId: created.projectId,
          sourcePath: sample!,
          mode: "copy",
        });

        const { document } = yield* edits.read(created.projectId);
        const entry = document.media.find((item) => item.id === imported.mediaId);
        expect(entry?.kind).toBe("video");
        expect(entry?.reference).toBeUndefined();
        expect(entry?.path).toMatch(/^assets\/.+\.mp4$/);
        expect(entry?.fingerprint.size).toBe(SAMPLE.bytes);
        expect(entry?.probe).toEqual({
          durationFrames: SAMPLE.frames,
          hasVideo: true,
          hasAudio: true,
          width: SAMPLE.width,
          height: SAMPLE.height,
          fps: SAMPLE.fps,
          variableFrameRate: false,
          sampleRate: 48_000,
          audioChannels: 2,
          codec: "h264",
        });

        const copy = NodePath.join(created.workspaceRoot, entry!.path!);
        expect(sha256Of(copy)).toBe(SAMPLE.sha256);
        const ssim = firstFrameSsim(sample!, copy);
        console.log(`sample-clip-import: first-frame SSIM ${ssim.toFixed(4)}`);
        expect(ssim).toBeGreaterThanOrEqual(0.99);
      }).pipe(Effect.provide(services(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
