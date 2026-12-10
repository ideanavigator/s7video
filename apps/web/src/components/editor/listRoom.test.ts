// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { listRoom, type ListRoomInput, PLAYER_CAP_SHARE, TAB_ROW_PX } from "./listRoom";

/** The panel's padding, the header, the tab bar and the column's gaps (S7V-122 Check 1). */
const FIXED_PX = 16 + 28 + 30 + 40;
const CONTROLS_PX = 30;
const SHARE = 0.45;
/** The timeline's stored height, and its least beside the tracks (`TimelinePane`). */
const TIMELINE_PX = 272;
const HINT_LINE_PX = 28;

/**
 * The Editor at a window size, as measured on `main` (S7V-122 Check 1): the panel is the window
 * less the right panel's own tab bar, and as wide as 60% of the window beside the sidebar.
 */
const editor = (
  windowWidth: number,
  windowHeight: number,
  canvas: "9:16" | "16:9",
  overrides: Partial<ListRoomInput> = {},
): ListRoomInput & { readonly panelHeight: number } => {
  const panelHeight = windowHeight - 52;
  const panelWidth = Math.round(0.6 * (windowWidth - 255));
  const playerMinPx = Math.ceil(SHARE * panelHeight) + CONTROLS_PX;
  const [w, h] = canvas === "9:16" ? [1080, 1920] : [1920, 1080];
  const fullWidth = Math.ceil(((panelWidth - 16) * h) / w) + CONTROLS_PX;
  // One row when the timeline's floor leaves it beside the player's share (`tabsMinPx`).
  const baseRows = panelHeight - FIXED_PX - 152 - playerMinPx >= TAB_ROW_PX ? 1 : 0;
  // The tracks as `TimelinePane` clamps them, below the row or the hint.
  const above = FIXED_PX + playerMinPx + (baseRows === 1 ? TAB_ROW_PX : HINT_LINE_PX);
  const timelineTracksPx = Math.min(TIMELINE_PX, Math.max(56, panelHeight - Math.max(240, above)));
  return {
    panelHeight,
    roomPx: panelHeight - FIXED_PX,
    playerMinPx,
    playerMaxPx: Math.max(playerMinPx, fullWidth),
    playerCapPx: Math.ceil(PLAYER_CAP_SHARE * panelHeight) + CONTROLS_PX,
    timelineTracksPx,
    timelineShortestPx: 56,
    rows: 5,
    baseRows,
    showTracks: false,
    ...overrides,
  };
};

/** The player area's height once the column is laid out: it takes the room up to its most. */
const playerOf = (input: ReturnType<typeof editor>) => {
  const room = listRoom(input);
  const timeline = room.timelinePx;
  const left = input.roomPx - timeline - room.tabsMinPx;
  return Math.min(left, room.playerMaxPx ?? left);
};

