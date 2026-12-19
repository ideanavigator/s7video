// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import {
  EditConflict,
  EngineJobId,
  type EngineJob,
  EnvironmentId,
  ExportStartError,
  type MediaAsset,
  ProjectId,
  type TranscribeModelsStatus,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { type ReactNode, useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";

import {
  type MediaTranscriptState,
  type ProjectEditState,
  type ProjectExport,
  type ProjectVersionsState,
  selectPlayerSource,
  subscribePlayerSeek,
  useEditPlayerStore,
  useSpeechModelRequests,
} from "../../editor/editStore";
import type { MediaLibraryState } from "../../state/media";

const state = vi.hoisted(() => ({
  edit: { _tag: "loading" } as ProjectEditState,
  library: { _tag: "loading" } as MediaLibraryState,
  /** What the Media tab's own subscription reads, when it lags the Editor's (S7V-152 R8). */
  mediaTabLibrary: null as MediaLibraryState | null,
  mediaTabListeners: new Set<() => void>(),
  export: { job: null, status: null } as ProjectExport,
  urlRevisions: [] as Array<string | null | undefined>,
  urlVariants: [] as Array<string | undefined>,
  transcriptMedia: [] as Array<string | null>,
  transcript: { _tag: "loading" } as MediaTranscriptState,
  versions: { _tag: "loading" } as ProjectVersionsState,
  speech: null as TranscribeModelsStatus | null,
  /** The export's file on the server (S7V-101). */
  exportFile: {
    size: 68_000_000 as number | "missing" | null,
    check: "present" as "present" | "missing" | "unknown",
    canReveal: true,
  },
}));

/** The export as the jobs stream would deliver it: setting it re-renders its readers. */
const exportStore = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: ProjectExport) => {
      state.export = next;
      for (const listener of listeners) listener();
    },
  };
});

const commands = vi.hoisted(() => ({
  start: vi.fn(),
  cancel: vi.fn(async () => ({ _tag: "Success", value: { applied: true } })),
  historyClean: vi.fn(),
  historyDismiss: vi.fn(),
  apply: vi.fn(),
  undo: vi.fn(),
  redo: vi.fn(),
  plan: vi.fn(),
  interchange: vi.fn(),
  openInEditor: vi.fn(async () => ({ _tag: "Success", value: undefined })),
}));
const toasts = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));

vi.mock(import("../ui/toast"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    toastManager: { ...actual.toastManager, add: toasts.add, close: toasts.close },
  };
});

vi.mock(import("../../editor/editStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectEdit: () => state.edit,
  useProjectExport: () => useSyncExternalStore(exportStore.subscribe, () => state.export),
  useMediaTranscript: (_ref: unknown, mediaId: string | null) => {
    state.transcriptMedia.push(mediaId);
    return state.transcript;
  },
  useTranscriptionJobs: () => ({ transcribe: null, download: null }),
  // The Versions tab (S7V-069) has its own tests; here it stays loading but for screenshots.
  useProjectVersions: () => state.versions,
  // The caption overlay (S7V-075) has its own tests.
  useCaptionStills: () => ({ _tag: "none" }),
  useSpeechModelStatus: () => state.speech,
}));
vi.mock(import("../../editor/exportFiles"), async (importOriginal) => ({
  ...(await importOriginal()),
  useWorkspaceRoot: () => WORKSPACE_ROOT,
  useCanRevealFiles: () => state.exportFile.canReveal,
  useExportFileSize: (_environmentId: unknown, path: string | null) =>
    path === null ? null : state.exportFile.size,
  useExportFileCheck: () => async () => state.exportFile.check,
}));
vi.mock(import("../../state/media"), async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.mediaTabListeners.add(listener);
    return () => void state.mediaTabListeners.delete(listener);
  };
  return {
    // The Media tab subscribes on its own, so it can still be loading after the Editor has the
    // library; its caller is told apart by the stack, and follows `mediaTabLibrary`.
    useMediaLibrary: () => {
      if (!new Error().stack?.includes("AssetsTab.tsx")) return state.library;
      return useSyncExternalStore(subscribe, () => state.mediaTabLibrary) ?? state.library;
    },
    mediaEnvironment: { plan: { label: "environment-data:media:import-plan" } } as never,
  };
});
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: { label: string } | undefined) =>
    command?.label.endsWith("export:start")
      ? commands.start
      : command?.label.endsWith("export:interchange")
        ? commands.interchange
        : command?.label.endsWith("engine:cancel")
          ? commands.cancel
          : command?.label.endsWith("edit:history-clean")
            ? commands.historyClean
            : command?.label.endsWith("edit:history-dismiss")
              ? commands.historyDismiss
              : command?.label.endsWith("edit:apply")
                ? commands.apply
                : command?.label.endsWith("edit:undo")
                  ? commands.undo
                  : command?.label.endsWith("edit:redo")
                    ? commands.redo
                    : command?.label.endsWith("media:import-plan")
                      ? commands.plan
                      : command?.label.endsWith("shell:open-in-editor")
                        ? commands.openInEditor
                        : vi.fn()) as never,
}));
vi.mock(import("../../assets/assetUrls"), () => ({
  useAssetUrlState: ((
    _environmentId: unknown,
    resource: { readonly variant?: string } | null,
    revision?: string | null,
  ) => {
    // Only the player's source counts: Assets thumbnails render on their own schedule.
    if (resource !== null && resource.variant !== "thumbnail") {
      state.urlRevisions.push(revision);
      state.urlVariants.push(resource.variant);
    }
    return { _tag: "Success", url: "" };
  }) as never,
  // The timeline's waveforms and filmstrips (S7V-035) mint part URLs; none are served here. An
  // export's file gets one, for Play and Open (S7V-101).
  useAssetUrlMinter: (() => async (resource: { readonly _tag: string; readonly path?: string }) =>
    resource._tag === "draft-workspace-file" ? `about:blank#${resource.path}` : null) as never,
}));
const WORKSPACE_ROOT = vi.hoisted(() => "/Users/me/Movies/Charger reel");

import "../../index.css";

import { shouldTypeToFocusComposer } from "../chat/composerFocusRedirect";
import { BROWSER_ADD_MEDIA_HINT } from "./addMediaHint";
import EditorPanel, {
  CHANGED_ELSEWHERE_NOTICE,
  DROP_OVERLAY_TEXT,
  PLAYER_SHARE,
} from "./EditorPanel";
import { EXPORT_GONE, latestEditorsFilesStorageKey, latestExportStorageKey } from "./ExportResult";
import { requestEditorMedia, useEditorMediaRequestStore } from "./editorMediaRequest";
import { createWorkspaceFocusController } from "../../lib/workspaceFocus";
const SPEECH_MODEL_PROMPT = /^Captions and cutting pauses need the speech model/u;

const FPS = { num: 30, den: 1 };
const projectId = ProjectId.make("project-1");

const asset = (id: string, overrides: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  kind: "video",
  label: `${id}.mov`,
  storage: "reference",
  location: `/Users/me/Movies/${id}.mov`,
  state: "ready",
  sizeBytes: 1_000,
  durationFrames: 300,
  fps: FPS,
  hasVideo: true,
  hasAudio: true,
  hasThumbnail: false,
  proxy: { status: "none" },
  ...overrides,
});

const setMediaTabLibrary = (library: MediaLibraryState | null) => {
  state.mediaTabLibrary = library;
  for (const listener of state.mediaTabListeners) listener();
};

const setState = (items: ReadonlyArray<MediaAsset>, cut: boolean) => {
  state.library = { _tag: "ready", snapshot: { projectId, fps: FPS, items, importing: [] } };
  state.edit = {
    _tag: "ready",
    snapshot: {
      revision: 1,
      canUndo: false,
      canRedo: false,
      document: {
        version: 1,
        fps: FPS,
        canvas: { width: 1920, height: 1080 },
        media: [],
        tracks: cut
          ? [
              {
                kind: "video",
                id: "v1",
                items: [{ id: "a", media: "clip-0", start: 0, duration: 30, in: 10 }],
              },
            ]
          : [],
        markers: [],
        metadata: {},
      },
    },
  };
};

const sized = (height = 760) => {
  const container = document.createElement("div");
  container.style.height = `${height}px`;
  container.style.width = "420px";
  return container;
};

const panel = () => (
  <EditorPanel environmentId={EnvironmentId.make("env-1")} projectId={projectId} />
);

const renderPanel = (height?: number) =>
  render(panel(), { container: sized(height), router: false });
/** The player keeps 45% of the panel (S7V-101), so a list that must scroll gets a tall one. */
const TALL_PX = 1200;

const videoOf = async (screen: Awaited<ReturnType<typeof renderPanel>>) =>
  (await screen.getByLabelText("clip-0.mov", { exact: true }).findElement()) as HTMLVideoElement;

/** The Media tab's scrolling list; needs enough clips to overflow. */
const assetsScroller = () =>
  [...document.getElementById("editor-tabpanel-media")!.querySelectorAll<HTMLElement>("*")].find(
    (element) =>
      element.scrollHeight > element.clientHeight + 100 &&
      ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
  )!;

const PROXY_READY = { proxy: { status: "ready" } } as const;
/** The chevron's choice (S7V-122): the timeline's tracks over more rows of a list. */
const SHOW_TRACKS_KEY = "editor-timeline-tracks:v1";

const exportJob = (overrides: Partial<EngineJob> = {}): EngineJob => ({
  id: EngineJobId.make("job-1"),
  kind: "export",
  progress: 0.4,
  stage: "render",
  state: "running",
  projectId,
  ...overrides,
});

