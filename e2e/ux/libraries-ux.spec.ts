// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off - Test harness; no Effect runtime.
// S7V-151 UX: the Libraries page with no libraries, then with a brand library (logo, colours,
// fonts, a template, music, a sound and a missing file) and one with a long name, in both themes at
// both window sizes, into test-results/ux/libraries-*.png. The libraries are synthetic files
// written into the run's throwaway home, as the server keeps them. S7V-180: a project linked or
// unlinked while a library is open shows in its Used by and delete confirm without a reload, and
// a project linked from the Projects page never shows the old Used by first, even on slow replies.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import type { Page } from "playwright/test";

import {
  composer,
  expect,
  openApp,
  screenshot,
  test,
  THEMES,
  useFreshHome,
  WINDOW_SIZES,
  type WindowSize,
} from "../support/test.ts";

useFreshHome();

const SIZES = Object.keys(WINDOW_SIZES) as WindowSize[];
const LONG_NAME = "Northwind Trading Company international client work 2027";

/** A `seconds`-long silent mono WAV. */
function silentWav(seconds: number): Buffer {
  const rate = 8000;
  const samples = rate * seconds;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 128)]);
}

/** A 96×48 PNG in one colour, standing in for a client's logo. */
function solidPng(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat()),
  ]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", NodeZlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

interface SeedFile {
  readonly id: string;
  readonly kind: "logo" | "font" | "template" | "music" | "sound";
  readonly file: string;
  readonly name: string;
  readonly bytes?: Buffer;
  readonly durationMs?: number;
}

/** Writes `<home>/libraries/<id>/library.json` and its files; a file without bytes is missing. */
function seedLibrary(
  home: string,
  library: {
    readonly id: string;
    readonly name: string;
    readonly colour?: string;
    readonly colours?: ReadonlyArray<string>;
    readonly fonts?: ReadonlyArray<{ family: string; file: string; weight: number }>;
    readonly files?: ReadonlyArray<SeedFile>;
  },
): void {
  const folder = NodePath.join(home, "libraries", library.id);
  NodeFS.mkdirSync(folder, { recursive: true });
  const files = library.files ?? [];
  for (const file of files) {
    if (file.bytes === undefined) continue;
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(folder, file.file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(folder, file.file), file.bytes);
  }
  const json = {
    format: 1,
    id: library.id,
    name: library.name,
    ...(library.colour === undefined ? {} : { colour: library.colour }),
    createdAt: "2026-12-18T09:00:00.000Z",
    brand: {
      colours: library.colours ?? [],
      fonts: library.fonts ?? [],
      logos: files.filter((file) => file.kind === "logo").map((file) => file.file),
    },
    items: files.map((file) => ({
      id: file.id,
      kind: file.kind,
      file: file.file,
      name: file.name,
      addedAt: "2026-12-18T09:00:00.000Z",
      meta: {
        bytes: file.bytes?.length ?? 2_400_000,
        sha256: file.id,
        ...(file.durationMs === undefined ? {} : { durationMs: file.durationMs }),
      },
    })),
  };
  NodeFS.writeFileSync(NodePath.join(folder, "library.json"), `${JSON.stringify(json, null, 2)}\n`);
}

