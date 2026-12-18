// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-149 (S7V-103 AC-1): in the editor shell, ⌘K's new project is New video project and adding a
// project never offers a folder or Git source; with the Developer setting on, T3 Code's flow is
// back with every source.
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { openCommandPalette } from "~/commandPaletteBus";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";
import {
  CHATS,
  LIBRARIES,
  SUMMARIES,
  VIDEO_PROJECTS,
  videoProjectRpc,
} from "../../../test/videoProjectFixtures";
import { closeNewVideoProjectDialog } from "./newVideoProjectDialogStore";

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

function install(): Disposable {
  const environment = installFakeEnvironment(CHATS, {
    projects: VIDEO_PROJECTS,
    // A connected server always says where new projects go.
    serverConfig: (config) => ({ ...config, newProjectsRoot: "/workspace/projects" }),
    rpc: videoProjectRpc({ summaries: SUMMARIES, libraries: LIBRARIES }),
  });
  return {
    [Symbol.dispose]: () => {
      environment[Symbol.dispose]();
      closeNewVideoProjectDialog();
    },
  };
}

function settings(developer: boolean) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    showDeveloperSettings: developer,
  });
}

async function mountApp() {
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/projects"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  return render(<AppRoot router={router} />, { container, router: false });
}

const palette = () => page.getByRole("dialog");
const optionTitles = () =>
  [...document.querySelectorAll<HTMLElement>("[data-command-palette] [role='option']")].map(
    (option) => option.textContent ?? "",
  );

describe("new project in the command palette", () => {
  it("offers New video project and no folder or Git source in the editor shell", async () => {
    using _environment = install();
    settings(false);
    await using _app = await mountApp();
    await expect.element(page.getByRole("heading", { name: "Projects" })).toBeVisible();

    await act(() => openCommandPalette());
    await expect.element(palette()).toBeVisible();
    // The list draws only what fits, so each check searches for its item.
    await userEvent.keyboard("add project");
    await expect.poll(optionTitles).not.toContain("Add project");
    await page.getByRole("combobox").fill("new project");
    // The new-project action appears once the environment's settings have loaded.
    await expect.element(page.getByRole("option", { name: "New video project" })).toBeVisible();
    expect(optionTitles().join("|")).not.toMatch(/Add project|Git|repository|Local folder/);

    await page.getByRole("option", { name: "New video project" }).click();
    await expect.element(page.getByRole("dialog", { name: "New video project" })).toBeVisible();
    await expect.poll(() => document.querySelector("[data-command-palette]")).toBeNull();
    await userEvent.keyboard("{Escape}");

    // Anything that asks the palette to add a project gets the dialog instead.
    await act(() => openCommandPalette({ open: "add-project" }));
    await expect.element(page.getByRole("dialog", { name: "New video project" })).toBeVisible();
    await expect.poll(() => document.querySelector("[data-command-palette]")).toBeNull();
  });

  it("keeps T3 Code's add-project sources with the Developer setting on", async () => {
    using _environment = install();
    settings(true);
    await using _app = await mountApp();
    // With the Developer setting on, /projects is T3 Code's projects list in Settings.
    await act(() => openCommandPalette({ open: "add-project" }));
    await expect.element(palette()).toBeVisible();
    await expect
      .poll(optionTitles)
      .toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^New project/),
          expect.stringMatching(/^Local folder/),
          expect.stringMatching(/^Git URL/),
        ]),
      );
    expect(document.body.textContent).not.toContain("New video project");
  });
});
