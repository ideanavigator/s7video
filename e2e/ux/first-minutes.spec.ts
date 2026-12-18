// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - E2E spec; no Effect runtime.
// S7V-105 Tier 3 on the web build: a new video project's first minutes. The heading asks what to
// make and its examples fill the chat box; a sent clip reaches Media at once, whatever the
// assistant does; the speech-model notice waits for an action that needs it; a small window folds
// the project list away; and the chat's "Scroll to end" pill never covers a reply. Screens for the
// UX review land in test-results/s7v-105/. The clip is synthetic (fixtures/media/synth.ts).
import * as NodePath from "node:path";

import type { Locator, Page } from "playwright/test";

import { synthesize } from "../../fixtures/media/synth.ts";
import { TEST_RESULTS } from "../support/paths.ts";
import {
  composer,
  expect,
  REPLAY_REPLY,
  screenshot,
  showSidebar,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
} from "../support/test.ts";

const SHOTS = NodePath.join(TEST_RESULTS, "s7v-105");
const EXAMPLES = ["Put my video on the timeline", "Cut the pauses", "Add captions"];
const SPEECH_NOTICE =
  /^Captions and cutting pauses need the speech model \(.+, downloads once\)\.$/u;

async function shot(page: Page, name: string): Promise<void> {
  await screenshot(page, name, { dir: SHOTS });
}

async function newVideoProject(page: Page, name: string): Promise<void> {
  // The sidebar's button: ⌘K opens Search (S7V-152).
  await showSidebar(page);
  await page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("button", { name: "New video project" })
    .first()
    .click();
  // The New video project dialog (S7V-149).
  const dialog = page.getByRole("dialog", { name: "New video project" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: `What should we make with ${name}?` }),
  ).toBeVisible();
}

/** The Editor's share of the workspace beside the chat. */
async function editorShare(page: Page): Promise<number> {
  const chat = await box(page.locator("[data-chat-composer-overlay]").locator(".."));
  const panel = await box(page.getByTestId("editor-panel"));
  return panel.width / (panel.x + panel.width - chat.x);
}

function sidebar(page: Page): Locator {
  return page.locator('[data-slot="sidebar"]').first();
}

function editorTab(page: Page, name: string): Locator {
  return page.getByTestId("editor-panel").getByRole("tab", { name, exact: true });
}

/** The chat list's bottom mask (S7V-105) in page pixels: where the fade starts and ends. */
async function listMask(page: Page): Promise<{ fadeFrom: number; clearFrom: number }> {
  const found = await page.evaluate(() => {
    const overlay = document.querySelector("[data-chat-composer-overlay]");
    const list = [...(overlay?.parentElement?.children ?? [])].find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.style.maskImage !== "",
    );
    const match = /black calc\(100% - ([\d.]+)px\), transparent calc\(100% - ([\d.]+)px\)/u.exec(
      list?.style.maskImage ?? "",
    );
    if (!list || !match) return null;
    const bottom = list.getBoundingClientRect().bottom;
    return { fadeFrom: bottom - Number(match[1]), clearFrom: bottom - Number(match[2]) };
  });
  if (found === null) throw new Error("The chat list has no bottom mask.");
  return found;
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
}

