// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147: set-up's ChatGPT card speaks plainly in every state (AC-8). The install and sign-in
// states come from mocked streams; nothing is downloaded and no sign-in runs.
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type ProviderAuthState,
  type ProviderInstallState,
  type ServerProvider,
  ProviderDriverKind,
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
import { installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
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

const CODEX = ProviderInstanceId.make("codex");
const SIGNED_OUT_CODEX = {
  instanceId: CODEX,
  driver: "codex",
  enabled: true,
  installed: false,
  version: null,
  status: "error",
  auth: { status: "unauthenticated" },
  checkedAt: "2026-12-19T10:00:00.000Z",
  models: [],
  setup: { canInstall: true, canAuthenticate: true },
} as unknown as ServerProvider;

const install = (phase: ProviderInstallState["phase"], message: string | null = null) =>
  ({
    driver: ProviderDriverKind.make("codex"),
    operationId: null,
    phase,
    downloadedBytes: 0,
    totalBytes: null,
    version: null,
    installedVersion: null,
    canRemove: false,
    message,
  }) as ProviderInstallState;

const auth = (
  phase: ProviderAuthState["phase"],
  authorizationUrl: string | null = null,
  message: string | null = null,
) =>
  ({
    instanceId: CODEX,
    phase,
    flowId: null,
    authorizationUrl,
    expiresAt: null,
    message,
  }) as ProviderAuthState;

/** Sentences the server sends, word for word (`CodexInstallation.ts`, `providerAuthFlow.ts`, `CodexChatGptAuth.ts`). */
const SERVER_INSTALL_FAILURES = [
  "The Codex download was interrupted. Check your internet connection, then retry installation.",
  "Could not install Codex. Check disk space and directory access, then try again.",
  "The Codex download timed out. Retry installation.",
  "Could not unpack or start the downloaded Codex package.",
];
const SERVER_SIGN_IN_FAILURES = [
  "Could not start the local sign-in callback. Try again.",
  "Signed in with ChatGPT, but token sharing is disabled. Sign in again and enable token sharing, or use another provider.",
  "ChatGPT sign-in was declined. Sign in again when you are ready.",
];

function environment() {
  const streams = {
    install: null as Queue.Queue<ProviderInstallState> | null,
    auth: null as Queue.Queue<ProviderAuthState> | null,
  };
  const subscribe = <A,>(key: "install" | "auth", first: A) => {
    return Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<A>();
        yield* Queue.offer(queue, first);
        (streams as Record<string, unknown>)[key] = queue;
        return Stream.fromQueue(queue);
      }),
    );
  };
  const fake = installFakeEnvironment([], {
    projects: [],
    // ChatGPT already chosen, so the card follows the managed install and sign-in.
    serverConfig: (config) => ({
      ...config,
      providers: [SIGNED_OUT_CODEX],
      settings: {
        ...config.settings,
        providerInstances: {
          ...config.settings.providerInstances,
          [CODEX]: { driver: ProviderDriverKind.make("codex"), config: { setupMode: "managed" } },
        },
      },
    }),
    rpc: videoProjectRpc(
      { summaries: [], libraries: [] },
      {
        [WS_METHODS.providerInstallSubscribe]: () => subscribe("install", install("idle")),
        [WS_METHODS.providerAuthSubscribe]: () => subscribe("auth", auth("idle")),
        [WS_METHODS.serverRefreshProviders]: () =>
          Effect.succeed({ providers: [SIGNED_OUT_CODEX] }),
      },
    ),
  });
  return { fake, streams };
}

const setup = () => page.getByRole("dialog", { name: `Set up ${BRAND.app.productName}` });
const chatGptCard = () =>
  setup()
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "ChatGPT", exact: true }) });
/** No coding words anywhere in set-up (AC-8). */
const expectPlainWords = () =>
  expect(setup().element().textContent).not.toMatch(/Codex|localhost|redirect|CLI\b/u);

async function openAssistantStep() {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: null });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/welcome"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  const screen = await render(<AppRoot router={router} />, { container, router: false });
  await setup().getByRole("button", { name: "Get started" }).click();
  await expect.element(chatGptCard().getByText("ChatGPT", { exact: true })).toBeVisible();
  return screen;
}

describe("Set-up's ChatGPT card", () => {
  it("should say it's getting ChatGPT ready while installing, and fail in plain words", async () => {
    const { fake, streams } = environment();
    using _environment = fake;
    await using _app = await openAssistantStep();
    await expect.poll(() => streams.install).not.toBeNull();

    for (const phase of ["extracting", "verifying"] as const) {
      Queue.offerUnsafe(streams.install!, install(phase));
      await expect
        .element(chatGptCard().getByText("Getting ChatGPT ready… this takes about a minute."))
        .toBeVisible();
      expectPlainWords();
    }

    const alert = chatGptCard().getByRole("alert");
    for (const message of SERVER_INSTALL_FAILURES) {
      Queue.offerUnsafe(streams.install!, install("failed", message));
      await expect
        .poll(() => alert.query()?.textContent)
        .toBe("ChatGPT couldn't be set up. Check your connection and try again.");
      // Set-up's own error colour, which reads at 4.5:1 or better in both themes.
      expect(alert.element().className).toContain("text-destructive-foreground");
      expectPlainWords();
      Queue.offerUnsafe(streams.install!, install("idle"));
      await expect.poll(() => alert.query()).toBeNull();
    }
  });

  it("should say sign-in didn't finish instead of the server's sentence", async () => {
    const { fake, streams } = environment();
    using _environment = fake;
    await using _app = await openAssistantStep();
    await expect.poll(() => streams.auth).not.toBeNull();

    Queue.offerUnsafe(streams.auth!, auth("verifying", null, "Checking provider sign-in."));
    await expect.element(chatGptCard().getByText("Checking your sign-in…")).toBeVisible();
    expectPlainWords();

    for (const message of SERVER_SIGN_IN_FAILURES) {
      Queue.offerUnsafe(streams.auth!, auth("failed", null, message));
      await expect
        .element(chatGptCard().getByText("Sign-in didn't finish. Try again.", { exact: true }))
        .toBeVisible();
      expect(chatGptCard().element().textContent).not.toContain(message);
      expectPlainWords();
      Queue.offerUnsafe(streams.auth!, auth("idle"));
      await expect.element(chatGptCard().getByText("Sign in once in your browser.")).toBeVisible();
    }
  });

  it("should explain the paste-the-address fallback without coding words", async () => {
    const { fake, streams } = environment();
    using _environment = fake;
    await using _app = await openAssistantStep();
    await expect.poll(() => streams.auth).not.toBeNull();

    Queue.offerUnsafe(streams.auth!, auth("waiting", "https://auth.example.test/authorize"));
    await chatGptCard().getByRole("button", { name: "Having trouble signing in?" }).click();
    await expect
      .element(
        chatGptCard().getByText(
          `If your browser doesn't come back to ${BRAND.app.productName}, copy the address of the last page it showed and paste it here.`,
        ),
      )
      .toBeVisible();
    const field = chatGptCard().getByRole("textbox", { name: "Address from your browser" });
    await expect.element(field).toBeVisible();
    expect(field.element().getAttribute("placeholder")).toBe("Paste the address");
    expectPlainWords();
  });
});
