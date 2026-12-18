// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Making a video project (S7V-149), for New video project and set-up's First video (S7V-147): a
 * new library if asked for, the project linked to its library, its first chat opened with the
 * Editor, then any footage brought into Media. Once the project exists nothing undoes it: a chat or
 * footage that fails says why, and the project stays.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, LibraryId, ScopedProjectRef } from "@t3tools/contracts";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentProjects } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { refreshVideoProjects, videoProjectEnvironment } from "../../state/videoProjects";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { explanationOf } from "../editor/mediaErrorExplanation";
import { toastManager } from "../ui/toast";
import { useImportFootage } from "./projectData";
import { type StartProjectChatResult, useStartProjectChat } from "./useStartProjectChat";

export type NewProjectLibrary =
  | { readonly _tag: "library"; readonly id: LibraryId }
  | { readonly _tag: "none" }
  | { readonly _tag: "new"; readonly name: string };

export type CreateVideoProjectRequest = {
  readonly name: string;
  readonly library: NewProjectLibrary;
  /** Paths to bring into Media (desktop only); may be empty. */
  readonly footage: ReadonlyArray<string>;
};

export type CreateVideoProjectResult =
  | {
      readonly _tag: "failed";
      readonly message: string;
      /** A library made before the failure, so trying again links it instead of making another. */
      readonly madeLibrary: LibraryId | null;
    }
  | {
      readonly _tag: "created";
      readonly projectRef: ScopedProjectRef;
      readonly libraryId: LibraryId | null;
    };

const UNEXPECTED = "Something went wrong. Check that the app is still running, then try again.";

export function useCreateVideoProject(environmentId: EnvironmentId) {
  const createLibrary = useAtomCommand(videoProjectEnvironment.createLibrary, {
    reportFailure: false,
  });
  const createProject = useAtomCommand(videoProjectEnvironment.create, { reportFailure: false });
  const startChat = useStartProjectChat();
  const importFootage = useImportFootage(environmentId);

  const make = async (request: CreateVideoProjectRequest): Promise<CreateVideoProjectResult> => {
    let libraryId = request.library._tag === "library" ? request.library.id : null;
    let madeLibrary: LibraryId | null = null;
    try {
      if (request.library._tag === "new") {
        const made = await createLibrary({ environmentId, input: { name: request.library.name } });
        if (made._tag === "Failure") {
          return { _tag: "failed", message: explanationOf(made), madeLibrary };
        }
        libraryId = made.value.id;
        madeLibrary = made.value.id;
        // The picker lists it at once, even if the project then fails.
        refreshVideoProjects(environmentId);
      }
      const created = await createProject({
        environmentId,
        input: { name: request.name, libraryId },
      });
      if (created._tag === "Failure") {
        return { _tag: "failed", message: explanationOf(created), madeLibrary };
      }
      if (created.value.libraryId === null && libraryId !== null) {
        toastManager.add({
          type: "warning",
          title: "The project isn't linked to the library",
          description: "Link it on the project page.",
        });
      }
      refreshVideoProjects(environmentId);
      return {
        _tag: "created",
        projectRef: scopeProjectRef(environmentId, created.value.projectId),
        libraryId: created.value.libraryId,
      };
    } catch {
      return { _tag: "failed", message: UNEXPECTED, madeLibrary };
    }
  };

  const openFirstChat = async (projectRef: ScopedProjectRef): Promise<StartProjectChatResult> => {
    // The chat needs the project in this window's state first.
    await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentProjects.projectAtom(projectRef),
      predicate: (project) => project !== null,
      timeoutMs: 5_000,
    });
    return startChat(projectRef);
  };

  /**
   * Makes the project and opens its first chat. `onChatOpened` runs once the chat has opened (or
   * failed to, with the project made), before footage is added; the dialog closes then.
   */
  return async (
    request: CreateVideoProjectRequest,
    options: { readonly onChatOpened?: (libraryId: LibraryId | null) => void } = {},
  ): Promise<CreateVideoProjectResult> => {
    const result = await make(request);
    if (result._tag === "failed") return result;
    const opened = await openFirstChat(result.projectRef).catch((): StartProjectChatResult => ({
      _tag: "failed",
      message: UNEXPECTED,
    }));
    options.onChatOpened?.(result.libraryId);
    if (opened._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Your project is ready",
        description: opened.message,
      });
    }
    await importFootage(result.projectRef.projectId, request.footage);
    return result;
  };
}
