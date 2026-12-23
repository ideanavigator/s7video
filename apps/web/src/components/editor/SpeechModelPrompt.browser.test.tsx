// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/shell";
import {
  EngineJobId,
  EnvironmentId,
  MODELS_MISSING_MESSAGE,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
  type TranscribeModelsStatus,
} from "@t3tools/contracts";
import { DateTime } from "effect";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import type { TranscriptionJobs } from "../../editor/editStore";

const state = vi.hoisted(() => ({
  status: null as TranscribeModelsStatus | null,
  jobs: { transcribe: null, download: null } as TranscriptionJobs,
  /** How many clips the project's Media holds. */
  clips: 1,
}));

/** The status query and jobs stream: setting either re-renders their readers. */
const store = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: Partial<typeof state>) => {
      Object.assign(state, next);
      for (const listener of listeners) listener();
    },
  };
});

const commands = vi.hoisted(() => ({
  download: vi.fn(),
  dismiss: vi.fn(async () => ({ _tag: "Success", value: {} })),
  cancel: vi.fn(async () => ({ _tag: "Success", value: { applied: true } })),
}));

vi.mock(import("../../editor/editStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSpeechModelStatus: () => useSyncExternalStore(store.subscribe, () => state.status),
  useTranscriptionJobs: () => useSyncExternalStore(store.subscribe, () => state.jobs),
  refreshSpeechModelStatus: () => {},
}));
vi.mock(import("../../state/media"), () => ({
  useMediaLibrary: () => {
    const clips = useSyncExternalStore(store.subscribe, () => state.clips);
    return {
      _tag: "ready",
      snapshot: { items: Array.from({ length: clips }, () => ({})), importing: [] },
    } as never;
  },
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: { label: string }) => {
    if (command.label.endsWith("models-download")) return commands.download;
    if (command.label.endsWith("models-dismiss")) return commands.dismiss;
    return commands.cancel;
  }) as never,
}));

import "../../index.css";

import { useSpeechModelRequests } from "../../editor/editStore";
import { useOpenEditorOnModelsMissing } from "../../editor/modelsMissing";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { SpeechModelPrompt } from "./SpeechModelPrompt";

const environmentId = EnvironmentId.make("env-1");
const projectId = ProjectId.make("project-1");
const projectRef = { environmentId, projectId };

const status = (
  overrides: Partial<TranscribeModelsStatus> = {},
  ready = false,
): TranscribeModelsStatus => ({
  profiles: {
    default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready },
    light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
  },
  recommended: "default",
  consent: "unasked",
  loadedProfile: null,
  ...overrides,
});

/** Base UI's dialog keeps animating in the test browser, so locator clicks never see it stable. */
const press = (name: string) =>
  act(async () => {
    const found = [...document.querySelectorAll("button")].find(
      (element) =>
        element.textContent?.trim() === name || element.getAttribute("aria-label") === name,
    );
    expect(found, `button ${name}`).toBeDefined();
    found!.click();
  });

const PROMPT = "Captions and cutting pauses need the speech model (3.7 GB, downloads once).";
const promptShown = () => document.body.textContent?.includes("need the speech model (") ?? false;

/** Each test starts from no status, no jobs, one clip and fresh command mocks. */
const reset = () => {
  store.set({ status: null, jobs: { transcribe: null, download: null }, clips: 1 });
  useSpeechModelRequests.setState({ requested: {} });
  commands.download.mockReset();
  commands.dismiss.mockClear();
};

/** Something needed the model: the assistant's tool, or the Transcript tab on a clip with no words. */
const needModel = () => act(async () => useSpeechModelRequests.getState().request(environmentId));

