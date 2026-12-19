// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * "Try a sample clip" (S7V-147): a video project made from the short talk the app ships, from
 * set-up's First video step and the empty Projects page. The clip comes in through the normal
 * import, so it makes v1 like any footage. It is never downloaded.
 */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

import { serverEnvironment } from "../../state/server";
import { useMediaImportByPath } from "../editor/mediaImportByPath";
import { toastManager } from "../ui/toast";
import { useCreateVideoProject } from "./useCreateVideoProject";

export const SAMPLE_PROJECT_NAME = "Sample talk";

/**
 * Shown wherever the sample is offered: its CC BY 4.0 licence asks for the credit, as the Commons
 * page gives it (author Lane Rasberry, videography by Rabbit Hole Productions, LLC).
 */
export const SAMPLE_CLIP_CREDIT =
  "A talk by Jiaxu Zhao. Video by Lane Rasberry, filmed by Rabbit Hole Productions, LLC. Wikimedia Commons, CC\u00a0BY\u00a04.0.";

/** Where this copy of the app keeps the sample, or null when it has none. */
export function useSampleClipPath(environmentId: EnvironmentId): string | null {
  return useAtomValue(serverEnvironment.configValueAtom(environmentId))?.sampleClipPath ?? null;
}

/**
 * Brings the sample into a project's Media, always as a copy: a project that pointed into the app
 * would lose its clip when the app moves or updates. A failure says why in one sentence and offers
 * Try again; the project stays.
 */
export function useImportSampleClip(environmentId: EnvironmentId) {
  const byPath = useMediaImportByPath(environmentId);
  const importSample = async (projectId: ProjectId, samplePath: string): Promise<boolean> => {
    const imported = await byPath.importOne(projectId, samplePath, "copy");
    if (imported._tag === "done") return true;
    const toastId = toastManager.add({
      type: "error",
      title: "Couldn't add the sample clip",
      description: imported.message,
      timeout: 0,
      actionProps: {
        children: "Try again",
        onClick: () => {
          toastManager.close(toastId);
          void importSample(projectId, samplePath);
        },
      },
    });
    return false;
  };
  return importSample;
}

/** Makes a project from the sample, with no library, and opens its first chat. */
export function useSampleClipProject(environmentId: EnvironmentId) {
  const createVideoProject = useCreateVideoProject(environmentId);
  const importSample = useImportSampleClip(environmentId);
  return async (samplePath: string): Promise<string | null> => {
    const result = await createVideoProject({
      name: SAMPLE_PROJECT_NAME,
      library: { _tag: "none" },
      footage: [],
    });
    if (result._tag === "failed") return result.message;
    await importSample(result.projectRef.projectId, samplePath);
    return null;
  };
}
