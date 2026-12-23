// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-102: with the Developer setting on, T3 Code's sidebar comes back (S7V-148). Its thread rows
// show the branch in a code project and none in a video project.
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

const project = vi.hoisted(() => ({ video: false }));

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
vi.mock(import("~/editor/editStore"), async (original) => ({
  ...(await original()),
  useIsVideoProject: () => project.video,
}));
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

async function renderSidebar() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    showDeveloperSettings: true,
  });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  return render(<AppRoot router={router} />, { container, router: false });
}

const row = () =>
  page
    .getByRole("navigation", { name: "Threads" })
    .getByRole("treeitem", { name: /^Fix the render queue/ });

describe("T3 Code's sidebar in a video project (S7V-102)", () => {
  it("should show a code project thread's branch", async () => {
    project.video = false;
    using _environment = installFakeEnvironment([
      { ...threadWithHistory("thread-code", 1), title: "Fix the render queue" },
    ]);
    await using _app = await renderSidebar();
    await expect.element(row()).toBeVisible();
    expect(row().element().textContent).toMatch(/main/);
  });

  it("should not show a video project thread's branch", async () => {
    project.video = true;
    using _environment = installFakeEnvironment([
      { ...threadWithHistory("thread-video", 1), title: "Fix the render queue" },
    ]);
    await using _app = await renderSidebar();
    await expect.element(row()).toBeVisible();
    expect(row().element().textContent).not.toMatch(/main/);
  });
});
