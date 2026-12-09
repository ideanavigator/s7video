// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * "Add comment at playhead" for the command palette (S7V-083): the Editor on screen offers it
 * while its edit can take a comment, and takes it back when it can't or when it closes.
 */
import { create } from "zustand";

export const useCommentCommand = create<{
  /** Starts a comment at the playhead, or null when no Editor can take one now. */
  readonly start: (() => void) | null;
}>()(() => ({ start: null }));
