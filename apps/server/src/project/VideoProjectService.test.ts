// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Builds project folders and a fake engine's pictures on disk.
/**
 * S7V-149: the Projects page's summaries, posters, descriptions and New video project. The engine
 * is faked; the `project-poster-frame` golden covers the picture itself.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  type EditOp,
  type EditFrameResult,
  ProjectId,
  type VideoProjectSummary,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EditProjectLayout from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as EditFrameService from "../export/EditFrameService.ts";
import * as LibraryService from "../library/LibraryService.ts";
import * as MediaLibraryService from "../media/MediaLibraryService.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";
import * as VideoProjectService from "./VideoProjectService.ts";

interface Engine {
  readonly frames: Array<{ readonly timelineFrame: number; readonly maxSide: number }>;
}

/** The 500 ms budget is checked only with `S7V_PROJECTS_BENCH=1`, so runner load cannot fail it. */
const BENCH = process.env.S7V_PROJECTS_BENCH === "1";

/** A PNG header, then which render wrote it. */
const png = (note: string) => {
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "latin1");
  header.writeUInt32BE(270, 16);
  header.writeUInt32BE(480, 20);
  return Buffer.concat([header, Buffer.from(note)]);
};

const fakeEngine = (engine: Engine) =>
  Layer.mock(EngineService.EngineService)({
    call: (method, params, success) =>
      Effect.gen(function* () {
        expect(method).toBe("edit.frame");
        const input = params as unknown as {
          readonly outputPath: string;
          readonly timelineFrame: number;
          readonly maxSide: number;
        };
        engine.frames.push({ timelineFrame: input.timelineFrame, maxSide: input.maxSide });
        NodeFS.mkdirSync(NodePath.dirname(input.outputPath), { recursive: true });
        NodeFS.writeFileSync(input.outputPath, png(`render ${engine.frames.length}`));
        return yield* Schema.decodeEffect(success)({
          path: input.outputPath,
          timelineFrame: input.timelineFrame,
          width: 270,
          height: 480,
        } satisfies EditFrameResult).pipe(Effect.orDie);
      }),
  });

const layerFor = (base: string, engine: Engine) =>
  VideoProjectService.layer.pipe(
    Layer.provideMerge(LibraryService.layer),
    Layer.provideMerge(EditFrameService.layer),
    Layer.provideMerge(Layer.mock(MediaLibraryService.MediaLibraryService)({})),
    Layer.provideMerge(fakeEngine(engine)),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(layerEditTest(base)),
  );

const withProjects = <A, E>(
  body: (input: {
    readonly base: string;
    readonly engine: Engine;
  }) => Effect.Effect<
    A,
    E,
    | VideoProjectService.VideoProjectService
    | LibraryService.LibraryService
    | ManagedProjectFolders.ManagedProjectFolders
    | EditDocumentService.EditDocumentService
    | EditProjectLayout.EditProjectLayout
    | ProjectService.ProjectService
  >,
) =>
  Effect.suspend(() => {
    const base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-projects-")),
    );
    const engine: Engine = { frames: [] };
    return body({ base, engine }).pipe(
      Effect.provide(layerFor(base, engine)),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(base, { recursive: true, force: true }))),
      Effect.provide(NodeServices.layer),
    );
  });

const clip = {
  id: "cam",
  kind: "video",
  path: "assets/cam.mp4",
  fingerprint: { sha256: "a".repeat(64), size: 10 },
  probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
} as const;

/** 60 frames, then 90 more after a gap: 150 frames at 30 fps is 5 s. */
const twoClips: ReadonlyArray<EditOp> = [
  { _tag: "putMedia", media: clip },
  {
    _tag: "addTrack",
    track: {
      kind: "video",
      id: "V1",
      items: [
        { id: "v1", media: "cam", start: 0, duration: 60, in: 0 },
        { id: "v2", media: "cam", start: 60, duration: 90, in: 300 },
      ],
    },
  },
];

const applyAs = (projectId: ProjectId, ops: ReadonlyArray<EditOp>, reply: string) =>
  Effect.gen(function* () {
    const edits = yield* EditDocumentService.EditDocumentService;
    const snapshot = yield* edits.read(projectId);
    return yield* edits.apply(projectId, ops, {
      origin: "agent",
      baseRevision: snapshot.revision,
      summary: `Change ${reply}`,
    });
  });

