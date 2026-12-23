// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147: s7video's own set-up in the whole app, against the in-process environment with a ready
// ChatGPT, two libraries and the bundled sample clip. Mocked providers only; no model turns.
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  type LibraryAddFilesEvent,
  type LibraryId,
  type LibrarySummary,
  type MediaImportInput,
  type MediaImportPlanInput,
  type OrchestrationV2Command,
  type VideoProjectSummary,
  MediaLibraryError,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { BRAND } from "@t3tools/shared/brand";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  emitShell,
  fakeProject,
  fakeThreadShell,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import {
  ACME,
  CHATS,
  LIBRARIES,
  SPRING,
  SUMMARIES,
  VIDEO_PROJECTS,
  WEBSITE,
  videoProjectRpc,
} from "../../../test/videoProjectFixtures";
import { footagePicking } from "../projects/footagePicking";
import { SAMPLE_CLIP_CREDIT, SAMPLE_PROJECT_NAME } from "../projects/sampleClip";
import { EDITOR_SETUP_STEPS } from "./EditorSetupWizard";
import { libraryFilePicking } from "./EditorSetupLibraryStep";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const SAMPLE_PATH = "/Applications/Editor.app/Contents/Resources/sample/sample-talk.mp4";
const PROJECTS_ROOT = "/Users/editor/Videos/Projects";
const BRAND_LIBRARY = "brand-kit-9f8e7d" as LibraryId;
const NEW_PROJECT = fakeProject("project-sample", SAMPLE_PROJECT_NAME, { colour: 2 });
let shellSequence = 1_000;

type Calls = {
  libraryCreate: string[];
  addFiles: Array<ReadonlyArray<string>>;
  create: Array<{ readonly name: string; readonly libraryId?: LibraryId | null }>;
  plans: Array<ReadonlyArray<string>>;
  imports: Array<{ readonly sourcePath: string; readonly mode: string }>;
};

/**
 * One environment for the whole file, as the in-process connection keeps its first fixture and
 * server config. Create answers like the server: the project, then its chat.
 */
function install(options: { readonly failImports?: number } = {}) {
  const state: { summaries: VideoProjectSummary[]; libraries: LibrarySummary[] } = {
    summaries: [...SUMMARIES],
    libraries: [...LIBRARIES],
  };
  const calls: Calls = { libraryCreate: [], addFiles: [], create: [], plans: [], imports: [] };
  let failuresLeft = options.failImports ?? 0;
  const environment = installFakeEnvironment(CHATS, {
    projects: [...VIDEO_PROJECTS, WEBSITE],
    serverConfig: (config) => ({
      ...config,
      newProjectsRoot: PROJECTS_ROOT,
      sampleClipPath: SAMPLE_PATH,
      environment: {
        ...config.environment,
        capabilities: { ...config.environment.capabilities, projectOrganization: true },
      },
    }),
    onDispatch: (command: OrchestrationV2Command) => {
      if (command.type !== "thread.create") return;
      void emitShell({
        kind: "thread.updated",
        sequence: ++shellSequence,
        location: "active",
        thread: {
          ...fakeThreadShell({
            id: command.threadId,
            title: command.title,
            projectId: command.projectId,
            runs: [],
            items: [],
          }),
          latestUserMessageAt: null,
          status: "idle",
        },
      });
    },
    rpc: videoProjectRpc(state, {
      [WS_METHODS.libraryCreate]: (input: { readonly name: string }) => {
        calls.libraryCreate.push(input.name);
        const made = {
          ...LIBRARIES[0]!,
          id: BRAND_LIBRARY,
          name: input.name,
          itemCount: 0,
          linkedProjects: [],
        };
        state.libraries = [...state.libraries, made];
        return Effect.succeed({ ...made, version: 1, items: [] });
      },
      [WS_METHODS.libraryAddFiles]: (input: { readonly paths: ReadonlyArray<string> }) => {
        calls.addFiles.push(input.paths);
        const events: LibraryAddFilesEvent[] = [
          { type: "progress", done: 0, total: input.paths.length },
          { type: "progress", done: input.paths.length, total: input.paths.length },
          { type: "done", result: { added: [], notAdded: [] } },
        ];
        return Stream.fromIterable(events);
      },
      [WS_METHODS.videoProjectCreate]: (input: {
        readonly name: string;
        readonly libraryId?: LibraryId | null;
      }) =>
        Effect.promise(async () => {
          calls.create.push(input);
          state.summaries = [
            ...state.summaries.filter((summary) => summary.projectId !== NEW_PROJECT.id),
            {
              projectId: NEW_PROJECT.id,
              durationMs: 0,
              hasPicture: false,
              versionCount: 0,
              openComments: 0,
              libraryId: input.libraryId ?? null,
            },
          ];
          await emitShell({
            kind: "project.updated",
            sequence: ++shellSequence,
            project: NEW_PROJECT,
          });
          return { projectId: NEW_PROJECT.id, libraryId: input.libraryId ?? null };
        }),
      [WS_METHODS.mediaImportPlan]: (input: MediaImportPlanInput) => {
        calls.plans.push(input.sourcePaths);
        return Effect.succeed({
          suggestedMode: "copy" as const,
          totalBytes: 7_504_136,
          freeBytes: 50_000_000_000,
        });
      },
      [WS_METHODS.mediaImport]: (input: MediaImportInput) => {
        calls.imports.push({ sourcePath: input.sourcePath, mode: input.mode });
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          return Effect.fail(
            new MediaLibraryError({
              reason: "unreadable",
              explanation: "The clip couldn't be read.",
            }),
          );
        }
        return Effect.succeed({ mediaId: "media-sample" });
      },
    }),
  });
  const cleanup: Disposable = {
    [Symbol.dispose]: () => {
      environment[Symbol.dispose]();
      vi.restoreAllMocks();
    },
  };
  return { environment: cleanup, calls, state };
}

