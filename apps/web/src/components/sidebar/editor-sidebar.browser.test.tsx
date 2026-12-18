// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148: the editor's sidebar in the whole app, against the in-process environment with three
// projects. See test/appScenarios.renders.tsx for the fake layers.
import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectColourVariable } from "@t3tools/shared/projectColour";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  fakeProject,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";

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

const SPRING = fakeProject("project-spring", "Spring launch film", {
  pinnedAt: "2026-12-01T09:00:00.000Z",
  colour: 1,
});
const FOUNDER = fakeProject("project-founder", "Founder interview", { colour: 2 });
const TEASER = fakeProject("project-teaser", "Product teaser", { colour: 3 });

function chat(
  id: string,
  title: string,
  projectId: ProjectId,
  at: string,
  shell: FakeThread["shell"] = {},
): FakeThread {
  return { ...threadWithHistory(id, 1), title, projectId, latestUserMessageAt: at, shell };
}

const LONG_TITLE =
  "Make a 9:16 cut for Reels with captions in our brand font and the new lower-third from the library";
const PINNED_CHAT = "Brand colours for the intro";

const CHATS = [
  chat("chat-spring", "Remove the silences", SPRING.id, "2026-12-15T10:00:00.000Z"),
  // A reply came after the chat was last opened.
  chat("chat-founder", "Captions in brand font", FOUNDER.id, "2026-12-14T10:00:00.000Z", {
    latestRunCompletedAt: DateTime.makeUnsafe("2026-12-14T10:05:00.000Z"),
  }),
  chat("chat-teaser", "9:16 cut for Reels", TEASER.id, "2026-12-13T10:00:00.000Z"),
  // This chat's project is no longer in the shell: it was deleted.
  chat("chat-gone", "Old project chat", ProjectId.make("project-gone"), "2026-12-12T10:00:00.000Z"),
  chat("chat-spring-old", "Client notes on v12", SPRING.id, "2026-12-10T10:00:00.000Z", {
    status: "running",
  }),
  chat("chat-long", LONG_TITLE, TEASER.id, "2026-12-09T10:00:00.000Z"),
  chat("chat-pinned", PINNED_CHAT, FOUNDER.id, "2026-11-20T10:00:00.000Z", {
    pinnedAt: DateTime.makeUnsafe("2026-12-01T10:00:00.000Z"),
  }),
  ...Array.from({ length: 30 }, (_, index) =>
    chat(
      `chat-${String(index).padStart(2, "0")}`,
      `Chat ${String(index).padStart(2, "0")}`,
      [SPRING.id, FOUNDER.id, TEASER.id][index % 3]!,
      new Date(Date.UTC(2026, 11, 1) + index * 60_000).toISOString(),
    ),
  ),
];

// The in-process environment keeps its first fixture for the whole file, so every test shares one.
const installChats = () => installFakeEnvironment(CHATS, { projects: [SPRING, FOUNDER, TEASER] });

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

const sidebar = () => page.getByRole("navigation", { name: "Projects and chats" });
const recents = () => sidebar().getByRole("tree", { name: "Recents" });
const pinnedTree = () => sidebar().getByRole("tree", { name: "Pinned" });
const recentTitles = () =>
  [...document.querySelectorAll<HTMLElement>("[data-recent-chat]")].map(
    (row) => row.textContent ?? "",
  );
const threadPath = (threadId: string) => `/${ENVIRONMENT_ID}/${threadId}`;
const commandsOfType = (type: string) =>
  dispatchedCommands().filter((command) => command.type === type);
const threadIdsOf = (type: string) =>
  commandsOfType(type).map((command) => ("threadId" in command ? command.threadId : null));
const focusedLabel = () => document.activeElement?.getAttribute("aria-label") ?? "";

/** sRGB of any CSS colour, as the browser paints it. */
function paintedRgb(colour: string): readonly [number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d")!;
  context.fillStyle = colour;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!];
}

