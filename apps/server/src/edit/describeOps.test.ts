// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-104: an Editor-made version's line says what happened to the video, in editing words.
import type { EditDocument, EditOp } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { describeOps } from "./describeOps.ts";

const fps30 = { num: 30, den: 1 };

const document = (fps = fps30): EditDocument => ({
  version: 1,
  fps,
  canvas: { width: 1080, height: 1920 },
  media: [
    {
      id: "cam",
      kind: "video",
      path: "assets/talking-head-01.mp4",
      fingerprint: { sha256: "cd".repeat(32), size: 10 },
      probe: { durationFrames: 6000, hasVideo: true, hasAudio: true },
    },
    {
      id: "whoosh",
      kind: "audio",
      path: "assets/whoosh.wav",
      fingerprint: { sha256: "ab".repeat(32), size: 10 },
      probe: { durationFrames: 21, hasVideo: false, hasAudio: true },
    },
  ],
  tracks: [
    {
      kind: "video",
      id: "V1",
      items: [
        { id: "a", media: "cam", start: 0, duration: 3000, in: 0 },
        { id: "b", media: "cam", start: 3000, duration: 1200, in: 3600 },
      ],
    },
    { kind: "caption", id: "C1", items: [] },
    {
      kind: "sfx",
      id: "S1",
      items: [{ id: "s", media: "whoosh", start: 60, duration: 21, in: 0 }],
    },
    { kind: "music", id: "M1", items: [] },
  ],
  markers: [],
  metadata: {},
});

/** One Editor op of every tag, with the line it gets. */
const CASES: ReadonlyArray<readonly [EditOp, string]> = [
  [
    { _tag: "setKeepRanges", trackId: "V1", mediaId: "cam", ranges: [{ in: 0, duration: 3780 }] },
    "Cut 14 s from talking-head-01",
  ],
  [
    { _tag: "restoreRange", trackId: "V1", mediaId: "cam", range: { in: 3000, duration: 90 } },
    "Put back 3 s",
  ],
  [{ _tag: "setCaptions", trackId: "C1", captions: [] }, "Changed the captions"],
  [
    {
      _tag: "insertItem",
      trackId: "M1",
      item: { media: "whoosh", start: 360, duration: 21, in: 0 },
    },
    "Added music at 0:12",
  ],
  [
    {
      _tag: "insertItem",
      trackId: "S1",
      item: { media: "whoosh", start: 90, duration: 21, in: 0 },
    },
    "Added a sound effect at 0:03",
  ],
  [{ _tag: "moveItem", itemId: "s", start: 360 }, "Moved a sound effect to 0:12"],
  [{ _tag: "trimItem", itemId: "a", edge: "end", frame: 1440 }, "Trimmed the clip's end to 0:48"],
  [{ _tag: "splitItem", itemId: "b", atFrame: 2790 }, "Split the clip at 1:33"],
  [{ _tag: "deleteItem", itemIds: ["a"], ripple: false }, "Deleted a clip"],
  [{ _tag: "deleteItem", itemIds: ["a"], ripple: true }, "Deleted a clip and closed the gap"],
  [{ _tag: "setItemProps", itemId: "s", props: { gainDb: -6 } }, "Changed the volume"],
  [{ _tag: "setItemProps", itemId: "a", props: { opacity: 0.5 } }, "Changed a clip's transparency"],
  [
    {
      _tag: "setItemProps",
      itemId: "a",
      props: { zoom: { scale: 1.2, anchorX: 0.5, anchorY: 0.5, rampFrames: 0 } },
    },
    "Zoomed in at 0:00",
  ],
  [{ _tag: "addTrack", track: { kind: "music", id: "M2", items: [] } }, "Added a music track"],
  [{ _tag: "setCaptionStyle", trackId: "C1", style: "bold" }, "Changed the caption style"],
  [{ _tag: "setTrackProps", trackId: "M1", props: { muted: true } }, "Muted all music clips"],
  [
    {
      _tag: "putMedia",
      media: {
        id: "intro",
        kind: "video",
        path: "assets/intro-take.mov",
        fingerprint: { sha256: "ef".repeat(32), size: 10 },
        probe: { durationFrames: 300, hasVideo: true, hasAudio: true },
      },
    },
    "Added intro-take to Media",
  ],
  [{ _tag: "removeMedia", mediaId: "whoosh" }, "Removed whoosh from Media"],
  [{ _tag: "setMarkers", markers: [] }, "Changed the markers"],
  [{ _tag: "setCanvas", canvas: { width: 1080, height: 1080 } }, "Changed the video's shape"],
];

