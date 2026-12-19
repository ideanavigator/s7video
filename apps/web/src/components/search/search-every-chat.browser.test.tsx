// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-152: Search in the whole app, against the in-process environment with three projects, their
// chats, a message to find and a clip. See test/fakeEnvironment.ts for what the fake answers.
import { createMemoryHistory } from "@tanstack/react-router";
import { EditId, ProjectId, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { installCommandPaletteCommands } from "~/shortcuts/commandPaletteCommands";
import { useEditorMediaRequestStore } from "../editor/editorMediaRequest";
import {
  ENVIRONMENT_ID,
  fakeProject,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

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

const SPRING = fakeProject("project-spring", "Spring launch film", { colour: 1 });
const FOUNDER = fakeProject("project-founder", "Founder interview", { colour: 2 });
const TEASER = fakeProject("project-teaser", "Product teaser", { colour: 3 });
// A project with a clip and no chat yet.
const BRAND = fakeProject("project-brand", "Brand kit", { colour: 4 });
const LONG_NAME = "Wedding highlights for the Kowalski family, second edit";
const LONG = fakeProject("project-long", LONG_NAME, { colour: 5 });

// Day groups follow the local calendar, so the clock is fixed at noon on a local day.
const MIDNIGHT = new Date(2026, 11, 18).getTime();
const HOUR = 60 * 60 * 1000;
const NOON = MIDNIGHT + 12 * HOUR;
const at = (ms: number) => new Date(ms).toISOString();
const TODAY = (minutes: number) => at(NOON - HOUR - minutes * 60_000);
const YESTERDAY = at(MIDNIGHT - 12 * HOUR);
const THIS_WEEK = at(MIDNIGHT - 3 * 24 * HOUR - 12 * HOUR);
const OLDER = (minutes: number) => at(MIDNIGHT - 30 * 24 * HOUR - minutes * 60_000);

function chat(id: string, title: string, projectId: ProjectId, latest: string): FakeThread {
  return { ...threadWithHistory(id, 1), title, projectId, latestUserMessageAt: latest };
}

const FILLER = 500;
const CHATS = [
  chat("chat-notes", "Client notes on v12", SPRING.id, TODAY(0)),
  chat("chat-music", "Swap the music", TEASER.id, TODAY(1)),
  chat("chat-aika", "Titles for Aika", FOUNDER.id, YESTERDAY),
  chat("chat-captions", "Captions in brand font", FOUNDER.id, at(Date.parse(YESTERDAY) - 60_000)),
  chat("chat-reels", "9:16 cut for Reels", TEASER.id, THIS_WEEK),
  ...Array.from({ length: FILLER }, (_, index) =>
    chat(
      `chat-old-${String(index).padStart(3, "0")}`,
      `Old chat ${String(index).padStart(3, "0")}`,
      [SPRING.id, FOUNDER.id, TEASER.id][index % 3]!,
      OLDER(index),
    ),
  ),
];

// The in-process environment keeps its first fixture for the whole file, so every test shares one.
// The clock is fixed too (only Date; timers stay real), so the day groups hold.
interface SearchEnvironmentOptions {
  /** The projects the server calls video projects; unanswered (all listed) when absent. */
  readonly videoProjects?: ReadonlyArray<ProjectId>;
}

/** Brand kit is a code project here: the editor shell has no page for it. */
const WITH_VIDEO_PROJECTS: SearchEnvironmentOptions = {
  videoProjects: [SPRING.id, FOUNDER.id, TEASER.id, LONG.id],
};

const installChats = (options: SearchEnvironmentOptions = {}) => {
  const stack = new DisposableStack();
  vi.setSystemTime(NOON);
  stack.defer(() => vi.useRealTimers());
  stack.use(installSearchEnvironment(options));
  return stack;
};

const installSearchEnvironment = (options: SearchEnvironmentOptions = {}) =>
  installFakeEnvironment(CHATS, {
    projects: [SPRING, FOUNDER, TEASER, BRAND, LONG],
    ...(options.videoProjects === undefined
      ? {}
      : {
          rpc: {
            [WS_METHODS.videoProjectSummaries]: () =>
              Effect.succeed(
                options.videoProjects!.map((projectId) => ({
                  projectId,
                  durationMs: 0,
                  hasPicture: false,
                  versionCount: 0,
                  openComments: 0,
                  libraryId: null,
                })),
              ),
          },
        }),
    messages: [
      {
        threadId: ThreadId.make("chat-aika"),
        projectId: FOUNDER.id,
        source: "user",
        text: "Make a lower-third with Aika's name and title",
      },
    ],
    media: [
      {
        projectId: FOUNDER.id,
        mediaId: EditId.make("founder-interview"),
        label: "Founder Interview.mp4",
        kind: "video",
      },
      {
        projectId: SPRING.id,
        mediaId: EditId.make("b-roll"),
        label: "b-roll street.mp4",
        kind: "video",
      },
      {
        projectId: BRAND.id,
        mediaId: EditId.make("brand-logo"),
        label: "Brand logo.png",
        kind: "image",
      },
    ],
  });

function settings(overrides: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {}) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  });
}

