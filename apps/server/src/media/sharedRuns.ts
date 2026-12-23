// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

/**
 * Runs keyed work once at a time: a second caller for the same key waits for the first and gets
 * its result (a chat attachment the assistant imports as it lands, S7V-105). Checking and
 * claiming are one synchronous step, and the claim is always released. A waiter whose shared run
 * failed or stopped runs its own, and stays interruptible while it waits or runs.
 */
export const makeSharedRuns = <A, E>(otherStopped: () => E) => {
  const inFlight = new Map<string, Deferred.Deferred<A, E>>();
  const run = (key: string, work: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        const running = inFlight.get(key);
        if (running !== undefined) {
          return restore(Deferred.await(running).pipe(Effect.catch(() => run(key, work))));
        }
        const mine = Deferred.makeUnsafe<A, E>();
        inFlight.set(key, mine);
        return restore(work).pipe(
          Effect.onExit((exit) => {
            if (inFlight.get(key) === mine) inFlight.delete(key);
            return Exit.isSuccess(exit)
              ? Deferred.succeed(mine, exit.value)
              : Deferred.fail(mine, otherStopped());
          }),
        );
      }),
    );
  return run;
};
