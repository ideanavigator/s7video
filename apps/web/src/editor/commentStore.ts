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
import { type CommentsSnapshot, type ScopedProjectRef, WS_METHODS } from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom } from "../state/server";

export const commentEnvironment = {
  comments: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:comments:subscribe",
    tag: WS_METHODS.commentsSubscribe,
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
  const error = Cause.squash(result.cause);
  const message =
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "CommentsError" &&
    "message" in error &&
    typeof error.message === "string"
      ? error.message
      : UNAVAILABLE_FALLBACK;
  return { _tag: "unavailable", message };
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
