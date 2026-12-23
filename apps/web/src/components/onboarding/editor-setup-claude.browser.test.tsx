// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147: set-up's Claude card signs in without showing a terminal. The terminal and Claude's
// status are mocked; no real sign-in or install ever runs.
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type ServerProvider,
  type TerminalAttachStreamEvent,
  ProviderInstanceId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { BRAND } from "@t3tools/shared/brand";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  emitProviderStatuses,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { videoProjectRpc } from "../../../test/videoProjectFixtures";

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

const AT = "2026-12-18T10:00:00.000Z";

function claude(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    version: "2.1.0",
    status: "error",
    auth: { status: "unauthenticated" },
    checkedAt: AT,
    models: [],
    ...overrides,
  } as ServerProvider;
}
const SIGNED_OUT = claude();
const SIGNED_IN = claude({ status: "ready", auth: { status: "authenticated" } });
const NOT_INSTALLED = claude({ installed: false, version: null, auth: { status: "unknown" } });

/**
 * The hidden terminal: what the card typed, and a way to make the shell print and end. As on the
 * server, the refresh answers with Claude's new status and the pushed copy comes later; a test
 * pushes it with `emitProviderStatuses` after the exit. `open` and `refresh` can be held back to
 * act while the card waits on them.
 */
type FakeTerminal = {
  opened: string[];
  writes: string[];
  closed: string[];
  refreshes: number;
  queue: Queue.Queue<TerminalAttachStreamEvent> | null;
  providers: ReadonlyArray<ServerProvider>;
  open: Promise<void>;
  refresh: Promise<void>;
};

function held() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

async function shell(terminal: FakeTerminal, event: TerminalAttachStreamEvent["type"], data = "") {
  await expect.poll(() => terminal.queue).not.toBeNull();
  const terminalId = terminal.opened.at(-1)!;
  const base = { threadId: "editor-setup-claude-sign-in", terminalId };
  const next: TerminalAttachStreamEvent =
    event === "output"
      ? { ...base, type: "output", data }
      : { ...base, type: "exited", exitCode: 0, exitSignal: null };
  Queue.offerUnsafe(terminal.queue!, next);
}

function install(initial: ServerProvider) {
  const terminal: FakeTerminal = {
    opened: [],
    writes: [],
    closed: [],
    refreshes: 0,
    queue: null,
    providers: [initial],
    open: Promise.resolve(),
    refresh: Promise.resolve(),
  };
  const environment = installFakeEnvironment([], {
    projects: [],
    serverConfig: (config) => ({
      ...config,
      providers: [
        ...config.providers.map((provider) => ({
          ...provider,
          enabled: false,
          status: "disabled" as const,
        })),
        initial,
      ],
    }),
    rpc: videoProjectRpc(
      { summaries: [], libraries: [] },
      {
        [WS_METHODS.terminalOpen]: (input: {
          readonly terminalId: string;
          readonly cwd: string;
        }) => {
          terminal.opened.push(input.terminalId);
          terminal.queue = null;
          return Effect.promise(() => terminal.open).pipe(
            Effect.as({
              threadId: "editor-setup-claude-sign-in",
              terminalId: input.terminalId,
              cwd: input.cwd,
              worktreePath: null,
              status: "running",
              pid: 4242,
              history: "",
              exitCode: null,
              exitSignal: null,
              label: "zsh",
              updatedAt: AT,
            }),
          );
        },
        [WS_METHODS.terminalWrite]: (input: { readonly data: string }) => {
          terminal.writes.push(input.data);
          return Effect.void;
        },
        [WS_METHODS.terminalClose]: (input: { readonly terminalId: string }) => {
          terminal.closed.push(input.terminalId);
          return Effect.void;
        },
        [WS_METHODS.terminalAttach]: (input: {
          readonly terminalId: string;
          readonly cwd: string;
        }) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const queue = yield* Queue.unbounded<TerminalAttachStreamEvent>();
              yield* Queue.offer(queue, {
                type: "snapshot",
                snapshot: {
                  threadId: "editor-setup-claude-sign-in",
                  terminalId: input.terminalId,
                  cwd: input.cwd,
                  worktreePath: null,
                  status: "running",
                  pid: 4242,
                  history: "",
                  exitCode: null,
                  exitSignal: null,
                  label: "zsh",
                  updatedAt: AT,
                },
              });
              terminal.queue = queue;
              return Stream.fromQueue(queue);
            }),
          ),
        [WS_METHODS.serverRefreshProviders]: () =>
          Effect.promise(() => terminal.refresh).pipe(
            Effect.map(() => {
              terminal.refreshes += 1;
              return { providers: terminal.providers };
            }),
          ),
      },
    ),
  });
  return { environment, terminal };
}