for (const theme of THEMES) {
  // A home of its own, so the first test starts in the code project and makes the video project.
  test.describe(`first minutes (${theme})`, () => {
    useFreshHome();
    test.use({ theme });

    test("should start a video project from an example and land a sent clip in Media at once", async ({
      app,
    }) => {
      // A code project keeps T3's heading and its examples stay away.
      await expect(app.getByText("or start without a project")).toBeVisible();
      await expect(app.getByRole("group", { name: "Example requests" })).toHaveCount(0);

      const name = theme === "dark" ? "Charger reel" : "Beach reel";
      await newVideoProject(app, name);
      const examples = app.getByRole("group", { name: "Example requests" });
      for (const example of EXAMPLES) {
        await expect(examples.getByRole("button", { name: example, exact: true })).toBeVisible();
      }
      await expect(app.getByText("or start without a project")).toHaveCount(0);
      await shot(app, "01-draft-examples");

      // An example fills the chat box and sends nothing.
      await examples.getByRole("button", { name: "Cut the pauses", exact: true }).click();
      await expect(composer(app)).toHaveText("Cut the pauses");
      await expect(composer(app)).toBeFocused();
      // The caret lands after the words, and a second chip replaces the first one's words.
      await app.keyboard.type(" and add music");
      await expect(composer(app)).toHaveText("Cut the pauses and add music");
      await examples
        .getByRole("button", { name: "Put my video on the timeline", exact: true })
        .click();
      await examples.getByRole("button", { name: "Add captions", exact: true }).click();
      await expect(composer(app)).toHaveText("Add captions");
      await app.keyboard.type(" in yellow");
      await expect(composer(app)).toHaveText("Add captions in yellow");
      await expect(app.getByText(REPLAY_REPLY)).toHaveCount(0);

      // Before any clip: empty states that name a thing to say, and no speech-model notice.
      // A new video project opens its first chat with the Editor (S7V-149).
      const editor = app.getByTestId("editor-panel");
      await expect(editor).toBeVisible();
      await expect(editor.getByText("Drop a video into the chat.").first()).toBeVisible();
      await expect(
        editor.getByText('Drop a clip, or say "put my video on the timeline".'),
      ).toBeVisible();
      await expect(editor.getByText(SPEECH_NOTICE)).toHaveCount(0);
      await expect(
        editor.getByText("Each change you or the assistant makes is saved here."),
      ).toBeVisible();
      await shot(app, "02-editor-empty-versions");
      await editorTab(app, "Media").click();
      await expect(editor.getByText("No clips yet.")).toBeVisible();
      await shot(app, "03-editor-empty-media");
      // The new project's first chat folds the project list away in a small window too.
      await app.setViewportSize(WINDOW_SIZES.minimum);
      await expect(sidebar(app)).toHaveAttribute("data-state", "collapsed");
      await expect(async () =>
        expect(await editorShare(app)).toBeGreaterThanOrEqual(0.64),
      ).toPass();
      await shot(app, "03b-draft-small-window");
      await app.setViewportSize(WINDOW_SIZES.large);
      await expect(sidebar(app)).toHaveAttribute("data-state", "expanded");
      // A first message with an attachment sent with the Editor open can stay "Sending…" (S7V-158,
      // on the base too), so the Editor closes first. Sending opens it again.
      await app.getByRole("button", { name: "Toggle right panel" }).click();
      await expect(editor).toHaveCount(0);

      // Send a clip: Media lists it within 2 s, before and whatever the assistant answers.
      await composer(app).click();
      await app.keyboard.press("Meta+a");
      await app.keyboard.type("Here is my clip");
      const clip = synthesize({ name: "first-minutes", audio: [{ seconds: 4, toneHz: 440 }] });
      const clipName = NodePath.basename(clip);
      await app.locator('input[type="file"]').first().setInputFiles(clip);
      await expect(app.getByText(clipName).first()).toBeVisible();
      // Enter waits while the clip uploads; the composer empties once the message is sent.
      await expect(async () => {
        await app.keyboard.press("Enter");
        await expect(composer(app)).toHaveText("", { timeout: 500 });
      }).toPass();
      // Within 2 s of the send, with the Editor closed: the clip is being added, or is in Media.
      await expect(
        app.getByRole("status").filter({ hasText: /Adding to Media|In Media/u }),
      ).toBeVisible({ timeout: 2_000 });
      // Media lists the clip, adding or added.
      await app.getByRole("button", { name: "Toggle right panel" }).click();
      await editorTab(app, "Media").click();
      const mediaList = editor.getByRole("tabpanel", { name: "Media" });
      await expect(mediaList.getByText(clipName).first()).toBeVisible({ timeout: 2_000 });
      await shot(app, "04-sent-adding");
      await expect(app.getByRole("status").filter({ hasText: "In Media" })).toBeVisible();
      await shot(app, "05-sent-in-media");

      // Opening Transcript on a clip with no words offers the model in one line; Not now closes it.
      await editorTab(app, "Transcript").click();
      const notice = editor.getByText(SPEECH_NOTICE);
      await expect(notice).toBeVisible();
      expect(
        (await box(editor.getByRole("region", { name: "Speech model" }))).height,
      ).toBeLessThanOrEqual(40);
      await expect(editor.getByRole("button", { name: "Download the speech model" })).toBeVisible();
      await shot(app, "06-speech-notice");
      await editor.getByRole("button", { name: "Not now" }).click();
      await expect(notice).toHaveCount(0);
      await expect(editor.getByText("Not transcribed yet.")).toBeVisible();
      await shot(app, "07-transcript-empty");

      // A small window: the project list folds away and the Editor takes 65%; it can come back.
      await app.setViewportSize(WINDOW_SIZES.minimum);
      await expect(sidebar(app)).toHaveAttribute("data-state", "collapsed");
      expect(await editorShare(app)).toBeGreaterThanOrEqual(0.64);
      await shot(app, "08-small-window");
      await app.getByRole("button", { name: "Toggle main sidebar" }).first().click();
      await expect(sidebar(app)).toHaveAttribute("data-state", "expanded");
      await shot(app, "09-small-window-sidebar-open");
      await app.getByRole("button", { name: "Toggle main sidebar" }).first().click();
      await expect(sidebar(app)).toHaveAttribute("data-state", "collapsed");

      // The wide window gets its own choice back.
      await app.setViewportSize(WINDOW_SIZES.large);
      await expect(sidebar(app)).toHaveAttribute("data-state", "expanded");
    });

    test.describe("scroll to end at 1180x760", () => {
      test.use({ size: "minimum" });

      test("should keep the pill and the composer clear of every reply", async ({ app }) => {
        // The app opens in the code project; this needs a video project and its Editor.
        await newVideoProject(app, theme === "dark" ? "Night reel" : "Day reel");
        await composer(app).click();
        await app.keyboard.type("Show me the showcase");
        await app.keyboard.press("Enter");
        await expect(app.getByText(REPLAY_REPLY)).toHaveCount(1);
        await expect(app.getByText(/^Worked for /u)).toBeVisible();
        // Opened at 1180x760, not shrunk to it: the Editor still gets its 65% once the list folds.
        await expect(sidebar(app)).toHaveAttribute("data-state", "collapsed");
        await expect(async () =>
          expect(await editorShare(app)).toBeGreaterThanOrEqual(0.64),
        ).toPass();

        const pill = app.locator(".chat-scroll-to-bottom");
        // Over the chat column; the video project's Editor takes the right of the window.
        const chat = await box(app.locator("[data-chat-composer-overlay]").locator(".."));
        await app.mouse.move(chat.x + chat.width / 2, chat.y + chat.height / 3);
        // Scroll up a little at a time until the pill shows, so a reply sits right behind it.
        for (let step = 0; step < 10 && !(await pill.isVisible()); step += 1) {
          await app.mouse.wheel(0, -120);
        }
        await expect(pill).toBeVisible();
        await shot(app, "10-scroll-to-end");

        // Where the list's mask starts to fade and where it is fully clear, against the pill and the
        // composer: no reply text can show behind either.
        const pillBox = await box(pill);
        const composerBox = await box(app.locator('[data-chat-composer-main-surface="true"]'));
        const scrolled = await listMask(app);
        expect(scrolled.clearFrom).toBeLessThanOrEqual(pillBox.y);
        expect(scrolled.clearFrom).toBeLessThanOrEqual(composerBox.y);

        // Back at the end the reply's last line shows whole, above the fade.
        await pill.getByRole("button").click();
        await expect(pill).toHaveCount(0);
        await expect
          .poll(async () => {
            const last = await box(app.getByText(REPLAY_REPLY));
            return (await listMask(app)).fadeFrom - (last.y + last.height);
          })
          .toBeGreaterThanOrEqual(0);
        await shot(app, "11-chat-end");
      });
    });
  });
}
