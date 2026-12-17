import { assert, it } from "@effect/vitest";
import { EventId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectStore from "./ProjectStore.ts";

it.layer(ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))(
  "ProjectStoreV2",
  (it) => {
    it.effect("stores a model selection without options as JSON without an options key", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const sql = yield* SqlClient.SqlClient;
        const projectId = ProjectId.make("project-null-options");
        const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
        yield* projects.apply({
          sequence: 1,
          eventId: EventId.make("event-null-options"),
          aggregateKind: "project",
          aggregateId: projectId,
          occurredAt: "2026-03-24T00:00:00.000Z",
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.created",
          payload: {
            projectId,
            title: "Null options project",
            workspaceRoot: "/tmp/project-null-options",
            defaultModelSelection: modelSelection,
            scripts: [],
            createdAt: "2026-03-24T00:00:00.000Z",
            updatedAt: "2026-03-24T00:00:00.000Z",
          },
        });

        const rows = yield* sql<{ readonly defaultModelSelection: string | null }>`
          SELECT default_model_selection_json AS "defaultModelSelection"
          FROM projection_projects
          WHERE project_id = ${projectId}
        `;
        assert.strictEqual(rows[0]?.defaultModelSelection, JSON.stringify(modelSelection));
        assert.deepStrictEqual(
          Option.getOrNull(yield* projects.get(projectId))?.defaultModelSelection,
          modelSelection,
        );
      }),
    );

    it.effect("keeps pin and archive times across later updates", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const projectId = ProjectId.make("project-organized");
        const at = "2026-03-24T00:00:00.000Z";
        const event = { aggregateKind: "project", aggregateId: projectId, occurredAt: at } as const;
        const meta = { commandId: null, causationEventId: null, correlationId: null, metadata: {} };
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 1,
          eventId: EventId.make("event-organized-created"),
          type: "project.created",
          payload: {
            projectId,
            title: "Organized",
            workspaceRoot: "/tmp/project-organized",
            defaultModelSelection: null,
            scripts: [],
            createdAt: at,
            updatedAt: at,
          },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 2,
          eventId: EventId.make("event-organized-pinned"),
          type: "project.meta-updated",
          payload: { projectId, pinnedAt: at, archivedAt: at, updatedAt: at },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 3,
          eventId: EventId.make("event-organized-renamed"),
          type: "project.meta-updated",
          payload: { projectId, title: "Renamed", updatedAt: at },
        });
        const project = Option.getOrNull(yield* projects.get(projectId));
        assert.strictEqual(project?.pinnedAt, at);
        assert.strictEqual(project?.archivedAt, at);
      }),
    );
  },
);

it.layer(ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))(
  "ProjectStoreV2 colours",
  (it) => {
    it.effect("gives each new project the least-used colour and keeps it", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const at = "2026-03-24T00:00:00.000Z";
        let sequence = 0;
        const meta = { commandId: null, causationEventId: null, correlationId: null, metadata: {} };
        const base = (id: ProjectId) => {
          sequence += 1;
          return {
            ...meta,
            aggregateKind: "project",
            aggregateId: id,
            occurredAt: at,
            sequence,
            eventId: EventId.make(`event-colour-${sequence}`),
          } as const;
        };
        const create = (name: string) => {
          const projectId = ProjectId.make(`project-${name}`);
          return projects
            .apply({
              ...base(projectId),
              type: "project.created",
              payload: {
                projectId,
                title: name,
                workspaceRoot: `/tmp/project-${name}`,
                defaultModelSelection: null,
                scripts: [],
                createdAt: at,
                updatedAt: at,
              },
            })
            .pipe(Effect.as(projectId));
        };
        const colourOf = (projectId: ProjectId) =>
          projects.getShell(projectId).pipe(Effect.map((shell) => Option.getOrNull(shell)?.colour));

        const [a, b, c] = [yield* create("a"), yield* create("b"), yield* create("c")];
        assert.deepStrictEqual(
          [yield* colourOf(a), yield* colourOf(b), yield* colourOf(c)],
          [1, 2, 3],
        );

        // A deleted project frees its colour for the next one.
        yield* projects.apply({
          ...base(b),
          type: "project.deleted",
          payload: { projectId: b, deletedAt: at },
        });
        assert.strictEqual(yield* colourOf(yield* create("d")), 2);

        // Later updates keep it.
        yield* projects.apply({
          ...base(c),
          type: "project.meta-updated",
          payload: { projectId: c, title: "Renamed", pinnedAt: at, updatedAt: at },
        });
        assert.strictEqual(yield* colourOf(c), 3);
      }),
    );
  },
);
