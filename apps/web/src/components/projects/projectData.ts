// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// What the Projects page and the project page read (S7V-149): cards built from the project groups,
// the video project summaries and the chats, and the actions both pages share.
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId, ScopedProjectRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useRightPanelStore } from "../../rightPanelStore";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  readThreadShells,
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
} from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { type Loadable, useVideoProjectSummaries } from "../../state/videoProjects";
import { mediaFileName, useMediaImportByPath } from "../editor/mediaImportByPath";
import { projectKeyOf, selectChats } from "../sidebar/EditorSidebar.logic";
import { toastManager } from "../ui/toast";
import { buildProjectCards, type ProjectCard } from "./projects.logic";
import { useStartProjectChat } from "./useStartProjectChat";

export type VideoProjectCard = ProjectCard<SidebarProjectSnapshot> & {
  readonly projectRef: ScopedProjectRef;
};

/** Every chat the sidebar would list, newest first. */
function useVisibleChats(): EnvironmentThreadShell[] {
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { pinned, recents } = selectChats({
    threads,
    projectKeys: new Set(projects.map((project) => `${project.environmentId}:${project.id}`)),
    delegatedUnderParent,
  });
  return [...pinned, ...recents].toSorted(
    (left, right) =>
      getThreadSortTimestamp(right, "updated_at") - getThreadSortTimestamp(left, "updated_at"),
  );
}

/** The video projects on this machine, as cards; code projects are left out. */
export function useVideoProjectCards(): Loadable<ReadonlyArray<VideoProjectCard>> {
  const environmentId = usePrimaryEnvironmentId();
  const summaries = useVideoProjectSummaries(environmentId);
  const groups = useSidebarProjectGroups();
  const chats = useVisibleChats();
  const shellsReady = useAllEnvironmentProjectSnapshotsReady();
  if (summaries._tag !== "ready") return summaries;
  if (!shellsReady) return { _tag: "loading" };
  const chatTimes = new Map<string, number[]>();
  for (const chat of chats) {
    const key = projectKeyOf(chat);
    chatTimes.set(key, [...(chatTimes.get(key) ?? []), getThreadSortTimestamp(chat, "updated_at")]);
  }
  const cards = buildProjectCards({
    groups: groups.filter((group) =>
      group.memberProjects.some((member) => member.environmentId === environmentId),
    ),
    summaries: summaries.value,
    chatTimes,
  });
  return {
    _tag: "ready",
    value: cards.map((card) => {
      const member =
        card.group.memberProjects.find((candidate) => candidate.id === card.summary.projectId) ??
        card.group.memberProjects[0]!;
      return { ...card, projectRef: scopeProjectRef(member.environmentId, member.id) };
    }),
  };
}

/** A project's chats, newest first. */
export function useProjectChats(
  members: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>,
): EnvironmentThreadShell[] {
  const keys = new Set(members.map((member) => `${member.environmentId}:${member.id}`));
  return useVisibleChats().filter((chat) => keys.has(projectKeyOf(chat)));
}

/** Opens the project's most recent chat, where the Editor opens; a new chat when it has none. */
export function useOpenProjectEditor() {
  const navigate = useNavigate();
  const startChat = useStartProjectChat();
  return async (projectRef: ScopedProjectRef) => {
    const latest = readThreadShells()
      .filter(
        (thread) =>
          thread.environmentId === projectRef.environmentId &&
          thread.projectId === projectRef.projectId &&
          thread.archivedAt === null &&
          thread.deletedAt === null &&
          thread.lineage.parentThreadId === null,
      )
      .toSorted(
        (left, right) =>
          getThreadSortTimestamp(right, "updated_at") - getThreadSortTimestamp(left, "updated_at"),
      )[0];
    if (latest !== undefined) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: latest.environmentId, threadId: latest.id },
      });
      // The chat may have been left on another panel (Notes, Files); Open editor means the Editor.
      useRightPanelStore
        .getState()
        .openEditor(scopeThreadRef(latest.environmentId, latest.id), projectRef.projectId);
      return;
    }
    const opened = await startChat(projectRef);
    if (opened._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Couldn't open the Editor",
        description: opened.message,
      });
    }
  };
}

/**
 * Brings footage into a project's Media by path (desktop only). A file that can't be added says
 * why and leaves the project as it is; the editor can add it again in the chat.
 */
export function useImportFootage(environmentId: EnvironmentId) {
  const byPath = useMediaImportByPath(environmentId);
  return async (projectId: ProjectId, paths: ReadonlyArray<string>) => {
    if (paths.length === 0) return;
    const planned = await byPath.plan(projectId, paths);
    if (planned._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Couldn't add your footage",
        description: `${planned.message} Your project is ready; add the footage in the chat.`,
        timeout: 0,
      });
      return;
    }
    const { failed } = await byPath.importAll(projectId, paths, planned.value.suggestedMode);
    for (const { sourcePath, message } of failed) {
      toastManager.add({
        type: "error",
        title: `Couldn't add ${mediaFileName(sourcePath)} to Media`,
        description: `${message} Your project is ready; add the file in the chat.`,
        timeout: 0,
      });
    }
  };
}
