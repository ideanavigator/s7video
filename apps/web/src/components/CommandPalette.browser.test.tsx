import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { useCommentCommand } from "../editor/commentCommand";
import { CommandPalette } from "./CommandPalette";

function setup() {
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
}

describe("CommandPalette open intents", () => {
  it("opens New thread in... with focus in the search input, not the Back button", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ open: "new-thread-in" });

    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
  });

  it("opens a search intent with its query in the focused input", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "acme" });

    const input = page.getByPlaceholder("Search commands, projects, and threads...");
    await expect.element(input).toHaveFocus();
    await expect.element(input).toHaveValue("acme");
  });

  // S7V-083: the Editor on screen offers it while its edit can take a comment.
  it("lists Add comment at playhead only while an Editor offers it, and starts the comment", async () => {
    setup();
    const start = vi.fn();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);
    try {
      openCommandPalette({ query: "comment" });
      const input = page.getByPlaceholder("Search commands, projects, and threads...");
      await expect.element(input).toHaveValue("comment");
      expect(page.getByText("Add comment at playhead").query()).toBeNull();

      useCommentCommand.setState({ start });
      await page.getByText("Add comment at playhead").click();
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      useCommentCommand.setState({ start: null });
    }
  });
});
