// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147: which set-up opens, the set-up's way back in from Settings, and a copy of the app with
// no assistant ready and no sample clip. Mocked providers only; no model turns.
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { BRAND } from "@t3tools/shared/brand";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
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

/** A fresh home: no projects, no assistant signed in, and no sample clip in this copy of the app. */
function install() {
  return installFakeEnvironment([], {
    projects: [],
    serverConfig: (config) => ({
      ...config,
      providers: config.providers.map((provider) => ({
        ...provider,
        enabled: false,
        status: "disabled" as const,
        auth: { status: "unknown" as const },
      })),
      environment: {
        ...config.environment,
        capabilities: { ...config.environment.capabilities, projectOrganization: true },
      },
    }),
    rpc: videoProjectRpc({ summaries: [], libraries: [] }),
  });
}

function settings(overrides: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {}) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: null,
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
  return { screen, router };
}

const setup = () => page.getByRole("dialog", { name: `Set up ${BRAND.app.productName}` });
const step = (name: string, index: number) =>
  setup().getByRole("button", { name: `${name}, step ${index}` });

describe("Which set-up opens", () => {
  it("should open the editor's set-up on this Mac", async () => {
    using _environment = install();
    settings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await expect.element(step("Welcome", 1)).toBeVisible();
    for (const hidden of [
      "Connect your computers",
      "Choose an agent to start coding",
      "Speech model",
      "Import your projects",
    ]) {
      expect(setup().getByText(hidden).query()).toBeNull();
    }
  });

  it("should keep T3 Code's set-up behind the Developer setting", async () => {
    using _environment = install();
    settings({ showDeveloperSettings: true });
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await expect.element(step("Connect", 1)).toBeVisible();
    expect(step("Welcome", 1).query()).toBeNull();
  });

  it("should open the editor's set-up from Run set-up again, even with the Developer setting on", async () => {
    using _environment = install();
    settings({
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      showDeveloperSettings: true,
    });
    const { screen } = await mountApp("/welcome?setup=editor");
    await using _app = screen;
    await expect.element(step("Welcome", 1)).toBeVisible();
  });
});

describe("Set-up with nothing ready yet", () => {
  it("should let the editor skip the assistant and say the sample isn't here", async () => {
    using _environment = install();
    settings();
    const { screen } = await mountApp("/welcome");
    await using _app = screen;
    await setup().getByRole("button", { name: "Get started" }).click();
    await expect.element(setup().getByText("Who should edit with you?")).toBeVisible();
    expect(setup().getByRole("button", { name: "Continue", exact: true }).query()).toBeNull();
    await setup().getByRole("button", { name: "Skip for now" }).click();

    await expect.element(setup().getByText("Create your first library")).toBeVisible();
    // The web build can't hand the server a file's path, so it says where files go later.
    await expect
      .element(setup().getByText("Use the desktop app to add files.", { exact: false }))
      .toBeVisible();
    await setup().getByRole("button", { name: "Skip for now" }).click();

    await expect.element(setup().getByText("Start your first video")).toBeVisible();
    await expect.element(setup().getByRole("button", { name: /Try a sample clip/ })).toBeDisabled();
    await expect
      .element(setup().getByText("The sample clip isn't in this copy of the app."))
      .toBeVisible();
  });

  it("should not offer the sample on an empty Projects page when the app has none", async () => {
    using _environment = install();
    settings({ onboardingCompletedAt: "2026-01-01T00:00:00.000Z" });
    const { screen } = await mountApp("/projects");
    await using _app = screen;
    await expect
      .element(page.getByRole("main").getByRole("button", { name: "New video project" }))
      .toBeVisible();
    expect(page.getByRole("button", { name: "Try a sample clip" }).query()).toBeNull();
  });
});

describe("Set-up in Settings", () => {
  it("should change the role on the Editing page", async () => {
    using _environment = install();
    settings({ onboardingCompletedAt: "2026-01-01T00:00:00.000Z", editorRole: "marketer" });
    const { screen } = await mountApp("/settings/editing");
    await using _app = screen;
    const role = page.getByRole("combobox", { name: "Your role" });
    await expect.element(role).toHaveTextContent("Marketer");
    await role.click();
    await page.getByRole("option", { name: "Creative team" }).click();
    await expect.poll(() => getClientSettings().editorRole).toBe("creative-team");
    expect(page.getByRole("button", { name: "Run set-up again" }).query()).toBeNull();
  });

  it("should run set-up again from General, under Developer", async () => {
    using _environment = install();
    settings({
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      editorRole: "creative-team",
      showDeveloperSettings: true,
    });
    const { screen, router } = await mountApp("/settings/general");
    await using _app = screen;
    expect(page.getByRole("combobox", { name: "Your role" }).query()).toBeNull();
    await page.getByRole("button", { name: "Run set-up again" }).click();
    await expect.element(step("Welcome", 1)).toBeVisible();
    expect(router.state.location.pathname).toBe("/welcome");
    // Closing it goes back to the app; nothing was undone.
    await setup().getByRole("button", { name: "Close" }).click();
    await expect.poll(() => router.state.location.pathname).not.toBe("/welcome");
    expect(getClientSettings().editorRole).toBe("creative-team");
  });
});
