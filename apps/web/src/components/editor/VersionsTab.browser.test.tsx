// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import {
  type EditDocument,
  EditUnavailableError,
  type EditVersion,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { ProjectEditState, ProjectVersionsState } from "../../editor/editStore";
import { toastManager } from "../ui/toast";

const state = vi.hoisted(() => ({
  versions: { _tag: "loading" } as ProjectVersionsState,
  edit: { _tag: "loading" } as ProjectEditState,
}));

const commands = vi.hoisted(() => ({
  get: vi.fn(),
  tag: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
  other: vi.fn(),
}));

vi.mock(import("../../editor/editStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectVersions: () => state.versions,
  useProjectEdit: () => state.edit,
  refreshProjectVersions: () => undefined,
}));
const confirms = vi.hoisted(() => ({ request: vi.fn(async () => true) }));
vi.mock(import("../../confirmDialog"), async (importOriginal) => ({
  ...(await importOriginal()),
  requestConfirmDialog: confirms.request,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: { label: string } | undefined) => {
    const label = command?.label ?? "";
    if (label.endsWith("version-get")) return commands.get;
    if (label.endsWith("version-tag")) return commands.tag;
    if (label.endsWith("version-restore")) return commands.restore;
    if (label.endsWith("version-delete")) return commands.remove;
    return commands.other;
  }) as never,
}));

import "../../index.css";

import { VersionsTab } from "./VersionsTab";

const projectId = ProjectId.make("project-1");
const environmentId = EnvironmentId.make("env-1");

const document: EditDocument = {
  version: 1,
  fps: { num: 30, den: 1 },
  canvas: { width: 1920, height: 1080 },
  media: [],
  tracks: [],
  markers: [],
  metadata: {},
};

const version = (n: number, overrides: Partial<EditVersion> = {}): EditVersion => ({
  n,
  revision: n + 1,
  at: Date.UTC(2026, 10, 7, 9, n),
  author: "you",
  changes: [`Change ${n}`],
  current: false,
  ...overrides,
});

const LIST: ReadonlyArray<EditVersion> = [
  version(3, {
    current: true,
    author: "assistant",
    threadId: ThreadId.make("thread-b"),
    runId: RunId.make("run-b"),
    changes: ["Removed 14.2 s of silence in 26 cuts", "Added captions"],
  }),
  version(2, { tag: "first cut" }),
  version(1),
];

const setReady = (versions: ReadonlyArray<EditVersion>) => {
  state.versions = { _tag: "ready", versions };
  state.edit = {
    _tag: "ready",
    snapshot: { revision: 4, canUndo: true, canRedo: false, document, version: 3 },
  };
};

const renderTab = (
  handlers: { onPreview?: () => void; onShowCurrent?: () => void } = {},
  width = 420,
) => {
  const container = window.document.createElement("div");
  container.style.height = "600px";
  container.style.width = `${width}px`;
  return render(
    <VersionsTab
      projectRef={{ environmentId, projectId }}
      previewing={null}
      onPreview={handlers.onPreview ?? vi.fn()}
      onShowCurrent={handlers.onShowCurrent ?? vi.fn()}
    />,
    { container },
  );
};

const failure = (error: unknown) => ({ _tag: "Failure", cause: Cause.fail(error) });

