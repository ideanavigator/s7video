// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// What the Libraries page shows (S7V-151), worked out from a library: its sections, filter, the
// words for an item and the line after files are added. No React here, so it is tested directly.
import type {
  Library,
  LibraryAddFilesResult,
  LibraryItem,
  LibraryItemKind,
} from "@t3tools/contracts";

export type LibrarySection = "brand" | "styles" | "templates" | "audio";
export type LibraryFilter = "all" | LibrarySection;

export const LIBRARY_FILTERS: ReadonlyArray<{
  readonly id: LibraryFilter;
  readonly label: string;
}> = [
  { id: "all", label: "All" },
  { id: "brand", label: "Brand" },
  { id: "styles", label: "Styles" },
  { id: "templates", label: "Templates" },
  { id: "audio", label: "Music & sounds" },
];

export const shows = (filter: LibraryFilter, section: LibrarySection) =>
  filter === "all" || filter === section;

export interface FontFamily {
  readonly family: string;
  readonly weights: ReadonlyArray<number>;
}

/** Brand fonts grouped by family, weights in order: "Inter · 400, 700". Only files that are there
 * count, and with `files` only those files (a search's matches). */
export function fontFamilies(
  library: Pick<Library, "brand" | "items">,
  files?: ReadonlySet<string>,
): ReadonlyArray<FontFamily> {
  const present = new Set(
    library.items
      .filter((item) => item.kind === "font" && item.state === "ok")
      .map((item) => item.file),
  );
  const byFamily = new Map<string, Set<number>>();
  for (const font of library.brand.fonts) {
    if (!present.has(font.file) || (files !== undefined && !files.has(font.file))) continue;
    byFamily.set(font.family, (byFamily.get(font.family) ?? new Set()).add(font.weight));
  }
  return [...byFamily]
    .map(([family, weights]) => ({ family, weights: [...weights].toSorted((a, b) => a - b) }))
    .toSorted((left, right) => left.family.localeCompare(right.family));
}

const WEIGHT_NAMES: Readonly<Record<number, string>> = {
  100: "Thin",
  200: "Extra Light",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "Semibold",
  700: "Bold",
  800: "Extra Bold",
  900: "Black",
};

/** "Regular, Bold": a family's weights as editors name them; odd weights stay numbers. */
export const weightNames = (weights: ReadonlyArray<number>) =>
  weights.map((weight) => WEIGHT_NAMES[weight] ?? String(weight)).join(", ");

/** The items a section lists, filtered by the search words (name, any case). */
export function itemsIn(
  library: Pick<Library, "items">,
  kinds: ReadonlyArray<LibraryItemKind>,
  search: string,
): ReadonlyArray<LibraryItem> {
  const words = search.trim().toLowerCase();
  return library.items.filter(
    (item) =>
      kinds.includes(item.kind) && (words === "" || item.name.toLowerCase().includes(words)),
  );
}

/** "0:30", "12:05", "1:02:03" from milliseconds. */
export function formatLength(durationMs: number): string {
  const total = Math.round(durationMs / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const projectCount = (count: number) => (count === 1 ? "1 project" : `${count} projects`);

/** The first letter or digit of the name, for the library's card. */
export function initialOf(name: string): string {
  const match = /[\p{L}\p{N}]/u.exec(name);
  return (match?.[0] ?? "?").toUpperCase();
}

const fileNameOf = (path: string) => path.split(/[\\/]/u).at(-1) ?? path;

/** "Adding 12 files to Acme Studio…" while files are read and copied. */
export function addingLine(libraryName: string, total: number): string {
  return total === 1
    ? `Adding 1 file to ${libraryName}…`
    : `Adding ${total > 0 ? `${total} files` : "files"} to ${libraryName}…`;
}

export interface AddSummary {
  readonly line: string;
  /** `name` is the file's name; `path`, where it was, tells two same-named files apart. */
  readonly notAdded: ReadonlyArray<{ path: string; name: string; reason: string }>;
}

/** One line after adding, then each file that was not added with its reason. */
export function addSummary(libraryName: string, result: LibraryAddFilesResult): AddSummary {
  const added = result.added.length;
  const refused = result.notAdded.length;
  const addedWords =
    added === 0
      ? `Nothing was added to ${libraryName}`
      : `Added ${added === 1 ? "1 file" : `${added} files`} to ${libraryName}`;
  const line =
    refused === 0
      ? `${addedWords}.`
      : `${addedWords}. ${refused === 1 ? "1 file wasn't" : `${refused} files weren't`} added:`;
  return {
    line,
    notAdded: result.notAdded.map((entry) => {
      const reason = entry.reason.replace(/^Not added:\s*/u, "");
      return {
        path: entry.path,
        name: fileNameOf(entry.path),
        reason: reason.charAt(0).toUpperCase() + reason.slice(1),
      };
    }),
  };
}

/** Sorted, unique, upper-case `#RRGGBB`, or null when the text is not a colour. */
export function parseHex(text: string): string | null {
  const trimmed = text.trim().replace(/^#?/u, "#");
  if (/^#[0-9a-f]{6}$/iu.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{3}$/iu.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}
