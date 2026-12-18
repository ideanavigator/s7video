// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148: the chat header's breadcrumb in the editor shell, Projects / <project> / <chat>, in the
// whole app against the in-process environment.
import { createMemoryHistory } from "@tanstack/react-router";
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
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { EditorNewChatButton } from "./EditorChatBreadcrumb";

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

const SPRING = fakeProject("project-spring", "Spring launch film");
const CHAT_TITLE = "Remove the silences";
const CHAT_PATH = `/${ENVIRONMENT_ID}/chat-spring`;

async function mountChat(width = 1440) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  // The viewport stays wide so the sidebar stays open; a narrower app leaves the header the room
  // it has with the Editor open beside the chat.
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [CHAT_PATH] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = `height: 900px; width: ${width}px;`;
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  return { screen, router };
}

// Leaves the header about 450 px beside the open sidebar, as at 1180x760 with the Editor open.
const NARROW_WIDTH = 760;

const textChild = (parent: Element, text: string) =>
  [...parent.children].find((child) => child.textContent === text)!;
const visuallyHidden = (element: Element) => element.getBoundingClientRect().width <= 1;

const breadcrumb = () => page.getByRole("navigation", { name: "Chat breadcrumb" });
const install = () =>
  installFakeEnvironment(
    [{ ...threadWithHistory("chat-spring", 1), title: CHAT_TITLE, projectId: SPRING.id }],
    { projects: [SPRING] },
  );

describe("chat breadcrumb", () => {
  it("should read Projects / project / chat with the project's colour", async () => {
    using _environment = install();
    const { screen } = await mountChat();
    await using _app = screen;
    await expect.element(breadcrumb().getByRole("link", { name: "Projects" })).toBeVisible();
    const projectLink = breadcrumb().getByRole("link", { name: "Open project Spring launch film" });
    await expect.element(projectLink).toBeVisible();
    const swatch = projectLink.element().querySelector<HTMLElement>("[data-project-swatch]")!;
    expect(swatch.style.backgroundColor).toBe(projectColourVariable(SPRING));
    await expect
      .element(breadcrumb().getByRole("button", { name: `Chat actions for ${CHAT_TITLE}` }))
      .toBeVisible();
    // Parts read in order: Projects, the project, the chat.
    expect(breadcrumb().element().textContent).toMatch(
      new RegExp(`^Projects/Spring launch film/${CHAT_TITLE}`),
    );
    // New chat sits after the breadcrumb, not in it.
    const newChat = page.getByRole("button", { name: "New chat in Spring launch film" });
    await expect.element(newChat).toBeVisible();
    expect(breadcrumb().element().contains(newChat.element())).toBe(false);
  });

  it("should give the chat name the room when the header is narrow", async () => {
    using _environment = install();
    const { screen } = await mountChat(NARROW_WIDTH);
    await using _app = screen;
    const projects = breadcrumb().getByRole("link", { name: "Projects" });
    const project = breadcrumb().getByRole("link", { name: "Open project Spring launch film" });
    await expect.element(projects).toBeVisible();
    // Projects becomes a back arrow and the project its colour square; both keep their names.
    expect(projects.element().querySelector("svg")!.getBoundingClientRect().width).toBeGreaterThan(
      0,
    );
    expect(visuallyHidden(textChild(projects.element(), "Projects"))).toBe(true);
    expect(visuallyHidden(textChild(project.element(), "Spring launch film"))).toBe(true);
    // Each icon's target is 28x28, reaching over the gap after it.
    for (const link of [projects, project]) {
      const box = link.element().getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(28);
      // The icon's own box stays narrow, so the layout does not move.
      expect(box.width).toBeLessThan(28);
      for (const x of [box.left + 1, box.left + 27]) {
        const hit = document.elementFromPoint(x, box.top + box.height / 2);
        expect(
          hit?.closest("a"),
          `${link.element().getAttribute("aria-label") ?? "Projects"} at +${Math.round(x - box.left)}`,
        ).toBe(link.element());
      }
    }
    // The whole chat name shows.
    const title = breadcrumb().getByText(CHAT_TITLE).element() as HTMLElement;
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
  });

  it("should spell out Projects and the project when the header is wide", async () => {
    using _environment = install();
    const { screen } = await mountChat();
    await using _app = screen;
    const projects = breadcrumb().getByRole("link", { name: "Projects" });
    const project = breadcrumb().getByRole("link", { name: "Open project Spring launch film" });
    await expect.element(projects).toBeVisible();
    expect(projects.element().querySelector("svg")!.getBoundingClientRect().width).toBe(0);
    expect(visuallyHidden(textChild(projects.element(), "Projects"))).toBe(false);
    expect(visuallyHidden(textChild(project.element(), "Spring launch film"))).toBe(false);
  });

  it("should offer the chat's actions in chat words without the coding ones", async () => {
    using _environment = install();
    const { screen } = await mountChat();
    await using _app = screen;
    await breadcrumb()
      .getByRole("button", { name: `Chat actions for ${CHAT_TITLE}` })
      .click();
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    const items = [...menu.element().querySelectorAll('[role="menuitem"]')].map(
      (item) => item.textContent?.trim() ?? "",
    );
    expect(items).toContain("Rename chat");
    expect(items).toContain("Pin chat");
    expect(items).toContain("Archive chat");
    expect(items.join("|")).not.toMatch(/thread|Settle|Snooze|Copy|branch|worktree/i);
  });

  it("should go back a level from Projects and from the project", async () => {
    using _environment = install();
    const { screen, router } = await mountChat();
    await using _app = screen;
    // Both stand in with the projects list until S7V-149 builds the pages.
    await breadcrumb().getByRole("link", { name: "Projects" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/settings/projects");
    await router.history.back();
    await expect.poll(() => router.state.location.pathname).toBe(CHAT_PATH);
    await breadcrumb().getByRole("link", { name: "Open project Spring launch film" }).click();
    await expect.poll(() => router.state.location.pathname).toBe("/settings/projects");
    expect(router.state.location.search).toMatchObject({ project: expect.any(String) });
  });

  it("should start a new chat in the project", async () => {
    // The app's new-chat path reads the project's files, which this fake environment never
    // answers, so the button is checked on its own: it hands the click to the header's handler.
    const onNewChat = vi.fn();
    await using screen = await render(
      <EditorNewChatButton
        project={{ ...SPRING, environmentId: ENVIRONMENT_ID }}
        onNewChat={onNewChat}
      />,
    );
    await screen.getByRole("button", { name: "New chat in Spring launch film" }).click();
    expect(onNewChat).toHaveBeenCalledOnce();
  });

  it("should rename the chat in place", async () => {
    using _environment = install();
    const { screen } = await mountChat();
    await using _app = screen;
    await breadcrumb()
      .getByRole("button", { name: `Chat actions for ${CHAT_TITLE}` })
      .dblClick();
    const input = page.getByRole("textbox", { name: "Chat name" });
    await expect.element(input).toHaveValue(CHAT_TITLE);
    await input.fill("");
    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(breadcrumb().getByRole("button", { name: `Chat actions for ${CHAT_TITLE}` }))
      .toBeVisible();
  });
});
