// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-081: a comment's anchor finds its moment again after any cut, or says it was cut. Runs the
 * real edit ops (`applyEditOps`) and validator, without files.
 */
import {
  type CommentAnchor,
  type EditDocument,
  type EditOp,
  type EditVideoItem,
  validateEditDocument,
} from "@t3tools/contracts";
import {
  anchorTimelineOf,
  commentAnchorAt,
  resolveCommentAnchor,
} from "@t3tools/shared/commentAnchors";
import { describe, expect, it } from "vite-plus/test";

import { applyEditOps } from "../edit/applyEditOps.ts";

const FPS = { num: 30, den: 1 };
const MEDIA = ["a", "b", "c"] as const;

const media = (id: string) => ({
  id,
  kind: "video" as const,
  path: `assets/${id}.mp4`,
  fingerprint: { sha256: "ab".repeat(32), size: 1 },
  // An odd source rate: anchors count the edit's frames, so it must not matter.
  probe: { durationFrames: 3000, hasVideo: true, hasAudio: true, fps: { num: 24000, den: 1001 } },
});

const applied = (document: EditDocument, ops: ReadonlyArray<EditOp>) => {
  const result = applyEditOps(document, ops);
  if (result._tag === "failed") throw result.error;
  return result.document;
};

const edit = (items: ReadonlyArray<EditVideoItem>): EditDocument =>
  applied(
    {
      version: 1,
      fps: FPS,
      canvas: { width: 1080, height: 1920 },
      media: MEDIA.map(media),
      tracks: [{ kind: "video", id: "V1", items: [] }],
      markers: [],
      metadata: {},
    },
    items.map((item) => ({ _tag: "insertItem" as const, trackId: "V1", item })),
  );

const anchorAt = (document: EditDocument, timelineFrame: number): CommentAnchor => {
  const anchor = commentAnchorAt(anchorTimelineOf(document), timelineFrame);
  if (anchor === undefined) throw new Error(`no clip at ${timelineFrame}`);
  return anchor;
};

const place = (document: EditDocument, anchor: CommentAnchor) =>
  resolveCommentAnchor(anchorTimelineOf(document), anchor);

const videoItems = (document: EditDocument) =>
  document.tracks.find((track) => track.kind === "video")!.items;

/** The items of the anchor's clip that show its source frame now, read off the document. */
const showing = (document: EditDocument, anchor: CommentAnchor) =>
  videoItems(document).filter(
    (item) =>
      item.media === anchor.mediaId &&
      item.in <= anchor.sourceFrame &&
      anchor.sourceFrame < item.in + item.duration,
  );

const TWO_CLIPS: ReadonlyArray<EditVideoItem> = [
  { id: "v1", media: "a", start: 0, duration: 300, in: 100 },
  { id: "v2", media: "b", start: 300, duration: 200, in: 0 },
];

