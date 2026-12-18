// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Builds fixture folders and font files on disk.
import { describe, expect, it } from "@effect/vitest";
import {
  type LibraryAddFilesEvent,
  type LibraryAddFilesResult,
  LibraryError,
  type MediaImportInput,
  type MediaProbeResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { layerEditTest } from "../edit/editHarness.testkit.ts";
import * as EditProjectLayout from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as MediaLibraryService from "../media/MediaLibraryService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import { decodeLibraryFile, libraryFileContents } from "./libraryFile.ts";
import * as LibraryService from "./LibraryService.ts";
import { fontFile } from "./fontFile.testkit.ts";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const INTER = NodePath.join(REPO, "packages/engine/assets/fonts/Inter-Bold.ttf");

/** A probe of an audio-only file `seconds` long, at 48 kHz. */
const audioProbe = (path: string, seconds: number): MediaProbeResult => ({
  path,
  container: "wav",
  sizeBytes: 1000,
  bitRate: null,
  durationFrames: null,
  video: null,
  audio: {
    index: 0,
    codec: "pcm_s16le",
    sampleRate: 48_000,
    channels: 2,
    channelLayout: "stereo",
    timeBase: { num: 1, den: 48_000 },
    firstPts: 0,
    durationSamples: seconds * 48_000,
  },
});

interface Harness {
  readonly base: string;
  readonly imports: Array<MediaImportInput & { readonly label?: string }>;
}

/** Audio length comes from the file's name: `<anything>-<seconds>s.wav`; others fail to probe. */
const layerFor = (harness: Harness) =>
  LibraryService.layer.pipe(
    Layer.provideMerge(
      Layer.mock(MediaLibraryService.MediaLibraryService)({
        import: (input) =>
          Effect.sync(() => {
            harness.imports.push(input);
            return { mediaId: `media-${harness.imports.length}` };
          }),
      }),
    ),
    Layer.provideMerge(
      Layer.mock(EngineService.EngineService)({
        probe: (input) => {
          const seconds = /-(\d+)s\.wav$/u.exec(input.path)?.[1];
          return seconds === undefined
            ? Effect.die("not audio")
            : Effect.succeed(audioProbe(input.path, Number(seconds)));
        },
      }),
    ),
    Layer.provideMerge(layerEditTest(harness.base)),
  );

const withLibraries = <A, E>(
  body: (
    harness: Harness,
  ) => Effect.Effect<
    A,
    E,
    | LibraryService.LibraryService
    | ManagedProjectFolders.ManagedProjectFolders
    | EditDocumentService.EditDocumentService
  >,
) =>
  Effect.suspend(() => {
    const base = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-lib-")),
    );
    const harness: Harness = { base, imports: [] };
    return body(harness).pipe(
      Effect.provide(layerFor(harness)),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(base, { recursive: true, force: true }))),
    );
  });

/** A folder with one file of each kind, plus a text file a library does not keep. */
const mixedFolder = (base: string, brand: string) => {
  const folder = NodePath.join(base, `${brand} drop`);
  NodeFS.mkdirSync(NodePath.join(folder, "fonts"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, `${brand}-logo.png`), `png ${brand}`);
  NodeFS.writeFileSync(
    NodePath.join(folder, "fonts", `${brand}-Sans.ttf`),
    fontFile(`${brand} Sans`, 400),
  );
  NodeFS.writeFileSync(
    NodePath.join(folder, "fonts", `${brand}-Display.otf`),
    fontFile(`${brand} Display`, 800),
  );
  NodeFS.writeFileSync(NodePath.join(folder, "lower-third.aep"), `aep ${brand}`);
  NodeFS.writeFileSync(NodePath.join(folder, `theme-30s.wav`), `music ${brand}`);
  NodeFS.writeFileSync(NodePath.join(folder, `whoosh-2s.wav`), `sound ${brand}`);
  NodeFS.writeFileSync(NodePath.join(folder, "notes.txt"), "not a brand file");
  NodeFS.writeFileSync(NodePath.join(folder, ".DS_Store"), "finder");
  return folder;
};