function seedLibraries(home: string): void {
  seedLibrary(home, {
    id: "acme-studio-e2e001",
    name: "Acme Studio",
    colour: "#2563EB",
    colours: ["#1E3A8A", "#F59E0B", "#F8FAFC"],
    fonts: [
      { family: "Acme Grotesk", file: "fonts/AcmeGrotesk-Regular.ttf", weight: 400 },
      { family: "Acme Grotesk", file: "fonts/AcmeGrotesk-Bold.ttf", weight: 700 },
    ],
    files: [
      {
        id: "acme-logo",
        kind: "logo",
        file: "brand/acme-logo.png",
        name: "acme-logo.png",
        bytes: solidPng(96, 48, [37, 99, 235]),
      },
      {
        id: "acme-grotesk-regular",
        kind: "font",
        file: "fonts/AcmeGrotesk-Regular.ttf",
        name: "AcmeGrotesk-Regular.ttf",
        bytes: Buffer.from("synthetic font"),
      },
      {
        id: "acme-grotesk-bold",
        kind: "font",
        file: "fonts/AcmeGrotesk-Bold.ttf",
        name: "AcmeGrotesk-Bold.ttf",
        bytes: Buffer.from("synthetic font"),
      },
      {
        id: "lower-third",
        kind: "template",
        file: "templates/lower-third.aep",
        name: "lower-third.aep",
        bytes: Buffer.from("synthetic template"),
      },
      // Moved away in Finder: the page shows Missing with Find it… (desktop only).
      {
        id: "title-card",
        kind: "template",
        file: "templates/title-card.mogrt",
        name: "title-card.mogrt",
      },
      {
        id: "acme-theme",
        kind: "music",
        file: "audio/acme-theme.wav",
        name: "acme-theme.wav",
        bytes: silentWav(12),
        durationMs: 12_000,
      },
      {
        id: "whoosh",
        kind: "sound",
        file: "audio/whoosh.wav",
        name: "whoosh.wav",
        bytes: silentWav(1),
        durationMs: 1_000,
      },
    ],
  });
  seedLibrary(home, { id: "northwind-e2e002", name: LONG_NAME });
}

const cards = (page: Page) => page.getByRole("list", { name: "Libraries" });
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Projects and chats" });
const usedBy = (page: Page) => page.getByRole("list", { name: "Projects using this library" });
const NOBODY = "No projects use this library yet.";
const NOBODY_CONFIRM = "No projects use it.";

/**
 * Holds the server's replies while `held` is on and sends them, in order, when `release` is
 * called, so the page shows what it shows before a library is read again. Reloads the page so its
 * socket goes through the proxy.
 */
