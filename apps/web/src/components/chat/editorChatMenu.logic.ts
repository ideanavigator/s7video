// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The chat name's menu in the editor shell (S7V-148): T3 Code's thread menu in plain words, without
// git, settle, snooze and copy items, which change nothing an editor can see. T3 Code's menu stays
// as it is for code-only builds and with the Developer setting on.
import type { ContextMenuItem } from "@t3tools/contracts";

import type { ThreadActionMenuId } from "../threadActionMenu.logic";

const CHAT_LABELS: Partial<Record<ThreadActionMenuId, string>> = {
  find: "Find in chat",
  pin: "Pin chat",
  unpin: "Unpin chat",
  rename: "Rename chat",
  "regenerate-title": "Suggest a name",
  "mark-unread": "Mark as unread",
  "project-settings": "Project settings",
  archive: "Archive chat",
  delete: "Delete chat",
};

/** Items in the order T3 Code builds them; a separator starts the rename and the archive groups. */
export function toEditorChatMenuItems(
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  return items.flatMap((item) => {
    const label = CHAT_LABELS[item.id];
    if (label === undefined) return [];
    const { separatorBefore: _separator, ...rest } = item;
    return [
      {
        ...rest,
        label,
        ...(item.id === "rename" || item.id === "archive" ? { separatorBefore: true } : {}),
      },
    ];
  });
}
