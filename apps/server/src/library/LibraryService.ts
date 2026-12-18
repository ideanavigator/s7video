// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Libraries (S7V-150, ADR-009). The assistant reaches only the calling project's linked library,
 * read again on every call. Using an item copies it into the project; `edit.json` never points
 * into a library.
 */
import {
  type EditOrigin,
  type Library,
  type LibraryAddFilesEvent,
  type LibraryAddFilesInput,
  type LibraryCreateInput,
  type LibraryDeleteInput,
  type LibraryDeleteResult,
  LibraryError,
  type LibraryErrorReason,
  type LibraryFile,
  type LibraryFileItem,
  type LibraryItem,
  type LibraryItemInput,
  type LibraryItemKind,
  type LibraryLinkProjectInput,
  type LibraryLocateInput,
  type LibraryLocation,
  type LibraryNotAdded,
  type LibraryProjectLink,
  type LibraryRelinkInput,
  type LibraryRenameInput,
  type LibraryRenameItemInput,
  type LibrarySetBrandColoursInput,
  type LibrarySetColourInput,
  type LibrarySummary,
  type LibraryUseResult,
  type ProjectId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import {
  isVideoProjectFolder,
  LIBRARY_COPIES_DIR,
  linkedLibraryIds,
} from "../edit/EditProjectLayout.ts";
import * as EngineService from "../engine/EngineService.ts";
import * as MediaLibraryService from "../media/MediaLibraryService.ts";
import * as MediaFiles from "../media/mediaFiles.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { readFontNames } from "./fontNames.ts";
import {
  classifyFile,
  decodeLibraryFile,
  isLibraryRelativePath,
  KIND_FOLDERS,
  LIBRARIES_DIR,
  LIBRARY_FILE,
  LIBRARY_FOLDERS,
  libraryFileContents,
  MUSIC_MIN_MS,
  NOT_A_LIBRARY_FILE,
  safeFileName,
  slugOf,
  uniqueId,
} from "./libraryFile.ts";

export interface LibraryUseInput {
  readonly projectId: ProjectId;
  readonly itemId: string;
  readonly origin?: EditOrigin;
  /** The library linked when the calling chat started; see `forProject`. */
  readonly chatLibraryId?: string | null;
  /** The chat reply using the item, so its import makes one version with the reply's edits. */
  readonly reply?: EditDocumentService.EditReply | undefined;
}

export class LibraryService extends Context.Service<
  LibraryService,
  {
    readonly list: Effect.Effect<ReadonlyArray<LibrarySummary>, LibraryError>;
    readonly get: (id: string) => Effect.Effect<Library, LibraryError>;
    readonly create: (input: LibraryCreateInput) => Effect.Effect<Library, LibraryError>;
    readonly rename: (input: LibraryRenameInput) => Effect.Effect<Library, LibraryError>;
    /** Without `confirm` nothing changes; with it, linked projects are left with no library. */
    readonly delete: (
      input: LibraryDeleteInput,
    ) => Effect.Effect<LibraryDeleteResult, LibraryError>;
    /** Copies files (folders read recursively) in by kind; progress, then one `done`. */
    readonly addFiles: (
      input: LibraryAddFilesInput,
    ) => Stream.Stream<LibraryAddFilesEvent, LibraryError>;
    readonly removeItem: (input: LibraryItemInput) => Effect.Effect<Library, LibraryError>;
    readonly setBrandColours: (
      input: LibrarySetBrandColoursInput,
    ) => Effect.Effect<Library, LibraryError>;
    /** Points a missing item at its moved file; refused unless it is the same file. */
    readonly relink: (input: LibraryRelinkInput) => Effect.Effect<Library, LibraryError>;
    readonly linkProject: (
      input: LibraryLinkProjectInput,
    ) => Effect.Effect<LibraryProjectLink, LibraryError>;
    readonly linkedProjects: (id: string) => Effect.Effect<ReadonlyArray<ProjectId>, LibraryError>;
    readonly projectLink: (projectId: ProjectId) => Effect.Effect<LibraryProjectLink, LibraryError>;
    /**
     * The library the project links now; fails `not-linked` when it links none. With
     * `chatLibraryId` (a chat's library as it started; null for none) it also fails once the
     * link has changed: a new link applies in the next new chat (PO, 2026-12-18).
     */
    readonly forProject: (
      projectId: ProjectId,
      chatLibraryId?: string | null,
    ) => Effect.Effect<Library, LibraryError>;
    /** Copies one item of the project's linked library into the project. */
    readonly useItem: (input: LibraryUseInput) => Effect.Effect<LibraryUseResult, LibraryError>;
    readonly setColour: (input: LibrarySetColourInput) => Effect.Effect<Library, LibraryError>;
    /** Changes the name the library shows; the file keeps its own. */
    readonly renameItem: (input: LibraryRenameItemInput) => Effect.Effect<Library, LibraryError>;
    /**
     * The item's file, really inside the library, or the library's folder without `itemId`.
     * Fails `unreadable` for a missing item. For Show in Finder and the library-item asset URL.
     */
    readonly locate: (input: LibraryLocateInput) => Effect.Effect<LibraryLocation, LibraryError>;
  }
>()("t3/library/LibraryService") {}

const fail = (reason: LibraryErrorReason, explanation: string) =>
  new LibraryError({ reason, explanation });

const NO_LIBRARY = "This project has no library linked. Link one on the project's page.";
const LINK_CHANGED =
  "The project's library changed after this chat started. Start a new chat to use the library it links now.";

/** Files copied in but not yet in `library.json`, recorded together. */
const RECORD_BATCH = 50;

interface PendingItem {
  readonly kind: LibraryItemKind;
  /** Relative to the library folder. */
  readonly file: string;
  readonly name: string;
  readonly meta: LibraryFileItem["meta"];
}

interface FileOutcome {
  readonly added?: PendingItem;
  readonly notAdded?: LibraryNotAdded;
}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const edits = yield* EditDocumentService.EditDocumentService;
  const media = yield* MediaLibraryService.MediaLibraryService;
  const engine = yield* EngineService.EngineService;
  const locks = yield* KeyedLock.make<string>();

  const librariesRoot = path.resolve(config.baseDir, LIBRARIES_DIR);
  const folderOf = (id: string) => path.join(librariesRoot, id);
  const isVideoProject = isVideoProjectFolder(fileSystem);
  const readLinks = linkedLibraryIds(fileSystem);

  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  /** Temp file, then rename: a crash never leaves half a file. */
  const writeAtomic = Effect.fn("LibraryService.writeAtomic")(
    function* (file: string, contents: string) {
      const suffix = (yield* crypto.randomUUIDv4()).slice(0, 8);
      const temp = path.join(path.dirname(file), `.${path.basename(file)}.${suffix}.tmp`);
      yield* fileSystem.writeFileString(temp, contents);
      yield* fileSystem.rename(temp, file);
    },
    Effect.mapError(() => fail("write-failed", "The file could not be saved. Nothing changed.")),
  );

  const readFile = Effect.fn("LibraryService.readFile")(function* (id: string) {
    const text = yield* fileSystem
      .readFileString(path.join(folderOf(id), LIBRARY_FILE))
      .pipe(Effect.mapError(() => fail("not-found", "That library no longer exists.")));
    return yield* Option.match(decodeLibraryFile(text), {
      onNone: () =>
        Effect.fail(fail("unreadable", "That library's library.json could not be read.")),
      onSome: (file) =>
        file.id === id
          ? Effect.succeed(file)
          : Effect.fail(fail("unreadable", "That library's library.json names another library.")),
    });
  });

  const writeFile = (file: LibraryFile) =>
    Option.match(libraryFileContents(file), {
      onNone: () =>
        Effect.fail(fail("write-failed", "The file could not be saved. Nothing changed.")),
      onSome: (contents) => writeAtomic(path.join(folderOf(file.id), LIBRARY_FILE), contents),
    });

  /**
   * `target` with every symlink resolved, if it is `root` or inside it; otherwise (missing, or a
   * link or `..` leading out) undefined. Guards every copy from and delete in a library or project.
   */
  const realInside = Effect.fn("LibraryService.realInside")(
    function* (root: string, target: string) {
      const realRoot = yield* fileSystem.realPath(root);
      const real = yield* fileSystem.realPath(target);
      return real === realRoot || real.startsWith(realRoot + path.sep) ? real : undefined;
    },
    Effect.orElseSucceed(() => undefined),
  );

  /** Whether `folder`, or the part of it that exists so far, really lies inside `root`. */
  const folderInside = Effect.fn("LibraryService.folderInside")(function* (
    root: string,
    folder: string,
  ) {
    let existing = folder;
    while (!(yield* fileSystem.exists(existing).pipe(Effect.orElseSucceed(() => false)))) {
      const parent = path.dirname(existing);
      if (parent === existing) return false;
      existing = parent;
    }
    return (yield* realInside(root, existing)) !== undefined;
  });

  /** Makes `folder` inside `root`, refusing a folder that a link leads out of `root`. */
  const makeFolderInside = Effect.fn("LibraryService.makeFolderInside")(function* (
    root: string,
    folder: string,
    explanation: string,
  ) {
    if (!(yield* folderInside(root, folder))) return yield* fail("copy-failed", explanation);
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    if ((yield* realInside(root, folder)) === undefined) {
      return yield* fail("copy-failed", explanation);
    }
  });

  /** An item's file, really inside its library's folder. */
  const itemFile = (id: string, item: LibraryFileItem) =>
    realInside(folderOf(id), path.join(folderOf(id), item.file));

  const itemState = (id: string, item: LibraryFileItem) =>
    itemFile(id, item).pipe(
      Effect.map((real): LibraryItem => ({
        ...item,
        state: real === undefined ? "missing" : "ok",
      })),
    );

  /** Every active project's root, read once per call. */
  const projectRoots = projects.listShells().pipe(
    Effect.map((shells) => shells.map((shell) => [shell.id, shell.workspaceRoot] as const)),
    Effect.mapError(() => fail("unreadable", "The projects could not be read.")),
  );

  const linksById = Effect.gen(function* () {
    const links = new Map<string, ProjectId[]>();
    for (const [projectId, root] of yield* projectRoots) {
      for (const libraryId of yield* readLinks(root)) {
        links.set(libraryId, [...(links.get(libraryId) ?? []), projectId]);
      }
    }
    return links;
  });

  const view = (file: LibraryFile, linkedProjects: ReadonlyArray<ProjectId>) =>
    Effect.forEach(file.items, (item) => itemState(file.id, item)).pipe(
      Effect.map((items): Library => ({ ...file, items, linkedProjects })),
    );

  const get: LibraryService["Service"]["get"] = Effect.fn("LibraryService.get")(function* (id) {
    const file = yield* readFile(id);
    return yield* view(file, (yield* linksById).get(id) ?? []);
  });

  const list: LibraryService["Service"]["list"] = Effect.gen(function* () {
    const names = yield* fileSystem
      .readDirectory(librariesRoot)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const links = yield* linksById;
    const summaries: LibrarySummary[] = [];
    for (const name of names.toSorted()) {
      const file = yield* readFile(name).pipe(Effect.option);
      if (Option.isNone(file)) continue;
      const items = yield* view(file.value, []).pipe(Effect.map((library) => library.items));
      summaries.push({
        id: file.value.id,
        name: file.value.name,
        ...(file.value.colour === undefined ? {} : { colour: file.value.colour }),
        createdAt: file.value.createdAt,
        itemCount: items.length,
        missingCount: items.filter((item) => item.state === "missing").length,
        linkedProjects: links.get(file.value.id) ?? [],
        holds: {
          brand:
            file.value.brand.colours.length +
            items.filter((item) => item.kind === "logo" || item.kind === "font").length,
          templates: items.filter((item) => item.kind === "template").length,
          music: items.filter((item) => item.kind === "music").length,
          sounds: items.filter((item) => item.kind === "sound").length,
        },
      });
    }
    return summaries.toSorted((left, right) => left.name.localeCompare(right.name));
  }).pipe(Effect.withSpan("LibraryService.list"));

  /** Runs `change` on the current file under the library's lock and saves what it returns. */
  const update = (
    id: string,
    change: (file: LibraryFile) => Effect.Effect<LibraryFile, LibraryError>,
  ) =>
    locks
      .withLock(`library:${id}`, readFile(id).pipe(Effect.flatMap(change), Effect.tap(writeFile)))
      .pipe(Effect.flatMap((file) => get(file.id)));

  const create: LibraryService["Service"]["create"] = Effect.fn("LibraryService.create")(
    function* (input) {
      yield* fileSystem
        .makeDirectory(librariesRoot, { recursive: true })
        .pipe(
          Effect.mapError(() => fail("write-failed", "The libraries folder could not be made.")),
        );
      const suffix = (yield* crypto.randomUUIDv4().pipe(Effect.orDie)).slice(0, 6);
      const id = `${slugOf(input.name, "library")}-${suffix}`;
      const folder = folderOf(id);
      yield* fileSystem.makeDirectory(folder).pipe(
        Effect.andThen(
          Effect.forEach(LIBRARY_FOLDERS, (kind) =>
            fileSystem.makeDirectory(path.join(folder, kind)),
          ),
        ),
        Effect.mapError(() => fail("write-failed", "The library folder could not be made.")),
      );
      const file: LibraryFile = {
        format: 1,
        id,
        name: input.name,
        ...(input.colour === undefined ? {} : { colour: input.colour.toUpperCase() }),
        createdAt: yield* now,
        brand: { colours: [], fonts: [], logos: [] },
        items: [],
      };
      yield* writeFile(file);
      return yield* view(file, []);
    },
  );

  const rename: LibraryService["Service"]["rename"] = Effect.fn("LibraryService.rename")(
    function* (input) {
      return yield* update(input.id, (file) => Effect.succeed({ ...file, name: input.name }));
    },
  );

  const projectRoot = Effect.fn("LibraryService.projectRoot")(function* (projectId: ProjectId) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(() => fail("unreadable", "The project could not be read.")));
    if (Option.isNone(project)) return yield* fail("not-found", "That project no longer exists.");
    const root = project.value.workspaceRoot;
    if (!(yield* isVideoProject(root))) {
      return yield* fail("not-a-video-project", "Only a video project can link a library.");
    }
    return root;
  });

  /** Through the edit service's project lock, so an edit at the same moment keeps the link. */
  const writeLink = (projectId: ProjectId, libraryId: string | null) =>
    edits
      .setLibraryIds(projectId, libraryId === null ? [] : [libraryId])
      .pipe(
        Effect.mapError(() => fail("write-failed", "The project's library could not be saved.")),
      );

  const linkedProjects: LibraryService["Service"]["linkedProjects"] = Effect.fn(
    "LibraryService.linkedProjects",
  )(function* (id) {
    return (yield* linksById).get(id) ?? [];
  });

  const remove: LibraryService["Service"]["delete"] = Effect.fn("LibraryService.delete")(
    function* (input) {
      yield* readFile(input.id);
      const linked = yield* linkedProjects(input.id);
      if (input.confirm !== true) return { deleted: false, linkedProjects: linked };
      for (const projectId of linked) yield* writeLink(projectId, null);
      yield* locks.withLock(
        `library:${input.id}`,
        fileSystem
          .remove(folderOf(input.id), { recursive: true })
          .pipe(
            Effect.mapError(() => fail("write-failed", "The library folder could not be removed.")),
          ),
      );
      return { deleted: true, linkedProjects: linked };
    },
  );

  const linkProject: LibraryService["Service"]["linkProject"] = Effect.fn(
    "LibraryService.linkProject",
  )(function* (input) {
    yield* projectRoot(input.projectId);
    if (input.libraryId !== null) yield* readFile(input.libraryId);
    yield* writeLink(input.projectId, input.libraryId);
    return { libraryId: input.libraryId };
  });

  const projectLink: LibraryService["Service"]["projectLink"] = Effect.fn(
    "LibraryService.projectLink",
  )(function* (projectId) {
    const root = yield* projectRoot(projectId);
    return { libraryId: (yield* readLinks(root))[0] ?? null };
  });

  const forProject: LibraryService["Service"]["forProject"] = Effect.fn(
    "LibraryService.forProject",
  )(function* (projectId, chatLibraryId) {
    const { libraryId } = yield* projectLink(projectId);
    if (chatLibraryId !== undefined && chatLibraryId !== libraryId) {
      return yield* fail("not-linked", chatLibraryId === null ? NO_LIBRARY : LINK_CHANGED);
    }
    if (libraryId === null) return yield* fail("not-linked", NO_LIBRARY);
    return yield* get(libraryId).pipe(
      Effect.catchTags({
        LibraryError: (error) =>
          error.reason === "not-found"
            ? Effect.fail(fail("not-linked", NO_LIBRARY))
            : Effect.fail(error),
      }),
    );
  });

  /** Files under `paths`, folders read recursively; hidden files inside folders are skipped. */
  const expand = Effect.fn("LibraryService.expand")(function* (paths: ReadonlyArray<string>) {
    const files: string[] = [];
    const notAdded: LibraryNotAdded[] = [];
    for (const source of paths) {
      const info = yield* fileSystem.stat(source).pipe(Effect.option);
      if (Option.isNone(info)) {
        notAdded.push({ path: source, reason: "Not added: the file could not be found." });
      } else if (info.value.type === "Directory") {
        const names = yield* fileSystem
          .readDirectory(source, { recursive: true })
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        for (const name of names.toSorted()) {
          if (name.split(path.sep).some((part) => part.startsWith("."))) continue;
          const file = path.join(source, name);
          const entry = yield* fileSystem.stat(file).pipe(Effect.option);
          if (Option.isSome(entry) && entry.value.type === "File") files.push(file);
        }
      } else {
        files.push(source);
      }
    }
    return { files, notAdded };
  });

  /**
   * Copies `source` into `folder` (inside `root`) under its own name, or `name-2`… if that is
   * taken. A folder that is a link out of `root` is refused. Backslashes and control characters
   * in the name become `_`, so `library.json` can record it.
   */
  const copyInto = Effect.fn("LibraryService.copyInto")(function* (
    source: string,
    folder: string,
    root: string,
  ) {
    yield* makeFolderInside(root, folder, "That folder leads outside where it belongs.");
    const safe = safeFileName(path.basename(source));
    const extension = path.extname(safe);
    const stem = path.basename(safe, extension);
    for (let index = 1; ; index += 1) {
      const name = index === 1 ? `${stem}${extension}` : `${stem}-${index}${extension}`;
      const target = path.join(folder, name);
      // A link there, even a dangling one, counts as taken: copying would follow it.
      const isLink = yield* fileSystem.readLink(target).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (isLink || (yield* fileSystem.exists(target))) continue;
      yield* fileSystem.copyFile(source, target);
      return name;
    }
  });

  /** Reads only the few small ranges the font reader asks for, never the whole file. */
  const fontNamesOf = (source: string) =>
    Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fileSystem.open(source, { flag: "r" });
        const size = Number((yield* handle.stat).size);
        return yield* readFontNames(
          (offset, length) =>
            handle
              .readAlloc(length, { position: BigInt(offset) })
              .pipe(Effect.map(Option.getOrElse(() => new Uint8Array(0)))),
          size,
        );
      }),
    ).pipe(Effect.orElseSucceed(() => undefined));

  const audioKind = (source: string) =>
    engine.probe({ path: source }).pipe(
      Effect.map((probe) => {
        const audio = probe.audio;
        if (audio === null || audio.durationSamples === null || audio.sampleRate === 0) {
          return undefined;
        }
        const durationMs = Math.round((audio.durationSamples / audio.sampleRate) * 1000);
        return {
          kind: durationMs > MUSIC_MIN_MS ? ("music" as const) : ("sound" as const),
          durationMs,
        };
      }),
      Effect.orElseSucceed(() => undefined),
    );

  const addOne = Effect.fn("LibraryService.addOne")(function* (
    id: string,
    source: string,
    known: ReadonlySet<string>,
  ) {
    const notAdded = (reason: string): FileOutcome => ({ notAdded: { path: source, reason } });
    const fileClass = classifyFile(path.extname(source));
    if (fileClass === undefined) return notAdded(NOT_A_LIBRARY_FILE);
    const print = yield* MediaFiles.fingerprint(source).pipe(Effect.option);
    if (Option.isNone(print)) return notAdded("Not added: the file could not be read.");
    const key = `${print.value.sha256}:${print.value.size}`;
    if (known.has(key)) return notAdded("Not added: it is already in this library.");
    let kind: LibraryItemKind;
    let meta: LibraryFileItem["meta"] = { bytes: print.value.size, sha256: print.value.sha256 };
    if (fileClass === "font") {
      const names = yield* fontNamesOf(source);
      if (names === undefined) return notAdded("Not added: the font could not be read.");
      kind = "font";
      meta = { ...meta, family: names.family, weight: names.weight };
    } else if (fileClass === "audio") {
      const audio = yield* audioKind(source);
      if (audio === undefined) return notAdded("Not added: the file could not be read as audio.");
      kind = audio.kind;
      meta = { ...meta, durationMs: audio.durationMs };
    } else {
      kind = fileClass;
    }
    const folder = KIND_FOLDERS[kind];
    const name = yield* copyInto(source, path.join(folderOf(id), folder), folderOf(id)).pipe(
      Effect.option,
    );
    if (Option.isNone(name)) return notAdded("Not added: the file could not be copied.");
    const added: PendingItem = {
      kind,
      file: `${folder}/${name.value}`,
      name: path.basename(source),
      meta,
    };
    return { added } satisfies FileOutcome;
  });

  /** Gives each new item an id against the library as it is now, and saves it once. */
  const record = Effect.fn("LibraryService.record")(function* (
    id: string,
    pending: ReadonlyArray<PendingItem>,
  ) {
    return yield* locks.withLock(
      `library:${id}`,
      Effect.gen(function* () {
        const file = yield* readFile(id);
        const addedAt = yield* now;
        const taken = new Set(file.items.map((item) => item.id));
        const added: LibraryFileItem[] = [];
        for (const item of pending) {
          const stem = path.basename(item.file, path.extname(item.file));
          const itemId = uniqueId(`${item.kind}-${slugOf(stem, "item")}`, taken);
          taken.add(itemId);
          added.push({
            id: itemId,
            kind: item.kind,
            file: item.file,
            name: item.name,
            addedAt,
            meta: item.meta,
          });
        }
        const fonts = added.flatMap((item) =>
          item.kind === "font" && item.meta.family !== undefined
            ? [{ family: item.meta.family, file: item.file, weight: item.meta.weight ?? 400 }]
            : [],
        );
        const logos = added.flatMap((item) => (item.kind === "logo" ? [item.file] : []));
        yield* writeFile({
          ...file,
          brand: {
            ...file.brand,
            fonts: [...file.brand.fonts, ...fonts],
            logos: [...file.brand.logos, ...logos],
          },
          items: [...file.items, ...added],
        });
        return added;
      }),
    );
  });

  const addFiles: LibraryService["Service"]["addFiles"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const file = yield* readFile(input.id);
        const { files, notAdded } = yield* expand(input.paths);
        const known = new Set(file.items.map((item) => `${item.meta.sha256}:${item.meta.bytes}`));
        const total = files.length;
        // About a hundred progress events, however many files there are.
        const step = Math.max(1, Math.floor(total / 100));
        const pending: PendingItem[] = [];
        const added: LibraryFileItem[] = [];
        const refused: LibraryNotAdded[] = [...notAdded];
        // Copies are recorded in batches, so a stopped run keeps what it recorded; the copies of
        // its last unrecorded batch are removed when the stream ends early.
        const flush = Effect.uninterruptible(
          Effect.suspend(() =>
            pending.length === 0 ? Effect.succeed([]) : record(input.id, [...pending]),
          ).pipe(
            Effect.tap((items) =>
              Effect.sync(() => {
                added.push(...items);
                pending.length = 0;
              }),
            ),
          ),
        );
        const removeUnrecorded = Effect.suspend(() =>
          Effect.forEach(
            pending.splice(0),
            (item) =>
              fileSystem
                .remove(path.join(folderOf(input.id), item.file), { force: true })
                .pipe(Effect.ignore),
            { discard: true },
          ),
        );
        const perFile = Stream.fromIterable(files.entries()).pipe(
          Stream.mapEffect(([index, source]) =>
            addOne(input.id, source, known).pipe(
              Effect.tap((outcome) =>
                Effect.sync(() => {
                  if (outcome.added !== undefined) {
                    pending.push(outcome.added);
                    known.add(`${outcome.added.meta.sha256}:${outcome.added.meta.bytes}`);
                  }
                  if (outcome.notAdded !== undefined) refused.push(outcome.notAdded);
                }),
              ),
              // One file's copy and its place in `pending` happen together, so a stop between
              // them can never leave a copy the cleanup does not know about.
              Effect.uninterruptible,
              Effect.tap(() => (pending.length >= RECORD_BATCH ? flush : Effect.void)),
              Effect.as(index + 1),
            ),
          ),
          Stream.filter((done) => done % step === 0 || done === total),
          Stream.map((done): LibraryAddFilesEvent => ({ type: "progress", done, total })),
        );
        const finish = Stream.fromEffect(
          flush.pipe(
            Effect.map((): LibraryAddFilesEvent => ({
              type: "done",
              result: { added: [...added], notAdded: refused },
            })),
          ),
        );
        const start: LibraryAddFilesEvent = { type: "progress", done: 0, total };
        return Stream.make(start).pipe(
          Stream.concat(perFile),
          Stream.concat(finish),
          Stream.ensuring(removeUnrecorded),
        );
      }),
    ).pipe(Stream.withSpan("LibraryService.addFiles"));

  const itemOf = (file: LibraryFile, itemId: string) => {
    const item = file.items.find((entry) => entry.id === itemId);
    return item === undefined
      ? Effect.fail(
          fail("unknown-item", `There is no item "${itemId}" in the ${file.name} library.`),
        )
      : Effect.succeed(item);
  };

  /** The item's file gone from the record: its brand entry too. */
  const withoutFile = (file: LibraryFile, relative: string): LibraryFile => ({
    ...file,
    brand: {
      ...file.brand,
      fonts: file.brand.fonts.filter((font) => font.file !== relative),
      logos: file.brand.logos.filter((logo) => logo !== relative),
    },
  });

  const removeItem: LibraryService["Service"]["removeItem"] = Effect.fn(
    "LibraryService.removeItem",
  )(function* (input) {
    return yield* update(input.id, (file) =>
      Effect.gen(function* () {
        const item = yield* itemOf(file, input.itemId);
        // Only a file really inside the library is deleted; anything else is just forgotten.
        if ((yield* itemFile(file.id, item)) !== undefined) {
          yield* fileSystem
            .remove(path.join(folderOf(file.id), item.file), { force: true })
            .pipe(Effect.ignore);
        }
        const rest = withoutFile(file, item.file);
        return { ...rest, items: rest.items.filter((entry) => entry.id !== item.id) };
      }),
    );
  });

  const setBrandColours: LibraryService["Service"]["setBrandColours"] = Effect.fn(
    "LibraryService.setBrandColours",
  )(function* (input) {
    const colours = [...new Set(input.colours.map((colour) => colour.toUpperCase()))];
    return yield* update(input.id, (file) =>
      Effect.succeed({ ...file, brand: { ...file.brand, colours } }),
    );
  });

  const relink: LibraryService["Service"]["relink"] = Effect.fn("LibraryService.relink")(
    function* (input) {
      return yield* update(input.id, (file) =>
        Effect.gen(function* () {
          const item = yield* itemOf(file, input.itemId);
          const print = yield* MediaFiles.fingerprint(input.path).pipe(
            Effect.mapError(() => fail("unreadable", "That file could not be read.")),
          );
          if (print.sha256 !== item.meta.sha256 || print.size !== item.meta.bytes) {
            return yield* fail(
              "different-file",
              `That is not the missing ${item.name}, so it was not linked. Pick the moved file.`,
            );
          }
          const folder = folderOf(file.id);
          const real = yield* fileSystem
            .realPath(input.path)
            .pipe(Effect.orElseSucceed(() => input.path));
          const realFolder = yield* fileSystem
            .realPath(folder)
            .pipe(Effect.orElseSucceed(() => folder));
          // Moved within the library's own folder: record where it is now; otherwise copy it back.
          const relative = real.startsWith(realFolder + path.sep)
            ? path.relative(realFolder, real).split(path.sep).join("/")
            : yield* copyInto(input.path, path.join(folder, KIND_FOLDERS[item.kind]), folder).pipe(
                Effect.map((name) => `${KIND_FOLDERS[item.kind]}/${name}`),
                Effect.mapError(() =>
                  fail("copy-failed", "The file could not be copied into the library."),
                ),
              );
          if (!isLibraryRelativePath(relative)) {
            return yield* fail(
              "unreadable",
              `That file's name has a character the library cannot record, so ${item.name} was not linked. Rename it and try again.`,
            );
          }
          return {
            ...file,
            brand: {
              ...file.brand,
              fonts: file.brand.fonts.map((font) =>
                font.file === item.file ? { ...font, file: relative } : font,
              ),
              logos: file.brand.logos.map((logo) => (logo === item.file ? relative : logo)),
            },
            items: file.items.map((entry) =>
              entry.id === item.id ? { ...entry, file: relative } : entry,
            ),
          };
        }),
      );
    },
  );

  /** A plain copy into `library/<kind folder>/`; the same file already there is reused. */
  const copyIntoProject = Effect.fn("LibraryService.copyIntoProject")(
    function* (root: string, source: string, item: LibraryFileItem) {
      const relativeFolder = `${LIBRARY_COPIES_DIR}/${KIND_FOLDERS[item.kind]}`;
      const folder = path.join(root, LIBRARY_COPIES_DIR, KIND_FOLDERS[item.kind]);
      yield* makeFolderInside(
        root,
        folder,
        "The project's library folder leads outside the project.",
      );
      const existing = yield* fileSystem
        .readDirectory(folder)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      for (const name of existing) {
        const print = yield* MediaFiles.fingerprint(path.join(folder, name)).pipe(Effect.option);
        if (
          Option.isSome(print) &&
          print.value.sha256 === item.meta.sha256 &&
          print.value.size === item.meta.bytes
        ) {
          return `${relativeFolder}/${name}`;
        }
      }
      const name = yield* copyInto(source, folder, root);
      return `${relativeFolder}/${name}`;
    },
    Effect.mapError(() => fail("copy-failed", "The file could not be copied into the project.")),
  );

  const useItem: LibraryService["Service"]["useItem"] = Effect.fn("LibraryService.useItem")(
    function* (input) {
      const root = yield* projectRoot(input.projectId);
      // The link is read now, not when the chat started: an open chat never reaches a library
      // the project no longer links.
      const library = yield* forProject(input.projectId, input.chatLibraryId);
      const item = yield* itemOf(library, input.itemId);
      const state = library.items.find((entry) => entry.id === item.id)?.state;
      if (state === "missing") {
        return yield* fail(
          "unreadable",
          `${item.name} is missing from the ${library.name} library. Ask the user to find it on the Libraries page.`,
        );
      }
      const source = yield* itemFile(library.id, item);
      if (source === undefined) {
        return yield* fail(
          "unreadable",
          `${item.name} is missing from the ${library.name} library. Ask the user to find it on the Libraries page.`,
        );
      }
      if (item.kind === "music" || item.kind === "sound") {
        const imported = yield* media
          .import({
            projectId: input.projectId,
            sourcePath: source,
            mode: "copy",
            origin: input.origin ?? "agent",
            label: item.name,
            reply: input.reply,
          })
          .pipe(Effect.mapError((error) => fail("import-failed", error.explanation)));
        return { kind: item.kind, mediaId: imported.mediaId } satisfies LibraryUseResult;
      }
      return {
        kind: item.kind,
        path: yield* copyIntoProject(root, source, item),
      } satisfies LibraryUseResult;
    },
  );

  const setColour: LibraryService["Service"]["setColour"] = Effect.fn("LibraryService.setColour")(
    function* (input) {
      return yield* update(input.id, (file) =>
        Effect.succeed({ ...file, colour: input.colour.toUpperCase() }),
      );
    },
  );

  const renameItem: LibraryService["Service"]["renameItem"] = Effect.fn(
    "LibraryService.renameItem",
  )(function* (input) {
    return yield* update(input.id, (file) =>
      Effect.gen(function* () {
        const item = yield* itemOf(file, input.itemId);
        return {
          ...file,
          items: file.items.map((entry) =>
            entry.id === item.id ? { ...entry, name: input.name } : entry,
          ),
        };
      }),
    );
  });

  const locate: LibraryService["Service"]["locate"] = Effect.fn("LibraryService.locate")(
    function* (input) {
      const file = yield* readFile(input.id);
      if (input.itemId === undefined) return { path: folderOf(file.id) };
      const item = yield* itemOf(file, input.itemId);
      const real = yield* itemFile(file.id, item);
      if (real === undefined) {
        return yield* fail("unreadable", `${item.name} is missing from the ${file.name} library.`);
      }
      return { path: real };
    },
  );

  return LibraryService.of({
    list,
    get,
    create,
    rename,
    delete: remove,
    addFiles,
    removeItem,
    setBrandColours,
    relink,
    linkProject,
    linkedProjects,
    projectLink,
    forProject,
    useItem,
    setColour,
    renameItem,
    locate,
  });
});

export const layer = Layer.effect(LibraryService, make);
