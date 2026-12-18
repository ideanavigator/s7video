// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// What Search (S7V-152) lists: every chat newest first in day groups, chats whose title or
// messages match what was typed, and projects by name. Pure, so the rules are tested without
// rendering.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId } from "@t3tools/contracts";
import { foldSearchQuery, scoreSearchTerms, type SearchRange } from "@t3tools/shared/paletteSearch";

import {
  projectKeyOf,
  recentChatKey,
  selectChats,
  type RecentChatInput,
} from "../sidebar/EditorSidebar.logic";

/** Rows shown at first, and added each time the list reaches its end. */
export const SEARCH_PAGE_SIZE = 50;

export type SearchFilter = "chats" | "projects" | "media";

export type SearchChatInput = RecentChatInput & Pick<EnvironmentThreadShell, "title">;

/**
 * Every chat the editor can open, newest first by their last message, pinned ones in place: the
 * same chats as the sidebar's Pinned and Recents together. With `within` (`environmentId:projectId`
 * keys of one project's members), only that project's chats.
 */
export function selectSearchChats<T extends SearchChatInput>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly projectKeys: ReadonlySet<string>;
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly within: ReadonlySet<string> | null;
}): T[] {
  const { pinned, recents } = selectChats(input);
  const within = input.within;
  return [...pinned, ...recents]
    .filter((thread) => within === null || within.has(projectKeyOf(thread)))
    .toSorted(
      (left, right) =>
        chatActivityAt(right) - chatActivityAt(left) ||
        Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    );
}

/** When the editor last wrote in the chat (else when it last changed), as the sidebar sorts. */
export function chatActivityAt(chat: SearchChatInput): number {
  return getThreadSortTimestamp(chat, "updated_at");
}

export type DayGroupKey = "today" | "yesterday" | "week" | "older";

const DAY_GROUP_LABEL: Record<DayGroupKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  older: "Older",
};

/** Which day group a time falls in, by the local calendar: this week is the last seven days. */
export function dayGroupOf(at: number, now: number): DayGroupKey {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const daysBack = (days: number) => {
    const day = new Date(today);
    day.setDate(day.getDate() - days);
    return day.getTime();
  };
  if (!Number.isFinite(at)) return "older";
  if (at >= today) return "today";
  if (at >= daysBack(1)) return "yesterday";
  if (at >= daysBack(6)) return "week";
  return "older";
}

/** Consecutive items cut into day groups; the items must already be newest first. */
export function groupByDay<T>(
  items: ReadonlyArray<T>,
  timeOf: (item: T) => number,
  now: number,
): Array<{ readonly key: DayGroupKey; readonly label: string; readonly items: T[] }> {
  const groups: Array<{ key: DayGroupKey; label: string; items: T[] }> = [];
  for (const item of items) {
    const key = dayGroupOf(timeOf(item), now);
    const last = groups.at(-1);
    if (last?.key === key) last.items.push(item);
    else groups.push({ key, label: DAY_GROUP_LABEL[key], items: [item] });
  }
  return groups;
}

export interface ChatMessageHit {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly source: "user" | "assistant";
  readonly snippet: string;
}

export interface ChatResult<T, H extends ChatMessageHit = ChatMessageHit> {
  readonly chat: T;
  /** Matched ranges of the title, to highlight. */
  readonly titleRanges: ReadonlyArray<SearchRange>;
  /** The message that matched, when the title did not. */
  readonly message?: H;
}

/**
 * Chats for a typed query: title matches first (best match, then newest), then chats whose
 * messages match, in the order the server ranked them. A chat is listed once.
 */
export function rankChatResults<T extends SearchChatInput, H extends ChatMessageHit>(input: {
  readonly chats: ReadonlyArray<T>;
  readonly query: string;
  readonly messageHits: ReadonlyArray<H>;
}): ChatResult<T, H>[] {
  const folded = foldSearchQuery(input.query);
  if (folded.length === 0) return [];
  const titleMatches = input.chats
    .flatMap((chat) => {
      const match = scoreSearchTerms(folded, [chat.title]);
      return match === null ? [] : [{ chat, match }];
    })
    .toSorted(
      (left, right) =>
        right.match.quality - left.match.quality ||
        chatActivityAt(right.chat) - chatActivityAt(left.chat),
    );
  const listed = new Set(titleMatches.map(({ chat }) => recentChatKey(chat)));
  const chatByKey = new Map(input.chats.map((chat) => [recentChatKey(chat), chat] as const));
  const messageResults: ChatResult<T, H>[] = [];
  for (const hit of input.messageHits) {
    const key = recentChatKey({
      environmentId: hit.environmentId,
      id: hit.threadId as T["id"],
    });
    const chat = chatByKey.get(key);
    if (chat === undefined || listed.has(key)) continue;
    listed.add(key);
    messageResults.push({ chat, titleRanges: [], message: hit });
  }
  return [
    ...titleMatches.map(({ chat, match }) => ({ chat, titleRanges: match.ranges })),
    ...messageResults,
  ];
}

export interface ProjectResult<P> {
  readonly project: P;
  readonly ranges: ReadonlyArray<SearchRange>;
}

/** Projects whose name matches, best first; every project, by name, for an empty query. */
export function rankProjectResults<P extends { readonly title: string }>(
  projects: ReadonlyArray<P>,
  query: string,
): ProjectResult<P>[] {
  const folded = foldSearchQuery(query);
  if (folded.length === 0) {
    return projects
      .toSorted((left, right) => left.title.localeCompare(right.title))
      .map((project) => ({ project, ranges: [] }));
  }
  return projects
    .flatMap((project) => {
      const match = scoreSearchTerms(folded, [project.title]);
      return match === null ? [] : [{ project, match }];
    })
    .toSorted(
      (left, right) =>
        right.match.quality - left.match.quality ||
        left.project.title.localeCompare(right.project.title),
    )
    .map(({ project, match }) => ({ project, ranges: match.ranges }));
}

/** The project's newest chat in `chats` (newest first), where opening its media lands. */
export function newestChatOf<T extends SearchChatInput>(
  chats: ReadonlyArray<T>,
  project: { readonly environmentId: EnvironmentId; readonly projectId: T["projectId"] },
): T | undefined {
  return chats.find(
    (chat) => chat.environmentId === project.environmentId && chat.projectId === project.projectId,
  );
}
