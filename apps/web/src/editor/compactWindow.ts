// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A video project in a small window (S7V-105, audit finding 16): under 1280 px wide, with the
 * Editor open, the project sidebar folds away and the Editor's default share rises to 65%. The
 * sidebar can still be opened; that choice is kept for small windows, and the wide window's own
 * choice comes back when the window grows or the Editor closes.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useParams } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useEffect, useRef } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { useSidebar } from "../components/ui/sidebar";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { VIDEO_PROJECT_EDITOR_WIDTH_FRACTION } from "./videoProjectLayout";

/** Windows narrower than this are "small" (a 13-inch laptop's default window is 1180 px). */
const COMPACT_WINDOW_WIDTH = 1280;
const COMPACT_WINDOW_QUERY = `(max-width: ${COMPACT_WINDOW_WIDTH - 1}px)`;
/** The Editor's default share of the workspace in a small window. */
const COMPACT_EDITOR_WIDTH_FRACTION = 0.65;
const SMALL_WINDOW_SIDEBAR_KEY = "s7video:sidebar-open-small-window";

export function useVideoProjectEditorWidthFraction(): number {
  return useMediaQuery(COMPACT_WINDOW_QUERY)
    ? COMPACT_EDITOR_WIDTH_FRACTION
    : VIDEO_PROJECT_EDITOR_WIDTH_FRACTION;
}

const readSmallWindowChoice = (): boolean | null => {
  try {
    return getLocalStorageItem(SMALL_WINDOW_SIDEBAR_KEY, Schema.Boolean);
  } catch {
    return null;
  }
};

const keepSmallWindowChoice = (open: boolean) => {
  try {
    setLocalStorageItem(SMALL_WINDOW_SIDEBAR_KEY, open, Schema.Boolean);
  } catch {
    // Without storage the choice lasts until the window grows.
  }
};

/** `editorOpen`: a video project's Editor is showing beside its chat. */
function useFoldSidebarInSmallWindow(editorOpen: boolean) {
  const small = useMediaQuery(COMPACT_WINDOW_QUERY);
  const { open, setOpen, isMobile } = useSidebar();
  const folding = editorOpen && small && !isMobile;
  /** What this hook last set, while folding; null otherwise. */
  const applied = useRef<boolean | null>(null);
  /** The sidebar as the user left it in a wide window, restored when folding ends. */
  const wideChoice = useRef(open);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the sidebar store's state outside small windows, to put it back after folding
  useEffect(() => {
    if (!folding) wideChoice.current = open;
  }, [folding, open]);

  // Declared first: in the render that starts folding it sees `applied` still null and skips.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the user's open or close in a small window in local storage
  useEffect(() => {
    if (!folding || applied.current === null || open === applied.current) return;
    applied.current = open;
    keepSmallWindowChoice(open);
  }, [folding, open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- folds the sidebar store when the window gets small with the Editor open, and restores it after
  useEffect(() => {
    if (!folding) return;
    const restore = wideChoice.current;
    const target = readSmallWindowChoice() ?? false;
    applied.current = target;
    setOpen(target);
    return () => {
      applied.current = null;
      setOpen(restore);
    };
  }, [folding, setOpen]);
}

/** Mounted once inside the app's sidebar provider; follows the chat or new chat on screen. */
export function FoldSidebarInSmallWindow() {
  const target = resolveThreadRouteTarget(useParams({ strict: false }));
  const draft = useComposerDraftStore((state) =>
    target?.kind === "draft" ? state.getDraftSession(target.draftId) : null,
  );
  const threadRef =
    target?.kind === "server"
      ? target.threadRef
      : draft
        ? (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId))
        : null;
  const editorOpen = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "editor",
  );
  useFoldSidebarInSmallWindow(editorOpen);
  return null;
}
