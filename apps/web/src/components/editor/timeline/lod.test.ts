// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { CLIP_MIN_DRAW_PX, spanWidth } from "./laneGeometry";
import { isMountedClip, LOD_MIN_CLIP_PX, mayDrawWide, nextDetailScale, splitByDetail } from "./lod";
import type { TimelineItem } from "./timelineModel";

const item = (id: string, start: number, duration: number): TimelineItem => ({
  id,
  start,
  duration,
  label: id,
  mediaId: null,
  in: 0,
  linkId: null,
  mediaFrames: null,
});

describe("lod", () => {
  it("sends clips under 4 px to the canvas strip", () => {
    expect(LOD_MIN_CLIP_PX).toBe(4);
    expect(isMountedClip(2, 2)).toBe(true);
    expect(isMountedClip(1, 3.99)).toBe(false);
    const items = [item("a", 0, 1), item("b", 1, 10), item("c", 11, 2), item("d", 40, 50)];
    const split = splitByDetail(items, 0, 30, 2);
    expect(split.mounted).toEqual([1, 2]);
    expect(split.strip.map((entry) => entry.id)).toEqual(["a"]);
  });

  // S7V-104 AC-6: a short sound with room around it is mounted, drawn at 12 px, and clickable.
  it("mounts a clip under 4 px when nothing on its row starts in the 12 px it draws over", () => {
    expect(CLIP_MIN_DRAW_PX).toBe(12);
    // A 0.3 s sound (9 frames at 30 fps) zoomed out to 0.1 px a frame is under 1 px.
    const sound = [item("music", 0, 300), item("whoosh", 600, 9), item("pop", 900, 9)];
    expect(splitByDetail(sound, 0, 1_000, 0.1)).toEqual({ mounted: [0, 1, 2], strip: [] });
    // The next item starts 11 px after "a": it goes to the strip; "b" has 12 px, "c" the rest.
    const crowded = [item("a", 0, 2), item("b", 110, 2), item("c", 230, 2)];
    expect(splitByDetail(crowded, 0, 1_000, 0.1).mounted).toEqual([1, 2]);
    expect(splitByDetail(crowded, 0, 1_000, 0.1).strip.map((entry) => entry.id)).toEqual(["a"]);
  });

  it("keeps a dense row of tiny clips in the strip, so mounted clips stay bounded", () => {
    // 1,000 one-frame clips a frame apart at 0.5 px a frame: none has 12 px to itself.
    const dense = Array.from({ length: 1_000 }, (_, index) => item(`c${index}`, index * 2, 1));
    const split = splitByDetail(dense, 0, 2_000, 0.5);
    expect(split.mounted).toEqual([999]);
    expect(split.strip).toHaveLength(999);
  });

  it("marks the clips that may draw wider than their frames before the next render", () => {
    // 12 px at the minimum, and the 20% the detail scale holds through.
    expect(mayDrawWide(9, 0.1)).toBe(true);
    expect(mayDrawWide(14, 1)).toBe(true);
    expect(mayDrawWide(15, 1)).toBe(false);
    expect(spanWidth(9, 900)).toBe("max(12px, calc(1% - 1px))");
  });

  it("holds the detail scale through small zoom changes (hysteresis)", () => {
    expect(nextDetailScale(null, 2)).toBe(2);
    // A 1-frame clip at 4 px stays mounted while the zoom wobbles to 3.5 px...
    expect(nextDetailScale(4, 3.5)).toBe(4);
    expect(nextDetailScale(4, 4.6)).toBe(4);
    // ...and moves once the zoom leaves the band.
    expect(nextDetailScale(4, 3.2)).toBe(3.2);
    expect(nextDetailScale(4, 5)).toBe(5);
  });
});
