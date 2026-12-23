// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Review comments for the Editor (S7V-081), keyed by project like the edit. The list comes from
 * `comments.subscribe`, which sends it again after every change to the comments or to the edit,
 * so each comment's place is always for the edit on screen.
 */
import { useAtomValue } from "@effect/atom-react";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  type CommentsSnapshot,
  type CommentView,
  type ScopedProjectRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom } from "../state/server";

export const commentEnvironment = {
  comments: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:comments:subscribe",
    tag: WS_METHODS.commentsSubscribe,
  }),
  /** The list once, as it is now: what a message about to be sent checks its comments against. */
  list: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:list",
    tag: WS_METHODS.commentsList,
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:create",
    tag: WS_METHODS.commentsCreate,
  }),
  update: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:update",
    tag: WS_METHODS.commentsUpdate,
  }),
  remove: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:remove",
    tag: WS_METHODS.commentsRemove,
  }),
  resolve: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:resolve",
    tag: WS_METHODS.commentsResolve,
  }),
  reopen: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:reopen",
    tag: WS_METHODS.commentsReopen,
  }),
  dismiss: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:dismiss",
    tag: WS_METHODS.commentsDismiss,
  }),
  /** A comment's saved picture (S7V-083). */
  still: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:comments:still",
    tag: WS_METHODS.commentsStill,
  }),
  /** The frame under the playhead as the export draws it (S7V-082), to mark and keep. */
  frameStill: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:edit:frame-still",
    tag: WS_METHODS.editFrameStill,
  }),
};

export type ProjectCommentsState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly snapshot: CommentsSnapshot }
  | { readonly _tag: "unavailable"; readonly message: string };

const LOADING: ProjectCommentsState = { _tag: "loading" };
const UNAVAILABLE_FALLBACK = "Comments could not be loaded.";

/** The stream's result as what the Comments tab shows; a failure keeps the server's plain reason. */
export function commentsStateOf(
  result: AsyncResult.AsyncResult<CommentsSnapshot, unknown>,
): ProjectCommentsState {
  if (AsyncResult.isSuccess(result)) return { _tag: "ready", snapshot: result.value };
  if (!AsyncResult.isFailure(result)) return LOADING;
  return {
    _tag: "unavailable",
    message: commentsErrorOf(Cause.squash(result.cause))?.message ?? UNAVAILABLE_FALLBACK,
  };
}

/** A failed comment request's own plain reason, or null for a failure that is not about comments. */
export function commentsErrorOf(
  error: unknown,
): { readonly reason: string | null; readonly message: string } | null {
  if (
    typeof error !== "object" ||
    error === null ||
    !("_tag" in error) ||
    error._tag !== "CommentsError" ||
    !("message" in error) ||
    typeof error.message !== "string"
  ) {
    return null;
  }
  const reason = "reason" in error && typeof error.reason === "string" ? error.reason : null;
  return { reason, message: error.message };
}

/** Where a comment plays now, or null when the edit no longer shows its moment. */
export const commentFrame = (view: CommentView): number | null =>
  "cut" in view.place ? null : view.place.timelineFrame;

/** The Comments tab's order: along the timeline, then the comments whose moment was cut. */
export function commentsInTimelineOrder(
  comments: ReadonlyArray<CommentView>,
): ReadonlyArray<CommentView> {
  const placed = (view: CommentView) => commentFrame(view) ?? Number.POSITIVE_INFINITY;
  return comments.toSorted(
    (a, b) => placed(a) - placed(b) || a.comment.createdAt - b.comment.createdAt,
  );
}

/** The tab's count: comments waiting for an answer (open or sent) whose moment still plays. */
export const waitingCommentCount = (comments: ReadonlyArray<CommentView>): number =>
  comments.filter(
    (view) =>
      (view.comment.state === "open" || view.comment.state === "sent") &&
      commentFrame(view) !== null,
  ).length;
/** The tab counts to this; past it, "99+". */
const WAITING_SHOWN_MAX = 99;

/**
 * The Comments tab's label (S7V-123): what the count means, on screen and to a screen reader.
 * "Comments · 2 waiting", named "Comments, 2 waiting"; with none waiting, "Comments". Where the
 * tabs don't all fit, the tab drops the word `waiting` ("Comments · 2"); its name keeps it.
 */
export function commentsTabLabel(waiting: number): {
  readonly text: string;
  readonly waiting: string;
  readonly name: string;
} {
  if (waiting <= 0) return { text: "Comments", waiting: "", name: "Comments" };
  const count = waiting > WAITING_SHOWN_MAX ? `${WAITING_SHOWN_MAX}+` : String(waiting);
  return { text: `Comments · ${count}`, waiting: " waiting", name: `Comments, ${count} waiting` };
}

const projectCommentsAtom = Atom.family((key: string) => {
  const ref = parseScopedProjectKey(key);
  return Atom.make((get): ProjectCommentsState => {
    if (ref === null || !get(environmentServerConfigsAtom).has(ref.environmentId)) return LOADING;
    return commentsStateOf(
      get(
        commentEnvironment.comments({
          environmentId: ref.environmentId,
          input: { projectId: ref.projectId },
        }),
      ),
    );
  }).pipe(Atom.withLabel(`web-project-comments:${key}`));
});

/** The project's comments with their places, kept live by `comments.subscribe`. */
export function useProjectComments(ref: ScopedProjectRef): ProjectCommentsState {
  return useAtomValue(projectCommentsAtom(scopedProjectKey(ref)));
}

const NO_COMMENTS = Atom.make<ProjectCommentsState>(LOADING);

/** The comment file's revision while the list is loaded, else null; changes on every comment change. */
export function useProjectCommentsRevision(ref: ScopedProjectRef | null): number | null {
  return useAtomValue(
    ref === null ? NO_COMMENTS : projectCommentsAtom(scopedProjectKey(ref)),
    (state) => (state._tag === "ready" ? state.snapshot.revision : null),
  );
}