async function mountApp(path: string) {
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  // The app installs the palette keys at start-up (appInit), which a rendered AppRoot skips.
  const uninstall = installCommandPaletteCommands(router);
  return {
    screen: {
      [Symbol.asyncDispose]: async () => {
        uninstall();
        await screen[Symbol.asyncDispose]();
      },
    },
    router,
  };
}

const threadPath = (threadId: string) => `/${ENVIRONMENT_ID}/${threadId}`;
const sidebar = () => page.getByRole("navigation", { name: "Projects and chats" });
const dialog = () => page.getByTestId("search-dialog");
const searchInput = () => dialog().getByRole("combobox");
const rowTitles = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-testid=search-dialog] [data-slot=command-item]",
    ),
  ].map((row) => row.querySelector("[dir], .truncate")?.textContent ?? row.textContent ?? "");
const groupLabels = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-testid=search-dialog] [data-slot=command-group-label]",
    ),
  ].map((label) => label.textContent);

/** Mod+K, the palette key, sent to the window as a person would press it. */
/** Presses ⌘ (Ctrl off a Mac) with a letter key, as the app's shortcuts read it. */
function pressMod(
  letter: string,
  options: { readonly shift?: boolean; readonly alt?: boolean } = {},
) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: options.shift ? letter.toUpperCase() : letter,
      code: `Key${letter.toUpperCase()}`,
      metaKey: mac,
      ctrlKey: !mac,
      shiftKey: options.shift ?? false,
      altKey: options.alt ?? false,
      bubbles: true,
      cancelable: true,
    }),
  );
}

const pressModK = () => pressMod("k");

async function openFromSidebar() {
  // Once the shell has loaded, Recents lists the newest chat.
  await expect.element(sidebar().getByText("Client notes on v12")).toBeVisible();
  // The chat focuses its composer once it has loaded; wait for that, so it can't take focus later.
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  await sidebar()
    .getByRole("button", { name: /^Search/ })
    .click();
  await expect.element(dialog()).toBeVisible();
}

