// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Whether Search (S7V-152) is open. The editor shell mounts it; while it is mounted the sidebar's
// Search row and the palette shortcut (⌘K) open it instead of T3 Code's command palette.
import { useEffect } from "react";
import { create } from "zustand";

interface SearchState {
  readonly open: boolean;
  /** Changes on every open, so each one starts from an empty query. */
  readonly session: number;
}

export const useSearchStore = create<SearchState>(() => ({ open: false, session: 0 }));

let opener: HTMLElement | null = null;

export function openSearch(): void {
  const state = useSearchStore.getState();
  if (state.open) return;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  useSearchStore.setState({ open: true, session: state.session + 1 });
}

export function isSearchOpen(): boolean {
  return useSearchStore.getState().open;
}

export function closeSearch(): void {
  useSearchStore.setState({ open: false });
}

export function toggleSearch(): void {
  if (useSearchStore.getState().open) closeSearch();
  else openSearch();
}

/** What had focus when Search opened, if it is still on the page, for Esc to return to. */
export function searchOpener(): HTMLElement | null {
  return opener?.isConnected ? opener : null;
}

let mounted = 0;

export function isSearchMounted(): boolean {
  return mounted > 0;
}

/** Marks Search as mounted while the calling component is; the last unmount closes it. */
export function useSearchMount(): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the mount gates where ⌘K and the sidebar's Search row go, and leaving the shell while open calls no close handler
  useEffect(() => {
    mounted += 1;
    return () => {
      mounted -= 1;
      if (mounted === 0) closeSearch();
    };
  }, []);
}
