// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Libraries (S7V-150, ADR-009): one per brand or client, in `<baseDir>/libraries/<id>/`, holding
 * logos, brand colours, fonts, After Effects templates, music and sound effects. A project links at
 * most one, by id, in its `project.json`. Using an item copies it into the project, so `edit.json`
 * never points into a library.
 */
import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { EditId } from "./edit.ts";

/** Lower-case words and digits joined by `-`: also the library's folder name. */
export const LibraryId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  Schema.isMaxLength(80),
);
export type LibraryId = typeof LibraryId.Type;

export const LibraryItemId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  Schema.isMaxLength(120),
);
export type LibraryItemId = typeof LibraryItemId.Type;

/** `music` and `sound` share `audio/`: longer than 10 s is music, otherwise a sound effect. */
export const LibraryItemKind = Schema.Literals(["logo", "font", "template", "music", "sound"]);
export type LibraryItemKind = typeof LibraryItemKind.Type;

export const LibraryColour = Schema.String.check(Schema.isPattern(/^#[0-9A-Fa-f]{6}$/u));
export type LibraryColour = typeof LibraryColour.Type;

const LibraryName = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const SourcePath = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));

/**
 * A file inside the library folder, as `library.json` records it (`fonts/Inter.ttf`): relative,
 * `/`-separated, never `.` or `..`, no backslash or control character. A hand-edited path that climbs out fails
 * to decode, so the library is unreadable rather than reaching outside.
 */
export const LibraryRelativePath = Schema.String.check(
  Schema.isPattern(
    /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/\\\u0000-\u001f\u007f][^\\\u0000-\u001f\u007f]*$/su,
  ),
  Schema.isMaxLength(1024),
);
export type LibraryRelativePath = typeof LibraryRelativePath.Type;

/** What the library knows about an item's file; `sha256` and `bytes` let a moved file be relinked. */
export const LibraryItemMeta = Schema.Struct({
  bytes: NonNegativeInt,
  sha256: Schema.String,
  durationMs: Schema.optionalKey(NonNegativeInt),
  family: Schema.optionalKey(Schema.String),
  weight: Schema.optionalKey(NonNegativeInt),
});
export type LibraryItemMeta = typeof LibraryItemMeta.Type;

/** One file in `library.json`; `file` is relative to the library folder (`fonts/Inter.ttf`). */
export const LibraryFileItem = Schema.Struct({
  id: LibraryItemId,
  kind: LibraryItemKind,
  file: LibraryRelativePath,
  name: Schema.String,
  addedAt: Schema.String,
  meta: LibraryItemMeta,
});
export type LibraryFileItem = typeof LibraryFileItem.Type;

export const LibraryFont = Schema.Struct({
  family: Schema.String,
  file: LibraryRelativePath,
  weight: NonNegativeInt,
});
export type LibraryFont = typeof LibraryFont.Type;

/**
 * `library.json`, format 1. `basedOn` names the library this one was copied from (library versions
 * are later work, PO 2026-12-17). `brand.logos` holds logo files, relative like `items[].file`.
 */
export const LibraryFile = Schema.Struct({
  format: Schema.Literal(1),
  id: LibraryId,
  name: LibraryName,
  colour: Schema.optionalKey(LibraryColour),
  createdAt: Schema.String,
  basedOn: Schema.optionalKey(LibraryId),
  brand: Schema.Struct({
    colours: Schema.Array(LibraryColour),
    fonts: Schema.Array(LibraryFont),
    logos: Schema.Array(LibraryRelativePath),
  }),
  items: Schema.Array(LibraryFileItem),
});
export type LibraryFile = typeof LibraryFile.Type;

/** `missing`: the file is no longer where the library keeps it (moved in Finder); relink it. */
export const LibraryItemState = Schema.Literals(["ok", "missing"]);
export type LibraryItemState = typeof LibraryItemState.Type;

export const LibraryItem = Schema.Struct({
  ...LibraryFileItem.fields,
  state: LibraryItemState,
});
export type LibraryItem = typeof LibraryItem.Type;

export const Library = Schema.Struct({
  ...LibraryFile.fields,
  items: Schema.Array(LibraryItem),
  /** Projects whose `project.json` links this library. */
  linkedProjects: Schema.Array(ProjectId),
});
export type Library = typeof Library.Type;

export const LibrarySummary = Schema.Struct({
  id: LibraryId,
  name: LibraryName,
  colour: Schema.optionalKey(LibraryColour),
  createdAt: Schema.String,
  itemCount: NonNegativeInt,
  missingCount: NonNegativeInt,
  linkedProjects: Schema.Array(ProjectId),
  /**
   * What it holds, for the library picker's "brand, 5 templates" line (S7V-149). `brand` counts
   * logos, brand colours and fonts. Absent from an older server.
   */
  holds: Schema.optionalKey(
    Schema.Struct({
      brand: NonNegativeInt,
      templates: NonNegativeInt,
      music: NonNegativeInt,
      sounds: NonNegativeInt,
    }),
  ),
});
export type LibrarySummary = typeof LibrarySummary.Type;

export const LibraryInput = Schema.Struct({ id: LibraryId });
export type LibraryInput = typeof LibraryInput.Type;

