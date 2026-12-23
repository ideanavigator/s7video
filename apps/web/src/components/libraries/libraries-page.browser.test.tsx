// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Libraries page (S7V-151) against an in-memory store that sorts files like the server does:
// listing, a new library, dropping a mixed folder, brand colours, playing music, filters, missing
// files and deleting a library that projects use. Used by and the delete confirm follow the list,
// as the card's count does, while the chosen library's own record is still being read (S7V-180).
import {
  type Library,
  type LibraryAddFilesResult,
  type LibraryId,
  type LibraryItem,
  type LibraryItemKind,
  type LibrarySummary,
  ProjectId,
} from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { brandThemeTokenVariables } from "../../themePalette";
import { type LibrariesActions, LibrariesView, type LinkedProject } from "./LibrariesView";
import { LibraryItemUrlContext } from "./libraryItemUrl";

const NOT_A_LIBRARY_FILE =
  "Not added: a library keeps logos, fonts, After Effects templates, music and sound effects.";

/** One second of silence as a WAV data URL, so the audio element really loads and plays. */
function silentWav(): string {
  const rate = 8000;
  const samples = rate;
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index++) view.setUint8(44 + index, 128);
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return `data:audio/wav;base64,${btoa(binary)}`;
}
const WAV = silentWav();

const PROJECTS: ReadonlyMap<ProjectId, LinkedProject> = new Map(
  [
    { id: ProjectId.make("spring"), name: "Spring launch film", colour: 2 },
    { id: ProjectId.make("summer"), name: "Summer promo", colour: 5 },
  ].map((project) => [project.id, project]),
);

const KIND_OF: Record<string, LibraryItemKind> = {
  png: "logo",
  svg: "logo",
  ttf: "font",
  otf: "font",
  aep: "template",
  mogrt: "template",
  wav: "music",
  mp3: "music",
};

const newItem = (name: string, kind: LibraryItemKind, index: number): LibraryItem => ({
  id: `${name.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}-${index}`,
  kind,
  file: `${kind}/${name}`,
  name,
  addedAt: "2026-12-18T10:00:00.000Z",
  meta: {
    bytes: 12 * 1024 ** 2,
    sha256: name,
    ...(kind === "music" ? { durationMs: 30_000 } : {}),
  },
  state: "ok",
});

const library = (overrides: Partial<Library> & Pick<Library, "id" | "name">): Library => ({
  format: 1,
  createdAt: "2026-12-18T10:00:00.000Z",
  brand: { colours: [], fonts: [], logos: [] },
  items: [],
  linkedProjects: [],
  ...overrides,
});

const ACME = library({
  id: "acme-studio-a1b2c3",
  name: "Acme Studio",
  colour: "#FB923C",
  linkedProjects: [ProjectId.make("spring"), ProjectId.make("summer")],
  brand: {
    colours: ["#112233"],
    fonts: [
      { family: "Acme Sans", file: "fonts/Acme-Sans.ttf", weight: 400 },
      { family: "Acme Sans", file: "fonts/Acme-Sans-Bold.ttf", weight: 700 },
    ],
    logos: ["brand/acme-logo.png"],
  },
  items: [
    { ...newItem("acme-logo.png", "logo", 1), file: "brand/acme-logo.png" },
    { ...newItem("Acme-Sans.ttf", "font", 2), file: "fonts/Acme-Sans.ttf" },
    { ...newItem("Acme-Sans-Bold.ttf", "font", 3), file: "fonts/Acme-Sans-Bold.ttf" },
    newItem("lower-third.aep", "template", 4),
    newItem("Acme theme.wav", "music", 5),
    { ...newItem("whoosh.wav", "sound", 6), meta: { bytes: 1, sha256: "w", durationMs: 2_000 } },
  ],
});

const summaryOf = (entry: Library): LibrarySummary => ({
  id: entry.id,
  name: entry.name,
  ...(entry.colour === undefined ? {} : { colour: entry.colour }),
  createdAt: entry.createdAt,
  itemCount: entry.items.length,
  missingCount: entry.items.filter((item) => item.state === "missing").length,
  linkedProjects: entry.linkedProjects,
});

interface Calls {
  readonly copied: string[];
  refusedDrops: number;
  readonly opened: ProjectId[];
  readonly undos: Array<{ readonly title: string; readonly undo: () => void }>;
}

