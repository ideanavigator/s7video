// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsoleInEffect:off -- Reads the transcript fixture and the reference, prints the result for the ticket.
/**
 * Golden `agent-caption-text-edit` (S7V-086), edit half: talking-head-01 captioned, two captions
 * fixed with `video_edit_items`' ops, then an earlier clip ripple-deleted through the edit service.
 * `agent_caption_text_edit_golden.py` draws the stored captions. `S7VIDEO_GOLDEN_UPDATE=1` rewrites.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type EditCaptionTrack, type EditDocument, Transcript } from "@t3tools/contracts";
import { captionItemsFor, captionRuns } from "@t3tools/shared/captionWords";
import { toRate } from "@t3tools/shared/timelinePlacement";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as EditDocumentService from "./EditDocumentService.ts";
import { layerEditTest } from "./editHarness.testkit.ts";
import * as EditProjectLayout from "./EditProjectLayout.ts";
import { itemEditOps } from "./itemEdits.ts";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const TRANSCRIPT = NodePath.join(REPO, "fixtures/media/talking-head-01.transcript.json");
const REFERENCE = NodePath.join(
  REPO,
  "packages/engine/tests/golden/references/agent-caption-text-edit.json",
);
const UPDATE = process.env.S7VIDEO_GOLDEN_UPDATE === "1";
const FPS = { num: 24000, den: 1001 };
/** The S7V-075 caption edit: 21 near-equal ranges adding up to 1438 frames (`keep_ranges`). */
const SOURCE_FRAMES = 3356;
const SEGMENTS = 21;
const TOTAL = 1438;
const MARGIN = 5;
/** The captions fixed, by run, and the earlier clip the later cut deletes. */
const SAME_COUNT = 8;
const OTHER_COUNT = 12;
const DELETED = 2;

const keepRanges = () => {
  const gap = Math.floor((SOURCE_FRAMES - 2 * MARGIN - TOTAL) / SEGMENTS);
  let at = MARGIN;
  return Array.from({ length: SEGMENTS }, (_, index) => {
    const duration = Math.floor(TOTAL / SEGMENTS) + (index < TOTAL % SEGMENTS ? 1 : 0);
    const range = { in: at, duration };
    at += duration + gap;
    return range;
  });
};

const transcript = Schema.decodeSync(Schema.fromJsonString(Transcript))(
  NodeFS.readFileSync(TRANSCRIPT, "utf8"),
);

const captionTrack = (document: EditDocument) =>
  document.tracks.find((track): track is EditCaptionTrack => track.kind === "caption")!;
const bare = (document: EditDocument) =>
  captionTrack(document).items.map(({ id: _id, metadata: _metadata, ...rest }) => rest);