describe("listRoom", () => {
  it.each([
    [1180, 760, 3],
    [1440, 900, 3],
    // The player stops at 60%: the list gets the rest, a row more than it has.
    [1440, 1500, 6],
  ] as const)(
    "should give the tab room whole rows from the folded timeline at %ix%i",
    (w, h, rows) => {
      const room = listRoom(editor(w, h, "9:16"));
      expect(room).toMatchObject({ folds: true, folded: true });
      expect(room.tabsMinPx).toBe(rows * TAB_ROW_PX);
    },
  );

  it("should give a long list the rest once the player reaches its cap", () => {
    const input = editor(1440, 1500, "9:16", { rows: 40 });
    const room = listRoom(input);
    expect(room.playerMaxPx).toBe(input.playerCapPx);
    // The tab room's least is what the cap leaves, in whole rows: six.
    expect(room.tabsMinPx).toBe(6 * TAB_ROW_PX);
  });

  it("should keep the player at or above its share", () => {
    for (const [w, h] of [
      [1180, 760],
      [1440, 900],
      [1440, 1500],
      [1180, 700],
      [1180, 680],
      [840, 620],
    ] as const) {
      for (const canvas of ["9:16", "16:9"] as const) {
        for (const rows of [0, 1, 2, 3, 5, 12, 200]) {
          for (const showTracks of [false, true]) {
            const input = editor(w, h, canvas, { rows, showTracks });
            const player = playerOf(input);
            const label = `${w}x${h} ${canvas} rows ${rows} tracks ${showTracks}`;
            expect(player, label).toBeGreaterThanOrEqual(input.playerMinPx);
            expect((player - CONTROLS_PX) / input.panelHeight, label).toBeGreaterThanOrEqual(
              SHARE - 0.001,
            );
          }
        }
      }
    }
  });

  it("should keep the tracks when the open list has one row or none", () => {
    for (const rows of [0, 1]) {
      const room = listRoom(editor(1440, 900, "9:16", { rows }));
      expect(room).toEqual({
        folds: false,
        folded: false,
        tabsMinPx: TAB_ROW_PX,
        playerMaxPx: editor(1440, 900, "9:16").playerMaxPx,
        timelinePx: 260,
      });
    }
  });

  it.each([
    [1180, 680, 2],
    [1440, 680, 2],
    // The desktop app's smallest window: the player's share leaves one row.
    [840, 620, 1],
  ] as const)(
    "should fold for rows when not even one fits beside the tracks at %ix%i",
    (w, h, rows) => {
      const input = editor(w, h, "9:16");
      expect(input.baseRows).toBe(0);
      expect(listRoom(input)).toMatchObject({ folds: true, folded: true });
      expect(listRoom(input).tabsMinPx).toBe(rows * TAB_ROW_PX);
      // Chosen, the tracks come back and the tabs give way to the hint again.
      expect(listRoom({ ...input, showTracks: true })).toMatchObject({
        folds: true,
        folded: false,
        tabsMinPx: 0,
        playerMaxPx: input.playerMaxPx,
      });
    },
  );

  it("should not fold when even the folded timeline leaves no row", () => {
    expect(listRoom(editor(840, 500, "9:16"))).toMatchObject({ folds: false, tabsMinPx: 0 });
  });

  it("should keep the same room for two rows as for many, so the picture changes once", () => {
    const rooms = [2, 3, 4, 12].map((rows) => listRoom(editor(1440, 900, "9:16", { rows })));
    expect(new Set(rooms.map((room) => JSON.stringify(room))).size).toBe(1);
    expect(rooms[0]).toMatchObject({ folded: true, tabsMinPx: 3 * TAB_ROW_PX });
  });

  it("should not fold when every row shows beside the tracks", () => {
    // A wide picture leaves a tall window's tabs ten rows beside the tracks.
    const room = listRoom(editor(1440, 1500, "16:9"));
    expect(room).toMatchObject({ folds: false, folded: false, tabsMinPx: TAB_ROW_PX });
  });

  it("should keep the tracks as tall as they are while they show (16:9 at 1440x900)", () => {
    // A wide picture stops at the panel's width, and the tracks keep their 260 px: the tab room
    // asks only for its one row, so the timeline is never squeezed under its five tracks.
    const input = editor(1440, 900, "16:9", { rows: 2 });
    expect(input.timelineTracksPx).toBe(260);
    expect(listRoom(input)).toMatchObject({ folds: true, folded: true });
    for (const rows of [1, 2, 6]) {
      // A divider resize is a choice for the tracks too (EditorPanel), so it never folds them.
      const room = listRoom({ ...input, rows, showTracks: true });
      expect(room.tabsMinPx, `${rows} rows`).toBe(TAB_ROW_PX);
      expect(room.folded).toBe(false);
    }
  });

  it("should give the tracks what a full-width picture can't use, folded (16:9 at 1440x900)", () => {
    // Two versions: both rows show, and the timeline keeps the rest instead of a blank room.
    const two = listRoom(editor(1440, 900, "16:9", { rows: 2 }));
    expect(two).toMatchObject({ folded: true, tabsMinPx: 2 * TAB_ROW_PX, timelinePx: 189 });
    // Six: the four rows that fit above the share, and the few pixels left.
    const six = listRoom(editor(1440, 900, "16:9", { rows: 6 }));
    expect(six).toMatchObject({ folded: true, tabsMinPx: 4 * TAB_ROW_PX, timelinePx: 65 });
    for (const room of [two, six]) {
      const input = editor(1440, 900, "16:9");
      expect(input.roomPx - room.timelinePx - room.tabsMinPx).toBe(input.playerMaxPx);
    }
  });

  it("should show the tracks when the viewer chose them, with today's row", () => {
    const input = editor(1440, 900, "9:16", { showTracks: true });
    expect(listRoom(input)).toMatchObject({ folds: true, folded: false, tabsMinPx: TAB_ROW_PX });
  });

  it("should stop the player at 60% beside the tracks while rows are out of view", () => {
    const input = editor(1440, 1500, "9:16", { showTracks: true });
    const room = listRoom(input);
    expect(room).toMatchObject({ folded: false, playerMaxPx: input.playerCapPx });
    // Two whole rows beside the 272 px tracks, where the uncapped picture left one.
    const left = input.roomPx - input.timelineTracksPx - input.playerCapPx;
    expect(Math.floor(left / TAB_ROW_PX)).toBe(2);
  });
});