export const LibraryCreateInput = Schema.Struct({
  name: LibraryName,
  colour: Schema.optionalKey(LibraryColour),
});
export type LibraryCreateInput = typeof LibraryCreateInput.Type;

export const LibraryRenameInput = Schema.Struct({ id: LibraryId, name: LibraryName });
export type LibraryRenameInput = typeof LibraryRenameInput.Type;

/** Without `confirm` nothing is deleted: the result lists the projects that link the library. */
export const LibraryDeleteInput = Schema.Struct({
  id: LibraryId,
  confirm: Schema.optionalKey(Schema.Boolean),
});
export type LibraryDeleteInput = typeof LibraryDeleteInput.Type;

export const LibraryDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
  /** The projects that linked it; after a delete they have no library. */
  linkedProjects: Schema.Array(ProjectId),
});
export type LibraryDeleteResult = typeof LibraryDeleteResult.Type;

/** Files or folders (read recursively) to copy into the library, sorted by kind. */
export const LibraryAddFilesInput = Schema.Struct({
  id: LibraryId,
  paths: Schema.Array(SourcePath).check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
});
export type LibraryAddFilesInput = typeof LibraryAddFilesInput.Type;

export const LibraryNotAdded = Schema.Struct({ path: Schema.String, reason: Schema.String });
export type LibraryNotAdded = typeof LibraryNotAdded.Type;

export const LibraryAddFilesResult = Schema.Struct({
  added: Schema.Array(LibraryFileItem),
  notAdded: Schema.Array(LibraryNotAdded),
});
export type LibraryAddFilesResult = typeof LibraryAddFilesResult.Type;

/** `library.addFiles` streams progress, then one `done` with the result. */
export const LibraryAddFilesEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("progress"), done: NonNegativeInt, total: NonNegativeInt }),
  Schema.Struct({ type: Schema.Literal("done"), result: LibraryAddFilesResult }),
]);
export type LibraryAddFilesEvent = typeof LibraryAddFilesEvent.Type;

export const LibraryItemInput = Schema.Struct({ id: LibraryId, itemId: LibraryItemId });
export type LibraryItemInput = typeof LibraryItemInput.Type;

export const LibraryRelinkInput = Schema.Struct({
  id: LibraryId,
  itemId: LibraryItemId,
  path: SourcePath,
});
export type LibraryRelinkInput = typeof LibraryRelinkInput.Type;

export const LibrarySetBrandColoursInput = Schema.Struct({
  id: LibraryId,
  colours: Schema.Array(LibraryColour).check(Schema.isMaxLength(32)),
});
export type LibrarySetBrandColoursInput = typeof LibrarySetBrandColoursInput.Type;

/** The library's own colour, shown on its card (S7V-151). */
export const LibrarySetColourInput = Schema.Struct({ id: LibraryId, colour: LibraryColour });
export type LibrarySetColourInput = typeof LibrarySetColourInput.Type;

/** An item's shown name; its file keeps its name (S7V-151). */
export const LibraryRenameItemInput = Schema.Struct({
  id: LibraryId,
  itemId: LibraryItemId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});
export type LibraryRenameItemInput = typeof LibraryRenameItemInput.Type;

/** Where an item's file is, or the library's folder without `itemId`, for Show in Finder (S7V-151). */
export const LibraryLocateInput = Schema.Struct({
  id: LibraryId,
  itemId: Schema.optionalKey(LibraryItemId),
});
export type LibraryLocateInput = typeof LibraryLocateInput.Type;

export const LibraryLocation = Schema.Struct({ path: Schema.String });
export type LibraryLocation = typeof LibraryLocation.Type;

/** `libraryId: null` unlinks. A link takes effect in the project's next new chat. */
export const LibraryLinkProjectInput = Schema.Struct({
  projectId: ProjectId,
  libraryId: Schema.NullOr(LibraryId),
});
export type LibraryLinkProjectInput = typeof LibraryLinkProjectInput.Type;

export const LibraryProjectInput = Schema.Struct({ projectId: ProjectId });
export type LibraryProjectInput = typeof LibraryProjectInput.Type;

export const LibraryProjectLink = Schema.Struct({ libraryId: Schema.NullOr(LibraryId) });
export type LibraryProjectLink = typeof LibraryProjectLink.Type;

/**
 * What using an item brought into the project: music and sound get a media id (normal import);
 * logos, fonts and templates are a plain copy, named by its project-relative path.
 */
export const LibraryUseResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["music", "sound"]), mediaId: EditId }),
  Schema.Struct({ kind: Schema.Literals(["logo", "font", "template"]), path: Schema.String }),
]);
export type LibraryUseResult = typeof LibraryUseResult.Type;

export const LibraryErrorReason = Schema.Literals([
  "not-found",
  "unknown-item",
  "not-linked",
  "not-a-video-project",
  "unreadable",
  "different-file",
  "copy-failed",
  "write-failed",
  "import-failed",
]);
export type LibraryErrorReason = typeof LibraryErrorReason.Type;

/** `explanation` is shown as is, to the editor and to the assistant. */
export class LibraryError extends Schema.TaggedError<LibraryError>()("LibraryError", {
  reason: LibraryErrorReason,
  explanation: Schema.String,
}) {
  override get message(): string {
    return this.explanation;
  }
}
