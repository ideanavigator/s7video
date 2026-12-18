// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-102: a video project's panels lead with Editor and Notes, fold the coding tools under
 * "More tools" with their keys still working, say a provider problem in one plain line, and keep
 * notes in the project's notes file.
 */
import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ServerProvider } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

/** The notes file on disk, and what the app's file query holds (null: the file is missing). */
const notes = vi.hoisted(() => ({
  disk: "",
  cache: null as string | null,
  truncated: false,
  readError: null as { readonly failure: string } | null,
  canWrite: true,
  writes: [] as Array<{ readonly relativePath: string; readonly contents: string }>,
}));
const resetNotes = (cache: string | null) => {
  notes.disk = cache ?? "";
  notes.cache = cache;
  notes.truncated = false;
  notes.readError = null;
  notes.canWrite = true;
  notes.writes = [];
};
vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (
    _registry: unknown,
    _command: unknown,
    request: { readonly input: { readonly relativePath: string; readonly contents: string } },
  ) => {
    notes.writes.push(request.input);
    notes.disk = request.input.contents;
    return AsyncResult.success(undefined);
  }) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => notes.canWrite,
}));
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: (() => ({ canReadFiles: true, isPending: false, error: null })) as never,
}));
vi.mock(import("./files/projectFilesQueryState"), async (original) => ({
  ...(await original()),
  useProjectFileQuery: (() => ({
    data: notes.cache === null ? null : { contents: notes.cache, truncated: notes.truncated },
    isPending: false,
    readError: notes.readError,
    error: notes.readError === null ? null : "The file could not be read.",
  })) as never,
  setProjectFileQueryData: ((
    _environmentId: unknown,
    _cwd: unknown,
    _path: unknown,
    contents: string,
  ) => {
    notes.cache = contents;
  }) as never,
  confirmProjectFileQueryData: () => true,
  getUnsavedProjectFileQueryData: () => null,
}));

import "~/index.css";
import { render } from "../../test/render";
import {
  ProviderStatusBanner,
  VIDEO_PROJECT_ASSISTANT_UNAVAILABLE,
  videoProjectProviderLine,
} from "./chat/ProviderStatusBanner";
import NotesPanel, { NOTES_FILE, NOTES_PLACEHOLDER } from "./notes/NotesPanel";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";

const none = () => {};

const emptyPanel = (videoProject: boolean, added: string[]): RightPanelTabsProps => ({
  mode: "inline",
  keybindings: [],
  getShortcutContext: () => ({
    terminalFocus: false,
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    isWeb: true,
    isDesktop: false,
    modelPickerOpen: false,
    rightPanelOpen: true,
  }),
  surfaces: [],
  environmentId: null,
  activeSurfaceId: null,
  pendingSurfaceIds: new Set(),
  previewSessions: {},
  desktopByTabId: {},
  terminalLabelsById: new Map(),
  onActivate: none,
  onCloseSurface: none,
  onCloseOtherSurfaces: none,
  onCloseSurfacesToRight: none,
  onCloseAllSurfaces: none,
  onCopyFilePath: none,
  onAddBrowser: none,
  onAddBrowserInProfile: none,
  onAddTerminal: () => added.push("terminal"),
  onAddDiff: none,
  onAddFiles: () => added.push("files"),
  onAddPullRequest: none,
  onAddPullRequests: none,
  onAddDevice: none,
  onAddEditor: () => added.push("editor"),
  ...(videoProject ? { onAddNotes: () => added.push("notes") } : {}),
  videoProject,
  browserAvailable: false,
  terminalAvailable: true,
  diffAvailable: false,
  filesAvailable: true,
  pullRequestAvailable: false,
  pullRequestsAvailable: false,
  deviceAvailable: false,
  children: null,
});

const renderEmptyPanel = (videoProject: boolean, added: string[]) =>
  render(
    <div className="flex h-screen w-[560px] flex-col">
      <RightPanelTabs {...emptyPanel(videoProject, added)} />
    </div>,
    { router: false },
  );

const surfaceButton = (label: string) =>
  page.getByRole("button", { name: new RegExp(`^${label}`) });

describe("a video project's panel (S7V-102)", () => {
  it("should lead with Editor and Notes and fold the coding tools under More tools", async () => {
    await page.viewport(1280, 800);
    const added: string[] = [];
    await using _screen = await renderEmptyPanel(true, added);
    await expect.element(page.getByRole("heading", { name: "Open in this panel" })).toBeVisible();
    await expect.element(surfaceButton("Editor")).toBeVisible();
    await expect.element(surfaceButton("Notes")).toBeVisible();
    expect(surfaceButton("Terminal").query()).toBeNull();
    expect(surfaceButton("Files").query()).toBeNull();

    const moreTools = page.getByRole("button", { name: "More tools" });
    await expect.element(moreTools).toHaveAttribute("aria-expanded", "false");
    await moreTools.click();
    await expect.element(moreTools).toHaveAttribute("aria-expanded", "true");
    await surfaceButton("Terminal").click();
    await surfaceButton("Notes").click();
    expect(added).toEqual(["terminal", "notes"]);
  });

  it("should still open a folded tool from its key", async () => {
    await page.viewport(1280, 800);
    const added: string[] = [];
    await using _screen = await renderEmptyPanel(true, added);
    await expect.element(surfaceButton("Notes")).toBeVisible();
    await userEvent.keyboard("t");
    await userEvent.keyboard("n");
    expect(added).toEqual(["terminal", "notes"]);
  });

  it("should keep a code project's panel as it was", async () => {
    await page.viewport(1280, 800);
    const added: string[] = [];
    await using _screen = await renderEmptyPanel(false, added);
    await expect.element(surfaceButton("Terminal")).toBeVisible();
    await expect.element(surfaceButton("Files")).toBeVisible();
    expect(surfaceButton("Notes").query()).toBeNull();
    expect(page.getByRole("button", { name: "More tools" }).query()).toBeNull();
  });
});