/** What the page asked of the host, recorded outside React. */
interface Recorder {
  readonly copy: (hex: string) => void;
  readonly refuse: () => void;
  readonly open: (id: ProjectId) => void;
  readonly offerUndo: (title: string, undo: () => void) => void;
}

/** The page over a store held in React state, changed only through the page's actions. */
function Harness(props: {
  readonly initial: ReadonlyArray<Library>;
  readonly canAddFiles?: boolean;
  readonly record: Recorder;
  readonly picked?: ReadonlyArray<string>;
}) {
  const [libraries, setLibraries] = useState<ReadonlyArray<Library>>(props.initial);
  const [chosenId, setChosenId] = useState<LibraryId | null>(props.initial[0]?.id ?? null);
  const change = (id: LibraryId, update: (entry: Library) => Library) =>
    setLibraries((current) => current.map((entry) => (entry.id === id ? update(entry) : entry)));
  const actions: LibrariesActions = {
    choose: setChosenId,
    create: async ({ name, colour }) => {
      const id = `${name.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}-0000aa`;
      setLibraries((current) => [
        ...current,
        library({ id, name, ...(colour === null ? {} : { colour }) }),
      ]);
      setChosenId(id);
      return true;
    },
    rename: async (id, name) => {
      change(id, (entry) => ({ ...entry, name }));
      return true;
    },
    setColour: async (id, colour) => {
      change(id, (entry) => ({ ...entry, colour }));
      return true;
    },
    delete: async (id) => {
      setLibraries((current) => current.filter((entry) => entry.id !== id));
      setChosenId(null);
      return true;
    },
    showInFinder: vi.fn(),
    pathsOf: (files) =>
      props.canAddFiles === false ? null : files.map((file) => `/Users/me/drop/${file.name}`),
    pick: async () => props.picked ?? [],
    addFiles: async (id, paths, onProgress) => {
      const result: {
        added: LibraryItem[];
        notAdded: LibraryAddFilesResult["notAdded"][number][];
      } = { added: [], notAdded: [] };
      paths.forEach((path, index) => {
        const name = path.split("/").at(-1)!;
        const kind = KIND_OF[name.split(".").at(-1)!.toLowerCase()];
        if (kind === undefined) result.notAdded.push({ path, reason: NOT_A_LIBRARY_FILE });
        else result.added.push(newItem(name, kind, 100 + index));
        onProgress(index + 1, paths.length);
      });
      change(id, (entry) => ({
        ...entry,
        items: [...entry.items, ...result.added],
        brand: {
          ...entry.brand,
          logos: [
            ...entry.brand.logos,
            ...result.added.filter((item) => item.kind === "logo").map((item) => item.file),
          ],
          fonts: [
            ...entry.brand.fonts,
            ...result.added
              .filter((item) => item.kind === "font")
              .map((item) => ({
                family: item.name.replace(/\.\w+$/u, ""),
                file: item.file,
                weight: 400,
              })),
          ],
        },
      }));
      return result;
    },
    setBrandColours: async (id, colours) => {
      change(id, (entry) => ({ ...entry, brand: { ...entry.brand, colours: [...colours] } }));
      return true;
    },
    copyColour: props.record.copy,
    renameItem: async (id, item, name) => {
      change(id, (entry) => ({
        ...entry,
        items: entry.items.map((other) => (other.id === item.id ? { ...other, name } : other)),
      }));
      return true;
    },
    removeItem: async (id, item) => {
      change(id, (entry) => ({
        ...entry,
        items: entry.items.filter((other) => other.id !== item.id),
      }));
      return true;
    },
    relink: async (id, item) => {
      change(id, (entry) => ({
        ...entry,
        items: entry.items.map((other) =>
          other.id === item.id ? { ...other, state: "ok" as const } : other,
        ),
      }));
      return true;
    },
    openProject: props.record.open,
    refuseBrowserDrop: props.record.refuse,
    offerUndo: props.record.offerUndo,
  };
  const chosen = libraries.find((entry) => entry.id === chosenId) ?? null;
  return (
    <LibraryItemUrlContext value={{ environmentId: null, urlOf: () => WAV }}>
      <LibrariesView
        list={{ _tag: "ready", libraries: libraries.map(summaryOf) }}
        chosenId={chosen?.id ?? null}
        chosen={chosen === null ? { _tag: "loading" } : { _tag: "ready", library: chosen }}
        projects={PROJECTS}
        canAddFiles={props.canAddFiles ?? true}
        actions={actions}
      />
    </LibraryItemUrlContext>
  );
}

