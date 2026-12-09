// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * What the assistant may do with review comments (S7V-085): list the ones the creator sent, look
 * at one's picture, and resolve one with the reply that fixed it. The video tools call these and
 * nothing else, so the rule "comments reach the assistant only in a message the creator sent"
 * lives here: a comment that was never sent is not listed, shown or resolved.
 */
import {
  type CommentId,
  type CommentRecord,
  type CommentView,
  CommentsError,
  type EditRational,
  type MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { describeCommentMarks, videoCommentTimecode } from "@t3tools/shared/videoCommentContext";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import * as EditFrameService from "../export/EditFrameService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as CommentService from "./CommentService.ts";
import { soundPngSize } from "./pngCheck.ts";
import { commentIdsOf } from "./SentComments.ts";

/** The resolving note is one line in the Comments tab. */
const RESOLVE_NOTE_MAX = 200;
/** How many comments one list call returns, oldest first. */
const LIST_MAX = 100;

/** The chat reply that calls: its project, and its thread and run when it has one. */
export interface AgentCommentsCaller {
  readonly projectId: ProjectId;
  readonly reply?: { readonly threadId: ThreadId; readonly runId: RunId } | undefined;
}

export interface AgentCommentLine {
  readonly id: string;
  /** `sent` is waiting for a fix. */
  readonly state: "sent" | "resolved";
  /** "0:12.4" in the current edit; absent when the moment was cut. */
  readonly time?: string;
  readonly frame?: number;
  /** The first-track item that plays the moment now. */
  readonly itemId?: string;
  readonly cut?: string;
  readonly note: string;
  readonly marks?: string;
  /** A saved picture with the marks drawn on it exists. */
  readonly picture: boolean;
  readonly resolved?: string;
}

export interface AgentCommentPicture {
  readonly commentId: string;
  readonly marks: string;
  readonly pngBase64: string;
  readonly width: number;
  readonly height: number;
}

export class AgentComments extends Context.Service<
  AgentComments,
  {
    /** The comments the creator sent that wait for a fix; with `all`, the resolved ones too. */
    readonly list: (
      caller: AgentCommentsCaller,
      options: { readonly all: boolean },
    ) => Effect.Effect<
      {
        readonly fps: EditRational;
        readonly comments: ReadonlyArray<AgentCommentLine>;
        readonly message?: string;
      },
      CommentsError
    >;
    /**
     * A sent comment's saved picture, or its frame drawn now (without the marks) when none was
     * saved. One attempt: a frame that cannot be drawn fails with the reason.
     */
    readonly picture: (
      caller: AgentCommentsCaller,
      commentId: string,
    ) => Effect.Effect<AgentCommentPicture, CommentsError>;
    /** Resolves a comment the creator sent, recording the calling reply. */
    readonly resolve: (
      caller: AgentCommentsCaller,
      commentId: string,
      note: string,
    ) => Effect.Effect<{ readonly commentId: string; readonly message: string }, CommentsError>;
  }
>()("t3/comments/AgentComments") {}

/** A run that has not reached its provider yet: its message is still the creator's to change. */
const NOT_STARTED: ReadonlySet<string> = new Set(["preparing", "queued", "starting"]);

type Delivery = { readonly threadId: ThreadId; readonly messageId: MessageId; readonly at: number };

const NEVER_SENT =
  "The user has not sent this comment to you, so you cannot act on it. Work only on the comments in their message.";

const marksOf = (comment: CommentRecord) =>
  comment.annotation === undefined || comment.annotation.length === 0
    ? undefined
    : describeCommentMarks(comment.annotation).join("; ");

/** "Fixed in v15 · cut the pause", or "Resolved · …" when the resolving reply made no version. */
const resolvedLine = (view: CommentView): string | undefined => {
  if (view.comment.state !== "resolved" || view.comment.resolution === undefined) return undefined;
  const head = view.fixedInVersion === undefined ? "Resolved" : `Fixed in v${view.fixedInVersion}`;
  return view.comment.resolution.note === "" ? head : `${head} · ${view.comment.resolution.note}`;
};

const make = Effect.gen(function* () {
  const comments = yield* CommentService.CommentService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const edits = yield* EditDocumentService.EditDocumentService;
  const frames = yield* EditFrameService.EditFrameService;

  const failure = (
    caller: AgentCommentsCaller,
    reason: CommentsError["reason"],
    explanation: string,
  ) => new CommentsError({ projectId: caller.projectId, reason, explanation });

  /**
   * The comments the calling chat's messages carried, by comment, newest message last. The
   * store's `sent` mark is best-effort (a stopped server or a locked file leaves a delivered
   * comment `open`), so the messages the assistant was really given are read too: a user message
   * whose reply has started, with the comment's tag still in its text.
   */
  const deliveredHere = Effect.fn("AgentComments.deliveredHere")(function* (
    caller: AgentCommentsCaller,
  ) {
    const found = new Map<string, Delivery>();
    if (caller.reply === undefined) return found;
    const { threadId } = caller.reply;
    const records = yield* threads
      .getProjectThreadRecords({ projectId: caller.projectId, threadId }, ["messages", "runs"])
      .pipe(Effect.option);
    if (records._tag === "None") return found;
    const started = new Set(
      records.value.runs
        .filter((run) => !NOT_STARTED.has(run.status) && run.startedAt !== null)
        .map((run) => run.id),
    );
    for (const message of records.value.messages) {
      if (message.role !== "user" || message.runId === null || !started.has(message.runId)) {
        continue;
      }
      const at = DateTime.toEpochMillis(message.createdAt);
      const ids = commentIdsOf({ text: message.text, records: message.context?.records ?? [] });
      for (const id of ids) {
        if ((found.get(id)?.at ?? -1) <= at) found.set(id, { threadId, messageId: message.id, at });
      }
    }
    return found;
  });

  /** The message that gave the assistant a comment the store still lists as open, if any. */
  const unmarkedDelivery = (comment: CommentRecord, delivered: ReadonlyMap<string, Delivery>) => {
    if (comment.state !== "open") return undefined;
    const delivery = delivered.get(comment.id);
    // A reopened comment goes out again with the creator's next message, not before.
    return delivery !== undefined && delivery.at >= (comment.reopenedAt ?? 0)
      ? delivery
      : undefined;
  };

  /** Sent and waiting, resolved after it was sent, or not the assistant's to see. */
  const stateFor = (comment: CommentRecord, delivered: ReadonlyMap<string, Delivery>) =>
    comment.state === "sent" || unmarkedDelivery(comment, delivered) !== undefined
      ? ("sent" as const)
      : comment.state === "resolved" && comment.sent !== undefined
        ? ("resolved" as const)
        : undefined;

  /** One comment the creator sent, with the message that sent it when the store missed it. */
  const sentComment = Effect.fnUntraced(function* (caller: AgentCommentsCaller, commentId: string) {
    const snapshot = yield* comments.list(caller.projectId);
    const view = snapshot.comments.find((entry) => entry.comment.id === commentId);
    if (view === undefined) {
      return yield* failure(
        caller,
        "unknown-comment",
        `There is no comment ${commentId} in this project. Use an id from the user's message or from video_comments.`,
      );
    }
    const delivered =
      view.comment.state === "open" ? yield* deliveredHere(caller) : new Map<string, Delivery>();
    const state = stateFor(view.comment, delivered);
    if (state === undefined) {
      return yield* failure(
        caller,
        "wrong-state",
        view.comment.state === "dismissed" ? "The user dismissed this comment." : NEVER_SENT,
      );
    }
    return { view, state, delivery: unmarkedDelivery(view.comment, delivered) };
  });

  const list: AgentComments["Service"]["list"] = Effect.fn("AgentComments.list")(
    function* (caller, options) {
      const snapshot = yield* comments.list(caller.projectId);
      const edit = yield* edits
        .read(caller.projectId)
        .pipe(Effect.mapError((error) => failure(caller, "edit-unavailable", error.explanation)));
      const { fps } = edit.document;
      const delivered = snapshot.comments.some((view) => view.comment.state === "open")
        ? yield* deliveredHere(caller)
        : new Map<string, Delivery>();
      const lines = snapshot.comments.flatMap((view): ReadonlyArray<AgentCommentLine> => {
        const state = stateFor(view.comment, delivered);
        if (state === undefined || (state === "resolved" && !options.all)) return [];
        const { comment, place } = view;
        const marks = marksOf(comment);
        const resolved = resolvedLine(view);
        return [
          {
            id: comment.id,
            state,
            ...("cut" in place
              ? {
                  cut:
                    place.cutInVersion === undefined
                      ? "This moment is no longer in the edit."
                      : `This moment was cut in v${place.cutInVersion}.`,
                }
              : {
                  time: videoCommentTimecode(place.timelineFrame, fps),
                  frame: place.timelineFrame,
                  itemId: place.itemId,
                }),
            note: comment.note,
            ...(marks === undefined ? {} : { marks }),
            picture: comment.stillPath !== undefined,
            ...(resolved === undefined ? {} : { resolved }),
          },
        ];
      });
      const shown = lines.slice(0, LIST_MAX);
      const message =
        lines.length === 0
          ? options.all
            ? "The user has sent no comments."
            : "No sent comment is waiting for a fix."
          : lines.length > shown.length
            ? `Showing the first ${shown.length} of ${lines.length} comments.`
            : undefined;
      return { fps, comments: shown, ...(message === undefined ? {} : { message }) };
    },
  );

  const picture: AgentComments["Service"]["picture"] = Effect.fn("AgentComments.picture")(
    function* (caller, commentId) {
      const { view } = yield* sentComment(caller, commentId);
      const marks = marksOf(view.comment);
      const saved = yield* comments.still(caller.projectId, view.comment.id).pipe(
        Effect.catchIf(
          (error) => error.reason === "no-picture",
          () => Effect.void,
        ),
      );
      if (saved !== undefined) {
        const bytes = Base64.decode(saved.pngBase64);
        const size = Result.isSuccess(bytes) ? soundPngSize(bytes.success) : null;
        // A damaged file is treated as no picture: a provider that cannot read it fails the reply.
        if (size !== null) {
          return {
            commentId: view.comment.id,
            marks: marks === undefined ? "none" : `drawn on the picture: ${marks}`,
            pngBase64: saved.pngBase64,
            ...size,
          };
        }
      }
      if ("cut" in view.place) {
        return yield* failure(
          caller,
          "no-picture",
          "This comment has no saved picture and its moment is no longer in the edit, so there is no frame to show. Go on from its note.",
        );
      }
      // One attempt, no retry: far into an MPEG-TS or MPEG-PS clip a frame can take 25 s and fail.
      const drawn = yield* frames
        .render(caller.projectId, view.place.timelineFrame)
        .pipe(
          Effect.mapError((error) =>
            failure(
              caller,
              "no-picture",
              `This comment has no saved picture and its frame could not be drawn (${error._tag === "EngineError" ? error.message : error.explanation}). Do not try again; go on from its note.`,
            ),
          ),
        );
      return {
        commentId: view.comment.id,
        marks:
          marks === undefined
            ? "none"
            : `not drawn on this picture (it is the frame as the edit shows it now): ${marks}`,
        pngBase64: drawn.pngBase64,
        width: drawn.width,
        height: drawn.height,
      };
    },
  );

  const resolve: AgentComments["Service"]["resolve"] = Effect.fn("AgentComments.resolve")(
    function* (caller, commentId, note) {
      const trimmed = note.replace(/\s+/gu, " ").trim();
      if (trimmed === "") {
        return yield* failure(caller, "empty-note", "Say in the note what you changed.");
      }
      if (trimmed.length > RESOLVE_NOTE_MAX) {
        return yield* failure(
          caller,
          "empty-note",
          `Keep the note to one line, ${RESOLVE_NOTE_MAX} characters at most.`,
        );
      }
      const { view, state, delivery } = yield* sentComment(caller, commentId);
      if (state === "resolved") {
        return yield* failure(caller, "wrong-state", "This comment is already resolved.");
      }
      const resolved = yield* comments.resolve(caller.projectId, view.comment.id as CommentId, {
        by: "assistant",
        note: trimmed,
        reply: caller.reply,
        ...(delivery === undefined
          ? {}
          : { deliveredIn: { threadId: delivery.threadId, messageId: delivery.messageId } }),
      });
      return {
        commentId: resolved.comment.id,
        message:
          resolved.fixedInVersion === undefined
            ? "Resolved. This reply has not changed the edit, so the user sees it as Resolved, not as fixed in a version. If nothing was fixed, tell them so they can reopen it."
            : `Resolved: the user sees it as fixed in v${resolved.fixedInVersion}.`,
      };
    },
  );

  return AgentComments.of({ list, picture, resolve });
});

export const layer = Layer.effect(AgentComments, make);