/** A fresh install: set-up has never run. */
function freshSettings(overrides: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {}) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: null,
    ...overrides,
  });
}

async function mountApp(path: string, viewport: readonly [number, number] = [1440, 900]) {
  await page.viewport(...viewport);
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = `height: ${viewport[1]}px; width: ${viewport[0]}px;`;
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  return { screen, router };
}

const setup = () => page.getByRole("dialog", { name: `Set up ${BRAND.app.productName}` });
const stepNames = () =>
  [...document.querySelectorAll<HTMLElement>('[aria-label="Setup progress"] li')].map(
    (step) => step.textContent?.trim() ?? "",
  );

async function toLibraryStep() {
  await setup().getByRole("button", { name: "Get started" }).click();
  await expect.element(setup().getByText("Who should edit with you?")).toBeVisible();
  // ChatGPT is ready in this environment, so the step offers Continue rather than Skip.
  await setup().getByRole("button", { name: "Continue", exact: true }).click();
  await expect.element(setup().getByText("Create your first library")).toBeVisible();
}

async function toFirstVideoStep() {
  await toLibraryStep();
  await setup().getByRole("button", { name: "Skip for now" }).click();
  await expect.element(setup().getByText("Start your first video")).toBeVisible();
}

describe("Editor set-up", () => {
  it("should show four steps in order and save the optional role", async () => {
    using _environment = install().environment;
    freshSettings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await expect.element(setup().getByText("Edit video by talking to it")).toBeVisible();
    expect(stepNames()).toEqual(EDITOR_SETUP_STEPS.map((name, index) => `${index + 1}${name}`));
    // No coding words on the first step.
    expect(setup().element().textContent).not.toMatch(/agent|repositor|branch|checkout|CLI/i);

    const editor = setup().getByRole("button", { name: "Editor", exact: true });
    await editor.click();
    await expect.element(editor).toHaveAttribute("aria-pressed", "true");
    // Picked shows by a check, not only by shade or focus.
    expect(editor.element().querySelector("svg")).not.toBeNull();
    expect(
      setup().getByRole("button", { name: "Marketer", exact: true }).element().querySelector("svg"),
    ).toBeNull();
    expect(getClientSettings().editorRole).toBe("editor");
    // The role is optional: pressing it again clears it.
    await editor.click();
    expect(getClientSettings().editorRole).toBeNull();

    // The four chips are one Tab stop; arrow keys move between them.
    const chips = setup().getByRole("group", { name: "What best describes you? Optional" });
    expect(
      [...chips.element().querySelectorAll("button")].filter((chip) => chip.tabIndex === 0),
    ).toHaveLength(1);
    editor.element().focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement?.textContent).toBe("Marketer");

    await toFirstVideoStep();
    await expect
      .element(setup().getByRole("combobox", { name: "Library" }))
      .toHaveTextContent("No library");
  });

  it("should make a saved role's chip the group's Tab stop", async () => {
    using _environment = install().environment;
    freshSettings({ editorRole: "marketer" });
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    const chips = setup().getByRole("group", { name: "What best describes you? Optional" });
    await expect
      .element(chips.getByRole("button", { name: "Marketer", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    expect(
      [...chips.element().querySelectorAll("button")]
        .filter((chip) => chip.tabIndex === 0)
        .map((chip) => chip.textContent),
    ).toEqual(["Marketer"]);
  });

  it("should keep the command-line agents inside Advanced", async () => {
    using _environment = install().environment;
    freshSettings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: "Get started" }).click();
    await expect.element(setup().getByText("ChatGPT", { exact: true })).toBeVisible();
    // The step opens with focus on its heading, not on nothing.
    await expect.poll(() => document.activeElement?.textContent).toBe("Who should edit with you?");
    // ChatGPT is signed in here, so its card says so and the step offers Continue.
    await expect.element(setup().getByText("Ready", { exact: true }).first()).toBeVisible();
    await expect
      .element(setup().getByRole("button", { name: "Continue", exact: true }))
      .toBeVisible();
    await expect.element(setup().getByText("Claude", { exact: true })).toBeVisible();
    expect(setup().getByText("Use existing CLI").query()).toBeNull();
    expect(setup().getByText("Ready to code.").query()).toBeNull();

    await setup()
      .getByRole("button", { name: /Advanced: use a command-line agent/ })
      .click();
    await expect.element(setup().getByText("Codex", { exact: true })).toBeVisible();
    // A 28 px target, like the Advanced line above it.
    const useCli = setup().getByRole("button", { name: "Use existing CLI" });
    await expect.element(useCli).toBeVisible();
    expect(useCli.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
  });

  it("should make a library with the chosen files and preset it for the first video", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    freshSettings();
    // As in the desktop app, which hands the server each file's path.
    vi.spyOn(libraryFilePicking, "available").mockReturnValue(true);
    vi.spyOn(libraryFilePicking, "pick").mockResolvedValue([
      "/Brand/acme-logo.svg",
      "/Brand/Inter.otf",
      "/Brand/lower-third.mogrt",
    ]);
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await toLibraryStep();

    // A missing name is a hint, not a failed create.
    await setup().getByRole("button", { name: "Create library" }).click();
    await expect.element(setup().getByText("Name the library, or skip this step.")).toBeVisible();
    expect(calls.libraryCreate).toEqual([]);
    // The cursor goes where the fix is.
    expect(document.activeElement).toBe(
      setup().getByRole("textbox", { name: "Library name" }).element(),
    );

    await setup().getByRole("textbox", { name: "Library name" }).fill("Brand kit");
    await setup()
      .getByRole("button", { name: /Drop logos, fonts, templates or music/ })
      .click();
    const chips = setup().getByRole("list", { name: "Files to add" });
    await expect.element(chips.getByText("acme-logo.svg")).toBeVisible();
    await expect.element(chips.getByText("lower-third.mogrt")).toBeVisible();
    // Remove is a 28 px target.
    const remove = setup().getByRole("button", { name: "Remove Inter.otf" });
    expect(remove.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    await remove.hover();
    await expect.element(page.getByText("Remove Inter.otf")).toBeVisible();
    await remove.click();
    await expect.element(chips.getByText("Inter.otf")).not.toBeInTheDocument();
    // Focus goes to the next file's Remove, and from the last file to the one before.
    const removeLast = setup().getByRole("button", { name: "Remove lower-third.mogrt" });
    expect(document.activeElement).toBe(removeLast.element());
    await userEvent.keyboard("{Enter}");
    await expect.element(chips.getByText("lower-third.mogrt")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      setup().getByRole("button", { name: "Remove acme-logo.svg" }).element(),
    );

    await setup().getByRole("button", { name: "Create library" }).click();
    await expect.element(setup().getByText("Start your first video")).toBeVisible();
    expect(calls.libraryCreate).toEqual(["Brand kit"]);
    expect(calls.addFiles).toEqual([["/Brand/acme-logo.svg"]]);
    await expect
      .element(setup().getByRole("combobox", { name: "Library" }))
      .toHaveTextContent("Brand kit");
    // Back to Library shows the one already made rather than making another.
    await setup().getByRole("button", { name: "Back" }).click();
    await expect.element(setup().getByText("Your first library is ready")).toBeVisible();
  });

  it("should make the sample project, bring the sample into Media and finish set-up", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    freshSettings();
    const { screen, router } = await mountApp("/welcome");
    await using _app = screen;
    await toFirstVideoStep();

    await expect.poll(() => document.activeElement?.textContent).toBe("Start your first video");
    // A name is needed before anything is made, and the cursor goes to it.
    await setup().getByRole("button", { name: "Create video project" }).click();
    await expect.element(setup().getByText("Give the video a name.")).toBeVisible();
    expect(calls.create).toEqual([]);
    expect(document.activeElement).toBe(
      setup().getByRole("textbox", { name: "Video name" }).element(),
    );

    const sample = setup().getByRole("button", { name: /Try a sample clip/ });
    await sample.click();
    await expect.element(sample).toHaveAttribute("aria-pressed", "true");
    await expect.element(setup().getByText(SAMPLE_CLIP_CREDIT, { exact: false })).toBeVisible();
    await expect
      .element(setup().getByRole("textbox", { name: "Video name" }))
      .toHaveValue(SAMPLE_PROJECT_NAME);

    await setup().getByRole("button", { name: "Create video project" }).click();
    await expect.poll(() => calls.imports).toEqual([{ sourcePath: SAMPLE_PATH, mode: "copy" }]);
    expect(calls.create).toEqual([expect.objectContaining({ name: SAMPLE_PROJECT_NAME })]);
    expect(calls.create[0]?.libraryId ?? null).toBeNull();
    // The sample is always copied in, whatever a plan would suggest, so no plan is asked for.
    expect(calls.plans).toEqual([]);
    // The project's first chat is open and set-up never opens by itself again.
    await expect.poll(() => getClientSettings().onboardingCompletedAt).not.toBeNull();
    await expect
      .poll(() => router.state.location.pathname)
      .toMatch(new RegExp(`^/${ENVIRONMENT_ID}/`));
    expect(setup().query()).toBeNull();
  });

  it.each([
    ["Marketer", ["Make a 15 s cut for Instagram", "Add captions", "Cut the pauses"]],
    ["Editor", ["Remove the silences", "Put my video on the timeline", "Add captions"]],
  ])("should put the examples for the role %s picked in set-up first", async (role, expected) => {
    using _environment = install().environment;
    freshSettings();
    const { screen, router } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: role, exact: true }).click();
    await setup().getByRole("button", { name: "Close" }).click();
    await expect.poll(() => getClientSettings().onboardingCompletedAt).not.toBeNull();

    // A new chat in a video project: S7V-105's empty state, read through `editorRoleOf()`.
    const draftId = DraftId.make(`draft-role-${role}`);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SPRING.id), draftId, {
        threadId: ThreadId.make(`thread-role-${role}`),
      });
    await router.navigate({ to: "/draft/$draftId", params: { draftId } });
    const examples = page.getByRole("group", { name: "Example requests" });
    await expect.element(examples.getByRole("button").first()).toHaveTextContent(expected[0]!);
    expect(
      [...examples.element().querySelectorAll("button")].map((button) => button.textContent),
    ).toEqual(expected);
  });

  it("should make a project from dropped footage, linked to the chosen library", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    freshSettings();
    // As in the desktop app, which hands the server each file's path.
    vi.spyOn(footagePicking, "available").mockReturnValue(true);
    vi.spyOn(footagePicking, "pick").mockResolvedValue(["/Footage/interview.mov"]);
    const { screen, router } = await mountApp("/welcome");
    await using _app = screen;
    await toFirstVideoStep();
    await setup()
      .getByRole("button", { name: /Drop your footage/ })
      .click();
    await expect
      .element(setup().getByRole("button", { name: /Drop your footage/ }))
      .toHaveAttribute("aria-pressed", "true");
    // Picked footage can be cleared, and picked again.
    const clear = setup().getByRole("button", { name: "Clear footage" });
    await clear.hover();
    await expect.element(page.getByText("Clear footage")).toBeVisible();
    await clear.click();
    await expect
      .element(setup().getByRole("button", { name: /Drop your footage/ }))
      .toHaveAttribute("aria-pressed", "false");
    // Focus stays on the footage card rather than falling to the page.
    expect(document.activeElement).toBe(
      setup()
        .getByRole("button", { name: /Drop your footage/ })
        .element(),
    );
    // The sample's name leaves with the sample; footage takes its place.
    await setup()
      .getByRole("button", { name: /Try a sample clip/ })
      .click();
    await expect
      .element(setup().getByRole("textbox", { name: "Video name" }))
      .toHaveValue(SAMPLE_PROJECT_NAME);
    await setup()
      .getByRole("button", { name: /Try a sample clip/ })
      .click();
    await expect.element(setup().getByRole("textbox", { name: "Video name" })).toHaveValue("");
    await setup()
      .getByRole("button", { name: /Drop your footage/ })
      .click();
    await expect
      .element(setup().getByRole("button", { name: /Drop your footage/ }))
      .toHaveAttribute("aria-pressed", "true");
    await setup().getByRole("textbox", { name: "Video name" }).fill("Founder cut");
    await setup().getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: /^Acme Studio/ }).click();
    await setup().getByRole("button", { name: "Create video project" }).click();

    await expect
      .poll(() => calls.imports)
      .toEqual([{ sourcePath: "/Footage/interview.mov", mode: "copy" }]);
    expect(calls.create).toEqual([
      expect.objectContaining({ name: "Founder cut", libraryId: ACME }),
    ]);
    await expect
      .poll(() => router.state.location.pathname)
      .toMatch(new RegExp(`^/${ENVIRONMENT_ID}/`));
    await expect.poll(() => getClientSettings().onboardingCompletedAt).not.toBeNull();
  });

  it("should offer Try again when the sample can't be added, and keep the project", async () => {
    const { environment, calls } = install({ failImports: 1 });
    using _environment = environment;
    freshSettings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await toFirstVideoStep();
    await setup()
      .getByRole("button", { name: /Try a sample clip/ })
      .click();
    await setup().getByRole("button", { name: "Create video project" }).click();

    await expect.element(page.getByText("Couldn't add the sample clip")).toBeVisible();
    await expect.element(page.getByText("The clip couldn't be read.")).toBeVisible();
    expect(calls.create).toHaveLength(1);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => calls.imports).toHaveLength(2);
    expect(calls.create).toHaveLength(1);
  });

  it("should say what the close button does", async () => {
    using _environment = install().environment;
    freshSettings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: "Close" }).hover();
    await expect.element(page.getByText("Close set-up", { exact: true })).toBeVisible();
  });

  it("should count closing set-up on the Assistant step as done", async () => {
    using _environment = install().environment;
    freshSettings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: "Get started" }).click();
    await expect.element(setup().getByText("Who should edit with you?")).toBeVisible();
    await setup().getByRole("button", { name: "Close" }).click();
    await expect.poll(() => getClientSettings().onboardingCompletedAt).not.toBeNull();
    await expect.poll(() => setup().query()).toBeNull();
    expect(getClientSettings().showDeveloperSettings).toBe(false);
  });

  it("should bring the developer tools back after set-up when the role is Developer", async () => {
    using _environment = install().environment;
    freshSettings();
    const { screen, router } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: "Developer", exact: true }).click();
    // It says what else it does, and not before set-up is over.
    await expect
      .element(setup().getByText("Also turns on the coding tools.", { exact: false }))
      .toBeVisible();
    expect(getClientSettings().showDeveloperSettings).toBe(false);
    // T3 Code's own wizard never shows on the way out.
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      const text = document.body.textContent ?? "";
      for (const t3Step of ["Connect your computers", "Choose an agent", "Import your projects"]) {
        if (text.includes(t3Step)) seen.add(t3Step);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    await setup().getByRole("button", { name: "Close" }).click();
    await expect.poll(() => getClientSettings().showDeveloperSettings).toBe(true);
    await expect.poll(() => router.state.location.pathname).not.toBe("/welcome");
    observer.disconnect();
    expect([...seen]).toEqual([]);
    expect(getClientSettings().editorRole).toBe("developer");
  });

  it("should keep a long library name on one line in a small window", async () => {
    using _environment = install().environment;
    const longName = "Northwind Traders international spring campaign brand kit, 2027 edition";
    freshSettings();
    vi.spyOn(libraryFilePicking, "available").mockReturnValue(true);
    const { screen } = await mountApp("/welcome", [1180, 760]);
    await using _app = screen;
    await toLibraryStep();
    await setup().getByRole("textbox", { name: "Library name" }).fill(longName);
    await setup().getByRole("button", { name: "Create library" }).click();
    const picker = setup().getByRole("combobox", { name: "Library" });
    await expect.element(picker).toHaveTextContent(longName);
    const box = picker.element().getBoundingClientRect();
    expect(box.height).toBeLessThanOrEqual(40);
    const dialogBox = setup().element().getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(dialogBox.right);
    expect(dialogBox.bottom).toBeLessThanOrEqual(760);
  });
});
