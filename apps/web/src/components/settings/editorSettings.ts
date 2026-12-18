// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The editor build's Settings nav (S7V-103). Privacy, About and Archived chats stay outside the
 * Developer section by PO decision 2026-12-18, an exception to AC-6.
 */ import type { SettingsPath, SettingsSearchItem } from "./settingsSearch";

export interface SettingsNavGroup {
  readonly heading: string | null;
  readonly paths: ReadonlyArray<SettingsPath>;
}

/** The five groups an editor needs, in order. */
export const EDITOR_SETTINGS_PATHS = [
  "/settings/editing",
  "/settings/providers",
  "/settings/speech-model",
  "/settings/appearance",
  "/settings/folders",
] as const satisfies ReadonlyArray<SettingsPath>;

/** Always shown, quieter, below the five. */
export const EDITOR_SETTINGS_QUIET_PATHS = [
  "/settings/privacy",
  "/settings/about",
  "/settings/archived",
] as const satisfies ReadonlyArray<SettingsPath>;

const EDITOR_PAGES: ReadonlySet<SettingsPath> = new Set([
  ...EDITOR_SETTINGS_PATHS,
  ...EDITOR_SETTINGS_QUIET_PATHS,
]);

/** Where the editor build names a page in its own words. */
export const EDITOR_SETTINGS_LABELS: Partial<Readonly<Record<SettingsPath, string>>> = {
  "/settings/providers": "Assistant",
  "/settings/archived": "Archived chats",
};

/** T3 Code's other pages, in T3 Code's own groups, for the Developer section. */
export function developerSettingsGroups(
  t3Groups: ReadonlyArray<SettingsNavGroup>,
): ReadonlyArray<SettingsNavGroup> {
  return t3Groups
    .map((group) => ({
      heading: group.heading,
      paths: group.paths.filter((path) => !EDITOR_PAGES.has(path)),
    }))
    .filter((group) => group.paths.length > 0);
}

/**
 * Rows on the five pages that are for programmers: shown only with the Developer setting on, and
 * found by search only then.
 */
export const DEVELOPER_ONLY_SEARCH_IDS: ReadonlySet<string> = new Set([
  // Appearance
  "thread-details-items",
  "effort-display",
  "math-rendering",
  "panel-animations",
  "environment-identification",
  "composer-context",
  "interface-font",
  "prompt-font",
  "code-font",
  "terminal-font",
  "separate-fonts",
  "font-smoothing",
  "word-wrap",
  // Assistant
  "compact-idle-threads",
  "usage-providers",
  "cursor-keychain-usage",
  "provider-health-check-interval",
]);

/** What settings search may find in the editor build: Developer pages and rows only when on. */
export function editorSearchItems<Item extends Pick<SettingsSearchItem, "id" | "to">>(
  items: ReadonlyArray<Item>,
  developerOn: boolean,
): ReadonlyArray<Item> {
  if (developerOn) return items;
  return items.filter(
    (item) => EDITOR_PAGES.has(item.to) && !DEVELOPER_ONLY_SEARCH_IDS.has(item.id),
  );
}
