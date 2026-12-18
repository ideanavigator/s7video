// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsoleInEffect:off -- Decodes the reference frame and scores it with FFmpeg and the golden harness, outside the code under test; prints the score for the ticket.
/**
 * Golden `project-poster-frame` (S7V-149): a talking-head-01 project at v2, its poster through the
 * real project, frame and engine services. The poster is the edit's frame about one second in, as
 * the export draws it; it is scored against an independent decode of that source frame
 * (SSIM ≥ 0.98, pHash ≤ 6), and the frame one second later must score lower.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { EditDocument } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EditProjectLayout from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as EditFrameService from "../export/EditFrameService.ts";
import * as LibraryService from "../library/LibraryService.ts";
import * as MediaLibraryService from "../media/MediaLibraryService.ts";
import { toEditProbe } from "../media/MediaLibraryService.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as VideoProjectService from "./VideoProjectService.ts";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const CLIP = NodePath.join(
  process.env.S7VIDEO_TEST_MEDIA_DIR ??
    NodePath.join(NodeOS.homedir(), "Library/Caches/s7video-test-media"),
  "talking-head-01.webm",
);
const toolPath = (name: string) =>
  ["/opt/homebrew/bin", "/usr/local/bin"]
    .map((directory) => `${directory}/${name}`)
    .find((candidate) => NodeFS.existsSync(candidate));
const available = NodeFS.existsSync(CLIP) && ["uv", "ffmpeg", "ffprobe"].every(toolPath);

const SSIM_MIN = 0.98;
const PHASH_MAX = 6;
/** v1 starts 10 s in; v2 trims its first 2.5 s and moves it back to 0, so the poster shows source frame 300 + 24. */
const FIRST_IN = 240;
const TRIMMED_IN = 300;

/** Source frame `frame` of the clip, decoded by FFmpeg alone and scaled to `width`×`height`. */
const decodeFrame = (frame: number, width: number, height: number, out: string) => {
  NodeChildProcess.execFileSync(toolPath("ffmpeg")!, [
    "-v",
    "error",
    "-i",
    CLIP,
    "-vf",
    `select=eq(n\\,${frame}),scale=${width}:${height}`,
    "-frames:v",
    "1",
    "-y",
    out,
  ]);
  return out;
};

/** SSIM (minimum over planes) and pHash distance from the golden harness, as engine goldens use. */
const score = (reference: string, candidate: string) => {
  const script = [
    "import json, sys",
    "sys.path.insert(0, 'tests/golden')",
    "import harness",
    "a, b = sys.argv[1], sys.argv[2]",
    "s = harness.ssim(a, b)",
    "print(json.dumps({'ssim': s.min, 'phash': harness.phash_distance(harness.phash(a), harness.phash(b))}))",
  ].join("\n");
  const output = NodeChildProcess.execFileSync(
    toolPath("uv")!,
    ["run", "--quiet", "--project", ".", "python", "-c", script, reference, candidate],
    {
      cwd: NodePath.join(REPO, "packages/engine"),
      encoding: "utf8",
      env: { ...process.env, S7_FFMPEG: toolPath("ffmpeg"), S7_FFPROBE: toolPath("ffprobe") },
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!) as { ssim: number; phash: number };
};

const services = (baseDir: string) =>
  VideoProjectService.layer.pipe(
    Layer.provideMerge(LibraryService.layer),
    Layer.provideMerge(EditFrameService.layer),
    Layer.provideMerge(Layer.mock(MediaLibraryService.MediaLibraryService)({})),
    Layer.provideMerge(EngineService.layer),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(layerEditTest(baseDir)),
  );

describe.skipIf(!available)("project-poster-frame golden", () => {
  it.live("a project's poster at v2 is its frame one second in, as the export draws it", () =>
    Effect.gen(function* () {
      const work = NodeFS.realpathSync(
        NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-poster-golden-")),
      );
      try {
        yield* Effect.gen(function* () {
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          const edits = yield* EditDocumentService.EditDocumentService;
          const engine = yield* EngineService.EngineService;
          const projects = yield* VideoProjectService.VideoProjectService;
          const created = yield* folders.createNamedProject({ name: "Founder interview" });
          const probe = yield* engine.probe({ path: CLIP });
          const video = probe.video!;
          const fps = video.frameRate;
          const empty: EditDocument = {
            version: 1,
            fps,
            canvas: { width: video.width, height: video.height },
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
          const v1 = yield* edits.apply(
            created.projectId,
            [
              {
                _tag: "putMedia",
                media: {
                  id: "cam",
                  kind: "video",
                  reference: CLIP,
                  fingerprint: { sha256: "0".repeat(64), size: NodeFS.statSync(CLIP).size },
                  probe: toEditProbe(probe, fps),
                },
              },
              {
                _tag: "addTrack",
                track: {
                  kind: "video",
                  id: "V1",
                  items: [{ id: "c1", media: "cam", start: 0, in: FIRST_IN, duration: 240 }],
                },
              },
            ],
            { origin: "agent", baseRevision: opened.revision, summary: "Placed the interview" },
          );
          yield* edits.apply(
            created.projectId,
            [
              { _tag: "trimItem", itemId: "c1", edge: "start", frame: TRIMMED_IN - FIRST_IN },
              { _tag: "moveItem", itemId: "c1", start: 0 },
            ],
            { origin: "agent", baseRevision: v1.revision, summary: "Cut the slow start" },
          );
          const summary = yield* projects.summary(created.projectId);
          expect(summary.currentVersion).toBe(2);

          const poster = yield* projects.poster(created.projectId);
          expect(poster.url).not.toBeNull();
          const name = poster.url!.split("/").at(-1)!;
          const file = NodePath.join(created.workspaceRoot, ".s7cache", "posters", name);
          const png = NodeFS.readFileSync(file);
          const width = png.readUInt32BE(16);
          const height = png.readUInt32BE(20);
          expect(Math.max(width, height)).toBe(480);

          const posterFrame = Math.ceil(fps.num / fps.den);
          const exact = score(
            decodeFrame(TRIMMED_IN + posterFrame, width, height, NodePath.join(work, "ref.png")),
            file,
          );
          const later = score(
            decodeFrame(
              TRIMMED_IN + posterFrame * 2,
              width,
              height,
              NodePath.join(work, "later.png"),
            ),
            file,
          );
          console.log(
            `project-poster-frame: ${width}x${height}, SSIM ${exact.ssim.toFixed(4)}, pHash ${exact.phash}; one second later SSIM ${later.ssim.toFixed(4)}`,
          );
          expect(exact.ssim).toBeGreaterThanOrEqual(SSIM_MIN);
          expect(exact.phash).toBeLessThanOrEqual(PHASH_MAX);
          expect(later.ssim).toBeLessThan(exact.ssim);
        }).pipe(Effect.provide(services(work)));
      } finally {
        NodeFS.rmSync(work, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
