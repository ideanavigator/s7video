// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A project's review comments (S7V-081): `.s7comments/comments.json`, outside `edit.json`, the
 * history store and git, so a comment never makes a version or an undo step. A comment's place
 * on the timeline is worked out on every read, against the edit as it is now.
 *
 * Lock order is always this service's lock, then the edit service's; never the reverse.
 */
import {
  COMMENTS_FILE_VERSION,
  COMMENTS_PER_PROJECT_MAX,
  COMMENT_STILL_MAX_BYTES,
  type CommentAnnotation,
  type CommentAuthor,
  type CommentId,
  type CommentPlace,
  type CommentRecord,
  type CommentStill,
  type CommentView,
  CommentsError,
  CommentsFile,
  type CommentsSnapshot,
  commentStillPath,
  type EditSnapshot,
  type EditUnavailableError,
  type EditVersion,
  type MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type AnchorTimeline,
  anchorTimelineOf,
  commentAnchorAt,
  resolveCommentAnchor,
} from "@t3tools/shared/commentAnchors";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { openMediaFile } from "../assets/MediaFile.ts";
import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { COMMENTS_DIR } from "../edit/EditProjectLayout.ts";
import * as ProjectService from "../project/ProjectService.ts";

const COMMENTS_FILE = "comments.json";
const DAMAGED_FILE_PREFIX = `${COMMENTS_FILE}.bad-`;
/** Saved versions whose placements are kept in memory for "cut in vN"; their objects never change. */
const TIMELINE_CACHE_MAX = 1000;

export const DAMAGED_COMMENTS_WARNING =
  "The saved comments could not be read, so the list starts again. The old file was kept in the project's .s7comments folder.";

export class CommentService extends Context.Service<
  CommentService,
  {
    /** Every comment, oldest first, with its place in the current edit. */
    readonly list: (projectId: ProjectId) => Effect.Effect<CommentsSnapshot, CommentsError>;
    /** The list now, then again after every change to the comments or to the edit. */
    readonly subscribe: (projectId: ProjectId) => Stream.Stream<CommentsSnapshot, CommentsError>;
    /** A comment on the clip frame that plays at `timelineFrame` in the edit at `baseRevision`. */
    readonly create: (
      projectId: ProjectId,
      input: {
        readonly timelineFrame: number;
        readonly baseRevision: number;
        readonly note: string;
        readonly annotation?: CommentAnnotation | undefined;
        /**
         * The annotated frame as a base64 PNG. One that is not a PNG, is too big or can't be
         * written is left out: the comment is saved with no `stillPath`.
         */
        readonly stillPng?: string | undefined;
        readonly author?: CommentAuthor | undefined;
      },
    ) => Effect.Effect<CommentView, CommentsError>;
    /** A comment's saved picture as a base64 PNG; `no-picture` when it has none or it is gone. */
    readonly still: (
      projectId: ProjectId,
      commentId: CommentId,
    ) => Effect.Effect<CommentStill, CommentsError>;
    /** Changes the note or the drawing (null removes it) of a comment that is still open. */
    readonly update: (
      projectId: ProjectId,
      commentId: CommentId,
      changes: {
        readonly note?: string | undefined;
        readonly annotation?: CommentAnnotation | null | undefined;
      },
    ) => Effect.Effect<CommentView, CommentsError>;
    readonly remove: (
      projectId: ProjectId,
      commentId: CommentId,
    ) => Effect.Effect<void, CommentsError>;
    /**
     * Marks open comments as sent in one message. Comments already sent, closed or gone are left
     * alone, so a second send changes nothing; only a sent comment the assistant left open is
     * marked again, in a message other than its last, and its reason goes. Returns the ones it
     * marked. Server-side only.
     */
    readonly markSent: (
      projectId: ProjectId,
      commentIds: ReadonlyArray<CommentId>,
      message: { readonly threadId: ThreadId; readonly messageId: MessageId },
    ) => Effect.Effect<ReadonlyArray<CommentView>, CommentsError>;
    /**
     * Resolves an open or sent comment; the assistant only one that was sent to it. `reply` is
     * the assistant's reply that did it. `deliveredIn` is a message that carried a comment the
     * store still lists as open (the sent mark is best-effort): the comment is marked sent in it
     * and then resolved.
     */
    readonly resolve: (
      projectId: ProjectId,
      commentId: CommentId,
      resolution: {
        readonly by: CommentAuthor;
        readonly note?: string | undefined;
        readonly reply?: { readonly threadId: ThreadId; readonly runId: RunId } | undefined;
        readonly deliveredIn?:
          | { readonly threadId: ThreadId; readonly messageId: MessageId }
          | undefined;
      },
    ) => Effect.Effect<CommentView, CommentsError>;
    /**
     * The assistant could not do a sent comment (S7V-123): it stays sent, with the reason and the
     * reply that gave it. `deliveredIn` works as in `resolve`. The creator's reopen, a send in
     * another message, a resolve or a dismiss clears it.
     */
    readonly leaveOpen: (
      projectId: ProjectId,
      commentId: CommentId,
      reason: {
        readonly note: string;
        readonly reply?: { readonly threadId: ThreadId; readonly runId: RunId } | undefined;
        readonly deliveredIn?:
          | { readonly threadId: ThreadId; readonly messageId: MessageId }
          | undefined;
      },
    ) => Effect.Effect<CommentView, CommentsError>;
    /**
     * A resolved or dismissed comment, or a sent one the assistant left open, becomes open again;
     * the left-open reason is cleared. Any other sent comment is refused.
     */
    readonly reopen: (
      projectId: ProjectId,
      commentId: CommentId,
    ) => Effect.Effect<CommentView, CommentsError>;
    readonly dismiss: (
      projectId: ProjectId,
      commentId: CommentId,
    ) => Effect.Effect<CommentView, CommentsError>;
  }
