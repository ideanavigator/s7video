// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-149: a video project's page in the whole app: its chats, the new-chat box, the latest cut,
// Media and the library, against the in-process environment.
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type LibraryId,
  type LibrarySummary,
  type OrchestrationV2Command,
  type ProjectId,
  type VideoProjectSummary,
  ThreadId,
  VIDEO_PROJECT_NAME_MAX,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  emitShell,
  fakeThreadShell,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import {
  CHATS,
  FOUNDER,
  LIBRARIES,
  NORTHWIND,
  SPRING,
  emitComments,
  emitEdit,
  SPRING_MEDIA,
  SUMMARIES,
  TEASER,
  VERSIONS,
  VIDEO_PROJECTS,
  WEBSITE,
  videoProjectRpc,
} from "../../../test/videoProjectFixtures";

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

let shellSequence = 1_000;
/** What the server's summary of Spring says after a cut made during a test. */
const SPRING_SUMMARY_NOW: {
  current: Partial<
    Pick<VideoProjectSummary, "currentVersion" | "versionCount" | "openComments">
  > | null;
} = { current: null };

/** One environment per file, as the in-process connection keeps its first fixture. */
function install() {
  SPRING_SUMMARY_NOW.current = null;
  const state: { summaries: VideoProjectSummary[]; libraries: LibrarySummary[] } = {
    summaries: [...SUMMARIES],
    libraries: [...LIBRARIES],
  };
  const calls = {
    links: [] as Array<{ readonly projectId: ProjectId; readonly libraryId: LibraryId | null }>,
    descriptions: [] as Array<{ readonly projectId: ProjectId; readonly description: string }>,
    mutations: [] as Array<Record<string, unknown>>,
  };
  const environment = installFakeEnvironment(CHATS, {
    projects: [...VIDEO_PROJECTS, WEBSITE],
    serverConfig: (config) => ({
      ...config,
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
        thread: fakeThreadShell({
          id: command.threadId,
          title: command.title,
          projectId: command.projectId,
          runs: [],
          items: [],
        }),
      });
    },
    rpc: videoProjectRpc(state, {
      [WS_METHODS.videoProjectSummaries]: () =>
        Effect.sync(() =>
          state.summaries.map((summary) =>
            summary.projectId === SPRING.id && SPRING_SUMMARY_NOW.current !== null
              ? { ...summary, ...SPRING_SUMMARY_NOW.current }
              : summary,
          ),
        ),
      [WS_METHODS.libraryLinkProject]: (input: {
        readonly projectId: ProjectId;
        readonly libraryId: LibraryId | null;
      }) => {
        calls.links.push(input);
        state.summaries = state.summaries.map((summary) =>
          summary.projectId === input.projectId
            ? { ...summary, libraryId: input.libraryId }
            : summary,
        );
        return Effect.succeed({ libraryId: input.libraryId });
      },
      [WS_METHODS.videoProjectSetDescription]: (input: {
        readonly projectId: ProjectId;
        readonly description: string;
      }) => {
        calls.descriptions.push(input);
        state.summaries = state.summaries.map((summary) =>
          summary.projectId === input.projectId
            ? { ...summary, description: input.description }
            : summary,
        );
        return Effect.succeed(state.summaries.find((s) => s.projectId === input.projectId)!);
      },
      [WS_METHODS.projectsMutate]: (input: Record<string, unknown>) => {
        calls.mutations.push(input);
        // Archiving answers like the server: an archived project leaves the summaries.
        if (!("archived" in input)) return Effect.never;
        state.summaries =
          input.archived === true
            ? state.summaries.filter((summary) => summary.projectId !== SPRING.id)
            : [...state.summaries, SUMMARIES.find((summary) => summary.projectId === SPRING.id)!];
        return Effect.succeed({ ...SPRING, deletedAt: null });
      },
    }),
  });
  return { environment, calls };
}

function settings() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
}

