// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * How `multi-clip-gapless` judges presented frames (S7V-039, S7V-178): time beyond (e2 - e1) frames
 * between consecutive frames is black or frozen; a bigger step than the time allows is skipped. At a
 * join that blames the join; away from joins a busy machine and a player dropping frames look alike.
 */
import type { TimelineSegment } from "../../editor/editPlayback";

export interface PresentedFrame {
  /** Expected display time, ms. */
  readonly at: number;
  /** The edit frame on screen. */
  readonly edit: number;
}

export interface FramePairPacing {
  readonly spanFrames: number;
  readonly steps: number;
  readonly frozen: number;
  readonly skipped: number;
}

/** `blackFrames` is a gap the edit itself puts between the two frames. */
export function pairPacing(
  last: PresentedFrame,
  first: PresentedFrame,
  frameMs: number,
  blackFrames = 0,
): FramePairPacing {
  const spanFrames = (first.at - last.at) / frameMs;
  const steps = first.edit - last.edit;
  return {
    spanFrames: Math.round(spanFrames * 10) / 10,
    steps,
    frozen: Math.max(0, Math.round(spanFrames) - steps),
    skipped: Math.max(
      0,
      steps - blackFrames - Math.max(1, Math.round(spanFrames) - blackFrames) - 1,
    ),
  };
}

/**
 * Frames this close to a segment's start or end are left out of the busy check: on an idle machine
 * the new element still held a frame 3 frames after a join (S7V-178). No check judges them; the
 * join check reads only the one pair across the join, as before S7V-178.
 */
const JOIN_MARGIN_FRAMES = 5;

export interface AwayFromJoins {
  /** Consecutive presented pairs inside one segment, clear of its joins. */
  readonly pairs: number;
  /** Black or frozen frames across those pairs. */
  readonly frozen: number;
  /** Skipped frames across those pairs. */
  readonly skipped: number;
  /** The worst pair, for the report. */
  readonly worst: (FramePairPacing & { readonly at: number }) | null;
}

/** Pacing between presented frames away from every join: what the machine and player delivered. */
export function pacingAwayFromJoins(
  presented: ReadonlyArray<PresentedFrame>,
  segments: ReadonlyArray<TimelineSegment>,
  frameMs: number,
): AwayFromJoins {
  const clearOfJoins = (edit: number) =>
    segments.findIndex(
      (segment) =>
        edit >= segment.start + JOIN_MARGIN_FRAMES && edit < segment.end - JOIN_MARGIN_FRAMES,
    );
  let pairs = 0;
  let frozen = 0;
  let skipped = 0;
  let worst: AwayFromJoins["worst"] = null;
  for (let index = 1; index < presented.length; index += 1) {
    const last = presented[index - 1]!;
    const first = presented[index]!;
    const segment = clearOfJoins(last.edit);
    if (segment === -1 || clearOfJoins(first.edit) !== segment) continue;
    const pacing = pairPacing(last, first, frameMs);
    pairs += 1;
    frozen += pacing.frozen;
    skipped += pacing.skipped;
    if (worst === null || pacing.frozen + pacing.skipped > worst.frozen + worst.skipped) {
      worst = { ...pacing, at: last.edit };
    }
  }
  return { pairs, frozen, skipped, worst };
}

/**
 * Away from joins the whole run gets one join's allowance: at most one black or frozen frame and
 * no skipped frame. More says the machine was too busy to judge the joins, or the player drops
 * frames inside a segment.
 */
export const tooBusyToJudgeJoins = (away: AwayFromJoins) => away.frozen > 1 || away.skipped > 0;
