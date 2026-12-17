// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// S7V-148: each project's colour, a 1-based slot in the theme's 8-colour palette. Existing projects
// take the slots in creation order, so the first eight never share one; null for deleted projects.
// A development build shipped this column as T3 migration 78, so a database may already have it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(projection_projects)`;
  if (columns.some((column) => column.name === "colour")) return;
  yield* sql`ALTER TABLE projection_projects ADD COLUMN colour INTEGER`;
  yield* sql`
    UPDATE projection_projects
    SET colour = (
      SELECT ((ordered.position - 1) % 8) + 1
      FROM (
        SELECT
          project_id,
          ROW_NUMBER() OVER (ORDER BY created_at ASC, project_id ASC) AS position
        FROM projection_projects
        WHERE deleted_at IS NULL
      ) AS ordered
      WHERE ordered.project_id = projection_projects.project_id
    )
    WHERE deleted_at IS NULL
  `;
});
