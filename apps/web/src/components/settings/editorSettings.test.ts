// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import {
  DEVELOPER_ONLY_SEARCH_IDS,
  developerSettingsGroups,
  EDITOR_SETTINGS_PATHS,
  EDITOR_SETTINGS_QUIET_PATHS,
  editorSearchItems,
} from "./editorSettings";
import { SETTINGS_NAV_GROUPS, SETTINGS_SEARCH_ITEMS } from "./settingsSearch";

const EDITOR_PAGES = new Set<string>([...EDITOR_SETTINGS_PATHS, ...EDITOR_SETTINGS_QUIET_PATHS]);

describe("editor settings nav (S7V-103)", () => {
  it("puts every T3 Code page in Developer except the editor's own", () => {
    const developer = developerSettingsGroups(SETTINGS_NAV_GROUPS).flatMap((group) => group.paths);
    const t3Pages = SETTINGS_NAV_GROUPS.flatMap((group) => group.paths);

    expect(developer.filter((path) => EDITOR_PAGES.has(path))).toEqual([]);
    expect([...developer, ...t3Pages.filter((path) => EDITOR_PAGES.has(path))].toSorted()).toEqual(
      t3Pages.toSorted(),
    );
    expect(developer).toEqual(
      expect.arrayContaining([
        "/settings/general",
        "/settings/diffs",
        "/settings/keybindings",
        "/settings/source-control",
        "/settings/worktrees",
        "/settings/maintenance",
        "/settings/labs",
      ]),
    );
  });

  it("names only real search rows as developer-only", () => {
    const ids = new Set<string>(SETTINGS_SEARCH_ITEMS.map((item) => item.id));
    expect([...DEVELOPER_ONLY_SEARCH_IDS].filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe("settings search in the editor build (S7V-103)", () => {
  it("finds only the editor's pages and rows while the Developer switch is off", () => {
    const found = editorSearchItems(SETTINGS_SEARCH_ITEMS, false);

    expect(found.filter((item) => !EDITOR_PAGES.has(item.to))).toEqual([]);
    expect(found.filter((item) => DEVELOPER_ONLY_SEARCH_IDS.has(item.id))).toEqual([]);
    expect(found.map((item) => item.id)).toEqual(
      expect.arrayContaining(["editing-notifications", "speech-model", "storage-projects-folder"]),
    );
    expect(found.find((item) => item.id === "archive")?.title).toBe("Archived chats");
  });

  it("finds Developer pages and rows once the switch is on", () => {
    const found = editorSearchItems(SETTINGS_SEARCH_ITEMS, true);

    expect(found).toHaveLength(SETTINGS_SEARCH_ITEMS.length);
    expect(found.some((item) => item.to === "/settings/diffs")).toBe(true);
    expect(found.some((item) => item.id === "code-font")).toBe(true);
  });
});
