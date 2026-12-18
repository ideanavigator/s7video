// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { migrationManifest, runMigrations } from "../Migrations.ts";
import { runS7videoMigrations } from "../s7videoMigrations.ts";

const layer = () => it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

const insertProject = (id: string, createdAt: string, deletedAt: string | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO projection_projects (
        project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
      ) VALUES (${id}, ${id}, ${`/tmp/${id}`}, '[]', ${createdAt}, ${createdAt}, ${deletedAt})
    `;
  });

const colours = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly projectId: string; readonly colour: number | null }>`
    SELECT project_id AS "projectId", colour FROM projection_projects ORDER BY created_at
  `;
  return rows.map((row) => [row.projectId, row.colour] as const);
});

const recorded = (table: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly id: number; readonly name: string }>`
      SELECT migration_id AS id, name FROM ${sql(table)} ORDER BY migration_id
    `;
    return rows.map((row) => [row.id, row.name] as const);
  });

layer()("s7video migration 1: a fresh database", (it) => {
  it.effect("runs after T3 Code's list, in its own table", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      assert.deepStrictEqual(yield* runS7videoMigrations(), [[1, "ProjectionProjectsColour"]]);
      yield* insertProject("project-a", "2026-09-01T00:00:00.000Z");
      assert.deepStrictEqual(yield* colours, [["project-a", null]]);
      assert.deepStrictEqual(yield* recorded("s7video_sql_migrations"), [
        [1, "ProjectionProjectsColour"],
      ]);
      // T3 Code's history is exactly its own list, so its recorded-id checks are unaffected.
      assert.deepStrictEqual(yield* recorded("effect_sql_migrations"), [...migrationManifest]);
      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* runS7videoMigrations(), []);
    }),
  );
});

layer()("s7video migration 1: a database at T3 Code's latest", (it) => {
  it.effect("gives existing projects the palette slots in creation order", () =>
    Effect.gen(function* () {
      yield* runMigrations();
      // Ten live projects, created out of id order, and one deleted between them.
      for (let index = 0; index < 10; index += 1) {
        yield* insertProject(
          `project-${String.fromCharCode(106 - index)}`,
          `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
        );
      }
      yield* insertProject(
        "project-deleted",
        "2026-09-03T12:00:00.000Z",
        "2026-09-04T00:00:00.000Z",
      );

      yield* runS7videoMigrations();
      assert.deepStrictEqual(yield* colours, [
        ["project-j", 1],
        ["project-i", 2],
        ["project-h", 3],
        ["project-deleted", null],
        ["project-g", 4],
        ["project-f", 5],
        ["project-e", 6],
        ["project-d", 7],
        ["project-c", 8],
        ["project-b", 1],
        ["project-a", 2],
      ]);
    }),
  );
});

layer()("s7video migration 1: a database that already has the column", (it) => {
  it.effect("keeps the stored colours and starts a database that recorded T3 id 78", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      // A development build added the column as T3 migration 78.
      yield* sql`ALTER TABLE projection_projects ADD COLUMN colour INTEGER`;
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (78, 'ProjectionProjectsColour')
      `;
      yield* insertProject("project-a", "2026-09-01T00:00:00.000Z");
      yield* insertProject("project-b", "2026-09-02T00:00:00.000Z");
      yield* sql`UPDATE projection_projects SET colour = 5 WHERE project_id = 'project-a'`;

      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* runS7videoMigrations(), [[1, "ProjectionProjectsColour"]]);
      assert.deepStrictEqual(yield* colours, [
        ["project-a", 5],
        ["project-b", null],
      ]);
    }),
  );
});
