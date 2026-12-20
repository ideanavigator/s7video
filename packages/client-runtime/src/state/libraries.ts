// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Libraries (S7V-150, S7V-151): the list and one library as queries, and the commands that change
// them. Every change refreshes the list and that library, so cards, counts and sections follow.
// A project's link lives outside these commands, so its callers say so with `noteLinksChanged`.
import {
  type EnvironmentId,
  type LibraryAddFilesResult,
  type LibraryId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcStreamCommand,
} from "./runtime.ts";

export interface LibraryAddFilesCommandInput {
  readonly id: LibraryId;
  readonly paths: ReadonlyArray<string>;
  /** Called with each progress event: `done` of `total` files read so far. */
  readonly onProgress?: (done: number, total: number) => void;
}

export function createLibraryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Bumped when a project links, changes or drops its library. Every library's Used by may change,
  // and a library read before the bump is read again when it is next shown.
  const linksChanged = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.keepAlive),
  );
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:library:list",
    tag: WS_METHODS.libraryList,
    refreshTrigger: ({ environmentId }) => linksChanged(environmentId),
  });
  const get = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:library:get",
    tag: WS_METHODS.libraryGet,
    refreshTrigger: ({ environmentId }) => linksChanged(environmentId),
  });
  const refresh = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    id: LibraryId | null,
  ) =>
    Effect.sync(() => {
      registry.refresh(list({ environmentId, input: undefined }));
      if (id !== null) registry.refresh(get({ environmentId, input: { id } }));
    });
  const changing = <TTag extends (typeof CHANGES)[number]>(tag: TTag, label: string) =>
    createEnvironmentRpcCommand(runtime, {
      label: `environment-data:library:${label}`,
      tag,
      onSettled: ({ environmentId, input }, registry) =>
        refresh(registry, environmentId, (input as { readonly id: LibraryId }).id),
    });

  const addFiles = createEnvironmentRpcStreamCommand(runtime, {
    label: "environment-data:library:add-files",
    tag: WS_METHODS.libraryAddFiles,
    rpcInput: (input: LibraryAddFilesCommandInput) => ({ id: input.id, paths: [...input.paths] }),
    consume: (events, input) =>
      events.pipe(
        Stream.tap((event) =>
          Effect.sync(() => {
            if (event.type === "progress") input.onProgress?.(event.done, event.total);
          }),
        ),
        Stream.runFold(
          (): LibraryAddFilesResult | null => null,
          (result, event) => (event.type === "done" ? event.result : result),
        ),
        Effect.filterOrElse(
          (result): result is LibraryAddFilesResult => result !== null,
          () => Effect.die(new Error("Adding files ended without a result.")),
        ),
      ),
    onSettled: ({ environmentId, input }, registry) => refresh(registry, environmentId, input.id),
  });

  return {
    list,
    get,
    noteLinksChanged: (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
      registry.update(linksChanged(environmentId), (count) => count + 1),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:library:create",
      tag: WS_METHODS.libraryCreate,
      onSuccess: ({ environmentId }, registry, library) =>
        refresh(registry, environmentId, library.id),
    }),
    rename: changing(WS_METHODS.libraryRename, "rename"),
    setColour: changing(WS_METHODS.librarySetColour, "set-colour"),
    delete: changing(WS_METHODS.libraryDelete, "delete"),
    removeItem: changing(WS_METHODS.libraryRemoveItem, "remove-item"),
    renameItem: changing(WS_METHODS.libraryRenameItem, "rename-item"),
    setBrandColours: changing(WS_METHODS.librarySetBrandColours, "set-brand-colours"),
    relink: changing(WS_METHODS.libraryRelink, "relink"),
    locate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:library:locate",
      tag: WS_METHODS.libraryLocate,
    }),
    addFiles,
  };
}

const CHANGES = [
  WS_METHODS.libraryRename,
  WS_METHODS.librarySetColour,
  WS_METHODS.libraryDelete,
  WS_METHODS.libraryRemoveItem,
  WS_METHODS.libraryRenameItem,
  WS_METHODS.librarySetBrandColours,
  WS_METHODS.libraryRelink,
] as const;
