// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Adding files to a library (S7V-151) through `createEnvironmentRpcStreamCommand`: the grant is
// checked before the stream opens, progress reaches the caller, the `done` result is the command's
// result, a stream that ends without one fails, and the list and the library are read again.
// A project's link changing (S7V-180) reads the list and every shown library again.
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  EnvironmentId,
  type LibraryAddFilesEvent,
  type LibraryAddFilesResult,
  WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { AVAILABLE_CONNECTION_STATE } from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createLibraryEnvironmentAtoms } from "./libraries.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));
const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState, string>>(AsyncResult.initial()),
);
const env = EnvironmentId.make("target");
type Scope = typeof AuthOrchestrationOperateScope | typeof AuthFilesystemReadScope;
const grant = (scopes: ReadonlyArray<Scope>): AuthSessionState => ({
  authenticated: true,
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "test",
  },
  scopes: [...scopes],
  permissions: [...scopes],
});
const CAN_ADD: ReadonlyArray<Scope> = [AuthOrchestrationOperateScope, AuthFilesystemReadScope];

const RESULT: LibraryAddFilesResult = {
  added: [
    {
      id: "logo",
      kind: "logo",
      file: "brand/logo.png",
      name: "logo.png",
      addedAt: "2026-12-18T10:00:00.000Z",
      meta: { bytes: 10, sha256: "a" },
    },
  ],
  notAdded: [{ path: "/drop/notes.txt", reason: "Not added: not a library file." }],
};

/** A library client whose `addFiles` plays `events`; counts reads so refreshes show. */
const harness = (events: ReadonlyArray<LibraryAddFilesEvent>) =>
  Effect.gen(function* () {
    const reads = { list: 0, get: 0 };
    const linked = { projects: ["p1"] };
    const addFiles = vi.fn(() => Stream.fromIterable(events));
    const client = {
      [WS_METHODS.libraryList]: () =>
        Effect.sync(() => {
          reads.list++;
          return { libraries: [] };
        }),
      [WS_METHODS.libraryGet]: () =>
        Effect.sync(() => {
          reads.get++;
          return {
            format: 1,
            id: "acme",
            name: "Acme",
            createdAt: "2026-12-18T10:00:00.000Z",
            brand: { colours: [], fonts: [], logos: [] },
            items: [],
            linkedProjects: [...linked.projects],
          };
        }),
      [WS_METHODS.libraryAddFiles]: addFiles,
    };
    const supervisor = {
      target: { environmentId: env },
      session: yield* SubscriptionRef.make(Option.some({ client } as unknown as RpcSession)),
      state: yield* SubscriptionRef.make({
        ...AVAILABLE_CONNECTION_STATE,
        phase: "connected" as const,
      }),
    } as EnvironmentSupervisor["Service"];
    const runtime = Atom.runtime(
      Layer.succeed(EnvironmentRegistry, {
        run: (_id, effect) => Effect.provideService(effect, EnvironmentSupervisor, supervisor),
        runStream: (_id, stream) =>
          Stream.provideService(stream, EnvironmentSupervisor, supervisor),
        followStream: (_id, stream) =>
          Stream.provideService(stream, EnvironmentSupervisor, supervisor),
      } as EnvironmentRegistry["Service"]),
    );
    const libraries = createLibraryEnvironmentAtoms(runtime);
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    registry.mount(sessions(env));
    const list = libraries.list({ environmentId: env, input: undefined });
    const one = libraries.get({ environmentId: env, input: { id: "acme" } });
    registry.mount(list);
    registry.mount(one);
    yield* AtomRegistry.getResult(registry, list, { suspendOnWaiting: true });
    yield* AtomRegistry.getResult(registry, one, { suspendOnWaiting: true });
    const progress: Array<[number, number]> = [];
    const add = Effect.promise(() =>
      libraries.addFiles.run(registry, {
        environmentId: env,
        input: {
          id: "acme",
          paths: ["/drop/logo.png", "/drop/notes.txt"],
          onProgress: (done, total) => progress.push([done, total]),
        },
      }),
    );
    return { registry, reads, addFiles, progress, add, libraries, linked };
  });