async function holdReplies(page: Page) {
  let held = false;
  const waiting: Array<() => void> = [];
  await page.routeWebSocket(/\/ws(\?|$)/, (socket) => {
    const upstream = socket.connectToServer();
    socket.onMessage((message) => upstream.send(message));
    upstream.onMessage((message) => {
      if (held) waiting.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Projects and chats" })).toBeVisible();
  return {
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      for (const send of waiting.splice(0)) send();
    },
  };
}

/**
 * Records, from now on, each time the page says nobody uses library `name`: in Used by while it is
 * the library shown, or in its delete confirm. Read with `staleSeen`.
 */
async function watchNobody(page: Page, name: string): Promise<void> {
  await page.evaluate(
    ({ name, nobody, nobodyConfirm }) => {
      const seen: string[] = [];
      (window as unknown as { staleSeen: string[] }).staleSeen = seen;
      const note = (text: string) => {
        if (!seen.includes(text)) seen.push(text);
      };
      const check = () => {
        const shown = [...document.querySelectorAll("h2")].some((h) => h.textContent === name);
        if (shown && (document.body.textContent ?? "").includes(nobody)) note(nobody);
        for (const dialog of document.querySelectorAll("[role=dialog]")) {
          const text = dialog.textContent ?? "";
          if (text.includes(`Delete ${name}?`) && text.includes(nobodyConfirm)) note(nobodyConfirm);
        }
      };
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      check();
    },
    { name, nobody: NOBODY, nobodyConfirm: NOBODY_CONFIRM },
  );
}

const staleSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { staleSeen: string[] }).staleSeen);

async function openLibraries(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("link", { name: "Libraries" })
    .click();
  await expect(page.getByRole("heading", { name: "Libraries", level: 1 })).toBeVisible();
}

test.describe("libraries UX", () => {
  test("should show the empty state, then libraries with their sections", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(240_000);
    // A fresh home has no libraries yet.
    const first = await openApp(browser, { server, network, newThread: false });
    await openLibraries(first.page);
    await expect(first.page.getByText("No libraries yet")).toBeVisible();
    await expect(first.page.getByRole("button", { name: "New library" })).toBeVisible();
    await screenshot(first.page, "libraries-empty");
    await first.context.close();

    seedLibraries(server.home);

    for (const size of SIZES) {
      for (const theme of THEMES) {
        const { context, page } = await openApp(browser, {
          server,
          network,
          size,
          theme,
          newThread: false,
        });
        await openLibraries(page);
        const acme = cards(page).getByRole("button", { name: /^Acme Studio/ });
        await expect(acme).toContainText("0 projects · 1 missing");
        await acme.click();
        await expect(acme).toHaveAttribute("aria-current", "true");
        await expect(page).toHaveURL(/\/libraries\/acme-studio-e2e001$/);

        // Brand: the logo loads through the signed asset route; colours and the font family.
        const logo = page.getByRole("img", { name: "acme-logo.png" });
        await expect(logo).toBeVisible();
        await expect
          .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBe(96);
        await expect(page.getByRole("button", { name: "Copy #F59E0B" })).toBeVisible();
        await expect(page.getByText("Acme Grotesk")).toBeVisible();
        await expect(
          page.getByText("Styles you teach the assistant will show here."),
        ).toBeVisible();
        await expect(page.getByText("lower-third.aep")).toBeVisible();
        await expect(page.getByText("Missing", { exact: true })).toBeVisible();
        // Finding a moved file needs the desktop app's open panel.
        await expect(page.getByRole("button", { name: "Find it…" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Add to Acme Studio" })).toBeDisabled();

        // The long name truncates in its card.
        const long = cards(page).getByRole("button", { name: new RegExp(`^${LONG_NAME}`) });
        const name = long.getByText(LONG_NAME);
        expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
        await screenshot(page, "libraries-page");

        if (size === "large" && theme === "dark") {
          // Music plays from the library's own file, one row at a time.
          await page.getByRole("button", { name: "Play acme-theme.wav" }).click();
          const music = page.getByTestId("audio-acme-theme");
          await expect
            .poll(() => music.evaluate((audio: HTMLAudioElement) => audio.paused))
            .toBe(false);
          await page.getByRole("button", { name: "Play whoosh.wav" }).click();
          await expect(page.getByRole("button", { name: "Pause whoosh.wav" })).toHaveAttribute(
            "aria-pressed",
            "true",
          );
          await expect
            .poll(() => music.evaluate((audio: HTMLAudioElement) => audio.paused))
            .toBe(true);
          await page.getByRole("button", { name: "Music & sounds", exact: true }).click();
          await expect(page.getByRole("heading", { name: "Brand" })).toHaveCount(0);
          await screenshot(page, "libraries-music");

          // A web browser cannot add files: a drop says to use the desktop app.
          await page.evaluate(() => {
            const transfer = new DataTransfer();
            transfer.items.add(new File(["x"], "logo.png", { type: "image/png" }));
            const target = document.querySelector("[data-dragging]")!;
            for (const type of ["dragover", "drop"]) {
              target.dispatchEvent(
                new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
              );
            }
          });
          // Wait for the toast to finish sliding in before the screenshot.
          await expect(
            page.getByText("Use the desktop app to add files to a library"),
          ).toBeInViewport({ ratio: 1 });
          await screenshot(page, "libraries-web-drop");

          // New library: the dialog, then the new library is chosen (with every section shown).
          await page.getByRole("button", { name: "All", exact: true }).click();
          await cards(page).getByRole("button", { name: "New library" }).click();
          const dialog = page.getByRole("dialog", { name: "New library" });
          await dialog.getByLabel("Name").fill("Bluebird Films");
          await expect(dialog).toHaveCSS("opacity", "1");
          await screenshot(page, "libraries-new");
          await dialog.getByRole("button", { name: "Create library" }).click();
          await expect(
            cards(page).getByRole("button", { name: /^Bluebird Films/ }),
          ).toHaveAttribute("aria-current", "true");
          await expect(page.getByText("Drop a logo, colours or fonts.")).toBeVisible();
        }
        await context.close();
      }
    }
  });

  test("should keep Used by and the delete confirm right after a link changes in the session", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await openApp(browser, { server, network, newThread: false });
    await openLibraries(page);
    await page.getByRole("button", { name: "New library" }).first().click();
    const made = page.getByRole("dialog", { name: "New library" });
    await made.getByLabel("Name").fill("Linked Library");
    await made.getByRole("button", { name: "Create library" }).click();
    const row = cards(page).getByRole("button", { name: /^Linked Library/ });
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(page.getByText(NOBODY)).toBeVisible();

    // Link a new project while the library is the one open on the Libraries page.
    await sidebar(page).getByRole("button", { name: "New video project" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New video project" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Linked reel");
    await dialog.getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: /^Linked Library/ }).click();
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(dialog).toBeHidden();
    await expect(composer(page)).toBeVisible();

    await openLibraries(page);
    await row.click();
    await expect(row).toContainText("1 project");
    await expect(usedBy(page).getByRole("button", { name: "Linked reel" })).toBeVisible();
    await expect(page.getByText(NOBODY)).toHaveCount(0);
    await screenshot(page, "libraries-used-by-linked");
    await page.getByRole("button", { name: "More for Linked Library" }).click();
    await page.getByRole("menuitem", { name: "Delete library" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete Linked Library?" });
    await expect(confirm.getByText("Linked reel")).toBeVisible();
    await expect(confirm).not.toContainText("No projects use it.");
    await screenshot(page, "libraries-delete-confirm-linked");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();

    // Unlink the last project on its page; the library is used by nothing again.
    await usedBy(page).getByRole("button", { name: "Linked reel" }).click();
    await expect(page.getByRole("heading", { name: "Linked reel", level: 1 })).toBeVisible();
    const region = page.getByRole("region", { name: "Library" });
    await region.getByRole("button", { name: "Change library" }).click();
    await region.getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: "No library" }).click();
    await expect(region.getByRole("status")).toHaveText(
      "The change applies to new chats in this project.",
    );
    await expect(region).toContainText("No library");

    await openLibraries(page);
    await row.click();
    await expect(row).toContainText("0 projects");
    await expect(page.getByText(NOBODY)).toBeVisible();
    await page.getByRole("button", { name: "More for Linked Library" }).click();
    await page.getByRole("menuitem", { name: "Delete library" }).click();
    await expect(confirm).toContainText("No projects use it.");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await context.close();
  });

  test("should never show the old Used by after a link made on the Projects page, before any reply", async ({
    browser,
    server,
    network,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await openApp(browser, { server, network, newThread: false });
    const replies = await holdReplies(page);
    await openLibraries(page);
    await page.getByRole("button", { name: "New library" }).first().click();
    const made = page.getByRole("dialog", { name: "New library" });
    await made.getByLabel("Name").fill("Slow Library");
    await made.getByRole("button", { name: "Create library" }).click();
    const row = cards(page).getByRole("button", { name: /^Slow Library/ });
    await expect(row).toHaveAttribute("aria-current", "true");
    await expect(page.getByText(NOBODY)).toBeVisible();

    // Link a project from the Projects page's own button, with the Libraries page closed.
    await sidebar(page).getByRole("link", { name: "Projects" }).click();
    await page.getByRole("main").getByRole("button", { name: "New video project" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New video project" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Slow reel");
    await dialog.getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: /^Slow Library/ }).click();
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(dialog).toBeHidden();
    await expect(composer(page)).toBeVisible();

    // No reply arrives from here until the end, so a library read again would show its old record.
    await watchNobody(page, "Slow Library");
    replies.hold();
    await openLibraries(page);
    await row.click();
    await expect(row).toContainText("1 project");
    await expect(usedBy(page).getByRole("button", { name: "Slow reel" })).toBeVisible();
    await page.getByRole("button", { name: "More for Slow Library" }).click();
    await page.getByRole("menuitem", { name: "Delete library" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete Slow Library?" });
    await expect(confirm.getByText("Slow reel")).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    replies.release();
    expect(await staleSeen(page)).toEqual([]);
    await context.close();
  });
});