>()("t3/comments/CommentService") {}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeFile = Schema.decodeUnknownOption(CommentsFile);

const fileContents = (file: CommentsFile) => `${JSON.stringify(file, null, 2)}\n`;

const emptyFile = (revision: number): CommentsFile => ({
  format: "s7comments",
  version: COMMENTS_FILE_VERSION,
  revision,
  comments: [],
});

/** A file some newer app wrote: it is left exactly as it is. */
const isNewerFormat = (parsed: unknown) =>
  typeof parsed === "object" &&
  parsed !== null &&
  (parsed as { format?: unknown }).format === "s7comments" &&
  typeof (parsed as { version?: unknown }).version === "number" &&
  (parsed as { version: number }).version > COMMENTS_FILE_VERSION;

const parseFile = (text: string): CommentsFile | "newer" | "damaged" => {
  const parsed = decodeJson(text);
  if (Option.isNone(parsed)) return "damaged";
  if (isNewerFormat(parsed.value)) return "newer";
  const file = decodeFile(parsed.value);
  if (Option.isNone(file)) return "damaged";
  const ids = new Set(file.value.comments.map((comment) => comment.id));
  return ids.size === file.value.comments.length ? file.value : "damaged";
};

/** A comment without the assistant's "left open" reason. */
const withoutLeftOpen = ({ leftOpen: _leftOpen, ...rest }: CommentRecord): CommentRecord => rest;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const isPng = (bytes: Uint8Array) =>
  bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, at) => bytes[at] === byte);

/** The picture's bytes, or undefined for anything that is not a PNG of a sane size. */
const decodeStill = (stillPng: string | undefined): Uint8Array | undefined => {
  if (stillPng === undefined) return undefined;
  const decoded = Base64.decode(stillPng);
  if (Result.isFailure(decoded)) return undefined;
  const bytes = decoded.success;
  return bytes.length <= COMMENT_STILL_MAX_BYTES && isPng(bytes) ? bytes : undefined;
};