describe("describeOps", () => {
  it("words every op tag in editing words", () => {
    const tags = new Set(CASES.map(([op]) => op._tag));
    expect(tags.size).toBe(16);
    for (const [op, line] of CASES) {
      expect(describeOps([op], document(), "timeline")).toBe(line);
    }
  });

  it("never says item, a bare track or Assets", () => {
    for (const [op] of CASES) {
      const line = describeOps([op], document(), "timeline");
      expect(line).not.toMatch(/an item|a track|Changed a track|Assets/u);
    }
  });

  it("names a split's time at 29.97 fps too", () => {
    const ntsc = { num: 30000, den: 1001 };
    // 93 s × 29.97 = 2787.2, so frame 2787 is still 1:32 and 2788 is the first at 1:33.
    expect(describeOps([{ _tag: "splitItem", itemId: "b", atFrame: 2787 }], document(ntsc))).toBe(
      "Split the clip at 1:32",
    );
    expect(describeOps([{ _tag: "splitItem", itemId: "b", atFrame: 2788 }], document(ntsc))).toBe(
      "Split the clip at 1:33",
    );
  });

  it("says hours the way the player does", () => {
    const op: EditOp = {
      _tag: "insertItem",
      trackId: "M1",
      item: { id: "m", media: "whoosh", start: 30 * 3725, duration: 21, in: 0 },
    };
    expect(describeOps([op], document(), "timeline")).toBe("Added music at 1:02:05");
  });

  it("keeps the time when one press splits every clip under the playhead", () => {
    const withMusic = document();
    const bed = { id: "bed", media: "whoosh", start: 0, duration: 6000, in: 0 };
    const tracks = withMusic.tracks.map((track) =>
      track.kind === "music" ? { ...track, items: [bed] } : track,
    );
    expect(
      describeOps(
        [
          { _tag: "splitItem", itemId: "b", atFrame: 3150 },
          { _tag: "splitItem", itemId: "bed", atFrame: 3150 },
        ],
        { ...withMusic, tracks },
        "timeline",
      ),
    ).toBe("Split 2 clips at 1:45");
    expect(
      describeOps(
        [
          { _tag: "trimItem", itemId: "b", edge: "end", frame: 3900 },
          { _tag: "trimItem", itemId: "bed", edge: "end", frame: 3900 },
        ],
        { ...withMusic, tracks },
        "timeline",
      ),
    ).toBe("Trimmed 2 clips to 2:10");
  });

  it("counts a group gesture in one line", () => {
    expect(
      describeOps(
        [
          { _tag: "moveItem", itemId: "a", start: 30 },
          { _tag: "moveItem", itemId: "b", start: 3030 },
        ],
        document(),
        "timeline",
      ),
    ).toBe("Moved 2 clips");
  });

  it("names each change of a kind that has no counted line", () => {
    const track = (kind: "video" | "sfx", id: string) =>
      ({ _tag: "addTrack", track: { kind, id, items: [] } }) as const;
    expect(describeOps([track("video", "V9"), track("sfx", "S9")], document(), "timeline")).toBe(
      "Added a video track; Added a sound effects track",
    );
    // The same line twice is said once.
    expect(describeOps([track("sfx", "S8"), track("sfx", "S9")], document(), "timeline")).toBe(
      "Added a sound effects track",
    );
  });

  it("keeps a transcript edit's one line", () => {
    expect(
      describeOps(
        [{ _tag: "setKeepRanges", trackId: "V1", mediaId: "cam", ranges: [] }],
        document(),
        "transcript",
      ),
    ).toBe("Cut words in the transcript");
  });
});
