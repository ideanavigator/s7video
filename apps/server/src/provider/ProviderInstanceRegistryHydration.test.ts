import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { DeepPartial } from "@t3tools/shared/Struct";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vite-plus/test";

import { SCENARIOS } from "../../scripts/dev-replay-agent.ts";

import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  DEV_REPLAY_DEFAULT_MODEL,
  DEV_REPLAY_INSTANCE_ID,
  deriveProviderInstanceConfigMap,
  seedDevReplayInstance,
} from "./ProviderInstanceRegistryHydration.ts";

const projectId = ProjectId.make("project-a");
const instanceId = ProviderInstanceId.make("codex_work");

function settingsWith(overrides: Partial<ServerSettings>): ServerSettings {
  return { ...DEFAULT_SERVER_SETTINGS, ...overrides };
}

describe("deriveProviderInstanceConfigMap", () => {
  it("turns a machine-disabled instance on when a project enables it", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: false },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toEqual({ driver: ProviderDriverKind.make("codex"), enabled: true });
  });

  it("clears a nested config.enabled:false flag when a project enables the instance", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: {
          driver: ProviderDriverKind.make("codex"),
          config: { enabled: false },
        },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toEqual({
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      config: { enabled: true },
    });
  });

  it("does not revive an instance a project override references but settings no longer configure", () => {
    const settings = settingsWith({
      providerInstances: {},
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toBeUndefined();
  });

  it("ignores a project override that disables an instance, leaving the machine's config in charge", () => {
    const settings = settingsWith({
      providerInstances: {
        [instanceId]: { driver: ProviderDriverKind.make("codex"), enabled: true },
      },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    });

    const merged = deriveProviderInstanceConfigMap(settings);

    expect(merged[instanceId]).toBe(settings.providerInstances[instanceId]);
  });
});

describe("seedDevReplayInstance", () => {
  const dev = new URL("http://localhost:5733");
  const myReplay = {
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "My replay",
    enabled: false,
    config: { source: "local", commandPath: "/old/node" },
  };
  const replayDefault = { instanceId: DEV_REPLAY_INSTANCE_ID, model: DEV_REPLAY_DEFAULT_MODEL };

  /** Seeds a home holding `home` twice, as two server starts would, and reads what it holds. */
  const seed = (devUrl: URL | undefined, home: DeepPartial<ServerSettings>) =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const start = seedDevReplayInstance().pipe(
        Effect.provideService(ServerConfig.ServerConfig, { ...config, devUrl }),
      );
      yield* start;
      yield* start;
      const settings = yield* (yield* ServerSettingsService).getSettings;
      return {
        instance: settings.providerInstances[DEV_REPLAY_INSTANCE_ID],
        defaultModelSelection: settings.defaultModelSelection,
      };
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-dev-replay-seed-" }),
          ServerSettingsService.layerTest(home),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    );

  it("defaults to a scenario the replay agent plays", () => {
    expect(SCENARIOS[0].id).toBe(DEV_REPLAY_DEFAULT_MODEL);
  });

  effectIt.effect("should not seed Replay in a packaged start", () =>
    Effect.gen(function* () {
      expect(yield* seed(undefined, {})).toEqual({
        instance: undefined,
        defaultModelSelection: null,
      });
      const kept = yield* seed(undefined, {
        providerInstances: { [DEV_REPLAY_INSTANCE_ID]: myReplay },
      });
      expect(kept.instance?.config).toEqual({ source: "local", commandPath: "/old/node" });
    }),
  );

  effectIt.effect("should make Replay the default in a fresh dev home", () =>
    seed(dev, {}).pipe(
      Effect.map(({ instance, defaultModelSelection }) => {
        expect(instance?.displayName).toBe("Replay (dev)");
        expect(defaultModelSelection).toEqual(replayDefault);
      }),
    ),
  );

  effectIt.effect("makes Replay the default in an older dev home already holding it", () =>
    Effect.gen(function* () {
      const fresh = yield* seed(dev, {});
      const older = yield* seed(dev, {
        providerInstances: { [DEV_REPLAY_INSTANCE_ID]: fresh.instance },
      });
      expect(older.defaultModelSelection).toEqual(replayDefault);
    }),
  );

  effectIt.effect("should keep a dev home's own default model", () =>
    seed(dev, { defaultModelSelection: { instanceId, model: "gpt-5.5" } }).pipe(
      Effect.map(({ instance, defaultModelSelection }) => {
        expect(instance?.displayName).toBe("Replay (dev)");
        expect(defaultModelSelection).toEqual({ instanceId, model: "gpt-5.5" });
      }),
    ),
  );

  effectIt.effect("points a dev server at the replay agent and keeps user edits", () =>
    seed(dev, { providerInstances: { [DEV_REPLAY_INSTANCE_ID]: myReplay } }).pipe(
      Effect.map(({ instance, defaultModelSelection }) => {
        expect(instance?.displayName).toBe("My replay");
        expect(instance?.enabled).toBe(false);
        expect(instance?.config).toMatchObject({
          source: "local",
          commandArgs: [expect.stringMatching(/scripts[/\\]dev-replay-agent\.ts$/)],
        });
        // Turned off, so it is no default either.
        expect(defaultModelSelection).toBeNull();
      }),
    ),
  );
});
