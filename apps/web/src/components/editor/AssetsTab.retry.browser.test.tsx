// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-106: a file the engine was too busy to add stays in Media as "Couldn't add <name> just now."
 * with Try again; a file that really can't be read still says so, and is not kept.
 */
import { EnvironmentId, MediaLibraryError, ProjectId } from "@t3tools/contracts";
import { Cause } from "effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";

import { act, render } from "../../../test/render";
import { AssetsTab } from "./AssetsTab";

const commands = vi.hoisted(() => ({ plan: vi.fn(), importMedia: vi.fn() }));
const toasts = vi.hoisted(() => ({ add: vi.fn() }));

vi.mock(import("../ui/toast"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, toastManager: { ...actual.toastManager, add: toasts.add } };
});
vi.mock(import("../../state/media"), () => ({
  useMediaLibrary: () => ({
    _tag: "ready",
    snapshot: {
      projectId: ProjectId.make("project-1"),
      fps: { num: 30, den: 1 },
      items: [],
      importing: [],
    },
  }),
  mediaEnvironment: {
    plan: { label: "plan" },
    importMedia: { label: "import" },
    relink: { label: "relink" },
    readEdit: { label: "read-edit" },
    applyEdit: { label: "apply-edit" },
  } as never,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: { label: string }) =>
    command.label === "plan"
      ? commands.plan
      : command.label === "import"
        ? commands.importMedia
        : vi.fn()) as never,
}));

const projectRef = {
  environmentId: EnvironmentId.make("env-1"),
  projectId: ProjectId.make("project-1"),
};
const sized = () => {
  const container = document.createElement("div");
  container.style.cssText = "height: 480px; width: 420px;";
  return container;
};
const failure = (reason: "busy" | "unreadable", explanation: string) => ({
  _tag: "Failure",
  cause: Cause.fail(new MediaLibraryError({ reason, explanation })),
});

/** Drops `name` on Media and confirms the import dialog. */
const addFile = async (name: string) => {
  const transfer = new DataTransfer();
  transfer.items.add(new File(["x"], name, { type: "audio/wav" }));
  const empty = page.getByText("No clips yet.").query();
  const target = empty ?? page.getByRole("list", { name: "Project media" }).element();
  await act(() => {
    target.dispatchEvent(
      new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
    target.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
    );
  });
  const add = await page.getByRole("button", { name: "Add", exact: true }).findElement();
  await act(() => (add as HTMLButtonElement).click());
};

/** A desktop app for the test: dropped files have paths, and the import plan says copy. */
const desktop = () => {
  const before = window.desktopBridge;
  window.desktopBridge = {
    getPathForFile: (file: File) => `/Users/me/Music/${file.name}`,
  } as unknown as NonNullable<typeof window.desktopBridge>;
  commands.plan.mockReset();
  commands.plan.mockResolvedValue({
    _tag: "Success",
    value: { suggestedMode: "copy", totalBytes: 1_000_000, freeBytes: 900e9 },
  });
  commands.importMedia.mockReset();
  toasts.add.mockReset();
  return {
    [Symbol.dispose]: () => {
      if (before === undefined) delete window.desktopBridge;
      else window.desktopBridge = before;
    },
  };
};

describe("AssetsTab: a busy engine is not a bad file (S7V-106)", () => {
  it("keeps a busy file with Try again, which adds it, and Dismiss, which lets it go", async () => {
    using _desktop = desktop();
    commands.importMedia
      .mockResolvedValueOnce(failure("busy", "Couldn't add Music bed.wav just now."))
      .mockResolvedValueOnce({ _tag: "Success", value: {} })
      .mockResolvedValueOnce(failure("busy", "Couldn't add whoosh.wav just now."));
    await using _screen = await render(<AssetsTab projectRef={projectRef} />, {
      container: sized(),
      router: false,
    });
    await addFile("Music bed.wav");
    const row = page
      .getByRole("status")
      .filter({ hasText: "Couldn’t add Music bed.wav just now." });
    await expect.element(row).toBeVisible();
    expect(toasts.add).toHaveBeenCalledWith({
      type: "warning",
      title: "Couldn't add Music bed.wav just now.",
      description: "Try again from Media.",
    });
    await page.screenshot({ path: "../../../../../test-results/S7V-106/media-could-not-add.png" });
    await userEvent.click(page.getByRole("button", { name: "Try adding Music bed.wav again" }));
    expect(commands.importMedia).toHaveBeenLastCalledWith({
      environmentId: projectRef.environmentId,
      input: {
        projectId: projectRef.projectId,
        sourcePath: "/Users/me/Music/Music bed.wav",
        mode: "copy",
      },
    });
    await expect.element(row).not.toBeInTheDocument();

    await addFile("whoosh.wav");
    const whoosh = page.getByRole("status").filter({ hasText: "whoosh.wav" });
    await expect.element(whoosh).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Dismiss whoosh.wav" }));
    await expect.element(whoosh).not.toBeInTheDocument();
    expect(commands.importMedia).toHaveBeenCalledTimes(3);
  });

  it("still says an unreadable file can't be read, and keeps no row for it", async () => {
    using _desktop = desktop();
    const unreadable = "s7video could not read this file as video or audio.";
    commands.importMedia.mockResolvedValueOnce(failure("unreadable", unreadable));
    await using _screen = await render(<AssetsTab projectRef={projectRef} />, {
      container: sized(),
      router: false,
    });
    await addFile("notes.mp4");
    await vi.waitFor(() =>
      expect(toasts.add).toHaveBeenCalledWith({
        type: "error",
        title: "Couldn't add notes.mp4",
        description: unreadable,
      }),
    );
    expect(page.getByRole("button", { name: "Try adding notes.mp4 again" }).query()).toBeNull();
  });
});
