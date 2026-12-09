// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * What the Editor on screen offers the rest of the app (S7V-083, S7V-084). "Add comment at
 * playhead" is for the command palette, while its edit can take a comment; "show this comment"
 * is for a comment's tag in the chat. Both are taken back when the Editor closes.
 */
import { create } from "zustand";

export const useCommentCommand = create<{
  /** Starts a comment at the playhead, or null when no Editor can take one now. */
  readonly start: (() => void) | null;
  /** Goes to a comment's moment and shows its marks and its row, or null with no Editor open. */
  readonly show: ((projectId: string, commentId: string) => void) | null;
}>()(() => ({ start: null, show: null }));
