// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { create } from "zustand";

/**
 * A chat's "→ vN" asks the project's Editor to show vN in its Versions tab (S7V-103). The nonce
 * makes a second click on the same version scroll to it again.
 */
interface VersionRequestState {
  readonly byProjectKey: Readonly<Record<string, { readonly n: number; readonly nonce: number }>>;
  readonly request: (projectKey: string, n: number) => void;
  /** The Editor took the request; a later mount must not scroll to it again. */
  readonly settle: (projectKey: string, nonce: number) => void;
}

let nextNonce = 1;

export const useVersionRequestStore = create<VersionRequestState>()((set) => ({
  byProjectKey: {},
  request: (projectKey, n) =>
    set((state) => ({
      byProjectKey: { ...state.byProjectKey, [projectKey]: { n, nonce: nextNonce++ } },
    })),
  settle: (projectKey, nonce) =>
    set((state) => {
      if (state.byProjectKey[projectKey]?.nonce !== nonce) return state;
      const { [projectKey]: _settled, ...rest } = state.byProjectKey;
      return { byProjectKey: rest };
    }),
}));