describe("EditorPanel", () => {
  it("should handle an empty edit: invites a drop and runs no player", async () => {
    setState([], false);
    window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
    try {
      await using screen = await renderPanel();
      await expect
        .element(screen.getByText("Drop a video here or into the chat.").first())
        .toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Add media" }).first()).toBeEnabled();
      expect(screen.getByText(BROWSER_ADD_MEDIA_HINT).query()).toBeNull();
      expect(document.querySelector("video")).toBeNull();
    } finally {
      delete window.desktopBridge;
    }
  });

  describe("a clip Search opened (S7V-152)", () => {
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    const clips = () => Array.from({ length: 12 }, (_, index) => asset(`clip-${index}`));
    const focusedMediaId = () =>
      document.activeElement?.closest("[data-media-id]")?.getAttribute("data-media-id");
    const playerSource = () =>
      selectPlayerSource(useEditPlayerStore.getState().sourceByProjectKey, projectKey);
    /** Puts the player store back after the test, as the tests below expect the edit playing. */
    const keepPlayerStore = (): Disposable => {
      const saved = useEditPlayerStore.getState();
      return {
        [Symbol.dispose]: () => {
          useEditPlayerStore.setState(saved, true);
          useEditorMediaRequestStore.setState({ request: null });
        },
      };
    };

    it("shows it when the Editor opens: Media tab, its row focused, the clip in the player", async () => {
      using _player = keepPlayerStore();
      setState(clips(), true);
      // Search asks once it has opened the chat, so the Editor may mount after the request.
      requestEditorMedia({ projectKey, mediaId: "clip-11" });
      await using screen = await renderPanel(TALL_PX);
      await expect
        .element(screen.getByRole("tab", { name: "Media" }))
        .toHaveAttribute("aria-selected", "true");
      await expect.poll(focusedMediaId).toBe("clip-11");
      expect(playerSource()).toEqual({ kind: "clip", mediaId: "clip-11" });
      await expect.element(screen.getByLabelText("clip-11.mov", { exact: true })).toBeVisible();
      expect(useEditorMediaRequestStore.getState().request).toBeNull();
    });

    // In the app, Search opens the Editor as a user action, so the workspace also asks to focus
    // the panel. On a chat's first open the Editor mounts while its panel is still settling and
    // is mounted again, with the speech-model notice up; the clip's row must still end with focus.
    it("keeps focus on its row the first time a chat's Editor opens for it", async () => {
      using _player = keepPlayerStore();
      setState(clips(), true);
      state.speech = {
        profiles: {
          default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
          light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
        },
        recommended: "default",
        consent: "unasked",
        loadedProfile: null,
      } as TranscribeModelsStatus;
      // Since S7V-105 the notice shows once something needs the model.
      useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
      const workspace = createWorkspaceFocusController(document);
      try {
        const area = sized(TALL_PX);
        Object.assign(area.dataset, { workspaceArea: "panel", workspaceOrder: "4" });
        workspace.request({ area: "panel" });
        requestEditorMedia({ projectKey, mediaId: "clip-11" });
        // The first Editor has no room to draw rows yet, and is replaced before it does.
        area.style.display = "none";
        const first = await render(panel(), { container: area, router: false });
        await expect.poll(playerSource).toEqual({ kind: "clip", mediaId: "clip-11" });
        await first.unmount();
        area.style.display = "";
        await using screen = await render(panel(), { container: area, router: false });
        // The panel's first control, where the workspace's own request would leave the keys.
        await expect
          .element(screen.getByRole("button", { name: /^Download the speech model/ }))
          .toBeVisible();
        await expect
          .element(screen.getByRole("tab", { name: "Media" }))
          .toHaveAttribute("aria-selected", "true");
        await expect.poll(focusedMediaId).toBe("clip-11");
        expect(useEditorMediaRequestStore.getState().request).toBeNull();
      } finally {
        workspace.dispose();
        state.speech = null;
        useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
      }
    });

    it("shows it in an Editor that is already open", async () => {
      using _player = keepPlayerStore();
      setState(clips(), true);
      await using screen = await renderPanel(TALL_PX);
      await expect
        .element(screen.getByRole("tab", { name: "Versions" }))
        .toHaveAttribute("aria-selected", "true");
      act(() => requestEditorMedia({ projectKey, mediaId: "clip-3" }));
      await expect
        .element(screen.getByRole("tab", { name: "Media" }))
        .toHaveAttribute("aria-selected", "true");
      await expect.poll(focusedMediaId).toBe("clip-3");
      expect(playerSource()).toEqual({ kind: "clip", mediaId: "clip-3" });
    });

    it("drops the request on a key or click made while Media is still loading", async () => {
      using _player = keepPlayerStore();
      for (const input of ["keydown", "pointerdown"] as const) {
        setState(clips(), true);
        state.library = { _tag: "loading" };
        const field = document.createElement("input");
        document.body.append(field);
        try {
          field.focus();
          requestEditorMedia({ projectKey, mediaId: "clip-11" });
          await using screen = await renderPanel(TALL_PX);
          // The user goes on before the project's media arrives.
          field.dispatchEvent(
            input === "keydown"
              ? new KeyboardEvent("keydown", { key: "a", bubbles: true })
              : new PointerEvent("pointerdown", { bubbles: true }),
          );
          expect(useEditorMediaRequestStore.getState().request).toBeNull();
          setState(clips(), true);
          await screen.rerender(panel());
          await expect
            .element(screen.getByRole("tab", { name: "Versions" }))
            .toHaveAttribute("aria-selected", "true");
          expect(document.activeElement).toBe(field);
        } finally {
          field.remove();
        }
      }
    });

    it.each([
      { input: "keydown", what: "key" },
      { input: "pointerdown", what: "click" },
    ] as const)(
      "leaves focus where a $what made before the Media list drew put it",
      async ({ input }) => {
        using _player = keepPlayerStore();
        using _timers = fakeTimers();
        setState(clips(), true);
        // The Editor has the project's media; the Media tab's list is still loading.
        setMediaTabLibrary({ _tag: "loading" });
        const field = document.createElement("input");
        document.body.append(field);
        try {
          field.focus();
          requestEditorMedia({ projectKey, mediaId: "clip-5" });
          await using screen = await renderPanel(TALL_PX);
          await expect
            .element(screen.getByRole("tab", { name: "Media" }))
            .toHaveAttribute("aria-selected", "true");
          const row = () =>
            document.querySelector('#editor-tabpanel-media [data-media-id="clip-5"]');
          expect(row()).toBeNull();
          field.dispatchEvent(
            input === "keydown"
              ? new KeyboardEvent("keydown", { key: "a", bubbles: true })
              : new PointerEvent("pointerdown", { bubbles: true }),
          );
          expect(useEditorMediaRequestStore.getState().request).toBeNull();
          // The list draws its rows.
          await act(() => setMediaTabLibrary(null));
          await vi.waitFor(() => expect(row()?.getClientRects().length ?? 0).toBeGreaterThan(0));
          // Past the list's own 2 s limit, a step at a time so the page can draw between steps.
          let advanced = 0;
          await vi.waitFor(() => {
            vi.advanceTimersByTime(200);
            advanced += 200;
            expect(advanced).toBeGreaterThan(2500);
          });
          expect(document.activeElement).toBe(field);
        } finally {
          setMediaTabLibrary(null);
          field.remove();
        }
      },
    );

    it("drops a request no Editor showed once its time is up", async () => {
      using _timers = fakeTimers();
      requestEditorMedia({ projectKey, mediaId: "clip-11" });
      vi.advanceTimersByTime(4999);
      expect(useEditorMediaRequestStore.getState().request?.mediaId).toBe("clip-11");
      vi.advanceTimersByTime(1);
      expect(useEditorMediaRequestStore.getState().request).toBeNull();
    });

    it("drops a request for a clip the project no longer has, and one for another project", async () => {
      using _player = keepPlayerStore();
      setState(clips(), true);
      const other = scopedProjectKey({
        environmentId: EnvironmentId.make("env-1"),
        projectId: ProjectId.make("project-2"),
      });
      requestEditorMedia({ projectKey: other, mediaId: "clip-3" });
      await using screen = await renderPanel(TALL_PX);
      await expect
        .element(screen.getByRole("tab", { name: "Versions" }))
        .toHaveAttribute("aria-selected", "true");
      expect(useEditorMediaRequestStore.getState().request?.projectKey).toBe(other);
      act(() => requestEditorMedia({ projectKey, mediaId: "removed" }));
      await expect.poll(() => useEditorMediaRequestStore.getState().request).toBeNull();
      await expect
        .element(screen.getByRole("tab", { name: "Versions" }))
        .toHaveAttribute("aria-selected", "true");
    });
  });

  it("the empty player explains how to add a clip in the browser", async () => {
    setState([], false);
    await using screen = await renderPanel();
    const player = screen.getByText("No clips yet").first().element().closest("[data-slot=empty]");
    expect(player).not.toBeNull();
    const button = page.elementLocator(player!).getByRole("button", { name: "Add media" });
    await expect.element(button).toBeDisabled();
    await expect.element(button).toHaveAccessibleDescription("Drop a video into the chat.");
    expect(screen.getByText("Drop a video here", { exact: false }).query()).toBeNull();
    // The player and the Media tab each say it once; Media's "Add media" is in the tab bar
    // (S7V-122), off, with the hint as its description.
    await screen.getByRole("tab", { name: "Media" }).click();
    const assets = page.elementLocator(document.getElementById("editor-tabpanel-media")!);
    expect(assets.getByText("Drop a video into the chat.").elements()).toHaveLength(1);
    const tabBar = screen.getByTestId("editor-tab-bar");
    await expect
      .element(tabBar.getByRole("button", { name: "Add media" }))
      .toHaveAccessibleDescription(BROWSER_ADD_MEDIA_HINT);
    await expect
      .element(tabBar.getByRole("button", { name: "Add media" }))
      .toHaveAttribute("aria-disabled", "true");
    expect(document.querySelector("video")).toBeNull();
  });

  it("reads the edit's own clip in the transcript when every part is cut", async () => {
    setState([asset("clip-0"), asset("clip-1")], false);
    const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
    const document = ready.snapshot.document;
    state.edit = {
      _tag: "ready",
      snapshot: {
        ...ready.snapshot,
        document: {
          ...document,
          media: [
            {
              id: "clip-1",
              kind: "video",
              path: "assets/clip-1.mov",
              fingerprint: { sha256: "1".repeat(64), size: 1_000 },
              probe: {},
            } as unknown as (typeof document.media)[number],
          ],
          tracks: [{ kind: "video", id: "v1", items: [] }],
        },
      },
    };
    state.transcriptMedia = [];
    await using screen = await renderPanel();
    await expect.element(screen.getByText("Everything is cut")).toBeVisible();
    expect(state.transcriptMedia.at(-1)).toBe("clip-1");
  });

  it("should handle missing media with Find file…", async () => {
    setState([asset("clip-0", { state: "missing" })], true);
    await using screen = await renderPanel();
    await expect.element(screen.getByText("Clip not found")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Find file…" })).toBeVisible();
  });

  // S7V-054: an outside change that was not kept says why, once, over the restored edit.
  it("shows the refusal notice once, then plays the restored edit", async () => {
    setState([asset("clip-0")], true);
    const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
    const notice = "That change was not kept; the edit is back to its last saved version.";
    state.edit = { _tag: "ready", snapshot: { ...ready.snapshot, notice } };
    await using screen = await renderPanel();
    await expect.element(screen.getByRole("status").filter({ hasText: notice })).toBeVisible();
    await expect.element(screen.getByRole("group", { name: "Player: clip-0.mov" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.getByText(notice).query()).toBeNull();
    // The next change brings no notice; a later refusal shows its own.
    state.edit = { _tag: "ready", snapshot: { ...ready.snapshot, revision: 2 } };
    await screen.rerender(panel());
    expect(screen.getByText(notice).query()).toBeNull();
    state.edit = { _tag: "ready", snapshot: { ...ready.snapshot, revision: 2, notice } };
    await screen.rerender(panel());
    await expect.element(screen.getByText(notice)).toBeVisible();
  });

  describe("history cleanup banner (S7V-050)", () => {
    const environmentId = EnvironmentId.make("env-1");
    const withCleanup = (cleanup?: { versions: number; bytes: number }) => {
      setState([asset("clip-0")], true);
      const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      const { cleanup: _old, ...snapshot } = ready.snapshot;
      state.edit = {
        _tag: "ready",
        snapshot: cleanup === undefined ? snapshot : { ...snapshot, cleanup },
      };
    };
    const banner = (screen: Awaited<ReturnType<typeof renderPanel>>) =>
      screen.getByRole("region", { name: "Old versions" });

    it("shows nothing below the limit", async () => {
      withCleanup();
      await using screen = await renderPanel(TALL_PX);
      await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
      expect(banner(screen).query()).toBeNull();
    });

    it("asks with the count and size; Keep recent and Not now call their RPCs", async () => {
      withCleanup({ versions: 62, bytes: 18.04 * 1024 * 1024 });
      toasts.add.mockReset();
      commands.historyClean.mockReset();
      commands.historyClean.mockResolvedValueOnce({
        _tag: "Success",
        value: { removedVersions: 40, removedSteps: 40, freedBytes: 12 * 1024 * 1024 },
      });
      commands.historyDismiss.mockReset();
      commands.historyDismiss.mockResolvedValueOnce({ _tag: "Success", value: {} });
      await using screen = await renderPanel(TALL_PX);
      await expect
        .element(
          banner(screen).getByText(
            "This project has 62 saved versions (18.0 MB). Keep only the last 20 (plus tagged and exported ones), or remove all old versions?",
          ),
        )
        .toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Keep recent" }));
      expect(commands.historyClean).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, mode: "keep-recent" },
      });
      await vi.waitFor(() =>
        expect(toasts.add).toHaveBeenCalledWith({
          type: "success",
          title: "Removed 40 old versions",
          description: "Freed 12.0 MB. Your clips are not touched.",
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(commands.historyDismiss).toHaveBeenCalledWith({ environmentId, input: { projectId } });
      // The server's next snapshot has no cleanup: the banner goes.
      withCleanup();
      await screen.rerender(panel());
      expect(banner(screen).query()).toBeNull();
    });

    it("Remove all says what it frees first and removes only after confirming", async () => {
      withCleanup({ versions: 62, bytes: 18 * 1024 * 1024 });
      toasts.add.mockReset();
      commands.historyClean.mockReset();
      commands.historyClean
        .mockResolvedValueOnce({
          _tag: "Success",
          value: { removedVersions: 61, removedSteps: 61, freedBytes: 17.5 * 1024 * 1024 },
        })
        .mockResolvedValueOnce({
          _tag: "Success",
          value: { removedVersions: 61, removedSteps: 61, freedBytes: 17.5 * 1024 * 1024 },
        });
      await using screen = await renderPanel(TALL_PX);
      await userEvent.click(screen.getByRole("button", { name: "Remove all old versions" }));
      expect(commands.historyClean).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, mode: "remove-all", dryRun: true },
      });
      const dialog = screen.getByRole("alertdialog");
      await expect
        .element(
          dialog.getByText(
            "This frees 17.5 MB. The current edit and your tagged and exported versions are kept. Undo will start again from now. Your clips are not touched.",
          ),
        )
        .toBeVisible();
      // Cancel removes nothing.
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await expect.element(dialog).not.toBeInTheDocument();
      expect(commands.historyClean).toHaveBeenCalledTimes(1);

      commands.historyClean.mockResolvedValueOnce({
        _tag: "Success",
        value: { removedVersions: 61, removedSteps: 61, freedBytes: 17.5 * 1024 * 1024 },
      });
      await userEvent.click(screen.getByRole("button", { name: "Remove all old versions" }));
      await userEvent.click(screen.getByRole("button", { name: "Remove all", exact: true }));
      expect(commands.historyClean).toHaveBeenLastCalledWith({
        environmentId,
        input: { projectId, mode: "remove-all" },
      });
      await vi.waitFor(() =>
        expect(toasts.add).toHaveBeenCalledWith({
          type: "success",
          title: "Removed all old versions",
          description: "Freed 17.5 MB. Undo starts again from now.",
        }),
      );
    });

    it("the buttons are reachable from the keyboard", async () => {
      withCleanup({ versions: 51, bytes: 1024 * 1024 });
      commands.historyDismiss.mockReset();
      commands.historyDismiss.mockResolvedValueOnce({ _tag: "Success", value: {} });
      await using screen = await renderPanel(TALL_PX);
      const notNow = screen.getByRole("button", { name: "Not now" });
      (await notNow.findElement()).focus();
      await userEvent.keyboard("{Enter}");
      expect(commands.historyDismiss).toHaveBeenCalledTimes(1);
    });

    // S7V-108: the question goes at once now, and must not take the Editor's keys with it.
    it("hands focus on when a notice's own button takes it away", async () => {
      withCleanup({ versions: 51, bytes: 1024 * 1024 });
      const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      const notice = "That change was not kept; the edit is back to its last saved version.";
      state.edit = { _tag: "ready", snapshot: { ...ready.snapshot, notice } };
      commands.historyDismiss.mockReset();
      commands.historyDismiss.mockResolvedValueOnce({ _tag: "Success", value: {} });
      await using screen = await renderPanel(TALL_PX);
      // The refusal is dismissed by keyboard: focus moves to the old-versions question.
      (await screen.getByRole("button", { name: "Dismiss" }).findElement()).focus();
      await userEvent.keyboard("{Enter}");
      const question = banner(screen).element().closest("[data-notice]");
      await expect.poll(() => document.activeElement).toBe(question);
      // "Not now" by keyboard; the server's snapshot takes the question away. Focus stays in the
      // Editor, where its keys work, not on the page.
      (await screen.getByRole("button", { name: "Not now" }).findElement()).focus();
      await userEvent.keyboard("{Enter}");
      withCleanup();
      await screen.rerender(panel());
      await expect
        .poll(() => document.activeElement?.closest("[data-editor-keys]") ?? null)
        .not.toBeNull();
      expect(document.activeElement?.closest("[data-notice]")).toBeNull();
      // Focus that later falls to the page is left there when a notice arrives. Any focus move
      // is a frame later: fake the timers and run that frame.
      (document.activeElement as HTMLElement).blur();
      using _timers = fakeTimers();
      const current = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      state.edit = {
        _tag: "ready",
        snapshot: { ...current.snapshot, revision: current.snapshot.revision + 1, notice },
      };
      await screen.rerender(panel());
      await expect.element(screen.getByText(notice)).toBeVisible();
      await act(() => vi.runOnlyPendingTimers());
      expect(document.activeElement).toBe(document.body);
    });

    it("hands focus on after Remove all, and leaves focus that is elsewhere alone", async () => {
      withCleanup({ versions: 51, bytes: 1024 * 1024 });
      const freed = { removedVersions: 50, removedSteps: 50, freedBytes: 1024 * 1024 };
      commands.historyClean.mockReset();
      commands.historyClean.mockResolvedValueOnce({ _tag: "Success", value: freed });
      // The server publishes the snapshot before it replies: the question goes while the
      // confirmation is still open.
      let reply: (value: unknown) => void = () => {};
      commands.historyClean.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
      await using screen = await renderPanel(TALL_PX);
      // Another popup opened and closed first: closing this one must not send focus back to its
      // button once the question has gone.
      await screen.getByRole("button", { name: "Export for editors" }).click();
      await expect
        .element(screen.getByRole("dialog", { name: "Export for editors" }))
        .toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect
        .element(screen.getByRole("dialog", { name: "Export for editors" }))
        .not.toBeInTheDocument();
      (await screen.getByRole("button", { name: "Remove all old versions" }).findElement()).focus();
      await userEvent.keyboard("{Enter}");
      const confirm = screen.getByRole("button", { name: "Remove all", exact: true });
      await expect.element(confirm).toBeEnabled();
      (await confirm.findElement()).focus();
      await userEvent.keyboard("{Enter}");
      withCleanup();
      await screen.rerender(panel());
      await act(async () => reply({ _tag: "Success", value: freed }));
      await expect.element(screen.getByRole("alertdialog")).not.toBeInTheDocument();
      // No notice is left: focus goes to the player.
      const player = document.querySelector('[data-testid=editor-player-area] [tabindex="0"]');
      await expect.poll(() => document.activeElement).toBe(player);
      // Asked again, then taken away by the chat while focus is on Export: it stays there.
      withCleanup({ versions: 51, bytes: 1024 * 1024 });
      await screen.rerender(panel());
      const exportButton = (await screen
        .getByRole("button", { name: "Export" })
        .findElement()) as HTMLElement;
      exportButton.focus();
      using _timers = fakeTimers();
      withCleanup();
      await screen.rerender(panel());
      await act(() => vi.runOnlyPendingTimers());
      expect(document.activeElement).toBe(exportButton);
      // Only the question's own buttons hand focus on: with focus on the page, it stays there.
      withCleanup({ versions: 51, bytes: 1024 * 1024 });
      await screen.rerender(panel());
      await expect.element(banner(screen)).toBeVisible();
      exportButton.blur();
      withCleanup();
      await screen.rerender(panel());
      await act(() => vi.runOnlyPendingTimers());
      expect(document.activeElement).toBe(document.body);
    });

    it("returns focus to Remove all when the question stays after a clean", async () => {
      // Kept tagged and exported versions can leave the question up after either clean.
      withCleanup({ versions: 120, bytes: 1024 * 1024 });
      const freed = { removedVersions: 40, removedSteps: 40, freedBytes: 1024 * 1024 };
      commands.historyClean.mockReset();
      commands.historyClean.mockResolvedValue({ _tag: "Success", value: freed });
      await using screen = await renderPanel(TALL_PX);
      const removeAll = screen.getByRole("button", { name: "Remove all old versions" });
      const confirmation = screen.getByRole("alertdialog");
      // "Keep recent" leaves it up; then the confirmation is opened and closed with Escape.
      (await screen.getByRole("button", { name: "Keep recent" }).findElement()).focus();
      await userEvent.keyboard("{Enter}");
      withCleanup({ versions: 80, bytes: 1024 * 1024 });
      await screen.rerender(panel());
      (await removeAll.findElement()).focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(confirmation).toBeVisible();
      await userEvent.keyboard("{Escape}");
      await expect.element(confirmation).not.toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(removeAll.element());
      // "Remove all" succeeds and the question stays: focus is back on its button too.
      await userEvent.keyboard("{Enter}");
      const confirm = screen.getByRole("button", { name: "Remove all", exact: true });
      await expect.element(confirm).toBeEnabled();
      (await confirm.findElement()).focus();
      await userEvent.keyboard("{Enter}");
      withCleanup({ versions: 60, bytes: 1024 * 1024 });
      await screen.rerender(panel());
      await expect.element(confirmation).not.toBeInTheDocument();
      await expect.poll(() => document.activeElement).toBe(removeAll.element());
    });
  });

  it("plays the edit with Export in the header", async () => {
    setState([asset("clip-0")], true);
    await using screen = await renderPanel();
    await expect.element(screen.getByRole("group", { name: "Player: clip-0.mov" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
    // S7V-099: captions are shaped in the chat; no caption looks sit beside Export.
    expect(screen.getByRole("group", { name: "Caption look" }).query()).toBeNull();
    expect(screen.getByText("Pick a look to add captions.").query()).toBeNull();
    expect(screen.getByRole("button", { name: /^Caption style/u }).query()).toBeNull();
  });

  it("plays an edit from several clips on the player clock, each clip with its own state", async () => {
    setState([asset("clip-0"), asset("clip-1", { state: "missing" })], true);
    const edit = state.edit;
    if (edit._tag !== "ready") throw new Error("edit not ready");
    state.edit = {
      ...edit,
      snapshot: {
        ...edit.snapshot,
        document: {
          ...edit.snapshot.document,
          tracks: [
            {
              kind: "video",
              id: "v1",
              items: [
                { id: "a", media: "clip-0", start: 0, duration: 30, in: 10 },
                { id: "b", media: "clip-1", start: 45, duration: 30, in: 0 },
              ],
            },
          ],
        },
      },
    };
    state.transcriptMedia = [];
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    const seeks: number[] = [];
    const stop = subscribePlayerSeek(projectKey, (frame) => seeks.push(frame));
    try {
      await using screen = await renderPanel();
      await expect
        .element(screen.getByRole("group", { name: "Player: clip-0.mov and 1 more" }))
        .toBeVisible();
      await expect.element(screen.getByTestId("multi-clip-stage")).toBeInTheDocument();
      await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
      expect(document.body.textContent).not.toContain("later version");
      expect(state.transcriptMedia.at(-1)).toBe("clip-0");

      // A click on the second clip seeks the player there; its clip is missing.
      const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
      const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
      const ppf = Number(scroller.dataset.pxPerFrame);
      await userEvent.click(ruler, { position: { x: 60.5 * ppf, y: 10 } });
      expect(seeks.at(-1)).toBe(60);
      await expect.element(screen.getByText("Clip not found: clip-1.mov")).toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Find file…" })).toBeVisible();
      // The Transcript tab follows the playhead into the other clip.
      await expect.poll(() => state.transcriptMedia.at(-1)).toBe("clip-1");
    } finally {
      stop();
    }
  });

  it("keeps each tab's scroll position when switching tabs", async () => {
    setState(
      Array.from({ length: 40 }, (_, index) => asset(`clip-${index}`)),
      true,
    );
    await using screen = await renderPanel(TALL_PX);
    await screen.getByRole("tab", { name: "Media" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Media" }))
      .toHaveAttribute("aria-selected", "true");
    await expect.element(screen.getByRole("listitem", { name: /^clip-0\.mov/u })).toBeVisible();
    const scroller = assetsScroller();
    await act(() => {
      scroller.scrollTop = 600;
    });
    const scrolled = scroller.scrollTop;
    expect(scrolled).toBeGreaterThan(0);

    await screen.getByRole("tab", { name: "Transcript" }).click();
    await expect.element(screen.getByRole("tabpanel", { name: "Transcript" })).toBeVisible();
    expect(document.getElementById("editor-tabpanel-media")!.hidden).toBe(true);
    await screen.getByRole("tab", { name: "Media" }).click();
    await expect
      .element(screen.getByRole("tab", { name: "Media" }))
      .toHaveAttribute("aria-selected", "true");
    expect(scroller.isConnected).toBe(true);
    expect(scroller.scrollTop).toBe(scrolled);
  });

  it("cancels a running export and says it was cancelled", async () => {
    setState([asset("clip-0")], true);
    state.export = { job: exportJob(), status: null };
    await using screen = await renderPanel();
    await expect
      .element(screen.getByRole("progressbar", { name: "Export" }))
      .toHaveAttribute("aria-valuenow", "40");
    const cancel = screen.getByRole("button", { name: "Cancel export" });
    await cancel.click();
    expect(commands.cancel).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("env-1"),
      input: { jobId: "job-1" },
    });
    // Until the job stops, a second click can't resend the cancel.
    await expect.element(cancel).toBeDisabled();

    await act(() => exportStore.set({ job: exportJob({ state: "cancelled" }), status: null }));
    await expect.element(screen.getByText("Export cancelled")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
  });

  it("shows the plain reason an export failed", async () => {
    setState([asset("clip-0")], true);
    state.export = {
      job: exportJob({ state: "failed" }),
      status: {
        jobId: EngineJobId.make("job-1"),
        projectId,
        path: "exports/edit.mp4",
        state: "failed",
        message: "The disk is full.",
      },
    };
    await using screen = await renderPanel();
    await expect.element(screen.getByText("Export failed: The disk is full.")).toBeVisible();
    state.export = { job: null, status: null };
  });

  describe("export result (S7V-101)", () => {
    const environmentId = EnvironmentId.make("env-1");
    const EXPORT_PATH = "exports/charger-reel-20261114-2227.mp4";
    const STORAGE_KEY = latestExportStorageKey({ environmentId, projectId });
    const EDITORS_KEY = latestEditorsFilesStorageKey({ environmentId, projectId });
    const finished: ProjectExport = {
      job: exportJob({ state: "succeeded", progress: 1 }),
      status: {
        jobId: EngineJobId.make("job-1"),
        projectId,
        path: EXPORT_PATH,
        state: "succeeded",
        result: {
          path: EXPORT_PATH,
          durationFrames: 3660,
          fps: FPS,
          width: 1080,
          height: 1920,
          captions: 12,
          lufs: -14,
          truePeak: -1,
        },
      },
    };
    const kept = (path = EXPORT_PATH, extra: Record<string, unknown> = {}) =>
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          path,
          durationFrames: 3660,
          fps: FPS,
          width: 1080,
          height: 1920,
          ...extra,
        }),
      );
    const reset = () => {
      state.export = { job: null, status: null };
      state.exportFile = { size: 68_000_000, check: "present", canReveal: true };
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(EDITORS_KEY);
      delete window.desktopBridge;
    };
    /** The panel's row that holds `element`. */
    const rowOf = (element: Element) =>
      [...document.querySelector("[data-testid=editor-top]")!.children].find((row) =>
        row.contains(element),
      );

    it("says the video is ready on its own row, with Play and Show in Finder", async () => {
      setState([asset("clip-0")], true);
      state.export = finished;
      window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
      commands.openInEditor.mockClear();
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect
          .element(result)
          .toHaveTextContent("Your video is ready · 2:02 · 1080×1920 · 68 MB");
        // Not in the row with the caption looks and Export, and not over it.
        const exportButton = screen.getByRole("button", { name: "Export" }).element();
        expect(rowOf(result.element())).not.toBe(rowOf(exportButton));
        expect(result.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
          rowOf(exportButton)!.getBoundingClientRect().bottom,
        );
        await result.getByRole("button", { name: "Show in Finder" }).click();
        await vi.waitFor(() =>
          expect(commands.openInEditor).toHaveBeenCalledWith({
            environmentId,
            input: {
              cwd: `${WORKSPACE_ROOT}/${EXPORT_PATH}`,
              editor: "file-manager",
              reveal: true,
            },
          }),
        );
        await result.getByRole("button", { name: "Play the export" }).click();
        const dialog = page.getByRole("dialog", { name: "Your export · 2:02" });
        await expect.element(dialog).toBeVisible();
        await expect
          .element(dialog.getByText("1080×1920, saved as charger-reel-20261114-2227.mp4"))
          .toBeVisible();
        await expect
          .element(dialog.getByLabelText("Your export"))
          .toHaveAttribute("src", `about:blank#${EXPORT_PATH}`);
      } finally {
        reset();
      }
    });

    it("keeps the latest export after a reload, and offers Open in the browser build", async () => {
      setState([asset("clip-0")], true);
      state.export = finished;
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      try {
        {
          await using screen = await renderPanel();
          await expect
            .element(screen.getByTestId("export-result"))
            .toHaveTextContent("Your video is ready · 2:02 · 1080×1920 · 68 MB");
        }
        // A reload: the jobs stream no longer has the job, and nothing was started here.
        state.export = { job: null, status: null };
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect.element(result).toHaveTextContent("Latest export · 2:02 · 1080×1920 · 68 MB");
        await expect.element(result.getByRole("button", { name: "Play the export" })).toBeVisible();
        expect(result.getByRole("button", { name: "Show in Finder" }).query()).toBeNull();
        await result.getByRole("button", { name: "Open the export" }).click();
        await vi.waitFor(() =>
          expect(open).toHaveBeenCalledWith(`about:blank#${EXPORT_PATH}`, "_blank", "noopener"),
        );
      } finally {
        open.mockRestore();
        reset();
      }
    });

    it("offers Open, not Show in Finder, when the server can't show files", async () => {
      setState([asset("clip-0")], true);
      kept();
      window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
      state.exportFile.canReveal = false;
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect.element(result.getByRole("button", { name: "Open the export" })).toBeVisible();
        expect(result.getByRole("button", { name: "Show in Finder" }).query()).toBeNull();
      } finally {
        reset();
      }
    });

    it("says an export that was moved or deleted is gone, and forgets it", async () => {
      setState([asset("clip-0")], true);
      kept();
      window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
      state.exportFile.check = "missing";
      toasts.add.mockReset();
      commands.openInEditor.mockClear();
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await result.getByRole("button", { name: "Show in Finder" }).click();
        await vi.waitFor(() =>
          expect(toasts.add).toHaveBeenCalledWith({ type: "error", title: EXPORT_GONE }),
        );
        expect(commands.openInEditor).not.toHaveBeenCalled();
        await expect.element(result).not.toBeInTheDocument();
        expect(localStorage.getItem(STORAGE_KEY) ?? "null").toBe("null");
      } finally {
        reset();
      }
    });

    it("drops a kept export whose file the server no longer has", async () => {
      setState([asset("clip-0")], true);
      kept();
      state.exportFile.size = "missing";
      try {
        await using screen = await renderPanel();
        await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
        expect(screen.getByTestId("export-result").query()).toBeNull();
        await vi.waitFor(() => expect(localStorage.getItem(STORAGE_KEY) ?? "null").toBe("null"));
      } finally {
        reset();
      }
    });

    it.each(["../../../etc/passwd", "/Users/me/secret.mp4", "exports/../edit.json"])(
      "drops a kept path outside exports/ (%s)",
      async (path) => {
        setState([asset("clip-0")], true);
        kept(path);
        try {
          await using screen = await renderPanel();
          await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
          expect(screen.getByTestId("export-result").query()).toBeNull();
          await vi.waitFor(() => expect(localStorage.getItem(STORAGE_KEY) ?? "null").toBe("null"));
        } finally {
          reset();
        }
      },
    );

    it("hides the row on X until the next export", async () => {
      setState([asset("clip-0")], true);
      kept();
      try {
        {
          await using screen = await renderPanel();
          const result = screen.getByTestId("export-result");
          await result.getByRole("button", { name: "Hide" }).click();
          await expect.element(result).not.toBeInTheDocument();
        }
        {
          // Still hidden after a reload, and still reachable from beside Export.
          await using screen = await renderPanel();
          await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
          expect(screen.getByTestId("export-result").query()).toBeNull();
          await screen.getByRole("button", { name: "Play the latest export" }).click();
          await expect
            .element(page.getByRole("dialog", { name: "Your export · 2:02" }))
            .toBeVisible();
          await userEvent.keyboard("{Escape}");
        }
        const next = "exports/charger-reel-20261114-2300.mp4";
        state.export = {
          job: exportJob({ state: "succeeded", progress: 1 }),
          status: {
            ...finished.status!,
            path: next,
            result: { ...finished.status!.result!, path: next },
          },
        };
        await using screen = await renderPanel();
        await expect
          .element(screen.getByTestId("export-result"))
          .toHaveTextContent("Your video is ready · 2:02 · 1080×1920 · 68 MB");
        // The row is back, so the extra way to play it is not.
        expect(screen.getByRole("button", { name: "Play the latest export" }).query()).toBeNull();
      } finally {
        reset();
      }
    });

    // Round 4: an outcome row takes the export row's place; the saved export stays playable.
    it("keeps the saved export playable after a failed export, and hides the outcome row on X", async () => {
      setState([asset("clip-0")], true);
      kept();
      state.export = {
        job: exportJob({ state: "failed" }),
        status: {
          jobId: EngineJobId.make("job-1"),
          projectId,
          path: "exports/edit.mp4",
          state: "failed",
          message: "The disk is full.",
        },
      };
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect.element(result).toHaveTextContent("Export failed: The disk is full.");
        await screen.getByRole("button", { name: "Play the latest export" }).click();
        await expect
          .element(page.getByRole("dialog", { name: "Your export · 2:02" }))
          .toBeVisible();
        await userEvent.keyboard("{Escape}");
        await result.getByRole("button", { name: "Hide" }).click();
        await expect.element(result).not.toBeInTheDocument();
        await expect
          .element(screen.getByRole("button", { name: "Play the latest export" }))
          .toBeVisible();
      } finally {
        reset();
      }
    });

    it("gives a cancelled export and the files for editors a Hide button too", async () => {
      setState([asset("clip-0")], true);
      state.export = { job: exportJob({ state: "cancelled" }), status: null };
      try {
        {
          await using screen = await renderPanel();
          const result = screen.getByTestId("export-result");
          await expect.element(result).toHaveTextContent("Export cancelled");
          await result.getByRole("button", { name: "Hide" }).click();
          await expect.element(result).not.toBeInTheDocument();
        }
        state.export = {
          job: exportJob({ id: EngineJobId.make("job-9"), state: "succeeded", progress: 1 }),
          status: {
            jobId: EngineJobId.make("job-9"),
            projectId,
            path: "exports/edit.fcpxml",
            state: "succeeded",
            files: ["exports/edit.fcpxml", "exports/edit.srt"],
          },
        };
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect
          .element(result)
          .toHaveTextContent("Your files for editors are ready · in exports: edit.fcpxml and .srt");
        await result.getByRole("button", { name: "Hide" }).click();
        await expect.element(result).not.toBeInTheDocument();
      } finally {
        reset();
      }
    });

    // S7V-109: the files for editors lead somewhere, and are still there after a reload.
    const editorsFiles = ["exports/edit.fcpxml", "exports/edit.srt"];
    const editorsDone: ProjectExport = {
      job: exportJob({ id: EngineJobId.make("job-7"), state: "succeeded", progress: 1 }),
      status: {
        jobId: EngineJobId.make("job-7"),
        projectId,
        path: "exports/edit.fcpxml",
        state: "succeeded",
        files: editorsFiles,
      },
    };

    /** A toast description's lines, as the toast would show them. */
    const toastText = async (description: unknown) => {
      await using shown = await render(<div>{description as ReactNode}</div>);
      return [...shown.container.querySelectorAll(":scope > div > span")].map(
        (line) => line.textContent,
      );
    };

    it("files for editors: Show in Finder in the desktop app, and kept after a reload", async () => {
      setState([asset("clip-0")], true);
      kept();
      state.export = editorsDone;
      window.desktopBridge = {} as NonNullable<typeof window.desktopBridge>;
      commands.openInEditor.mockClear();
      try {
        {
          await using screen = await renderPanel();
          const result = screen.getByTestId("export-result");
          await expect
            .element(result)
            .toHaveTextContent("Your files for editors are ready · edit.fcpxml and .srt");
          await result.getByRole("button", { name: "Show in Finder" }).click();
          await vi.waitFor(() =>
            expect(commands.openInEditor).toHaveBeenCalledWith({
              environmentId,
              input: {
                cwd: `${WORKSPACE_ROOT}/exports/edit.fcpxml`,
                editor: "file-manager",
                reveal: true,
              },
            }),
          );
        }
        // A reload: the newest export is still the files for editors, not the older video.
        state.export = { job: null, status: null };
        {
          await using screen = await renderPanel();
          const result = screen.getByTestId("export-result");
          await expect
            .element(result)
            .toHaveTextContent("Latest files for editors · edit.fcpxml and .srt");
          await expect
            .element(result.getByRole("button", { name: "Show in Finder" }))
            .toBeVisible();
          // The older video export stays playable from beside Export.
          await expect
            .element(screen.getByRole("button", { name: "Play the latest export" }))
            .toBeVisible();
          // Hidden stays hidden after the next reload.
          await result.getByRole("button", { name: "Hide" }).click();
          await expect.element(result).not.toBeInTheDocument();
        }
        await using screen = await renderPanel();
        await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
        expect(screen.getByTestId("export-result").query()).toBeNull();
      } finally {
        reset();
      }
    });

    it("files for editors in the browser build: names the folder and copies where it is", async () => {
      setState([asset("clip-0")], true);
      state.export = editorsDone;
      toasts.add.mockReset();
      const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      try {
        {
          await using screen = await renderPanel();
          await expect
            .element(screen.getByTestId("export-result"))
            .toHaveTextContent(
              "Your files for editors are ready · in exports: edit.fcpxml and .srt",
            );
        }
        state.export = { job: null, status: null };
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect
          .element(result)
          .toHaveTextContent("Latest files for editors · in exports: edit.fcpxml and .srt");
        expect(result.getByRole("button", { name: "Show in Finder" }).query()).toBeNull();
        await result.getByRole("button", { name: "Copy where the files are" }).click();
        await vi.waitFor(() => expect(write).toHaveBeenCalledWith(`${WORKSPACE_ROOT}/exports`));
        // The toast says what to do with it, then the folder on a line of its own.
        await vi.waitFor(() => expect(toasts.add).toHaveBeenCalledTimes(1));
        const copied = toasts.add.mock.calls[0]![0];
        expect({ type: copied.type, title: copied.title }).toEqual({
          type: "success",
          title: "Copied where your files for editors are",
        });
        expect(await toastText(copied.description)).toEqual([
          "In Finder, choose Go > Go to Folder (⇧⌘G) and paste it.",
          `${WORKSPACE_ROOT}/exports`,
        ]);
      } finally {
        write.mockRestore();
        reset();
      }
    });

    it("files for editors: when copying fails, the toast still says where the folder is", async () => {
      setState([asset("clip-0")], true);
      localStorage.setItem(EDITORS_KEY, JSON.stringify({ files: editorsFiles }));
      toasts.add.mockReset();
      const write = vi
        .spyOn(navigator.clipboard, "writeText")
        .mockRejectedValue(new Error("Write permission denied."));
      const exec = vi.spyOn(document, "execCommand").mockReturnValue(false);
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await result.getByRole("button", { name: "Copy where the files are" }).click();
        await vi.waitFor(() => expect(toasts.add).toHaveBeenCalledTimes(1));
        const failed = toasts.add.mock.calls[0]![0];
        expect({ type: failed.type, title: failed.title }).toEqual({
          type: "error",
          title: "Couldn't copy the folder's location",
        });
        expect(await toastText(failed.description)).toEqual([
          "Your files for editors are in this folder:",
          `${WORKSPACE_ROOT}/exports`,
        ]);
      } finally {
        write.mockRestore();
        exec.mockRestore();
        reset();
      }
    });

    it("files for editors: each file name wraps as one unit", async () => {
      setState([asset("clip-0")], true);
      localStorage.setItem(
        EDITORS_KEY,
        JSON.stringify({
          files: [
            "exports/charger-reel-20261115-1505.fcpxml",
            "exports/charger-reel-20261115-1505.srt",
          ],
        }),
      );
      try {
        await using screen = await renderPanel();
        const result = screen.getByTestId("export-result");
        await expect
          .element(result)
          .toHaveTextContent(
            "Latest files for editors · in exports: charger-reel-20261115-1505.fcpxml and .srt",
          );
        // The panel is 420 px wide, so the row wraps: the long name moves down whole.
        const name = result.getByText("charger-reel-20261115-1505.fcpxml", { exact: true });
        const rects = name.element().getClientRects();
        expect(rects.length).toBe(1);
        const status = result.getByRole("status").element();
        expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
      } finally {
        reset();
      }
    });

    it("drops kept files for editors once a video export is newer, or their file is gone", async () => {
      setState([asset("clip-0")], true);
      localStorage.setItem(EDITORS_KEY, JSON.stringify({ files: editorsFiles }));
      state.export = finished;
      try {
        {
          await using screen = await renderPanel();
          await expect
            .element(screen.getByTestId("export-result"))
            .toHaveTextContent("Your video is ready · 2:02 · 1080×1920 · 68 MB");
          await vi.waitFor(() => expect(localStorage.getItem(EDITORS_KEY) ?? "null").toBe("null"));
        }
        state.export = { job: null, status: null };
        localStorage.setItem(EDITORS_KEY, JSON.stringify({ files: editorsFiles }));
        state.exportFile.size = "missing";
        await using screen = await renderPanel();
        await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
        expect(screen.getByTestId("export-result").query()).toBeNull();
        await vi.waitFor(() => expect(localStorage.getItem(EDITORS_KEY) ?? "null").toBe("null"));
      } finally {
        reset();
      }
    });

    it.each([["../edit.fcpxml"], ["exports/../edit.json"]])(
      "drops kept files for editors outside exports/ (%s)",
      async (path) => {
        setState([asset("clip-0")], true);
        localStorage.setItem(EDITORS_KEY, JSON.stringify({ files: ["exports/edit.srt", path] }));
        try {
          await using screen = await renderPanel();
          await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
          expect(screen.getByTestId("export-result").query()).toBeNull();
          await vi.waitFor(() => expect(localStorage.getItem(EDITORS_KEY) ?? "null").toBe("null"));
        } finally {
          reset();
        }
      },
    );

    it("closes the start error when Export without captions is pressed", async () => {
      setState([asset("clip-0")], true);
      toasts.add.mockReset();
      toasts.add.mockReturnValue("toast-1");
      toasts.close.mockReset();
      commands.start.mockReset();
      commands.start
        .mockResolvedValueOnce({
          _tag: "Failure",
          cause: Cause.fail(new ExportStartError({ projectId, reason: "no-transcript" })),
        })
        .mockResolvedValueOnce({
          _tag: "Success",
          value: { jobId: EngineJobId.make("job-2"), path: "exports/edit.mp4" },
        });
      try {
        await using screen = await renderPanel();
        await screen.getByRole("button", { name: "Export" }).click();
        await vi.waitFor(() => expect(toasts.add).toHaveBeenCalledTimes(1));
        await act(async () => toasts.add.mock.calls[0]![0].actionProps.onClick());
        expect(toasts.close).toHaveBeenCalledWith("toast-1");
      } finally {
        toasts.add.mockReset();
        reset();
      }
    });
  });

  it("offers to export without captions when the clip has no transcript", async () => {
    setState([asset("clip-0")], true);
    toasts.add.mockReset();
    commands.start.mockReset();
    commands.start
      .mockResolvedValueOnce({
        _tag: "Failure",
        cause: Cause.fail(new ExportStartError({ projectId, reason: "no-transcript" })),
      })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: { jobId: EngineJobId.make("job-2"), path: "exports/edit.mp4" },
      });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export" }).click();
    // Captions are on by default: the first request does not turn them off.
    expect(commands.start).toHaveBeenNthCalledWith(1, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId },
    });
    await vi.waitFor(() => expect(toasts.add).toHaveBeenCalledTimes(1));
    const toast = toasts.add.mock.calls[0]![0];
    expect(toast).toMatchObject({
      type: "error",
      title: "Couldn't start the export",
      description: "Transcribe the clip first, or export without captions.",
      actionProps: { children: "Export without captions" },
    });
    await act(async () => toast.actionProps.onClick());
    expect(commands.start).toHaveBeenNthCalledWith(2, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId, captions: false },
    });
    await expect.element(screen.getByRole("progressbar", { name: "Export" })).toBeVisible();
  });

  it("lists what won't carry over before an export for editors, then starts it", async () => {
    setState([asset("clip-0")], true);
    commands.interchange.mockReset();
    commands.interchange
      .mockResolvedValueOnce({
        _tag: "Success",
        value: { files: [], dropped: ["zooms", "volume changes and fades"] },
      })
      .mockResolvedValueOnce({
        _tag: "Success",
        value: {
          jobId: EngineJobId.make("job-3"),
          files: ["exports/edit.edl", "exports/edit.srt"],
          dropped: ["zooms", "volume changes and fades"],
        },
      });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export for editors" }).click();
    const dialog = screen.getByRole("dialog", { name: "Export for editors" });
    await expect.element(dialog.getByRole("radio", { name: /Final Cut Pro/u })).toBeChecked();
    await dialog.getByRole("radio", { name: /EDL/u }).click();
    await dialog.getByRole("radio", { name: /No captions file/u }).click();
    await dialog.getByRole("radio", { name: /SRT/u }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    expect(commands.interchange).toHaveBeenNthCalledWith(1, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId, format: "edl", captions: "srt", check: true },
    });
    await expect.element(dialog.getByText("What won't carry over to EDL:")).toBeVisible();
    const list = dialog.getByRole("list", { name: "What won't carry over to EDL:" });
    await expect.element(list.getByText("zooms")).toBeVisible();
    await expect.element(list.getByText("volume changes and fades")).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
    await dialog.getByRole("button", { name: "Continue" }).click();
    expect(commands.interchange).toHaveBeenNthCalledWith(2, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId, format: "edl", captions: "srt" },
    });
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("progressbar", { name: "Export" })).toBeVisible();
  });

  it("cancels an export for editors from the notice without starting it", async () => {
    setState([asset("clip-0")], true);
    commands.interchange.mockReset();
    commands.interchange.mockResolvedValueOnce({
      _tag: "Success",
      value: { files: [], dropped: [] },
    });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export for editors" }).click();
    const dialog = screen.getByRole("dialog", { name: "Export for editors" });
    await dialog.getByRole("radio", { name: /Premiere or DaVinci Resolve/u }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect
      .element(dialog.getByText("Everything carries over to Premiere or DaVinci Resolve."))
      .toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
    expect(commands.interchange).toHaveBeenCalledTimes(1);
  });

  // S7V-097: Premiere and Resolve ignore s7video's OTIO metadata, so the engine lists those losses.
  it("dialog lists OTIO losses instead of saying everything carries over", async () => {
    setState([asset("clip-0")], true);
    commands.interchange.mockReset();
    const losses = [
      "music dipping under speech (ducking)",
      "zooms",
      "the words on the timeline's caption clips (the captions file beside it has them)",
      "the caption look (Premiere and Resolve don't read caption styles; export the video to keep it)",
    ];
    commands.interchange.mockResolvedValueOnce({
      _tag: "Success",
      value: { files: [], dropped: losses },
    });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export for editors" }).click();
    const dialog = screen.getByRole("dialog", { name: "Export for editors" });
    await dialog.getByRole("radio", { name: /Premiere or DaVinci Resolve/u }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    const list = dialog.getByRole("list", {
      name: "What won't carry over to Premiere or DaVinci Resolve:",
    });
    for (const loss of losses) await expect.element(list.getByText(loss)).toBeVisible();
    await expect.element(dialog.getByText(/Everything carries over/u)).not.toBeInTheDocument();
  });

  it("shows why the editors export couldn't be checked, and lets the user try again", async () => {
    setState([asset("clip-0")], true);
    commands.interchange.mockReset();
    commands.interchange
      .mockResolvedValueOnce({
        _tag: "Failure",
        cause: Cause.fail(new ExportStartError({ projectId, reason: "no-transcript" })),
      })
      .mockResolvedValueOnce({ _tag: "Success", value: { files: [], dropped: ["zooms"] } });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export for editors" }).click();
    const dialog = screen.getByRole("dialog", { name: "Export for editors" });
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect
      .element(dialog.getByText("Transcribe the clip first, or export without captions."))
      .toBeVisible();
    // Still choosing: the user can turn the captions file off and check again.
    await dialog.getByRole("radio", { name: /No captions file/u }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    expect(commands.interchange).toHaveBeenNthCalledWith(2, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId, format: "fcpxml", captions: "none", check: true },
    });
    await expect.element(dialog.getByText("What won't carry over to Final Cut Pro:")).toBeVisible();
    await expect
      .element(dialog.getByText("Transcribe the clip first, or export without captions."))
      .not.toBeInTheDocument();
  });

  it("exports the editors choice that was checked, with the choices locked while checking", async () => {
    setState([asset("clip-0")], true);
    commands.interchange.mockReset();
    let answer: (value: unknown) => void = () => {};
    commands.interchange
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockResolvedValueOnce({
        _tag: "Success",
        value: { jobId: EngineJobId.make("job-4"), files: ["exports/edit.otio"], dropped: [] },
      });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export for editors" }).click();
    const dialog = screen.getByRole("dialog", { name: "Export for editors" });
    await dialog.getByRole("radio", { name: /Premiere or DaVinci Resolve/u }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect.element(dialog.getByRole("radio", { name: /EDL/u })).toBeDisabled();
    await expect.element(dialog.getByRole("radio", { name: /SRT/u })).toBeDisabled();
    await act(async () => answer({ _tag: "Success", value: { files: [], dropped: [] } }));
    await dialog.getByRole("button", { name: "Continue" }).click();
    expect(commands.interchange).toHaveBeenNthCalledWith(2, {
      environmentId: EnvironmentId.make("env-1"),
      input: { projectId, format: "otio", captions: "srt" },
    });
  });

  it("offers no export action for other start errors", async () => {
    setState([asset("clip-0")], true);
    toasts.add.mockReset();
    commands.start.mockReset();
    commands.start.mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new ExportStartError({ projectId, reason: "exports-folder" })),
    });
    await using screen = await renderPanel();
    await screen.getByRole("button", { name: "Export" }).click();
    await vi.waitFor(() => expect(toasts.add).toHaveBeenCalledTimes(1));
    expect(toasts.add.mock.calls[0]![0].actionProps).toBeUndefined();
  });

  it("retries a video that fails once, then explains and offers Retry", async () => {
    setState([asset("clip-0")], true);
    state.urlRevisions = [];
    await using screen = await renderPanel();
    const fail = async () => {
      const video = (await screen
        .getByLabelText("clip-0.mov", { exact: true })
        .findElement()) as HTMLVideoElement;
      await act(() => video.dispatchEvent(new Event("error")));
    };
    await fail();
    // The quiet retry mints a fresh URL and keeps the player.
    expect(state.urlRevisions.at(-1)).toBe("1");
    await fail();
    await expect.element(screen.getByText("Video unavailable")).toBeVisible();
    expect(document.querySelector("video")).toBeNull();

    await screen.getByRole("button", { name: "Retry" }).click();
    await expect.element(screen.getByLabelText("clip-0.mov", { exact: true })).toBeInTheDocument();
    expect(state.urlRevisions.at(-1)).toBe("2");
  });

  it("gives a source that loaded its quiet retry back", async () => {
    setState(
      Array.from({ length: 40 }, (_, index) => asset(`clip-${index}`)),
      true,
    );
    state.urlRevisions = [];
    await using screen = await renderPanel(TALL_PX);
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("error")));
    // Media rows that render after the retry (a busy machine, a scroll) must not hide it.
    await screen.getByRole("tab", { name: "Media" }).click();
    const list = assetsScroller();
    await act(() => {
      list.scrollTop = list.scrollHeight;
    });
    await expect.element(screen.getByRole("listitem", { name: /^clip-39\.mov/u })).toBeVisible();
    expect(state.urlRevisions.at(-1)).toBe("1");
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("loadeddata")));
    // An hour later the URL expires again: still a quiet retry, not the message.
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("error")));
    expect(state.urlRevisions.at(-1)).toBe("2");
    expect(screen.getByText("Video unavailable").query()).toBeNull();
  });

  it("switches to the proxy at the next pause, not mid-playback", async () => {
    setState([asset("clip-0")], true);
    state.urlVariants = [];
    await using screen = await renderPanel();
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("play")));
    setState([asset("clip-0", PROXY_READY)], true);
    await screen.rerender(panel());
    expect(state.urlVariants.at(-1)).toBe("original");
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("pause")));
    await expect.poll(() => state.urlVariants.at(-1)).toBe("proxy");
  });

  it("plays the proxy once it is ready, after the original failed to decode", async () => {
    setState([asset("clip-0")], true);
    state.urlVariants = [];
    await using screen = await renderPanel();
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("error")));
    await act(async () => (await videoOf(screen)).dispatchEvent(new Event("error")));
    await expect.element(screen.getByText("Video unavailable")).toBeVisible();
    setState([asset("clip-0", PROXY_READY)], true);
    await screen.rerender(panel());
    await expect.element(screen.getByLabelText("clip-0.mov", { exact: true })).toBeInTheDocument();
    expect(state.urlVariants.at(-1)).toBe("proxy");
    expect(screen.getByText("Video unavailable").query()).toBeNull();
  });

  it("shows the edit on a timeline under the player, and a click there seeks the player", async () => {
    setState([asset("clip-0")], true);
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    const seeks: number[] = [];
    const stop = subscribePlayerSeek(projectKey, (frame) => seeks.push(frame));
    try {
      await using screen = await renderPanel();
      const timeline = screen.getByRole("region", { name: "Timeline" });
      await expect.element(timeline).toBeVisible();
      for (const kind of ["Overlays", "Video", "Captions", "Sound effects", "Music"]) {
        await expect
          .element(timeline.getByRole("list", { name: new RegExp(`^${kind} track`) }))
          .toBeInTheDocument();
      }
      await expect
        .element(timeline.getByRole("listitem", { name: /^a, from 0:00/u }))
        .toBeVisible();
      const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
      const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
      const ppf = Number(scroller.dataset.pxPerFrame);
      await userEvent.click(ruler, { position: { x: 12.5 * ppf, y: 10 } });
      expect(seeks.at(-1)).toBe(12);
    } finally {
      stop();
    }
  });

  // S7V-034: timeline edits go through edit.apply (origin timeline) and the toolbar's undo.
  it("splits through edit.apply, undoes from the toolbar, and says when the edit changed", async () => {
    setState([asset("clip-0")], true);
    state.edit =
      state.edit._tag === "ready"
        ? { _tag: "ready", snapshot: { ...state.edit.snapshot, canUndo: true } }
        : state.edit;
    toasts.add.mockReset();
    commands.apply.mockReset();
    commands.undo.mockReset();
    commands.apply.mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new EditConflict({ baseRevision: 1, currentRevision: 2 })),
    });
    commands.undo.mockResolvedValueOnce({
      _tag: "Success",
      value: { revision: 2, document: {}, canUndo: false, canRedo: true },
    });
    await using screen = await renderPanel();
    const toolbar = screen.getByRole("toolbar", { name: "Timeline editing" });
    await expect.element(toolbar).toBeVisible();
    const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
    const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
    const ppf = Number(scroller.dataset.pxPerFrame);
    await userEvent.click(ruler, { position: { x: 12.5 * ppf, y: 10 } });
    await toolbar.getByRole("button", { name: "Split at the playhead" }).click();
    await vi.waitFor(() =>
      expect(commands.apply).toHaveBeenCalledWith({
        environmentId: EnvironmentId.make("env-1"),
        input: {
          projectId,
          baseRevision: 1,
          origin: "timeline",
          ops: [{ _tag: "splitItem", itemId: "a", atFrame: 12 }],
        },
      }),
    );
    await vi.waitFor(() =>
      expect(toasts.add).toHaveBeenCalledWith({ type: "info", title: CHANGED_ELSEWHERE_NOTICE }),
    );
    await toolbar.getByRole("button", { name: "Undo" }).click();
    await vi.waitFor(() =>
      expect(commands.undo).toHaveBeenCalledWith({
        environmentId: EnvironmentId.make("env-1"),
        input: { projectId },
      }),
    );
    await expect
      .element(toolbar.getByRole("button", { name: "Redo" }))
      .toHaveAttribute("aria-disabled", "true");
  });

  // S7V-101: the Editor owns its keys; the composer's type-to-focus takes them only outside it.
  it("splits on S and undoes on Mod+Z after a click on the timeline; S in the composer types", async () => {
    setState([asset("clip-0")], true);
    state.edit =
      state.edit._tag === "ready"
        ? { _tag: "ready", snapshot: { ...state.edit.snapshot, canUndo: true } }
        : state.edit;
    commands.apply.mockReset();
    commands.undo.mockReset();
    commands.apply.mockResolvedValue({ _tag: "Success", value: { revision: 2 } });
    commands.undo.mockResolvedValue({
      _tag: "Success",
      value: { revision: 3, document: {}, canUndo: false, canRedo: true },
    });
    const composer = document.createElement("textarea");
    composer.setAttribute("aria-label", "Composer");
    document.body.append(composer);
    // The chat's type-to-focus as useChatShortcuts runs it: a window capture listener.
    const redirect = (event: KeyboardEvent) => {
      if (!shouldTypeToFocusComposer(event)) return;
      event.preventDefault();
      event.stopPropagation();
      composer.value += event.key;
    };
    window.addEventListener("keydown", redirect, true);
    try {
      await using screen = await renderPanel();
      await expect.element(screen.getByRole("region", { name: "Timeline" })).toBeVisible();
      const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
      const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
      const ppf = Number(scroller.dataset.pxPerFrame);
      await userEvent.click(ruler, { position: { x: 12.5 * ppf, y: 10 } });
      expect(scroller.contains(document.activeElement)).toBe(true);
      await userEvent.keyboard("s");
      await vi.waitFor(() =>
        expect(commands.apply).toHaveBeenCalledWith({
          environmentId: EnvironmentId.make("env-1"),
          input: {
            projectId,
            baseRevision: 1,
            origin: "timeline",
            ops: [{ _tag: "splitItem", itemId: "a", atFrame: 12 }],
          },
        }),
      );
      await userEvent.keyboard("{Meta>}z{/Meta}");
      await vi.waitFor(() => expect(commands.undo).toHaveBeenCalledTimes(1));
      expect(composer.value).toBe("");

      await userEvent.click(composer);
      await userEvent.keyboard("s");
      expect(composer.value).toBe("s");
      composer.blur();
      await userEvent.keyboard("a");
      expect(composer.value).toBe("sa");
      expect(commands.apply).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", redirect, true);
      composer.remove();
    }
  });

  // S7V-038: text edits take the same edit.apply path, with origin transcript.
  it("cuts words from the Transcript tab through edit.apply, origin transcript", async () => {
    setState([asset("clip-0")], true);
    const word = (text: string, startFrame: number, endFrame: number) => ({
      text,
      startFrame,
      endFrame,
      confidence: 0.9,
      speaker: "S1",
    });
    state.transcript = {
      _tag: "ready",
      transcript: {
        transcriptVersion: 1,
        mediaFingerprint: { sha256: "0".repeat(64), size: 1 },
        model: "test",
        revision: "test",
        fps: FPS,
        durationFrames: 300,
        words: [word("one", 12, 18), word("two", 22, 28), word("three", 32, 38)],
        createdAt: "2026-11-08T00:00:00Z",
      },
    };
    commands.apply.mockReset();
    commands.apply.mockResolvedValueOnce({
      _tag: "Success",
      value: { revision: 2, document: {}, canUndo: true, canRedo: false },
    });
    try {
      await using screen = await renderPanel();
      await screen.getByRole("tab", { name: "Transcript" }).click();
      const one = screen.getByRole("option", { name: "one" });
      await expect.element(one).toBeVisible();
      await one.click();
      await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}{Delete}");
      // "one" starts the clip: the cut runs from its first frame to "three"'s air.
      await vi.waitFor(() =>
        expect(commands.apply).toHaveBeenCalledWith({
          environmentId: EnvironmentId.make("env-1"),
          input: {
            projectId,
            baseRevision: 1,
            origin: "transcript",
            ops: [
              { _tag: "splitItem", itemId: "a", atFrame: 19, newItemId: "vt1" },
              { _tag: "deleteItem", itemIds: ["a"], ripple: true },
            ],
          },
        }),
      );
    } finally {
      state.transcript = { _tag: "loading" };
    }
  });

  it("hides the timeline playhead while a clip previews, and a click goes back to the edit", async () => {
    setState([asset("clip-0")], true);
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    useEditPlayerStore.getState().setSource(projectKey, { kind: "clip", mediaId: "clip-0" });
    await using screen = await renderPanel();
    await expect.element(screen.getByText("Clip: clip-0.mov")).toBeVisible();
    const playhead = document.querySelector<HTMLElement>("[data-testid=timeline-playhead]")!;
    await expect.poll(() => playhead.hidden).toBe(true);
    const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
    await userEvent.click(ruler, { position: { x: 30, y: 10 } });
    await expect.element(screen.getByText("Clip: clip-0.mov")).not.toBeInTheDocument();
    expect(useEditPlayerStore.getState().sourceByProjectKey[projectKey]).toEqual({ kind: "edit" });
    await expect.poll(() => playhead.hidden).toBe(false);
  });

  it("previews a version read only, with a bar back to the main version", async () => {
    setState([asset("clip-0")], true);
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    if (state.edit._tag !== "ready") throw new Error("edit not ready");
    const older = {
      ...state.edit.snapshot.document,
      tracks: [
        {
          kind: "video" as const,
          id: "v1",
          items: [{ id: "a", media: "clip-0", start: 0, duration: 90, in: 0 }],
        },
      ],
    };
    useEditPlayerStore.getState().setSource(projectKey, { kind: "version", n: 2, document: older });
    await using screen = await renderPanel();
    await expect.element(screen.getByRole("status").getByText("Previewing v2")).toBeVisible();
    await expect.element(await videoOf(screen)).toBeInTheDocument();
    // Export would write the current edit, so it waits until the preview ends.
    expect(screen.getByRole("button", { name: "Export" }).query()).toBeNull();
    expect(screen.getByRole("button", { name: "Export for editors" }).query()).toBeNull();
    const playhead = document.querySelector<HTMLElement>("[data-testid=timeline-playhead]")!;
    await expect.poll(() => playhead.hidden).toBe(true);
    await screen.getByRole("button", { name: "Back to main" }).click();
    expect(useEditPlayerStore.getState().sourceByProjectKey[projectKey]).toEqual({ kind: "edit" });
    await expect.element(screen.getByText("Previewing v2")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
    expect(commands.start).not.toHaveBeenCalled();
  });

  // S7V-087: the timeline shows the main edit while vN plays, so it must not edit it.
  it("leaves the timeline read-only while a version previews: no edit, and a press goes back to main", async () => {
    setState([asset("clip-0")], true);
    const projectKey = scopedProjectKey({ environmentId: EnvironmentId.make("env-1"), projectId });
    if (state.edit._tag !== "ready") throw new Error("edit not ready");
    commands.apply.mockReset();
    await using screen = await renderPanel();
    await expect.element(screen.getByRole("toolbar", { name: "Timeline editing" })).toBeVisible();
    const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
    const clip = () => document.querySelector<HTMLElement>('[data-timeline-item="a"]')!;
    const at = (frame: number) => {
      const rect = clip().getBoundingClientRect();
      const ppf = Number(scroller.dataset.pxPerFrame);
      return { x: rect.left + frame * ppf, y: rect.top + rect.height / 2 };
    };
    const pointer = (type: string, target: EventTarget, frame: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          button: 0,
          clientX: at(frame).x,
          clientY: at(frame).y,
          bubbles: true,
          cancelable: true,
          metaKey: true,
        }),
      );
    const key = (name: string) =>
      scroller.dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
      );
    // Select the clip on the main edit, then preview v2: the selection must not act on main.
    pointer("pointerdown", clip(), 15);
    pointer("pointerup", window.document, 15);
    await expect.poll(() => clip().dataset.selected).toBe("true");
    useEditPlayerStore.getState().setSource(projectKey, {
      kind: "version",
      n: 2,
      document: state.edit.snapshot.document,
    });
    await expect.element(screen.getByRole("status").getByText("Previewing v2")).toBeVisible();
    key("Delete");
    key("Backspace");
    key("s");
    await act(async () => {});
    expect(commands.apply).not.toHaveBeenCalled();
    // A drag on the clip moves nothing; the press goes back to the main edit.
    pointer("pointerdown", clip(), 15);
    for (let frame = 15; frame <= 25; frame++) pointer("pointermove", window.document, frame);
    pointer("pointerup", window.document, 25);
    await act(async () => {});
    expect(commands.apply).not.toHaveBeenCalled();
    expect(useEditPlayerStore.getState().sourceByProjectKey[projectKey]).toEqual({ kind: "edit" });
    await expect.element(screen.getByText("Previewing v2")).not.toBeInTheDocument();
  });

  describe("Versions first, Media last, drop anywhere (S7V-076)", () => {
    /** The desktop app, whose files have paths; each drop test starts with no calls recorded. */
    const withDesktop = () => {
      commands.plan.mockReset();
      toasts.add.mockReset();
      window.desktopBridge = {
        getPathForFile: (file: File) => `/Users/me/Movies/${file.name}`,
      } as unknown as NonNullable<typeof window.desktopBridge>;
      return { [Symbol.dispose]: () => delete window.desktopBridge };
    };
    const drag = async (target: Element, file: File, type: "dragover" | "drop") => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      await act(() => {
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      });
    };
    const clip = () => new File(["x"], "take-2.mov", { type: "video/quicktime" });

    // S7V-083: Comments sits second, after Versions.
    it("tabs are Versions, Comments, Transcript, Media with Versions first", async () => {
      setState([asset("clip-0")], true);
      await using screen = await renderPanel();
      const tabs = screen.getByRole("tablist", { name: "Editor views" }).getByRole("tab").all();
      expect(tabs.map((tab) => tab.element().textContent)).toEqual([
        "Versions",
        "Comments",
        "Transcript",
        "Media",
      ]);
      await expect.element(tabs[0]!).toHaveAttribute("aria-selected", "true");
      await expect.element(screen.getByRole("tabpanel", { name: "Versions" })).toBeVisible();
      expect(document.getElementById("editor-tabpanel-media")!.hidden).toBe(true);
      expect(screen.getByRole("tab", { name: "Assets" }).query()).toBeNull();
    });

    it("drop on the player imports the file, with an overlay while dragging", async () => {
      setState([asset("clip-0")], true);
      using _desktop = withDesktop();
      commands.plan.mockResolvedValueOnce({
        _tag: "Failure",
        cause: Cause.fail(new Error("stop")),
      });
      await using screen = await renderPanel();
      const player = await videoOf(screen);
      await drag(player, clip(), "dragover");
      await expect
        .element(screen.getByText(DROP_OVERLAY_TEXT, { exact: true }).first())
        .toBeVisible();
      await drag(player, clip(), "drop");
      await vi.waitFor(() =>
        expect(commands.plan).toHaveBeenCalledWith({
          environmentId: EnvironmentId.make("env-1"),
          input: { projectId, sourcePaths: ["/Users/me/Movies/take-2.mov"] },
        }),
      );
      expect(screen.getByText(DROP_OVERLAY_TEXT, { exact: true }).query()).toBeNull();
    });

    it("drop on the tabs or the timeline imports the file too", async () => {
      setState([asset("clip-0")], true);
      using _desktop = withDesktop();
      commands.plan.mockResolvedValue({ _tag: "Failure", cause: Cause.fail(new Error("stop")) });
      await using screen = await renderPanel();
      await drag(screen.getByRole("tablist", { name: "Editor views" }).element(), clip(), "drop");
      await drag(document.querySelector("[data-timeline-ruler]")!, clip(), "drop");
      await vi.waitFor(() => expect(commands.plan).toHaveBeenCalledTimes(2));
    });

    it("a file dropped on the Media list is imported once", async () => {
      setState([], false);
      using _desktop = withDesktop();
      commands.plan.mockResolvedValue({ _tag: "Failure", cause: Cause.fail(new Error("stop")) });
      await using screen = await renderPanel();
      await screen.getByRole("tab", { name: "Media" }).click();
      const list = page.elementLocator(document.getElementById("editor-tabpanel-media")!);
      await drag(list.getByText("No clips yet.").element(), clip(), "drop");
      await vi.waitFor(() => expect(commands.plan).toHaveBeenCalled());
      expect(commands.plan).toHaveBeenCalledTimes(1);
    });

    it("drop of a non-media file is refused plainly", async () => {
      setState([asset("clip-0")], true);
      using _desktop = withDesktop();
      await using screen = await renderPanel();
      const notes = new File(["x"], "notes.txt", { type: "text/plain" });
      await drag(screen.getByRole("tablist", { name: "Editor views" }).element(), notes, "drop");
      expect(toasts.add).toHaveBeenCalledWith({
        type: "warning",
        title: "Only video and audio files can be added",
        description: "Not added: notes.txt",
      });
      expect(commands.plan).not.toHaveBeenCalled();
    });

    describe("room for the Versions list in a video project", () => {
      const SHOTS = "../../../../../test-results/S7V-076";
      const at = (minute: number) => Date.UTC(2026, 10, 9, 10, minute);
      const versions: ProjectVersionsState = {
        _tag: "ready",
        versions: [
          {
            n: 6,
            revision: 7,
            at: at(9),
            author: "assistant",
            changes: ["Removed 14.2 s of silence in 26 cuts"],
            current: true,
          },
          ...[5, 4, 3, 2, 1].map((n) => ({
            n,
            revision: n + 1,
            at: at(n),
            author: n % 2 === 0 ? ("you" as const) : ("assistant" as const),
            ...(n === 4 ? { tag: "tight cut" } : {}),
            changes: [n === 2 ? "Added captions" : `Trimmed clip ${n}`],
            current: false,
          })),
        ],
      };
      /**
       * The app at its window size: the project sidebar (255 px), then the chat, then the right
       * panel's tab bar (52 px) over the Editor, at 60% beside the chat.
       */
      const layout = () =>
        render(
          <div className="flex h-screen w-screen bg-background text-foreground">
            <div className="w-[255px] shrink-0 border-r text-sm text-muted-foreground">
              Sidebar (stand-in)
            </div>
            <div className="flex min-w-0 flex-1">
              <div className="flex min-w-0 flex-1 items-center justify-center border-r text-sm text-muted-foreground">
                Chat column (stand-in)
              </div>
              <div className="flex h-full flex-col" style={{ width: "60%" }}>
                <div className="flex h-[52px] shrink-0 items-center border-b px-3 text-sm text-muted-foreground">
                  Panel tabs (stand-in)
                </div>
                <div className="min-h-0 flex-1">{panel()}</div>
              </div>
            </div>
          </div>,
          { router: false },
        );
      const inside = (inner: DOMRect, outer: DOMRect) =>
        inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      /**
       * The viewer chose the timeline's tracks with the chevron (S7V-122). The S7V-101 cases below
       * pin the column with the tracks shown; six versions would otherwise fold the timeline,
       * which the S7V-122 cases cover.
       */
      const withTracks = () => {
        localStorage.setItem(SHOW_TRACKS_KEY, "true");
        return { [Symbol.dispose]: () => localStorage.removeItem(SHOW_TRACKS_KEY) };
      };
      const withCanvas = (canvas: { width: number; height: number }) => {
        const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
        state.edit = {
          _tag: "ready",
          snapshot: { ...ready.snapshot, document: { ...ready.snapshot.document, canvas } },
        };
      };

      // S7V-101: the player's box follows the canvas and keeps 45% of the Editor; the tabs and
      // the timeline give way. A 16:9 picture fills the width, its area keeps the share.
      it.each([
        [1440, 900, "9:16", { width: 1080, height: 1920 }],
        [1180, 760, "9:16", { width: 1080, height: 1920 }],
        [1440, 900, "1:1", { width: 1080, height: 1080 }],
        [1180, 760, "1:1", { width: 1080, height: 1080 }],
        [1440, 900, "16:9", { width: 1920, height: 1080 }],
        [1180, 760, "16:9", { width: 1920, height: 1080 }],
      ] as const)(
        "gives the player its share at %ix%i with a %s canvas",
        async (w, h, _, canvas) => {
          await page.viewport(w, h);
          using _tracks = withTracks();
          setState([asset("clip-0")], true);
          withCanvas(canvas);
          state.versions = versions;
          try {
            await using screen = await layout();
            await expect.element(screen.getByText("Main", { exact: true })).toBeVisible();
            const picture = (await videoOf(screen)).closest<HTMLElement>("[data-canvas]")!;
            expect(picture.dataset.canvas).toBe(`${canvas.width}x${canvas.height}`);
            const editor = box("[data-testid=editor-panel]");
            const share = PLAYER_SHARE * editor.height;
            const shown = () => picture.getBoundingClientRect();
            await expect
              .poll(() => shown().width / shown().height)
              .toBeCloseTo(canvas.width / canvas.height, 1);
            if (canvas.height >= canvas.width) {
              await expect.poll(() => shown().height).toBeGreaterThanOrEqual(share - 0.5);
            } else {
              // The picture fills (nearly) the width; its area keeps the share.
              await expect
                .poll(() => shown().width)
                .toBeGreaterThanOrEqual((editor.width - 16) * 0.95);
              expect(box("[data-testid=editor-player-area]").height).toBeGreaterThanOrEqual(share);
            }
            // Nothing overlaps, and the timeline stays in the panel with its video row shown.
            const area = box("[data-testid=editor-player-area]");
            const tabs = box("[role=tablist]");
            const timeline = box("[data-testid=editor-timeline]");
            expect(area.bottom).toBeLessThanOrEqual(tabs.top);
            expect(tabs.bottom).toBeLessThanOrEqual(timeline.top);
            expect(inside(timeline, editor)).toBe(true);
            const videoRow = [...document.querySelectorAll("[data-testid=editor-timeline] *")].find(
              (node) => node.childElementCount === 0 && node.textContent === "Video",
            )!;
            expect(inside(videoRow.getBoundingClientRect(), timeline)).toBe(true);
          } finally {
            state.versions = { _tag: "loading" };
          }
        },
      );

      // S7V-101: with the export row, the old-versions banner (S7V-050), the speech prompt and,
      // in the worst case, a refused change: only whole notices show, the refusal first, and the
      // rest wait behind "Show N more notices". Closed, the timeline keeps its video row (unless the
      // refusal needs the room); opened, its toolbar and ruler. The player keeps its share.
      it.each([
        [1440, 900, "with a refused change", "9:16"],
        [1180, 760, "with a refused change", "9:16"],
        [1440, 900, "without one", "9:16"],
        [1180, 760, "without one", "9:16"],
        [1180, 760, "without one", "16:9"],
      ] as const)(
        "fits whole notices and keeps the column inside at %ix%i, %s, %s",
        async (w, h, which, shape) => {
          await page.viewport(w, h);
          using _tracks = withTracks();
          setState([asset("clip-0")], true);
          withCanvas(
            shape === "9:16" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 },
          );
          const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
          const refused = which === "with a refused change";
          const notice =
            "The edit was changed outside the app and could not be read. That change was not kept; the edit is back to its last saved version.";
          state.edit = {
            _tag: "ready",
            snapshot: {
              ...ready.snapshot,
              ...(refused ? { notice } : {}),
              cleanup: { versions: 64, bytes: 260_000_000 },
            },
          };
          state.versions = versions;
          state.speech = {
            profiles: {
              default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
              light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
            },
            recommended: "default",
            consent: "unasked",
            loadedProfile: null,
          } as TranscribeModelsStatus;
          useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
          const exportKey = latestExportStorageKey({
            environmentId: EnvironmentId.make("env-1"),
            projectId,
          });
          localStorage.setItem(
            exportKey,
            JSON.stringify({
              path: "exports/reel.mp4",
              durationFrames: 3660,
              fps: FPS,
              width: 1080,
              height: 1920,
            }),
          );
          try {
            await using screen = await layout();
            await expect.element(screen.getByText(SPEECH_MODEL_PROMPT)).toBeInTheDocument();
            await expect.element(screen.getByTestId("export-result")).toBeVisible();
            await expect
              .element(screen.getByRole("region", { name: "Old versions" }))
              .toBeInTheDocument();
            const editor = box("[data-testid=editor-panel]");
            const whole = (element: Element) => {
              const rect = element.getBoundingClientRect();
              return inside(rect, editor) && rect.height > 0;
            };
            /** Every notice is either wholly in view or wholly out of it, never cut. */
            const noticesWhole = () => {
              const scroller = box("[data-testid=editor-notices-scroller]");
              return [...document.querySelector("[data-testid=editor-notices]")!.children].every(
                (child) => {
                  const rect = child.getBoundingClientRect();
                  const overlaps =
                    rect.bottom > scroller.top + 0.5 && rect.top < scroller.bottom - 0.5;
                  return !overlaps || inside(rect, scroller);
                },
              );
            };
            const timelineHeight = () => box("[data-testid=editor-timeline]").height;
            const checkColumn = async (minTimeline: number) => {
              // A 9:16 picture keeps the share itself; a 16:9 one fills the width, and its area
              // keeps the share.
              const share =
                shape === "9:16"
                  ? () =>
                      (
                        screen.container.querySelector("[data-canvas]") as HTMLElement
                      ).getBoundingClientRect().height
                  : () => box("[data-testid=editor-player-area]").height;
              await expect.poll(share).toBeGreaterThanOrEqual(PLAYER_SHARE * editor.height - 0.5);
              await expect
                .poll(() => box("[data-testid=editor-timeline]").bottom)
                .toBeLessThanOrEqual(editor.bottom - 7.5);
              await expect.poll(timelineHeight).toBeGreaterThanOrEqual(minTimeline);
              expect(noticesWhole()).toBe(true);
            };
            if (refused) {
              const refusal = screen.getByText(notice).element().closest("[role=status]")!;
              expect(whole(refusal)).toBe(true);
              const first = document.querySelector(
                "[data-testid=editor-notices]",
              )!.firstElementChild;
              expect(first?.contains(refusal)).toBe(true);
            }
            // Closed: the timeline keeps its video row, unless the refusal needs the room.
            await checkColumn(refused ? 56 : 152);
            /** The notices wholly in view. */
            const inView = () => {
              const scroller = box("[data-testid=editor-notices-scroller]");
              return [...document.querySelectorAll<HTMLElement>("[data-notice]")].filter(
                (notice) => {
                  const rect = notice.getBoundingClientRect();
                  return (
                    notice.offsetHeight > 0 &&
                    inside(rect, scroller) &&
                    rect.bottom <= scroller.bottom + 0.5
                  );
                },
              );
            };
            /** The notices up but out of view: each must be inert, so Tab never reaches it. */
            const outOfView = () =>
              [...document.querySelectorAll<HTMLElement>("[data-notice]")].filter(
                (notice) => notice.offsetHeight > 0 && !inView().includes(notice),
              );
            expect(outOfView().every((notice) => notice.inert)).toBe(true);
            if (w === 1180 && which === "without one") {
              // The common state at 1180x760: both long-lived notices wait behind the cue.
              expect(outOfView()).toHaveLength(2);
            }
            const cue = document.querySelector<HTMLElement>(
              "[data-testid=editor-notices-cue] button",
            );
            if (cue !== null) {
              expect(cue.textContent).toMatch(/^Show \d more notices?$/u);
              expect(cue.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
              const before = inView();
              await screen.getByRole("button", { name: /^Show \d more notices?$/u }).click();
              // Opening shows at least the next whole notice (beside the others, or in their place
              // when they can't share the room), and focus goes to it.
              const opened = () => inView().filter((notice) => !before.includes(notice));
              await expect.poll(() => opened().length).toBeGreaterThan(0);
              await expect.poll(() => document.activeElement).toBe(opened()[0]);
              // The way back stays, a 28 px icon button, even when every notice fits.
              const fewer = screen.getByRole("button", { name: /^Show fewer notices/u });
              await expect.element(fewer).toBeVisible();
              const fewerBox = fewer.element().getBoundingClientRect();
              expect(Math.min(fewerBox.width, fewerBox.height)).toBeGreaterThanOrEqual(28);
              // Opened: still whole notices, the rest inert and counted on "Show fewer notices",
              // and the timeline keeps its toolbar and ruler.
              await checkColumn(56);
              expect(outOfView().every((notice) => notice.inert)).toBe(true);
              const left = document.querySelector("[data-testid=editor-notices-left]");
              const left_ = outOfView().length;
              if (left_ > 0) {
                expect(left?.textContent?.startsWith(`+${left_}`)).toBe(true);
                // The count is in the button's name and tooltip, in words.
                await expect
                  .element(fewer)
                  .toHaveAccessibleName(
                    `Show fewer notices · ${left_} more: close one to see ${left_ === 1 ? "it" : "them"}`,
                  );
              } else {
                expect(left).toBeNull();
                await expect.element(fewer).toHaveAccessibleName("Show fewer notices");
              }
              await fewer.click();
              await expect.poll(() => inView()).toEqual(before);
              await expect
                .poll(() => document.activeElement?.textContent ?? "")
                .toMatch(/^Show \d more notices?$/u);
            }
            const hint = document.querySelector("[data-testid=editor-tabs-hint]");
            if (hint !== null) {
              // With the arrow beside the tabs (S7V-122), the hint points at it instead.
              const arrow = screen.getByRole("button", { name: "Show more rows" }).query();
              expect(hint.textContent).toMatch(
                arrow === null
                  ? /^Close a notice above or make the window taller to see Versions\.$/u
                  : /^Click the arrow( beside the tabs)? \(Show more rows\) to see Versions\.$/u,
              );
              expect(hint.scrollHeight).toBeLessThanOrEqual(hint.clientHeight + 1);
              expect(whole(hint)).toBe(true);
            }
            await page.screenshot({
              path: `../../../../../test-results/s7v-101/tests-notices-${refused ? "refused" : "common"}-${w}x${h}.png`,
            });
          } finally {
            state.versions = { _tag: "loading" };
            state.speech = null;
            useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
            localStorage.removeItem(exportKey);
          }
        },
      );

      // S7V-122: a folded timeline leaves the notices' rules alone. Six versions fold the
      // timeline; the same notices wait behind the cue as with the tracks shown, and opening
      // them still shows whole notices above the player's share.
      it("keeps the notices' rules while a list folds the timeline", async () => {
        await page.viewport(1440, 900);
        setState([asset("clip-0")], true);
        withCanvas({ width: 1080, height: 1920 });
        const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
        state.edit = {
          _tag: "ready",
          snapshot: { ...ready.snapshot, cleanup: { versions: 64, bytes: 260_000_000 } },
        };
        state.versions = versions;
        state.speech = {
          profiles: {
            default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
            light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
          },
          recommended: "default",
          consent: "unasked",
          loadedProfile: null,
        } as TranscribeModelsStatus;
        useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
        const exportKey = latestExportStorageKey({
          environmentId: EnvironmentId.make("env-1"),
          projectId,
        });
        localStorage.setItem(
          exportKey,
          JSON.stringify({
            path: "exports/reel.mp4",
            durationFrames: 3660,
            fps: FPS,
            width: 1080,
            height: 1920,
          }),
        );
        /** Which notices show, which wait (inert), and what the cue says. */
        const notices = () =>
          JSON.stringify({
            up: [...document.querySelectorAll<HTMLElement>("[data-notice]")].map((notice) =>
              notice.offsetHeight > 0 ? notice.inert : null,
            ),
            cue:
              document.querySelector("[data-testid=editor-notices-cue] button")?.textContent ??
              null,
          });
        try {
          let withTracksNotices: string;
          {
            using _tracks = withTracks();
            await using screen = await layout();
            await expect.element(screen.getByText(SPEECH_MODEL_PROMPT)).toBeInTheDocument();
            await expect.element(screen.getByTestId("export-result")).toBeVisible();
            withTracksNotices = notices();
            expect(withTracksNotices).toContain("Show 2 more notices");
          }
          await using screen = await layout();
          await expect.element(screen.getByText(SPEECH_MODEL_PROMPT)).toBeInTheDocument();
          await expect.poll(() => box("[data-testid=editor-timeline]").height).toBe(56);
          await expect.poll(notices).toBe(withTracksNotices);
          await screen.getByRole("button", { name: /^Show \d more notices?$/u }).click();
          await expect
            .element(screen.getByRole("button", { name: /^Show fewer notices/u }))
            .toBeVisible();
          const editor = box("[data-testid=editor-panel]");
          const picture = (
            screen.container.querySelector("[data-canvas]") as HTMLElement
          ).getBoundingClientRect();
          expect(picture.height).toBeGreaterThanOrEqual(PLAYER_SHARE * editor.height - 0.5);
          expect(box("[data-testid=editor-timeline]").bottom).toBeLessThanOrEqual(editor.bottom);
        } finally {
          state.versions = { _tag: "loading" };
          state.speech = null;
          useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
          localStorage.removeItem(exportKey);
        }
      });

      // S7V-101: opened is tied to the notices it opened; one arriving later doesn't open at once.
      it("closes the notices when their set changes, and the same set coming back stays closed", async () => {
        await page.viewport(1180, 760);
        setState([asset("clip-0")], true);
        withCanvas({ width: 1080, height: 1920 });
        const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
        state.edit = {
          _tag: "ready",
          snapshot: { ...ready.snapshot, cleanup: { versions: 64, bytes: 260_000_000 } },
        };
        state.speech = {
          profiles: {
            default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
            light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
          },
          recommended: "default",
          consent: "unasked",
          loadedProfile: null,
        } as TranscribeModelsStatus;
        useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
        const layoutUi = () => (
          <div className="flex h-screen w-screen bg-background text-foreground">
            <div className="w-[255px] shrink-0 border-r">Sidebar (stand-in)</div>
            <div className="flex min-w-0 flex-1">
              <div className="flex min-w-0 flex-1 border-r">Chat column (stand-in)</div>
              <div className="flex h-full flex-col" style={{ width: "60%" }}>
                <div className="flex h-[52px] shrink-0 items-center border-b px-3">
                  Panel tabs (stand-in)
                </div>
                <div className="min-h-0 flex-1">{panel()}</div>
              </div>
            </div>
          </div>
        );
        try {
          await using screen = await render(layoutUi(), { router: false });
          const notice = "That change was not kept; the edit is back to its last saved version.";
          const withRevision = (refused: boolean) => {
            const current = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
            const { notice: _old, ...rest } = current.snapshot;
            state.edit = {
              _tag: "ready",
              snapshot: {
                ...rest,
                revision: current.snapshot.revision + 1,
                ...(refused ? { notice } : {}),
              },
            };
          };
          const closed = async () => {
            await expect
              .element(screen.getByRole("button", { name: /^Show \d more notices?$/u }))
              .toBeVisible();
            expect(screen.getByRole("button", { name: /^Show fewer notices/u }).query()).toBeNull();
          };
          // Refused change, old versions and the speech prompt; open them.
          withRevision(true);
          await screen.rerender(layoutUi());
          await expect.element(screen.getByText(notice)).toBeInTheDocument();
          await screen.getByRole("button", { name: /^Show \d more notices?$/u }).click();
          await expect
            .element(screen.getByRole("button", { name: /^Show fewer notices/u }))
            .toBeVisible();
          // The refusal goes: the set changed, so the notices close, and focus (which was on the
          // notice that opened) moves to the first notice now in view, not out of the notices.
          withRevision(false);
          await screen.rerender(layoutUi());
          await closed();
          const firstInView = () =>
            [...document.querySelectorAll<HTMLElement>("[data-notice]")].find(
              (notice) => notice.offsetHeight > 0 && !notice.inert,
            ) ?? document.querySelector<HTMLElement>("[data-testid=editor-notices-cue] button");
          await expect.poll(() => document.activeElement).toBe(firstInView());
          // It comes back: the same set as when they were opened, but they stay closed, and the
          // refusal is in view, not hidden behind a count.
          withRevision(true);
          await screen.rerender(layoutUi());
          await closed();
          const refusal = screen
            .getByText(notice)
            .element()
            .closest("[data-notice]") as HTMLElement;
          const refusalInView = () => {
            const scroller = document
              .querySelector("[data-testid=editor-notices-scroller]")!
              .getBoundingClientRect();
            const rect = refusal.getBoundingClientRect();
            return (
              !refusal.inert &&
              rect.top >= scroller.top - 0.5 &&
              rect.bottom <= scroller.bottom + 0.5
            );
          };
          await expect.poll(refusalInView).toBe(true);
        } finally {
          state.speech = null;
          useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
        }
      });

      // S7V-101: the notices closing on a new set moves focus only when it was in them.
      it("leaves focus alone when it is outside the notices and their set changes", async () => {
        await page.viewport(1180, 760);
        setState([asset("clip-0")], true);
        withCanvas({ width: 1080, height: 1920 });
        const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
        state.edit = {
          _tag: "ready",
          snapshot: { ...ready.snapshot, cleanup: { versions: 64, bytes: 260_000_000 } },
        };
        state.speech = {
          profiles: {
            default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
            light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
          },
          recommended: "default",
          consent: "unasked",
          loadedProfile: null,
        } as TranscribeModelsStatus;
        useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
        const layoutUi = () => (
          <div className="flex h-screen w-screen bg-background text-foreground">
            <div className="w-[255px] shrink-0 border-r">Sidebar (stand-in)</div>
            <div className="flex min-w-0 flex-1">
              <div className="flex min-w-0 flex-1 border-r">Chat column (stand-in)</div>
              <div className="flex h-full flex-col" style={{ width: "60%" }}>
                <div className="flex h-[52px] shrink-0 items-center border-b px-3">
                  Panel tabs (stand-in)
                </div>
                <div className="min-h-0 flex-1">{panel()}</div>
              </div>
            </div>
          </div>
        );
        try {
          await using screen = await render(layoutUi(), { router: false });
          // Old versions and the speech prompt; open them.
          await screen.getByRole("button", { name: /^Show \d more notices?$/u }).click();
          await expect
            .element(screen.getByRole("button", { name: /^Show fewer notices/u }))
            .toBeVisible();
          // The user moves on to another Editor control, outside the notices.
          const exportButton = screen
            .getByRole("button", { name: "Export" })
            .element() as HTMLElement;
          await expect.poll(() => document.activeElement?.closest("[data-notice]")).not.toBeNull();
          exportButton.focus();
          expect(document.activeElement).toBe(exportButton);
          // A refused change arrives: the set changes and the notices close, but focus stays put.
          const current = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
          state.edit = {
            _tag: "ready",
            snapshot: {
              ...current.snapshot,
              revision: current.snapshot.revision + 1,
              notice: "That change was not kept; the edit is back to its last saved version.",
            },
          };
          // The close's focus move is a frame later: fake the timers and run that frame.
          using _timers = fakeTimers();
          await screen.rerender(layoutUi());
          await expect
            .element(screen.getByRole("button", { name: /^Show \d more notices?$/u }))
            .toBeVisible();
          await act(() => vi.runOnlyPendingTimers());
          expect(document.activeElement).toBe(exportButton);
        } finally {
          state.speech = null;
          useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
        }
      });

      it.each([
        ["dark", 1440, 900],
        ["light", 1440, 900],
        ["dark", 1180, 760],
        ["light", 1180, 760],
      ] as const)(
        "screenshots: layout, Versions with Main, drop overlay (%s, %i)",
        async (theme, w, h) => {
          await page.viewport(w, h);
          document.documentElement.classList.toggle("dark", theme === "dark");
          setState([asset("clip-0")], true);
          state.versions = versions;
          try {
            using _desktop = withDesktop();
            await using screen = await layout();
            await expect.element(screen.getByText("Main", { exact: true })).toBeVisible();
            await expect
              .element(screen.getByRole("button", { name: "Make v5 the main version" }))
              .toBeInTheDocument();
            await page.screenshot({ path: `${SHOTS}/layout-versions-${theme}-${w}.png` });
            await drag(await videoOf(screen), clip(), "dragover");
            await expect
              .element(screen.getByText(DROP_OVERLAY_TEXT, { exact: true }).first())
              .toBeVisible();
            await page.screenshot({ path: `${SHOTS}/drop-overlay-${theme}-${w}.png` });
          } finally {
            state.versions = { _tag: "loading" };
            document.documentElement.classList.remove("dark");
          }
        },
      );

      // S7V-104 AC-7: the version list is one Tab stop, so the timeline is as near with 20
      // versions as with 2; the tabs are one stop too, with the arrows between them.
      it("reaches the timeline in the same Tab presses with 2 or 20 versions", async () => {
        await page.viewport(1440, 900);
        using _tracks = withTracks();
        const presses: number[] = [];
        for (const count of [2, 20]) {
          setState([asset("clip-0")], true);
          state.versions = {
            _tag: "ready",
            versions: Array.from({ length: count }, (_, index) => ({
              n: count - index,
              revision: count - index + 1,
              at: at(index),
              author: "you" as const,
              changes: [`Trimmed clip ${index}`],
              current: index === 0,
            })),
          };
          try {
            await using screen = await layout();
            await expect.element(screen.getByText("Main", { exact: true })).toBeVisible();
            (screen.getByRole("tab", { name: "Versions" }).element() as HTMLElement).focus();
            let steps = 0;
            while (
              document.activeElement?.getAttribute("data-testid") !== "timeline-scroller" &&
              steps < 40
            ) {
              await userEvent.tab();
              steps += 1;
              // No other tab is a stop on the way.
              expect(document.activeElement?.getAttribute("role")).not.toBe("tab");
            }
            expect(document.activeElement?.getAttribute("data-testid")).toBe("timeline-scroller");
            presses.push(steps);
          } finally {
            state.versions = { _tag: "loading" };
          }
        }
        expect(presses[0]).toBe(presses[1]);
        expect(presses[0]).toBeLessThanOrEqual(10);
      });

      it("moves between the Editor's tabs with the arrows, and T jumps to the timeline", async () => {
        await page.viewport(1440, 900);
        using _tracks = withTracks();
        setState([asset("clip-0")], true);
        state.versions = versions;
        try {
          await using screen = await layout();
          const tab = (name: string) => screen.getByRole("tab", { name, exact: true });
          await expect.element(tab("Versions")).toHaveAttribute("tabindex", "0");
          await expect.element(tab("Media")).toHaveAttribute("tabindex", "-1");
          (tab("Versions").element() as HTMLElement).focus();
          await userEvent.keyboard("{ArrowRight}");
          await expect.element(tab("Comments")).toHaveFocus();
          await expect.element(tab("Comments")).toHaveAttribute("aria-selected", "true");
          await userEvent.keyboard("{End}");
          await expect.element(tab("Media")).toHaveFocus();
          await userEvent.keyboard("{ArrowRight}");
          await expect.element(tab("Versions")).toHaveFocus();
          await userEvent.keyboard("{ArrowLeft}");
          await expect.element(tab("Media")).toHaveAttribute("aria-selected", "true");
          await userEvent.keyboard("{Home}");
          await expect.element(tab("Versions")).toHaveAttribute("aria-selected", "true");
          // T from anywhere in the Editor: here, a version row.
          (screen.getByRole("listitem").first().element() as HTMLElement).focus();
          await userEvent.keyboard("t");
          const scroller = document.activeElement as HTMLElement;
          expect(scroller.getAttribute("data-testid")).toBe("timeline-scroller");
          // Its ring is drawn on all four sides, above the sticky ruler and track names.
          const ring = document.querySelector<HTMLElement>("[data-testid=timeline-focus-ring]")!;
          expect(getComputedStyle(ring).display).toBe("block");
          expect(Number(getComputedStyle(ring).zIndex)).toBeGreaterThan(30);
          const [box, drawn] = [scroller.getBoundingClientRect(), ring.getBoundingClientRect()];
          expect([drawn.top, drawn.left, drawn.width]).toEqual([box.top, box.left, box.width]);
          // The timeline says so on hover.
          const hint = document.querySelector<HTMLElement>("[data-timeline-key-hint]")!;
          await userEvent.hover(hint);
          await expect
            .poll(() => document.querySelector("[data-slot=tooltip-popup]")?.textContent ?? null)
            .toBe("Jump to timeline (T)");
        } finally {
          state.versions = { _tag: "loading" };
        }
      });

      // S7V-104 AC-8: the player's buttons and the Editor's icon buttons are 28 px or more.
      it.each([
        [1440, 900],
        [1180, 760],
      ] as const)("gives every icon button a 28 px target at %ix%i", async (w, h) => {
        await page.viewport(w, h);
        using _tracks = withTracks();
        setState([asset("clip-0")], true);
        state.versions = versions;
        try {
          await using screen = await layout();
          await expect.element(screen.getByRole("button", { name: "Play" })).toBeVisible();
          const icons = [
            ...document.querySelectorAll<HTMLElement>("[data-testid=editor-panel] button"),
          ].filter((button) => button.textContent?.trim() === "" && button.querySelector("svg"));
          const names = icons.map((button) => button.getAttribute("aria-label"));
          for (const name of ["Play", "Previous frame", "Next frame", "Split at the playhead"]) {
            expect(names).toContain(name);
          }
          for (const button of icons) {
            const rect = button.getBoundingClientRect();
            expect(rect.width, button.getAttribute("aria-label") ?? "").toBeGreaterThanOrEqual(28);
            expect(rect.height, button.getAttribute("aria-label") ?? "").toBeGreaterThanOrEqual(28);
          }
        } finally {
          state.versions = { _tag: "loading" };
        }
      });

      // S7V-099: captions are shaped in the chat; the header keeps only Export.
      it.each([
        ["dark", 1440, 900],
        ["light", 1440, 900],
        ["dark", 1180, 760],
        ["light", 1180, 760],
      ] as const)("screenshots: the header without caption looks (%s, %i)", async (theme, w, h) => {
        await page.viewport(w, h);
        document.documentElement.classList.toggle("dark", theme === "dark");
        setState([asset("clip-0")], true);
        try {
          await using screen = await layout();
          await expect.element(screen.getByRole("button", { name: "Export" })).toBeVisible();
          expect(screen.getByRole("group", { name: "Caption look" }).query()).toBeNull();
          await page.screenshot({
            path: `../../../../../test-results/s7v-099/editor-${theme}-${w}.png`,
          });
        } finally {
          document.documentElement.classList.remove("dark");
        }
      });
    });
  });
});
