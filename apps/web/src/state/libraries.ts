// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Libraries on this Mac's server (S7V-151): the list, the chosen library, and the commands the
// Libraries page uses. Libraries live beside the projects root, so only the primary environment has them.
import { useAtomValue } from "@effect/atom-react";
import { createLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/libraries";
import type { EnvironmentId, Library, LibraryId, LibrarySummary } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export const libraryEnvironment = createLibraryEnvironmentAtoms(connectionAtomRuntime);

export type LibrariesState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly libraries: ReadonlyArray<LibrarySummary> }
  | { readonly _tag: "unavailable" };

export type LibraryState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly library: Library }
  | { readonly _tag: "unavailable" };

const LOADING = { _tag: "loading" } as const;
const NOTHING = Atom.make(AsyncResult.initial<never, never>());

export function useLibraries(environmentId: EnvironmentId | null): LibrariesState {
  const result = useAtomValue(
    environmentId === null ? NOTHING : libraryEnvironment.list({ environmentId, input: undefined }),
  );
  if (AsyncResult.isSuccess(result)) return { _tag: "ready", libraries: result.value };
  if (AsyncResult.isFailure(result)) return { _tag: "unavailable" };
  return LOADING;
}

export function useLibrary(
  environmentId: EnvironmentId | null,
  id: LibraryId | null,
): LibraryState {
  const result = useAtomValue(
    environmentId === null || id === null
      ? NOTHING
      : libraryEnvironment.get({ environmentId, input: { id } }),
  );
  if (AsyncResult.isSuccess(result)) return { _tag: "ready", library: result.value };
  if (AsyncResult.isFailure(result)) return { _tag: "unavailable" };
  return LOADING;
}
