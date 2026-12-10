// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Where the orchestration reports a user message a provider accepted (S7V-084): a started turn or
 * a steered message, never a queued one or a failed start. The comment store sits above the
 * orchestration, so the message is queued here and `SentCommentsReactor` marks its comments sent.
 */
import {
  CommentId,
  type ComposerContextRecord,
  type MessageId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import type { ProviderAdapterV2SessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface DeliveredMessage {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  /** The message as the user sent it, with its inline context references. */
  readonly text: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
}

export type DeliveredComments = DeliveredMessage & {
  readonly commentIds: ReadonlyArray<CommentId>;
};

export class SentComments extends Context.Service<
  SentComments,
  {
    /** A provider accepted this message. Never fails and never waits on the comment store. */
    readonly delivered: (message: DeliveredMessage) => Effect.Effect<void>;
    /** The next delivered message that carries comments. */
    readonly take: Effect.Effect<DeliveredComments>;
  }
>()("t3/comments/SentComments") {}

const isCommentId = Schema.is(CommentId);

/**
 * The comments a message really carried: `video-comment` records its text still points at. A
 * record whose chip was deleted from a queued message is not read by the assistant, so it is not
 * sent either. `pictureRemoved`: the creator took that comment's picture out of the message.
 */
export function taggedCommentsOf(
  message: Pick<DeliveredMessage, "text" | "records">,
): ReadonlyArray<{ readonly id: CommentId; readonly pictureRemoved: boolean }> {
  const referenced = new Set<string>(
    collectComposerContextReferences(message.text).map((occurrence) => occurrence.contextId),
  );
  const tagged = new Map<CommentId, boolean>();
  for (const record of message.records) {
    if (record.kind !== "video-comment" || !("commentId" in record)) continue;
    if (!referenced.has(record.contextId) || !isCommentId(record.commentId)) continue;
    if (!tagged.has(record.commentId)) tagged.set(record.commentId, record.stillRemoved === true);
  }
  return [...tagged].map(([id, pictureRemoved]) => ({ id, pictureRemoved }));
}

export const commentIdsOf = (
  message: Pick<DeliveredMessage, "text" | "records">,
): ReadonlyArray<CommentId> => taggedCommentsOf(message).map((tagged) => tagged.id);

export const layer = Layer.effect(
  SentComments,
  Effect.gen(function* () {
    const queue = yield* Queue.unbounded<DeliveredComments>();
    return SentComments.of({
      delivered: Effect.fn("SentComments.delivered")(function* (message) {
        const commentIds = commentIdsOf(message);
        if (commentIds.length > 0) yield* Queue.offer(queue, { ...message, commentIds });
      }),
      take: Queue.take(queue),
    });
  }),
);

/**
 * The session with a `startTurn` that reports the message once the provider accepted the turn.
 * A start that fails reports nothing. Without the service (most tests) the session is unchanged.
 */
export function reportingAcceptedTurn(
  session: ProviderAdapterV2SessionRuntime,
  sent: Option.Option<SentComments["Service"]>,
  message: DeliveredMessage,
): ProviderAdapterV2SessionRuntime {
  if (Option.isNone(sent) || commentIdsOf(message).length === 0) return session;
  return {
    ...session,
    startTurn: (input) =>
      session.startTurn(input).pipe(Effect.tap(() => sent.value.delivered(message))),
  };
}
