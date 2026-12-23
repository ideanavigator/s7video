// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Search's Media filter (S7V-152): clips by file name from every connected environment.
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  MediaSearchMatch,
  ProjectId,
  ScopedProjectRef,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { mediaEnvironment } from "./media";
import { useDebouncedValue } from "./queries";

const MEDIA_SEARCH_DEBOUNCE_MS = 120;

export interface EnvironmentMediaMatch extends MediaSearchMatch {
  readonly environmentId: EnvironmentId;
}

interface MediaSearchState {
  readonly matches: ReadonlyArray<EnvironmentMediaMatch>;
  readonly isLoading: boolean;
  /** An environment could not search (an error, or a server without media search). */
  readonly failed: boolean;
  /** An environment had more matches than it sent. */
  readonly truncated: boolean;
}

type MediaSearchKey = readonly [
  ReadonlyArray<EnvironmentId>,
  string,
  { readonly [environmentId: string]: ReadonlyArray<ProjectId> } | null,
];

const NOTHING: MediaSearchState = {
  matches: [],
  isLoading: false,
  failed: false,
  truncated: false,
};
const NOTHING_ATOM = Atom.make(NOTHING).pipe(Atom.withLabel("web:media-search:none"));

const mediaSearchAtom = Atom.family((key: string) =>
  Atom.make((get): MediaSearchState => {
    const [environmentIds, query, scope] = JSON.parse(key) as MediaSearchKey;
    const matches: EnvironmentMediaMatch[] = [];
    let isLoading = false;
    let failed = false;
    let truncated = false;
    for (const environmentId of environmentIds) {
      const projectIds = scope?.[environmentId];
      const result = get(
        mediaEnvironment.search({
          environmentId,
          input: { query, ...(projectIds === undefined ? {} : { projectIds: [...projectIds] }) },
        }),
      );
      isLoading ||= result.waiting || AsyncResult.isInitial(result);
      failed ||= AsyncResult.isFailure(result);
      const value = AsyncResult.getOrElse(result, () => null);
      if (value !== null) {
        matches.push(...value.matches.map((match) => ({ ...match, environmentId })));
        truncated ||= value.truncated;
      }
    }
    return { matches, isLoading, failed, truncated };
  }).pipe(Atom.withLabel(`web:media-search:${key}`)),
);

/**
 * Clips whose file name holds every word of `query` (all clips for an empty query), read only
 * while `enabled`. `within` limits it to one project's members.
 */
export function useMediaSearch(input: {
  readonly enabled: boolean;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly query: string;
  readonly within: ReadonlyArray<ScopedProjectRef> | null;
}): MediaSearchState {
  const query = input.query.trim().slice(0, 200);
  const debounced = useDebouncedValue(query, MEDIA_SEARCH_DEBOUNCE_MS);
  const within = input.within;
  let scope: Record<string, ProjectId[]> | null = null;
  if (within !== null) {
    const byEnvironment: Record<string, ProjectId[]> = {};
    for (const ref of within) {
      byEnvironment[ref.environmentId] = [
        ...(byEnvironment[ref.environmentId] ?? []),
        ref.projectId,
      ];
    }
    scope = byEnvironment;
  }
  const environmentIds = [...input.environmentIds]
    .filter((id) => scope === null || scope[id] !== undefined)
    .sort();
  const key: MediaSearchKey = [environmentIds, debounced, scope];
  const state = useAtomValue(
    input.enabled && environmentIds.length > 0
      ? mediaSearchAtom(JSON.stringify(key))
      : NOTHING_ATOM,
  );
  return query === debounced ? state : { ...state, isLoading: true };
}
