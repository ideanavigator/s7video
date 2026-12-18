// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-149: the Projects page and the New video project dialog in the whole app, against the
// in-process environment with three video projects, a code project and two libraries.
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type LibraryId,
  type LibrarySummary,
  type OrchestrationV2Command,
  type VideoProjectSummary,
  RunId,
  VIDEO_PROJECT_NAME_MAX,
  VideoProjectError,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectColourVariable } from "@t3tools/shared/projectColour";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  emitShell,
  fakeProject,
  fakeThreadShell,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { footagePicking } from "./footagePicking";
import { closeNewVideoProjectDialog } from "./newVideoProjectDialogStore";
import {
  ACME,
  CHATS,
  FOUNDER,
  LIBRARIES,
  NORTHWIND,
  SPRING,
  SUMMARIES,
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

const LAST_LIBRARY_KEY = "t3code:last-video-project-library";
const CONTOSO = "contoso-1a2b3c" as LibraryId;
const PROJECTS_ROOT = "/Users/editor/Videos/Projects";
const NEW_PROJECT = fakeProject("project-summer", "Summer promo", { colour: 5 });
/** Shell updates carry rising sequence numbers; the app drops one it has already seen. */
let shellSequence = 100;

type Calls = {
  create: Array<{ readonly name: string; readonly libraryId?: LibraryId | null }>;
  mutations: Array<Record<string, unknown>>;
  plans: number;
};

/**
 * One environment for the whole file, as the in-process connection keeps its first fixture. The
 * state is reset per test; Create project answers like the server: the project, then its chat.
 */
function install(options: { readonly failFootage?: boolean } = {}) {
  const state: { summaries: VideoProjectSummary[]; libraries: LibrarySummary[] } = {
    summaries: [...SUMMARIES],
    libraries: [...LIBRARIES],
  };
  const calls: Calls = { create: [], mutations: [], plans: 0 };
  const environment = installFakeEnvironment(CHATS, {
    projects: [...VIDEO_PROJECTS, WEBSITE],
    serverConfig: (config) => ({
      ...config,
      newProjectsRoot: PROJECTS_ROOT,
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
      [WS_METHODS.videoProjectCreate]: (input: {
        readonly name: string;
        readonly libraryId?: LibraryId | null;
      }) =>
        Effect.promise(async () => {
          calls.create.push(input);
          state.summaries = [
            ...state.summaries,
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
      [WS_METHODS.projectsMutate]: (input: Record<string, unknown>) => {
        calls.mutations.push(input);
        return Effect.never;
      },
      [WS_METHODS.mediaImportPlan]: () => {
        calls.plans += 1;
        return options.failFootage === true
          ? Effect.fail(
              new VideoProjectError({
                reason: "unreadable",
                explanation: "This file isn't a video or audio file s7video can read.",
              }),
            )
          : Effect.never;
      },
    }),
  });
  // Leaves nothing for the next test: no open dialog, remembered library or stand-in picker.
  const cleanup: Disposable = {
    [Symbol.dispose]: () => {
      environment[Symbol.dispose]();
      closeNewVideoProjectDialog();
      localStorage.removeItem(LAST_LIBRARY_KEY);
      vi.restoreAllMocks();
    },
  };
  return { environment: cleanup, state, calls };
}

function settings(overrides: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {}) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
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

const main = () => page.getByRole("main");
const cardNames = () =>
  [...document.querySelectorAll<HTMLElement>("[data-project-card]")].map(
    (card) => card.querySelector("a")?.getAttribute("aria-label") ?? "",
  );
const card = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-project-card]")].find(
    (element) => element.querySelector("a")?.getAttribute("aria-label") === name,
  )!;
const dialog = () => page.getByRole("dialog", { name: "New video project" });

describe("Projects page", () => {
  it("projects grid should sort by recent and name", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await expect.element(main().getByRole("link", { name: "Founder interview" })).toBeVisible();

    await expect
      .poll(cardNames)
      .toEqual(["Founder interview", "Spring launch film", "Product teaser"]);
    // The code project has no card.
    expect(cardNames()).not.toContain("Website");

    await main().getByRole("combobox", { name: "Sort projects" }).click();
    await page.getByRole("option", { name: "Name" }).click();
    await expect
      .poll(cardNames)
      .toEqual(["Founder interview", "Product teaser", "Spring launch film"]);
  });

  it("should show each card's length, version, chats, library and last change", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await expect.element(main().getByRole("link", { name: "Spring launch film" })).toBeVisible();
    const spring = card("Spring launch film");
    expect(spring.textContent).toContain("2:04");
    expect(spring.textContent).toContain("v14 · 2 chats");
    expect(spring.textContent).toContain("Acme Studio");
    expect(card("Founder interview").textContent).toContain("6:31");
    expect(card("Founder interview").textContent).toContain("v6 · 1 chat");
    expect(card("Product teaser").textContent).toContain("v3 · 0 chats");
    // No library, no tag.
    expect(card("Product teaser").textContent).not.toMatch(/Acme|Northwind/);
    // The strip under the grid names the project with comments waiting.
    const strip = page.getByRole("list", { name: "Comments waiting" });
    await expect.element(strip).toBeVisible();
    expect(strip.element().textContent).toContain("3 comments waiting on Spring launch film v14");
  });

  it("should follow a cut an agent made in a chat that isn't open", async () => {
    const { environment, state } = install();
    using _environment = environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await expect.element(main().getByRole("link", { name: "Founder interview" })).toBeVisible();
    expect(card("Founder interview").textContent).toContain("v6 · 1 chat");
    // The Founder chat's turn saves v7 and ends; nothing has that project's edit open.
    state.summaries = state.summaries.map((summary) =>
      summary.projectId === FOUNDER.id
        ? { ...summary, currentVersion: 7, versionCount: 7 }
        : summary,
    );
    const founderChat = CHATS.find((chat) => chat.projectId === FOUNDER.id)!;
    await emitShell({
      kind: "thread.updated",
      sequence: ++shellSequence,
      location: "active",
      thread: {
        ...fakeThreadShell(founderChat),
        latestRunId: RunId.make("run-founder-v7"),
        status: "completed",
      },
    });
    await expect.element(main().getByText("v7 · 1 chat")).toBeVisible();
  });

  it("should show the colour fill when a poster is missing", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await expect.element(main().getByRole("link", { name: "Spring launch film" })).toBeVisible();
    const poster = card("Spring launch film").querySelector<HTMLElement>("[data-project-poster]")!;
    expect(poster.dataset.projectPoster).toBe("colour");
    expect(poster.style.backgroundColor).toBe(projectColourVariable(SPRING));
    expect(getComputedStyle(poster).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("pin on a card should pin the project", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "Pin Founder interview" }).click();
    await expect
      .poll(() => calls.mutations)
      .toEqual([
        expect.objectContaining({
          type: "project.update",
          projectId: "project-founder",
          pinned: true,
        }),
      ]);
    // A pinned project's pin shows without hovering, and unpins.
    await expect
      .element(main().getByRole("button", { name: "Unpin Spring launch film" }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("should open a project's page from its card and come back", async () => {
    using _environment = install().environment;
    settings();
    const { screen, router } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("link", { name: "Spring launch film" }).click();
    await expect.poll(() => router.state.location.pathname).toMatch(/^\/projects\/.+/);
    await expect.element(main().getByRole("heading", { name: "Spring launch film" })).toBeVisible();
    await main().getByRole("link", { name: "All projects" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/projects");
    await expect.poll(cardNames).toHaveLength(3);
  });

  it("should be the start page while no chat is open", async () => {
    using _environment = install().environment;
    settings();
    const { screen, router } = await mountApp("/");
    await using _app = screen;
    await expect.element(main().getByRole("heading", { name: "Projects" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("New video project", () => {
  it("creates a project with a library, opens its chat and lists it before any message", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen, router } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await expect.element(dialog()).toBeVisible();
    // Only a name, a library and footage are asked; no folder path or Git words.
    expect(dialog().element().textContent).not.toMatch(/Git|repository|folder|\//i);

    await dialog().getByRole("textbox", { name: "Name" }).fill("Summer promo");
    await dialog().getByRole("combobox", { name: "Library" }).click();
    const options = page.getByRole("option");
    await expect.element(options.first()).toBeVisible();
    const optionText = [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent ?? "",
    );
    expect(optionText).toEqual([
      "Acme Studio2 projects · brand, 5 templates",
      "Northwind clientNo projects yet · brand",
      "New library…",
      "No library",
    ]);
    await page.getByRole("option", { name: /^Acme Studio/ }).click();
    await dialog().getByRole("button", { name: "Create project" }).click();

    await expect.poll(() => calls.create).toEqual([{ name: "Summer promo", libraryId: ACME }]);
    // Its first chat is made straight away and opens.
    await expect
      .poll(() => dispatchedCommands().filter((command) => command.type === "thread.create"))
      .toEqual([expect.objectContaining({ projectId: NEW_PROJECT.id, title: "New chat" })]);
    const created = dispatchedCommands().find((command) => command.type === "thread.create")!;
    await expect
      .poll(() => router.state.location.pathname)
      .toBe(`/${ENVIRONMENT_ID}/${"threadId" in created ? created.threadId : ""}`);
    await expect.element(dialog()).not.toBeInTheDocument();
    // The chat opens with the Editor beside it, before any message.
    await expect.element(page.getByRole("button", { name: "Close Editor" })).toBeInTheDocument();
    // Listed in Recents before any message, and on Projects.
    const recents = page
      .getByRole("navigation", { name: "Projects and chats" })
      .getByRole("tree", { name: "Recents" });
    await expect
      .element(recents.getByRole("treeitem", { name: /^New chat, in Summer promo/ }))
      .toBeVisible();
    expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
    await router.navigate({ to: "/projects" });
    await expect.poll(() => cardNames()).toContain("Summer promo");
    // Nothing is cut yet, so the card shows no length.
    const card = document
      .querySelector('[aria-label="Summer promo"]')
      ?.closest("[data-project-card]");
    expect(card).toBeTruthy();
    expect(card?.textContent).not.toContain("0:00");
    expect(localStorage.getItem(LAST_LIBRARY_KEY)).toContain(ACME);
  });

  it("new video project dialog should preselect the last-used library", async () => {
    using _environment = install().environment;
    localStorage.setItem(LAST_LIBRARY_KEY, JSON.stringify(NORTHWIND));
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await expect
      .element(dialog().getByRole("combobox", { name: "Library" }))
      .toHaveTextContent("Northwind client");
  });

  it("should start with No library when none was used before", async () => {
    using _environment = install().environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await expect
      .element(dialog().getByRole("combobox", { name: "Library" }))
      .toHaveTextContent("No library");
  });

  it("should show where it's saved only when asked", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await dialog().getByRole("textbox", { name: "Name" }).fill("Summer promo");
    expect(dialog().element().textContent).not.toContain(PROJECTS_ROOT);
    await dialog().getByRole("button", { name: "See where it's saved" }).click();
    const place = dialog().getByRole("group", { name: "Where it's saved" });
    await expect.element(place.getByText(PROJECTS_ROOT, { exact: true })).toBeVisible();
    expect(dialog().element().textContent).not.toMatch(/Git|repository/);
  });

  it("should refuse an empty name, mention a name in use and stop at the longest name", async () => {
    const { environment, calls } = install();
    using _environment = environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await dialog().getByRole("textbox", { name: "Name" }).fill("   ");
    await dialog().getByRole("button", { name: "Create project" }).click();
    await expect.element(dialog().getByText("Give the project a name.")).toBeVisible();
    await expect
      .element(dialog().getByRole("textbox", { name: "Name" }))
      .toHaveAttribute("aria-invalid", "true");
    expect(calls.create).toEqual([]);
    // A name already in use is allowed, with a word about it.
    await dialog().getByRole("textbox", { name: "Name" }).fill("spring launch film");
    await expect
      .element(
        dialog().getByText("You already have a project with this name. You can still use it."),
      )
      .toBeVisible();
    // A name stops at the server's limit and says so, rather than failing on Create.
    await dialog()
      .getByRole("textbox", { name: "Name" })
      .fill("a".repeat(VIDEO_PROJECT_NAME_MAX + 10));
    await expect
      .element(dialog().getByRole("textbox", { name: "Name" }))
      .toHaveValue("a".repeat(VIDEO_PROJECT_NAME_MAX));
    await expect
      .element(dialog().getByText(`Names can be up to ${VIDEO_PROJECT_NAME_MAX} characters.`))
      .toBeVisible();
  });

  it("should keep the project when footage import fails", async () => {
    const { environment, calls } = install({ failFootage: true });
    using _environment = environment;
    settings();
    // As in the desktop app, which hands the server the file's path.
    vi.spyOn(footagePicking, "available").mockReturnValue(true);
    vi.spyOn(footagePicking, "pick").mockResolvedValue(["/footage/interview.mov"]);
    const { screen, router } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await dialog().getByRole("textbox", { name: "Name" }).fill("Summer promo");
    await dialog()
      .getByRole("button", { name: /Drop footage or click to choose/ })
      .click();
    await expect
      .element(dialog().getByRole("list", { name: "Footage to add" }))
      .toHaveTextContent("interview.mov");
    await dialog().getByRole("button", { name: "Create project" }).click();

    // The project and its chat stay; one line says what happened and where to add it.
    await expect.element(page.getByText("Couldn't add your footage")).toBeVisible();
    await expect.element(page.getByText(/add the footage in the chat/)).toBeVisible();
    expect(router.state.location.pathname).toMatch(new RegExp(`^/${ENVIRONMENT_ID}/`));
    expect(calls.plans).toBe(1);
    expect(calls.create).toHaveLength(1);
  });

  it("should say why a project couldn't be made and offer Try again", async () => {
    const { environment } = install();
    using _environment = environment;
    settings();
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await main().getByRole("button", { name: "New video project" }).click();
    await dialog().getByRole("textbox", { name: "Name" }).fill("Summer promo");
    await dialog().getByRole("combobox", { name: "Library" }).click();
    await page.getByRole("option", { name: "New library…" }).click();

    // A missing library name is a hint under the field, not a failed create.
    await dialog().getByRole("button", { name: "Create project" }).click();
    await expect
      .element(dialog().getByText("Name the new library, or pick another one."))
      .toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "Create project" })).toBeVisible();
    expect(dialog().getByRole("alert").query()).toBeNull();

    // The library is made, then the server refuses the project.
    const libraries = [...LIBRARIES];
    const failing = videoProjectRpc(
      { summaries: SUMMARIES, libraries },
      {
        [WS_METHODS.libraryCreate]: (input: { readonly name: string }) => {
          const made = { ...LIBRARIES[1]!, id: CONTOSO, name: input.name, linkedProjects: [] };
          libraries.push(made);
          return Effect.succeed(made);
        },
        [WS_METHODS.videoProjectCreate]: () =>
          Effect.fail(
            new VideoProjectError({
              reason: "create-failed",
              explanation: "The project could not be made. Nothing was saved.",
            }),
          ),
      },
    );
    using _failing = installFakeEnvironmentRpc(failing);
    await dialog().getByRole("textbox", { name: "New library name" }).fill("Contoso");
    await dialog().getByRole("button", { name: "Create project" }).click();
    await expect
      .element(dialog().getByRole("alert"))
      .toHaveTextContent("The project could not be made. Nothing was saved.");
    await expect.element(dialog().getByRole("button", { name: "Try again" })).toBeVisible();
    // The new library is listed and chosen, so Try again links it rather than making another.
    await expect
      .element(dialog().getByRole("combobox", { name: "Library" }).getByText("Contoso"))
      .toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "Cancel" })).toBeEnabled();
  });
});

/** Swaps the environment's RPC answers mid-test, keeping the shell it already sent. */
function installFakeEnvironmentRpc(rpc: ReturnType<typeof videoProjectRpc>): Disposable {
  return installFakeEnvironment(CHATS, { projects: [...VIDEO_PROJECTS, WEBSITE], rpc });
}