const isReason = (error: unknown, tag: PlatformError.SystemErrorTag) =>
  PlatformError.isPlatformError(error) && error.reason._tag === tag;

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const projects = yield* ProjectService.ProjectService;
  const edits = yield* EditDocumentService.EditDocumentService;

  // One writer per project; keyed by the resolved root so two ids for one folder share it.
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (root: string) => {
    let lock = locks.get(root);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(root, lock);
    }
    return lock;
  };
  const changes = yield* PubSub.unbounded<string>();
  /** The file as last read or written, by root: its exact text shows a change made outside. */
  const known = new Map<string, { readonly text: string | null; readonly file: CommentsFile }>();
  const timelines = new Map<string, AnchorTimeline>();

  const failure = (projectId: ProjectId, reason: CommentsError["reason"], explanation: string) =>
    new CommentsError({ projectId, reason, explanation });

  const editFailure = (projectId: ProjectId) => (error: EditUnavailableError) =>
    failure(
      projectId,
      error.reason === "unknown-project" ||
        error.reason === "not-an-edit-project" ||
        error.reason === "unsupported-version"
        ? error.reason
        : "edit-unavailable",
      error.explanation,
    );

  const resolveRoot = Effect.fnUntraced(function* (projectId: ProjectId) {
    const project = yield* projects
      .getById(projectId)
      .pipe(
        Effect.mapError(() => failure(projectId, "unreadable", "Could not look up this project.")),
      );
    if (Option.isNone(project)) {
      return yield* failure(projectId, "unknown-project", "This project no longer exists.");
    }
    return path.resolve(project.value.workspaceRoot);
  });

  const readEdit = (projectId: ProjectId) =>
    edits.read(projectId).pipe(Effect.mapError(editFailure(projectId)));

  /**
   * Temp file in the same folder, fsync, rename, fsync the folder: a crash leaves the old file or
   * the new one (as `EditDocumentService.writeAtomic`).
   */
  const writeAtomic = Effect.fnUntraced(function* (file: string, contents: string) {
    const id = yield* crypto.randomUUIDv4();
    const folder = path.dirname(file);
    const temp = path.join(folder, `.${path.basename(file)}.${id}.tmp`);
    yield* Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fileSystem.open(temp, { flag: "w" });
          yield* handle.writeAll(new TextEncoder().encode(contents));
          yield* handle.sync;
        }),
      );
      yield* fileSystem.rename(temp, file);
    }).pipe(Effect.onError(() => fileSystem.remove(temp, { force: true }).pipe(Effect.ignore)));
    yield* Effect.scoped(
      fileSystem.open(folder, { flag: "r" }).pipe(Effect.flatMap((handle) => handle.sync)),
    ).pipe(Effect.ignore);
  });

  /**
   * The comments file, read again whenever its text differs from what this service last saw (a
   * hand edit, a restore from a backup). A file that does not hold valid comments is moved aside
   * as `comments.json.bad-<time>` and the list starts empty, with a warning. Callers hold the lock.
   */
  const load = Effect.fnUntraced(function* (projectId: ProjectId, root: string) {
    const file = path.join(root, COMMENTS_DIR, COMMENTS_FILE);
    const text = yield* fileSystem.readFileString(file).pipe(
      Effect.catchIf(
        (error) => isReason(error, "NotFound"),
        () => Effect.succeed(null),
      ),
      Effect.mapError(() => failure(projectId, "unreadable", "Could not read the comments.")),
    );
    const last = known.get(root);
    if (last !== undefined && last.text === text) return last.file;
    if (text === null) {
      const empty = emptyFile(last?.file.revision ?? 0);
      known.set(root, { text, file: empty });
      return empty;
    }
    const parsed = parseFile(text);
    if (parsed === "newer") {
      return yield* failure(
        projectId,
        "unsupported-version",
        "These comments were saved by a newer version of the app. Update the app to see them.",
      );
    }
    if (parsed !== "damaged") {
      // The revision never goes back, so a client can tell a newer list from an older one.
      const file = { ...parsed, revision: Math.max(parsed.revision, last?.file.revision ?? 0) };
      known.set(root, { text, file });
      return file;
    }
    const aside = path.join(
      root,
      COMMENTS_DIR,
      `${DAMAGED_FILE_PREFIX}${yield* Clock.currentTimeMillis}`,
    );
    yield* fileSystem
      .rename(file, aside)
      .pipe(
        Effect.mapError(() =>
          failure(
            projectId,
            "unreadable",
            "The saved comments are damaged and could not be moved.",
          ),
        ),
      );
    yield* Effect.logWarning("comments.json was damaged; kept it aside and started again", {
      projectId,
      aside,
    });
    const empty = emptyFile((last?.file.revision ?? 0) + 1);
    known.set(root, { text: null, file: empty });
    yield* PubSub.publish(changes, root);
    return empty;
  });

  /**
   * The warning is read off the folder, not kept in memory, so it survives a restart: a damaged
   * file was put aside and no comment has been saved since. Call after `load`, under the lock.
   */
  const damagedWarning = Effect.fnUntraced(function* (root: string) {
    if (known.get(root)?.text !== null) return undefined;
    const names = yield* fileSystem
      .readDirectory(path.join(root, COMMENTS_DIR))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    return names.some((name) => name.startsWith(DAMAGED_FILE_PREFIX))
      ? DAMAGED_COMMENTS_WARNING
      : undefined;
  });

  /** Saves a comment's picture whole or not at all; false when it could not be written. */
  const writeStill = Effect.fnUntraced(function* (
    root: string,
    relativePath: string,
    bytes: Uint8Array,
  ) {
    const file = path.join(root, relativePath);
    const temp = `${file}.tmp`;
    return yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
      yield* fileSystem
        .writeFileString(path.join(root, COMMENTS_DIR, ".gitignore"), "*\n", { flag: "wx" })
        .pipe(
          Effect.catchIf(
            (error) => isReason(error, "AlreadyExists"),
            () => Effect.void,
          ),
        );
      yield* fileSystem.writeFile(temp, bytes);
      yield* fileSystem.rename(temp, file);
      return true;
    }).pipe(
      Effect.catch(() =>
        fileSystem.remove(temp, { force: true }).pipe(Effect.ignore, Effect.as(false)),
      ),
    );
  });

  /** Writes the next revision and tells subscribers. Callers hold the lock. */
  const save = Effect.fnUntraced(function* (
    projectId: ProjectId,
    root: string,
    current: CommentsFile,
    comments: ReadonlyArray<CommentRecord>,
  ) {
    const next: CommentsFile = { ...current, revision: current.revision + 1, comments };
    const text = fileContents(next);
    const folder = path.join(root, COMMENTS_DIR);
    yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(folder, { recursive: true });
      // The folder ignores itself, so it stays out of git whatever the project's own rules say.
      yield* fileSystem
        .writeFileString(path.join(folder, ".gitignore"), "*\n", { flag: "wx" })
        .pipe(
          Effect.catchIf(
            (error) => isReason(error, "AlreadyExists"),
            () => Effect.void,
          ),
        );
      yield* writeAtomic(path.join(folder, COMMENTS_FILE), text);
    }).pipe(
      Effect.mapError(() =>
        failure(projectId, "write-failed", "Could not save the comment. Nothing changed."),
      ),
    );
    known.set(root, { text, file: next });
    yield* PubSub.publish(changes, root);
    return next;
  });

  /**
   * "Cut in vN" for comments the current edit no longer shows: the version after the newest saved
   * one that still shows the moment. Unknown (no entry) when no saved version shows it.
   */
  const cutVersions = Effect.fnUntraced(function* (
    projectId: ProjectId,
    cut: ReadonlyArray<CommentRecord>,
  ) {
    if (cut.length === 0) return new Map<string, number>();
    return yield* edits
      .withVersionEdits(projectId, (versions) =>
        Effect.gen(function* () {
          const found = new Map<string, number>();
          let waiting = [...cut];
          let newer: number | undefined;
          for (const version of versions) {
            // The moment cannot have been cut before the comment was made.
            waiting = waiting.filter(
              (comment) =>
                comment.anchor.version === undefined || version.n >= comment.anchor.version,
            );
            if (waiting.length === 0) break;
            let timeline = timelines.get(version.objectId);
            if (timeline === undefined) {
              const document = yield* version.document.pipe(Effect.option);
              if (Option.isNone(document)) break;
              timeline = anchorTimelineOf(document.value);
              if (timelines.size >= TIMELINE_CACHE_MAX) timelines.clear();
              timelines.set(version.objectId, timeline);
            }
            const shown = timeline;
            const still: CommentRecord[] = [];
            for (const comment of waiting) {
              if ("cut" in resolveCommentAnchor(shown, comment.anchor)) still.push(comment);
              else if (newer !== undefined) found.set(comment.id, newer);
            }
            waiting = still;
            newer = version.n;
          }
          return found;
        }),
      )
      .pipe(Effect.orElseSucceed(() => new Map<string, number>()));
  });

  /**
   * "Fixed in vN": the newest version made by the reply that resolved the comment. It is looked
   * up, not stored, because the reply may change the edit after it resolves, or not at all.
   */
  const fixVersions = Effect.fnUntraced(function* (
    projectId: ProjectId,
    comments: ReadonlyArray<CommentRecord>,
  ) {
    const found = new Map<string, number>();
    const byReply = comments.filter((comment) => comment.resolution?.runId !== undefined);
    if (byReply.length === 0) return found;
    const versions = yield* edits
      .versions(projectId)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<EditVersion> => []));
    for (const comment of byReply) {
      const { threadId, runId } = comment.resolution!;
      const made = versions
        .filter((version) => version.threadId === threadId && version.runId === runId)
        .map((version) => version.n);
      if (made.length > 0) found.set(comment.id, Math.max(...made));
    }
    return found;
  });

  const viewsOf = Effect.fnUntraced(function* (
    projectId: ProjectId,
    edit: EditSnapshot,
    comments: ReadonlyArray<CommentRecord>,
  ) {
    const timeline = anchorTimelineOf(edit.document);
    const placed = comments.map((comment) => ({
      comment,
      place: resolveCommentAnchor(timeline, comment.anchor),
    }));
    const cutIn = yield* cutVersions(
      projectId,
      placed.filter((view) => "cut" in view.place).map((view) => view.comment),
    );
    const fixedIn = yield* fixVersions(projectId, comments);
    return placed.map(({ comment, place }): CommentView => {
      const version = cutIn.get(comment.id);
      const shown: CommentPlace =
        "cut" in place && version !== undefined ? { cut: true, cutInVersion: version } : place;
      const fixed = fixedIn.get(comment.id);
      return { comment, place: shown, ...(fixed === undefined ? {} : { fixedInVersion: fixed }) };
    });
  });

  const list: CommentService["Service"]["list"] = Effect.fn("CommentService.list")(
    function* (projectId) {
      const root = yield* resolveRoot(projectId);
      const edit = yield* readEdit(projectId);
      const { file, warning } = yield* lockFor(root).withPermit(
        Effect.gen(function* () {
          const file = yield* load(projectId, root);
          return { file, warning: yield* damagedWarning(root) };
        }),
      );
      return {
        revision: file.revision,
        editRevision: edit.revision,
        comments: yield* viewsOf(projectId, edit, file.comments),
        ...(warning === undefined ? {} : { warning }),
      };
    },
  );

  const subscribe: CommentService["Service"]["subscribe"] = (projectId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const root = yield* resolveRoot(projectId);
        // Subscribe before the first read, so no change in between is lost.
        const ours = Stream.fromSubscription(yield* PubSub.subscribe(changes)).pipe(
          Stream.filter((changed) => changed === root),
        );
        // The edit's stream starts with the current edit, which gives the first list.
        const editChanges = edits
          .subscribe(projectId)
          .pipe(Stream.mapError(editFailure(projectId)));
        return Stream.merge(editChanges.pipe(Stream.map(() => undefined)), ours).pipe(
          Stream.mapEffect(() => list(projectId)),
        );
      }),
    );

  /** One change to the comment list, under the lock; `change` returns the new list and a result. */
  const mutate = Effect.fnUntraced(function* <A>(
    projectId: ProjectId,
    step: (
      comments: ReadonlyArray<CommentRecord>,
      root: string,
    ) => Effect.Effect<
      | { readonly comments: ReadonlyArray<CommentRecord>; readonly result: A }
      | { readonly unchanged: A },
      CommentsError
    >,
  ) {
    const root = yield* resolveRoot(projectId);
    return yield* lockFor(root).withPermit(
      Effect.gen(function* () {
        const file = yield* load(projectId, root);
        const outcome = yield* step(file.comments, root);
        if ("unchanged" in outcome) return outcome.unchanged;
        yield* save(projectId, root, file, outcome.comments);
        return outcome.result;
      }),
    );
  });

  const viewOf = Effect.fnUntraced(function* (projectId: ProjectId, comment: CommentRecord) {
    const edit = yield* readEdit(projectId);
    return (yield* viewsOf(projectId, edit, [comment]))[0]!;
  });

  /** Replaces one comment with `next(comment)`, which may refuse. */
  const change = Effect.fnUntraced(function* (
    projectId: ProjectId,
    commentId: CommentId,
    next: (comment: CommentRecord) => Effect.Effect<CommentRecord, CommentsError>,
  ) {
    const changed = yield* mutate(projectId, (comments) =>
      Effect.gen(function* () {
        const index = comments.findIndex((comment) => comment.id === commentId);
        if (index === -1) {
          return yield* failure(projectId, "unknown-comment", "That comment no longer exists.");
        }
        const result = yield* next(comments[index]!);
        return { comments: comments.with(index, result), result };
      }),
    );
    return yield* viewOf(projectId, changed);
  });

  const cleanNote = Effect.fnUntraced(function* (projectId: ProjectId, note: string) {
    const trimmed = note.trim();
    if (trimmed === "") {
      return yield* failure(projectId, "empty-note", "Write a note for the comment.");
    }
    return trimmed;
  });

  const wrongState = (projectId: ProjectId, explanation: string) =>
    failure(projectId, "wrong-state", explanation);

  const create: CommentService["Service"]["create"] = Effect.fn("CommentService.create")(
    function* (projectId, input) {
      const note = yield* cleanNote(projectId, input.note);
      const id = yield* crypto
        .randomUUIDv4()
        .pipe(
          Effect.mapError(() =>
            failure(projectId, "write-failed", "Could not save the comment. Nothing changed."),
          ),
        );
      const createdAt = yield* Clock.currentTimeMillis;
      const picture = decodeStill(input.stillPng);
      const created = yield* mutate(projectId, (comments, root) =>
        Effect.gen(function* () {
          if (comments.length >= COMMENTS_PER_PROJECT_MAX) {
            return yield* failure(
              projectId,
              "too-many",
              `A project holds at most ${COMMENTS_PER_PROJECT_MAX} comments. Remove some first.`,
            );
          }
          // Read inside the lock, so the anchor is taken from the edit the comment is saved against.
          const edit = yield* readEdit(projectId);
          if (edit.revision !== input.baseRevision) {
            return yield* failure(
              projectId,
              "edit-changed",
              "The edit changed while you were writing. Check the moment and save the comment again.",
            );
          }
          const anchor = commentAnchorAt(anchorTimelineOf(edit.document), input.timelineFrame);
          if (anchor === undefined) {
            return yield* failure(
              projectId,
              "no-clip",
              "There is no clip at this moment. Move to a moment with a clip and comment there.",
            );
          }
          // Written before the list names it, so a listed picture always exists; a comment
          // refused above writes none, and a failed write only leaves the comment without one.
          const stillSaved =
            picture !== undefined && (yield* writeStill(root, commentStillPath(id), picture));
          const result: CommentRecord = {
            id,
            createdAt,
            author: input.author ?? "you",
            note,
            ...(input.annotation === undefined || input.annotation.length === 0
              ? {}
              : { annotation: input.annotation }),
            anchor: {
              ...anchor,
              ...(edit.version === undefined ? {} : { version: edit.version }),
            },
            state: "open",
            ...(stillSaved ? { stillPath: commentStillPath(id) } : {}),
          };
          return { comments: [...comments, result], result };
        }),
      ).pipe(
        // The list was not saved, so nothing names the picture: it goes too.
        Effect.tapError(() =>
          picture === undefined
            ? Effect.void
            : resolveRoot(projectId).pipe(
                Effect.flatMap((root) =>
                  fileSystem.remove(path.join(root, commentStillPath(id)), { force: true }),
                ),
                Effect.ignore,
              ),
        ),
      );
      return {
        comment: created,
        place: { timelineFrame: created.anchor.timelineFrame, itemId: created.anchor.itemId },
      };
    },
  );

  const still: CommentService["Service"]["still"] = Effect.fn("CommentService.still")(
    function* (projectId, commentId) {
      const noPicture = failure(projectId, "no-picture", "This comment has no picture.");
      const root = yield* resolveRoot(projectId);
      const listed = yield* lockFor(root).withPermit(load(projectId, root));
      const comment = listed.comments.find((entry) => entry.id === commentId);
      if (comment === undefined) {
        return yield* failure(projectId, "unknown-comment", "That comment no longer exists.");
      }
      if (comment.stillPath === undefined) return yield* noPicture;
      // Read as the asset routes read: from the real path, no link followed, and only a PNG.
      const bytes = yield* Effect.scoped(
        Effect.gen(function* () {
          const realRoot = yield* fileSystem.realPath(root);
          const opened = yield* openMediaFile(path.join(realRoot, commentStillPath(commentId)));
          if (opened === null || opened.info.size > BigInt(COMMENT_STILL_MAX_BYTES)) {
            return undefined;
          }
          return new Uint8Array(yield* Effect.promise(() => opened.handle.readFile()));
        }),
      ).pipe(Effect.orElseSucceed(() => undefined));
      if (bytes === undefined || !isPng(bytes)) return yield* noPicture;
      return { pngBase64: Base64.encode(bytes) };
    },
  );

  const update: CommentService["Service"]["update"] = Effect.fn("CommentService.update")(
    function* (projectId, commentId, changes) {
      const note =
        changes.note === undefined ? undefined : yield* cleanNote(projectId, changes.note);
      return yield* change(projectId, commentId, (comment) => {
        if (comment.state !== "open") {
          return Effect.fail(
            wrongState(projectId, "Only a comment that has not been sent can be changed."),
          );
        }
        const { annotation: drawn, ...rest } = comment;
        const annotation = changes.annotation === undefined ? drawn : changes.annotation;
        return Effect.succeed({
          ...rest,
          ...(note === undefined ? {} : { note }),
          ...(annotation === undefined || annotation === null || annotation.length === 0
            ? {}
            : { annotation }),
        });
      });
    },
  );

  const remove: CommentService["Service"]["remove"] = Effect.fn("CommentService.remove")(
    function* (projectId, commentId) {
      const root = yield* mutate(projectId, (comments, root) =>
        Effect.gen(function* () {
          if (!comments.some((comment) => comment.id === commentId)) {
            return yield* failure(projectId, "unknown-comment", "That comment no longer exists.");
          }
          return {
            comments: comments.filter((comment) => comment.id !== commentId),
            result: root,
          };
        }),
      );
      // Its picture goes only once the list is saved without it, so a failed save loses nothing.
      // The path comes from the id, never from the stored text.
      yield* fileSystem
        .remove(path.join(root, commentStillPath(commentId)), { force: true })
        .pipe(Effect.ignore);
    },
  );

  const markSent: CommentService["Service"]["markSent"] = Effect.fn("CommentService.markSent")(
    function* (projectId, commentIds, message) {
      const at = yield* Clock.currentTimeMillis;
      const wanted = new Set<string>(commentIds);
      const marked = yield* mutate(projectId, (comments) => {
        const result: CommentRecord[] = [];
        const next = comments.map((comment) => {
          if (!wanted.has(comment.id)) return comment;
          // Sent again after the assistant left it open: a new ask, so the old reason goes.
          const again =
            comment.state === "sent" &&
            comment.leftOpen !== undefined &&
            comment.sent?.messageId !== message.messageId;
          if (comment.state !== "open" && !again) return comment;
          const sent: CommentRecord = {
            ...withoutLeftOpen(comment),
            state: "sent",
            sent: { ...message, at },
          };
          result.push(sent);
          return sent;
        });
        return Effect.succeed(
          result.length === 0 ? { unchanged: result } : { comments: next, result },
        );
      });
      if (marked.length === 0) return [];
      return yield* viewsOf(projectId, yield* readEdit(projectId), marked);
    },
  );

  const resolve: CommentService["Service"]["resolve"] = Effect.fn("CommentService.resolve")(
    function* (projectId, commentId, resolution) {
      const at = yield* Clock.currentTimeMillis;
      return yield* change(projectId, commentId, (comment) => {
        if (comment.state !== "open" && comment.state !== "sent") {
          return Effect.fail(wrongState(projectId, "This comment is already closed."));
        }
        const delivered = comment.state === "sent" || resolution.deliveredIn !== undefined;
        if (resolution.by === "assistant" && !delivered) {
          return Effect.fail(
            wrongState(projectId, "The assistant can only resolve a comment that was sent to it."),
          );
        }
        return Effect.succeed({
          ...withoutLeftOpen(comment),
          // A delivered comment the store missed is marked sent now, in the message that had it.
          ...(comment.state === "open" && resolution.deliveredIn !== undefined
            ? { sent: { ...resolution.deliveredIn, at } }
            : {}),
          state: "resolved" as const,
          resolution: {
            by: resolution.by,
            at,
            ...resolution.reply,
            note: (resolution.note ?? "").trim(),
          },
        });
      });
    },
  );

  const leaveOpen: CommentService["Service"]["leaveOpen"] = Effect.fn("CommentService.leaveOpen")(
    function* (projectId, commentId, reason) {
      const at = yield* Clock.currentTimeMillis;
      return yield* change(projectId, commentId, (comment) => {
        const delivered =
          comment.state === "sent" ||
          (comment.state === "open" && reason.deliveredIn !== undefined);
        if (!delivered) {
          return Effect.fail(
            wrongState(
              projectId,
              comment.state === "open"
                ? "The assistant can only leave open a comment that was sent to it."
                : "This comment is already closed.",
            ),
          );
        }
        return Effect.succeed({
          ...comment,
          ...(comment.state === "open" && reason.deliveredIn !== undefined
            ? { sent: { ...reason.deliveredIn, at } }
            : {}),
          state: "sent" as const,
          leftOpen: { at, ...reason.reply, note: reason.note.trim() },
        });
      });
    },
  );

  const reopen: CommentService["Service"]["reopen"] = Effect.fn("CommentService.reopen")(
    function* (projectId, commentId) {
      const reopenedAt = yield* Clock.currentTimeMillis;
      return yield* change(projectId, commentId, (comment) => {
        const leftOpen = comment.state === "sent" && comment.leftOpen !== undefined;
        if (comment.state !== "resolved" && comment.state !== "dismissed" && !leftOpen) {
          return Effect.fail(wrongState(projectId, "This comment is already open."));
        }
        const { resolution: _resolution, leftOpen: _leftOpen, ...rest } = comment;
        return Effect.succeed({ ...rest, state: "open" as const, reopenedAt });
      });
    },
  );

  const dismiss: CommentService["Service"]["dismiss"] = Effect.fn("CommentService.dismiss")(
    function* (projectId, commentId) {
      return yield* change(projectId, commentId, (comment) =>
        comment.state === "open" || comment.state === "sent"
          ? Effect.succeed({ ...withoutLeftOpen(comment), state: "dismissed" as const })
          : Effect.fail(wrongState(projectId, "This comment is already closed.")),
      );
    },
  );

  return CommentService.of({
    list,
    subscribe,
    create,
    update,
    remove,
    markSent,
    resolve,
    leaveOpen,
    reopen,
    dismiss,
    still,
  });
});

export const layer = Layer.effect(CommentService, make);
