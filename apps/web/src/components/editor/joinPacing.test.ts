// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import type { TimelineSegment } from "../../editor/editPlayback";
import {
  pacingAwayFromJoins,
  pairPacing,
  tooBusyToJudgeJoins,
  type PresentedFrame,
} from "./joinPacing";

const FRAME_MS = 1000 / 30;
const segment = (start: number, end: number): TimelineSegment => ({
  mediaId: "a",
  start,
  end,
  in: 0,
  muted: false,
});
const SEGMENTS = [segment(0, 30), segment(30, 60)];

/** Edit frames 0..59 presented one per frame, with `hold` extra frames held on screen at each key. */
const play = (
  hold: Readonly<Record<number, number>> = {},
  skip: ReadonlySet<number> = new Set(),
) => {
  const frames: PresentedFrame[] = [];
  let slot = 0;
  for (let edit = 0; edit < 60; edit += 1) {
    if (skip.has(edit)) {
      slot += 1;
      continue;
    }
    frames.push({ at: slot * FRAME_MS, edit });
    slot += 1 + (hold[edit] ?? 0);
  }
  return frames;
};

describe("joinPacing (S7V-178)", () => {
  it("counts frozen and skipped frames between two presented frames, as at a join", () => {
    const at = (frames: number) => frames * FRAME_MS;
    expect(pairPacing({ at: 0, edit: 29 }, { at: at(1), edit: 30 }, FRAME_MS)).toMatchObject({
      frozen: 0,
      skipped: 0,
    });
    expect(pairPacing({ at: 0, edit: 29 }, { at: at(6), edit: 30 }, FRAME_MS).frozen).toBe(5);
    expect(pairPacing({ at: 0, edit: 29 }, { at: at(1), edit: 33 }, FRAME_MS).skipped).toBe(2);
    // A gap in the edit is black by design, not frozen.
    expect(pairPacing({ at: 0, edit: 29 }, { at: at(16), edit: 45 }, FRAME_MS, 15)).toMatchObject({
      frozen: 0,
      skipped: 0,
    });
  });

  it("finds nothing away from joins when every frame is on time", () => {
    const away = pacingAwayFromJoins(play(), SEGMENTS, FRAME_MS);
    expect([away.frozen, away.skipped]).toEqual([0, 0]);
    expect(tooBusyToJudgeJoins(away)).toBe(false);
    // 30-frame segments clear of a 5-frame margin each side: 20 frames, 19 pairs each.
    expect(away.pairs).toBe(38);
  });

  it("counts a frozen frame in the middle of a segment as the machine's, with the worst pair", () => {
    const away = pacingAwayFromJoins(play({ 12: 4 }), SEGMENTS, FRAME_MS);
    expect(away.frozen).toBe(4);
    expect(away.worst).toMatchObject({ at: 12, frozen: 4, steps: 1 });
    expect(tooBusyToJudgeJoins(away)).toBe(true);
  });

  it("allows the run one join's worth of frozen frames away from joins, and no more", () => {
    expect(tooBusyToJudgeJoins(pacingAwayFromJoins(play({ 12: 1 }), SEGMENTS, FRAME_MS))).toBe(
      false,
    );
    expect(
      tooBusyToJudgeJoins(pacingAwayFromJoins(play({ 12: 1, 40: 1 }), SEGMENTS, FRAME_MS)),
    ).toBe(true);
  });

  it("counts a skipped frame in the middle of a segment", () => {
    // Frames 40 and 41 never present; the clock still moves on. One step is slack, as at a join.
    const frames = play({}, new Set([40, 41])).map((frame) =>
      frame.edit > 41 ? { ...frame, at: frame.at - 2 * FRAME_MS } : frame,
    );
    const away = pacingAwayFromJoins(frames, SEGMENTS, FRAME_MS);
    expect(away.skipped).toBe(1);
    expect(tooBusyToJudgeJoins(away)).toBe(true);
  });

  it("leaves frames near a join out of the busy check (no check judges them)", () => {
    // Held at the last frame before the join, at the first after it, and as the element settles.
    const away = pacingAwayFromJoins(
      play({ 29: 5, 30: 2, 33: 1, 1: 3, 4: 1, 56: 2 }),
      SEGMENTS,
      FRAME_MS,
    );
    expect([away.frozen, away.skipped]).toEqual([0, 0]);
  });
});
