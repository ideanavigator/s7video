// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import type { TimelineItem, TimelineRow } from "./timelineModel";
import { refusalSentence } from "./timelineRefusals";

const fps = { num: 30, den: 1 };

const item = (id: string, start: number, mediaId: string | null = "cam"): TimelineItem => ({
  id,
  start,
  duration: 30,
  label: id,
  mediaId,
  in: 0,
  linkId: null,
  mediaFrames: 10_000,
});
const row = (items: TimelineItem[]): TimelineRow => ({
  id: "V1",
  kind: "video",
  label: "Video",
  items,
  muted: false,
  locked: false,
  real: true,
});

describe("refusalSentence (S7V-106)", () => {
  it("names a split clip's pieces as parts, and says where in chat words", () => {
    // One clip split into three: the last part dropped onto the first.
    const parts = [row([item("p3", 200), item("p1", 0), item("p2", 100)])];
    expect(refusalSentence(parts, "overlap", { itemId: "p3", start: 0 }, fps)).toBe(
      "There's already a clip there. Drop it on an empty spot, or say “move the last part to the start”.",
    );
    expect(refusalSentence(parts, "overlap", { itemId: "p2", start: 360 }, fps)).toMatch(
      /say “move the second part to 0:12/u,
    );
  });

  it("names different clips as clips, and a lone clip without an ordinal", () => {
    const clips = [row([item("a", 0, "cam"), item("b", 100, "phone")])];
    expect(refusalSentence(clips, "overlap", { itemId: "a", start: 0 }, fps)).toContain(
      "“move the first clip to the start”",
    );
    expect(
      refusalSentence([row([item("a", 400)])], "overlap", { itemId: "a", start: 0 }, fps),
    ).toContain("“move the clip to the start”");
  });

  it("names a clip past the eighth by where it starts", () => {
    const many = [row(Array.from({ length: 10 }, (_, index) => item(`c${index}`, index * 30)))];
    expect(refusalSentence(many, "overlap", { itemId: "c8", start: 0 }, fps)).toContain(
      "“move the part at 0:08",
    );
  });

  it("ends at the empty spot when the drop is not known", () => {
    expect(refusalSentence([row([item("a", 0)])], "overlap", undefined, fps)).toBe(
      "There's already a clip there. Drop it on an empty spot.",
    );
  });

  it("gives each other reason its own sentence", () => {
    const rows = [row([item("a", 0)])];
    expect(refusalSentence(rows, "other-kind", undefined, fps)).toBe(
      "That track holds a different kind of clip. Drop it on a track like the one it came from.",
    );
    expect(refusalSentence(rows, "locked", undefined, fps)).toBe(
      "That track is locked, so its clips can't change.",
    );
    expect(refusalSentence(rows, "missing", undefined, fps)).toBe(
      "That clip is no longer in the edit.",
    );
  });
});