const writeComments = (root: string, states: ReadonlyArray<string>) => {
  NodeFS.mkdirSync(NodePath.join(root, ".s7comments"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(root, ".s7comments", "comments.json"),
    JSON.stringify({
      format: "s7comments",
      version: 1,
      revision: states.length,
      comments: states.map((state, index) => ({ id: `c${index}`, state })),
    }),
  );
};

const newProject = (name: string) =>
  Effect.gen(function* () {
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    return yield* folders.createNamedProject({ name });
  });

const summaryOf = (projectId: ProjectId) =>
  Effect.gen(function* () {
    const service = yield* VideoProjectService.VideoProjectService;
    const all = yield* service.summaries;
    return all.find((summary) => summary.projectId === projectId);
  });

describe("VideoProjectService", () => {
  it.live("project summaries should report version, unseen comments, length and library", () =>
    withProjects(() =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const projects = yield* ProjectService.ProjectService;
        const film = yield* newProject("Spring launch film");
        yield* applyAs(film.projectId, twoClips, "one");
        yield* applyAs(
          film.projectId,
          [{ _tag: "setTrackProps", trackId: "V1", props: { muted: true } }],
          "two",
        );
        writeComments(film.workspaceRoot, ["open", "open", "sent", "resolved", "dismissed"]);
        const acme = yield* libraries.create({ name: "Acme Studio" });
        yield* libraries.linkProject({ projectId: film.projectId, libraryId: acme.id });

        const empty = yield* newProject("Empty");
        // A code project (no project.json of ours) and an archived video project are left out.
        const code = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-code-"));
        const codeProject = yield* projects.create({
          commandId: CommandId.make("cmd-code-project"),
          projectId: ProjectId.make("code-project"),
          title: "Code",
          workspaceRoot: code,
        });
        const archived = yield* newProject("Old");
        yield* projects.update({
          commandId: CommandId.make("cmd-archive-old"),
          projectId: archived.projectId,
          archived: true,
        });

        const service = yield* VideoProjectService.VideoProjectService;
        const all = yield* service.summaries;
        NodeFS.rmSync(code, { recursive: true, force: true });
        expect(all.map((summary) => summary.projectId).toSorted()).toEqual(
          [film.projectId, empty.projectId].toSorted(),
        );
        expect(all.some((summary) => summary.projectId === codeProject.id)).toBe(false);
        const filmSummary = all.find((summary) => summary.projectId === film.projectId);
        expect(filmSummary).toMatchObject({
          durationMs: 5000,
          hasPicture: true,
          versionCount: 2,
          currentVersion: 2,
          openComments: 3,
          libraryId: acme.id,
        } satisfies Partial<VideoProjectSummary>);
        expect(all.find((summary) => summary.projectId === empty.projectId)).toEqual({
          projectId: empty.projectId,
          durationMs: 0,
          hasPicture: false,
          versionCount: 0,
          openComments: 0,
          libraryId: null,
        } satisfies VideoProjectSummary);
      }),
    ),
  );

  it.live("should handle 50 projects within 500 ms", () =>
    withProjects(({ base, engine }) =>
      Effect.gen(function* () {
        const layout = yield* EditProjectLayout.EditProjectLayout;
        const projects = yield* ProjectService.ProjectService;
        // Folders made directly: 50 git repositories would only time the set-up.
        for (let index = 0; index < 50; index++) {
          const root = NodePath.join(base, "projects", `project-${index}`);
          NodeFS.mkdirSync(root, { recursive: true });
          yield* layout.ensure(root);
          const projectId = ProjectId.make(`project-${index}`);
          yield* projects.create({
            commandId: CommandId.make(`cmd-${index}`),
            projectId,
            title: `Project ${index}`,
            workspaceRoot: root,
          });
          yield* applyAs(projectId, twoClips, `${index}`);
          writeComments(root, ["open", "resolved"]);
        }
        const service = yield* VideoProjectService.VideoProjectService;
        // Warm the project lookups once, as the open app has them.
        yield* service.summaries;
        // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- Timed only behind S7V_PROJECTS_BENCH.
        const started = performance.now();
        const all = yield* service.summaries;
        // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- Timed only behind S7V_PROJECTS_BENCH.
        const elapsed = performance.now() - started;
        expect(all).toHaveLength(50);
        expect(all.every((summary) => summary.openComments === 1)).toBe(true);
        // Summaries read files only; pictures are drawn per card, later, by `poster`.
        expect(engine.frames).toEqual([]);
        if (BENCH) expect(elapsed).toBeLessThan(500);
      }),
    ),
  );

  it.live("should show the colour fill when a poster is missing", () =>
    withProjects(({ engine }) =>
      Effect.gen(function* () {
        const service = yield* VideoProjectService.VideoProjectService;
        const empty = yield* newProject("Nothing yet");
        expect(yield* service.poster(empty.projectId)).toEqual({ url: null });
        expect(engine.frames).toEqual([]);
      }),
    ),
  );

  it.live("draws a poster once per change, about one second in, at 480 px", () =>
    withProjects(({ engine }) =>
      Effect.gen(function* () {
        const service = yield* VideoProjectService.VideoProjectService;
        const film = yield* newProject("Poster");
        yield* applyAs(film.projectId, twoClips, "one");
        const first = yield* service.poster(film.projectId);
        expect(first.url).toMatch(/^\/api\/assets\/[^/]+\/[0-9a-f]{32}\.png$/u);
        expect(engine.frames).toEqual([{ timelineFrame: 30, maxSide: 480 }]);
        const again = yield* service.poster(film.projectId);
        expect(again.url?.split("/").at(-1)).toBe(first.url?.split("/").at(-1));
        expect(engine.frames).toHaveLength(1);
        // A change under the poster frame draws a new one.
        yield* applyAs(
          film.projectId,
          [{ _tag: "deleteItem", itemIds: ["v1"], ripple: true }],
          "two",
        );
        const changed = yield* service.poster(film.projectId);
        expect(changed.url?.split("/").at(-1)).not.toBe(first.url?.split("/").at(-1));
        expect(engine.frames.length).toBeGreaterThan(1);
      }),
    ),
  );

  it.live("should make the projects folder before any project is made", () =>
    withProjects(() =>
      Effect.gen(function* () {
        yield* VideoProjectService.VideoProjectService;
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        expect(NodeFS.statSync(folders.namedProjectsRoot).isDirectory()).toBe(true);
      }),
    ),
  );

  it.live("creates a video project linked to the chosen library, or to none", () =>
    withProjects(() =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const service = yield* VideoProjectService.VideoProjectService;
        const acme = yield* libraries.create({ name: "Acme Studio" });
        const linked = yield* service.create({ name: "Summer promo", libraryId: acme.id });
        expect(linked.libraryId).toBe(acme.id);
        expect((yield* libraries.projectLink(linked.projectId)).libraryId).toBe(acme.id);
        expect((yield* summaryOf(linked.projectId))?.libraryId).toBe(acme.id);

        const unlinked = yield* service.create({ name: "No brand" });
        expect(unlinked.libraryId).toBeNull();
        expect((yield* summaryOf(unlinked.projectId))?.libraryId).toBeNull();
      }),
    ),
  );

  it.live("should keep the project when its library can't be linked", () =>
    withProjects(() =>
      Effect.gen(function* () {
        const service = yield* VideoProjectService.VideoProjectService;
        const created = yield* service.create({ name: "Gone library", libraryId: "gone-1a2b3c" });
        expect(created.libraryId).toBeNull();
        expect(yield* summaryOf(created.projectId)).toMatchObject({ libraryId: null });
      }),
    ),
  );

  it.live("keeps the description through edits and undo", () =>
    withProjects(() =>
      Effect.gen(function* () {
        const service = yield* VideoProjectService.VideoProjectService;
        const edits = yield* EditDocumentService.EditDocumentService;
        const libraries = yield* LibraryService.LibraryService;
        const film = yield* newProject("Described");
        const acme = yield* libraries.create({ name: "Acme Studio" });
        yield* libraries.linkProject({ projectId: film.projectId, libraryId: acme.id });
        const saved = yield* service.setDescription(
          film.projectId,
          "  Brand film for the spring launch  ",
        );
        expect(saved.description).toBe("Brand film for the spring launch");
        yield* applyAs(film.projectId, twoClips, "one");
        yield* edits.undo(film.projectId);
        const summary = yield* summaryOf(film.projectId);
        expect(summary).toMatchObject({
          description: "Brand film for the spring launch",
          libraryId: acme.id,
        });
        const text = NodeFS.readFileSync(
          NodePath.join(film.workspaceRoot, EditProjectLayout.PROJECT_FILE),
          "utf8",
        );
        expect(JSON.parse(text)).toMatchObject({
          format: "edit-project",
          libraryIds: [acme.id],
          description: "Brand film for the spring launch",
        });
        // Cleared: the key goes from project.json.
        yield* service.setDescription(film.projectId, "");
        expect((yield* summaryOf(film.projectId))?.description).toBeUndefined();
      }),
    ),
  );

  it.live("refuses a project that no longer exists", () =>
    withProjects(() =>
      Effect.gen(function* () {
        const service = yield* VideoProjectService.VideoProjectService;
        const error = yield* service.poster(ProjectId.make("missing")).pipe(Effect.flip);
        expect(error.reason).toBe("not-found");
      }),
    ),
  );
});