describe("search every chat", () => {
  it("search dialog should tag each chat with its project", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();

    await expect.poll(groupLabels).toEqual(["Today", "Yesterday", "This week", "Older"]);
    const firstFive = rowTitles().slice(0, 5);
    expect(firstFive).toEqual([
      "Client notes on v12",
      "Swap the music",
      "Titles for Aika",
      "Captions in brand font",
      "9:16 cut for Reels",
    ]);
    // Each row names its project and shows its colour.
    const tag = (title: string) =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=command-item]")]
        .find((row) => row.textContent?.includes(title))!
        .querySelector<HTMLElement>("[data-search-project]")!;
    expect(tag("Swap the music").dataset.searchProject).toBe("Product teaser");
    expect(tag("Titles for Aika").dataset.searchProject).toBe("Founder interview");
    expect(
      tag("Titles for Aika").querySelector<HTMLElement>("[data-project-swatch]")!.style
        .backgroundColor,
    ).toBe("var(--project-2)");
    // The filters and the project menu are there, in plain words.
    for (const name of ["Chats", "Projects", "Media"]) {
      await expect.element(dialog().getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect.element(dialog().getByRole("button", { name: "All projects" })).toBeVisible();
  });

  it("should page 500 chats by 50", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();

    const chatRows = () => rowTitles().filter((title) => !/older chats/.test(title)).length;
    await expect.poll(chatRows).toBe(50);
    // Scrolling to the end of the list shows the next 50.
    const more = dialog().getByText("Show older chats");
    await expect.element(more).toBeInTheDocument();
    more.element().scrollIntoView({ block: "end" });
    await expect.poll(chatRows).toBe(100);
    // Choosing the row does too (a click that does not scroll it into view first).
    (dialog().getByText("Show older chats").element() as HTMLElement).click();
    await expect.poll(chatRows).toBe(150);
  });

  it("should find a chat in another project by a word said in it and open it", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();

    await userEvent.type(searchInput(), "lower");
    const row = dialog().getByRole("option", { name: /Titles for Aika/ });
    await expect.element(row).toBeVisible();
    await expect.element(row.getByText("Founder interview")).toBeVisible();
    // The word is highlighted in what was said.
    await expect.element(row.getByText("You:")).toBeVisible();
    // Polled: the row may first show the match for a shorter prefix still being typed.
    await expect
      .poll(() => row.element().querySelector("mark")?.textContent?.toLowerCase())
      .toBe("lower");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-aika"));
    await expect.element(dialog()).not.toBeInTheDocument();
  });

  it("should open from ⌘K and return focus on Esc", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    // The chat focuses its composer once it has loaded; wait for that, so it can't take focus later.
    await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
    const projectsRow = sidebar().getByRole("link", { name: "Projects", exact: true });
    await expect.element(projectsRow).toBeVisible();
    (projectsRow.element() as HTMLElement).focus();

    pressModK();
    await expect.element(dialog()).toBeVisible();
    await expect.element(searchInput()).toHaveFocus();
    // Keyboard alone: type, move and open.
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement).toBe(projectsRow.element());
    // After a result opened a chat, the next Search still gives focus back on Esc.
    pressModK();
    await userEvent.keyboard("brand");
    await expect
      .element(dialog().getByRole("option", { name: /Captions in brand font/ }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(dialog()).not.toBeInTheDocument();
    (projectsRow.element() as HTMLElement).focus();
    pressModK();
    await expect.element(searchInput()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.poll(() => document.activeElement).toBe(projectsRow.element());
    // ⌘K again closes it as it opened it.
    pressModK();
    await expect.element(dialog()).toBeVisible();
    pressModK();
    await expect.element(dialog()).not.toBeInTheDocument();
  });

  it("should fade the page, keep Tab inside and close on a click outside", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    // Its own backdrop, as T3 Code's palette has: Search is not nested in the palette's dialog.
    const backdrop = document.querySelector<HTMLElement>("[data-slot=command-dialog-backdrop]");
    expect(backdrop).not.toBeNull();
    // Tab, many times over and both ways, stays in Search. Base UI's focus guards send focus back
    // in, so each press is checked once it has settled.
    for (const key of [
      ...Array.from({ length: 12 }, () => "{Tab}"),
      ...Array.from({ length: 5 }, () => "{Shift>}{Tab}{/Shift}"),
    ]) {
      await userEvent.keyboard(key);
      await expect.poll(() => dialog().element().contains(document.activeElement)).toBe(true);
    }
    await userEvent.click(page.elementLocator(backdrop!), { position: { x: 12, y: 12 } });
    await expect.element(dialog()).not.toBeInTheDocument();
  });

  it("should keep T3 Code's file picker, project search and theme list from opening over it", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    pressMod("p");
    pressMod("f", { shift: true });
    pressMod("a", { alt: true });
    await expect.element(searchInput()).toHaveFocus();
    expect(document.querySelector("[data-testid=command-palette]")).toBeNull();
    // Closed, the keys work as before.
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    pressMod("p");
    await expect.element(page.getByTestId("command-palette")).toBeVisible();
  });

  it("should point to the kinds that match when the chosen one has none", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await userEvent.type(searchInput(), "interview");
    await expect
      .element(dialog().getByTestId("search-empty"))
      .toHaveTextContent("No chats match “interview”.");
    await expect
      .element(dialog().getByTestId("search-elsewhere"))
      .toHaveTextContent("1 project matches in Projects. 1 file matches in Media.");
    await dialog().getByRole("button", { name: "Look in Media" }).click();
    await expect.poll(rowTitles).toEqual(["Founder Interview.mp4"]);
  });

  it("should move and open with the keyboard alone", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    pressModK();
    await expect.element(searchInput()).toHaveFocus();
    await userEvent.keyboard("brand");
    await expect
      .element(dialog().getByRole("option", { name: /Captions in brand font/ }))
      .toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowUp}{Enter}");
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-captions"));
  });

  it("should hide coding commands in search mode", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    pressModK();
    await expect.element(dialog()).toBeVisible();
    expect(document.querySelector("[data-testid=command-palette]")).toBeNull();
    for (const query of ["new", "git", "settings", ">", "/"]) {
      await userEvent.clear(searchInput());
      if (query.length > 0) await userEvent.type(searchInput(), query);
      const text = dialog().element().textContent ?? "";
      for (const word of [
        "New thread",
        "Add project",
        "Git URL",
        "Clone",
        "Open settings",
        "Toggle terminal",
        "Branch",
      ]) {
        expect(text).not.toContain(word);
      }
    }
  });

  it("should list projects and open a project page", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "Projects", exact: true }).click();
    await expect
      .poll(rowTitles)
      .toEqual([
        "Brand kit",
        "Founder interview",
        "Product teaser",
        "Spring launch film",
        LONG_NAME,
      ]);
    // Projects lists projects: a one-project filter has nothing to narrow there.
    expect(dialog().getByRole("button", { name: "All projects" }).query()).toBeNull();
    await userEvent.type(searchInput(), "found");
    await expect.poll(rowTitles).toEqual(["Founder interview"]);
    await userEvent.keyboard("{Enter}");
    // The project's page (S7V-149); a project that isn't a video project's goes on to Settings.
    await expect.poll(() => router.state.location.pathname).not.toBe(threadPath("chat-notes"));
    expect(decodeURIComponent(router.state.location.href)).toContain("project-founder");
  });

  it("should find media by file name and open its project with the clip chosen", async () => {
    using _environment = installChats();
    settings();
    useEditorMediaRequestStore.setState({ request: null });
    const { screen, router } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "Media", exact: true }).click();
    await expect
      .poll(rowTitles)
      .toEqual(["Founder Interview.mp4", "b-roll street.mp4", "Brand logo.png"]);
    await userEvent.type(searchInput(), "interview");
    const row = dialog().getByRole("option", { name: /Founder Interview\.mp4/ });
    await expect.element(row).toBeVisible();
    await expect.element(row.getByText("Founder interview")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    // The project's newest chat, with the Editor open and the clip asked for in Media.
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-aika"));
    expect(useEditorMediaRequestStore.getState().request).toMatchObject({
      projectKey: `${ENVIRONMENT_ID}:${FOUNDER.id}`,
      mediaId: "founder-interview",
    });
    await expect
      .poll(() => JSON.stringify(useRightPanelStore.getState().byThreadKey).includes("editor"))
      .toBe(true);
  });

  it("should open the project page for a clip in a project with no chat, asking nothing of an Editor", async () => {
    using _environment = installChats();
    settings();
    useEditorMediaRequestStore.setState({ request: null });
    const { screen, router } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "Media", exact: true }).click();
    await userEvent.type(searchInput(), "logo");
    await expect.poll(rowTitles).toEqual(["Brand logo.png"]);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => router.state.location.pathname).not.toBe(threadPath("chat-notes"));
    expect(decodeURIComponent(router.state.location.href)).toContain("project-brand");
    // No Editor shows it now, so none may take it later.
    expect(useEditorMediaRequestStore.getState().request).toBeNull();
  });

  it("should say so when media search fails, not that nothing matched", async () => {
    using _environment = installChats();
    using _failing = installFakeEnvironment(CHATS, {
      projects: [SPRING, FOUNDER, TEASER, BRAND],
      media: "fails",
    });
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "Media", exact: true }).click();
    // A query no other test asks, so no earlier answer is reused.
    await userEvent.type(searchInput(), "rushes");
    await expect
      .element(dialog().getByText("Couldn't search media.", { exact: false }))
      .toBeVisible();
    expect(dialog().getByText("No media match", { exact: false }).query()).toBeNull();
  });

  it("project filter should limit chats to one project and Search all projects clears it", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "All projects" }).click();
    await page.getByRole("menuitemradio", { name: "Founder interview" }).click();
    await expect
      .element(dialog().getByRole("button", { name: "Only Founder interview" }))
      .toBeVisible();
    await expect
      .poll(() => rowTitles().slice(0, 2))
      .toEqual(["Titles for Aika", "Captions in brand font"]);
    const tags = [...document.querySelectorAll<HTMLElement>("[data-search-project]")].map(
      (tag) => tag.dataset.searchProject,
    );
    expect(new Set(tags)).toEqual(new Set(["Founder interview"]));

    await userEvent.type(searchInput(), "music");
    await expect
      .element(dialog().getByTestId("search-empty"))
      .toHaveTextContent("No chats match “music”.");
    await dialog().getByRole("button", { name: "Search all projects" }).click();
    await expect.element(dialog().getByRole("option", { name: /Swap the music/ })).toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "All projects" })).toBeVisible();
  });

  it("should leave ⌘K to T3 Code's palette with the Developer setting on", async () => {
    using _environment = installChats();
    settings({ showDeveloperSettings: true });
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await expect.element(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
    pressModK();
    await expect.element(page.getByTestId("command-palette")).toBeVisible();
    expect(document.querySelector("[data-testid=search-dialog]")).toBeNull();
  });
  // These two say which projects are video projects. The app keeps that answer for two seconds
  // across tests, so they give the same one, and come last so no test before expects all.
  it("should open from the Projects page's Search button and give focus back to it", async () => {
    using _environment = installChats(WITH_VIDEO_PROJECTS);
    settings();
    const { screen } = await mountApp("/");
    await using _app = screen;
    const button = page.getByRole("main").getByRole("button", { name: /^Search/ });
    await expect.element(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    await button.click();
    await expect.element(dialog()).toBeVisible();
    await expect.element(searchInput()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(button).toHaveFocus();
  });

  it("should list only video projects once the server says which they are", async () => {
    using _environment = installChats(WITH_VIDEO_PROJECTS);
    settings();
    const { screen } = await mountApp(threadPath("chat-notes"));
    await using _app = screen;
    await openFromSidebar();
    await dialog().getByRole("button", { name: "Projects", exact: true }).click();
    await expect
      .poll(rowTitles)
      .toEqual(["Founder interview", "Product teaser", "Spring launch film", LONG_NAME]);
    await dialog().getByRole("button", { name: "Chats", exact: true }).click();
    await dialog().getByRole("button", { name: "All projects" }).click();
    await expect
      .element(page.getByRole("menuitemradio", { name: "Spring launch film" }))
      .toBeVisible();
    expect(page.getByRole("menuitemradio", { name: "Brand kit" }).query()).toBeNull();
    // A long name is cut, with the whole name a hover away, and the button stays clear of the
    // query (S7V-152 UX R4).
    await page.getByRole("menuitemradio", { name: LONG_NAME }).click();
    const filter = dialog().getByRole("button", { name: `Only ${LONG_NAME}` });
    await expect.element(filter).toBeVisible();
    const input = searchInput().element() as HTMLInputElement;
    const textEnd =
      input.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(input).paddingRight);
    expect(textEnd).toBeLessThanOrEqual(filter.element().getBoundingClientRect().left);
  });
});
