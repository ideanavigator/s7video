// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Projects page and the project page (S7V-149): which projects get a card, in what order, and
// the short lines they show. Pure, so the rules are tested without rendering.
import type { EditVersion, LibrarySummary, VideoProjectSummary } from "@t3tools/contracts";

/** "2:04", "1:02:03"; "0:00" for an empty edit. */
export function formatLength(durationMs: number): string {
  const total = Math.round(durationMs / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export type ProjectSort = "recent" | "name";

export interface ProjectCard<G> {
  readonly group: G;
  readonly name: string;
  readonly summary: VideoProjectSummary;
  readonly chatCount: number;
  /** The newest of the current version and the project's chats, epoch milliseconds. */
  readonly lastChangeAt: number;
  readonly pinned: boolean;
}

/**
 * One card per video project: groups with no video project in them (code projects) and archived
 * ones are left out. A chat counts toward its project; `chatTimes` is each chat's last activity.
 */
export function buildProjectCards<
  G extends {
    readonly displayName: string;
    readonly pinned: boolean;
    readonly archived: boolean;
    readonly updatedAt: string;
    readonly memberProjects: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>;
  },
>(input: {
  readonly groups: ReadonlyArray<G>;
  readonly summaries: ReadonlyMap<string, VideoProjectSummary>;
  /** Chat activity per `environmentId:projectId`, epoch milliseconds, one entry per chat. */
  readonly chatTimes: ReadonlyMap<string, ReadonlyArray<number>>;
}): ProjectCard<G>[] {
  const cards: ProjectCard<G>[] = [];
  for (const group of input.groups) {
    if (group.archived) continue;
    const member = group.memberProjects.find((candidate) => input.summaries.has(candidate.id));
    if (member === undefined) continue;
    const summary = input.summaries.get(member.id)!;
    const times = group.memberProjects.flatMap(
      (candidate) => input.chatTimes.get(`${candidate.environmentId}:${candidate.id}`) ?? [],
    );
    cards.push({
      group,
      name: group.displayName,
      summary,
      chatCount: times.length,
      lastChangeAt: Math.max(
        Date.parse(group.updatedAt) || 0,
        summary.currentVersionAt ?? 0,
        ...times,
      ),
      pinned: group.pinned,
    });
  }
  return cards;
}

/** Recent: newest change first. Name: A to Z, ignoring case and accents. */
export function sortProjectCards<C extends Pick<ProjectCard<unknown>, "name" | "lastChangeAt">>(
  cards: ReadonlyArray<C>,
  sort: ProjectSort,
): C[] {
  const byName = (left: C, right: C) =>
    left.name.localeCompare(right.name, undefined, { sensitivity: "base", numeric: true });
  return cards.toSorted(
    sort === "name"
      ? (left, right) => byName(left, right) || right.lastChangeAt - left.lastChangeAt
      : (left, right) => right.lastChangeAt - left.lastChangeAt || byName(left, right),
  );
}

/** "v14 · 3 chats"; "No versions yet · 1 chat" before the first change. */
export function versionAndChats(summary: VideoProjectSummary, chatCount: number): string {
  const version =
    summary.currentVersion === undefined ? "No versions yet" : `v${summary.currentVersion}`;
  return `${version} · ${plural(chatCount, "chat")}`;
}

/** "3 projects · brand, 5 templates": what a library holds, for the library picker. */
export function libraryHoldsLine(library: LibrarySummary): string {
  const projects =
    library.linkedProjects.length === 0
      ? "No projects yet"
      : plural(library.linkedProjects.length, "project");
  const holds = library.holds;
  if (holds === undefined) return projects;
  const parts = [
    holds.brand > 0 ? "brand" : null,
    holds.templates > 0 ? plural(holds.templates, "template") : null,
    holds.music > 0 ? plural(holds.music, "music track") : null,
    holds.sounds > 0 ? plural(holds.sounds, "sound") : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? `${projects} · empty` : `${projects} · ${parts.join(", ")}`;
}

/**
 * A chat's one-line summary on the project page: the change line of the newest version it made,
 * or else the first line of the assistant's latest message. Null when there is neither.
 */
export function chatSummaryLine(input: {
  readonly threadId: string;
  readonly versions: ReadonlyArray<Pick<EditVersion, "n" | "threadId" | "changes">>;
  readonly latestMessage: { readonly role: string; readonly text: string } | null;
}): string | null {
  const made = input.versions
    .filter((version) => version.threadId === input.threadId && version.changes.length > 0)
    .toSorted((left, right) => right.n - left.n)[0];
  if (made !== undefined) return `${made.changes[0]} (v${made.n})`;
  if (input.latestMessage?.role !== "assistant") return null;
  const line = input.latestMessage.text
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return line ?? null;
}