const unauthenticated: ServerProvider = {
  instanceId: ProviderInstanceId.make("claude"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "error",
  auth: { status: "unauthenticated" },
  message: "Run `claude auth login` to authenticate.",
  checkedAt: "2026-12-18T00:00:00Z",
  models: [],
  skills: [],
  slashCommands: [],
};

describe("a provider problem in a video project (S7V-102)", () => {
  it("should say it in one plain line with a way to Settings", async () => {
    const opened: string[] = [];
    await using screen = await render(
      <ProviderStatusBanner
        status={unauthenticated}
        videoProject
        onDismiss={none}
        onOpenProviderSetup={(instanceId) => opened.push(instanceId)}
      />,
      { router: false },
    );
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(VIDEO_PROJECT_ASSISTANT_UNAVAILABLE);
    expect(document.body.textContent).not.toContain("claude auth login");
    expect(document.body.textContent).not.toContain("unauthenticated");
    await screen.getByRole("button", { name: "Open Settings" }).click();
    expect(opened).toEqual(["claude"]);
  });

  it("should keep the provider's own words in a code project", async () => {
    await using screen = await render(
      <ProviderStatusBanner status={unauthenticated} onDismiss={none} />,
      { router: false },
    );
    await expect.element(screen.getByRole("alert")).toBeVisible();
    expect(document.body.textContent).toContain("claude auth login");
  });

  it("should say the assistant may not work, not that it's down, when it still runs", async () => {
    const limited: ServerProvider = {
      ...unauthenticated,
      status: "warning",
      auth: { status: "authenticated" },
      message: "Rate limits are lower than usual.",
    };
    expect(videoProjectProviderLine(unauthenticated)).toBe(VIDEO_PROJECT_ASSISTANT_UNAVAILABLE);
    expect(videoProjectProviderLine({ ...limited, installed: false })).toBe(
      VIDEO_PROJECT_ASSISTANT_UNAVAILABLE,
    );
    await using screen = await render(
      <ProviderStatusBanner status={limited} videoProject onDismiss={none} />,
      { router: false },
    );
    await expect.element(screen.getByText(/may not work as expected/)).toBeVisible();
    expect(document.body.textContent).not.toContain("isn't available");
    expect(document.body.textContent).not.toContain("Rate limits");
  });
});

const environmentId = EnvironmentId.make("notes-browser");

const notesPanel = () => <NotesPanel environmentId={environmentId} cwd="/videos/pinball" />;
const notesBox = () => page.getByRole("textbox", { name: "Notes" });

describe("Notes (S7V-102)", () => {
  it("should save to the notes file and show the same words after a reload", async () => {
    resetNotes("Pinball Stats\n");
    const first = await render(notesPanel(), { router: false });
    await expect.element(notesBox()).toHaveValue("Pinball Stats\n");
    await notesBox().fill("Pinball Stats\nUse the second take of the intro.");
    // Closing the panel writes what is pending, as closing a file does.
    await first.unmount();
    expect(notes.writes.at(-1)).toEqual({
      cwd: "/videos/pinball",
      relativePath: NOTES_FILE,
      contents: "Pinball Stats\nUse the second take of the intro.",
    });

    notes.cache = notes.disk;
    await using _second = await render(notesPanel(), { router: false });
    await expect
      .element(notesBox())
      .toHaveValue("Pinball Stats\nUse the second take of the intro.");
  });

  it("should show a change made elsewhere and never save the old text over it", async () => {
    resetNotes("Draft");
    await using screen = await render(notesPanel(), { router: false });
    await notesBox().fill("Draft, mine");
    // The assistant (or Files) rewrites the notes while the panel is open.
    notes.cache = "From the assistant";
    await screen.rerender(notesPanel());
    await expect.element(notesBox()).toHaveValue("From the assistant");
    await notesBox().fill("From the assistant, then mine");
    await screen.unmount();
    expect(notes.disk).toBe("From the assistant, then mine");
  });

  it("should start empty with a hint when the project has no notes file", async () => {
    resetNotes(null);
    await using screen = await render(notesPanel(), { router: false });
    await expect.element(notesBox()).toHaveAttribute("placeholder", NOTES_PLACEHOLDER);
    await expect.element(notesBox()).not.toHaveAttribute("readonly");
    await expect.element(screen.getByText(/Notes save as you type/)).toBeVisible();
  });

  it("should not let notes be changed when they can't be loaded whole or saved", async () => {
    const cases = [
      { set: () => (notes.truncated = true), line: /too long to change here/ },
      { set: () => (notes.readError = { failure: "io_error" }), line: /can't be opened right now/ },
      { set: () => (notes.canWrite = false), line: /this connection can't change them/ },
    ];
    for (const { set, line } of cases) {
      resetNotes("The start of the notes");
      set();
      if (notes.readError !== null) notes.cache = null;
      await using screen = await render(notesPanel(), { router: false });
      await expect.element(notesBox()).toHaveAttribute("readonly");
      await expect.element(screen.getByText(line)).toBeVisible();
    }
    expect(notes.writes).toEqual([]);
  });
});
