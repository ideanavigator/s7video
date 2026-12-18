// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A clip to show in the Editor's Media tab once that project's Editor is on screen. Search
// (S7V-152) asks for it after it has opened the chat and its Editor; the Editor takes it once the
// clip's row has focus, or drops it when the project has no such clip.
import { create } from "zustand";

export interface EditorMediaRequest {
  /** `scopedProjectKey` of the project the clip is in. */
  readonly projectKey: string;
  readonly mediaId: string;
}

export const useEditorMediaRequestStore = create<{ readonly request: EditorMediaRequest | null }>(
  () => ({ request: null }),
);

export function requestEditorMedia(request: EditorMediaRequest): void {
  useEditorMediaRequestStore.setState({ request });
}

/** Clears the request if it is still this one, once the Editor has shown the clip. */
export function takeEditorMediaRequest(request: EditorMediaRequest): void {
  if (useEditorMediaRequestStore.getState().request === request) {
    useEditorMediaRequestStore.setState({ request: null });
  }
}