const sized = (width = 1440, height = 900) => {
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  container.style.height = `${height}px`;
  container.style.display = "flex";
  return container;
};

const newCalls = (): Calls => ({ copied: [], refusedDrops: 0, opened: [], undos: [] });

const renderPage = (
  initial: ReadonlyArray<Library>,
  options: { canAddFiles?: boolean; picked?: ReadonlyArray<string>; width?: number } = {},
) => {
  const calls = newCalls();
  const record: Recorder = {
    copy: (hex) => calls.copied.push(hex),
    refuse: () => {
      calls.refusedDrops += 1;
    },
    open: (id) => calls.opened.push(id),
    offerUndo: (title, undo) => calls.undos.push({ title, undo }),
  };
  return {
    calls,
    screen: render(
      <Harness
        initial={initial}
        record={record}
        {...(options.canAddFiles === undefined ? {} : { canAddFiles: options.canAddFiles })}
        {...(options.picked === undefined ? {} : { picked: options.picked })}
      />,
      { container: sized(options.width), router: false },
    ),
  };
};

/** Controls in an open dialog never settle for Playwright's stability check; press them as the DOM does. */
const press = async (name: string) => {
  const element = await page.getByRole("button", { name, exact: true }).findElement();
  await act(() => (element as HTMLButtonElement).click());
};

const dropFiles = async (target: Element, names: ReadonlyArray<string>) => {
  const transfer = new DataTransfer();
  for (const name of names) transfer.items.add(new File(["x"], name));
  await act(() => {
    target.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
    target.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
  });
};

const openMenu = async (name: string) => {
  await page.getByRole("button", { name }).click();
};

/** The app root applies the theme's project colours, which a library's colour choices offer. */
function themeColours(): Disposable {
  const tokens = Object.entries(brandThemeTokenVariables("light"));
  const root = document.documentElement;
  for (const [name, value] of tokens) root.style.setProperty(name, value);
  return {
    [Symbol.dispose]: () => {
      for (const [name] of tokens) root.style.removeProperty(name);
    },
  };
}