async function openAssistantStep(initial: ServerProvider) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: null });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/welcome"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  await setup().getByRole("button", { name: "Get started" }).click();
  await expect.element(claudeCard().getByText("Claude", { exact: true })).toBeVisible();
  // Each test starts from its own Claude status; the shared environment keeps the last one.
  await emitProviderStatuses([initial]);
  return screen;
}

const setup = () => page.getByRole("dialog", { name: `Set up ${BRAND.app.productName}` });
const claudeCard = () =>
  setup()
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Claude", exact: true }) });
/** No terminal surface or "press Enter" ever shows to the editor. */
const expectNoTerminal = () => {
  expect(document.querySelector("[data-thread-terminal-drawer]")).toBeNull();
  expect(setup().element().textContent).not.toMatch(/press Enter|Review the command/i);
};

/** Lets the browser handle input once more, so a late reply has had its turn on the page. */
const settle = () => setup().getByRole("heading").first().hover();

describe("Set-up's Claude card", () => {
  it("should sign in through the browser without showing a terminal", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();

    await expect
      .element(claudeCard().getByText("Opening your browser to sign in to Claude…"))
      .toBeVisible();
    await expect.poll(() => terminal.writes).toEqual(["claude auth login --claudeai; exit\r"]);
    expectNoTerminal();

    // The browser sign-in finishes and the command ends. The refresh says so before any push.
    terminal.providers = [SIGNED_IN];
    await shell(terminal, "output", "Login successful.\r\n");
    await shell(terminal, "exited");
    await expect.element(claudeCard().getByText("Ready", { exact: true })).toBeVisible();
    await expect.element(claudeCard().getByText("Signed in.")).toBeVisible();
    expect(
      claudeCard()
        .getByText(/didn't finish/)
        .query(),
    ).toBeNull();
    await emitProviderStatuses([SIGNED_IN]);
    await expect
      .element(setup().getByRole("button", { name: "Continue", exact: true }))
      .toBeVisible();
    await expect.poll(() => terminal.closed).toEqual(terminal.opened);
    expectNoTerminal();
  });

  it("should say so in one sentence when sign-in doesn't finish, with details and Try again", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await shell(terminal, "output", "\u001b[31mLogin interrupted.\u001b[0m\r\n");
    await shell(terminal, "exited");

    await expect.element(claudeCard().getByText("Sign-in didn't finish. Try again.")).toBeVisible();
    // The output stays out of the way until asked for, as plain text.
    expect(claudeCard().getByText("Login interrupted.").query()).toBeNull();
    const showDetails = claudeCard().getByRole("button", { name: "Show details" });
    expect(showDetails.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    await showDetails.click();
    await expect.element(claudeCard().getByText("Login interrupted.")).toBeVisible();
    await expect.element(claudeCard().getByRole("button", { name: "Hide details" })).toBeVisible();
    expectNoTerminal();

    await claudeCard().getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => terminal.writes).toHaveLength(2);
    // Try again opens one new terminal; the first was closed when its run ended.
    expect(terminal.opened).toHaveLength(2);
    expect(terminal.closed).toEqual([terminal.opened[0]]);
  });

  it("should ask for the browser's code in a plain field and keep it while the code is checked", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await shell(terminal, "output", "Paste code here if prompted > ");

    await expect
      .element(
        claudeCard().getByText("Your browser shows a code. Paste it here to finish signing in."),
      )
      .toBeVisible();
    await claudeCard().getByRole("textbox", { name: "Code from your browser" }).fill("abc#123");
    await claudeCard().getByRole("button", { name: "Finish sign-in" }).click();
    await expect.poll(() => terminal.writes.at(-1)).toBe("abc#123\r");
    await expect.element(claudeCard().getByText("Checking your sign-in…")).toBeVisible();
    // Claude redraws its prompt with the code; the card neither asks again nor drops the field.
    await shell(terminal, "output", "\rPaste code here if prompted > abc#123\r\n");
    await settle();
    await expect.element(claudeCard().getByText("Checking your sign-in…")).toBeVisible();
    await expect
      .element(claudeCard().getByRole("textbox", { name: "Code from your browser" }))
      .toHaveValue("");
    expectNoTerminal();
  });

  it("should install Claude first when it isn't on this Mac, then sign in", async () => {
    const { environment, terminal } = install(NOT_INSTALLED);
    using _environment = environment;
    await using _app = await openAssistantStep(NOT_INSTALLED);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();

    await expect
      .element(claudeCard().getByText("Installing Claude… this takes about a minute."))
      .toBeVisible();
    await expect.poll(() => terminal.writes[0]).toMatch(/install\.sh \| bash; exit\r$/u);
    // The installer ends. The refresh says Claude is on this Mac now; no push has come yet.
    terminal.providers = [SIGNED_OUT];
    await shell(terminal, "exited");

    await expect
      .element(claudeCard().getByText("Opening your browser to sign in to Claude…"))
      .toBeVisible();
    await expect.poll(() => terminal.writes[1]).toBe("claude auth login --claudeai; exit\r");
    expect(terminal.closed).toEqual([terminal.opened[0]]);
    expect(
      claudeCard()
        .getByText(/couldn't be installed/)
        .query(),
    ).toBeNull();
    expectNoTerminal();
  });

  it("should stop the sign-in on Cancel", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await expect.poll(() => terminal.writes).toHaveLength(1);
    await claudeCard().getByRole("button", { name: "Cancel" }).click();
    await expect.poll(() => terminal.closed).toEqual(terminal.opened);
    await expect
      .element(claudeCard().getByRole("button", { name: "Continue with Claude" }))
      .toBeVisible();
  });

  it("should type nothing and close the terminal when cancelled while it opens", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    const open = held();
    terminal.open = open.promise;
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await expect.poll(() => terminal.opened).toHaveLength(1);
    await claudeCard().getByRole("button", { name: "Cancel" }).click();
    open.release();

    await expect
      .poll(() => terminal.closed.filter((id) => id === terminal.opened[0]))
      .toHaveLength(2);
    await settle();
    expect(terminal.writes).toEqual([]);
    await expect
      .element(claudeCard().getByRole("button", { name: "Continue with Claude" }))
      .toBeVisible();
    expect(
      claudeCard()
        .getByText(/Try again/)
        .query(),
    ).toBeNull();
  });

  it("should type nothing and close the terminal when the step is left while it opens", async () => {
    const { environment, terminal } = install(SIGNED_OUT);
    using _environment = environment;
    await using _app = await openAssistantStep(SIGNED_OUT);
    const open = held();
    terminal.open = open.promise;
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await expect.poll(() => terminal.opened).toHaveLength(1);
    await setup().getByRole("button", { name: "Skip for now" }).click();
    await expect.element(setup().getByText("Create your first library")).toBeVisible();
    open.release();

    await expect
      .poll(() => terminal.closed.filter((id) => id === terminal.opened[0]))
      .toHaveLength(2);
    await settle();
    expect(terminal.writes).toEqual([]);
  });

  it("should start no sign-in when cancelled while the install is checked", async () => {
    const { environment, terminal } = install(NOT_INSTALLED);
    using _environment = environment;
    await using _app = await openAssistantStep(NOT_INSTALLED);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await expect.poll(() => terminal.writes).toHaveLength(1);
    const refresh = held();
    terminal.refresh = refresh.promise;
    terminal.providers = [SIGNED_OUT];
    await shell(terminal, "exited");
    await expect.element(claudeCard().getByText("Checking your sign-in…")).toBeVisible();
    await claudeCard().getByRole("button", { name: "Cancel" }).click();
    const answered = terminal.refreshes;
    refresh.release();

    await expect.poll(() => terminal.refreshes).toBeGreaterThan(answered);
    await settle();
    expect(terminal.opened).toHaveLength(1);
    expect(terminal.writes).toHaveLength(1);
    await expect
      .element(claudeCard().getByRole("button", { name: "Continue with Claude" }))
      .toBeVisible();
  });

  it("should start no sign-in when the step is left while the install is checked", async () => {
    const { environment, terminal } = install(NOT_INSTALLED);
    using _environment = environment;
    await using _app = await openAssistantStep(NOT_INSTALLED);
    await claudeCard().getByRole("button", { name: "Continue with Claude" }).click();
    await expect.poll(() => terminal.writes).toHaveLength(1);
    const refresh = held();
    terminal.refresh = refresh.promise;
    terminal.providers = [SIGNED_OUT];
    await shell(terminal, "exited");
    await expect.element(claudeCard().getByText("Checking your sign-in…")).toBeVisible();
    await setup().getByRole("button", { name: "Skip for now" }).click();
    await expect.element(setup().getByText("Create your first library")).toBeVisible();
    const answered = terminal.refreshes;
    refresh.release();

    await expect.poll(() => terminal.refreshes).toBeGreaterThan(answered);
    await settle();
    expect(terminal.opened).toHaveLength(1);
    expect(terminal.writes).toHaveLength(1);
    expect(terminal.closed).toEqual(terminal.opened);
  });
});
