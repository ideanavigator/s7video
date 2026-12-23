// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Video and audio sent in a video project's chat go to Media as the message is sent (S7V-105), not
 * when the assistant gets to them, so a slow or failing provider never leaves a drop unacknowledged.
 * The assistant importing the same attachment later gets the same media (`MediaLibraryService`).
 */
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";
import { isSentMediaAttachment } from "@t3tools/shared/sentMedia";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as MediaLibraryService from "./MediaLibraryService.ts";

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const library = yield* MediaLibraryService.MediaLibraryService;
  const edits = yield* EditDocumentService.EditDocumentService;
  const config = yield* ServerConfig.ServerConfig;
  const scope = yield* Effect.scope;
  // A message is updated more than once; each attachment is imported once per server run.
  const started = new Set<string>();

  // Runs for every message update; most return early, so avoid a span per event.
  const onMessage = Effect.fnUntraced(
    function* (message: OrchestrationV2ConversationMessage) {
      if (message.role !== "user") return;
      const media = message.attachments.filter(
        (attachment) => isSentMediaAttachment(attachment) && !started.has(attachment.id),
      );
      if (media.length === 0) return;
      const shell = yield* orchestrator.getThreadShell(message.threadId);
      if (shell === null) return;
      // Only video projects have Media; a code project's attachments stay as they are. A video
      // project whose edit can't be read still tries, so the chip shows why it failed.
      const isVideoProject = yield* edits.read(shell.projectId).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.succeed(
            error.reason !== "not-an-edit-project" && error.reason !== "unknown-project",
          ),
        ),
      );
      if (!isVideoProject) return;
      for (const attachment of media) {
        const sourcePath = resolveAttachmentPath({
          attachmentsDir: config.attachmentsDir,
          attachment,
        });
        if (sourcePath === null) continue;
        started.add(attachment.id);
        // Its outcome is in the Media list's `attachments`; the chip shows it.
        yield* library
          .importAttachment({
            projectId: shell.projectId,
            attachmentId: attachment.id,
            name: attachment.name,
            sourcePath,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("sent clip not added to Media", { cause }),
            ),
            Effect.forkIn(scope),
          );
      }
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) => Effect.logWarning("sent clip import skipped", { cause })),
      ),
  );

  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      event.type === "message.updated" ? onMessage(event.payload) : Effect.void,
    ).pipe(
      Effect.catchCause((cause) => Effect.logWarning("sent clip event stream failed", { cause })),
    ),
  );
});

export const layer = Layer.effectDiscard(make);
