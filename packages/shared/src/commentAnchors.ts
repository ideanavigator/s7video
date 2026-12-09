// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Where a review comment's moment plays (S7V-081). A comment keeps the clip and source frame it
 * was made on and never moves in storage; its place is worked out against whichever edit is
 * shown, so it follows cuts, undo and Make main. Same placement helpers as caption carry.
 */
import type { CommentAnchor, EditDocument, EditRational } from "@t3tools/contracts";

import { firstVideoTrack, toRate } from "./timelinePlacement.ts";

/**
 * What an anchor needs of an edit: its rate, its clips and the first video track's items. Small
 * enough to keep for every saved version.
 */
export interface AnchorTimeline {
  readonly fps: EditRational;
  readonly media: ReadonlySet<string>;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly media: string;
    readonly start: number;
    readonly duration: number;
    readonly in: number;
  }>;
}

export const anchorTimelineOf = (
  document: Pick<EditDocument, "fps" | "media" | "tracks">,
): AnchorTimeline => ({
  fps: document.fps,
  media: new Set(document.media.map((media) => media.id)),
  items: (firstVideoTrack(document)?.items ?? []).map((item) => ({
    id: item.id,
    media: item.media,
    start: item.start,
    duration: item.duration,
    in: item.in,
  })),
});

type AnchorItem = AnchorTimeline["items"][number];

const shows = (item: AnchorItem, media: string, frame: number) =>
  item.media === media && item.in <= frame && frame < item.in + item.duration;

/**
 * The anchor for the frame under the playhead: the first-track item that plays there and the
 * source frame it shows. None in a gap or past the end.
 */
export function commentAnchorAt(
  timeline: AnchorTimeline,
  timelineFrame: number,
): Omit<CommentAnchor, "version"> | undefined {
  const item = timeline.items.find(
    (entry) => entry.start <= timelineFrame && timelineFrame < entry.start + entry.duration,
  );
  if (item === undefined) return undefined;
  const sourceFrame = timelineFrame - item.start + item.in;
  return {
    mediaId: item.media,
    itemId: item.id,
    sourceFrame,
    fps: timeline.fps,
    timelineFrame,
    copiesAtCreation: timeline.items
      .filter((entry) => entry.id !== item.id && shows(entry, item.media, sourceFrame))
      .map((entry) => entry.id),
  };
}

export type AnchorPlace =
  | { readonly timelineFrame: number; readonly itemId: string }
  | { readonly cut: true };

const CUT: AnchorPlace = { cut: true };

/**
 * The frame that shows the anchor's source frame: on the item the comment was made on, else on
 * the longest (then earliest) other item of the clip that did not show it back then (a split's
 * new half), else cut. An item that already showed it is another copy, never a fallback.
 */
export function resolveCommentAnchor(timeline: AnchorTimeline, anchor: CommentAnchor): AnchorPlace {
  if (!timeline.media.has(anchor.mediaId)) return CUT;
  const same = anchor.fps.num === timeline.fps.num && anchor.fps.den === timeline.fps.den;
  const frame = same ? anchor.sourceFrame : toRate(anchor.sourceFrame, anchor.fps, timeline.fps);
  const placeIn = (item: AnchorItem) => ({
    timelineFrame: frame - item.in + item.start,
    itemId: item.id,
  });
  const showing = timeline.items.filter((item) => shows(item, anchor.mediaId, frame));
  const own = showing.find((item) => item.id === anchor.itemId);
  if (own !== undefined) return placeIn(own);
  const copies = new Set(anchor.copiesAtCreation);
  let best: AnchorItem | undefined;
  for (const item of showing) {
    if (copies.has(item.id)) continue;
    if (
      best === undefined ||
      item.duration > best.duration ||
      (item.duration === best.duration && item.start < best.start)
    ) {
      best = item;
    }
  }
  return best === undefined ? CUT : placeIn(best);
}
