// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * `library.json` and the library folder layout (ADR-009): `<baseDir>/libraries/<id>/` holds
 * `library.json` and the kind folders `brand/`, `fonts/`, `templates/`, `audio/` and `styles/`
 * (empty until the Styles sprint). Format 1; a later format adds a migration in `decodeLibraryFile`.
 */
import { LibraryFile, LibraryRelativePath, type LibraryItemKind } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const LIBRARIES_DIR = "libraries";
export const LIBRARY_FILE = "library.json";

export const KIND_FOLDERS: Readonly<Record<LibraryItemKind, string>> = {
  logo: "brand",
  font: "fonts",
  template: "templates",
  music: "audio",
  sound: "audio",
};

/** Every folder a new library gets, `styles/` included. */
export const LIBRARY_FOLDERS: ReadonlyArray<string> = [
  "brand",
  "fonts",
  "templates",
  "audio",
  "styles",
];

/** Longer than this is music; this long or shorter is a sound effect. */
export const MUSIC_MIN_MS = 10_000;

const FONT_EXTENSIONS = new Set([".ttf", ".otf", ".ttc"]);
const LOGO_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".svg", ".webp"]);
const TEMPLATE_EXTENSIONS = new Set([".aep", ".mogrt"]);
const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".aif",
  ".aiff",
  ".flac",
  ".ogg",
  ".caf",
]);

/** What a file is by its extension; audio is told apart as music or sound later, by length. */
export type FileClass = "font" | "logo" | "template" | "audio";

export const classifyFile = (extension: string): FileClass | undefined => {
  const lower = extension.toLowerCase();
  if (FONT_EXTENSIONS.has(lower)) return "font";
  if (LOGO_EXTENSIONS.has(lower)) return "logo";
  if (TEMPLATE_EXTENSIONS.has(lower)) return "template";
  if (AUDIO_EXTENSIONS.has(lower)) return "audio";
  return undefined;
};

export const NOT_A_LIBRARY_FILE =
  "Not added: a library keeps logos, fonts, After Effects templates, music and sound effects.";

/** Lower-case words joined by `-`, for library and item ids; never empty. */
export const slugOf = (text: string, fallback: string) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 60)
    .replace(/-+$/u, "");
  return slug === "" ? fallback : slug;
};

/** `base`, or `base-2`, `base-3`… whichever `taken` does not hold yet. */
export const uniqueId = (base: string, taken: ReadonlySet<string>) => {
  if (!taken.has(base)) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
};

/**
 * A file name `library.json` can record (`LibraryRelativePath`): backslashes and control
 * characters, legal in macOS names, become `_`.
 */
export const safeFileName = (name: string) => {
  const safe = name.replaceAll(/[\\\u0000-\u001f\u007f]/gu, "_");
  return safe === "" || safe === "." || safe === ".." ? "file" : safe;
};

export const isLibraryRelativePath = Schema.is(LibraryRelativePath);

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(LibraryFile));
const encodeFile = Schema.encodeOption(LibraryFile);

export const decodeLibraryFile = (text: string) => decodeFile(text);

/** The text of `library.json`, or none if `file` breaks the format (a path it cannot record). */
export const libraryFileContents = (file: LibraryFile) =>
  Option.map(encodeFile(file), (encoded) => `${JSON.stringify(encoded, null, 2)}\n`);
