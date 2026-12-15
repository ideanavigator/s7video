// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The assistant's comment tools (S7V-085, S7V-123): list, picture, resolve or leave open. They
 * call nothing else, so the rule "comments reach the assistant only in a message the creator sent"
 * lives here: a comment that was never sent in the calling chat is not listed, shown or resolved.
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
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import * as EditFrameService from "../export/EditFrameService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as CommentService from "./CommentService.ts";
import { soundPngSize } from "./pngCheck.ts";
import { taggedCommentsOf } from "./SentComments.ts";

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
    /**
     * Leaves a comment the creator sent open, with why the assistant could not do it (S7V-123).
     * Same rules as `resolve`: only a comment sent in the calling chat, never a resolved one.
     */
    readonly leaveOpen: (
      caller: AgentCommentsCaller,
      commentId: string,
      note: string,
    ) => Effect.Effect<{ readonly commentId: string; readonly message: string }, CommentsError>;
  }
>()("t3/comments/AgentComments") {}

/** A run that has not reached its provider yet: its message is still the creator's to change. */
const NOT_STARTED: ReadonlySet<string> = new Set(["preparing", "queued", "starting"]);
/**
 * How a run ends when its start was refused: it was written `running` before the provider was
 * asked, so `startedAt` alone does not show the provider took the message.
 */
const MAYBE_REFUSED: ReadonlySet<string> = new Set(["failed", "cancelled", "rolled_back"]);
/**
 * The runs of a chat whose message reached its provider. A failed, cancelled or rolled-back run
 * counts only with an assistant message, or a provider turn settled by the run's end (S7V-124):
 * Claude announces its turn before it queues the message, and a turn a failed start left running
 * is later settled `interrupted` by the next start in the chat, which proves nothing.
 */
export function runsTheProviderTook(records: {
  readonly messages: ReadonlyArray<{ readonly role: string; readonly runId: string | null }>;
  readonly runs: ReadonlyArray<{
    readonly id: string;
    readonly status: string;
    readonly startedAt: unknown;
    readonly completedAt: DateTime.Utc | null;
  }>;
  readonly attempts: ReadonlyArray<{ readonly id: string; readonly runId: string }>;
  readonly providerTurns: ReadonlyArray<{
    readonly runAttemptId: string | null;
    readonly completedAt: DateTime.Utc | null;
  }>;
}): ReadonlySet<string> {
  const answered = new Set(
    records.messages.flatMap((message) =>
      message.role === "assistant" && message.runId !== null ? [message.runId] : [],
    ),
  );
  const runOf = new Map(records.attempts.map((attempt) => [attempt.id, attempt.runId]));
  const endOf = new Map(records.runs.map((run) => [run.id, run.completedAt]));
  for (const turn of records.providerTurns) {
    const runId = turn.runAttemptId === null ? undefined : runOf.get(turn.runAttemptId);
    if (runId === undefined || turn.completedAt === null) continue;
    const runEnd = endOf.get(runId) ?? null;
    if (
      runEnd === null ||
      DateTime.toEpochMillis(turn.completedAt) <= DateTime.toEpochMillis(runEnd)
    )
      answered.add(runId);
  }
  return new Set(
    records.runs
      .filter(
        (run) =>
          !NOT_STARTED.has(run.status) &&
          run.startedAt !== null &&
          (!MAYBE_REFUSED.has(run.status) || answered.has(run.id)),
      )
      .map((run) => run.id),
  );
}

type Delivery = {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly at: number;
  /** The creator took the comment's picture out of that message before it went. */
  readonly pictureRemoved: boolean;
};

/** What the calling chat's messages show. */
type Delivered = {
  /** The newest started message that carried each comment. */
  readonly byComment: ReadonlyMap<string, Delivery>;
  /** When each user message of the chat was written. */
  readonly writtenAt: ReadonlyMap<string, number>;
};

const NOTHING_READ: Delivered = { byComment: new Map(), writtenAt: new Map() };

