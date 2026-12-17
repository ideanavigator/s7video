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
import { EditorChatBreadcrumbLead } from "./EditorChatBreadcrumb";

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

async function mountChat() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [CHAT_PATH] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  return { screen, router };
}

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
    expect(swatch.style.backgroundColor).toBe(projectColourVariable(SPRING.id));
    await expect
      .element(breadcrumb().getByRole("button", { name: `Chat actions for ${CHAT_TITLE}` }))
      .toBeVisible();
    // Parts read in order: Projects, the project, the chat.
    expect(breadcrumb().element().textContent).toMatch(
      new RegExp(`^Projects/Spring launch film/${CHAT_TITLE}`),
    );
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
      <EditorChatBreadcrumbLead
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
