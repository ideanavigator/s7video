// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The editor's sidebar (S7V-148): Pinned projects and chats, Recents across every project, and
// where the top rows lead. Pure, so the list rules are tested without rendering.
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";

import { filterSidebarV2VisibleThreads } from "../Sidebar.logic";

/** Recents show this many chats, and each "Show more" this many again. */
export const RECENTS_PAGE_SIZE = 15;

/** Where the top rows lead. `/libraries` redirects to Projects until S7V-151 gives it a page. */
export const EDITOR_SIDEBAR_PATHS = { projects: "/projects", libraries: "/libraries" } as const;

export type RecentChatInput = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "projectId"
  | "archivedAt"
  | "deletedAt"
  | "lineage"
  | "pinnedAt"
  | "latestUserMessageAt"
  | "updatedAt"
  | "createdAt"
>;

export const recentChatKey = (thread: Pick<RecentChatInput, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export const projectKeyOf = (thread: Pick<RecentChatInput, "environmentId" | "projectId">) =>
  `${thread.environmentId}:${thread.projectId}`;

/**
 * Every chat from every project, newest first by the last message the editor sent, split as the
 * sidebar shows them: pinned chats go under Pinned (newest pin first), the rest are Recents.
 * Archived and deleted chats, subagent chats shown under their parent, and chats whose project is
 * gone are left out.
 */
export function selectChats<T extends RecentChatInput>(input: {
  readonly threads: ReadonlyArray<T>;
  /** `environmentId:projectId` of every project the app knows. */
  readonly projectKeys: ReadonlySet<string>;
  readonly delegatedUnderParent: ReadonlySet<string>;
}): { readonly pinned: T[]; readonly recents: T[] } {
  const visible = openableChats(input);
  return {
    pinned: visible
      .filter((thread) => thread.pinnedAt != null)
      .toSorted(
        (left, right) =>
          Date.parse(right.pinnedAt ?? "") - Date.parse(left.pinnedAt ?? "") ||
          newestChatFirst(left, right),
      ),
    recents: visible.filter((thread) => thread.pinnedAt == null).toSorted(newestChatFirst),
  };
}

/** The chats `selectChats` lists, unsorted. */
export function openableChats<T extends RecentChatInput>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly projectKeys: ReadonlySet<string>;
  readonly delegatedUnderParent: ReadonlySet<string>;
}): T[] {
  return filterSidebarV2VisibleThreads(input.threads, null, input.delegatedUnderParent).filter(
    (thread) => thread.deletedAt === null && input.projectKeys.has(projectKeyOf(thread)),
  );
}

/** Newest first by the last message the editor sent, then by creation, then by id. */
export function newestChatFirst(left: RecentChatInput, right: RecentChatInput): number {
  return (
    getThreadSortTimestamp(right, "updated_at") - getThreadSortTimestamp(left, "updated_at") ||
    Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

/**
 * The first `visibleCount` chats, plus the open chat when it sits further down, so the editor can
 * always see where they are.
 */
export function pageRecentChats<T extends RecentChatInput>(input: {
  readonly chats: ReadonlyArray<T>;
  readonly visibleCount: number;
  readonly activeKey: string | null;
}): { readonly shown: T[]; readonly hiddenCount: number } {
  const shown = input.chats.slice(0, input.visibleCount);
  const active =
    input.activeKey === null
      ? undefined
      : input.chats.find(
          (chat, index) => index >= input.visibleCount && recentChatKey(chat) === input.activeKey,
        );
  if (active !== undefined) shown.push(active);
  return { shown, hiddenCount: input.chats.length - shown.length };
}

/** Pinned projects, in the order the app already sorts its projects. Archived ones are left out. */
export function selectPinnedProjects<
  T extends { readonly pinned: boolean; readonly archived: boolean },
>(groups: ReadonlyArray<T>): T[] {
  return groups.filter((group) => group.pinned && !group.archived);
}
