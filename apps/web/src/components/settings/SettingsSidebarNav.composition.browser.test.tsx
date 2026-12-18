import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { act, render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SettingsSidebarNav } from "./SettingsSidebarNav";

vi.mock("./useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => [
    { id: "theme", title: "Theme", to: "/settings/appearance" },
  ],
}));

it("ignores composing keys in the search", async () => {
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme/ })).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Escape", isComposing: false, keyCode: 229 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(screen.router?.state.location.pathname).toBe("/settings/general");
    await expect.element(search).toHaveValue("theme");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
});

it("shows the editor's pages and keeps Developer closed until its switch is on (S7V-103)", async () => {
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  await using _screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/editing" />
    </SidebarProvider>,
    { router: "/settings/editing" },
  );
  const sections = page.getByRole("tree", { name: "Settings sections" });
  const names = Array.from(
    sections.element().querySelectorAll("[role=treeitem]"),
    (item) => item.textContent,
  );
  expect(names).toEqual([
    "Editing",
    "Assistant",
    "Speech model",
    "Appearance",
    "Storage",
    "Privacy",
    "About",
    "Archived chats",
  ]);

  const developer = page.getByRole("button", { name: "Developer" });
  await expect.element(developer).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(page.getByRole("switch", { name: "Show developer settings" }))
    .not.toBeInTheDocument();

  await developer.click();
  const showDeveloper = page.getByRole("switch", { name: "Show developer settings" });
  await expect.element(showDeveloper).not.toBeChecked();
  expect(page.getByRole("tree", { name: "Developer settings" }).query()).toBeNull();

  // Browser tests run without the app's CSS, so the switch has no size to click.
  await act(() => (showDeveloper.element() as HTMLElement).click());
  const developerTree = page.getByRole("tree", { name: "Developer settings" });
  await expect.element(developerTree.getByRole("treeitem", { name: "Diffs" })).toBeVisible();
  await expect.element(developerTree.getByRole("treeitem", { name: "Keybindings" })).toBeVisible();
  expect(getClientSettings().showDeveloperSettings).toBe(true);
});

it("opens Developer on every page while its switch is on (S7V-103)", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, showDeveloperSettings: true });
  await using _screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/appearance" />
    </SidebarProvider>,
    { router: "/settings/appearance" },
  );
  await expect
    .element(page.getByRole("button", { name: "Developer" }))
    .toHaveAttribute("aria-expanded", "true");
  await expect
    .element(
      page
        .getByRole("tree", { name: "Developer settings" })
        .getByRole("treeitem", { name: "Diffs" }),
    )
    .toBeVisible();
});
