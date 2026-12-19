// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// S7V-147 AC-12: Try a sample clip on the empty Projects page makes a project from the clip the
// app ships, opens its first chat and brings the clip into Media through the normal import.
import { createMemoryHistory } from "@tanstack/react-router";
import {
  type LibraryId,
  type MediaImportInput,
  type OrchestrationV2Command,
  type VideoProjectSummary,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The chat route loads ChatView lazily; importing it keeps its first transform out of the test.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  emitShell,
  fakeProject,
  fakeThreadShell,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { WEBSITE, videoProjectRpc } from "../../../test/videoProjectFixtures";
import { SAMPLE_CLIP_CREDIT, SAMPLE_PROJECT_NAME } from "./sampleClip";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const SAMPLE_PATH = "/Applications/Editor.app/Contents/Resources/sample/sample-interview.mp4";
const SAMPLE_PROJECT = fakeProject("project-sample", SAMPLE_PROJECT_NAME, { colour: 2 });

it("empty Projects page should make a project from the sample clip", async () => {
  const state: { summaries: VideoProjectSummary[]; libraries: [] } = {
    summaries: [],
    libraries: [],
  };
  const created: Array<{ readonly name: string; readonly libraryId?: LibraryId | null }> = [];
  const imported: Array<{ readonly sourcePath: string; readonly mode: string }> = [];
  let sequence = 1_000;
  using _environment = installFakeEnvironment([], {
    projects: [WEBSITE],
    serverConfig: (config) => ({
      ...config,
      sampleClipPath: SAMPLE_PATH,
      environment: {
        ...config.environment,
        capabilities: { ...config.environment.capabilities, projectOrganization: true },
      },
    }),
    onDispatch: (command: OrchestrationV2Command) => {
      if (command.type !== "thread.create") return;
      void emitShell({
        kind: "thread.updated",
        sequence: ++sequence,
        location: "active",
        thread: {
          ...fakeThreadShell({
            id: command.threadId,
            title: command.title,
            projectId: command.projectId,
            runs: [],
            items: [],
          }),
          latestUserMessageAt: null,
          status: "idle",
        },
      });
    },
    rpc: videoProjectRpc(state, {
      [WS_METHODS.videoProjectCreate]: (input: {
        readonly name: string;
        readonly libraryId?: LibraryId | null;
      }) =>
        Effect.promise(async () => {
          created.push(input);
          state.summaries = [
            {
              projectId: SAMPLE_PROJECT.id,
              durationMs: 0,
              hasPicture: false,
              versionCount: 0,
              openComments: 0,
              libraryId: null,
            },
          ];
          await emitShell({
            kind: "project.updated",
            sequence: ++sequence,
            project: SAMPLE_PROJECT,
          });
          return { projectId: SAMPLE_PROJECT.id, libraryId: null };
        }),
      // A Mac short of space, where a plan would say to use footage where it is.
      [WS_METHODS.mediaImportPlan]: () =>
        Effect.succeed({ suggestedMode: "reference" as const, totalBytes: 1, freeBytes: 1_000 }),
      [WS_METHODS.mediaImport]: (input: MediaImportInput) => {
        imported.push({ sourcePath: input.sourcePath, mode: input.mode });
        return Effect.succeed({ mediaId: "media-sample" });
      },
    }),
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1440, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/projects"] }));
  await router.load();
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1440px;";
  await using _app = await render(<AppRoot router={router} />, { container, router: false });

  const main = page.getByRole("main");
  await expect.element(main.getByText(SAMPLE_CLIP_CREDIT, { exact: false })).toBeVisible();
  await main.getByRole("button", { name: "Try a sample clip" }).click();

  // Still a copy: the project never points into the app, which can move or update.
  await expect.poll(() => imported).toEqual([{ sourcePath: SAMPLE_PATH, mode: "copy" }]);
  expect(created).toEqual([expect.objectContaining({ name: SAMPLE_PROJECT_NAME })]);
  expect(created[0]?.libraryId ?? null).toBeNull();
  await expect
    .poll(() => router.state.location.pathname)
    .toMatch(new RegExp(`^/${ENVIRONMENT_ID}/`));
});
