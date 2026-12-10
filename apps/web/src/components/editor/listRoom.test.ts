// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { listRoom, type ListRoomInput, PLAYER_CAP_SHARE, TAB_ROW_PX } from "./listRoom";

/** The panel's padding, the header, the tab bar and the column's gaps (S7V-122 Check 1). */
const FIXED_PX = 16 + 28 + 30 + 40;
const CONTROLS_PX = 30;
const SHARE = 0.45;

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
  return {
    panelHeight,
    roomPx: panelHeight - FIXED_PX,
    playerMinPx,
    playerMaxPx: Math.max(playerMinPx, fullWidth),
    playerCapPx: Math.ceil(PLAYER_CAP_SHARE * panelHeight) + CONTROLS_PX,
    timelineFloorPx: 152,
    timelineShortestPx: 56,
    rows: 5,
    // One row when the timeline's floor leaves it beside the player's share (`tabsMinPx`).
    baseRows: panelHeight - FIXED_PX - 152 - playerMinPx >= TAB_ROW_PX ? 1 : 0,
    showTracks: false,
    ...overrides,
  };
};

/** The player area's height once the column is laid out: it takes the room up to its most. */
const playerOf = (input: ReturnType<typeof editor>) => {
  const room = listRoom(input);
  const timeline = room.folded ? input.timelineShortestPx : input.timelineFloorPx;
  const left = input.roomPx - timeline - room.tabsMinPx;
  return Math.min(left, room.playerMaxPx ?? left);
};

describe("listRoom", () => {
  it.each([
    [1180, 760, 3],
    [1440, 900, 3],
    [1440, 1500, 5],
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
      });
    }
    // Without even one row (a notice took it), nothing folds.
    expect(listRoom(editor(1440, 900, "9:16", { baseRows: 0 })).folds).toBe(false);
  });

  it("should not fold when every row shows beside the tracks", () => {
    // A wide picture leaves a tall window's tabs eight rows beside the tracks.
    const room = listRoom(editor(1440, 1500, "16:9"));
    expect(room).toMatchObject({ folds: false, folded: false, tabsMinPx: 5 * TAB_ROW_PX });
  });

  it("should show the tracks when the viewer chose them, with today's row", () => {
    const input = editor(1440, 900, "9:16", { showTracks: true });
    expect(listRoom(input)).toEqual({
      folds: true,
      folded: false,
      tabsMinPx: TAB_ROW_PX,
      playerMaxPx: input.playerMaxPx,
    });
  });
});
