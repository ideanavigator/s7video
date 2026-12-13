// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-084 AC-3: comments are reported as sent only once a provider accepted their message. The
 * real orchestrator runs a scripted provider here; the comment store is `SentCommentsReactor`'s
 * part and has its own test.
 */
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type OrchestrationMessageContext,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { runsTheProviderTook } from "./AgentComments.ts";
import * as SentComments from "./SentComments.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test-model" };
const projectId = ProjectId.make("project:sent-comments");

/** A message whose text tags one comment, as the chat box sends it. */
const withComment = (commentId: string, words: string) => {
  const contextId = toKindScopedComposerContextId("video-comment", commentId);
  const label = `0:12 ${words}`;
  const context: OrchestrationMessageContext = {
    version: 1,
    records: [
      {
        version: 1,
        kind: "video-comment",
        contextId,
        label,
        projectId,
        commentId,
        timecode: "0:12.4",
        timelineFrame: 372,
        fps: { num: 30, den: 1 },
        note: words,
        marks: [],
      },
    ],
  };
  return {
    text: `fix this ${formatComposerContextReference({ kind: "video-comment", contextId, label })}`,
    context,
  };
};

const scenario = (
  name: string,
  options: {
    readonly failStart?: boolean;
    /** Claude's order (S7V-124): the first turn is announced, then queuing its message fails. */
    readonly failAfterTurn?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const cwd = yield* checkpointWorkspace(name);
    /** Completed once the announced turn is recorded; the start fails after it. */
    const announced = yield* Deferred.make<void>();
    const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
    const started: ProviderAdapter.ProviderAdapterV2TurnInput[] = [];
    const steered: string[] = [];
    const capabilities = {
      ...CodexProviderCapabilitiesV2,
      turns: { ...CodexProviderCapabilitiesV2.turns, supportsActiveSteering: true },
    };
    const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(capabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          return {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready",
              cwd,
              model: modelSelection.model,
              capabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            ensureThread: ({ threadId }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${threadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: input.providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: { driver, nativeId: "native-thread", strength: "strong" },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              }),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            startTurn: (turn) =>
              Effect.gen(function* () {
                if (options.failStart === true) {
                  return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                    driver,
                    threadId: turn.threadId,
                    providerThreadId: turn.providerThread.id,
                    runId: turn.runId,
                    cause: "the provider refused the turn",
                  });
                }
                started.push(turn);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: {
                    id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                    providerThreadId: turn.providerThread.id,
                    nodeId: turn.rootNodeId,
                    runAttemptId: turn.attemptId,
                    nativeTurnRef: {
                      driver,
                      nativeId: `native:${turn.attemptId}`,
                      strength: "strong",
                    },
                    ordinal: turn.providerTurnOrdinal,
                    status: "running",
                    startedAt: now,
                    completedAt: null,
                  },
                });
                if (options.failAfterTurn === true && started.length === 1) {
                  yield* Deferred.await(announced);
                  return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                    driver,
                    threadId: turn.threadId,
                    providerThreadId: turn.providerThread.id,
                    runId: turn.runId,
                    cause: "the prompt queue was shut before the message went in",
                  });
                }
              }),
            steerTurn: (turn) => Effect.sync(() => void steered.push(turn.message.text)),
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    };
    const seen: Array<{ readonly messageId: string; readonly commentIds: ReadonlyArray<string> }> =
      [];
    /** What was reported since the last look. */
    const reported = Effect.sync(() => seen.splice(0));
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name },
      ProviderAdapterRegistry.layerSingle(adapter),
      { runEffectWorker: false },
      // The same wiring as `server.ts`: the orchestration finds the service in its surroundings.
    ).pipe(
      Layer.provideMerge(
        Layer.succeed(SentComments.SentComments, {
          delivered: (message) =>
            Effect.sync(() => {
              seen.push({
                messageId: message.messageId,
                commentIds: SentComments.commentIdsOf(message),
              });
            }),
          take: Effect.never,
        }),
      ),
    );
    return { cwd, events, started, steered, layer, reported, announced };
  });

const threadId = ThreadId.make("thread:sent-comments");

const createThread = (cwd: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create"),
      threadId,
      projectId,
      title: "Review",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: cwd,
      createdBy: "user",
      creationSource: "web",
    });
  });

