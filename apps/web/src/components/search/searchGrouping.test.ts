// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  dayGroupOf,
  groupByDay,
  newestChatOf,
  rankChatResults,
  rankProjectResults,
  selectSearchChats,
  type SearchChatInput,
} from "./searchGrouping";

const ENVIRONMENT = EnvironmentId.make("environment-local");
const NONE: ReadonlySet<string> = new Set();

function chat(
  id: string,
  title: string,
  project: string,
  latestUserMessageAt: string,
  extra: Partial<SearchChatInput> = {},
): SearchChatInput {
  return {
    environmentId: ENVIRONMENT,
    id: ThreadId.make(id),
    title,
    projectId: ProjectId.make(project),
    archivedAt: null,
    deletedAt: null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    pinnedAt: null,
    latestUserMessageAt,
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedAt: "2026-11-01T09:00:00.000Z",
    ...extra,
  };
}

const keys = (...projects: string[]) =>
  new Set(projects.map((project) => `${ENVIRONMENT}:${project}`));

/** Noon on 2026-12-18 in local time, so day edges follow the machine's calendar. */
const NOW = new Date(2026, 11, 18, 12, 0, 0).getTime();
const local = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0).getTime();

describe("search grouping", () => {
  it("search grouping should group chats by day", () => {
    expect(dayGroupOf(local(18, 0), NOW)).toBe("today");
    expect(dayGroupOf(local(17, 23), NOW)).toBe("yesterday");
    expect(dayGroupOf(local(17, 0), NOW)).toBe("yesterday");
    expect(dayGroupOf(local(16, 23), NOW)).toBe("week");
    expect(dayGroupOf(local(12, 0), NOW)).toBe("week");
    expect(dayGroupOf(local(11, 23), NOW)).toBe("older");
    expect(dayGroupOf(Number.NaN, NOW)).toBe("older");

    const times = [local(18, 9), local(18, 8), local(17, 9), local(14, 9), local(1, 9)];
    expect(
      groupByDay(times, (time) => time, NOW).map((group) => [group.label, group.items.length]),
    ).toEqual([
      ["Today", 2],
      ["Yesterday", 1],
      ["This week", 1],
      ["Older", 1],
    ]);
  });

  it("should list every chat newest first, pinned ones in place, and one project on request", () => {
    const threads = [
      chat("a", "Remove the silences", "spring", "2026-12-15T10:00:00.000Z"),
      chat("b", "Lower-third for Aika", "founder", "2026-12-16T10:00:00.000Z", {
        pinnedAt: "2026-12-01T10:00:00.000Z",
      }),
      chat("c", "Swap the music", "teaser", "2026-12-17T10:00:00.000Z"),
      chat("d", "Archived", "teaser", "2026-12-18T10:00:00.000Z", {
        archivedAt: "2026-12-18T11:00:00.000Z",
      }),
      chat("e", "Project gone", "gone", "2026-12-18T10:00:00.000Z"),
    ];
    const all = selectSearchChats({
      threads,
      projectKeys: keys("spring", "founder", "teaser"),
      delegatedUnderParent: NONE,
      within: null,
    });
    expect(all.map((thread) => thread.id)).toEqual(["c", "b", "a"]);
    const founder = selectSearchChats({
      threads,
      projectKeys: keys("spring", "founder", "teaser"),
      delegatedUnderParent: NONE,
      within: keys("founder"),
    });
    expect(founder.map((thread) => thread.id)).toEqual(["b"]);
    expect(
      newestChatOf(all, { environmentId: ENVIRONMENT, projectId: ProjectId.make("teaser") }),
    ).toMatchObject({ id: "c" });
  });

  it("should rank title matches first, then chats whose messages match, each once", () => {
    const chats = [
      chat("a", "Captions in brand font", "founder", "2026-12-18T10:00:00.000Z"),
      chat("b", "Spring cut", "spring", "2026-12-17T10:00:00.000Z"),
      chat("c", "Brand colours", "spring", "2026-12-16T10:00:00.000Z"),
    ];
    const hit = (threadId: string, snippet: string) => ({
      environmentId: ENVIRONMENT,
      threadId,
      source: "user" as const,
      snippet,
    });
    const results = rankChatResults({
      chats,
      query: "brand",
      messageHits: [
        hit("a", "use our brand font"),
        hit("b", "put the brand logo in the corner"),
        hit("missing", "brand"),
      ],
    });
    expect(results.map((result) => [result.chat.id, result.message?.snippet ?? null])).toEqual([
      ["a", null],
      ["c", null],
      ["b", "put the brand logo in the corner"],
    ]);
    expect(results[0]!.titleRanges).toEqual([{ start: 12, end: 17 }]);
    expect(rankChatResults({ chats, query: "  ", messageHits: [] })).toEqual([]);
  });

  it("should page 500 chats by 50", () => {
    const threads = Array.from({ length: 500 }, (_, index) =>
      chat(
        `chat-${index}`,
        `Chat ${index}`,
        `project-${index % 50}`,
        new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString(),
      ),
    );
    const projectKeys = keys(...Array.from({ length: 50 }, (_, index) => `project-${index}`));
    const all = selectSearchChats({
      threads,
      projectKeys,
      delegatedUnderParent: NONE,
      within: null,
    });
    expect(all).toHaveLength(500);
    expect(all[0]!.id).toBe("chat-499");
    expect(all.at(-1)!.id).toBe("chat-0");
  });

  it("should match projects by name, and list them all by name for an empty query", () => {
    const projects = [{ title: "Spring launch film" }, { title: "Founder interview" }];
    expect(rankProjectResults(projects, "").map((result) => result.project.title)).toEqual([
      "Founder interview",
      "Spring launch film",
    ]);
    const found = rankProjectResults(projects, "found");
    expect(found.map((result) => result.project.title)).toEqual(["Founder interview"]);
    expect(found[0]!.ranges).toEqual([{ start: 0, end: 5 }]);
  });
});
