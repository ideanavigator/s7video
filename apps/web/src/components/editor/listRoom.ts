// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor's column while Comments, Versions or Media is open (S7V-122). The player never goes
 * below its share (UX guide rule 3). A list with rows out of view folds the timeline to its ruler,
 * gets `LIST_ROWS` rows, and the player stops at `PLAYER_CAP_SHARE` while rows remain.
 */

/** One list row with its gap (`VersionsTab`, `CommentsTab`, `AssetsTab`): the tabs show whole rows. */
export const TAB_ROW_PX = 62;
/** While the timeline is folded for a list, the player's picture grows to this share and no further. */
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
  /** The timeline with its first rows (its floor), and with its toolbar and ruler only. */
  readonly timelineFloorPx: number;
  readonly timelineShortestPx: number;
  /** The open list's rows; 0 for the Transcript tab, or while a comment is written. */
  readonly rows: number;
  /** The rows the tab room gets without a list: 1, or 0 when not even one fits. */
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
}

export function listRoom(input: ListRoomInput): ListRoom {
  const { rows, baseRows, playerMinPx } = input;
  const fit = (timelinePx: number, playerPx: number) =>
    Math.max(0, Math.floor((input.roomPx - timelinePx - playerPx) / TAB_ROW_PX));
  // The player grows first, so beside the tracks the list has what its full width leaves.
  const unfolded = Math.max(
    baseRows,
    input.playerMaxPx === undefined ? 0 : fit(input.timelineFloorPx, input.playerMaxPx),
  );
  const mostFolded = fit(input.timelineShortestPx, playerMinPx);
  const folds = baseRows > 0 && rows >= 2 && rows > unfolded && mostFolded > unfolded;
  if (!folds || input.showTracks) {
    return {
      folds,
      folded: false,
      tabsMinPx: Math.max(baseRows, Math.min(rows, unfolded)) * TAB_ROW_PX,
      playerMaxPx: input.playerMaxPx,
    };
  }
  const cap = Math.max(playerMinPx, input.playerCapPx);
  const capped = input.playerMaxPx === undefined ? cap : Math.min(input.playerMaxPx, cap);
  const atCap = fit(input.timelineShortestPx, capped);
  const shown = Math.min(rows, mostFolded, Math.max(LIST_ROWS, atCap));
  return {
    folds,
    folded: true,
    tabsMinPx: Math.max(baseRows, shown) * TAB_ROW_PX,
    // Once every row shows, the player grows into what is left.
    playerMaxPx: rows <= atCap ? input.playerMaxPx : capped,
  };
}
