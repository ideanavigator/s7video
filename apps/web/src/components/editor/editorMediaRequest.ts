// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A clip to show in the Editor's Media tab once that project's Editor is on screen. Search
// (S7V-152) asks for it after it has opened the chat and its Editor; the Editor takes it once the
// clip's row is in view with focus, or drops it when the project has no such clip. The user's
// next key or click, or the time limit, ends it sooner, even while Media is still loading.
import { create } from "zustand";

export interface EditorMediaRequest {
  /** `scopedProjectKey` of the project the clip is in. */
  readonly projectKey: string;
  readonly mediaId: string;
}

/** Long enough for a first open to load the chat, its Editor and the project's media. */
const REQUEST_LIFETIME_MS = 5000;

export const useEditorMediaRequestStore = create<{ readonly request: EditorMediaRequest | null }>(
  () => ({ request: null }),
);

let endLifetime: (() => void) | undefined;

export function requestEditorMedia(request: EditorMediaRequest): void {
  endLifetime?.();
  useEditorMediaRequestStore.setState({ request });
  let armed = false;
  const end = () => {
    if (armed) takeEditorMediaRequest(request);
  };
  const timer = window.setTimeout(() => takeEditorMediaRequest(request), REQUEST_LIFETIME_MS);
  // The key or click that made the request may still be propagating.
  queueMicrotask(() => {
    armed = true;
  });
  document.addEventListener("keydown", end, true);
  document.addEventListener("pointerdown", end, true);
  const unsubscribe = useEditorMediaRequestStore.subscribe((state) => {
    if (state.request !== request) stop();
  });
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("keydown", end, true);
    document.removeEventListener("pointerdown", end, true);
    unsubscribe();
    if (endLifetime === stop) endLifetime = undefined;
  };
  endLifetime = stop;
}

/** Clears the request if it is still this one: shown, given up on, or ended by its lifetime. */
export function takeEditorMediaRequest(request: EditorMediaRequest): void {
  if (useEditorMediaRequestStore.getState().request === request) {
    useEditorMediaRequestStore.setState({ request: null });
  }
}
