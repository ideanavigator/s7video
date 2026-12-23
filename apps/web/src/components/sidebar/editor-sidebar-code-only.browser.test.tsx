// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148: a code-only build (brand config without the editor shell) keeps T3 Code's sidebar and
// chat header, word for word.
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { installCommandPaletteCommands } from "~/shortcuts/commandPaletteCommands";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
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

vi.mock(import("@t3tools/shared/brand"), async (original) => {
  const actual = await original();
  return { ...actual, BRAND: { ...actual.BRAND, features: { editorShell: false } } };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

describe("code-only build", () => {
  it("should keep T3 Code's sidebar, chat header and palette search", async () => {
    using _environment = installFakeEnvironment([
      { ...threadWithHistory("thread-render", 1), title: "Fix the render queue" },
    ]);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    await page.viewport(1440, 900);
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/thread-render`] }),
    );
    await router.load();
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 1440px;";
    await using _app = await render(<AppRoot router={router} />, { container, router: false });

    await expect.element(page.getByRole("navigation", { name: "Threads" })).toBeVisible();
    expect(document.querySelector('[aria-label="Projects and chats"]')).toBeNull();
    expect(document.querySelector("[data-recent-chat]")).toBeNull();
    const breadcrumb = page.getByRole("navigation", { name: "Thread breadcrumb" });
    await expect.element(breadcrumb).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^New thread in / }).first())
      .toBeInTheDocument();
    expect(breadcrumb.element().textContent).not.toContain("Projects");

    // S7V-152: the palette key still opens T3 Code's palette and its search, not Search.
    using commands = new DisposableStack();
    commands.defer(installCommandPaletteCommands(router));
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: mac, ctrlKey: !mac }),
    );
    await expect.element(page.getByTestId("command-palette")).toBeVisible();
    expect(document.querySelector("[data-testid=search-dialog]")).toBeNull();
  });
});