describe("Libraries page", () => {
  it("libraries page should list libraries with project counts", async () => {
    const northwind = library({ id: "northwind-0000bb", name: "Northwind client" });
    const { screen: rendering } = renderPage([ACME, northwind]);
    await using screen = await rendering;
    const cards = screen.getByRole("list", { name: "Libraries" });
    await expect
      .element(cards.getByRole("button", { name: /Acme Studio\s*2 projects/u }))
      .toBeVisible();
    await expect
      .element(cards.getByRole("button", { name: /Northwind client\s*0 projects/u }))
      .toBeVisible();
    // The chosen library is marked, and its linked projects open their pages.
    await expect
      .element(cards.getByRole("button", { name: /Acme Studio/u }))
      .toHaveAttribute("aria-current", "true");
    const used = screen.getByRole("list", { name: "Projects using this library" });
    await expect.element(used.getByRole("button", { name: "Spring launch film" })).toBeVisible();
    await used.getByRole("button", { name: "Summer promo" }).click();
    await expect.element(screen.getByRole("heading", { name: "Brand" })).toBeVisible();
    // Choosing another library shows its sections.
    await cards.getByRole("button", { name: /Northwind client/u }).click();
    await expect
      .element(screen.getByText("No projects use this library yet.", { exact: false }))
      .toBeVisible();
    await expect.element(screen.getByText("Drop a logo, colours or fonts.")).toBeVisible();
  });

  it("brand section should show logos, colours and fonts; adding a colour and copying a hex work", async () => {
    const { screen: rendering, calls } = renderPage([ACME]);
    await using screen = await rendering;
    await expect.element(screen.getByRole("img", { name: "acme-logo.png" })).toBeVisible();
    await expect.element(screen.getByText("Acme Sans")).toBeVisible();
    await expect.element(screen.getByText("Regular, Bold")).toBeVisible();
    await screen.getByRole("button", { name: "Copy #112233" }).click();
    expect(calls.copied).toEqual(["#112233"]);

    await screen.getByRole("button", { name: "Add a brand colour" }).click();
    await page.getByLabelText("Colour code").fill("#4ade80");
    await press("Add colour");
    await expect.element(screen.getByRole("button", { name: "Copy #4ADE80" })).toBeVisible();
    await screen.getByRole("button", { name: "Remove #112233" }).click();
    await expect
      .poll(() => screen.getByRole("button", { name: "Copy #112233" }).query())
      .toBeNull();
    // Removing a colour says so with an Undo that brings the hex back.
    await expect
      .poll(() => calls.undos.map((entry) => entry.title))
      .toEqual(["Removed #112233 from Acme Studio"]);
    await act(() => calls.undos[0]!.undo());
    await expect.element(screen.getByRole("button", { name: "Copy #112233" })).toBeVisible();
    // Undo puts back only what it removed: a colour added meanwhile stays.
    await screen.getByRole("button", { name: "Remove #112233" }).click();
    await screen.getByRole("button", { name: "Add a brand colour" }).click();
    await page.getByLabelText("Colour code").fill("#ABCDEF");
    await press("Add colour");
    await expect.element(screen.getByRole("button", { name: "Copy #ABCDEF" })).toBeVisible();
    await act(() => calls.undos[1]!.undo());
    await expect.element(screen.getByRole("button", { name: "Copy #112233" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy #ABCDEF" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy #4ADE80" })).toBeVisible();
    // Removing from the keyboard keeps focus in the swatches, on the next colour.
    const swatches = screen.getByRole("list", { name: "Brand colours" });
    const order = () =>
      swatches
        .getByRole("button", { name: /^Copy / })
        .elements()
        .map((element) => element.getAttribute("aria-label"));
    const [first, second] = order();
    const removeFirst = screen.getByRole("button", { name: first!.replace("Copy", "Remove") });
    await act(() => (removeFirst.element() as HTMLElement).focus());
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("button", { name: second! })).toHaveFocus();
    // The list's one Tab stop follows focus, though the swatches moved up a place.
    await expect
      .element(screen.getByRole("button", { name: second! }))
      .toHaveAttribute("tabindex", "0");
    for (const label of order().filter((name) => name !== second)) {
      await expect
        .element(screen.getByRole("button", { name: label! }))
        .toHaveAttribute("tabindex", "-1");
    }
  });

  it("filter chips should show one section", async () => {
    const { screen: rendering } = renderPage([ACME]);
    await using screen = await rendering;
    for (const heading of ["Brand", "Styles", "After Effects templates", "Music & sounds"]) {
      await expect.element(screen.getByRole("heading", { name: heading })).toBeVisible();
    }
    await screen.getByRole("button", { name: "Music & sounds" }).click();
    await expect.element(screen.getByRole("heading", { name: "Music & sounds" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Brand" }).query()).toBeNull();
    expect(screen.getByRole("heading", { name: "After Effects templates" }).query()).toBeNull();
    await screen.getByRole("button", { name: "Templates" }).click();
    await expect.element(screen.getByText("lower-third.aep")).toBeVisible();
    await expect.element(screen.getByText(/12 MB · added/u)).toBeVisible();
    // Search narrows the chosen library's items by name.
    await screen.getByRole("button", { name: "All" }).click();
    await screen.getByRole("button", { name: "Search Acme Studio" }).click();
    await screen.getByRole("textbox", { name: "Search Acme Studio" }).fill("whoosh");
    await expect.element(screen.getByText("whoosh.wav")).toBeVisible();
    expect(screen.getByText("Acme theme.wav").query()).toBeNull();
    expect(screen.getByText("lower-third.aep").query()).toBeNull();
    // A search for a font's name lists its family under Brand.
    await screen.getByRole("textbox", { name: "Search Acme Studio" }).fill("sans-bold");
    await expect.element(screen.getByRole("heading", { name: "Brand" })).toBeVisible();
    await expect.element(screen.getByText("Acme Sans")).toBeVisible();
    await expect.element(screen.getByText("Bold", { exact: true })).toBeVisible();
  });

  it("gives each list one Tab stop, and arrows move within it", async () => {
    const { screen: rendering } = renderPage([ACME]);
    await using screen = await rendering;
    const theme = screen.getByRole("button", { name: "Play Acme theme.wav" });
    const whoosh = screen.getByRole("button", { name: "Play whoosh.wav" });
    const whooshMore = screen.getByRole("button", { name: "More for whoosh.wav" });
    await expect.element(theme).toHaveAttribute("tabindex", "0");
    await expect.element(whoosh).toHaveAttribute("tabindex", "-1");
    await expect
      .element(screen.getByRole("button", { name: "More for Acme theme.wav" }))
      .toHaveAttribute("tabindex", "-1");
    await act(() => (theme.element() as HTMLElement).focus());
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(whoosh).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(whooshMore).toHaveFocus();
    // Tab comes back to where the list was left.
    await expect.element(whooshMore).toHaveAttribute("tabindex", "0");
    await expect.element(theme).toHaveAttribute("tabindex", "-1");
    // ↑ from a row's ⋯ moves to the row above instead of opening the menu.
    await userEvent.keyboard("{ArrowUp}");
    await expect
      .element(screen.getByRole("button", { name: "More for Acme theme.wav" }))
      .toHaveFocus();
    expect(page.getByRole("menu").query()).toBeNull();
    // The projects that use the library are one stop as well.
    const used = screen.getByRole("list", { name: "Projects using this library" });
    await expect
      .element(used.getByRole("button", { name: "Spring launch film" }))
      .toHaveAttribute("tabindex", "0");
    await expect
      .element(used.getByRole("button", { name: "Summer promo" }))
      .toHaveAttribute("tabindex", "-1");
    // Swatches and their Remove buttons are one stop too.
    await expect
      .element(screen.getByRole("button", { name: "Copy #112233" }))
      .toHaveAttribute("tabindex", "0");
    await expect
      .element(screen.getByRole("button", { name: "Remove #112233" }))
      .toHaveAttribute("tabindex", "-1");
  });

  it("styles shows its empty sentence and no inactive controls", async () => {
    const { screen: rendering } = renderPage([ACME]);
    await using screen = await rendering;
    const styles = screen.getByRole("region", { name: "Styles" });
    await expect
      .element(styles.getByText("Styles you teach the assistant will show here."))
      .toBeVisible();
    expect(styles.getByRole("button").elements()).toHaveLength(0);
  });

  describe("edge cases", () => {
    it("should show the no-libraries empty state", async () => {
      const { screen: rendering } = renderPage([]);
      await using screen = await rendering;
      await expect
        .element(
          screen.getByText(
            "A library keeps one brand's or client's things together: logos, colours, fonts, templates and music.",
          ),
        )
        .toBeVisible();
      await screen.getByRole("button", { name: "New library" }).click();
      await expect.element(page.getByRole("dialog", { name: "New library" })).toBeVisible();
    });

    it("should play one audio row at a time", async () => {
      const { screen: rendering } = renderPage([ACME]);
      await using screen = await rendering;
      const theme = screen.getByRole("button", { name: "Play Acme theme.wav" });
      await theme.click();
      await expect
        .element(screen.getByRole("button", { name: "Pause Acme theme.wav" }))
        .toHaveAttribute("aria-pressed", "true");
      const themeAudio = screen.getByTestId(/^audio-acme-theme/u).element() as HTMLAudioElement;
      await expect.poll(() => themeAudio.paused).toBe(false);

      await screen.getByRole("button", { name: "Play whoosh.wav" }).click();
      await expect
        .element(screen.getByRole("button", { name: "Pause whoosh.wav" }))
        .toHaveAttribute("aria-pressed", "true");
      await expect
        .element(screen.getByRole("button", { name: "Play Acme theme.wav" }))
        .toBeVisible();
      await expect.poll(() => themeAudio.paused).toBe(true);

      // Pressing again stops it.
      await screen.getByRole("button", { name: "Pause whoosh.wav" }).click();
      await expect.element(screen.getByRole("button", { name: "Play whoosh.wav" })).toBeVisible();
      const whoosh = screen.getByTestId(/^audio-whoosh/u).element() as HTMLAudioElement;
      await expect.poll(() => whoosh.paused).toBe(true);

      // Hiding the playing row stops it for good: it doesn't start again when it comes back.
      await screen.getByRole("button", { name: "Play Acme theme.wav" }).click();
      await expect.poll(() => themeAudio.paused).toBe(false);
      await screen.getByRole("button", { name: "Templates" }).click();
      await screen.getByRole("button", { name: "All" }).click();
      await expect
        .element(screen.getByRole("button", { name: "Play Acme theme.wav" }))
        .toHaveAttribute("aria-pressed", "false");
      const again = screen.getByTestId(/^audio-acme-theme/u).element() as HTMLAudioElement;
      expect(again.paused).toBe(true);
    });

    it("should show Missing and relink", async () => {
      const moved = {
        ...ACME,
        items: ACME.items.map((item) =>
          item.kind === "template" ? { ...item, state: "missing" as const } : item,
        ),
      };
      const { screen: rendering } = renderPage([moved], {
        picked: ["/Users/me/Moved/lower-third.aep"],
      });
      await using screen = await rendering;
      await expect.element(screen.getByText("Missing")).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: /Acme Studio\s*2 projects · 1 missing/u }))
        .toBeVisible();
      await screen.getByRole("button", { name: "Find it…" }).click();
      await expect.poll(() => screen.getByText("Missing").query()).toBeNull();
    });

    it("should truncate long library names in the row", async () => {
      const long = library({
        id: "long-0000cc",
        name: "A very long client name that does not fit on one library card at all",
      });
      const { screen: rendering } = renderPage([ACME, long], { width: 1180 });
      await using screen = await rendering;
      const card = screen.getByRole("button", { name: /A very long client name/u });
      const name = card.getByText(long.name).element() as HTMLElement;
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
      const box = (card.element() as HTMLElement).getBoundingClientRect();
      expect(box.width).toBeLessThanOrEqual(208);
    });

    it("refuses a drop in a web browser and keeps Add disabled with the way forward", async () => {
      const { screen: rendering, calls } = renderPage([ACME], { canAddFiles: false });
      await using screen = await rendering;
      // No Finder in a web browser: no menu offers it.
      await openMenu("More for acme-logo.png");
      await expect.element(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      expect(page.getByRole("menuitem", { name: "Show in Finder" }).query()).toBeNull();
      await userEvent.keyboard("{Escape}");
      await openMenu("More for Acme Sans");
      await expect
        .element(page.getByRole("menuitem", { name: "Remove from library" }).first())
        .toBeVisible();
      expect(page.getByRole("menuitem", { name: "Show in Finder" }).query()).toBeNull();
      await userEvent.keyboard("{Escape}");
      await expect
        .element(screen.getByRole("button", { name: "Add to Acme Studio" }))
        .toBeDisabled();
      await dropFiles(screen.container.firstElementChild!, ["logo.png"]);
      expect(calls.refusedDrops).toBe(1);
      expect(screen.getByRole("status").query()).toBeNull();
    });
  });

  it("names five files that weren't added and counts the rest", async () => {
    const { screen: rendering } = renderPage([ACME]);
    await using screen = await rendering;
    await dropFiles(
      screen.container.firstElementChild!,
      Array.from({ length: 8 }, (_, index) => `notes-${index + 1}.txt`),
    );
    await expect
      .element(screen.getByText("Nothing was added to Acme Studio. 8 files weren't added:"))
      .toBeVisible();
    const list = screen.getByRole("list", { name: "Not added" });
    await expect.element(list.getByText("notes-5.txt")).toBeVisible();
    expect(list.getByText("notes-6.txt").query()).toBeNull();
    await expect.element(list.getByText("And 3 more.")).toBeVisible();
  });

  it("change colour ticks the library's own colour when the theme doesn't offer it", async () => {
    using _theme = themeColours();
    const { screen: rendering } = renderPage([ACME]);
    await using _screen = await rendering;
    await openMenu("More for Acme Studio");
    await page.getByRole("menuitem", { name: "Change colour" }).click();
    const current = page.getByRole("radio", { name: "Current colour" });
    await expect.element(current).toHaveAttribute("aria-checked", "true");
    await expect.element(current).toHaveAttribute("data-colour", "#FB923C");
    await expect.element(page.getByRole("radio", { name: "Colour 1" })).toBeVisible();
    await press("Cancel");
  });

  it("new library, drop a mixed folder, sections fill, rename and colour, delete with confirm", async () => {
    using _theme = themeColours();
    const { screen: rendering } = renderPage([ACME]);
    await using screen = await rendering;

    // New library: named, coloured, then chosen.
    await screen.getByRole("button", { name: "New library" }).click();
    const dialog = page.getByRole("dialog", { name: "New library" });
    await dialog.getByLabelText("Name").fill("Northwind client");
    await press("Create library");
    const cards = screen.getByRole("list", { name: "Libraries" });
    await expect
      .element(cards.getByRole("button", { name: /Northwind client\s*0 projects/u }))
      .toHaveAttribute("aria-current", "true");
    await expect.element(screen.getByRole("heading", { name: "Northwind client" })).toBeVisible();

    // A dropped folder's files land in their sections; the text file is listed as not added.
    await dropFiles(screen.container.firstElementChild!, [
      "northwind-logo.png",
      "Northwind-Sans.ttf",
      "theme.mp3",
      "notes.txt",
    ]);
    await expect
      .element(screen.getByText("Added 3 files to Northwind client. 1 file wasn't added:"))
      .toBeVisible();
    await expect.element(screen.getByText("notes.txt")).toBeVisible();
    await expect.element(screen.getByRole("img", { name: "northwind-logo.png" })).toBeVisible();
    await expect.element(screen.getByText("Northwind-Sans")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Play theme.mp3" })).toBeVisible();

    // Rename and change colour update the card.
    await openMenu("More for Northwind client");
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await page.getByRole("dialog").getByLabelText("Name").fill("Northwind");
    await press("Save");
    await expect
      .element(cards.getByRole("button", { name: /^Northwind\s*0 projects/u }))
      .toBeVisible();
    await openMenu("More for Northwind");
    await page.getByRole("menuitem", { name: "Change colour" }).click();
    const colours = page.getByRole("radiogroup");
    await expect.element(colours.getByRole("radio").first()).toBeVisible();
    const choices = colours.getByRole("radio").elements() as HTMLButtonElement[];
    expect(choices).toHaveLength(8);
    const picked = choices[3]!.dataset.colour!;
    await act(() => choices[3]!.click());
    await press("Save");
    const mark = cards
      .getByRole("button", { name: /^Northwind/u })
      .element()
      .querySelector<HTMLElement>("[aria-hidden]")!;
    const probe = document.createElement("span");
    probe.style.borderColor = picked;
    await expect.poll(() => mark.style.borderColor).toBe(probe.style.borderColor);

    // Deleting a library that projects use asks first and names them.
    await cards.getByRole("button", { name: /Acme Studio/u }).click();
    await openMenu("More for Acme Studio");
    await page.getByRole("menuitem", { name: "Delete library" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete Acme Studio?" });
    await expect
      .element(
        confirm.getByText(
          "Its logos, fonts, templates and music are deleted with it. These 2 projects will have no library",
          { exact: false },
        ),
      )
      .toBeVisible();
    await expect.element(confirm.getByText("Spring launch film")).toBeVisible();
    await expect.element(confirm.getByText("Summer promo")).toBeVisible();
    await press("Delete library");
    await expect.poll(() => cards.getByRole("button", { name: /Acme Studio/u }).query()).toBeNull();
  });

  it("should take Used by and the delete confirm from the list while the library is read again", async () => {
    const spring = ProjectId.make("spring");
    const summer = ProjectId.make("summer");
    // The chosen library's record was read before the projects linked it, and is not back yet.
    const held = library({ id: "acme-studio-a1b2c3", name: "Acme Studio", linkedProjects: [] });
    const reading = (linked: ReadonlyArray<ProjectId>) => (
      <LibraryItemUrlContext value={{ environmentId: null, urlOf: () => WAV }}>
        <LibrariesView
          list={{ _tag: "ready", libraries: [summaryOf({ ...held, linkedProjects: linked })] }}
          chosenId={held.id}
          chosen={{ _tag: "ready", library: held }}
          projects={PROJECTS}
          canAddFiles
          actions={{} as LibrariesActions}
        />
      </LibraryItemUrlContext>
    );
    await using screen = await render(reading([spring]), { container: sized(), router: false });
    await expect
      .element(screen.getByRole("button", { name: /Acme Studio\s*1 project/u }))
      .toBeVisible();
    const used = screen.getByRole("list", { name: "Projects using this library" });
    await expect.element(used.getByRole("button", { name: "Spring launch film" })).toBeVisible();
    expect(
      screen.getByText("No projects use this library yet.", { exact: false }).query(),
    ).toBeNull();

    await openMenu("More for Acme Studio");
    await page.getByRole("menuitem", { name: "Delete library" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete Acme Studio?" });
    await expect
      .element(confirm.getByText("This project will have no library", { exact: false }))
      .toBeVisible();
    await expect.element(confirm.getByText("Spring launch film")).toBeVisible();

    // The list is read again while the confirm is open: the confirm follows it.
    await screen.rerender(reading([spring, summer]));
    await expect
      .element(confirm.getByText("These 2 projects will have no library", { exact: false }))
      .toBeVisible();
    await expect.element(confirm.getByText("Summer promo")).toBeVisible();
    await screen.rerender(reading([]));
    await expect.element(confirm.getByText("No projects use it.", { exact: false })).toBeVisible();
  });
});
