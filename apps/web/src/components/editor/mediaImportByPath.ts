// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Adding files to a project's Media by path: plan, then import each file (S7V-149). The chat's drop
 * (`useChatMediaImport`), Assets' Add media and New video project's footage all go through here;
 * each says what a failure means in its own place.
 */
import type {
  EnvironmentId,
  MediaImportMode,
  MediaImportPlan,
  ProjectId,
} from "@t3tools/contracts";

import { mediaEnvironment } from "../../state/media";
import { useAtomCommand } from "../../state/use-atom-command";
import { explanationOf } from "./mediaErrorExplanation";

/** The name a path's file goes by in messages. */
export const mediaFileName = (path: string) => path.split(/[\\/]/u).at(-1) ?? path;

export type MediaImportStep<A> =
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "failed"; readonly message: string };

export type MediaImportFailure = { readonly sourcePath: string; readonly message: string };

export function useMediaImportByPath(environmentId: EnvironmentId) {
  const planCommand = useAtomCommand(mediaEnvironment.plan, { reportFailure: false });
  const importCommand = useAtomCommand(mediaEnvironment.importMedia, { reportFailure: false });

  const plan = async (
    projectId: ProjectId,
    sourcePaths: ReadonlyArray<string>,
  ): Promise<MediaImportStep<MediaImportPlan>> => {
    const planned = await planCommand({
      environmentId,
      input: { projectId, sourcePaths: [...sourcePaths] },
    });
    return planned._tag === "Failure"
      ? { _tag: "failed", message: explanationOf(planned) }
      : { _tag: "done", value: planned.value };
  };

  const importOne = async (
    projectId: ProjectId,
    sourcePath: string,
    mode: MediaImportMode,
  ): Promise<MediaImportStep<null>> => {
    const result = await importCommand({ environmentId, input: { projectId, sourcePath, mode } });
    return result._tag === "Failure"
      ? { _tag: "failed", message: explanationOf(result) }
      : { _tag: "done", value: null };
  };

  /** Imports the files one at a time; a failed file does not stop the rest. */
  const importAll = async (
    projectId: ProjectId,
    sourcePaths: ReadonlyArray<string>,
    mode: MediaImportMode,
  ): Promise<{ readonly added: number; readonly failed: ReadonlyArray<MediaImportFailure> }> => {
    const failed: MediaImportFailure[] = [];
    for (const sourcePath of sourcePaths) {
      const result = await importOne(projectId, sourcePath, mode);
      if (result._tag === "failed") failed.push({ sourcePath, message: result.message });
    }
    return { added: sourcePaths.length - failed.length, failed };
  };

  return { plan, importOne, importAll };
}