const NEVER_SENT =
  "The user has not sent this comment to you in this chat, so you cannot act on it. Work only on the comments in their message.";
const CANT_TELL =
  "The app can't check this chat's messages now, so it can't tell whether the user sent you this comment. Work only on the comments in their message.";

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
   * The comments the calling chat's messages carried, newest message last; none when they can't
   * be read. The store's `sent` mark is best-effort and names only the last chat a comment went
   * to, so the user messages a provider took, with the comment's tag still in their text, count
   * too. Another chat's messages are never read.
   */
  const deliveredHere = Effect.fn("AgentComments.deliveredHere")(function* (
    caller: AgentCommentsCaller,
  ) {
    const found = new Map<string, Delivery>();
    const writtenAt = new Map<string, number>();
    if (caller.reply === undefined) return Option.some(NOTHING_READ);
    const { threadId } = caller.reply;
    const records = yield* threads
      .getProjectThreadRecords({ projectId: caller.projectId, threadId }, [
        "messages",
        "runs",
        "attempts",
        "providerTurns",
      ])
      .pipe(Effect.option);
    if (Option.isNone(records)) return Option.none();
    const { messages } = records.value;
    const started = runsTheProviderTook(records.value);
    for (const message of messages) {
      if (message.role !== "user") continue;
      const at = DateTime.toEpochMillis(message.createdAt);
      writtenAt.set(message.id, at);
      if (message.runId === null || !started.has(message.runId)) continue;
      const tagged = taggedCommentsOf({
        text: message.text,
        records: message.context?.records ?? [],
      });
      for (const { id, pictureRemoved } of tagged) {
        if ((found.get(id)?.at ?? -1) <= at) {
          found.set(id, { threadId, messageId: message.id, at, pictureRemoved });
        }
      }
    }
    return Option.some<Delivered>({ byComment: found, writtenAt });
  });

  /**
   * The store's sent mark, when it names the calling chat and neither it nor its message is older
   * than a reopen: a message queued before a reopen is marked when its turn starts, but it carried
   * the comment as it was then. A message that can't be found leaves the mark's own time.
   */
  const markedHere = (comment: CommentRecord, caller: AgentCommentsCaller, read: Delivered) => {
    if (comment.state === "open" || comment.sent === undefined) return false;
    if (comment.sent.threadId !== caller.reply?.threadId) return false;
    if (comment.reopenedAt === undefined) return true;
    const written = read.writtenAt.get(comment.sent.messageId) ?? Number.POSITIVE_INFINITY;
    return comment.sent.at >= comment.reopenedAt && written > comment.reopenedAt;
  };

  /** The calling chat's message that gave the assistant this comment, if one did. */
  const deliveryOf = (comment: CommentRecord, delivered: ReadonlyMap<string, Delivery>) => {
    const delivery = delivered.get(comment.id);
    // A reopened comment goes out again with the creator's next message, not before.
    return delivery !== undefined && delivery.at > (comment.reopenedAt ?? -1)
      ? delivery
      : undefined;
  };

  /**
   * Sent in the calling chat and waiting, resolved after it was sent there, or not this
   * assistant's to see: a comment sent only in another chat is as good as never sent.
   */
  const stateFor = (comment: CommentRecord, caller: AgentCommentsCaller, read: Delivered) =>
    comment.state === "dismissed" ||
    !(markedHere(comment, caller, read) || deliveryOf(comment, read.byComment) !== undefined)
      ? undefined
      : comment.state === "resolved"
        ? ("resolved" as const)
        : ("sent" as const);

  /**
   * One comment the creator sent in the calling chat, with the message that carried it since its
   * last reopen, and the newest message of this chat that carried it at all (`latest`): absent
   * when the chat's messages could not be read.
   */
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
    const read =
      view.comment.state === "dismissed" ? Option.some(NOTHING_READ) : yield* deliveredHere(caller);
    const delivered = Option.getOrElse(read, () => NOTHING_READ);
    const state = stateFor(view.comment, caller, delivered);
    if (state === undefined) {
      return yield* failure(
        caller,
        "wrong-state",
        view.comment.state === "dismissed"
          ? "The user dismissed this comment."
          : Option.isNone(read)
            ? CANT_TELL
            : NEVER_SENT,
      );
    }
    return {
      view,
      state,
      delivery: deliveryOf(view.comment, delivered.byComment),
      latest: Option.map(read, (all) => ({ delivery: all.byComment.get(view.comment.id) })),
    };
  });

  const list: AgentComments["Service"]["list"] = Effect.fn("AgentComments.list")(
    function* (caller, options) {
      const snapshot = yield* comments.list(caller.projectId);
      const edit = yield* edits
        .read(caller.projectId)
        .pipe(Effect.mapError((error) => failure(caller, "edit-unavailable", error.explanation)));
      const { fps } = edit.document;
      const delivered = snapshot.comments.some(
        ({ comment }) =>
          comment.state !== "dismissed" &&
          (comment.reopenedAt !== undefined || !markedHere(comment, caller, NOTHING_READ)),
      )
        ? // Unreadable messages: listing falls back on the store's mark alone.
          Option.getOrElse(yield* deliveredHere(caller), () => NOTHING_READ)
        : NOTHING_READ;
      const lines = snapshot.comments.flatMap((view): ReadonlyArray<AgentCommentLine> => {
        const state = stateFor(view.comment, caller, delivered);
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
      const { view, latest } = yield* sentComment(caller, commentId);
      // Fail closed: a removal the tool cannot read is still a removal.
      if (Option.isNone(latest)) {
        return yield* failure(
          caller,
          "no-picture",
          "The app can't check this comment's message now, so its picture is not shown. Go on from its note and marks.",
        );
      }
      // Not through the reopen filter: a reopen does not undo what a message went without.
      if (latest.value.delivery?.pictureRemoved === true) {
        return yield* failure(
          caller,
          "no-picture",
          "The user took this comment's picture out of their message, so it is not shown. Go on from its note and marks.",
        );
      }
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

  /**
   * The one-line note and the sent comment it is for, the checks `resolve` and `leaveOpen` share.
   * `deliveredIn` is set for a delivered comment the store still lists as open.
   */
  const answerable = Effect.fnUntraced(function* (
    caller: AgentCommentsCaller,
    commentId: string,
    note: string,
    emptyNote: string,
  ) {
    const trimmed = note.replace(/\s+/gu, " ").trim();
    if (trimmed === "") return yield* failure(caller, "empty-note", emptyNote);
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
    return {
      view,
      note: trimmed,
      ...(delivery === undefined || view.comment.state !== "open"
        ? {}
        : { deliveredIn: { threadId: delivery.threadId, messageId: delivery.messageId } }),
    };
  });

  const resolve: AgentComments["Service"]["resolve"] = Effect.fn("AgentComments.resolve")(
    function* (caller, commentId, note) {
      const { view, ...answer } = yield* answerable(
        caller,
        commentId,
        note,
        "Say in the note what you changed.",
      );
      const resolved = yield* comments.resolve(caller.projectId, view.comment.id as CommentId, {
        by: "assistant",
        reply: caller.reply,
        ...answer,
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

  const leaveOpen: AgentComments["Service"]["leaveOpen"] = Effect.fn("AgentComments.leaveOpen")(
    function* (caller, commentId, note) {
      const { view, ...answer } = yield* answerable(
        caller,
        commentId,
        note,
        "Say in the note why you could not fix it.",
      );
      const left = yield* comments.leaveOpen(caller.projectId, view.comment.id as CommentId, {
        reply: caller.reply,
        ...answer,
      });
      return {
        commentId: left.comment.id,
        message: "Left open: the user sees your note on the comment. Still say why in your reply.",
      };
    },
  );

  return AgentComments.of({ list, picture, resolve, leaveOpen });
});

export const layer = Layer.effect(AgentComments, make);
