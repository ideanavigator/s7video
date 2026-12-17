// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("078_ProjectionProjectsColour", (it) => {
  it.effect("gives existing projects the palette slots in creation order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 77 });
      // Ten live projects, created out of id order, and one deleted between them.
      const projects = Array.from({ length: 10 }, (_, index) => ({
        id: `project-${String.fromCharCode(106 - index)}`,
        createdAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
        deletedAt: null as string | null,
      }));
      projects.push({
        id: "project-deleted",
        createdAt: "2026-09-03T12:00:00.000Z",
        deletedAt: "2026-09-04T00:00:00.000Z",
      });
      for (const project of projects) {
        yield* sql`
          INSERT INTO projection_projects (
            project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at
          ) VALUES (
            ${project.id}, ${project.id}, ${`/tmp/${project.id}`}, '[]',
            ${project.createdAt}, ${project.createdAt}, ${project.deletedAt}
          )
        `;
      }

      yield* runMigrations({ toMigrationInclusive: 78 });
      const rows = yield* sql<{ readonly projectId: string; readonly colour: number | null }>`
        SELECT project_id AS "projectId", colour FROM projection_projects ORDER BY created_at
      `;
      assert.deepStrictEqual(
        rows.map((row) => [row.projectId, row.colour]),
        [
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
        ],
      );
    }),
  );
});
