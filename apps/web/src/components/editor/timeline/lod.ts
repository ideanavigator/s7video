// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Level of detail (S7V-033): clips under 4 px go to a canvas strip, unless they have 12 px to
 * themselves (S7V-104), so mounted DOM is bounded by screen pixels, not clip count. A lagging
 * "detail scale", moving only past a fifth of a zoom change, stops clips swapping in and out.
 */
import { CLIP_MIN_DRAW_PX } from "./laneGeometry";
import type { TimelineItem } from "./timelineModel";

export const LOD_MIN_CLIP_PX = 4;
const DETAIL_SCALE_STEP = 1.2;

/** The scale LOD decides at: the previous one, unless the zoom moved past the hysteresis band. */
export function nextDetailScale(previous: number | null, pxPerFrame: number): number {
  if (previous === null || previous <= 0) return pxPerFrame;
  const ratio = pxPerFrame / previous;
  return ratio > DETAIL_SCALE_STEP || ratio < 1 / DETAIL_SCALE_STEP ? pxPerFrame : previous;
}

/** Whether a clip of `durationFrames` is wide enough to mount at detail scale `detailScale`. */
export const isMountedClip = (durationFrames: number, detailScale: number): boolean =>
  durationFrames * detailScale >= LOD_MIN_CLIP_PX;

/**
 * Whether a clip may draw wider than its frames before the next render: under the minimum at this
 * scale, or within the zoom band the detail scale holds through.
 */
export const mayDrawWide = (durationFrames: number, detailScale: number): boolean =>
  durationFrames * detailScale < CLIP_MIN_DRAW_PX * DETAIL_SCALE_STEP;

/** Whether `items[index]` has its row to itself for the `CLIP_MIN_DRAW_PX` it draws over. */
const isIsolated = (items: ReadonlyArray<TimelineItem>, index: number, detailScale: number) => {
  const next = items[index + 1];
  return next === undefined || (next.start - items[index]!.start) * detailScale >= CLIP_MIN_DRAW_PX;
};

export interface LodSplit {
  /** Indexes into the row's items, mounted as `TimelineClip`. */
  readonly mounted: ReadonlyArray<number>;
  /** Items drawn into the row's canvas strip. */
  readonly strip: ReadonlyArray<TimelineItem>;
}

/** Splits the row's items `[from, …)` that start before `endFrame`. */
export function splitByDetail(
  items: ReadonlyArray<TimelineItem>,
  from: number,
  endFrame: number,
  detailScale: number,
): LodSplit {
  const mounted: number[] = [];
  const strip: TimelineItem[] = [];
  for (let index = from; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.start >= endFrame) break;
    if (isMountedClip(item.duration, detailScale) || isIsolated(items, index, detailScale)) {
      mounted.push(index);
    } else strip.push(item);
  }
  return { mounted, strip };
}
