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

const notes = vi.hoisted(() => ({
  saved: "",
  truncated: false,
  writes: [] as Array<{ readonly relativePath: string; readonly contents: string }>,
}));
vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (
    _registry: unknown,
    _command: unknown,
    request: { readonly input: { readonly relativePath: string; readonly contents: string } },
  ) => {
    notes.writes.push(request.input);
    notes.saved = request.input.contents;
    return AsyncResult.success(undefined);
  }) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
}));
vi.mock(import("./files/projectFilesQueryState"), async (original) => ({
  ...(await original()),
  useProjectFileQuery: (() => ({
    data: { contents: notes.saved, truncated: notes.truncated },
    isPending: false,
  })) as never,
  setProjectFileQueryData: () => {},
  confirmProjectFileQueryData: () => true,
  getUnsavedProjectFileQueryData: () => null,
}));

import "~/index.css";
import { render } from "../../test/render";
import {
  ProviderStatusBanner,
  VIDEO_PROJECT_ASSISTANT_UNAVAILABLE,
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
});

const environmentId = EnvironmentId.make("notes-browser");

describe("Notes (S7V-102)", () => {
  it("should save to the notes file and show the same words after a reload", async () => {
    notes.saved = "";
    notes.truncated = false;
    notes.writes = [];
    const first = await render(<NotesPanel environmentId={environmentId} cwd="/videos/pinball" />, {
      router: false,
    });
    const box = page.getByRole("textbox", { name: "Notes" });
    await expect.element(box).toHaveAttribute("placeholder", NOTES_PLACEHOLDER);
    await box.fill("Use the second take of the intro.");
    // Closing the panel writes what is pending, as closing a file does.
    await first.unmount();
    expect(notes.writes.at(-1)).toEqual({
      cwd: "/videos/pinball",
      relativePath: NOTES_FILE,
      contents: "Use the second take of the intro.",
    });

    await using _second = await render(
      <NotesPanel environmentId={environmentId} cwd="/videos/pinball" />,
      { router: false },
    );
    await expect
      .element(page.getByRole("textbox", { name: "Notes" }))
      .toHaveValue("Use the second take of the intro.");
  });

  it("should not change notes too long to load whole", async () => {
    notes.saved = "The start of very long notes";
    notes.truncated = true;
    notes.writes = [];
    await using screen = await render(
      <NotesPanel environmentId={environmentId} cwd="/videos/pinball" />,
      { router: false },
    );
    await expect
      .element(screen.getByRole("textbox", { name: "Notes" }))
      .toHaveAttribute("readonly");
    await expect.element(screen.getByText(/too long to change here/)).toBeVisible();
    expect(notes.writes).toEqual([]);
  });
});