describe("library add files", () => {
  it.effect("opens no stream without the operate and file-read grants", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, addFiles, add } = yield* harness([{ type: "done", result: RESULT }]);
        registry.set(sessions(env), AsyncResult.success(grant([AuthOrchestrationOperateScope])));
        const denied = yield* add;
        expect(denied._tag).toBe("Failure");
        if (denied._tag === "Failure") {
          expect(Cause.squash(denied.cause)).toMatchObject({
            _tag: "EnvironmentAuthorizationError",
          });
        }
        expect(addFiles).not.toHaveBeenCalled();
      }),
    ),
  );

  it.effect("reports progress, returns the result and reads the list and library again", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, reads, addFiles, progress, add } = yield* harness([
          { type: "progress", done: 1, total: 2 },
          { type: "progress", done: 2, total: 2 },
          { type: "done", result: RESULT },
        ]);
        registry.set(sessions(env), AsyncResult.success(grant(CAN_ADD)));
        const before = { ...reads };
        const added = yield* add;
        expect(added._tag).toBe("Success");
        if (added._tag === "Success") expect(added.value).toEqual(RESULT);
        expect(addFiles).toHaveBeenCalledExactlyOnceWith({
          id: "acme",
          paths: ["/drop/logo.png", "/drop/notes.txt"],
        });
        expect(progress).toEqual([
          [1, 2],
          [2, 2],
        ]);
        expect(reads.list).toBeGreaterThan(before.list);
        expect(reads.get).toBeGreaterThan(before.get);
      }),
    ),
  );

  it.effect("fails when the stream ends without a result, and still reads again", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, reads, progress, add } = yield* harness([
          { type: "progress", done: 1, total: 2 },
        ]);
        registry.set(sessions(env), AsyncResult.success(grant(CAN_ADD)));
        const before = { ...reads };
        const result = yield* add;
        expect(result._tag).toBe("Failure");
        expect(progress).toEqual([[1, 2]]);
        expect(reads.list).toBeGreaterThan(before.list);
      }),
    ),
  );
});

describe("library links", () => {
  const usedBy = (registry: AtomRegistry.AtomRegistry, libraries: Libraries) =>
    AtomRegistry.getResult(registry, libraries.get({ environmentId: env, input: { id: "acme" } }), {
      suspendOnWaiting: true,
    }).pipe(Effect.map((library) => library.linkedProjects));

  it.effect(
    "should refresh the opened library's linked projects when a project's library changes",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { registry, reads, libraries, linked } = yield* harness([]);
          expect(yield* usedBy(registry, libraries)).toEqual(["p1"]);
          const before = { ...reads };
          linked.projects = ["p1", "p2"];
          libraries.noteLinksChanged(registry, env);
          expect(yield* usedBy(registry, libraries)).toEqual(["p1", "p2"]);
          expect(reads.list).toBeGreaterThan(before.list);
        }),
      ),
  );

  it.effect("should show the right Used by after unlinking the last project", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, libraries, linked } = yield* harness([]);
        linked.projects = [];
        libraries.noteLinksChanged(registry, env);
        expect(yield* usedBy(registry, libraries)).toEqual([]);
      }),
    ),
  );

  it.effect("reads a library again when it is shown after a link changed while hidden", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { registry, libraries, linked } = yield* harness([]);
        const other = libraries.get({ environmentId: env, input: { id: "brand" } });
        const unmount = registry.mount(other);
        yield* AtomRegistry.getResult(registry, other, { suspendOnWaiting: true }).pipe(
          Effect.orDie,
        );
        unmount();
        linked.projects = ["p2"];
        libraries.noteLinksChanged(registry, env);
        registry.mount(other);
        const shown = yield* AtomRegistry.getResult(registry, other, { suspendOnWaiting: true });
        expect(shown.linkedProjects).toEqual(["p2"]);
      }),
    ),
  );
});

type Libraries = Effect.Success<ReturnType<typeof harness>>["libraries"];