const addAll = (id: string, paths: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const libraries = yield* LibraryService.LibraryService;
    const events = yield* Stream.runCollect(libraries.addFiles({ id, paths }));
    const last = events.at(-1);
    if (last?.type !== "done") return yield* Effect.die("addFiles ended without a result");
    return { events, result: last.result as LibraryAddFilesResult };
  });

const newProject = (name: string) =>
  Effect.gen(function* () {
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    return yield* folders.createNamedProject({ name });
  });

const projectJson = (root: string) =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(root, EditProjectLayout.PROJECT_FILE), "utf8"));

const errorOf = <A, R>(effect: Effect.Effect<A, LibraryError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => {
      expect(error).toBeInstanceOf(LibraryError);
      return error;
    }),
  );

describe("libraryFile", () => {
  it("library file should round-trip", () => {
    const file = {
      format: 1 as const,
      id: "acme-studio-1a2b3c",
      name: "Acme Studio",
      colour: "#AA3300",
      createdAt: "2026-12-18T09:00:00.000Z",
      basedOn: "acme-2026-9f8e7d",
      brand: {
        colours: ["#112233"],
        fonts: [{ family: "Acme Sans", file: "fonts/Acme-Sans.ttf", weight: 400 }],
        logos: ["brand/acme-logo.png"],
      },
      items: [
        {
          id: "font-acme-sans",
          kind: "font" as const,
          file: "fonts/Acme-Sans.ttf",
          name: "Acme-Sans.ttf",
          addedAt: "2026-12-18T09:00:00.000Z",
          meta: { bytes: 10, sha256: "ab", family: "Acme Sans", weight: 400 },
        },
      ],
    };
    expect(
      Option.getOrThrow(decodeLibraryFile(Option.getOrThrow(libraryFileContents(file)))),
    ).toEqual(file);
    expect(Option.isNone(decodeLibraryFile('{"format":2}'))).toBe(true);
    // A path that climbs out of the library, or is absolute, does not decode.
    for (const bad of [
      "../../outside.png",
      "fonts/../../x.ttf",
      "/etc/hosts",
      "fonts\\x.ttf",
      "./x",
      "brand/a\n/../../x.png",
      "fonts/x\u0000.ttf",
    ]) {
      const climbing = { ...file, items: [{ ...file.items[0]!, file: bad }] };
      expect(Option.isNone(decodeLibraryFile(JSON.stringify(climbing))), bad).toBe(true);
      // Nor is it written: the service reports write-failed instead.
      expect(Option.isNone(libraryFileContents(climbing)), bad).toBe(true);
    }
  });
});

