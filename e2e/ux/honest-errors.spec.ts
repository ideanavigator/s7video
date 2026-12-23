// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test harness; no Effect runtime.
// S7V-106: a refused drop says why near the timeline and makes no version; imports straight after
// one another all succeed on the real engine; a file that really isn't media still says so.
// Synthetic media only, made here. Screenshots go to test-results/ux/refused-drop-*.png.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import {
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
const UNREADABLE = "s7video could not read this file as video or audio.";

/** A mono 16-bit WAV of a quiet tone, `seconds` long. */
function writeWav(path: string, seconds: number, sampleRate = 8_000): void {
  const samples = Math.round(seconds * sampleRate);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) {
    buffer.writeInt16LE(
      Math.round(2_000 * Math.sin((2 * Math.PI * 440 * index) / sampleRate)),
      44 + index * 2,
    );
  }
  NodeFS.writeFileSync(path, buffer);
}

/** A 10 s 9:16 test pattern with a tone, from ffmpeg's own sources. */
function writeVideo(path: string): void {
  NodeChildProcess.execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=540x960:rate=30:duration=10",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=10",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      path,
    ],
    { stdio: "inherit" },
  );
}

async function importFile(page: Page, projectId: string, sourcePath: string) {
  const [result] = (await callRpcs(page, [
    { tag: "media.import", payload: { projectId, sourcePath, mode: "reference" } },
  ])) as Array<{ mediaId: string }>;
  return result!;
}

async function editOf(page: Page, projectId: string) {
  const [snapshot] = (await callRpcs(page, [
    { tag: "edit.get", payload: { projectId } },
  ])) as Array<{
    revision: number;
    document: { tracks: Array<{ id: string; items: Array<{ id: string; start: number }> }> };
  }>;
  return snapshot!;
}

test.describe("honest errors", () => {
  test("a refused drop says why and makes no version", async ({ browser, server, network }) => {
    test.setTimeout(300_000);
    makeVideoProject(server);
    const media = NodePath.join(server.home, "media");
    NodeFS.mkdirSync(media, { recursive: true });
    const clip = NodePath.join(media, "pattern.mp4");
    writeVideo(clip);

    const { context, page } = await openApp(browser, { server, network });
    const projectId = await projectIdOf(page);
    const { mediaId } = await importFile(page, projectId, clip);
    // One clip split into three parts, end to end, as three splits would leave it.
    const before = await editOf(page, projectId);
    await callRpcs(page, [
      {
        tag: "edit.apply",
        payload: {
          projectId,
          baseRevision: before.revision,
          origin: "timeline",
          ops: [
            { _tag: "addTrack", track: { kind: "video", id: "V1", items: [] } },
            {
              _tag: "setKeepRanges",
              trackId: "V1",
              mediaId,
              ranges: [
                { in: 0, duration: 60 },
                { in: 90, duration: 60 },
                { in: 180, duration: 60 },
              ],
            },
          ],
        },
      },
    ]);
    const split = await editOf(page, projectId);
    const parts = split.document.tracks.find((track) => track.id === "V1")!.items;
    expect(parts).toHaveLength(3);
    await sendMockedTurn(page, "Show me the edit");
    const threadUrl = page.url();
    await context.close();

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const opened = await openApp(browser, { server, network, size, theme, newThread: false });
        const editor = opened.page;
        await editor.goto(threadUrl);
        const block = (id: string) => editor.locator(`[data-timeline-item="${id}"]`);
        await expect(block(parts[2]!.id)).toBeAttached();
        // A short window folds the tracks under the tabs; the drag needs them on screen.
        const unfold = editor.getByRole("button", { name: "Show the timeline's tracks" });
        if (await unfold.isVisible()) await unfold.click();
        await expect(block(parts[2]!.id)).toBeInViewport();
        await expect(block(parts[0]!.id)).toBeInViewport();
        // The last part dragged onto the first.
        const from = (await block(parts[2]!.id).boundingBox())!;
        const to = (await block(parts[0]!.id).boundingBox())!;
        await editor.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await editor.mouse.down();
        await editor.mouse.move(to.x + from.width / 2, to.y + to.height / 2, { steps: 12 });
        await editor.mouse.up();
        const refusal = editor.getByTestId("timeline-refusal");
        await expect(refusal).toHaveText(
          "There's already a clip there. Drop it on an empty spot, or say “move the last part to the start”.",
        );
        await expect(refusal).toHaveAttribute("role", "status");
        await screenshot(editor, "refused-drop");
        // Back in its place, and no new version.
        expect((await block(parts[2]!.id).boundingBox())!.x).toBeCloseTo(from.x, 0);
        expect((await editOf(editor, projectId)).revision).toBe(split.revision);
        await opened.context.close();
      }
    }
  });

  test("imports straight after one another all succeed", async ({ browser, server, network }) => {
    test.setTimeout(300_000);
    makeVideoProject(server);
    const media = NodePath.join(server.home, "media");
    NodeFS.mkdirSync(media, { recursive: true });
    const { context, page } = await openApp(browser, { server, network });
    const projectId = await projectIdOf(page);
    for (let round = 0; round < 10; round++) {
      const whoosh = NodePath.join(media, `whoosh-${round}.wav`);
      const bed = NodePath.join(media, `bed-${round}.wav`);
      writeWav(whoosh, 0.4);
      writeWav(bed, 150);
      // Each import is its own file, so each one is probed.
      await importFile(page, projectId, whoosh);
      await importFile(page, projectId, bed);
    }

    // A text file named like a video is still not media, and says so.
    const notes = NodePath.join(media, "notes.mp4");
    NodeFS.writeFileSync(notes, "These are notes, not a video.\n");
    await expect(importFile(page, projectId, notes)).rejects.toThrow(UNREADABLE);
    await context.close();
  });
});
