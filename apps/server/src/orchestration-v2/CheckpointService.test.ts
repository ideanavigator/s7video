import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  NodeId,
  ProviderThreadId,
  RunId,
  ThreadId,
  type OrchestrationV2CheckpointScope,
  VcsProcessTimeoutError,
  VcsUnsupportedOperationError,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import { projectFileContents } from "../edit/EditProjectLayout.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

it.effect(
  "skips unsupported baseline and turn checkpoints without swallowing capture failures",
  () =>
    Effect.gen(function* () {
      const scope: OrchestrationV2CheckpointScope = {
        id: CheckpointScopeId.make("checkpoint-scope:capture-failure"),
        threadId: ThreadId.make("thread:capture-failure"),
        runId: RunId.make("run:capture-failure:1"),
        nodeId: NodeId.make("node:capture-failure:1"),
        parentScopeId: null,
        providerThreadId: ProviderThreadId.make("provider-thread:capture-failure"),
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/repo/ignored",
        createdAt: DateTime.makeUnsafe("2026-07-28T00:00:00.000Z"),
      };
      for (const captureError of [
        new VcsProcessTimeoutError({
          operation: "test.capture",
          command: "git",
          cwd: scope.cwd,
          timeoutMs: 30000,
        }),
        new VcsUnsupportedOperationError({
          operation: "test.capture",
          kind: "git",
          detail: "The workspace directory is ignored by its Git repository.",
        }),
      ]) {
        const layerTest = CheckpointService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              IdAllocator.layer,
              Layer.mock(CheckpointStore.CheckpointStore)({
                isGitRepository: () => Effect.succeed(true),
                hasCheckpointRef: () => Effect.succeed(false),
                captureCheckpoint: () => Effect.fail(captureError),
              }),
            ),
          ),
          Layer.provideMerge(NodeCrypto.layer),
        );
        yield* Effect.gen(function* () {
          const checkpoints = yield* CheckpointService.CheckpointServiceV2;
          const baseline = yield* Effect.result(
            checkpoints.captureBaseline({ scope, ordinalWithinScope: 0 }),
          );
          const checkpoint = yield* checkpoints.capture({
            scope,
            ordinalWithinScope: 1,
            runId: scope.runId!,
            nodeId: scope.nodeId!,
            appRunOrdinal: 1,
            capturedAt: scope.createdAt,
          });

          assert.deepEqual(
            { baseline: baseline._tag, turn: checkpoint.status, files: checkpoint.files },
            captureError._tag === "VcsUnsupportedOperationError"
              ? { baseline: "Success", turn: "missing", files: [] }
              : { baseline: "Failure", turn: "error", files: [] },
          );
          if (baseline._tag === "Failure") {
            assert.strictEqual(baseline.failure.cause, captureError);
          } else {
            const materialized = yield* checkpoints.materializeBaselineCheckpoint({
              scope,
              ordinalWithinScope: 0,
            });
            assert.strictEqual(materialized.status, "missing");
          }
        }).pipe(Effect.provide(layerTest));
      }
    }),
);

// s7video (S7V-150, S7V-149): going back to an earlier turn never brings back an old library link
// or description.
it.effect(
  "restoring a checkpoint keeps a video project's current library link and description",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-restore-link-" });
      yield* fileSystem.writeFileString(`${cwd}/edit.json`, "{}");
      yield* fileSystem.writeFileString(
        `${cwd}/project.json`,
        projectFileContents(7, {
          libraryIds: ["northwind-1a2b3c"],
          description: "Brand film for the spring launch",
        }),
      );
      const scope: OrchestrationV2CheckpointScope = {
        id: CheckpointScopeId.make("checkpoint-scope:restore-link"),
        threadId: ThreadId.make("thread:restore-link"),
        runId: RunId.make("run:restore-link:1"),
        nodeId: NodeId.make("node:restore-link:1"),
        parentScopeId: null,
        providerThreadId: ProviderThreadId.make("provider-thread:restore-link"),
        kind: "root_run",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd,
        createdAt: DateTime.makeUnsafe("2026-12-18T00:00:00.000Z"),
      };
      const layerTest = CheckpointService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            IdAllocator.layer,
            Layer.mock(CheckpointStore.CheckpointStore)({
              // The turn's saved project.json: an older revision, linked to another library.
              restoreCheckpoint: () =>
                fileSystem
                  .writeFileString(
                    `${cwd}/project.json`,
                    projectFileContents(3, {
                      libraryIds: ["acme-1a2b3c"],
                      description: "An older line",
                    }),
                  )
                  .pipe(Effect.as(true), Effect.orDie),
            }),
          ),
        ),
        Layer.provideMerge(NodeCrypto.layer),
      );
      yield* Effect.gen(function* () {
        const checkpoints = yield* CheckpointService.CheckpointServiceV2;
        yield* checkpoints.restore({
          scope,
          checkpoint: {
            id: CheckpointId.make("checkpoint:restore-link:1"),
            threadId: scope.threadId,
            scopeId: scope.id,
            runId: scope.runId,
            nodeId: scope.nodeId!,
            parentCheckpointId: null,
            ordinalWithinScope: 1,
            appRunOrdinal: 1,
            ref: CheckpointRef.make("refs/t3/checkpoints/restore-link/1"),
            status: "ready",
            files: [],
            capturedAt: scope.createdAt,
          },
        });
      }).pipe(Effect.provide(layerTest));
      assert.strictEqual(
        yield* fileSystem.readFileString(`${cwd}/project.json`),
        projectFileContents(3, {
          libraryIds: ["northwind-1a2b3c"],
          description: "Brand film for the spring launch",
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