/** Any CSS colour painted over `layers` (bottom first), as sRGB, read back from a canvas. */
const painted = (layers: ReadonlyArray<string>): [number, number, number] => {
  const context = window.document.createElement("canvas").getContext("2d")!;
  for (const layer of layers) {
    context.fillStyle = layer;
    context.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
};
const luminance = ([r, g, b]: [number, number, number]) => {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
/** The colour of a 2 px inset ring among an element's shadows, or null without one. */
const ringOf = (style: CSSStyleDeclaration) =>
  style.boxShadow
    .split(/,(?![^(]*\))/u)
    .map((shadow) => shadow.trim())
    .find((shadow) => shadow.endsWith("0px 0px 0px 2px inset"))
    ?.replace(/ 0px 0px 0px 2px inset$/u, "") ?? null;
/** WCAG contrast of `color` over the background `layers`. */
const contrast = (color: string, layers: ReadonlyArray<string>) => {
  const a = luminance(painted([...layers, color]));
  const b = luminance(painted(layers));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

describe("VersionsTab", () => {
  it("should list versions newest first, mark the newest Main and link its chat", async () => {
    setReady(LIST);
    await using screen = await renderTab();
    const rows = screen.getByRole("listitem").all();
    expect(rows.map((row) => row.element().getAttribute("aria-label")?.split(",")[0])).toEqual([
      "Version 3",
      "Version 2",
      "Version 1",
    ]);
    await expect.element(rows[0]!).toHaveAccessibleName(/^Version 3, by the assistant, .+, main$/u);
    await expect.element(rows[0]!.getByText("Main", { exact: true })).toBeVisible();
    await expect.element(rows[1]!).toHaveAccessibleName(/^Version 2, first cut, by you, /u);
    await expect
      .element(screen.getByText("Removed 14.2 s of silence in 26 cuts; Added captions"))
      .toBeVisible();
    // Main has no Preview or Make main: it is what the player shows. Its Delete stays, disabled,
    // so its tooltip can say why (S7V-104 AC-1).
    expect(rows[0]!.getByRole("button", { name: "Make v3 the main version" }).query()).toBeNull();
    expect(rows[0]!.getByRole("button", { name: "Preview v3" }).query()).toBeNull();
    await expect
      .element(rows[0]!.getByRole("button", { name: "Delete v3" }))
      .toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Current", { exact: true }).query()).toBeNull();
    // Every other version offers Preview, Make main, Name and Delete as icons whose names say
    // which version, and nothing else to revert.
    for (const [index, n] of [
      [1, 2],
      [2, 1],
    ] as const) {
      const row = rows[index]!;
      for (const name of [`Preview v${n}`, `Make v${n} the main version`, `Delete v${n}`]) {
        const button = row.getByRole("button", { name, exact: true });
        await expect.element(button).toBeInTheDocument();
        await expect.element(button).toHaveTextContent("");
        expect(button.element().getAttribute("aria-disabled")).toBeNull();
      }
      await expect
        .element(row.getByRole("button", { name: n === 2 ? "Rename v2" : "Name v1" }))
        .toBeInTheDocument();
      expect(row.getByRole("button", { name: /revert|current|…/iu }).query()).toBeNull();
    }
    await expect
      .element(rows[0]!.getByRole("link", { name: "Open the chat that made v3" }))
      .toHaveAttribute("href", "/env-1/thread-b");
    expect(rows[1]!.getByRole("link").query()).toBeNull();
  });

  // S7V-104 AC-1: each icon says what it does on hover; Main's Delete says why it can't.
  it("says what each row icon does, and why Main can't be deleted", async () => {
    await page.viewport(1440, 900);
    setReady(LIST);
    await using screen = await renderTab({}, 539);
    const tooltip = () =>
      window.document.querySelector("[data-slot=tooltip-popup]")?.textContent ?? null;
    const rows = screen.getByRole("listitem").all();
    for (const [button, words] of [
      [rows[1]!.getByRole("button", { name: "Preview v2" }), "Preview this version"],
      [
        rows[1]!.getByRole("button", { name: "Make v2 the main version" }),
        "Make this the main version",
      ],
      [rows[1]!.getByRole("button", { name: "Rename v2" }), "Rename this version"],
      [rows[2]!.getByRole("button", { name: "Name v1" }), "Name this version"],
      [rows[1]!.getByRole("button", { name: "Delete v2" }), "Delete this version"],
      [
        rows[0]!.getByRole("button", { name: "Delete v3" }),
        "The main version can't be deleted. Make another version main first.",
      ],
      [
        rows[0]!.getByRole("link", { name: "Open the chat that made v3" }),
        "Open the chat that made this version",
      ],
    ] as const) {
      await userEvent.hover(button);
      await expect.poll(tooltip).toBe(words);
      await userEvent.unhover(button);
      await expect.poll(tooltip).toBeNull();
    }
    // Clicking Main's Delete does nothing.
    const mainDelete = rows[0]!.getByRole("button", { name: "Delete v3" }).element() as HTMLElement;
    mainDelete.click();
    mainDelete.focus();
    await userEvent.keyboard("{Enter}");
    expect(confirms.request).not.toHaveBeenCalled();
    expect(commands.remove).not.toHaveBeenCalled();
  });

  // S7V-104 AC-1: icons show on row hover or focus, keeping their room so the row doesn't shift.
  it("shows a row's icons on hover or keyboard focus, without moving the row", async () => {
    setReady(LIST);
    await using screen = await renderTab();
    const row = screen.getByRole("listitem").nth(1);
    const preview = row.getByRole("button", { name: "Preview v2" }).element();
    const opacity = () => Number(getComputedStyle(preview.parentElement!).opacity);
    const before = row.element().getBoundingClientRect().height;
    await expect.poll(opacity).toBe(0);
    await userEvent.hover(row.element());
    await expect.poll(opacity).toBe(1);
    expect(row.element().getBoundingClientRect().height).toBe(before);
    await userEvent.unhover(row.element());
    await expect.poll(opacity).toBe(0);
    (row.element() as HTMLElement).focus();
    await expect.poll(opacity).toBe(1);
  });

  // S7V-104 AC-7: the list is one Tab stop however many versions there are; arrows move between
  // rows, and Tab reaches only the focused row's icons.
  it.each([2, 20])("keeps the Tab stops the same with %i versions", async (count) => {
    setReady(
      Array.from({ length: count }, (_, index) =>
        version(count - index, { current: index === 0, ...(index === 1 ? { tag: "rough" } : {}) }),
      ),
    );
    const before = window.document.createElement("button");
    before.textContent = "Before";
    window.document.body.prepend(before);
    try {
      await using screen = await renderTab();
      before.focus();
      const stops: string[] = [];
      for (let step = 0; step < 12; step += 1) {
        await userEvent.tab();
        const focused = window.document.activeElement;
        if (focused === null || !screen.container.contains(focused)) break;
        stops.push(focused.getAttribute("aria-label") ?? "");
      }
      expect(stops).toEqual([
        expect.stringMatching(new RegExp(`^Version ${count}, `, "u")),
        `Name v${count}`,
        `Delete v${count}`,
      ]);
    } finally {
      before.remove();
    }
  });

  it("moves between rows with the arrows, Home and End, and previews with Enter", async () => {
    setReady(LIST);
    commands.get.mockResolvedValueOnce({ _tag: "Success", value: { version: LIST[2], document } });
    const onPreview = vi.fn();
    await using screen = await renderTab({ onPreview });
    const rows = screen.getByRole("listitem").all();
    (rows[0]!.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows[1]!).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(rows[2]!).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(rows[2]!).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect.element(rows[0]!).toHaveFocus();
    // Enter on Main does nothing: it is already playing.
    await userEvent.keyboard("{Enter}");
    expect(commands.get).not.toHaveBeenCalled();
    await userEvent.keyboard("{End}");
    // Tab now goes to the focused row's icons; the list remembers it.
    await userEvent.tab();
    await expect.element(rows[2]!.getByRole("button", { name: "Preview v1" })).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(rows[2]!).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith(1, document));
  });

  // S7V-122 AC-8: the tab room shows whole 62 px rows, so every row, its buttons included, fits
  // one: the Editor's width less its padding at 1180x760 (539 px) and 1440x900 (695 px).
  it.each([539, 695])(
    "fits every row, buttons included, in one 62 px row at %i px",
    async (width) => {
      await page.viewport(1440, 900);
      setReady([
        version(6, { current: true, author: "assistant", threadId: ThreadId.make("thread-b") }),
        version(5, {
          tag: "tight cut",
          author: "assistant",
          threadId: ThreadId.make("thread-b"),
          changes: ["Removed 14.2 s of silence in 26 cuts", "Added captions", "Trimmed the ending"],
        }),
        version(4, { tag: "a much longer version name" }),
        version(3),
      ]);
      await using screen = await renderTab({}, width);
      const rows = screen.getByRole("listitem").elements();
      expect(rows).toHaveLength(4);
      for (const row of rows) {
        const box = row.getBoundingClientRect();
        expect(box.height, row.getAttribute("aria-label") ?? "").toBeLessThanOrEqual(60);
        for (const control of row.querySelectorAll("button, a")) {
          const inner = control.getBoundingClientRect();
          expect(inner.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
          expect(inner.right).toBeLessThanOrEqual(box.right + 0.5);
        }
      }
    },
  );

  // S7V-122: a cut summary shows whole on hover or while keyboard focus is in its row; one that
  // fits shows no tooltip.
  it("shows a cut summary whole on keyboard focus, and no tooltip for one that fits", async () => {
    await page.viewport(1440, 900);
    const long = [
      "Split 2 items",
      "Trimmed an item",
      "Added a track",
      "Changed the markers",
      "Changed an item",
    ];
    setReady([
      version(2, { current: true, changes: ["Deleted from the timeline"] }),
      version(1, { changes: long }),
    ]);
    await using screen = await renderTab({}, 539);
    const tooltip = () =>
      window.document.querySelector("[data-slot=tooltip-popup]")?.textContent ?? null;
    const summaries = screen.getByTestId("version-summary").elements();
    expect(summaries[1]!.scrollWidth).toBeGreaterThan(summaries[1]!.clientWidth);
    await userEvent.hover(summaries[1]!);
    await expect.poll(tooltip).toBe(long.join("; "));
    await userEvent.unhover(summaries[1]!);
    await expect.poll(tooltip).toBeNull();
    // From the keyboard: Down from the first row into the second.
    (screen.getByRole("listitem").elements()[0] as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(screen.getByRole("listitem").nth(1)).toHaveFocus();
    await expect.poll(tooltip).toBe(long.join("; "));
    await userEvent.tab();
    await expect.element(screen.getByRole("button", { name: "Preview v1" })).toHaveFocus();
    await expect.poll(tooltip).not.toBeNull();
    // Back in the first row, whose summary fits, nothing shows.
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}{ArrowUp}");
    await expect.element(screen.getByRole("listitem").first()).toHaveFocus();
    await expect.poll(tooltip).toBeNull();
  });

  // S7V-104 AC-9: focus is a ring, chosen (Main) is a fill; the ring has 3:1 contrast against
  // what it sits on, in both themes.
  it.each(["light", "dark"] as const)(
    "tells the focused row from the chosen one, with a 3:1 focus ring (%s)",
    async (theme) => {
      await page.viewport(1440, 900);
      window.document.documentElement.classList.toggle("dark", theme === "dark");
      setReady(LIST);
      try {
        await using screen = await renderTab({}, 539);
        const rows = screen.getByRole("listitem").elements() as HTMLElement[];
        rows[0]!.focus();
        await userEvent.keyboard("{ArrowDown}");
        await expect.element(screen.getByRole("listitem").nth(1)).toHaveFocus();
        const main = getComputedStyle(rows[0]!);
        const focused = getComputedStyle(rows[1]!);
        // Chosen is a fill without a ring; focus is a ring without the fill.
        expect(ringOf(main)).toBeNull();
        const ring = ringOf(focused)!;
        expect(ring).not.toBeNull();
        const panel = getComputedStyle(window.document.body).backgroundColor;
        expect(contrast(main.backgroundColor, [panel])).toBeGreaterThan(1.05);
        expect(focused.backgroundColor).toBe("rgba(0, 0, 0, 0)");
        // The ring holds 3:1 on the panel, and on Main's fill when Main has focus.
        expect(contrast(ring, [panel])).toBeGreaterThanOrEqual(3);
        expect(contrast(ring, [panel, main.backgroundColor])).toBeGreaterThanOrEqual(3);
      } finally {
        window.document.documentElement.classList.remove("dark");
      }
    },
  );

  it("should show the empty state before the first version", async () => {
    setReady([]);
    await using screen = await renderTab();
    await expect.element(screen.getByText("No versions yet.")).toBeVisible();
    await expect
      .element(screen.getByText("Each change you or the assistant makes is saved here."))
      .toBeVisible();
  });

  it("should preview a version by reading it, without changing the edit", async () => {
    setReady(LIST);
    commands.get.mockResolvedValueOnce({ _tag: "Success", value: { version: LIST[1], document } });
    const onPreview = vi.fn();
    await using screen = await renderTab({ onPreview });
    await screen.getByRole("listitem").nth(1).getByRole("button", { name: "Preview v2" }).click();
    await vi.waitFor(() => expect(onPreview).toHaveBeenCalledWith(2, document));
    expect(commands.get).toHaveBeenCalledWith({ environmentId, input: { projectId, n: 2 } });
    expect(commands.restore).not.toHaveBeenCalled();
    expect(commands.tag).not.toHaveBeenCalled();
    expect(commands.other).not.toHaveBeenCalled();
  });

  it("should make a version main on the shown revision and go back to the current edit", async () => {
    setReady(LIST);
    commands.restore.mockResolvedValueOnce({ _tag: "Success", value: {} });
    const onShowCurrent = vi.fn();
    await using screen = await renderTab({ onShowCurrent });
    await screen
      .getByRole("listitem")
      .nth(2)
      .getByRole("button", { name: "Make v1 the main version" })
      .click();
    await vi.waitFor(() => expect(onShowCurrent).toHaveBeenCalled());
    expect(commands.restore).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, n: 1, baseRevision: 4 },
    });
  });

  // UX review: a version that matches the edit makes no new version, and says so.
  it("says when Make main changes nothing", async () => {
    setReady(LIST);
    commands.restore.mockResolvedValueOnce({ _tag: "Success", value: { revision: 4 } });
    using toast = vi.spyOn(toastManager, "add");
    await using screen = await renderTab();
    await screen
      .getByRole("listitem")
      .nth(2)
      .getByRole("button", { name: "Make v1 the main version" })
      .click();
    await vi.waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        type: "info",
        title: "v1 is already the same as the main version",
        description: "Nothing changed.",
      }),
    );
  });

  // S7V-104 AC-2: the new Main version is the newest, so the list goes back to the top.
  it("scrolls back to the top after Make main", async () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      version(12 - index, { current: index === 0 }),
    );
    setReady(many);
    commands.restore.mockResolvedValueOnce({ _tag: "Success", value: {} });
    const container = window.document.createElement("div");
    container.style.height = "130px";
    container.style.width = "420px";
    await using screen = await render(
      <VersionsTab
        projectRef={{ environmentId, projectId }}
        previewing={null}
        onPreview={vi.fn()}
        onShowCurrent={vi.fn()}
      />,
      { container },
    );
    const list = screen.getByRole("list", { name: "Versions" }).element() as HTMLElement;
    list.scrollTop = list.scrollHeight;
    expect(list.scrollTop).toBeGreaterThan(0);
    await screen
      .getByRole("listitem")
      .last()
      .getByRole("button", { name: "Make v1 the main version" })
      .click();
    await vi.waitFor(() => expect(list.scrollTop).toBe(0));
  });

  it("should delete a version after confirming, leaving Main alone", async () => {
    setReady(LIST);
    commands.remove.mockResolvedValueOnce({ _tag: "Success", value: {} });
    await using screen = await renderTab();
    await screen.getByRole("listitem").nth(1).getByRole("button", { name: "Delete v2" }).click();
    await vi.waitFor(() =>
      expect(commands.remove).toHaveBeenCalledWith({ environmentId, input: { projectId, n: 2 } }),
    );
    expect(confirms.request).toHaveBeenCalledWith(
      'Delete v2 "first cut"? Your clips in Media are not touched.',
      { variant: "destructive" },
    );
    expect(commands.restore).not.toHaveBeenCalled();
  });

  it("should name a version, and say so plainly when the name is taken", async () => {
    setReady(LIST);
    commands.tag.mockResolvedValueOnce(
      failure(
        new EditUnavailableError({
          projectId,
          reason: "tag-taken",
          explanation: "v2 already has that name. Pick another name.",
        }),
      ),
    );
    commands.tag.mockResolvedValueOnce({ _tag: "Success", value: LIST[2] });
    await using screen = await renderTab();
    await screen.getByRole("listitem").nth(2).getByRole("button", { name: "Name v1" }).click();
    const input = page.getByLabelText("Version name");
    await expect.element(input).toHaveFocus();
    await userEvent.fill(input, "first cut");
    // Enter submits the name (the dialog's buttons sit below this small test viewport).
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("v2 already has that name. Pick another name.");
    await userEvent.fill(input, "  rough  ");
    // Enter submits the name (the dialog's buttons sit below this small test viewport).
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(page.getByLabelText("Version name").query()).toBeNull());
    expect(commands.tag).toHaveBeenLastCalledWith({
      environmentId,
      input: { projectId, n: 1, tag: "rough" },
    });
  });

  // S7V-101: the form takes the popup's layout, so Save and Cancel sit inside the dialog.
  it.each([
    [1440, 900, "light"],
    [1440, 900, "dark"],
    [1180, 760, "light"],
    [1180, 760, "dark"],
  ] as const)(
    "keeps the Name dialog's Save and Cancel inside it at %ix%i (%s), and Enter saves",
    async (w, h, theme) => {
      await page.viewport(w, h);
      window.document.documentElement.classList.toggle("dark", theme === "dark");
      setReady(LIST);
      commands.tag.mockReset();
      commands.tag.mockResolvedValueOnce({ _tag: "Success", value: LIST[2] });
      try {
        await using screen = await renderTab();
        await screen.getByRole("listitem").nth(2).getByRole("button", { name: "Name v1" }).click();
        const dialog = page.getByRole("dialog", { name: "Name v1" });
        await expect.element(dialog).toBeVisible();
        const inside = (name: string) => {
          const popup = dialog.element().getBoundingClientRect();
          const button = dialog.getByRole("button", { name }).element().getBoundingClientRect();
          return (
            button.top >= popup.top &&
            button.bottom <= popup.bottom + 0.5 &&
            button.left >= popup.left &&
            button.right <= popup.right + 0.5
          );
        };
        await expect.poll(() => inside("Save")).toBe(true);
        expect(inside("Cancel")).toBe(true);
        await userEvent.fill(page.getByLabelText("Version name"), "full edit");
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() =>
          expect(commands.tag).toHaveBeenCalledWith({
            environmentId,
            input: { projectId, n: 1, tag: "full edit" },
          }),
        );
      } finally {
        window.document.documentElement.classList.remove("dark");
      }
    },
  );

  // S7V-101: Rename selects the old name, so typing replaces it; the named row stays in view.
  it("replaces the old name on Rename, and keeps the named version in view", async () => {
    const many = [...LIST, ...[0, -1, -2, -3, -4, -5].map((offset) => version(10 + offset))].map(
      (entry, index) => ({ ...entry, n: 20 - index }),
    );
    const target = { ...many.at(-1)!, tag: "rough" };
    const versions = [...many.slice(0, -1), target];
    setReady(versions);
    commands.tag.mockReset();
    commands.tag.mockResolvedValueOnce({ _tag: "Success", value: { ...target, tag: "final" } });
    const container = window.document.createElement("div");
    container.style.height = "130px";
    container.style.width = "420px";
    await using screen = await render(
      <VersionsTab
        projectRef={{ environmentId, projectId }}
        previewing={null}
        onPreview={vi.fn()}
        onShowCurrent={vi.fn()}
      />,
      { container },
    );
    const row = screen.getByRole("listitem").nth(versions.length - 1);
    const rowElement = row.element();
    // The open dialog hides the page from role queries, so take the list now.
    const list = screen.getByRole("list", { name: "Versions" }).element() as HTMLElement;
    await row.getByRole("button", { name: /^Rename v/u }).click();
    const input = page.getByLabelText("Version name");
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("final");
    await expect.element(input).toHaveValue("final");
    list.scrollTop = 0;
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => {
      const shown = list.getBoundingClientRect();
      const rect = rowElement.getBoundingClientRect();
      expect(rect.top).toBeGreaterThanOrEqual(shown.top - 0.5);
      expect(rect.bottom).toBeLessThanOrEqual(shown.bottom + 0.5);
    });
  });

  it("should clear a name when it is saved empty", async () => {
    setReady(LIST);
    commands.tag.mockResolvedValueOnce({ _tag: "Success", value: version(2) });
    await using screen = await renderTab();
    await screen.getByRole("listitem").nth(1).getByRole("button", { name: "Rename v2" }).click();
    await userEvent.clear(page.getByLabelText("Version name"));
    // Enter submits the name (the dialog's buttons sit below this small test viewport).
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(commands.tag).toHaveBeenLastCalledWith({
        environmentId,
        input: { projectId, n: 2, tag: null },
      }),
    );
  });
});
