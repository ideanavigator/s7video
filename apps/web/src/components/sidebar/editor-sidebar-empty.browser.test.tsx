// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-148: the editor's sidebar with one unpinned project and no chats yet. Its own file because
// the in-process environment keeps its first fixture for the whole file.
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The index opens a draft chat, which loads ChatView lazily; importing it keeps that out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  fakeProject,
  installFakeEnvironment,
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

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

describe("editor sidebar before the first chat", () => {
  it("should say where chats will show and hide Pinned", async () => {
    using _environment = installFakeEnvironment([], {
      projects: [fakeProject("project-spring", "Spring launch film")],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    await page.viewport(1440, 900);
    const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
    await router.load();
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 1440px;";
    await using _app = await render(<AppRoot router={router} />, { container, router: false });

    const sidebar = page.getByRole("navigation", { name: "Projects and chats" });
    await expect.element(sidebar.getByText("Your chats will show here.")).toBeVisible();
    await expect.element(sidebar.getByRole("link", { name: "Projects" })).toBeVisible();
    expect(document.querySelector('[aria-labelledby="editor-sidebar-pinned"]')).toBeNull();
  });
});