function contrast(foreground: string, background: string): number {
  const luminance = (colour: string) => {
    const [r, g, b] = paintedRgb(colour).map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

function paintedBackground(element: Element): string {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const background = getComputedStyle(node).backgroundColor;
    if (background !== "rgba(0, 0, 0, 0)" && background !== "transparent") return background;
  }
  return getComputedStyle(document.body).backgroundColor;
}

/** Mod+Shift+], T3 Code's default "next thread" shortcut, sent to the window. */
function pressNextChat() {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "]",
      code: "BracketRight",
      shiftKey: true,
      metaKey: mac,
      ctrlKey: !mac,
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("editor sidebar", () => {
  it("editor sidebar should render nav rows, pinned and recents", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;

    for (const name of ["New video project", "Projects", "Libraries"]) {
      await expect.element(sidebar().getByText(name, { exact: true }).first()).toBeVisible();
    }
    await expect.element(sidebar().getByRole("button", { name: /^Search/ })).toBeVisible();
    // T3 Code's thread list is not in the editor's sidebar.
    expect(document.body.textContent).not.toMatch(/Settled/);
    expect(sidebar().element().querySelector('[role="combobox"]')).toBeNull();

    // Pinned holds pinned projects, then pinned chats; Recents is strictly newest first.
    await expect.element(pinnedTree().getByText("Spring launch film")).toBeVisible();
    await expect
      .element(pinnedTree().getByRole("treeitem", { name: `${PINNED_CHAT}, in Founder interview` }))
      .toBeVisible();
    await expect
      .poll(() => recentTitles().slice(0, 5))
      .toEqual([
        "Remove the silences",
        "Captions in brand font",
        "9:16 cut for Reels",
        "Client notes on v12",
        LONG_TITLE,
      ]);
    expect(recentTitles()).not.toContain(PINNED_CHAT);
    // Under Pinned, a project is a folder in its colour and a chat a square.
    const pinnedSwatch = (name: RegExp) =>
      pinnedTree()
        .getByRole("treeitem", { name })
        .element()
        .querySelector("[data-project-swatch]")!;
    expect(pinnedSwatch(/^Spring launch film, project$/).tagName.toLowerCase()).toBe("svg");
    expect(pinnedSwatch(new RegExp(`^${PINNED_CHAT}`)).tagName.toLowerCase()).toBe("span");

    // Each chat carries its project's stored colour.
    const founderRow = recents().getByRole("treeitem", { name: /^Captions in brand font/ });
    const swatch = founderRow.element().querySelector<HTMLElement>("[data-project-swatch]")!;
    expect(swatch.style.backgroundColor).toBe(projectColourVariable(FOUNDER));
    expect(swatch.style.backgroundColor).toBe("var(--project-2)");
    expect(getComputedStyle(swatch).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    // The open chat is marked.
    await expect
      .element(recents().getByRole("treeitem", { name: /^Remove the silences/ }))
      .toHaveAttribute("aria-current", "page");

    // State dots, named in the row's accessible name.
    await expect
      .element(
        recents().getByRole("treeitem", {
          name: "Client notes on v12, in Spring launch film, Working",
        }),
      )
      .toBeVisible();
    await expect
      .element(
        recents().getByRole("treeitem", {
          name: "Captions in brand font, in Founder interview, New reply",
        }),
      )
      .toBeVisible();
    const dots = [...document.querySelectorAll<HTMLElement>("[data-chat-state]")].map(
      (dot) => dot.dataset.chatState,
    );
    expect(dots).toEqual(expect.arrayContaining(["working", "new-reply"]));
  });

  it("should give the nav rows AA contrast in both themes", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const row = sidebar().getByText("New video project", { exact: true }).first();
    await expect.element(row).toBeVisible();
    const root = document.documentElement;
    const hadDark = root.classList.contains("dark");
    try {
      for (const dark of [false, true]) {
        root.classList.toggle("dark", dark);
        for (const name of ["New video project", "Search", "Projects", "Libraries"]) {
          const text = sidebar().getByText(name, { exact: true }).first().element();
          const ratio = contrast(getComputedStyle(text).color, paintedBackground(text));
          expect(ratio, `${name} in ${dark ? "dark" : "light"}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    } finally {
      root.classList.toggle("dark", hadDark);
    }
  });

  it("should name the project and the chat's state when hovering a chat", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const tip = (text: string) =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=tooltip-popup]")].find((popup) =>
        popup.textContent.includes(text),
      );
    const row = recents().getByRole("treeitem", { name: /^9:16 cut for Reels/ });
    await expect.element(row).toBeVisible();
    await page.elementLocator(row.element().querySelector("[data-project-swatch]")!).hover();
    await expect.poll(() => tip("Product teaser")?.isConnected).toBe(true);

    await pinnedTree().getByText("Spring launch film").hover();
    await expect.poll(() => tip("Project · Spring launch film")?.isConnected).toBe(true);

    const working = recents().getByRole("treeitem", { name: /^Client notes on v12/ });
    await page.elementLocator(working.element().querySelector("span.truncate")!).hover();
    await expect.poll(() => tip("Working")?.textContent).toContain("Client notes on v12");

    // The row's More button names what it does.
    await working.getByRole("button", { name: "More for Client notes on v12" }).hover();
    await expect.poll(() => tip("Rename, pin or archive")?.isConnected).toBe(true);
  });

  it("should open a chat in another project in one click", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await recents()
      .getByRole("treeitem", { name: /^9:16 cut for Reels/ })
      .click();
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-teaser"));
    const breadcrumb = page.getByRole("navigation", { name: "Chat breadcrumb" });
    await expect.element(breadcrumb.getByText("Product teaser")).toBeVisible();
    await expect
      .element(recents().getByRole("treeitem", { name: /^9:16 cut for Reels/ }))
      .toHaveAttribute("aria-current", "page");
  });

  it("should open each top row's target", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const backToChat = () =>
      act(() =>
        router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("chat-spring") },
        }),
      );
    // Projects opens the Projects page (S7V-149); Libraries opens the Libraries page (S7V-151).
    await sidebar().getByRole("link", { name: "Projects" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/projects");
    await backToChat();
    await sidebar().getByRole("link", { name: "Libraries" }).click();
    await expect.poll(() => router.state.location.pathname).toMatch(/^\/libraries\/?$/u);
    await backToChat();
    // Pinned projects open the project's page.
    await sidebar().getByRole("treeitem", { name: "Spring launch film, project" }).click();
    await expect.poll(() => router.state.location.pathname).toMatch(/^\/projects\/.+/);
    await backToChat();
    // New video project opens its dialog (S7V-149); Search opens Search (S7V-152).
    await sidebar().getByRole("button", { name: "New video project" }).first().click();
    await expect.element(page.getByRole("dialog", { name: "New video project" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await sidebar()
      .getByRole("button", { name: /^Search/ })
      .click();
    await expect.element(page.getByTestId("search-dialog")).toBeVisible();
  });

  it("should reach every row by keyboard with a name", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const first = recents().getByRole("treeitem", { name: /^Remove the silences/ });
    await expect.element(first).toBeVisible();
    // The list is one Tab stop; arrows move inside it and Enter opens.
    await act(() => (first.element() as HTMLElement).focus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(focusedLabel()).toMatch(/^9:16 cut for Reels/);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-teaser"));
    // The focused row's More button is the next Tab stop.
    await act(() =>
      (
        recents()
          .getByRole("treeitem", { name: /^Client notes/ })
          .element() as HTMLElement
      ).focus(),
    );
    await userEvent.keyboard("{Tab}");
    expect(focusedLabel()).toBe("More for Client notes on v12");
  });

  it("should walk the listed chats with the next-chat shortcut", async () => {
    using _environment = installChats();
    settings();
    const { screen, router } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await expect
      .element(recents().getByRole("treeitem", { name: /^Remove the silences/ }))
      .toBeVisible();
    pressNextChat();
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-founder"));
    await expect
      .element(recents().getByRole("treeitem", { name: /^Captions in brand font/ }))
      .toHaveAttribute("aria-current", "page");
    pressNextChat();
    await expect.poll(() => router.state.location.pathname).toBe(threadPath("chat-teaser"));
  });
});

describe("editor sidebar chat menu", () => {
  const openMenuFor = async (title: string) => {
    const row = sidebar().getByRole("treeitem", { name: new RegExp(`^${title}`) });
    await row.hover();
    await row.getByRole("button", { name: `More for ${title}` }).click();
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    return menu;
  };

  it("should offer rename, pin and archive in chat words, and send each", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;

    const menu = await openMenuFor("9:16 cut for Reels");
    const items = [...menu.element().querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent?.trim() ?? "",
    );
    expect(items).toEqual(["Rename chat", "Pin chat", "Archive chat"]);
    await menu.getByRole("menuitem", { name: "Pin chat" }).click();
    await expect.poll(() => threadIdsOf("thread.pin")).toEqual(["chat-teaser"]);

    await (
      await openMenuFor("Captions in brand font")
    )
      .getByRole("menuitem", { name: "Archive chat" })
      .click();
    await expect.poll(() => threadIdsOf("thread.archive")).toEqual(["chat-founder"]);
  });

  it("should ask in chat words before unpinning a chat", async () => {
    using _environment = installChats();
    settings({ confirmThreadUnpin: true });
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await (await openMenuFor(PINNED_CHAT)).getByRole("menuitem", { name: "Unpin chat" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().textContent).toContain(`Unpin the chat "${PINNED_CHAT}"?`);
    expect(dialog.element().textContent).toContain("It moves from Pinned back to Recents.");
    expect(dialog.element().textContent).not.toMatch(/thread/i);
    await dialog.getByRole("button", { name: /^(Confirm|OK|Unpin|Continue)$/ }).click();
    await expect.poll(() => threadIdsOf("thread.unpin")).toEqual(["chat-pinned"]);
  });

  it("should rename in place with F2, keep focus on the row, and refuse an empty name", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const row = () => recents().getByRole("treeitem", { name: /Captions in brand font/ });
    await expect.element(row()).toBeVisible();
    const renames = () => commandsOfType("thread.metadata.update");

    // Escape cancels and sends nothing; focus comes back to the same row.
    await act(() => (row().element() as HTMLElement).focus());
    await userEvent.keyboard("{F2}");
    const input = page.getByRole("textbox", { name: "Chat name" });
    await expect.element(input).toHaveValue("Captions in brand font");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    await expect.poll(focusedLabel).toMatch(/^Captions in brand font/);
    expect(renames()).toEqual([]);

    // Enter commits once.
    await userEvent.keyboard("{F2}");
    await input.fill("Captions, brand font");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).not.toBeInTheDocument();
    await expect
      .poll(() => renames().map((command) => "title" in command && command.title))
      .toEqual(["Captions, brand font"]);
    await expect.poll(focusedLabel).toMatch(/^Captions in brand font/);

    // An empty name is refused with a note.
    await userEvent.keyboard("{F2}");
    await input.fill("   ");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("A chat needs a name")).toBeVisible();
    expect(renames()).toHaveLength(1);
  });
});

describe("editor sidebar edge cases", () => {
  it("should page Recents after 15 with Show more", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await expect.poll(recentTitles).toHaveLength(15);
    await sidebar().getByRole("button", { name: "Show more" }).click();
    await expect.poll(recentTitles).toHaveLength(30);
    await sidebar().getByRole("button", { name: "Show more" }).click();
    await expect.poll(recentTitles).toHaveLength(35);
    expect(recentTitles().at(-1)).toBe("Chat 00");
    await expect
      .element(sidebar().getByRole("button", { name: "Show more" }))
      .not.toBeInTheDocument();
  });

  it("should drop chats of a deleted project", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await expect.poll(recentTitles).toHaveLength(15);
    expect(recentTitles()).not.toContain("Old project chat");
  });

  it("should truncate long chat titles with a tooltip", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"), [1180, 760]);
    await using _app = screen;
    const row = recents().getByRole("treeitem", { name: new RegExp(`^${LONG_TITLE}`) });
    await expect.element(row).toBeVisible();
    const title = row.element().querySelector<HTMLElement>("span.truncate")!;
    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth);
    await page.elementLocator(title).hover();
    const tip = () =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=tooltip-popup]")].find((popup) =>
        popup.textContent.includes(LONG_TITLE),
      );
    await expect.poll(() => tip()?.isConnected).toBe(true);
  });

  it("should show T3 Code's sidebar with the Developer setting on", async () => {
    using _environment = installChats();
    settings({ showDeveloperSettings: true });
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    await expect.element(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^New thread/ }).first()).toBeVisible();
    expect(document.querySelector("[data-recent-chat]")).toBeNull();
  });
});
