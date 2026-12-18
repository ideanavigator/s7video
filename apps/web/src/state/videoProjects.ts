// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Video projects and libraries for the Projects page, the project page and the New video project
 * dialog (S7V-149). Summaries, posters and the library list are queries refetched after a change
 * made here; names, pins and chats come from the shell the app already has.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type Library,
  type LibraryId,
  type LibrarySummary,
  type ScopedProjectRef,
  type VideoProjectSummary,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect } from "react";

import { resolveAssetUrl } from "../assets/assetUrls";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePreparedConnection } from "./session";
import { environmentThreadShells } from "./threads";

/** Bumped after a change made here (a new project, a description, a library link). */
const changesAtom = Atom.family((_environmentId: string) => Atom.make(0).pipe(Atom.keepAlive));

const refreshOf = (environmentId: EnvironmentId) => changesAtom(environmentId);

/** Bumped when a project's edit moves on (a cut, a version), so its poster is drawn again. */
const editedAtom = Atom.family((_key: string) => Atom.make(0).pipe(Atom.keepAlive));

/** Bumped when Projects or a project page opens, or a project's comments change: summaries only. */
const summariesAskedAtom = Atom.family((_environmentId: string) =>
  Atom.make(0).pipe(Atom.keepAlive),
);

/**
 * Finished turns, keyed by `[environmentId, projectId | null]` as JSON (null: every project). An
 * agent can cut a project in a chat nobody has open, so summaries, and that project's poster, are
 * read again when a turn ends there, without polling.
 */
const settledTurnsAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const [environmentId, projectId] = JSON.parse(key) as [string, string | null];
    const runs: string[] = [];
    for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
      const run = thread.latestRun;
      if (thread.environmentId !== environmentId || run === null || run.completedAt === null) {
        continue;
      }
      if (projectId === null || thread.projectId === projectId) runs.push(run.runId);
    }
    return runs.toSorted().join(" ");
  }),
);

const summariesTrigger = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      `${get(changesAtom(environmentId))} ${get(summariesAskedAtom(environmentId))} ${get(
        settledTurnsAtom(JSON.stringify([environmentId, null])),
      )}`,
  ),
);

/** Keyed by `[environmentId, projectId]` as JSON; a description or a link never changes a poster. */
const posterTrigger = Atom.family((key: string) =>
  Atom.make((get) => {
    const [environmentId, projectId] = JSON.parse(key) as [string, string];
    return `${get(editedAtom(`${environmentId}:${projectId}`))} ${get(settledTurnsAtom(key))}`;
  }),
);

export const videoProjectEnvironment = {
  summaries: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:video-project:summaries",
    tag: WS_METHODS.videoProjectSummaries,
    staleTimeMs: 2_000,
    refreshTrigger: ({ environmentId }) => summariesTrigger(environmentId),
  }),
  poster: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:video-project:poster",
    tag: WS_METHODS.videoProjectPoster,
    staleTimeMs: 2_000,
    refreshTrigger: ({ environmentId, input }) =>
      posterTrigger(JSON.stringify([environmentId, input.projectId])),
  }),
  libraries: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:library:list",
    tag: WS_METHODS.libraryList,
    staleTimeMs: 2_000,
    refreshTrigger: ({ environmentId }) => refreshOf(environmentId),
  }),
  library: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:library:get",
    tag: WS_METHODS.libraryGet,
    staleTimeMs: 2_000,
    refreshTrigger: ({ environmentId }) => refreshOf(environmentId),
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:video-project:create",
    tag: WS_METHODS.videoProjectCreate,
  }),
  setDescription: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:video-project:set-description",
    tag: WS_METHODS.videoProjectSetDescription,
  }),
  createLibrary: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:library:create",
    tag: WS_METHODS.libraryCreate,
  }),
  linkLibrary: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:library:link-project",
    tag: WS_METHODS.libraryLinkProject,
  }),
};

