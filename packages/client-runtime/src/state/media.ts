// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A project's media library (S7V-025): the live Assets list and the import, relink and remove
// commands. Removing goes through the edit document like any other edit, so it can be undone.
import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as Persistence from "../platform/persistence.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createMediaEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  return {
    library: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:media:library",
      tag: WS_METHODS.mediaSubscribe,
    }),
    /** Search's Media filter (S7V-152); kept briefly so flipping filters does not re-read. */
    search: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:media:search",
      tag: WS_METHODS.mediaSearch,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    plan: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:media:import-plan",
      tag: WS_METHODS.mediaImportPlan,
    }),
    importMedia: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:media:import",
      tag: WS_METHODS.mediaImport,
    }),
    relink: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:media:relink",
      tag: WS_METHODS.mediaRelink,
    }),
    retryAttachment: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:media:retry-attachment",
      tag: WS_METHODS.mediaRetryAttachment,
    }),
    readEdit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:edit:get",
      tag: WS_METHODS.editGet,
    }),
    applyEdit: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:edit:apply",
      tag: WS_METHODS.editApply,
    }),
  };
}
