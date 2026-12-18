// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Lane geometry as percentages (S7V-033) of a span box exactly `durationFrames × px-per-frame`
 * wide, whose width the controller writes. A zoom step then changes a few box widths and the
 * browser re-lays out the clips; no clip is restyled and React does not render.
 */

/** The x position of `frames` in a span of `durationFrames` (fractional for ruler ticks). */
export const spanX = (frames: number, durationFrames: number): string =>
  `${(frames / durationFrames) * 100}%`;

/**
 * The narrowest a mounted clip draws (S7V-104), so a short sound stays visible and clickable. Its
 * box, which is its hit area, grows to the right; its frames, snapping and edits don't change.
 */
export const CLIP_MIN_DRAW_PX = 12;

/** A clip's width: a pixel gap after it, never under `CLIP_MIN_DRAW_PX`. */
export const spanWidth = (frames: number, durationFrames: number): string =>
  `max(${CLIP_MIN_DRAW_PX}px, calc(${(frames / durationFrames) * 100}% - 1px))`;

/** Marks a comment's pin on the ruler (S7V-083): the controller leaves presses and keys on it alone. */
export const PIN_ATTRIBUTE = "data-timeline-pin";

/** Marks an element the controller sizes to the span on every zoom step. */
export const SPAN_ATTRIBUTE = "data-timeline-span";