describe("SpeechModelPrompt", () => {
  it("shows only when something needs the model, as one line, and hides once it is downloaded", async () => {
    reset();
    store.set({ status: status() });
    let finish: (value: unknown) => void = () => {};
    commands.download.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await using screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    // The model is missing, but nothing needs it yet: no notice (S7V-105).
    expect(promptShown()).toBe(false);
    await needModel();
    // The size is the model this Mac would download.
    await expect.element(screen.getByText(PROMPT)).toBeVisible();
    // A narrow window cuts the line; its tooltip keeps the whole sentence.
    await screen.getByText(PROMPT).hover();
    await expect.poll(() => page.getByText(PROMPT).elements().length).toBe(2);
    await screen.getByText(PROMPT).unhover();
    // One line (S7V-101, S7V-105): the sentence and two icon buttons, at most 40 px.
    const region = screen.getByRole("region", { name: "Speech model" }).element();
    expect(region.getBoundingClientRect().height).toBeLessThanOrEqual(40);
    const button = screen.getByRole("button", { name: "Download the speech model" });
    await expect.element(button).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Not now" })).toBeVisible();
    // Keyboard reachable: the notice's button takes focus with Tab.
    await act(async () => (button.element() as HTMLElement).focus());
    expect(document.activeElement).toBe(button.element());

    // Pressing it only opens the question; nothing downloads before the user says yes.
    await press("Download the speech model");
    expect(commands.download).not.toHaveBeenCalled();
    await press("Download 3.7 GB");
    expect(commands.download).toHaveBeenCalledWith({
      environmentId,
      input: { model: "default", projectId },
    });
    await act(async () => {
      finish({ _tag: "Success", value: { jobId: EngineJobId.make("job-1") } });
      store.set({ status: status({ consent: "accepted" }, true) });
    });
    expect(promptShown()).toBe(false);
  });

  it("is never shown on an empty project, even when asked for", async () => {
    reset();
    store.set({ status: status(), clips: 0 });
    await using _screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    await needModel();
    expect(promptShown()).toBe(false);
    await act(async () => store.set({ clips: 1 }));
    expect(promptShown()).toBe(true);
  });

  it("records Not now and stays away until the next action that needs the model", async () => {
    reset();
    store.set({ status: status() });
    await using screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    await needModel();
    // The notice's own X says Not now, without opening the question.
    await press("Not now");
    expect(commands.dismiss).toHaveBeenCalledWith({ environmentId, input: {} });
    expect(promptShown()).toBe(false);

    await needModel();
    await expect.element(screen.getByText(PROMPT)).toBeVisible();
  });

  it("closing the download question only closes it; Not now in it hides the notice", async () => {
    reset();
    store.set({ status: status() });
    await using screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    await needModel();
    await press("Download the speech model");
    await expect.element(screen.getByRole("dialog")).toBeVisible();
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await expect.poll(() => document.querySelector("[role=dialog]")).toBeNull();
    expect(commands.dismiss).not.toHaveBeenCalled();
    await expect.element(screen.getByText(PROMPT)).toBeVisible();

    await press("Download the speech model");
    await act(async () => {
      const inDialog = [...document.querySelectorAll("[role=dialog] button")].find(
        (element) => element.textContent?.trim() === "Not now",
      );
      (inDialog as HTMLButtonElement).click();
    });
    expect(commands.dismiss).toHaveBeenCalledTimes(1);
    await expect.poll(promptShown).toBe(false);
  });

  it("shows a download already running instead of asking", async () => {
    reset();
    store.set({
      status: status({ consent: "accepted" }),
      jobs: {
        transcribe: null,
        download: {
          id: EngineJobId.make("job-2"),
          kind: "transcribe.models.download",
          progress: 0.25,
          stage: "download",
          state: "running",
        },
      },
    });
    await using screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    await expect.element(screen.getByText("Downloading the speech model…")).toBeVisible();
    await expect.element(screen.getByText(/25% downloaded/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Download the speech model" }).query()).toBeNull();
  });

  it("says it is checking, not downloading, while it takes a copy found on this Mac", async () => {
    reset();
    store.set({
      status: status({ consent: "accepted" }),
      jobs: {
        transcribe: null,
        download: {
          id: EngineJobId.make("job-3"),
          kind: "transcribe.models.download",
          progress: 0.5,
          stage: "checking the copy on this Mac",
          state: "running",
        },
      },
    });
    await using screen = await render(<SpeechModelPrompt projectRef={projectRef} />, {
      router: false,
    });
    await expect
      .element(screen.getByText("Checking the speech model copy on this Mac…"))
      .toBeVisible();
    await expect.element(screen.getByText(/50% checked/)).toBeVisible();
  });
});

describe("useOpenEditorOnModelsMissing", () => {
  const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread-1"));
  const at = (second: number) =>
    DateTime.makeUnsafe(new Date(Date.UTC(2026, 10, 6, 0, 0, second)).toISOString());
  const row = (id: string, second: number, output: unknown): ThreadStructureVisibleTurnItem => ({
    position: second,
    visibility: "local",
    sourceThreadId: threadRef.threadId,
    sourceItemId: TurnItemId.make(id),
    item: {
      id: TurnItemId.make(id),
      threadId: threadRef.threadId,
      runId: RunId.make("run-1"),
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: second,
      status: "failed",
      title: null,
      startedAt: at(second),
      completedAt: at(second),
      updatedAt: at(second),
      type: "dynamic_tool",
      toolName: "mcp__s7video__video_transcribe",
      input: {},
      output,
    },
  });

  function Thread(props: { readonly rows: ReadonlyArray<ThreadStructureVisibleTurnItem> }) {
    useOpenEditorOnModelsMissing({ threadRef, projectId, rows: props.rows, loading: false });
    return null;
  }

  it("opens the Editor panel for the thread's project when a video tool reports the missing model", async () => {
    reset();
    const first = [row("ok", 1, "Transcribing")];
    await using screen = await render(<Thread rows={first} />, { router: false });
    expect(
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef),
    ).toBe(null);
    await screen.rerender(
      <Thread
        rows={[...first, row("missing", 2, { content: [{ text: MODELS_MISSING_MESSAGE }] })]}
      />,
    );
    expect(
      selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, threadRef),
    ).toMatchObject({ kind: "editor", projectId });
    // The prompt shows again even after an earlier "Not now".
    expect(useSpeechModelRequests.getState().requested[environmentId]).toBe(true);
  });
});
