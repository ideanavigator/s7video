// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * What a refused drop says (S7V-106, UX guide rule 9): one plain sentence per reason, with the way
 * forward, and for a taken spot the words that do the move in the chat.
 */
import type { EditRational } from "@t3tools/contracts";

import { formatPlaybackClock } from "../../../editor/editPlayback";
import type { MoveRefusal } from "./controllers/groupMove";
import type { TimelineRow } from "./timelineModel";

/** How long a refused drop's note stays, unless the next gesture clears it first. */
export const REFUSAL_NOTICE_MS = 4000;

/**
 * A change the server refused that the timeline allowed: rare, and its own reason names ids and
 * frames. A drag, split, delete or nudge can all end here, so the words fit each of them.
 */
export const SERVER_REFUSAL =
  "That change couldn't be made, so your edit is as it was. Try again, or ask in the chat.";

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];

/** Where the dragged clip was meant to land. */
export interface RefusedDrop {
  readonly itemId: string;
  readonly start: number;
}

/** "the last part", "the second clip": the dragged clip as the chat would name it. */
function nameInChat(rows: ReadonlyArray<TimelineRow>, itemId: string, fps: EditRational): string {
  const row = rows.find((candidate) => candidate.items.some((item) => item.id === itemId));
  if (row === undefined) return "the clip";
  const items = [...row.items].toSorted((a, b) => a.start - b.start);
  const index = items.findIndex((item) => item.id === itemId);
  const item = items[index]!;
  // Pieces of one clip after a split are "parts", as people say them.
  const noun =
    item.mediaId !== null &&
    items.some((other) => other.id !== item.id && other.mediaId === item.mediaId)
      ? "part"
      : "clip";
  if (items.length === 1) return `the ${noun}`;
  if (index === items.length - 1) return `the last ${noun}`;
  const ordinal = ORDINALS[index];
  return ordinal === undefined
    ? `the ${noun} at ${formatPlaybackClock(item.start, fps)}`
    : `the ${ordinal} ${noun}`;
}

export function refusalSentence(
  rows: ReadonlyArray<TimelineRow>,
  refusal: MoveRefusal | "missing",
  drop: RefusedDrop | undefined,
  fps: EditRational,
): string {
  switch (refusal) {
    case "overlap": {
      if (drop === undefined) return "There's already a clip there. Drop it on an empty spot.";
      const where = drop.start === 0 ? "the start" : formatPlaybackClock(drop.start, fps);
      return `There's already a clip there. Drop it on an empty spot, or say “move ${nameInChat(rows, drop.itemId, fps)} to ${where}”.`;
    }
    case "other-kind":
      return "That track holds a different kind of clip. Drop it on a track like the one it came from.";
    case "locked":
      // No lock mark or unlock exists in the app yet (S7V-168), so there is no way forward to name.
      return "That track is locked, so its clips can't change.";
    case "missing":
      return "That clip is no longer in the edit.";
  }
}
