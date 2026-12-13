// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Review comments on the edit (S7V-081, PRD-003). They are stored per project in
 * `.s7comments/comments.json`, outside `edit.json` and its versions, and anchored to a clip's
 * source frame, so their place on the timeline is worked out on every read.
 */
import * as Schema from "effect/Schema";

import { MessageId, ProjectId, RunId, ThreadId } from "./baseSchemas.ts";
import { EditId, EditRational } from "./edit.ts";

export const COMMENTS_FILE_VERSION = 1;
export const COMMENT_NOTE_MAX = 2000;
export const COMMENT_PEN_POINTS_MAX = 500;
export const COMMENT_SHAPES_MAX = 50;
/** Keeps `comments.json` small enough to rewrite on every change. */
export const COMMENTS_PER_PROJECT_MAX = 1000;
/** A comment's picture is a 960 px PNG, 200 to 600 KB; nothing near this size is one. */
export const COMMENT_STILL_MAX_BYTES = 4 * 1024 * 1024;
/** `COMMENT_STILL_MAX_BYTES` as base64 text. */
const COMMENT_STILL_BASE64_MAX = Math.ceil(COMMENT_STILL_MAX_BYTES / 3) * 4;

const Frame = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
/** A place on the frame, as a share of its width or height. */
const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** File-name safe: a comment's picture is `.s7comments/stills/<id>.png`. */
export const CommentId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u));
export type CommentId = typeof CommentId.Type;

/** Where a comment's picture is kept, relative to the project. The id is the only variable part. */
export const commentStillPath = (id: CommentId) => `.s7comments/stills/${id}.png`;

export const CommentShape = Schema.Union([
  Schema.TaggedStruct("box", { x: Unit, y: Unit, w: Unit, h: Unit }),
  Schema.TaggedStruct("arrow", { x1: Unit, y1: Unit, x2: Unit, y2: Unit }),
  Schema.TaggedStruct("pen", {
    points: Schema.Array(Schema.Struct({ x: Unit, y: Unit })).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(COMMENT_PEN_POINTS_MAX),
    ),
  }),
]);
export type CommentShape = typeof CommentShape.Type;

export const CommentAnnotation = Schema.Array(CommentShape).check(
  Schema.isMaxLength(COMMENT_SHAPES_MAX),
);
export type CommentAnnotation = typeof CommentAnnotation.Type;

export const CommentNote = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(COMMENT_NOTE_MAX),
);

/** The moment a comment was made on. It never changes; `resolveCommentAnchor` finds it again. */
export const CommentAnchor = Schema.Struct({
  mediaId: EditId,
  /** The first-track video item under the playhead. */
  itemId: EditId,
  /** The clip's frame, counted at `fps` (as `item.in` is). */
  sourceFrame: Frame,
  /** The edit's rate when the comment was made. */
  fps: EditRational,
  timelineFrame: Frame,
  /** The edit version shown then; absent before the project's first version. */
  version: Schema.optionalKey(Schema.Int),
  /**
   * Other items that already showed this frame then (a repeated clip). The comment never moves
   * onto one of them: it stays with the copy it was made on.
   */
  copiesAtCreation: Schema.Array(EditId),
});
export type CommentAnchor = typeof CommentAnchor.Type;

export const CommentState = Schema.Literals(["open", "sent", "resolved", "dismissed"]);
export type CommentState = typeof CommentState.Type;

export const CommentAuthor = Schema.Literals(["you", "assistant"]);
export type CommentAuthor = typeof CommentAuthor.Type;

export const CommentSent = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  at: Schema.Int,
});
export type CommentSent = typeof CommentSent.Type;

export const CommentResolution = Schema.Struct({
  by: CommentAuthor,
  at: Schema.Int,
  /**
   * The assistant's reply that resolved it (S7V-085). "Fixed in v15" is looked up on read: the
   * newest version that reply made, if it made one.
   */
  threadId: Schema.optionalKey(ThreadId),
  runId: Schema.optionalKey(RunId),
  note: Schema.String.check(Schema.isMaxLength(COMMENT_NOTE_MAX)),
});
export type CommentResolution = typeof CommentResolution.Type;

/**
 * The assistant could not do a sent comment and said why (S7V-123). The comment stays sent, so it
 * is still counted as waiting. The creator's reopen (allowed for such a comment), a new send, a
 * resolve or a dismiss clears it. An older app drops it; a file without it reads as before.
 */
export const CommentLeftOpen = Schema.Struct({
  at: Schema.Int,
  /** The assistant's reply that left it open. */
  threadId: Schema.optionalKey(ThreadId),
  runId: Schema.optionalKey(RunId),
  note: Schema.String.check(Schema.isMaxLength(COMMENT_NOTE_MAX)),
});
export type CommentLeftOpen = typeof CommentLeftOpen.Type;

