// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../../test/render";

import "../../../index.css";

import { TimelineToolbar } from "./TimelineToolbar";

const tooltip = () =>
  window.document.querySelector("[data-slot=tooltip-popup]")?.textContent ?? null;

describe("TimelineToolbar", () => {
  // S7V-104 AC-4 and AC-8: icon buttons whose tooltips say what they do and which key does it.
  it("shows icons that say what they do, with their keys, at 28 px or more", async () => {
    const onDelete = vi.fn();
    await using screen = await render(
      <TimelineToolbar
        hasSelection={false}
        canUndo
        canRedo={false}
        onSplit={vi.fn()}
        onDelete={onDelete}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Timeline editing" });
    expect(toolbar.element().textContent).toBe("");
    expect(toolbar.element().textContent).not.toMatch(/ripple/iu);
    for (const [name, words] of [
      ["Split at the playhead", "Split at the playhead (S)"],
      ["Delete, leave a gap", "Delete, leave a gap (⌫)"],
      ["Delete and close the gap", "Delete and close the gap (⇧⌫)"],
      ["Undo", "Undo (⌘Z)"],
      ["Redo", "Redo (⇧⌘Z)"],
    ] as const) {
      const button = toolbar.getByRole("button", { name, exact: true });
      const box = button.element().getBoundingClientRect();
      expect(box.width, name).toBeGreaterThanOrEqual(28);
      expect(box.height, name).toBeGreaterThanOrEqual(28);
      expect(button.element().querySelector("svg"), name).not.toBeNull();
      // A button that can't act now still says what it would do.
      await userEvent.hover(button);
      await expect.poll(tooltip).toBe(words);
      await userEvent.unhover(button);
      await expect.poll(tooltip).toBeNull();
    }
    // With nothing chosen, Delete does nothing, by mouse or keyboard.
    const remove = toolbar.getByRole("button", { name: "Delete, leave a gap" });
    await expect.element(remove).toHaveAttribute("aria-disabled", "true");
    (remove.element() as HTMLElement).click();
    (remove.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(onDelete).not.toHaveBeenCalled();
  });

  // S7V-104 AC-7: the toolbar is one Tab stop; the arrows move between its buttons.
  it("is one Tab stop, with the arrows between its buttons", async () => {
    await using screen = await render(
      <TimelineToolbar
        hasSelection
        canUndo
        canRedo
        onSplit={vi.fn()}
        onDelete={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Timeline editing" });
    const stops = [...toolbar.element().querySelectorAll("button")].filter(
      (button) => button.tabIndex === 0,
    );
    expect(stops.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Split at the playhead",
    ]);
    const button = (name: string) => toolbar.getByRole("button", { name, exact: true });
    (button("Split at the playhead").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(button("Delete, leave a gap")).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect.element(button("Redo")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(button("Split at the playhead")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(button("Redo")).toHaveFocus();
    // The last one focused is the toolbar's Tab stop.
    await expect.element(button("Redo")).toHaveAttribute("tabindex", "0");
    await expect.element(button("Split at the playhead")).toHaveAttribute("tabindex", "-1");
  });
});