describe("comment anchors", () => {
  it("anchors the frame under the playhead to its item and source frame", () => {
    const document = edit(TWO_CLIPS);
    expect(anchorAt(document, 360)).toEqual({
      mediaId: "b",
      itemId: "v2",
      sourceFrame: 60,
      fps: FPS,
      timelineFrame: 360,
      copiesAtCreation: [],
    });
    expect(commentAnchorAt(anchorTimelineOf(document), 500)).toBeUndefined();
    expect(place(document, anchorAt(document, 360))).toEqual({ timelineFrame: 360, itemId: "v2" });
  });

  it("follows its moment through a trim, a move, a split and a ripple delete", () => {
    const document = edit(TWO_CLIPS);
    const anchor = anchorAt(document, 360);
    const after = (ops: ReadonlyArray<EditOp>) => place(applied(document, ops), anchor);
    // Trimming the clip before it by 100 frames and closing the gap moves it left.
    expect(
      after([
        { _tag: "trimItem", itemId: "v1", edge: "end", frame: 200 },
        { _tag: "moveItem", itemId: "v2", start: 200 },
      ]),
    ).toEqual({ timelineFrame: 260, itemId: "v2" });
    // A start trim moves the item's source in; the moment keeps its timeline frame.
    expect(after([{ _tag: "trimItem", itemId: "v2", edge: "start", frame: 340 }])).toEqual({
      timelineFrame: 360,
      itemId: "v2",
    });
    expect(after([{ _tag: "moveItem", itemId: "v2", start: 1000 }])).toEqual({
      timelineFrame: 1060,
      itemId: "v2",
    });
    expect(after([{ _tag: "deleteItem", itemIds: ["v1"], ripple: true }])).toEqual({
      timelineFrame: 60,
      itemId: "v2",
    });
    // The right half of a split is a new item; the moment goes with its frames.
    expect(after([{ _tag: "splitItem", itemId: "v2", atFrame: 330, newItemId: "v9" }])).toEqual({
      timelineFrame: 360,
      itemId: "v9",
    });
  });

  it("reports cut when the moment is trimmed away or deleted, and comes back with the old edit", () => {
    const document = edit(TWO_CLIPS);
    const anchor = anchorAt(document, 360);
    const trimmed = applied(document, [
      { _tag: "trimItem", itemId: "v2", edge: "end", frame: 350 },
    ]);
    expect(place(trimmed, anchor)).toEqual({ cut: true });
    const deleted = applied(document, [{ _tag: "deleteItem", itemIds: ["v2"], ripple: false }]);
    expect(place(deleted, anchor)).toEqual({ cut: true });
    // Undo and Make main show an earlier edit again: the same anchor resolves as before.
    expect(place(document, anchor)).toEqual({ timelineFrame: 360, itemId: "v2" });
  });

  it("follows keep-ranges and a restored range", () => {
    const document = edit([{ id: "v1", media: "a", start: 0, duration: 600, in: 0 }]);
    const anchor = anchorAt(document, 400);
    const kept = applied(document, [
      {
        _tag: "setKeepRanges",
        trackId: "V1",
        mediaId: "a",
        ranges: [
          { in: 0, duration: 100 },
          { in: 350, duration: 100 },
        ],
      },
    ]);
    expect(place(kept, anchor)).toMatchObject({ timelineFrame: 150 });
    const silenced = applied(document, [
      { _tag: "setKeepRanges", trackId: "V1", mediaId: "a", ranges: [{ in: 0, duration: 100 }] },
    ]);
    expect(place(silenced, anchor)).toEqual({ cut: true });
    const restored = applied(silenced, [
      { _tag: "restoreRange", trackId: "V1", mediaId: "a", range: { in: 380, duration: 60 } },
    ]);
    expect(place(restored, anchor)).toMatchObject({ timelineFrame: 120 });
  });

  it("stays with the copy it was made on when a clip plays twice", () => {
    // The hook: a's first 100 frames at the start and again after b.
    const document = edit([
      { id: "v1", media: "a", start: 0, duration: 100, in: 0 },
      { id: "v2", media: "b", start: 100, duration: 100, in: 0 },
      { id: "v3", media: "a", start: 200, duration: 100, in: 0 },
    ]);
    const second = anchorAt(document, 240);
    expect(second).toMatchObject({ itemId: "v3", sourceFrame: 40, copiesAtCreation: ["v1"] });
    expect(place(document, second)).toEqual({ timelineFrame: 240, itemId: "v3" });
    const first = anchorAt(document, 40);
    expect(place(document, first)).toEqual({ timelineFrame: 40, itemId: "v1" });
    // Deleting the commented copy cuts the comment; it never jumps to the other copy.
    const withoutSecond = applied(document, [
      { _tag: "deleteItem", itemIds: ["v3"], ripple: false },
    ]);
    expect(place(withoutSecond, second)).toEqual({ cut: true });
    expect(place(withoutSecond, first)).toEqual({ timelineFrame: 40, itemId: "v1" });
    // A split of the commented copy still follows the moment into the new half.
    const split = applied(document, [
      { _tag: "splitItem", itemId: "v3", atFrame: 220, newItemId: "v9" },
    ]);
    expect(place(split, second)).toEqual({ timelineFrame: 240, itemId: "v9" });
  });

  it("falls back to the longest other piece, then the earliest", () => {
    const anchor: CommentAnchor = {
      mediaId: "a",
      itemId: "gone",
      sourceFrame: 50,
      fps: FPS,
      timelineFrame: 50,
      copiesAtCreation: [],
    };
    const longer = edit([
      { id: "v1", media: "a", start: 0, duration: 60, in: 0 },
      { id: "v2", media: "a", start: 100, duration: 90, in: 0 },
    ]);
    expect(place(longer, anchor)).toEqual({ timelineFrame: 150, itemId: "v2" });
    const tied = edit([
      { id: "v2", media: "a", start: 100, duration: 60, in: 0 },
      { id: "v1", media: "a", start: 0, duration: 60, in: 0 },
    ]);
    expect(place(tied, anchor)).toEqual({ timelineFrame: 50, itemId: "v1" });
  });

  it("reports cut when the clip left the project or its item left the first video track", () => {
    const document = edit(TWO_CLIPS);
    const anchor = anchorAt(document, 360);
    const removed = applied(document, [
      { _tag: "deleteItem", itemIds: ["v2"], ripple: false },
      { _tag: "removeMedia", mediaId: "b" },
    ]);
    expect(place(removed, anchor)).toEqual({ cut: true });
    const moved = applied(document, [
      { _tag: "addTrack", track: { kind: "video", id: "V2", items: [] } },
      { _tag: "moveItem", itemId: "v2", toTrackId: "V2", start: 300 },
    ]);
    expect(place(moved, anchor)).toEqual({ cut: true });
  });

  it("keeps whole frames when the edit's rate differs from the one it was made at", () => {
    const document = edit(TWO_CLIPS);
    const anchor = { ...anchorAt(document, 360), fps: { num: 15, den: 1 }, sourceFrame: 30 };
    expect(place(document, anchor)).toEqual({ timelineFrame: 360, itemId: "v2" });
    // 23.976 to 30: frame 48 is 2.002 s, which is frame 60.
    const film = { ...anchor, fps: { num: 24000, den: 1001 }, sourceFrame: 48 };
    expect(place(document, film)).toEqual({ timelineFrame: 360, itemId: "v2" });
  });

  it("keeps every anchor honest through 500 seeded edits with repeated clips", () => {
    let state = 81;
    const random = () => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state / 2 ** 31;
    };
    const pick = <T>(values: ReadonlyArray<T>) => values[Math.floor(random() * values.length)]!;
    const between = (low: number, high: number) => low + Math.floor(random() * (high - low));
    const seen = { own: 0, moved: 0, cut: 0, back: 0, steps: 0 };
    for (let round = 0; round < 500; round++) {
      // 3-6 parts of two or three clips, end to end; now and then a part plays again (a repeat).
      const clips = MEDIA.slice(0, between(2, 4));
      const items: EditVideoItem[] = [];
      let at = 0;
      const sources: Record<string, number> = { a: 0, b: 0, c: 0 };
      for (let index = 0; index < between(3, 7); index++) {
        const from = pick(clips);
        const duration = between(30, 260);
        const repeat = random() < 0.3 ? Math.max(0, sources[from]! - between(0, 300)) : undefined;
        items.push({
          id: `v${index + 1}`,
          media: from,
          start: at,
          duration,
          in: repeat ?? sources[from]!,
        });
        at += duration;
        if (repeat === undefined)
          sources[from]! += duration + (random() < 0.5 ? 0 : between(0, 100));
      }
      const start = edit(items);
      const anchors = Array.from({ length: 4 }, () => anchorAt(start, between(0, at)));
      const wasCut = anchors.map(() => false);
      let document = start;
      for (let move = 0; move < between(2, 7); move++) {
        const placed = videoItems(document);
        if (placed.length === 0) break;
        const end = Math.max(...placed.map((item) => item.start + item.duration));
        const target = pick(placed);
        const inside = () => target.start + between(1, Math.max(2, target.duration));
        const ops: EditOp[] = pick([
          () => [{ _tag: "trimItem", itemId: target.id, edge: "end", frame: inside() }],
          () => [{ _tag: "trimItem", itemId: target.id, edge: "start", frame: inside() - 1 }],
          () => [{ _tag: "deleteItem", itemIds: [target.id], ripple: true }],
          () => [{ _tag: "deleteItem", itemIds: [target.id], ripple: false }],
          () => [{ _tag: "splitItem", itemId: target.id, atFrame: inside() }],
          () => [{ _tag: "moveItem", itemId: target.id, start: between(0, end + 100) }],
          () => [
            {
              _tag: "setKeepRanges",
              trackId: "V1",
              mediaId: target.media,
              ranges: [
                { in: 0, duration: between(40, 140) },
                { in: between(200, 300), duration: between(40, 240) },
              ],
              start: random() < 0.5 ? 0 : end + 10,
            },
          ],
          () => [
            {
              _tag: "restoreRange",
              trackId: "V1",
              mediaId: target.media,
              range: { in: between(0, 400), duration: between(20, 200) },
            },
          ],
        ] satisfies ReadonlyArray<() => EditOp[]>)();
        const result = applyEditOps(document, ops);
        // A gesture the edit refuses on its own (an overlap) is not a cut to check.
        if (result._tag === "failed" || !validateEditDocument(result.document).ok) continue;
        document = result.document;
        seen.steps += 1;
        anchors.forEach((anchor, index) => {
          const where = `round ${round} move ${move} anchor ${index}: ${JSON.stringify(ops)}`;
          const now = place(document, anchor);
          const candidates = showing(document, anchor);
          const own = candidates.find((item) => item.id === anchor.itemId);
          const fresh = candidates
            .filter((item) => !anchor.copiesAtCreation.includes(item.id))
            .toSorted((x, y) => y.duration - x.duration || x.start - y.start);
          if ("cut" in now) {
            // Cut only when nothing but the copies it never belonged to still shows the frame.
            expect(own, where).toBeUndefined();
            expect(fresh, where).toEqual([]);
            seen.cut += 1;
            wasCut[index] = true;
            return;
          }
          const item = videoItems(document).find((entry) => entry.id === now.itemId)!;
          // The frame it points at really plays the commented source frame of its clip.
          expect(item.media, where).toBe(anchor.mediaId);
          expect(now.timelineFrame - item.start + item.in, where).toBe(anchor.sourceFrame);
          expect(now.timelineFrame, where).toBeGreaterThanOrEqual(item.start);
          expect(now.timelineFrame, where).toBeLessThan(item.start + item.duration);
          if (own !== undefined) {
            expect(now.itemId, where).toBe(anchor.itemId);
            seen.own += 1;
          } else {
            expect(anchor.copiesAtCreation, where).not.toContain(now.itemId);
            expect(now.itemId, where).toBe(fresh[0]!.id);
            seen.moved += 1;
          }
          if (wasCut[index]) seen.back += 1;
          wasCut[index] = false;
        });
      }
      // The starting edit again (an undo of everything): every comment is back on its frame.
      anchors.forEach((anchor) => {
        expect(place(start, anchor)).toEqual({
          timelineFrame: anchor.timelineFrame,
          itemId: anchor.itemId,
        });
      });
    }
    // Every outcome is well covered, so the checks above are not vacuous.
    expect(seen.steps).toBeGreaterThan(1200);
    expect(seen.own).toBeGreaterThan(1000);
    expect(seen.moved).toBeGreaterThan(100);
    expect(seen.cut).toBeGreaterThan(500);
    expect(seen.back).toBeGreaterThan(20);
  });
});
