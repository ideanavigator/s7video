// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// s7video's own migrations (ADR-010): their own table and ids from 1, run after T3 Code's list on
// every start, so upstream merges take T3's migrations unchanged. Add one as
// `s7videoMigrations/NNN_Name.ts` and an entry below; guard changes to T3's tables (they may
// already hold the change, and T3's later migrations always run first).
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";

import Migration0001 from "./s7videoMigrations/001_ProjectionProjectsColour.ts";

const S7VIDEO_MIGRATIONS_TABLE = "s7video_sql_migrations";

const entries = [[1, "ProjectionProjectsColour", Migration0001]] as const;

const run = Migrator.make({});

export const runS7videoMigrations = Effect.fn("runS7videoMigrations")(function* () {
  const executed = yield* run({
    table: S7VIDEO_MIGRATIONS_TABLE,
    loader: Migrator.fromRecord(
      Object.fromEntries(entries.map(([id, name, migration]) => [`${id}_${name}`, migration])),
    ),
  });
  if (executed.length > 0) {
    yield* Effect.log("s7video migrations ran successfully").pipe(
      Effect.annotateLogs({ migrations: executed.map(([id, name]) => `${id}_${name}`) }),
    );
  }
  return executed;
});