/** Opens a project's page the way an editor does: from its card on Projects. */
async function openProject(name: string, viewport: readonly [number, number] = [1440, 900]) {
  await page.viewport(...viewport);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/projects"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = `height: ${viewport[1]}px; width: ${viewport[0]}px;`;
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  await main().getByRole("link", { name }).click();
  await expect.element(main().getByRole("heading", { name, level: 1 })).toBeVisible();
  return { screen, router };
}

const main = () => page.getByRole("main");
const panel = () => main().getByRole("complementary", { name: "Project" });
const chatTitles = () =>
  [...document.querySelectorAll<HTMLElement>("[data-project-chat]")].map(
    (row) => row.querySelector(".truncate")?.textContent ?? "",
  );

describe("project page", () => {
  it("shows its name, description, new-chat box and chats newest first", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;

    await expect.element(main().getByRole("link", { name: "All projects" })).toBeVisible();
    await expect.element(main().getByText("Brand film for the spring launch")).toBeVisible();
    await expect
      .element(main().getByRole("textbox", { name: "Start a new chat in this project" }))
      .toBeVisible();
    await expect.poll(chatTitles).toEqual(["Client notes on v12", "Remove the silences"]);
    // Each chat's line is the change its latest version made.
    const rows = document.querySelectorAll<HTMLElement>("[data-project-chat]");
    expect(rows[0]!.textContent).toContain(`${VERSIONS[0]!.changes[0]} (v14)`);
    expect(rows[1]!.textContent).toContain("Removed 41 pauses (v2)");
    // The list is one Tab stop; the arrow keys move between chats.
    expect([...rows].map((row) => row.tabIndex)).toEqual([0, -1]);
    rows[0]!.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rows[1]);
    expect([...rows].map((row) => row.tabIndex)).toEqual([-1, 0]);
  });

  it("shows the latest cut, Media and the library beside the chats", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;

    const latest = panel().getByRole("region", { name: "Latest cut" });
    await expect.element(latest.getByText("Latest cut: v14")).toBeVisible();
    expect(latest.element().textContent).toContain("Main");
    expect(latest.element().textContent).toContain("14 versions · 3 comments waiting");
    await expect.element(latest.getByRole("button", { name: "Open editor" })).toBeVisible();

    const media = panel().getByRole("region", { name: "Media" });
    await expect.element(media.getByText("4 files")).toBeVisible();
    const shown = SPRING_MEDIA.items.slice(0, 3).map((item) => item.label);
    for (const label of shown) expect(media.element().textContent).toContain(label);
    expect(media.element().textContent).not.toContain("logo-sting.mov");
    expect(media.element().textContent).toContain("0:30");

    const library = panel().getByRole("region", { name: "Library" });
    await expect.element(library.getByText("Library: Acme Studio")).toBeVisible();
    await expect.element(library.getByRole("button", { name: "Change library" })).toBeVisible();
    await expect.element(library.getByRole("img", { name: "Brand colours" })).toBeVisible();
  });

  it("should follow a new cut without a reload", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    const latest = panel().getByRole("region", { name: "Latest cut" });
    await expect.element(latest.getByText("Latest cut: v14")).toBeVisible();
    // A chat makes v15 while the page is open; the server's summary says so from now on.
    SPRING_SUMMARY_NOW.current = { currentVersion: 15, versionCount: 15 };
    await emitEdit(SPRING.id, 2, 15);
    await expect.element(latest.getByText("Latest cut: v15")).toBeVisible();
  });

  it("should follow comments added and resolved without a reload", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    const latest = panel().getByRole("region", { name: "Latest cut" });
    await expect.element(latest.getByText("14 versions · 3 comments waiting")).toBeVisible();
    // A comment is added in the Editor; the server sends the comment list again.
    SPRING_SUMMARY_NOW.current = { openComments: 4 };
    await emitComments(SPRING.id, 2);
    await expect.element(latest.getByText("14 versions · 4 comments waiting")).toBeVisible();
    // Then one is resolved.
    SPRING_SUMMARY_NOW.current = { openComments: 3 };
    await emitComments(SPRING.id, 3);
    await expect.element(latest.getByText("14 versions · 3 comments waiting")).toBeVisible();
  });

  it("should read the summaries again when Projects opens", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    await expect
      .element(panel().getByRole("region", { name: "Latest cut" }).getByText("Latest cut: v14"))
      .toBeVisible();
    // Changed where nothing here follows it; going back to Projects shows it.
    SPRING_SUMMARY_NOW.current = { currentVersion: 16, versionCount: 16 };
    await main().getByRole("link", { name: "All projects" }).click();
    await expect.element(main().getByText("v16 · 2 chats")).toBeVisible();
  });

  it("sending from the new-chat box should make a chat in this project and open it", async () => {
    using _environment = install().environment;
    settings();
    const { screen, router } = await openProject("Spring launch film");
    await using _app = screen;
    await main()
      .getByRole("textbox", { name: "Start a new chat in this project" })
      .fill("Cut the pauses");
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => dispatchedCommands().filter((command) => command.type === "message.dispatch"))
      .toEqual([expect.objectContaining({ text: "Cut the pauses" })]);
    const created = dispatchedCommands().find((command) => command.type === "thread.create");
    expect(created).toEqual(expect.objectContaining({ projectId: SPRING.id }));
    await expect
      .poll(() => router.state.location.pathname)
      .toBe(
        `/${ENVIRONMENT_ID}/${created !== undefined && "threadId" in created ? created.threadId : ""}`,
      );
    await expect.element(page.getByRole("button", { name: "Close Editor" })).toBeInTheDocument();
  });

  it("Open editor should open the project's most recent chat", async () => {
    using _environment = install().environment;
    settings();
    const { screen, router } = await openProject("Spring launch film");
    await using _app = screen;
    await panel().getByRole("button", { name: "Open editor" }).click();
    await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/chat-notes`);
    await expect.element(page.getByRole("button", { name: "Close Editor" })).toBeInTheDocument();
  });

  it("Open editor should show the Editor when the chat was left on Notes", async () => {
    using _environment = install().environment;
    settings();
    const saved = useRightPanelStore.getState();
    using _panels = { [Symbol.dispose]: () => useRightPanelStore.setState(saved, true) };
    // The latest chat was last left with Notes in front.
    useRightPanelStore
      .getState()
      .open(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("chat-notes")), "notes");
    const { screen, router } = await openProject("Spring launch film");
    await using _app = screen;
    await panel().getByRole("button", { name: "Open editor" }).click();
    await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/chat-notes`);
    await expect.element(page.getByRole("tab", { name: "Versions" })).toBeVisible();
    expect(
      useRightPanelStore.getState().byThreadKey[
        scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("chat-notes")))
      ]?.activeSurfaceId,
    ).toBe("editor");
  });

  it("Change should link another library and say it applies to new chats", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    const library = panel().getByRole("region", { name: "Library" });
    await library.getByRole("button", { name: "Change library" }).click();
    await library.getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: /^Northwind client/ }).click();

    await expect.poll(() => calls.links).toEqual([{ projectId: SPRING.id, libraryId: NORTHWIND }]);
    await expect.element(library.getByText("Library: Northwind client")).toBeVisible();
    await expect
      .element(library.getByRole("status"))
      .toHaveTextContent("The change applies to new chats in this project.");
  });

  it("Rename should stop at the longest name and say so", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    await main().getByRole("button", { name: "More for this project" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const field = main().getByRole("textbox", { name: "Project name" });
    await field.fill("a".repeat(VIDEO_PROJECT_NAME_MAX + 10));
    await expect.element(field).toHaveValue("a".repeat(VIDEO_PROJECT_NAME_MAX));
    await expect
      .element(main().getByText(`Names can be up to ${VIDEO_PROJECT_NAME_MAX} characters.`))
      .toBeVisible();
  });

  it("should show No library · Link one for unlinked projects", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await openProject(TEASER.title);
    await using _app = screen;
    const library = panel().getByRole("region", { name: "Library" });
    await expect.element(library.getByText("No library")).toBeVisible();
    await expect.element(library.getByRole("button", { name: "Link one" })).toBeVisible();
    // No chats yet: it says what to type, and an example fills the box.
    await expect.element(main().getByText(/No chats yet/)).toBeVisible();
    await main().getByRole("button", { name: "Add captions" }).click();
    const box = main().getByRole("textbox", { name: "Start a new chat in this project" });
    await expect.element(box).toHaveValue("Add captions");
    await expect.element(box).toHaveFocus();
  });

  it("should save a one-line description", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject(FOUNDER.title);
    await using _app = screen;
    await main().getByRole("button", { name: "Add a description" }).click();
    await main().getByRole("textbox", { name: "Description" }).fill("Interview with our founder");
    await userEvent.keyboard("{Enter}");
    await expect
      .poll(() => calls.descriptions)
      .toEqual([{ projectId: FOUNDER.id, description: "Interview with our founder" }]);
    await expect.element(main().getByText("Interview with our founder")).toBeVisible();
    // Keyboard focus stays on the description, as Rename keeps it by the name.
    await expect
      .element(main().getByRole("button", { name: "Edit description: Interview with our founder" }))
      .toHaveFocus();
  });

  it("should leave focus where it moved when the description closes on a click", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject(FOUNDER.title);
    await using _app = screen;
    await main().getByRole("button", { name: "Add a description" }).click();
    await main().getByRole("textbox", { name: "Description" }).fill("Interview with our founder");
    const box = main().getByRole("textbox", { name: "Start a new chat in this project" });
    await box.click();
    await userEvent.keyboard("Cut the pauses");
    await expect.element(box).toHaveValue("Cut the pauses");
    await expect.element(box).toHaveFocus();
    await expect
      .poll(() => calls.descriptions)
      .toEqual([{ projectId: FOUNDER.id, description: "Interview with our founder" }]);
  });

  it("should archive from the More menu once confirmed", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await openProject("Spring launch film");
    await using _app = screen;
    await main().getByRole("button", { name: "More for this project" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect.element(confirm.getByText("Archive Spring launch film?")).toBeVisible();
    await confirm.getByRole("button", { name: "Archive" }).click();
    await expect
      .poll(() => calls.mutations)
      .toEqual([
        expect.objectContaining({ type: "project.update", projectId: SPRING.id, archived: true }),
      ]);
  });

  it("Undo after Archive should bring the card back on Projects", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen, router } = await openProject("Spring launch film");
    await using _app = screen;
    await main().getByRole("button", { name: "More for this project" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect
      .element(confirm.getByText(/It leaves Projects; its chats stay in Recents/))
      .toBeVisible();
    await confirm.getByRole("button", { name: "Archive" }).click();
    await expect.element(page.getByText("Archived Spring launch film")).toBeVisible();
    await expect.poll(() => router.state.location.pathname).toBe("/projects");
    await expect.element(main().getByRole("link", { name: "Founder interview" })).toBeVisible();
    // The card goes once the summaries are read again without the archived project.
    await expect
      .poll(() => document.querySelector("[data-project-card] a[aria-label='Spring launch film']"))
      .toBe(null);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.element(main().getByRole("link", { name: "Spring launch film" })).toBeVisible();
  });

  it("All projects should go back to the grid", async () => {
    using _environment = install().environment;
    settings();
    const { screen, router } = await openProject("Spring launch film", [1180, 760]);
    await using _app = screen;
    await main().getByRole("link", { name: "All projects" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/projects");
  });
});