describe("LibraryService", () => {
  it.effect("creates, renames, lists and deletes libraries", () =>
    withLibraries(({ base }) =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const acme = yield* libraries.create({ name: "Acme Studio", colour: "#aa3300" });
        expect(acme.id).toMatch(/^acme-studio-[0-9a-f]{6}$/u);
        expect(acme.colour).toBe("#AA3300");
        for (const folder of ["brand", "fonts", "templates", "audio", "styles"]) {
          expect(NodeFS.existsSync(NodePath.join(base, "libraries", acme.id, folder))).toBe(true);
        }
        const northwind = yield* libraries.create({ name: "Northwind client" });
        yield* libraries.rename({ id: northwind.id, name: "Northwind" });
        expect((yield* libraries.list).map((library) => library.name)).toEqual([
          "Acme Studio",
          "Northwind",
        ]);
        const deleted = yield* libraries.delete({ id: northwind.id, confirm: true });
        expect(deleted).toEqual({ deleted: true, linkedProjects: [] });
        expect(NodeFS.existsSync(NodePath.join(base, "libraries", northwind.id))).toBe(false);
        expect((yield* libraries.list).map((library) => library.id)).toEqual([acme.id]);
        expect((yield* errorOf(libraries.get(northwind.id))).reason).toBe("not-found");
      }),
    ),
  );

  it.effect("sets the colour, renames an item and locates files for Show in Finder (S7V-151)", () =>
    withLibraries(({ base }) =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const acme = yield* libraries.create({ name: "Acme Studio", colour: "#aa3300" });
        yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
        const recoloured = yield* libraries.setColour({ id: acme.id, colour: "#60a5fa" });
        expect(recoloured.colour).toBe("#60A5FA");
        expect((yield* libraries.list)[0]?.colour).toBe("#60A5FA");

        const music = recoloured.items.find((item) => item.kind === "music")!;
        const renamed = yield* libraries.renameItem({
          id: acme.id,
          itemId: music.id,
          name: "Acme theme",
        });
        const after = renamed.items.find((item) => item.id === music.id)!;
        expect(after).toMatchObject({ name: "Acme theme", file: music.file, state: "ok" });

        const folder = NodePath.join(base, "libraries", acme.id);
        expect(yield* libraries.locate({ id: acme.id })).toEqual({ path: folder });
        expect(yield* libraries.locate({ id: acme.id, itemId: music.id })).toEqual({
          path: NodePath.join(folder, music.file),
        });
        expect(
          (yield* errorOf(libraries.renameItem({ id: acme.id, itemId: "nope", name: "x" }))).reason,
        ).toBe("unknown-item");

        // A missing file has no location, so no URL or Show in Finder can reach elsewhere.
        NodeFS.rmSync(NodePath.join(folder, music.file));
        expect((yield* errorOf(libraries.locate({ id: acme.id, itemId: music.id }))).reason).toBe(
          "unreadable",
        );
        // A link out of the library is not located either.
        const logo = recoloured.items.find((item) => item.kind === "logo")!;
        NodeFS.rmSync(NodePath.join(folder, logo.file));
        NodeFS.symlinkSync(
          NodePath.join(base, "Acme drop", "notes.txt"),
          NodePath.join(folder, logo.file),
        );
        expect((yield* errorOf(libraries.locate({ id: acme.id, itemId: logo.id }))).reason).toBe(
          "unreadable",
        );
      }),
    ),
  );

  it.effect("addFiles should sort by kind and read font families", () =>
    withLibraries(({ base }) =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const acme = yield* libraries.create({ name: "Acme Studio" });
        const { result } = yield* addAll(acme.id, [mixedFolder(base, "Acme"), INTER]);
        const kinds = Object.fromEntries(result.added.map((item) => [item.name, item.kind]));
        expect(kinds).toEqual({
          "Acme-Display.otf": "font",
          "Acme-Sans.ttf": "font",
          "Acme-logo.png": "logo",
          "Inter-Bold.ttf": "font",
          "lower-third.aep": "template",
          "theme-30s.wav": "music",
          "whoosh-2s.wav": "sound",
        });
        expect(result.notAdded).toEqual([
          {
            path: NodePath.join(base, "Acme drop", "notes.txt"),
            reason: expect.stringContaining("Not added"),
          },
        ]);
        const library = yield* libraries.get(acme.id);
        expect(library.brand.fonts.map((font) => [font.family, font.weight]).toSorted()).toEqual([
          ["Acme Display", 800],
          ["Acme Sans", 400],
          ["Inter", 700],
        ]);
        expect(library.brand.logos).toEqual(["brand/Acme-logo.png"]);
        const music = library.items.find((item) => item.kind === "music");
        expect(music).toMatchObject({ file: "audio/theme-30s.wav", meta: { durationMs: 30_000 } });
        expect(library.items.every((item) => item.state === "ok")).toBe(true);
        for (const item of library.items) {
          expect(NodeFS.existsSync(NodePath.join(base, "libraries", acme.id, item.file))).toBe(
            true,
          );
        }
        // The picker's line (S7V-149): logos, fonts and brand colours all count as brand.
        yield* libraries.setBrandColours({ id: acme.id, colours: ["#aa3300", "#1f2933"] });
        const [summary] = yield* libraries.list;
        expect(summary?.holds).toEqual({ brand: 6, templates: 1, music: 1, sounds: 1 });
        // The same files again are not copied twice.
        const again = yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
        expect(again.result.added).toEqual([]);
        expect(
          again.result.notAdded.filter((entry) => entry.reason.includes("already")),
        ).toHaveLength(6);
      }),
    ),
  );

  it.effect("should store a safe name for a backslash or tab in a file name", () =>
    withLibraries(({ base }) =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const acme = yield* libraries.create({ name: "Acme Studio" });
        const folder = mixedFolder(base, "Acme");
        // Both are legal in macOS file names; library.json cannot record either.
        NodeFS.writeFileSync(NodePath.join(folder, "back\\slash-mark.png"), "png backslash");
        NodeFS.writeFileSync(NodePath.join(folder, "tab\tname.aep"), "aep tab");
        const { result } = yield* addAll(acme.id, [folder]);
        expect(result.added.map((item) => item.name).toSorted()).toEqual([
          "Acme-Display.otf",
          "Acme-Sans.ttf",
          "Acme-logo.png",
          "back\\slash-mark.png",
          "lower-third.aep",
          "tab\tname.aep",
          "theme-30s.wav",
          "whoosh-2s.wav",
        ]);
        expect(result.notAdded.map((entry) => NodePath.basename(entry.path))).toEqual([
          "notes.txt",
        ]);
        const library = yield* libraries.get(acme.id);
        expect(library.brand.logos.toSorted()).toEqual([
          "brand/Acme-logo.png",
          "brand/back_slash-mark.png",
        ]);
        expect(library.items.find((item) => item.name === "tab\tname.aep")).toMatchObject({
          file: "templates/tab_name.aep",
          state: "ok",
        });
        const root = NodePath.join(base, "libraries", acme.id);
        for (const item of library.items) {
          expect(NodeFS.existsSync(NodePath.join(root, item.file))).toBe(true);
        }
        // Moved within the library to such a name: refused with a reason, nothing changes.
        const logo = library.items.find((item) => item.name === "Acme-logo.png")!;
        const moved = NodePath.join(root, "brand", "Acme\\logo.png");
        NodeFS.renameSync(NodePath.join(root, logo.file), moved);
        const refused = yield* errorOf(
          libraries.relink({ id: acme.id, itemId: logo.id, path: moved }),
        );
        expect(refused.reason).toBe("unreadable");
        expect((yield* libraries.get(acme.id)).brand.logos).toContain("brand/Acme-logo.png");
      }),
    ),
  );

  it.effect("linkProject should store one library id in project.json", () =>
    withLibraries(() =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const acme = yield* libraries.create({ name: "Acme Studio" });
        const northwind = yield* libraries.create({ name: "Northwind" });
        const project = yield* newProject("Acme reel");
        const before = projectJson(project.workspaceRoot);
        yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
        expect(projectJson(project.workspaceRoot)).toEqual({ ...before, libraryIds: [acme.id] });
        // Linking another replaces it: a project links at most one library.
        yield* libraries.linkProject({ projectId: project.projectId, libraryId: northwind.id });
        expect(projectJson(project.workspaceRoot).libraryIds).toEqual([northwind.id]);
        expect(yield* libraries.projectLink(project.projectId)).toEqual({
          libraryId: northwind.id,
        });
        expect(yield* libraries.linkedProjects(northwind.id)).toEqual([project.projectId]);
        expect(yield* libraries.linkedProjects(acme.id)).toEqual([]);
        yield* libraries.linkProject({ projectId: project.projectId, libraryId: null });
        expect(projectJson(project.workspaceRoot)).toEqual(before);
      }),
    ),
  );

  // Every edit writes a new revision into project.json; the link must ride along (AC-3).
  it.effect("keeps the link through edits, undo and redo", () =>
    withLibraries(() =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const edits = yield* EditDocumentService.EditDocumentService;
        const acme = yield* libraries.create({ name: "Acme Studio" });
        const project = yield* newProject("Acme reel");
        yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
        const opened = yield* edits.read(project.projectId);
        const changed = yield* edits.apply(
          project.projectId,
          [{ _tag: "addTrack", track: { kind: "music", id: "M1", items: [] } }],
          { origin: "agent", baseRevision: opened.revision },
        );
        expect(changed.revision).toBeGreaterThan(opened.revision);
        yield* edits.undo(project.projectId);
        yield* edits.redo(project.projectId);
        const after = projectJson(project.workspaceRoot);
        expect(after.libraryIds).toEqual([acme.id]);
        expect(after.revision).toBeGreaterThan(changed.revision);
        expect(yield* libraries.linkedProjects(acme.id)).toEqual([project.projectId]);
      }),
    ),
  );

  it.effect("refuses to link a library that does not exist", () =>
    withLibraries(() =>
      Effect.gen(function* () {
        const libraries = yield* LibraryService.LibraryService;
        const project = yield* newProject("Reel");
        const error = yield* errorOf(
          libraries.linkProject({ projectId: project.projectId, libraryId: "gone-123456" }),
        );
        expect(error.reason).toBe("not-found");
        expect(projectJson(project.workspaceRoot).libraryIds).toBeUndefined();
      }),
    ),
  );

  describe("edge cases", () => {
    it.effect("should load an old project.json with no libraryIds", () =>
      withLibraries(() =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const project = yield* newProject("Old reel");
          expect(projectJson(project.workspaceRoot).libraryIds).toBeUndefined();
          expect(yield* libraries.projectLink(project.projectId)).toEqual({ libraryId: null });
          const error = yield* errorOf(libraries.forProject(project.projectId));
          expect(error.reason).toBe("not-linked");
        }),
      ),
    );

    it.effect("should refuse delete without confirm and list linked projects", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const first = yield* newProject("Acme one");
          const second = yield* newProject("Acme two");
          const other = yield* newProject("Other");
          yield* libraries.linkProject({ projectId: first.projectId, libraryId: acme.id });
          yield* libraries.linkProject({ projectId: second.projectId, libraryId: acme.id });
          const asked = yield* libraries.delete({ id: acme.id });
          expect(asked.deleted).toBe(false);
          expect(asked.linkedProjects.toSorted()).toEqual(
            [first.projectId, second.projectId].toSorted(),
          );
          expect(NodeFS.existsSync(NodePath.join(base, "libraries", acme.id))).toBe(true);
          const deleted = yield* libraries.delete({ id: acme.id, confirm: true });
          expect(deleted.deleted).toBe(true);
          for (const project of [first, second, other]) {
            expect(projectJson(project.workspaceRoot).libraryIds).toBeUndefined();
            expect(yield* libraries.projectLink(project.projectId)).toEqual({ libraryId: null });
          }
        }),
      ),
    );

    it.effect("should mark moved files missing and relink them", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
          const folder = NodePath.join(base, "libraries", acme.id);
          const font = (yield* libraries.get(acme.id)).items.find(
            (item) => item.name === "Acme-Sans.ttf",
          )!;
          // Moved within the library folder in Finder.
          NodeFS.mkdirSync(NodePath.join(folder, "fonts", "old"));
          const movedInside = NodePath.join(folder, "fonts", "old", "Acme-Sans.ttf");
          NodeFS.renameSync(NodePath.join(folder, font.file), movedInside);
          const listed = yield* libraries.list;
          expect(listed[0]).toMatchObject({ missingCount: 1 });
          expect(
            (yield* libraries.get(acme.id)).items.find((item) => item.id === font.id)?.state,
          ).toBe("missing");
          // Another file is refused.
          const logo = NodePath.join(base, "Acme drop", "Acme-logo.png");
          const refused = yield* errorOf(
            libraries.relink({ id: acme.id, itemId: font.id, path: logo }),
          );
          expect(refused.reason).toBe("different-file");
          const relinked = yield* libraries.relink({
            id: acme.id,
            itemId: font.id,
            path: movedInside,
          });
          const item = relinked.items.find((entry) => entry.id === font.id)!;
          expect(item).toMatchObject({ file: "fonts/old/Acme-Sans.ttf", state: "ok" });
          expect(relinked.brand.fonts.find((entry) => entry.family === "Acme Sans")?.file).toBe(
            "fonts/old/Acme-Sans.ttf",
          );
          // Moved out of the library: copied back in.
          const sound = relinked.items.find((entry) => entry.kind === "sound")!;
          const outside = NodePath.join(base, "Desktop-whoosh-2s.wav");
          NodeFS.renameSync(NodePath.join(folder, sound.file), outside);
          const back = yield* libraries.relink({ id: acme.id, itemId: sound.id, path: outside });
          expect(back.items.find((entry) => entry.id === sound.id)).toMatchObject({
            file: "audio/Desktop-whoosh-2s.wav",
            state: "ok",
          });
        }),
      ),
    );

    it.effect("should refuse video_library_use for another library's item", () =>
      withLibraries(({ base, imports }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const northwind = yield* libraries.create({ name: "Northwind" });
          yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
          yield* addAll(northwind.id, [mixedFolder(base, "Northwind")]);
          const project = yield* newProject("Acme reel");
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
          const listed = yield* libraries.forProject(project.projectId);
          expect(listed.id).toBe(acme.id);
          expect(listed.items.some((item) => item.id === "font-northwind-sans")).toBe(false);
          const refused = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "font-northwind-sans" }),
          );
          expect(refused.reason).toBe("unknown-item");
          expect(refused.explanation).toContain("Acme Studio");
          // Relinked to Northwind: the same project now reaches only Northwind's items.
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: northwind.id });
          const acmeNow = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "font-acme-sans" }),
          );
          expect(acmeNow.reason).toBe("unknown-item");
          // Unlinked: nothing at all.
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: null });
          const none = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "font-northwind-sans" }),
          );
          expect(none.reason).toBe("not-linked");
          expect(imports).toEqual([]);
          expect(NodeFS.existsSync(NodePath.join(project.workspaceRoot, "library"))).toBe(false);
        }),
      ),
    );

    // AC-9: a chat keeps the library its session opened with; a changed link waits for a new chat.
    it.effect("refuses a chat whose project's link changed after it started", () =>
      withLibraries(({ base, imports }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const northwind = yield* libraries.create({ name: "Northwind" });
          yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
          yield* addAll(northwind.id, [mixedFolder(base, "Northwind")]);
          const project = yield* newProject("Acme reel");
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
          expect((yield* libraries.forProject(project.projectId, acme.id)).id).toBe(acme.id);
          // Relinked to Northwind while the Acme chat is open: that chat reaches neither.
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: northwind.id });
          const listed = yield* errorOf(libraries.forProject(project.projectId, acme.id));
          expect(listed.explanation).toContain("Start a new chat");
          for (const itemId of ["font-acme-sans", "font-northwind-sans"]) {
            const used = yield* errorOf(
              libraries.useItem({ projectId: project.projectId, itemId, chatLibraryId: acme.id }),
            );
            expect(used.reason).toBe("not-linked");
          }
          // A chat that started with no library gets none, even once one is linked.
          const before = yield* errorOf(libraries.forProject(project.projectId, null));
          expect(before.reason).toBe("not-linked");
          // Unlinked: the old chat is refused too.
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: null });
          expect((yield* errorOf(libraries.forProject(project.projectId, acme.id))).reason).toBe(
            "not-linked",
          );
          expect(imports).toEqual([]);
        }),
      ),
    );

    it.effect("should copy, not reference, on use", () =>
      withLibraries(({ base, imports }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
          const project = yield* newProject("Acme reel");
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
          const root = project.workspaceRoot;
          // Music and sound go through the normal import, as a copy.
          const music = yield* libraries.useItem({
            projectId: project.projectId,
            itemId: "music-theme-30s",
          });
          expect(music).toEqual({ kind: "music", mediaId: "media-1" });
          expect(imports[0]).toMatchObject({
            projectId: project.projectId,
            sourcePath: NodePath.join(base, "libraries", acme.id, "audio", "theme-30s.wav"),
            mode: "copy",
            origin: "agent",
            label: "theme-30s.wav",
          });
          // Logos, fonts and templates are a plain copy outside Media, with no media id.
          const used = yield* Effect.forEach(
            ["logo-acme-logo", "font-acme-sans", "template-lower-third"],
            (itemId) => libraries.useItem({ projectId: project.projectId, itemId }),
          );
          expect(used).toEqual([
            { kind: "logo", path: "library/brand/Acme-logo.png" },
            { kind: "font", path: "library/fonts/Acme-Sans.ttf" },
            { kind: "template", path: "library/templates/lower-third.aep" },
          ]);
          expect(imports).toHaveLength(1);
          // Using it again reuses the copy.
          expect(
            yield* libraries.useItem({ projectId: project.projectId, itemId: "logo-acme-logo" }),
          ).toEqual({ kind: "logo", path: "library/brand/Acme-logo.png" });
          expect(NodeFS.readdirSync(NodePath.join(root, "library", "brand"))).toEqual([
            "Acme-logo.png",
          ]);
          // The copies are untracked and never in edit.json.
          expect(NodeFS.readFileSync(NodePath.join(root, "edit.json"), "utf8")).not.toContain(
            "libraries",
          );
          // Deleting the library leaves the project's copies in place.
          yield* libraries.delete({ id: acme.id, confirm: true });
          for (const file of [
            "library/brand/Acme-logo.png",
            "library/fonts/Acme-Sans.ttf",
            "library/templates/lower-third.aep",
          ]) {
            expect(NodeFS.readFileSync(NodePath.join(root, file), "utf8").length).toBeGreaterThan(
              0,
            );
          }
        }),
      ),
    );

    it.effect("refuses an item whose file is missing", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          yield* addAll(acme.id, [mixedFolder(base, "Acme")]);
          const project = yield* newProject("Acme reel");
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
          NodeFS.rmSync(NodePath.join(base, "libraries", acme.id, "brand", "Acme-logo.png"));
          const error = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "logo-acme-logo" }),
          );
          expect(error.explanation).toContain("missing");
        }),
      ),
    );

    it.effect("only a video project links a library", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const project = yield* newProject("Reel");
          NodeFS.writeFileSync(
            NodePath.join(project.workspaceRoot, "project.json"),
            '{"name":"app","targets":{}}',
          );
          const error = yield* errorOf(
            libraries.linkProject({ projectId: project.projectId, libraryId: acme.id }),
          );
          expect(error.reason).toBe("not-a-video-project");
          expect(NodeFS.existsSync(NodePath.join(base, "libraries", acme.id))).toBe(true);
        }),
      ),
    );

    it.effect("should handle 2,000 files with progress", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const folder = NodePath.join(base, "big brand folder");
          NodeFS.mkdirSync(folder);
          for (let index = 0; index < 2000; index += 1) {
            NodeFS.writeFileSync(NodePath.join(folder, `logo-${index}.png`), `logo ${index}`);
          }
          const { events, result } = yield* addAll(acme.id, [folder]);
          const progress = events.filter(
            (event): event is Extract<LibraryAddFilesEvent, { type: "progress" }> =>
              event.type === "progress",
          );
          expect(progress[0]).toEqual({ type: "progress", done: 0, total: 2000 });
          expect(progress.at(-1)).toEqual({ type: "progress", done: 2000, total: 2000 });
          expect(progress.length).toBeGreaterThan(50);
          expect(progress.length).toBeLessThanOrEqual(102);
          const dones = progress.map((event) => event.done);
          expect(dones).toEqual(dones.toSorted((left, right) => left - right));
          expect(result.added).toHaveLength(2000);
          expect(new Set(result.added.map((item) => item.id)).size).toBe(2000);
          expect((yield* libraries.get(acme.id)).brand.logos).toHaveLength(2000);
        }),
      ),
    );

    // Review finding 2: a stopped run keeps what it recorded and leaves no stray copies.
    it.effect("should leave no unrecorded copies when adding stops early", () =>
      withLibraries(({ base }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const folder = NodePath.join(base, "logos");
          NodeFS.mkdirSync(folder);
          for (let index = 0; index < 120; index += 1) {
            NodeFS.writeFileSync(NodePath.join(folder, `logo-${index}.png`), `logo ${index}`);
          }
          // The start event, then one per file: stop after 75 of 120 files.
          yield* Stream.runDrain(
            libraries.addFiles({ id: acme.id, paths: [folder] }).pipe(Stream.take(76)),
          );
          const brandFolder = NodePath.join(base, "libraries", acme.id, "brand");
          const recorded = (yield* libraries.get(acme.id)).items;
          expect(recorded).toHaveLength(50);
          expect(NodeFS.readdirSync(brandFolder).toSorted()).toEqual(
            recorded.map((item) => NodePath.basename(item.file)).toSorted(),
          );
          // Adding again picks up the rest, without second copies.
          const { result } = yield* addAll(acme.id, [folder]);
          expect(result.added).toHaveLength(70);
          expect(NodeFS.readdirSync(brandFolder).toSorted()).toEqual(
            NodeFS.readdirSync(folder).toSorted(),
          );
        }),
      ),
    );

    // Review finding 3: what library.json and project.json say is not trusted to stay inside.
    it.effect("should never copy from or delete outside the library or project", () =>
      withLibraries(({ base, imports }) =>
        Effect.gen(function* () {
          const libraries = yield* LibraryService.LibraryService;
          const acme = yield* libraries.create({ name: "Acme Studio" });
          const drop = NodePath.join(base, "drop");
          NodeFS.mkdirSync(drop);
          NodeFS.writeFileSync(NodePath.join(drop, "Acme-logo.png"), "logo");
          NodeFS.writeFileSync(NodePath.join(drop, "Acme-mark.png"), "mark");
          yield* addAll(acme.id, [drop]);
          const project = yield* newProject("Acme reel");
          yield* libraries.linkProject({ projectId: project.projectId, libraryId: acme.id });
          const libraryFolder = NodePath.join(base, "libraries", acme.id);
          // The logo's file is swapped for a link to a private file outside the library.
          const secret = NodePath.join(base, "private.png");
          NodeFS.writeFileSync(secret, "private");
          NodeFS.rmSync(NodePath.join(libraryFolder, "brand", "Acme-logo.png"));
          NodeFS.symlinkSync(secret, NodePath.join(libraryFolder, "brand", "Acme-logo.png"));
          const listed = yield* libraries.get(acme.id);
          expect(listed.items.find((item) => item.id === "logo-acme-logo")?.state).toBe("missing");
          const refused = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "logo-acme-logo" }),
          );
          expect(refused.reason).toBe("unreadable");
          yield* libraries.removeItem({ id: acme.id, itemId: "logo-acme-logo" });
          expect(NodeFS.readFileSync(secret, "utf8")).toBe("private");
          // A dangling link where a copy would land is taken, never followed.
          const planted = NodePath.join(base, "planted.png");
          const projectBrand = NodePath.join(project.workspaceRoot, "library", "brand");
          NodeFS.mkdirSync(projectBrand, { recursive: true });
          NodeFS.symlinkSync(planted, NodePath.join(projectBrand, "Acme-mark.png"));
          const beside = yield* libraries.useItem({
            projectId: project.projectId,
            itemId: "logo-acme-mark",
          });
          expect(beside).toEqual({ kind: "logo", path: "library/brand/Acme-mark-2.png" });
          expect(NodeFS.existsSync(planted)).toBe(false);
          NodeFS.rmSync(NodePath.join(project.workspaceRoot, "library"), { recursive: true });
          // The project's own library folder linked out of the project is refused too.
          const elsewhere = NodePath.join(base, "elsewhere");
          NodeFS.mkdirSync(elsewhere);
          NodeFS.symlinkSync(elsewhere, NodePath.join(project.workspaceRoot, "library"));
          const escaped = yield* errorOf(
            libraries.useItem({ projectId: project.projectId, itemId: "logo-acme-mark" }),
          );
          expect(escaped.reason).toBe("copy-failed");
          expect(NodeFS.readdirSync(elsewhere)).toEqual([]);
          expect(imports).toEqual([]);
          // A hand-edited link that climbs out is ignored, not followed.
          const projectFile = NodePath.join(project.workspaceRoot, EditProjectLayout.PROJECT_FILE);
          NodeFS.writeFileSync(
            projectFile,
            JSON.stringify({ ...projectJson(project.workspaceRoot), libraryIds: ["../acme"] }),
          );
          expect(yield* libraries.projectLink(project.projectId)).toEqual({ libraryId: null });
        }),
      ),
    );
  });
});
