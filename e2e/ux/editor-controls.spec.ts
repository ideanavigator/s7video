// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// S7V-104 UX: the Editor's controls as icons with tooltips, version notes in editing words, a 0.3 s
// sound that stays visible and clickable, and keyboard reach. A two-minute clip and a short sound
// we synthesize, placed by the server's own RPCs; no model turn edits. Screenshots go to
// test-results/s7v-104/.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Browser, Page } from "playwright/test";

import { ROOT } from "../support/paths.ts";
import {
  type E2eServer,
  expect,
  type NetworkRecorder,
  openApp,
  screenshot,
  sendMockedTurn,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";
import { callRpcs, makeVideoProject, projectIdOf } from "../support/videoProject.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
const shot = (page: Page, name: string) => screenshot(page, `../s7v-104/${name}`);
/** 30 fps: the video clip runs two minutes; the sound, 9 frames (0.3 s), sits at one minute. */
const VIDEO_FRAMES = 3_600;
const SOUND_START = 1_800;
const SOUND_FRAMES = 9;

/** A clip we make ourselves (S7V-031 synth), copied into the run's throwaway home. */
function synthesize(home: string, file: string, spec: Record<string, unknown>): string {
  const made = NodeChildProcess.execFileSync(
    process.execPath,
    ["fixtures/media/synth.ts", "--spec", JSON.stringify(spec)],
    { cwd: ROOT, encoding: "utf8" },
  ).trim();
  const target = NodePath.join(home, file);
  NodeFS.copyFileSync(made, target);
  return target;
}

/** Imports both files by reference and lays them on a video track and a sound-effect track. */
async function buildEdit(page: Page, server: E2eServer): Promise<void> {
  const projectId = await projectIdOf(page);
  const video = synthesize(server.home, "long-take.mp4", {
    name: "s7v-104-long-take",
    width: 640,
    height: 360,
    audio: [{ seconds: VIDEO_FRAMES / 30, toneHz: 440 }],
  });
  const sound = synthesize(server.home, "whoosh.wav", {
    name: "s7v-104-whoosh",
    container: "wav",
    audio: [{ seconds: 0.7, toneHz: 880 }],
  });
  const imported = (await callRpcs(page, [
    { tag: "media.import", payload: { projectId, sourcePath: video, mode: "reference" } },
    { tag: "media.import", payload: { projectId, sourcePath: sound, mode: "reference" } },
  ])) as Array<{ mediaId: string }>;
  const [edit] = (await callRpcs(page, [{ tag: "edit.get", payload: { projectId } }])) as Array<{
    revision: number;
  }>;
  await callRpcs(page, [
    {
      tag: "edit.apply",
      payload: {
        projectId,
        baseRevision: edit!.revision,
        origin: "timeline",
        ops: [
          {
            _tag: "addTrack",
            track: {
              kind: "video",
              id: "V1",
              items: [
                {
                  id: "take",
                  media: imported[0]!.mediaId,
                  start: 0,
                  duration: VIDEO_FRAMES,
                  in: 0,
                },
              ],
            },
          },
          {
            _tag: "addTrack",
            track: {
              kind: "sfx",
              id: "S1",
              items: [
                {
                  id: "sound-1",
                  media: imported[1]!.mediaId,
                  start: SOUND_START,
                  duration: SOUND_FRAMES,
                  in: 0,
                },
              ],
            },
          },
        ],
      },
    },
  ]);
}

async function openThread(
  browser: Browser,
  options: {
    server: E2eServer;
    network: NetworkRecorder;
    size: WindowSize;
    theme: "dark" | "light";
  },
  url: string,
): Promise<{ readonly close: () => Promise<void>; readonly page: Page }> {
  const { context, page } = await openApp(browser, { ...options, newThread: false });
  await page.goto(url);
  await expect(page.locator('[data-timeline-item="sound-1"]')).toBeAttached({ timeout: 60_000 });
  return { close: () => context.close(), page };
}

const versionsList = (page: Page) => page.getByRole("list", { name: "Versions" });

/** Shows the timeline's tracks when the Editor folded them for the list (S7V-122). */
async function showTracks(page: Page): Promise<void> {
  const show = page.getByRole("button", { name: "Show the timeline's tracks" });
  if (await show.isVisible()) await show.click();
  await expect(page.getByTestId("editor-timeline")).toHaveAttribute("data-folded", "false");
}
const tooltip = (page: Page) => page.locator("[data-slot=tooltip-popup]");

test.describe("editor controls UX", () => {
  test("should use icons, editing words, visible short sounds and few Tab stops", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(600_000);
    makeVideoProject(server);
    const setup = await openApp(browser, { server, network, size: "large", theme: "light" });
    const page = setup.page;
    await buildEdit(page, server);
    // A thread of its own (a free Replay turn): a new draft thread does not open the Editor.
    await sendMockedTurn(page, "Show me the edit");
    const whoosh = page.locator('[data-timeline-item="sound-1"]');
    await expect(whoosh).toBeAttached({ timeout: 60_000 });
    const threadUrl = page.url();
    await showTracks(page);
    await expect(whoosh).toBeInViewport();

    // AC-6: at the widest zoom-out the 0.3 s sound draws 12 px with its marker, and a click
    // chooses it.
    const box = (await whoosh.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(12);
    await expect(whoosh.locator("[data-short-sound]")).toBeVisible();
    await whoosh.click({ position: { x: box.width - 3, y: box.height / 2 } });
    await expect(whoosh).toHaveAttribute("data-selected", "true");
    await expect(whoosh).toHaveAttribute("data-duration", String(SOUND_FRAMES));

    // AC-3: split at 0:05 from the keyboard, then undo; the list says both in editing words.
    await page.getByRole("tab", { name: "Versions" }).focus();
    await page.keyboard.press("t");
    await expect(page.getByTestId("timeline-scroller")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Home");
    for (let step = 0; step < 5; step++) await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("s");
    await expect(
      versionsList(page).getByText("Split the clip at 0:05", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(
      versionsList(page).getByText("Took back: Split the clip at 0:05", { exact: true }),
    ).toBeVisible();
    await expect(versionsList(page)).not.toContainText(/an item|a track|Assets/u);

    // AC-1 and AC-2: row icons say which version; Make main puts the new Main at the top.
    const rows = versionsList(page).getByRole("listitem");
    const count = await rows.count();
    // v3 laid the clips down, v4 split one and v5 took it back: v4 comes back as the new Main.
    const older = versionsList(page).locator('[data-version="4"]');
    await older.hover();
    await older.getByRole("button", { name: "Make v4 the main version" }).click();
    await expect(rows).toHaveCount(count + 1);
    await expect(rows.first()).toHaveAttribute("data-current", "true");
    await expect(rows.first()).toBeInViewport();
    await expect(page.getByText("Ripple delete")).toHaveCount(0);

    // AC-7: from the Editor's tabs to the timeline in the same few presses.
    await page.getByRole("tab", { name: "Versions" }).focus();
    const stops: string[] = [];
    while (stops.length < 20) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const element = document.activeElement;
        return element?.getAttribute("data-testid") === "timeline-scroller"
          ? null
          : `${element?.tagName} ${element?.getAttribute("aria-label") ?? element?.textContent?.slice(0, 30)}`;
      });
      if (stop === null) break;
      stops.push(stop);
    }
    const presses = stops.length + 1;
    expect(presses, stops.join(" | ")).toBeLessThanOrEqual(10);

    // AC-5: Media by arrow keys; the sound reads "0.7 s" and says how it is kept.
    await page.getByRole("tab", { name: "Versions" }).focus();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Media" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(/^0\.7 s · /u)).toBeVisible();
    await expect(page.getByText("Assets", { exact: true })).toHaveCount(0);
    await setup.context.close();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const opened = await openThread(browser, { server, network, size, theme }, threadUrl);
        const view = opened.page;
        // The lists first, with the tracks folded for their rows (S7V-122). A version row on
        // hover, and Main's Delete saying why.
        const main = versionsList(view).getByRole("listitem").first();
        await main.hover();
        await main.getByRole("button", { name: /^Delete v\d+$/u }).hover();
        await expect(tooltip(view)).toHaveText(
          "The main version can't be deleted. Make another version main first.",
        );
        await shot(view, "versions-main-row-hover");
        // Focused versus chosen: the second row has the ring, Main keeps its fill.
        await view.mouse.move(0, 0);
        await expect(tooltip(view)).toHaveCount(0);
        await main.focus();
        await view.keyboard.press("ArrowDown");
        await shot(view, "versions-focus-vs-main");
        // Media, with its icon's tooltip and the short sound's "0.7 s".
        await view.getByRole("tab", { name: "Media" }).click();
        await expect(view.getByText(/^0\.7 s · /u)).toBeVisible();
        await view.locator("[data-storage]").first().hover();
        await expect(tooltip(view)).toHaveText("Uses the original file");
        await shot(view, "media-tab");
        // Then the tracks: the toolbar's tooltips, and the short sound, chosen.
        await showTracks(view);
        await view.getByRole("button", { name: "Delete and close the gap" }).hover();
        await expect(tooltip(view)).toHaveText("Delete and close the gap (⇧⌫)");
        await shot(view, "toolbar-tooltip");
        const sound = view.locator('[data-timeline-item="sound-1"]');
        const soundBox = (await sound.boundingBox())!;
        await sound.click({ position: { x: soundBox.width - 3, y: soundBox.height / 2 } });
        await view.locator("[data-timeline-key-hint]").hover();
        await expect(tooltip(view)).toHaveText("Jump to timeline (T)");
        await shot(view, "timeline-short-sound");
        await opened.close();
      }
    }
  });
});
