// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The video-project layout (S7V-076): a thread in a video project opens with the Editor, unless
 * the user already arranged that thread's panel. Other projects keep T3's layout.
 */
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef } from "react";

import { useRightPanelStore } from "../rightPanelStore";
import { useMediaLibrary } from "../state/media";
import { noteVideoProjectEdited } from "../state/videoProjects";
import { useIsVideoProject, useProjectEditMark } from "./editStore";

/** The Editor's default share of the workspace in a video project. */
export const VIDEO_PROJECT_EDITOR_WIDTH_FRACTION = 0.6;

/**
 * Tells Projects and the project page (S7V-149) when a project's edit moves on while something here
 * follows it, so a card's version, length and picture are never older than the Editor's.
 */
export function useFollowVideoProjectEdits(projectRef: ScopedProjectRef | null): void {
  const mark = useProjectEditMark(projectRef);
  const seen = useRef<{ readonly project: string; readonly mark: string } | null>(null);
  const environmentId = projectRef?.environmentId ?? null;
  const projectId = projectRef?.projectId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes an edit change to the Projects page's queries, which live outside React
  useEffect(() => {
    if (mark === null || environmentId === null || projectId === null) return;
    const project = `${environmentId}:${projectId}`;
    const before = seen.current;
    seen.current = { project, mark };
    if (before !== null && before.project === project && before.mark !== mark) {
      noteVideoProjectEdited({ environmentId, projectId });
    }
  }, [mark, environmentId, projectId]);
}

/** Returns whether the thread's project is a video project. Null thread: nothing opens. */
export function useVideoProjectLayout(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly projectRef: ScopedProjectRef | null;
}): boolean {
  const { threadRef, projectRef } = input;
  const videoProject = useIsVideoProject(projectRef);
  // Keeps Media subscribed while the Editor is closed, so a chat link to a clip finds it.
  useMediaLibrary(videoProject ? projectRef : null);
  useFollowVideoProjectEdits(videoProject ? projectRef : null);
  const projectId = projectRef?.projectId ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the right panel store's Editor once the server says the project has an edit
  useEffect(() => {
    if (!videoProject || threadRef === null || projectId === null) return;
    useRightPanelStore.getState().openEditorByDefault(threadRef, projectId);
  }, [videoProject, threadRef, projectId]);

  return videoProject;
}
