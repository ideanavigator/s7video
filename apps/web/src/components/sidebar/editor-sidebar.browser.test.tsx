// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148: the editor's sidebar in the whole app, against the in-process environment with three
// projects. See test/appScenarios.renders.tsx for the fake layers.
import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectColourVariable } from "@t3tools/shared/projectColour";
import type * as Context from "effect/Context";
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
});
const FOUNDER = fakeProject("project-founder", "Founder interview");
const TEASER = fakeProject("project-teaser", "Product teaser");

function chat(id: string, title: string, projectId: ProjectId, at: string): FakeThread {
  return { ...threadWithHistory(id, 1), title, projectId, latestUserMessageAt: at };
}

const LONG_TITLE =
  "Make a 9:16 cut for Reels with captions in our brand font and the new lower-third from the library";

const CHATS = [
  chat("chat-spring", "Remove the silences", SPRING.id, "2026-12-15T10:00:00.000Z"),
  chat("chat-founder", "Captions in brand font", FOUNDER.id, "2026-12-14T10:00:00.000Z"),
  chat("chat-teaser", "9:16 cut for Reels", TEASER.id, "2026-12-13T10:00:00.000Z"),
  // This chat's project is no longer in the shell: it was deleted.
  chat("chat-gone", "Old project chat", ProjectId.make("project-gone"), "2026-12-12T10:00:00.000Z"),
  chat("chat-spring-old", "Client notes on v12", SPRING.id, "2026-12-10T10:00:00.000Z"),
  chat("chat-long", LONG_TITLE, TEASER.id, "2026-12-09T10:00:00.000Z"),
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
  container.style.cssText = "height: 900px; width: 1440px;";
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  return { screen, router };
}

const sidebar = () => page.getByRole("navigation", { name: "Projects and chats" });
const recents = () => sidebar().getByRole("tree", { name: "Recents" });
const recentTitles = () =>
  [...document.querySelectorAll<HTMLElement>("[data-recent-chat]")].map(
    (row) => row.textContent ?? "",
  );
const threadPath = (threadId: string) => `/${ENVIRONMENT_ID}/${threadId}`;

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
    expect(document.body.textContent).not.toMatch(/Settled|All projects/);
    await expect
      .element(sidebar().getByRole("tree", { name: "Pinned" }).getByText("Spring launch film"))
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
    // Each chat carries its project's colour, the same one the project's id gives everywhere.
    const founderRow = recents().getByRole("treeitem", {
      name: "Captions in brand font, in Founder interview",
    });
    const swatch = founderRow.element().querySelector<HTMLElement>("[data-project-swatch]")!;
    expect(swatch.style.backgroundColor).toBe(projectColourVariable(FOUNDER.id));
    expect(getComputedStyle(swatch).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
    // The open chat is marked.
    await expect
      .element(recents().getByRole("treeitem", { name: /^Remove the silences/ }))
      .toHaveAttribute("aria-current", "page");
  });

  it("should name the project when hovering a chat's colour", async () => {
    using _environment = installChats();
    settings();
    const { screen } = await mountApp(threadPath("chat-spring"));
    await using _app = screen;
    const row = recents().getByRole("treeitem", { name: /^9:16 cut for Reels/ });
    await expect.element(row).toBeVisible();
    await page.elementLocator(row.element().querySelector("[data-project-swatch]")!).hover();
    const tip = () =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=tooltip-popup]")].find((popup) =>
        popup.textContent.includes("Product teaser"),
      );
    await expect.poll(() => tip()?.isConnected).toBe(true);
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
    // Projects and Libraries stand in with the projects list until S7V-149 and S7V-151.
    await sidebar().getByRole("link", { name: "Projects" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/settings/projects");
    await act(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("chat-spring") },
      }),
    );
    await sidebar().getByRole("link", { name: "Libraries" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/settings/projects");
    await act(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("chat-spring") },
      }),
    );
    // Pinned projects open the project's page (Settings until S7V-149).
    await sidebar().getByRole("treeitem", { name: "Spring launch film, project" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/settings/projects");
    await act(() =>
      router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("chat-spring") },
      }),
    );
    // New video project and Search open the palette.
    await sidebar().getByRole("button", { name: "New video project" }).first().click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await sidebar()
      .getByRole("button", { name: /^Search/ })
      .click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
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
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^9:16 cut for Reels/);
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
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More for Client notes on v12");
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
    await row.hover();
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
