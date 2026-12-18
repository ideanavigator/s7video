// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-152: Search against a server that leaves older settled chats out of the shell
// (`shellOlderSettled`), as a long-used app does: browsing pages them in, retrying a failed page,
// and typing finds them by title or by what was said. See test/fakeEnvironment.ts.
import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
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
  fakeProject,
  installFakeEnvironment,
  serveOlderSettledPages,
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

const MIDNIGHT = new Date(2026, 11, 18).getTime();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOON = MIDNIGHT + 12 * HOUR;
const at = (ms: number) => new Date(ms).toISOString();
// The server's cut: chats settled more than a week ago are left out of the shell.
const CUT = at(MIDNIGHT - 7 * DAY);

function chat(id: string, title: string, projectId: ProjectId, latest: number): FakeThread {
  return { ...threadWithHistory(id, 1), title, projectId, latestUserMessageAt: at(latest) };
}

/** A chat settled `daysAgo` days ago, below the cut, so the shell leaves it out. */
function settledChat(id: string, title: string, projectId: ProjectId, daysAgo: number) {
  const latest = MIDNIGHT - daysAgo * DAY;
  return {
    ...chat(id, title, projectId, latest),
    shell: {
      settledOverride: "settled" as const,
      settledAt: DateTime.makeUnsafe(at(latest + HOUR)),
    },
  };
}

const CHATS = [
  chat("chat-notes", "Client notes on v12", SPRING.id, NOON - HOUR),
  chat("chat-aika", "Titles for Aika", FOUNDER.id, MIDNIGHT - 12 * HOUR),
  settledChat("chat-wedding", "Wedding rough cut", SPRING.id, 40),
  settledChat("chat-pickups", "Interview pickups", FOUNDER.id, 41),
];

// The in-process environment keeps its first fixture for the whole file, so every test shares
// one. Its pages of older chats fail until a test lets them through, so it can try again.
const installChats = (): Disposable => {
  const stack = new DisposableStack();
  vi.setSystemTime(NOON);
  stack.defer(() => vi.useRealTimers());
  stack.use(
    installFakeEnvironment(CHATS, {
      projects: [SPRING, FOUNDER],
      messages: [
        {
          threadId: ThreadId.make("chat-wedding"),
          projectId: SPRING.id,
          source: "user",
          text: "Find the take where the bride laughs",
        },
      ],
      olderSettled: { before: CUT, failPages: true },
    }),
  );
  return stack;
};

async function mountApp(path: string) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  return {
    screen: await render(<AppRoot router={router} />, { container, router: false }),
    router,
  };
}

const sidebar = () => page.getByRole("navigation", { name: "Projects and chats" });
const dialog = () => page.getByTestId("search-dialog");
const searchInput = () => dialog().getByRole("combobox");
const rowTitles = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-testid=search-dialog] [data-slot=command-item]",
    ),
  ].map((row) => row.querySelector("[dir], .truncate")?.textContent ?? row.textContent ?? "");

async function openSearch() {
  await expect.element(sidebar().getByText("Client notes on v12")).toBeVisible();
  // The chat focuses its composer once it has loaded; wait for that, so it can't take focus later.
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  await sidebar()
    .getByRole("button", { name: /^Search/ })
    .click();
  await expect.element(dialog()).toBeVisible();
}

describe("search chats the shell leaves out", () => {
  it("should page in older settled chats, and try again when a page fails", async () => {
    using _environment = installChats();
    const { screen } = await mountApp(`/${ENVIRONMENT_ID}/chat-notes`);
    await using _app = screen;
    await openSearch();
    // The sidebar's Recents holds only what the shell sent.
    expect(sidebar().getByText("Wedding rough cut").query()).toBeNull();

    const retry = dialog().getByText("Couldn't load older chats. Try again");
    await expect.element(retry).toBeVisible();
    expect(rowTitles()).toContain("Client notes on v12");
    serveOlderSettledPages();
    await retry.click();
    await expect
      .poll(rowTitles)
      .toEqual([
        "Client notes on v12",
        "Titles for Aika",
        "Wedding rough cut",
        "Interview pickups",
      ]);
    const older = [...document.querySelectorAll<HTMLElement>("[data-slot=command-item]")].find(
      (row) => row.textContent?.includes("Wedding rough cut"),
    )!;
    expect(older.querySelector<HTMLElement>("[data-search-project]")!.dataset.searchProject).toBe(
      "Spring launch film",
    );
  });

  it("should find older settled chats by title and by what was said", async () => {
    using _environment = installChats();
    const { screen, router } = await mountApp(`/${ENVIRONMENT_ID}/chat-notes`);
    await using _app = screen;
    await openSearch();

    await userEvent.type(searchInput(), "pickups");
    await expect.poll(rowTitles).toEqual(["Interview pickups"]);
    await userEvent.clear(searchInput());
    await userEvent.type(searchInput(), "laughs");
    const row = dialog().getByRole("option", { name: /Wedding rough cut/ });
    await expect.element(row).toBeVisible();
    await expect
      .poll(() => row.element().querySelector("mark")?.textContent?.toLowerCase())
      .toBe("laughs");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/chat-wedding`);
  });
});
