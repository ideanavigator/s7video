// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor's column while Comments, Versions or Media is open (S7V-122). The player never goes
 * below its share (UX guide rule 3). A list with rows out of view folds the timeline to its ruler;
 * the player then stops at `PLAYER_CAP_SHARE`, and the list gets the rest, `LIST_ROWS` at least.
 */

/** One list row with its gap (`VersionsTab`, `CommentsTab`, `AssetsTab`): the tabs show whole rows. */
export const TAB_ROW_PX = 62;
/** While a list has rows out of view, the player's picture grows to this share and no further. */
export const PLAYER_CAP_SHARE = 0.6;
/** Rows a folded list gets before the player grows past its share, while they fit above it. */
const LIST_ROWS = 3;

export interface ListRoomInput {
  /** What the player area, the tab room and the timeline share of the panel's height. */
  readonly roomPx: number;
  readonly playerMinPx: number;
  /** The player area at its canvas's full width; none when the player shows no picture. */
  readonly playerMaxPx: number | undefined;
  /** The player area at `PLAYER_CAP_SHARE` of the panel. */
  readonly playerCapPx: number;
  /** The timeline with its tracks, as tall as it is now; and with its toolbar and ruler only. */
  readonly timelineTracksPx: number;
  readonly timelineShortestPx: number;
  /** The open list's rows; 0 for the Transcript tab, or while a comment is written. */
  readonly rows: number;
  /** The rows the tab room gets beside the tracks: 1, or 0 when not even one fits. */
  readonly baseRows: number;
  /** The viewer chose to see the timeline's tracks (the chevron). */
  readonly showTracks: boolean;
}

export interface ListRoom {
  /** The list has rows that only folding the timeline shows: the chevron is offered. */
  readonly folds: boolean;
  /** The timeline shows its toolbar and ruler only. */
  readonly folded: boolean;
  /** The tab room's least height, in whole rows. */
  readonly tabsMinPx: number;
  readonly playerMaxPx: number | undefined;
  /** The timeline's height: its tracks, or folded, its toolbar and ruler and what is spare. */
  readonly timelinePx: number;
}

export function listRoom(input: ListRoomInput): ListRoom {
  const { rows, baseRows, playerMinPx } = input;
  const fit = (timelinePx: number, playerPx: number) =>
    Math.max(0, Math.floor((input.roomPx - timelinePx - playerPx) / TAB_ROW_PX));
  // The player grows first, so beside the tracks the list has what its full width leaves.
  const unfolded = Math.max(
    baseRows,
    input.playerMaxPx === undefined ? 0 : fit(input.timelineTracksPx, input.playerMaxPx),
  );
  const mostFolded = fit(input.timelineShortestPx, playerMinPx);
  const folds = rows >= 2 && rows > unfolded && mostFolded > unfolded;
  const cap = Math.max(playerMinPx, input.playerCapPx);
  const capped = input.playerMaxPx === undefined ? cap : Math.min(input.playerMaxPx, cap);
  const tracksRoom = {
    tabsMinPx: baseRows * TAB_ROW_PX,
    folded: false,
    timelinePx: input.timelineTracksPx,
  };
  if (!folds) return { folds, ...tracksRoom, playerMaxPx: input.playerMaxPx };
  // Beside the tracks, rows still out of view take what the capped player leaves.
  if (input.showTracks) {
    return { folds, ...tracksRoom, playerMaxPx: baseRows > 0 ? capped : input.playerMaxPx };
  }
  // The same room for two rows as for twenty, so the picture changes size once, at the fold. A
  // picture already at its full width can't change size: the list gets the rows it has, and the
  // timeline keeps what they leave of its tracks.
  const fullWidth = input.playerMaxPx !== undefined && input.playerMaxPx <= cap;
  const reserved = fullWidth
    ? Math.min(rows, mostFolded)
    : Math.min(mostFolded, Math.max(LIST_ROWS, fit(input.timelineShortestPx, capped)));
  const spare = input.roomPx - capped - reserved * TAB_ROW_PX;
  return {
    folds,
    folded: true,
    tabsMinPx: reserved * TAB_ROW_PX,
    playerMaxPx: capped,
    timelinePx: fullWidth
      ? Math.max(input.timelineShortestPx, Math.min(input.timelineTracksPx, spare))
      : input.timelineShortestPx,
  };
}
