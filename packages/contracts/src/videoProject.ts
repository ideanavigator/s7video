// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The editor's view of its video projects (S7V-149): one summary per project for the Projects page
 * and the project page, its poster, its one-line description, and making a new one. Names, colours,
 * pins and chats come from the project and thread shells the client already has.
 */
import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { LibraryId } from "./library.ts";

/** One line on the project page; longer text is refused rather than cut. */
export const VIDEO_PROJECT_DESCRIPTION_MAX = 200;
export const VideoProjectDescription = Schema.String.check(
  Schema.isMaxLength(VIDEO_PROJECT_DESCRIPTION_MAX),
  Schema.isPattern(/^[^\n\r]*$/u),
);
export type VideoProjectDescription = typeof VideoProjectDescription.Type;

/** The longest name New video project accepts; the dialog and Rename stop there too. */
export const VIDEO_PROJECT_NAME_MAX = 120;
export const VideoProjectName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(VIDEO_PROJECT_NAME_MAX),
);

/** What one video project's folder says about it, read in one pass for every project. */
export const VideoProjectSummary = Schema.Struct({
  projectId: ProjectId,
  /** The current edit's length; zero before anything is on the timeline. */
  durationMs: NonNegativeInt,
  /** Whether the edit shows a picture at its poster frame, so `project.poster` can draw one. */
  hasPicture: Schema.Boolean,
  /** Saved versions (S7V-069). */
  versionCount: NonNegativeInt,
  /** The current version's number ("Main"); absent before the first version. */
  currentVersion: Schema.optionalKey(Schema.Int),
  /** When the current version was saved, epoch milliseconds. */
  currentVersionAt: Schema.optionalKey(Schema.Int),
  /** Review comments waiting: open, or sent to the assistant and not yet resolved or dismissed. */
  openComments: NonNegativeInt,
  libraryId: Schema.NullOr(LibraryId),
  description: Schema.optionalKey(Schema.String),
});
export type VideoProjectSummary = typeof VideoProjectSummary.Type;

export const VideoProjectInput = Schema.Struct({ projectId: ProjectId });
export type VideoProjectInput = typeof VideoProjectInput.Type;

/** A signed URL of the poster (a frame of the current edit as the export draws it), or null. */
export const VideoProjectPoster = Schema.Struct({ url: Schema.NullOr(Schema.String) });
export type VideoProjectPoster = typeof VideoProjectPoster.Type;

export const VideoProjectCreateInput = Schema.Struct({
  name: VideoProjectName,
  /** Null or absent: no library (a library is optional, PO 2026-12-17). */
  libraryId: Schema.optionalKey(Schema.NullOr(LibraryId)),
});
export type VideoProjectCreateInput = typeof VideoProjectCreateInput.Type;

export const VideoProjectCreateResult = Schema.Struct({
  projectId: ProjectId,
  libraryId: Schema.NullOr(LibraryId),
});
export type VideoProjectCreateResult = typeof VideoProjectCreateResult.Type;

export const VideoProjectSetDescriptionInput = Schema.Struct({
  projectId: ProjectId,
  description: VideoProjectDescription,
});
export type VideoProjectSetDescriptionInput = typeof VideoProjectSetDescriptionInput.Type;

export const VideoProjectErrorReason = Schema.Literals([
  "not-found",
  "not-a-video-project",
  "create-failed",
  "link-failed",
  "write-failed",
  "unreadable",
]);
export type VideoProjectErrorReason = typeof VideoProjectErrorReason.Type;

/** `explanation` is one plain sentence, shown as is. */
export class VideoProjectError extends Schema.TaggedError<VideoProjectError>()(
  "VideoProjectError",
  {
    reason: VideoProjectErrorReason,
    explanation: Schema.String,
  },
) {
  override get message(): string {
    return this.explanation;
  }
}