export const CommentRecord = Schema.Struct({
  id: CommentId,
  /** Epoch milliseconds. */
  createdAt: Schema.Int,
  author: CommentAuthor,
  note: CommentNote,
  annotation: Schema.optionalKey(CommentAnnotation),
  anchor: CommentAnchor,
  state: CommentState,
  /** The last message it went to the assistant in. */
  sent: Schema.optionalKey(CommentSent),
  resolution: Schema.optionalKey(CommentResolution),
  /** Sent, and the assistant could not do it: its reason. */
  leftOpen: Schema.optionalKey(CommentLeftOpen),
  /** When it was last reopened: a message from before then no longer counts as sending it. */
  reopenedAt: Schema.optionalKey(Schema.Int),
  /** The annotated picture, relative to the project: always `commentStillPath(id)`. */
  stillPath: Schema.optionalKey(Schema.String),
}).check(
  // Later cards read this path and send the picture on, so no stored text may point elsewhere.
  Schema.makeFilter(
    (record) =>
      record.stillPath === undefined ||
      record.stillPath === commentStillPath(record.id) ||
      "A comment's picture must be its own file in .s7comments/stills.",
  ),
);
export type CommentRecord = typeof CommentRecord.Type;

/** `.s7comments/comments.json`. */
export const CommentsFile = Schema.Struct({
  format: Schema.Literal("s7comments"),
  version: Schema.Literal(COMMENTS_FILE_VERSION),
  /** Goes up by one with every saved change. */
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  comments: Schema.Array(CommentRecord).check(Schema.isMaxLength(COMMENTS_PER_PROJECT_MAX)),
});
export type CommentsFile = typeof CommentsFile.Type;

/** Where a comment's moment plays in the current edit, or that the edit no longer shows it. */
export const CommentPlace = Schema.Union([
  Schema.Struct({ timelineFrame: Frame, itemId: EditId }),
  Schema.Struct({
    cut: Schema.Literal(true),
    /** The first version without the moment, when the saved versions can tell. */
    cutInVersion: Schema.optionalKey(Schema.Int),
  }),
]);
export type CommentPlace = typeof CommentPlace.Type;

export const CommentView = Schema.Struct({
  comment: CommentRecord,
  place: CommentPlace,
  /** The newest version the resolving reply made; absent when that reply changed nothing. */
  fixedInVersion: Schema.optionalKey(Schema.Int),
});
export type CommentView = typeof CommentView.Type;

export const CommentsSnapshot = Schema.Struct({
  /** The comment file's revision. */
  revision: Schema.Int,
  /** The edit revision the places were worked out against. */
  editRevision: Schema.Int,
  /** Oldest first. */
  comments: Schema.Array(CommentView),
  /** Set when a damaged comments file was put aside and the list started again. */
  warning: Schema.optionalKey(Schema.String),
});
export type CommentsSnapshot = typeof CommentsSnapshot.Type;

export const CommentsProjectInput = Schema.Struct({ projectId: ProjectId });
export type CommentsProjectInput = typeof CommentsProjectInput.Type;

export const CommentCreateInput = Schema.Struct({
  projectId: ProjectId,
  /** The frame under the playhead, in the edit at `baseRevision`. */
  timelineFrame: Frame,
  /** The edit revision the client was showing; a newer edit refuses the comment. */
  baseRevision: Schema.Int,
  note: CommentNote,
  annotation: Schema.optionalKey(CommentAnnotation),
  /**
   * The frame with the drawing on it, as a base64 PNG (S7V-083). It is kept as the comment's
   * picture; one that is not a PNG, or is too big, is left out and the comment is still saved.
   */
  stillPng: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(COMMENT_STILL_BASE64_MAX))),
});
export type CommentCreateInput = typeof CommentCreateInput.Type;

export const CommentUpdateInput = Schema.Struct({
  projectId: ProjectId,
  commentId: CommentId,
  note: Schema.optionalKey(CommentNote),
  /** Null removes the drawing. */
  annotation: Schema.optionalKey(Schema.NullOr(CommentAnnotation)),
});
export type CommentUpdateInput = typeof CommentUpdateInput.Type;

export const CommentInput = Schema.Struct({ projectId: ProjectId, commentId: CommentId });
export type CommentInput = typeof CommentInput.Type;

/** `comments.still`: a comment's saved picture, as a base64 PNG a browser can show on any connection. */
export const CommentStill = Schema.Struct({ pngBase64: Schema.String });
export type CommentStill = typeof CommentStill.Type;

export const CommentResolveInput = Schema.Struct({
  projectId: ProjectId,
  commentId: CommentId,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(COMMENT_NOTE_MAX))),
});
export type CommentResolveInput = typeof CommentResolveInput.Type;

/** Why a comment request could not run. */
export class CommentsError extends Schema.TaggedError<CommentsError>()("CommentsError", {
  projectId: ProjectId,
  reason: Schema.Literals([
    "unknown-project",
    "not-an-edit-project",
    "edit-unavailable",
    "unsupported-version",
    "unreadable",
    "write-failed",
    "unknown-comment",
    "wrong-state",
    "empty-note",
    "edit-changed",
    "no-clip",
    "too-many",
    "no-picture",
  ]),
  explanation: Schema.String,
}) {
  override get message(): string {
    return this.explanation;
  }
}