/** Refetches summaries, posters and libraries after a change made from this client. */
export function refreshVideoProjects(environmentId: EnvironmentId): void {
  const atom = changesAtom(environmentId);
  appAtomRegistry.set(atom, appAtomRegistry.get(atom) + 1);
}

/** Reads the summaries again: Projects or a project page opened, or a project's comments changed. */
export function refreshVideoProjectSummaries(environmentId: EnvironmentId): void {
  const atom = summariesAskedAtom(environmentId);
  appAtomRegistry.set(atom, appAtomRegistry.get(atom) + 1);
}

/** Reads the summaries again each time a page showing them opens: one small request. */
export function useFreshVideoProjectSummaries(environmentId: EnvironmentId | null): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the summaries are a server query outside React; opening Projects or a project page asks for them again
  useEffect(() => {
    if (environmentId !== null) refreshVideoProjectSummaries(environmentId);
  }, [environmentId]);
}

/** A project's edit moved on: its card, its page and its poster read it again (S7V-149). */
export function noteVideoProjectEdited(projectRef: ScopedProjectRef): void {
  const poster = editedAtom(`${projectRef.environmentId}:${projectRef.projectId}`);
  appAtomRegistry.set(poster, appAtomRegistry.get(poster) + 1);
  refreshVideoProjects(projectRef.environmentId);
}

export type Loadable<A> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly value: A }
  | { readonly _tag: "unavailable" };

const LOADING = { _tag: "loading" } as const;
const UNAVAILABLE = { _tag: "unavailable" } as const;

function loadable<A>(result: AsyncResult.AsyncResult<A, unknown>): Loadable<A> {
  // A refetch keeps showing what was there, so cards never flash back to skeletons.
  const value = AsyncResult.value(result);
  if (value._tag === "Some") return { _tag: "ready", value: value.value };
  return AsyncResult.isFailure(result) ? UNAVAILABLE : LOADING;
}

const NO_ENVIRONMENT = Atom.make(AsyncResult.initial<never>());

/** Every video project on the environment, keyed by project id. */
export function useVideoProjectSummaries(
  environmentId: EnvironmentId | null,
): Loadable<ReadonlyMap<string, VideoProjectSummary>> {
  const result = useAtomValue(
    environmentId === null
      ? NO_ENVIRONMENT
      : videoProjectEnvironment.summaries({ environmentId, input: undefined }),
  );
  const state = loadable<ReadonlyArray<VideoProjectSummary>>(result);
  return state._tag === "ready"
    ? {
        _tag: "ready",
        value: new Map(state.value.map((summary) => [summary.projectId, summary] as const)),
      }
    : state;
}

/** The poster's URL, ready for an `<img>`; null while it loads or when there is no picture. */
export function useVideoProjectPoster(ref: ScopedProjectRef | null): string | null {
  const connection = usePreparedConnection(ref?.environmentId ?? null);
  const result = useAtomValue(
    ref === null
      ? NO_ENVIRONMENT
      : videoProjectEnvironment.poster({
          environmentId: ref.environmentId,
          input: { projectId: ref.projectId },
        }),
  );
  const value = AsyncResult.value(result);
  if (value._tag === "None" || value.value.url === null || connection._tag === "None") return null;
  return resolveAssetUrl(connection.value.httpBaseUrl, value.value.url);
}

export function useLibraries(
  environmentId: EnvironmentId | null,
): Loadable<ReadonlyArray<LibrarySummary>> {
  return loadable(
    useAtomValue(
      environmentId === null
        ? NO_ENVIRONMENT
        : videoProjectEnvironment.libraries({ environmentId, input: undefined }),
    ),
  );
}

export function useLibrary(environmentId: EnvironmentId, id: LibraryId | null): Library | null {
  const result = useAtomValue(
    id === null
      ? NO_ENVIRONMENT
      : videoProjectEnvironment.library({ environmentId, input: { id } }),
  );
  const value = AsyncResult.value(result);
  return value._tag === "Some" ? value.value : null;
}