describe("agent-caption-text-edit golden", () => {
  it.live("caption fixes made by the agent's ops survive a later cut, frame exact", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-caption-fix-" });
      return yield* Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const edits = yield* EditDocumentService.EditDocumentService;
        const created = yield* folders.createNamedProject({ name: "Caption fix golden" });
        const root = created.workspaceRoot;
        // A stand-in file with the real transcript cached under its fingerprint: the rebuild
        // reads the transcript, never the picture. The export half draws the real clip.
        const bytes = Buffer.from("stand-in for talking-head-01");
        const fingerprint = {
          sha256: NodeCrypto.createHash("sha256").update(bytes).digest("hex"),
          size: bytes.length,
        };
        NodeFS.mkdirSync(NodePath.join(root, "assets"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(root, "assets", "cam.webm"), bytes);
        const cache = NodePath.join(root, ".s7cache", "transcripts");
        NodeFS.mkdirSync(cache, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(cache, `${fingerprint.sha256}.json`),
          JSON.stringify({ ...transcript, mediaFingerprint: fingerprint }),
        );
        const editFile = NodePath.join(root, EditProjectLayout.EDIT_FILE);
        const opened = yield* edits.read(created.projectId);
        NodeFS.writeFileSync(
          editFile,
          EditProjectLayout.editFileContents({ ...opened.document, fps: FPS }),
        );
        const start = yield* edits.read(created.projectId);
        const placed = yield* edits.apply(
          created.projectId,
          [
            {
              _tag: "putMedia",
              media: {
                id: "cam",
                kind: "video",
                path: "assets/cam.webm",
                fingerprint,
                probe: { durationFrames: SOURCE_FRAMES, hasVideo: true, hasAudio: true, fps: FPS },
              },
            },
            { _tag: "addTrack", track: { kind: "video", id: "V1", role: "main", items: [] } },
            { _tag: "setKeepRanges", trackId: "V1", mediaId: "cam", ranges: keepRanges() },
            {
              _tag: "addTrack",
              track: {
                kind: "caption",
                id: "C1",
                label: "Captions",
                metadata: { s7: { source: "transcript" } },
                items: [],
              },
            },
          ],
          { origin: "agent", baseRevision: start.revision },
        );
        const transcripts = new Map([["cam", transcript]]);
        const captioned = yield* edits.apply(
          created.projectId,
          [
            {
              _tag: "setCaptions",
              trackId: "C1",
              captions: captionItemsFor(placed.document, transcripts),
            },
          ],
          { origin: "agent", baseRevision: placed.revision },
        );
        const before = captionTrack(captioned.document).items;
        expect(before.length).toBe(SEGMENTS);

        // The agent's call: one word for one, and two words for three.
        const same = before[SAME_COUNT]!;
        const other = before[OTHER_COUNT]!;
        const sameWords = same.words!.map((word) => word.text);
        const otherWords = other.words!.map((word) => word.text);
        const was = { same: sameWords[1]!, other: otherWords.slice(0, 2) };
        const planned = itemEditOps(captioned.document, [
          {
            op: "captionText",
            itemId: same.id,
            text: [sameWords[0], "FIXED", ...sameWords.slice(2)].join(" "),
          },
          {
            op: "captionText",
            itemId: other.id,
            text: ["ONE", "TWO", "THREE", ...otherWords.slice(2)].join(" "),
          },
        ]);
        expect(planned._tag).toBe("ops");
        const fixedEdit = yield* edits.apply(
          created.projectId,
          planned._tag === "ops" ? planned.ops : [],
          { origin: "agent", baseRevision: captioned.revision },
        );
        // One call, one revision; only the two captions changed, and no word moved.
        expect(fixedEdit.revision).toBe(captioned.revision + 1);
        const timing = (items: typeof before) =>
          items.map((entry, index) =>
            index === OTHER_COUNT
              ? [entry.start, entry.duration]
              : entry.words!.map((word) => [word.start, word.duration]),
          );
        expect(timing(captionTrack(fixedEdit.document).items)).toEqual(timing(before));

        // A later cut by hand: an earlier clip goes, and everything after it moves left.
        const video = fixedEdit.document.tracks.find((track) => track.kind === "video")!;
        const gone = video.items[DELETED]!;
        const cut = yield* edits.apply(
          created.projectId,
          [{ _tag: "deleteItem", itemIds: [gone.id], ripple: true }],
          { origin: "timeline", baseRevision: fixedEdit.revision },
        );
        expect(cut.document).toEqual(JSON.parse(NodeFS.readFileSync(editFile, "utf8")));
        const after = captionTrack(cut.document).items;
        expect(after.length).toBe(SEGMENTS - 1);
        const [sameAfter, otherAfter] = [after[SAME_COUNT - 1]!, after[OTHER_COUNT - 1]!];
        // The fixed words are still there, moved left with their speech by the deleted clip.
        const shifted = same.words!.map((word) => ({ ...word, start: word.start - gone.duration }));
        expect(sameAfter.words).toEqual(
          shifted.map((word, index) => (index === 1 ? { ...word, text: "FIXED" } : word)),
        );
        expect(otherAfter.text.startsWith("ONE TWO THREE ")).toBe(true);
        expect(otherAfter.start).toBe(other.start - gone.duration);
        // Every other caption is exactly what the transcript gives for the cut edit.
        const plain = captionItemsFor(
          {
            ...cut.document,
            tracks: cut.document.tracks.filter((track) => track.kind === "video"),
          },
          transcripts,
        ).map(({ metadata: _metadata, ...rest }) => rest);
        expect(
          bare(cut.document).filter(
            (_entry, index) => index !== SAME_COUNT - 1 && index !== OTHER_COUNT - 1,
          ),
        ).toEqual(
          plain.filter((_entry, index) => index !== SAME_COUNT - 1 && index !== OTHER_COUNT - 1),
        );

        // The transcript word the one-for-one fix replaced, for the export half's own captions.
        const run = captionRuns(cut.document).find(
          (entry) => entry.start <= sameAfter.start && sameAfter.start < entry.start + entry.frames,
        )!;
        const sourceStart = sameAfter.words![1]!.start - run.start + run.sourceIn;
        const wordIndex = transcript.words.findIndex(
          (word) =>
            word.text.trim() === was.same &&
            toRate(word.startFrame, transcript.fps, FPS) === sourceStart,
        );
        expect(wordIndex).toBeGreaterThan(-1);

        const fixedWords = otherAfter.words!.slice(0, 3);
        const observed = {
          clip: "talking-head-01",
          rate: `${FPS.num}/${FPS.den}`,
          mediaFrames: SOURCE_FRAMES,
          items: video.items
            .filter((entry) => entry.id !== gone.id)
            .map((entry) => {
              const now = cut.document.tracks
                .find((track) => track.kind === "video")!
                .items.find((each) => each.id === entry.id)!;
              return [now.start, now.duration, "in" in now ? (now.in ?? 0) : 0];
            }),
          sameCount: { caption: SAME_COUNT - 1, wordIndex, was: was.same, now: "FIXED" },
          otherCount: {
            caption: OTHER_COUNT - 1,
            was: was.other,
            words: fixedWords.map((word) => [word.text, word.start, word.duration]),
          },
          captions: bare(cut.document),
        };
        console.log(
          `agent-caption-text-edit: "${was.same}" -> "FIXED" at frame ${sameAfter.words![1]!.start}, "${was.other.join(" ")}" -> "ONE TWO THREE" at ${fixedWords.map((word) => word.start).join(", ")}; ${after.length} captions after the cut`,
        );
        if (UPDATE) NodeFS.writeFileSync(REFERENCE, `${JSON.stringify(observed, null, 1)}\n`);
        expect(observed).toEqual(JSON.parse(NodeFS.readFileSync(REFERENCE, "utf8")));
      }).pipe(Effect.provide(layerEditTest(baseDir)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
