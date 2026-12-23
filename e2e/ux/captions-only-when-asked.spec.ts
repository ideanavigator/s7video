// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// S7V-179 Tier 3 on the web build: captions only when the editor asks for them (PO, 2026-12-23).
// A first cut of a never-transcribed clip with sound shows no transcript note and Export starts at
// once. With captions on the clip and its transcript gone, the note shows, says "again", and
// closes. The clip is synthetic, placed by the server's own RPCs; no model turn edits. Screens for
// the UX review land in test-results/s7v-179/.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { ROOT } from "../support/paths.ts";
import {
  type E2eServer,
  expect,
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
const shot = (page: Page, name: string) => screenshot(page, `../s7v-179/${name}`);
const CLIP_FRAMES = 120;
const NOTE = /No transcript for/u;
const AGAIN =
  "No transcript for first-cut.mp4: its captions can't follow your cuts. Transcribe it again.";

/** A clip with sound we make ourselves (S7V-031 synth), copied into the run's throwaway home. */
function synthesize(home: string): string {
  const made = NodeChildProcess.execFileSync(
    process.execPath,
    [
      "fixtures/media/synth.ts",
      "--spec",
      JSON.stringify({
        name: "s7v-179-first-cut",
        width: 640,
        height: 360,
        audio: [{ seconds: CLIP_FRAMES / 30, toneHz: 440 }],
      }),
    ],
    { cwd: ROOT, encoding: "utf8" },
  ).trim();
  const target = NodePath.join(home, "first-cut.mp4");
  NodeFS.copyFileSync(made, target);
  return target;
}

async function apply(page: Page, projectId: string, ops: ReadonlyArray<unknown>): Promise<void> {
  const [edit] = (await callRpcs(page, [{ tag: "edit.get", payload: { projectId } }])) as Array<{
    revision: number;
  }>;
  await callRpcs(page, [
    {
      tag: "edit.apply",
      payload: { projectId, baseRevision: edit!.revision, origin: "timeline", ops },
    },
  ]);
}

/** A first cut: the clip, never transcribed, alone on the video track; no captions. */
async function firstCut(
  page: Page,
  server: E2eServer,
): Promise<{ projectId: string; media: string }> {
  const projectId = await projectIdOf(page);
  const [imported] = (await callRpcs(page, [
    {
      tag: "media.import",
      payload: { projectId, sourcePath: synthesize(server.home), mode: "reference" },
    },
  ])) as Array<{ mediaId: string }>;
  const media = imported!.mediaId;
  await apply(page, projectId, [
    {
      _tag: "addTrack",
      track: {
        kind: "video",
        id: "V1",
        items: [{ id: "take", media, start: 0, duration: CLIP_FRAMES, in: 0 }],
      },
    },
  ]);
  return { projectId, media };
}

/** Captions "add captions" made from the clip's transcript, which is gone now (never cached here). */
const captionsOf = (media: string) => [
  {
    _tag: "addTrack",
    track: {
      kind: "caption",
      id: "C1",
      label: "Captions",
      metadata: { s7: { source: "transcript" } },
      items: [],
    },
  },
  {
    _tag: "setCaptions",
    trackId: "C1",
    captions: [
      { start: 0, duration: 45, text: "words we said", metadata: { s7: { media } } },
      { start: 50, duration: 45, text: "and more words", metadata: { s7: { media } } },
    ],
  },
];

test.describe("captions only when asked (S7V-179)", () => {
  test("should show no transcript note on a first cut, export at once, and close a real note", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(600_000);
    makeVideoProject(server);
    const setup = await openApp(browser, { server, network, size: "large", theme: "dark" });
    const page = setup.page;
    const { projectId, media } = await firstCut(page, server);
    // A thread of its own (a free Replay turn): a new draft thread does not open the Editor.
    await sendMockedTurn(page, "Show me the edit");
    const editor = page.getByTestId("editor-panel");
    await expect(page.locator('[data-timeline-item="take"]')).toBeAttached({ timeout: 60_000 });
    const threadUrl = page.url();

    // AC-1: Export starts without asking about transcripts, and no note sits over the picture.
    await editor.getByRole("button", { name: "Export", exact: true }).click();
    await expect(
      editor.getByRole("progressbar", { name: "Export" }).or(editor.getByTestId("export-result")),
    ).toBeVisible();
    await expect(page.getByText("Couldn't start the export")).toHaveCount(0);
    await expect(page.getByText(/Transcribe the clip first/u)).toHaveCount(0);
    await expect(editor.getByText(NOTE)).toHaveCount(0);
    await setup.context.close();

    for (const theme of THEMES) {
      for (const size of SIZES) {
        const view = await openApp(browser, { server, network, size, theme, newThread: false });
        await view.page.goto(threadUrl);
        await expect(view.page.locator('[data-timeline-item="take"]')).toBeAttached({
          timeout: 60_000,
        });
        await expect(view.page.getByTestId("editor-panel").getByText(NOTE)).toHaveCount(0);
        await shot(view.page, `first-cut-no-note-${size}-${theme}`);
        await view.context.close();
      }
    }

    // AC-2: captions on the clip, its transcript gone: the note says so, says "again", and closes.
    const view = await openApp(browser, {
      server,
      network,
      size: "large",
      theme: "dark",
      newThread: false,
    });
    await view.page.goto(threadUrl);
    await apply(view.page, projectId, captionsOf(media));
    const note = view.page.getByTestId("editor-panel").getByText(NOTE);
    await expect(note).toHaveText(AGAIN, { timeout: 30_000 });
    await shot(view.page, "captions-missing-transcript-note");
    await view.page.getByRole("button", { name: "Close the transcript note" }).click();
    await expect(note).toHaveCount(0);

    // Captions taken away again: nothing to follow the cuts, so no note even after a reload.
    await apply(view.page, projectId, [{ _tag: "setCaptions", trackId: "C1", captions: [] }]);
    await view.page.reload();
    await expect(view.page.locator('[data-timeline-item="take"]')).toBeAttached({
      timeout: 60_000,
    });
    await expect(view.page.getByTestId("editor-panel").getByText(NOTE)).toHaveCount(0);
    await view.context.close();
  });
});
