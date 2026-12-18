// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

import { makeSharedRuns } from "./sharedRuns.ts";

describe("makeSharedRuns", () => {
  it.effect("a second caller for the same key gets the first one's result", () =>
    Effect.gen(function* () {
      const run = makeSharedRuns<string, string>(() => "stopped");
      const started = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      let runs = 0;
      const work = Effect.sync(() => (runs += 1)).pipe(
        Effect.andThen(Deferred.succeed(started, undefined)),
        Effect.andThen(Deferred.await(gate)),
        Effect.as("media-1"),
      );
      const first = yield* run("clip", work).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      const second = yield* run("clip", work).pipe(Effect.forkChild);
      // Lets the second caller reach the running one before it ends.
      yield* Effect.yieldNow;
      yield* Deferred.succeed(gate, undefined);
      assert.equal(yield* Fiber.join(first), "media-1");
      assert.equal(yield* Fiber.join(second), "media-1");
      assert.equal(runs, 1);
    }),
  );

  it.effect("a waiter whose shared run stopped runs its own, and can still be interrupted", () =>
    Effect.gen(function* () {
      const run = makeSharedRuns<string, string>(() => "stopped");
      const firstStarted = yield* Deferred.make<void>();
      const ownStarted = yield* Deferred.make<void>();
      const first = yield* run(
        "clip",
        Deferred.succeed(firstStarted, undefined).pipe(Effect.andThen(Effect.never)),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(firstStarted);
      const waiter = yield* run(
        "clip",
        Deferred.succeed(ownStarted, undefined).pipe(Effect.andThen(Effect.never)),
      ).pipe(Effect.forkChild);
      // Lets the waiter reach the shared run before that run stops.
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(first);
      yield* Deferred.await(ownStarted);
      // Before the fix this waited for the waiter's own run, which never ends.
      yield* Fiber.interrupt(waiter);
      assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(waiter)));
      // The key is free again.
      assert.equal(yield* run("clip", Effect.succeed("media-2")), "media-2");
    }),
  );
});
