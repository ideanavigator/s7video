// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "../threadActionMenu.logic";
import { toEditorChatMenuItems } from "./editorChatMenu.logic";

const state: ThreadActionMenuState = {
  canOperate: true,
  branch: "feature/captions",
  canFind: true,
  canTurnIntoProject: true,
  projectFilter: { label: "Spring launch film", isActive: false },
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("toEditorChatMenuItems", () => {
  it("keeps the chat actions in chat words and drops git, settle, snooze and copy", () => {
    const t3 = buildThreadActionMenuItems(state);
    const items = toEditorChatMenuItems(t3);
    // T3 Code's full menu, including the branch, settle, snooze, filter and copy items.
    expect(t3.map((item) => item.id)).toEqual(
      expect.arrayContaining(["new-thread-on-branch", "settle", "snooze", "copy", "auto-settle"]),
    );
    expect(items.map((item) => [item.id, item.label, item.separatorBefore === true])).toEqual([
      ["find", "Find in chat", false],
      ["pin", "Pin chat", false],
      ["rename", "Rename chat", true],
      ["regenerate-title", "Suggest a name", false],
      ["mark-unread", "Mark as unread", false],
      ["project-settings", "Project settings", false],
      ["archive", "Archive chat", true],
      ["delete", "Delete chat", false],
    ]);
    expect(items.map((item) => item.label).join("|")).not.toMatch(
      /thread|branch|worktree|settle|snooze|copy|filter/i,
    );
  });

  it("keeps a disabled action disabled", () => {
    const items = toEditorChatMenuItems(
      buildThreadActionMenuItems({ ...state, canOperate: false, isPinned: true }),
    );
    expect(items.find((item) => item.id === "unpin")).toMatchObject({
      label: "Unpin chat",
      disabled: true,
    });
  });
});
