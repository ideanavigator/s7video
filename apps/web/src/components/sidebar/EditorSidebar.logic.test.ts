// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  RECENTS_PAGE_SIZE,
  pageRecentChats,
  recentChatKey,
  selectPinnedProjects,
  selectChats,
  type RecentChatInput,
} from "./EditorSidebar.logic";

const ENVIRONMENT = EnvironmentId.make("environment-local");

function chat(
  id: string,
  project: string,
  latestUserMessageAt: string | null,
  extra: Partial<RecentChatInput> = {},
): RecentChatInput {
  return {
    environmentId: ENVIRONMENT,
    id: ThreadId.make(id),
    projectId: ProjectId.make(project),
    archivedAt: null,
    deletedAt: null,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    pinnedAt: null,
    latestUserMessageAt,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...extra,
  };
}

const projectKeys = (...projects: string[]) =>
  new Set(projects.map((project) => `${ENVIRONMENT}:${project}`));
const NONE: ReadonlySet<string> = new Set();
const ids = (chats: ReadonlyArray<RecentChatInput>) => chats.map((chat) => chat.id);

describe("selectChats", () => {
  it("recents should merge chats from all projects newest first", () => {
    const { recents } = selectChats({
      threads: [
        chat("spring-cut", "spring", "2026-12-10T10:00:00.000Z"),
        chat("founder-captions", "founder", "2026-12-12T10:00:00.000Z"),
        chat("teaser-music", "teaser", "2026-12-11T10:00:00.000Z"),
        chat("spring-notes", "spring", "2026-12-13T10:00:00.000Z"),
      ],
      projectKeys: projectKeys("spring", "founder", "teaser"),
      delegatedUnderParent: NONE,
    });
    expect(ids(recents)).toEqual([
      "spring-notes",
      "founder-captions",
      "teaser-music",
      "spring-cut",
    ]);
  });

  it("should put a new chat with no message by when it was made", () => {
    const { recents } = selectChats({
      threads: [
        chat("older", "spring", "2026-12-10T10:00:00.000Z"),
        chat("brand-new", "spring", null, {
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
        }),
      ],
      projectKeys: projectKeys("spring"),
      delegatedUnderParent: NONE,
    });
    expect(ids(recents)).toEqual(["brand-new", "older"]);
  });

  it("should put pinned chats under Pinned, newest pin first, and keep Recents newest first", () => {
    const { pinned, recents } = selectChats({
      threads: [
        chat("newest", "spring", "2026-12-13T10:00:00.000Z"),
        chat("pinned-first", "teaser", "2026-12-01T10:00:00.000Z", {
          pinnedAt: "2026-12-02T10:00:00.000Z",
        }),
        chat("pinned-later", "spring", "2026-11-01T10:00:00.000Z", {
          pinnedAt: "2026-12-05T10:00:00.000Z",
        }),
      ],
      projectKeys: projectKeys("spring", "teaser"),
      delegatedUnderParent: NONE,
    });
    expect(ids(pinned)).toEqual(["pinned-later", "pinned-first"]);
    expect(ids(recents)).toEqual(["newest"]);
  });
});

describe("selectChats edge cases", () => {
  it("should drop chats of a deleted project", () => {
    const { recents } = selectChats({
      threads: [
        chat("kept", "spring", "2026-12-10T10:00:00.000Z"),
        chat("orphan", "removed-project", "2026-12-12T10:00:00.000Z"),
      ],
      projectKeys: projectKeys("spring"),
      delegatedUnderParent: NONE,
    });
    expect(ids(recents)).toEqual(["kept"]);
  });

  it("should drop archived and deleted chats and subagents shown under their parent", () => {
    const parent = chat("parent", "spring", "2026-12-10T10:00:00.000Z");
    const child = chat("child", "spring", "2026-12-11T10:00:00.000Z", {
      lineage: {
        rootThreadId: ThreadId.make("parent"),
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent",
      },
    });
    const { recents } = selectChats({
      threads: [
        parent,
        child,
        chat("archived", "spring", "2026-12-12T10:00:00.000Z", {
          archivedAt: "2026-12-12T11:00:00.000Z",
        }),
        chat("deleted", "spring", "2026-12-12T10:00:00.000Z", {
          deletedAt: "2026-12-12T11:00:00.000Z",
        }),
      ],
      projectKeys: projectKeys("spring"),
      delegatedUnderParent: new Set([recentChatKey(child)]),
    });
    expect(ids(recents)).toEqual(["parent"]);
  });

  it("should page Recents after 15 with Show more, for 500 chats in 50 projects", () => {
    const threads = Array.from({ length: 500 }, (_, index) =>
      chat(
        `chat-${String(index).padStart(3, "0")}`,
        `project-${index % 50}`,
        new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString(),
      ),
    );
    const keys = projectKeys(...Array.from({ length: 50 }, (_, index) => `project-${index}`));
    const { recents } = selectChats({ threads, projectKeys: keys, delegatedUnderParent: NONE });
    expect(recents).toHaveLength(500);
    expect(recents[0]!.id).toBe("chat-499");

    const first = pageRecentChats({
      chats: recents,
      visibleCount: RECENTS_PAGE_SIZE,
      activeKey: null,
    });
    expect(first.shown).toHaveLength(15);
    expect(first.hiddenCount).toBe(485);
    const second = pageRecentChats({
      chats: recents,
      visibleCount: RECENTS_PAGE_SIZE * 2,
      activeKey: null,
    });
    expect(ids(second.shown).slice(15)).toEqual(ids(recents.slice(15, 30)));
  });

  it("should keep the open chat in view when it sits below the page", () => {
    const recents = Array.from({ length: 20 }, (_, index) => chat(`chat-${index}`, "spring", null));
    const open = recents[18]!;
    const page = pageRecentChats({
      chats: recents,
      visibleCount: 15,
      activeKey: recentChatKey(open),
    });
    expect(page.shown.at(-1)).toBe(open);
    expect(page.shown).toHaveLength(16);
    expect(page.hiddenCount).toBe(4);
  });
});

describe("selectPinnedProjects", () => {
  it("should hide Pinned when nothing is pinned", () => {
    expect(selectPinnedProjects([{ pinned: false, archived: false }])).toEqual([]);
  });

  it("should keep pinned projects in order and leave archived ones out", () => {
    const a = { name: "a", pinned: true, archived: false };
    const b = { name: "b", pinned: true, archived: true };
    const c = { name: "c", pinned: true, archived: false };
    expect(selectPinnedProjects([a, b, c])).toEqual([a, c]);
  });
});