const send = (
  id: string,
  message: {
    readonly text: string;
    readonly context?: ReturnType<typeof withComment>["context"];
  },
  dispatchMode:
    | { readonly type: "start_immediately" }
    | { readonly type: "queue_after_active" }
    | { readonly type: "steer_active"; readonly targetRunId: never },
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${id}`),
      threadId,
      messageId: MessageId.make(`message:${id}`),
      ...message,
      attachments: [],
      dispatchMode,
      createdBy: "user",
      creationSource: "web",
    });
  });

/**
 * Starts watching for an event now; the returned effect waits for it. A wiring that never emits
 * it fails in 10 s of real time, naming the event, not at the runner's two-minute limit (S7V-125).
 */
const watch = (what: string, predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const fiber = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(predicate),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkScoped,
    );
    return Fiber.join(fiber).pipe(
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.die(`no ${what} event within 10 s`),
      }),
      TestClock.withLive,
    );
  });

it.effect(
  "reports a message's comments when its turn starts, not while it waits in the queue",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { cwd, events, started, layer, reported } = yield* scenario("sent-comments-queue");
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* createThread(cwd);
          const running = yield* watch(
            "running provider turn",
            (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
          );
          yield* send("first", withComment("c-first", "cut this"), { type: "start_immediately" });
          yield* worker.drain();
          yield* running;
          assert.deepEqual(yield* reported, [
            { messageId: "message:first", commentIds: ["c-first"] },
          ]);

          // Sent while the first turn runs: it waits, and its comment is not sent yet.
          yield* send("queued", withComment("c-queued", "too loud"), {
            type: "queue_after_active",
          });
          yield* worker.drain();
          assert.lengthOf(started, 1);
          assert.deepEqual(yield* reported, []);

          const first = started[0]!;
          const waiting = yield* watch(
            "waiting run",
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === first.runId &&
              event.payload.status === "waiting",
          );
          const turn = (yield* orchestrator.getThreadProjection(threadId)).providerTurns[0]!;
          yield* Queue.offer(events, {
            type: "provider_turn.updated",
            driver,
            providerTurn: { ...turn, status: "completed", completedAt: yield* DateTime.now },
          });
          yield* Queue.offer(events, {
            type: "turn.terminal",
            driver,
            providerThreadId: turn.providerThreadId,
            providerTurnId: turn.id,
            runOrdinal: first.runOrdinal,
            status: "completed",
            failure: null,
            threadDisposition: "reusable",
          });
          yield* waiting;
          yield* worker.drain();
          yield* orchestrator.resumeQueuedRuns;
          yield* worker.drain();
          assert.lengthOf(started, 2);
          assert.include(started[1]!.message.text, "comment: c-queued");
          assert.deepEqual(yield* reported, [
            { messageId: "message:queued", commentIds: ["c-queued"] },
          ]);
        }).pipe(Effect.provide(layer));
      }),
    ),
);

it.effect("reports a steered message's comments once the provider took it", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { cwd, started, steered, layer, reported } = yield* scenario("sent-comments-steer");
      yield* Effect.gen(function* () {
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createThread(cwd);
        const running = yield* watch(
          "running provider turn",
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        yield* send(
          "first",
          { text: "start", context: { version: 1, records: [] } },
          {
            type: "start_immediately",
          },
        );
        yield* worker.drain();
        yield* running;
        assert.deepEqual(yield* reported, []);

        yield* send("steer", withComment("c-steer", "and this"), {
          type: "steer_active",
          targetRunId: started[0]!.runId as never,
        });
        yield* worker.drain();
        assert.lengthOf(steered, 1);
        assert.include(steered[0]!, "comment: c-steer");
        assert.deepEqual(yield* reported, [
          { messageId: "message:steer", commentIds: ["c-steer"] },
        ]);
      }).pipe(Effect.provide(layer));
    }),
  ),
);

it.effect("reports nothing for a turn the provider refused to start", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { cwd, started, layer, reported } = yield* scenario("sent-comments-refused", {
        failStart: true,
      });
      yield* Effect.gen(function* () {
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createThread(cwd);
        const failed = yield* watch(
          "failed run",
          (event) => event.type === "run.updated" && event.payload.status === "failed",
        );
        yield* send("refused", withComment("c-refused", "cut this"), {
          type: "start_immediately",
        });
        yield* worker.drain();
        yield* failed;
        assert.lengthOf(started, 0);
        assert.deepEqual(yield* reported, []);
      }).pipe(Effect.provide(layer));
    }),
  ),
);

// S7V-124 (C7): the narrow Claude case the same-chat fallback used to count as delivered, and
// the creator's next send, whose start settles the abandoned turn `interrupted`.
it.effect("counts no delivery for a start that failed after its turn was announced", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { cwd, started, layer, reported, announced } = yield* scenario(
        "sent-comments-announced",
        { failAfterTurn: true },
      );
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* createThread(cwd);
        const running = yield* watch(
          "running provider turn",
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        const failed = yield* watch(
          "failed run",
          (event) => event.type === "run.updated" && event.payload.status === "failed",
        );
        yield* send("announced", withComment("c-announced", "cut this"), {
          type: "start_immediately",
        });
        const draining = yield* worker.drain().pipe(Effect.forkScoped);
        yield* running;
        yield* Deferred.succeed(announced, undefined);
        yield* Fiber.join(draining);
        yield* failed;
        yield* worker.drain();

        assert.lengthOf(started, 1);
        assert.deepEqual(yield* reported, []);
        const projection = yield* orchestrator.getThreadProjection(threadId);
        const run = projection.runs.find((entry) => entry.id === started[0]!.runId)!;
        assert.strictEqual(run.status, "failed");
        assert.isNotNull(run.startedAt);
        // The run has a provider turn, left as the start announced it.
        const attempt = projection.attempts.find((entry) => entry.runId === run.id)!;
        const turn = projection.providerTurns.find((entry) => entry.runAttemptId === attempt.id);
        assert.strictEqual(turn?.status, "running");
        assert.isFalse(runsTheProviderTook(projection).has(run.id));

        // A minute later the creator sends again; that start settles the turn the failure left.
        yield* TestClock.adjust("1 minute");
        yield* send("again", { text: "try again" }, { type: "start_immediately" });
        yield* worker.drain();
        assert.lengthOf(started, 2);
        const after = yield* orchestrator.getThreadProjection(threadId);
        const repaired = after.providerTurns.find((entry) => entry.id === turn!.id);
        assert.strictEqual(repaired?.status, "interrupted");
        const took = runsTheProviderTook(after);
        assert.isFalse(took.has(run.id));
        assert.isTrue(took.has(started[1]!.runId));
        assert.deepEqual(yield* reported, []);
      }).pipe(Effect.provide(layer));
    }),
  ),
);
