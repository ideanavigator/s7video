// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Reads the messages the orchestration reported as delivered and marks their comments as sent
 * (S7V-084). It is a layer of its own because it needs the comment store, which the orchestration
 * must not import.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as CommentService from "./CommentService.ts";
import * as SentComments from "./SentComments.ts";

/** `markSent` for one delivered message. A failure is logged: the turn is already running. */
const markDelivered = Effect.fn("SentComments.markDelivered")(function* (
  message: SentComments.DeliveredComments,
) {
  const comments = yield* CommentService.CommentService;
  yield* comments
    .markSent(message.projectId, message.commentIds, {
      threadId: message.threadId,
      messageId: message.messageId,
    })
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not mark the comments of a sent message as sent", {
          threadId: message.threadId,
          messageId: message.messageId,
          cause,
        }),
      ),
    );
});

/** Reads the queue for as long as the server runs. */
const layerReactor = Layer.effectDiscard(
  Effect.gen(function* () {
    const sent = yield* SentComments.SentComments;
    yield* sent.take.pipe(Effect.flatMap(markDelivered), Effect.forever, Effect.forkScoped);
  }),
);

/**
 * The reactor with the comment store, as the server runs it. It reads the queue the orchestration
 * writes only because both sides are given the one `SentComments.layer` value, which a layer
 * build makes once; a fresh or wrapped copy on either side would be a second queue nobody reads.
 * `SentComments.test.ts` builds both sides this way.
 */
export const layerWithStore = layerReactor.pipe(
  Layer.provide(SentComments.layer),
  Layer.provideMerge(CommentService.layer),
);
