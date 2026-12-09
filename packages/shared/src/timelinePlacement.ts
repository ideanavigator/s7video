// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Where a clip's source frames play on the timeline: the helpers caption carry (S7V-075,
 * `captionWords.ts`) and comment anchors (S7V-081, `commentAnchors.ts`) share. Only the first
 * video track counts, as in the player and the export.
 */
import type { EditDocument, EditRational } from "@t3tools/contracts";

/** The first video track: the one the export renders (`plan_segments`). */
export const firstVideoTrack = (document: Pick<EditDocument, "tracks">) =>
  document.tracks.find((track) => track.kind === "video");

/** `floor(frame * to / from + 1/2)`, exactly: the engine's `_to_rate`. */
export function toRate(frame: number, from: EditRational, to: EditRational): number {
  const a = BigInt(to.num) * BigInt(from.den);
  const b = BigInt(to.den) * BigInt(from.num);
  const twice = 2n * BigInt(frame) * a + b;
  const divisor = 2n * b;
  // Frames are never negative, so BigInt's truncating division is the floor.
  return Number(twice / divisor);
}

export type Span = readonly [start: number, end: number];

/** `media`'s items on the first video track, as timeline start and source in. */
export const placementsOf = (document: Pick<EditDocument, "tracks">, media: string) =>
  (firstVideoTrack(document)?.items ?? [])
    .filter((item) => item.media === media)
    .map((item) => ({
      id: item.id,
      start: item.start,
      end: item.start + item.duration,
      in: item.in,
    }));

/** Source frames `source` as timeline frames of `now`, or none where it doesn't show them. */
export function pieceIn(
  now: { start: number; end: number; in: number },
  source: Span,
): Span | undefined {
  const low = Math.max(source[0], now.in);
  const high = Math.min(source[1], now.in + (now.end - now.start));
  return high <= low ? undefined : [low - now.in + now.start, high - now.in + now.start];
}
