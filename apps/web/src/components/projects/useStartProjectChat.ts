// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Starts a chat in a video project and opens it (S7V-149). It is made on the server at once, so the
// Editor opens with it and Recents lists it before any message; the first message names it. With
// no assistant to start it with, a draft opens instead, where the editor can pick one.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type RuntimeMode,
  type ScopedProjectRef,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { newMessageId, newThreadId } from "../../lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "../../providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProject, waitForThreadShell } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

/** The title a chat shows until its first message names it. */
const NEW_CHAT_TITLE = "New chat";
const START_FAILED = "Couldn't start a chat. Try again.";

/** The assistant and mode a new chat in this project starts with, as a new draft would. */
function newChatDefaults(
  projectRef: ScopedProjectRef,
): { readonly modelSelection: ModelSelection; readonly runtimeMode: RuntimeMode } | null {
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(projectRef.environmentId);
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = config?.providers ?? [];
  const projectSettings = resolveProjectSettings(
    settings,
    projectRef.projectId,
    readProject(projectRef),
  ).settings;
  const { stickyActiveProvider, stickyModelSelectionByProvider } = useComposerDraftStore.getState();
  const sticky =
    stickyActiveProvider === null
      ? null
      : (stickyModelSelectionByProvider[stickyActiveProvider] ?? null);
  const { selection } = resolveNewThreadModelSelection({
    defaultSelection:
      projectSettings.defaultModelSelection ??
      sticky ??
      resolveProjectDefaultProviderModelSelection(providers, settings, projectRef.projectId),
    fallbackSelection: settings.fallbackModelSelection ?? null,
    providers,
    settings,
    projectId: projectRef.projectId,
    now: Date.now(),
  });
  return selection === null
    ? null
    : { modelSelection: selection, runtimeMode: projectSettings.defaultRuntimeMode };
}

export type StartProjectChatResult =
  | { readonly _tag: "opened"; readonly threadId: ThreadId }
  | { readonly _tag: "failed"; readonly message: string };

export function useStartProjectChat() {
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const failed = (
    failure: Parameters<typeof squashAtomCommandFailure>[0],
    fallback: string,
  ): StartProjectChatResult => {
    const error = squashAtomCommandFailure(failure);
    return { _tag: "failed", message: error instanceof Error ? error.message : fallback };
  };

  const start = async (
    projectRef: ScopedProjectRef,
    text: string,
  ): Promise<StartProjectChatResult> => {
    const message = text.trim();
    const defaults = newChatDefaults(projectRef);
    if (defaults === null) {
      const opened = await handleNewThread(projectRef, message ? { prompt: message } : undefined);
      return opened === null
        ? { _tag: "failed", message: START_FAILED }
        : { _tag: "opened", threadId: opened.threadId };
    }
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const created = await createThread({
      environmentId: projectRef.environmentId,
      input: {
        threadId,
        projectId: projectRef.projectId,
        title: NEW_CHAT_TITLE,
        modelSelection: defaults.modelSelection,
        runtimeMode: defaults.runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdAt,
      },
    });
    if (created._tag === "Failure") return failed(created, START_FAILED);
    const threadRef = scopeThreadRef(projectRef.environmentId, threadId);
    if (!(await waitForThreadShell(threadRef))) {
      return { _tag: "failed", message: "The chat was made but hasn't reached this window yet." };
    }
    if (message) {
      const started = await startTurn({
        environmentId: projectRef.environmentId,
        input: {
          threadId,
          message: { messageId: newMessageId(), role: "user", text: message, attachments: [] },
          modelSelection: defaults.modelSelection,
          titleSeed: deriveThreadTitleSeed({ text: message, attachments: [] }),
          runtimeMode: defaults.runtimeMode,
          interactionMode: "default",
          createdAt,
        },
      });
      // The chat stays: it is open with the message not sent, and the editor can send it again.
      if (started._tag === "Failure") {
        await navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: projectRef.environmentId, threadId },
        });
        return failed(started, "The chat opened but the message wasn't sent. Send it again.");
      }
    }
    await navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: projectRef.environmentId, threadId },
    });
    return { _tag: "opened", threadId };
  };

  /** Makes the chat, sends `text` when there is any, and opens the chat. Never rejects. */
  return async (projectRef: ScopedProjectRef, text = ""): Promise<StartProjectChatResult> => {
    try {
      return await start(projectRef, text);
    } catch {
      return { _tag: "failed", message: START_FAILED };
    }
  };
}
