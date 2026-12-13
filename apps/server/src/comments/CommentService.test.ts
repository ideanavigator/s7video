// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Assertions read the project folder directly.
/** S7V-081: the comment store beside a real edit and its history, in a temp project. */
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  COMMENTS_PER_PROJECT_MAX,
  commentStillPath,
  type CommentsSnapshot,
  type EditOp,
  MessageId,
  RunId,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as EditDocumentService from "../edit/EditDocumentService.ts";
import { historyObjects, isIgnored, layerEditTest } from "../edit/editHarness.testkit.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as CommentService from "./CommentService.ts";

const media = {
  id: "cam",
  kind: "video",
  path: "assets/cam.mp4",
  fingerprint: { sha256: "ab".repeat(32), size: 4096 },
  probe: { durationFrames: 900, hasVideo: true, hasAudio: true },
} as const;

const keep = (ranges: ReadonlyArray<readonly [number, number]>): EditOp => ({
  _tag: "setKeepRanges",
  trackId: "V1",
  mediaId: "cam",
  ranges: ranges.map(([at, duration]) => ({ in: at, duration })),
});

interface Project {
  readonly projectId: ProjectId;
  readonly root: string;
  readonly edits: EditDocumentService.EditDocumentService["Service"];
  readonly comments: CommentService.CommentService["Service"];
}

/** A project whose edit (v1) plays the clip's first 300 frames. */
const withProject = <A, E>(
  body: (project: Project) => Effect.Effect<A, E, Layer.Services<typeof CommentService.layer>>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-comments-" });
    return yield* Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const created = yield* folders.createNamedProject({ name: "Comments test" });
      const edits = yield* EditDocumentService.EditDocumentService;
      const initial = yield* edits.read(created.projectId);
      yield* edits.apply(
        created.projectId,
        [
          { _tag: "putMedia", media },
          { _tag: "addTrack", track: { kind: "video", id: "V1", items: [] } },
          keep([[0, 300]]),
        ],
        { origin: "timeline", baseRevision: initial.revision },
      );
      return yield* body({
        projectId: created.projectId,
        root: created.workspaceRoot,
        edits,
        comments: yield* CommentService.CommentService,
      });
    }).pipe(Effect.provide(CommentService.layer.pipe(Layer.provideMerge(layerEditTest(baseDir)))));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const commentsFile = (root: string) => NodePath.join(root, ".s7comments", "comments.json");
const readStore = (root: string) => NodeFS.readFileSync(commentsFile(root), "utf8");
const storeFiles = (root: string) =>
  NodeFS.readdirSync(NodePath.join(root, ".s7comments")).toSorted();

/** Everything the edit keeps on disk: a comment write must leave all of it byte for byte. */
const editState = (root: string) => ({
  edit: NodeFS.readFileSync(NodePath.join(root, "edit.json"), "utf8"),
  project: NodeFS.readFileSync(NodePath.join(root, "project.json"), "utf8"),
  log: NodeFS.readFileSync(NodePath.join(root, ".s7history", "log.json"), "utf8"),
  objects: historyObjects(root),
});

const change = ({ edits, projectId }: Project, ops: ReadonlyArray<EditOp>) =>
  edits
    .read(projectId)
    .pipe(
      Effect.flatMap((snapshot) =>
        edits.apply(projectId, ops, { origin: "timeline", baseRevision: snapshot.revision }),
      ),
    );

const comment = ({ comments, edits, projectId }: Project, timelineFrame: number, note: string) =>
  edits
    .read(projectId)
    .pipe(
      Effect.flatMap((snapshot) =>
        comments.create(projectId, { timelineFrame, baseRevision: snapshot.revision, note }),
      ),
    );

/** The list as a server started now would read it from disk: a new service with nothing in memory. */
const afterRestart = ({ projectId }: Project) =>
  Effect.gen(function* () {
    return yield* (yield* CommentService.CommentService).list(projectId);
  }).pipe(Effect.provide(Layer.fresh(CommentService.layer)));

const message = { threadId: ThreadId.make("thread-a"), messageId: MessageId.make("message-1") };

describe("CommentService", () => {
  it.effect("keeps every change to a comment across a restart", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId } = project;
        const same = Effect.gen(function* () {
          const live = yield* comments.list(projectId);
          assert.deepEqual(yield* afterRestart(project), live);
          return live;
        });
        const first = yield* comment(project, 120, "  cut this look-away ");
        assert.deepInclude(first.comment, { note: "cut this look-away", state: "open" });
        assert.deepEqual(first.comment.anchor, {
          mediaId: "cam",
          itemId: first.comment.anchor.itemId,
          sourceFrame: 120,
          fps: { num: 30, den: 1 },
          timelineFrame: 120,
          version: 1,
          copiesAtCreation: [],
        });
        assert.deepEqual(first.place, {
          timelineFrame: 120,
          itemId: first.comment.anchor.itemId,
        });
        const second = yield* comment(project, 40, "bigger caption");
        assert.deepEqual(
          (yield* same).comments.map((view) => view.comment.id),
          [first.comment.id, second.comment.id],
        );

        const box = { _tag: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.4 } as const;
        const updated = yield* comments.update(projectId, first.comment.id, {
          note: "cut this whole look-away",
          annotation: [box],
        });
        assert.deepInclude(updated.comment, {
          note: "cut this whole look-away",
          annotation: [box],
        });
        assert.deepEqual((yield* same).comments[0], updated);
        // A note alone keeps the drawing; null removes it.
        yield* comments.update(projectId, first.comment.id, { note: "cut it" });
        assert.deepEqual((yield* same).comments[0]!.comment.annotation, [box]);
        yield* comments.update(projectId, first.comment.id, { annotation: null });
        assert.notProperty((yield* same).comments[0]!.comment, "annotation");

        const resolved = yield* comments.resolve(projectId, first.comment.id, {
          by: "you",
          note: " done by hand ",
        });
        assert.deepInclude(resolved.comment, {
          state: "resolved",
          resolution: {
            by: "you",
            at: resolved.comment.resolution!.at,
            note: "done by hand",
          },
        });
        assert.strictEqual((yield* same).comments[0]!.comment.state, "resolved");
        const reopened = yield* comments.reopen(projectId, first.comment.id);
        assert.strictEqual(reopened.comment.state, "open");
        assert.notProperty(reopened.comment, "resolution");
        yield* comments.dismiss(projectId, second.comment.id);
        assert.deepEqual(
          (yield* same).comments.map((view) => view.comment.state),
          ["open", "dismissed"],
        );
        yield* comments.remove(projectId, second.comment.id);
        const last = yield* same;
        assert.deepEqual(
          last.comments.map((view) => view.comment.id),
          [first.comment.id],
        );
        // One saved change, one revision.
        assert.strictEqual(last.revision, 9);
      }),
    ),
  );

  it.effect("never changes the edit, its revision, its undo steps or the version list", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId, root } = project;
        const before = {
          files: editState(root),
          snapshot: yield* edits.read(projectId),
          versions: yield* edits.versions(projectId),
        };
        const first = yield* comment(project, 120, "cut this");
        const second = yield* comment(project, 30, "too loud");
        yield* comments.update(projectId, first.comment.id, { note: "cut this part" });
        yield* comments.markSent(projectId, [first.comment.id], message);
        yield* comments.resolve(projectId, first.comment.id, { by: "assistant", note: "Cut it." });
        yield* comments.reopen(projectId, first.comment.id);
        yield* comments.dismiss(projectId, second.comment.id);
        yield* comments.remove(projectId, second.comment.id);
        yield* comments.list(projectId);
        assert.deepEqual(editState(root), before.files);
        assert.deepEqual(yield* edits.read(projectId), before.snapshot);
        assert.deepEqual(yield* edits.versions(projectId), before.versions);
        // An undo steps over the edit's own change, not over any comment.
        yield* edits.undo(projectId);
        assert.strictEqual((yield* comments.list(projectId)).comments.length, 1);
      }),
    ),
  );

  it.effect("keeps its folder out of git, whatever the project's own ignore rules say", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { root } = project;
        // Reading makes no folder: a project without comments stays as it was.
        yield* project.comments.list(project.projectId);
        assert.isFalse(NodeFS.existsSync(NodePath.join(root, ".s7comments")));
        yield* comment(project, 120, "cut this");
        assert.deepEqual(storeFiles(root), [".gitignore", "comments.json"]);
        assert.isTrue(isIgnored(root, ".s7comments/comments.json"));
        // A project whose .gitignore someone replaced still keeps comments and pictures out.
        NodeFS.writeFileSync(NodePath.join(root, ".gitignore"), "node_modules\n");
        assert.isTrue(isIgnored(root, ".s7comments/comments.json"));
        assert.isTrue(isIgnored(root, ".s7comments/stills/c1.png"));
        assert.isFalse(isIgnored(root, "notes.md"));
      }),
    ),
  );

  it.effect("follows the edit through cuts, undo and Make main without writing the store", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId, root } = project;
        const made = yield* comment(project, 250, "cut this look-away");
        const store = () => ({
          text: readStore(root),
          inode: NodeFS.statSync(commentsFile(root)).ino,
        });
        const saved = store();
        const placeNow = Effect.gen(function* () {
          const listed = yield* comments.list(projectId);
          assert.strictEqual(listed.revision, 1);
          assert.deepEqual(store(), saved);
          return listed.comments[0]!.place;
        });
        const shown = { timelineFrame: 250, itemId: made.comment.anchor.itemId };

        // A cut before the moment moves it left; its own item still shows it.
        yield* change(project, [keep([[100, 200]])]);
        assert.deepEqual(yield* placeNow, { ...shown, timelineFrame: 150 });
        yield* edits.undo(projectId);
        assert.deepEqual(yield* placeNow, shown);

        // v4 cuts the moment itself; v5 cuts more. The label names the first version without it.
        yield* change(project, [keep([[0, 200]])]);
        assert.deepEqual(yield* placeNow, { cut: true, cutInVersion: 4 });
        yield* change(project, [keep([[0, 150]])]);
        assert.deepEqual(yield* placeNow, { cut: true, cutInVersion: 4 });
        yield* edits.undo(projectId);
        assert.deepEqual(yield* placeNow, { cut: true, cutInVersion: 4 });
        // Undo brings it back, a redo cuts it again in a new version, and Make main restores it.
        yield* edits.undo(projectId);
        assert.deepEqual(yield* placeNow, shown);
        const redone = yield* edits.redo(projectId);
        assert.deepEqual(yield* placeNow, { cut: true, cutInVersion: redone.version! });
        const current = yield* edits.read(projectId);
        yield* edits.restoreVersion(projectId, 1, { baseRevision: current.revision });
        assert.deepEqual(yield* placeNow, shown);
        assert.deepEqual(yield* afterRestart(project), yield* comments.list(projectId));
      }),
    ),
  );

  it.effect("keeps Fixed in vN after an undo, and falls back to Resolved after a clean-up", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId } = project;
        const made = yield* comment(project, 250, "cut this look-away");
        yield* comments.markSent(projectId, [made.comment.id], message);
        const reply = { threadId: message.threadId, runId: RunId.make("run:fix") };
        const before = yield* edits.read(projectId);
        yield* edits.apply(projectId, [keep([[0, 200]])], {
          origin: "agent",
          baseRevision: before.revision,
          reply,
        });
        yield* comments.resolve(projectId, made.comment.id, {
          by: "assistant",
          note: "Cut the look-away",
          reply,
        });
        const fixedIn = comments
          .list(projectId)
          .pipe(Effect.map((listed) => listed.comments[0]!.fixedInVersion));
        assert.strictEqual(yield* fixedIn, 2);

        // The creator undoes the fix: the number still names the version that held it, though
        // Main no longer does. The row's Reopen is how they say it is not fixed.
        yield* edits.undo(projectId);
        assert.strictEqual(yield* fixedIn, 2);
        assert.deepEqual((yield* comments.list(projectId)).comments[0]!.place, {
          timelineFrame: 250,
          itemId: made.comment.anchor.itemId,
        });

        // A clean-up removes that version: no number is left to show, so the tab says Resolved.
        yield* edits.cleanHistory(projectId, "remove-all");
        assert.isUndefined(yield* fixedIn);
        assert.strictEqual(
          (yield* comments.list(projectId)).comments[0]!.comment.state,
          "resolved",
        );
      }),
    ),
  );

  it.effect("shows a comment as cut, with no version, when the saved versions cannot tell", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId } = project;
        yield* comment(project, 250, "cut this");
        yield* change(project, [keep([[0, 200]])]);
        // Cleaning the history removes the version that still showed the moment.
        yield* edits.cleanHistory(projectId, "remove-all");
        assert.deepEqual((yield* comments.list(projectId)).comments[0]!.place, { cut: true });
      }),
    ),
  );

  it.effect("puts a damaged comments file aside and starts an empty list with a warning", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId, root } = project;
        yield* comment(project, 120, "cut this");
        const valid = JSON.parse(readStore(root));
        const damaged = [
          "{ not json",
          JSON.stringify({ format: "s7comments", version: 1, revision: 1, comments: [{ id: 7 }] }),
          JSON.stringify({ ...valid, comments: [...valid.comments, ...valid.comments] }),
          // A picture path that leaves the stills folder is never read: the file counts as damaged.
          JSON.stringify({
            ...valid,
            comments: [{ ...valid.comments[0], stillPath: ".s7comments/stills/../../edit.json" }],
          }),
        ];
        for (const [index, text] of damaged.entries()) {
          NodeFS.writeFileSync(commentsFile(root), text);
          const listed = yield* comments.list(projectId);
          assert.deepEqual(listed.comments, [], `case ${index}`);
          assert.strictEqual(listed.warning, CommentService.DAMAGED_COMMENTS_WARNING);
          // The damaged text is kept beside the store, and the edit still opens.
          const aside = storeFiles(root).filter((name) => name.startsWith("comments.json.bad-"));
          assert.strictEqual(aside.length, 1);
          assert.strictEqual(
            NodeFS.readFileSync(NodePath.join(root, ".s7comments", aside[0]!), "utf8"),
            text,
          );
          assert.isFalse(NodeFS.existsSync(commentsFile(root)));
          assert.strictEqual((yield* edits.read(projectId)).document.media.length, 1);
          // The warning stays until the next comment is saved, also for a later reader and
          // after a restart: it is read off the file that was put aside.
          assert.strictEqual(
            (yield* comments.list(projectId)).warning,
            CommentService.DAMAGED_COMMENTS_WARNING,
          );
          assert.strictEqual(
            (yield* afterRestart(project)).warning,
            CommentService.DAMAGED_COMMENTS_WARNING,
          );
          const again = yield* comment(project, 60, "start again");
          const after = yield* comments.list(projectId);
          assert.notProperty(after, "warning");
          assert.notProperty(yield* afterRestart(project), "warning");
          assert.deepEqual(after.comments, [again]);
          assert.isAbove(after.revision, listed.revision);
          NodeFS.rmSync(NodePath.join(root, ".s7comments", aside[0]!));
        }
      }),
    ),
  );

  it.effect("leaves a comments file from a newer app untouched", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        yield* comment(project, 120, "cut this");
        const newer = JSON.stringify({ format: "s7comments", version: 2, threads: [] });
        NodeFS.writeFileSync(commentsFile(root), newer);
        const refused = yield* comments.list(projectId).pipe(Effect.flip);
        assert.strictEqual(refused.reason, "unsupported-version");
        const write = yield* comment(project, 60, "another").pipe(Effect.flip);
        assert.strictEqual(write.reason, "unsupported-version");
        assert.strictEqual(readStore(root), newer);
        assert.deepEqual(storeFiles(root), [".gitignore", "comments.json"]);
      }),
    ),
  );

  it.effect("reloads a valid comments file that was changed outside the app", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const made = yield* comment(project, 120, "cut this");
        const file = JSON.parse(readStore(root));
        file.comments[0].note = "edited by hand";
        NodeFS.writeFileSync(commentsFile(root), JSON.stringify(file));
        const listed = yield* comments.list(projectId);
        assert.strictEqual(listed.comments[0]!.comment.note, "edited by hand");
        assert.notProperty(listed, "warning");
        // The next change builds on the hand edit, not on what the service had in memory.
        yield* comments.dismiss(projectId, made.comment.id);
        assert.deepInclude(JSON.parse(readStore(root)).comments[0], {
          note: "edited by hand",
          state: "dismissed",
        });
      }),
    ),
  );

  it.effect("keeps every comment when several are made at once", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId } = project;
        const made = yield* Effect.all(
          Array.from({ length: 12 }, (_, index) => comment(project, index * 20, `note ${index}`)),
          { concurrency: "unbounded" },
        );
        const listed = yield* comments.list(projectId);
        assert.strictEqual(listed.revision, 12);
        assert.deepEqual(
          listed.comments.map((view) => view.comment.id).toSorted(),
          made.map((view) => view.comment.id).toSorted(),
        );
        assert.strictEqual(new Set(made.map((view) => view.comment.id)).size, 12);
        assert.deepEqual(yield* afterRestart(project), listed);
      }),
    ),
  );

  it.effect("refuses a comment it cannot anchor, and writes nothing", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId, root } = project;
        const edit = yield* edits.read(projectId);
        const create = (timelineFrame: number, baseRevision: number, note: string) =>
          comments.create(projectId, { timelineFrame, baseRevision, note }).pipe(
            Effect.flip,
            Effect.map((error) => error.reason),
          );
        // Past the end of the edit there is no clip to anchor to.
        assert.strictEqual(yield* create(300, edit.revision, "here"), "no-clip");
        // The frame was read off an older edit, so it may mean another moment now.
        assert.strictEqual(yield* create(120, edit.revision - 1, "here"), "edit-changed");
        assert.strictEqual(yield* create(120, edit.revision, "   "), "empty-note");
        assert.isFalse(NodeFS.existsSync(NodePath.join(root, ".s7comments")));
        const unknown = yield* comments.dismiss(projectId, "no-such-comment").pipe(Effect.flip);
        assert.strictEqual(unknown.reason, "unknown-comment");
      }),
    ),
  );

  it.effect("marks comments sent once, and lets the assistant resolve only what it was sent", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const first = yield* comment(project, 120, "cut this");
        const second = yield* comment(project, 30, "too loud");
        const reason = <A>(effect: Effect.Effect<A, { readonly reason: string }>) =>
          effect.pipe(
            Effect.flip,
            Effect.map((error) => error.reason),
          );

        assert.strictEqual(
          yield* reason(comments.resolve(projectId, first.comment.id, { by: "assistant" })),
          "wrong-state",
        );
        const sent = yield* comments.markSent(
          projectId,
          [first.comment.id, "gone-comment"],
          message,
        );
        assert.deepEqual(
          sent.map((view) => [view.comment.id, view.comment.state, view.comment.sent]),
          [[first.comment.id, "sent", { ...message, at: sent[0]!.comment.sent!.at }]],
        );
        // A second send of the same message changes nothing and writes nothing.
        const afterFirstSend = readStore(root);
        assert.deepEqual(
          yield* comments.markSent(projectId, [first.comment.id], {
            ...message,
            messageId: MessageId.make("message-2"),
          }),
          [],
        );
        assert.strictEqual(readStore(root), afterFirstSend);
        // A sent comment's words are what the assistant got, so they no longer change.
        assert.strictEqual(
          yield* reason(comments.update(projectId, first.comment.id, { note: "something else" })),
          "wrong-state",
        );

        const resolved = yield* comments.resolve(projectId, first.comment.id, {
          by: "assistant",
          note: "Cut 0:04 to 0:05.",
        });
        assert.deepInclude(resolved.comment.resolution, {
          by: "assistant",
          note: "Cut 0:04 to 0:05.",
        });
        assert.strictEqual(
          yield* reason(comments.resolve(projectId, first.comment.id, { by: "you" })),
          "wrong-state",
        );
        assert.strictEqual(
          yield* reason(comments.dismiss(projectId, first.comment.id)),
          "wrong-state",
        );
        assert.strictEqual(
          yield* reason(comments.reopen(projectId, second.comment.id)),
          "wrong-state",
        );
        // Reopened, it is open again and goes out with the next message.
        yield* comments.reopen(projectId, first.comment.id);
        const resent = yield* comments.markSent(projectId, [first.comment.id], {
          ...message,
          messageId: MessageId.make("message-3"),
        });
        assert.strictEqual(resent[0]!.comment.sent!.messageId, "message-3");
      }),
    ),
  );

  it.effect("should store and clear a left-open reason", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const reason = <A>(effect: Effect.Effect<A, { readonly reason: string }>) =>
          effect.pipe(
            Effect.flip,
            Effect.map((error) => error.reason),
          );
        const reply = { threadId: ThreadId.make("thread-a"), runId: RunId.make("run-1") };
        const why = { note: "  I can't make the picture brighter yet ", reply };
        const made = yield* comment(project, 120, "make this brighter");
        const { id } = made.comment;
        const stored = () => JSON.parse(readStore(root)).comments[0];

        // Only a sent comment, or one a message delivered that the store missed.
        assert.strictEqual(yield* reason(comments.leaveOpen(projectId, id, why)), "wrong-state");
        const delivered = yield* comments.leaveOpen(projectId, id, {
          ...why,
          deliveredIn: message,
        });
        assert.strictEqual(delivered.comment.state, "sent");
        assert.deepInclude(delivered.comment.sent, message);
        assert.deepInclude(delivered.comment.leftOpen, {
          ...reply,
          note: "I can't make the picture brighter yet",
        });
        // Kept on disk, and still sent after a restart.
        assert.strictEqual(stored().leftOpen.note, "I can't make the picture brighter yet");
        assert.strictEqual((yield* afterRestart(project)).comments[0]!.comment.state, "sent");

        // The same message marked again changes nothing; a new message is a new ask.
        assert.deepEqual(yield* comments.markSent(projectId, [id], message), []);
        assert.property(stored(), "leftOpen");
        const again = { ...message, messageId: MessageId.make("message-2") };
        const resent = yield* comments.markSent(projectId, [id], again);
        assert.deepInclude(resent[0]!.comment.sent, again);
        assert.notProperty(resent[0]!.comment, "leftOpen");
        assert.notProperty(stored(), "leftOpen");

        // A resolve clears it.
        yield* comments.leaveOpen(projectId, id, why);
        const resolved = yield* comments.resolve(projectId, id, { by: "assistant", note: "Done" });
        assert.notProperty(resolved.comment, "leftOpen");
        assert.strictEqual(yield* reason(comments.leaveOpen(projectId, id, why)), "wrong-state");

        // A reopen clears it; so does a dismiss.
        yield* comments.reopen(projectId, id);
        yield* comments.markSent(projectId, [id], {
          ...message,
          messageId: MessageId.make("message-3"),
        });
        yield* comments.leaveOpen(projectId, id, why);
        const dismissed = yield* comments.dismiss(projectId, id);
        assert.notProperty(dismissed.comment, "leftOpen");
        assert.strictEqual(yield* reason(comments.leaveOpen(projectId, id, why)), "wrong-state");
        const reopened = yield* comments.reopen(projectId, id);
        assert.strictEqual(reopened.comment.state, "open");
        assert.notProperty(reopened.comment, "leftOpen");
        assert.notProperty(stored(), "leftOpen");
      }),
    ),
  );

  it.effect("should reopen a comment left open, but not a plain sent one", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const made = yield* comment(project, 120, "make this brighter");
        const { id } = made.comment;
        yield* comments.markSent(projectId, [id], message);
        const refused = yield* comments.reopen(projectId, id).pipe(Effect.flip);
        assert.strictEqual(refused.reason, "wrong-state");
        assert.strictEqual(refused.message, "This comment is already open.");

        yield* comments.leaveOpen(projectId, id, { note: "I can't do colour yet" });
        const reopened = yield* comments.reopen(projectId, id);
        assert.strictEqual(reopened.comment.state, "open");
        assert.notProperty(reopened.comment, "leftOpen");
        assert.isNumber(reopened.comment.reopenedAt);
        assert.notProperty(JSON.parse(readStore(root)).comments[0], "leftOpen");
        // Open again, it is sent with the next message like any reopened comment.
        const again = { ...message, messageId: MessageId.make("message-2") };
        const resent = yield* comments.markSent(projectId, [id], again);
        assert.strictEqual(resent[0]!.comment.state, "sent");
        assert.deepInclude(resent[0]!.comment.sent, again);
      }),
    ),
  );

  it.effect("should read a comment file without the left-open field, and one with it", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const made = yield* comment(project, 120, "make this brighter");
        yield* comments.markSent(projectId, [made.comment.id], message);
        // As the older app writes it: sent, no reason.
        const older = readStore(root);
        assert.notInclude(older, "leftOpen");
        const listed = yield* afterRestart(project);
        assert.strictEqual(listed.comments[0]!.comment.state, "sent");
        assert.notProperty(listed.comments[0]!.comment, "leftOpen");
        assert.notProperty(listed, "warning");
        // As this app writes it, read back by a fresh service.
        const file = JSON.parse(older);
        file.comments[0].leftOpen = { at: 5, note: "Can't do colour yet" };
        NodeFS.writeFileSync(commentsFile(root), JSON.stringify(file));
        const reread = yield* afterRestart(project);
        assert.deepEqual(reread.comments[0]!.comment.leftOpen, {
          at: 5,
          note: "Can't do colour yet",
        });
        assert.notProperty(reread, "warning");
      }),
    ),
  );

  it.effect("removes a comment's picture with it", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const first = yield* comment(project, 120, "cut this");
        const second = yield* comment(project, 30, "too loud");
        const stills = NodePath.join(root, ".s7comments", "stills");
        NodeFS.mkdirSync(stills);
        for (const view of [first, second]) {
          NodeFS.writeFileSync(NodePath.join(stills, `${view.comment.id}.png`), "png");
        }
        // A save that fails changes nothing: the comment and its picture both stay.
        const folder = NodePath.join(root, ".s7comments");
        const saved = readStore(root);
        NodeFS.chmodSync(folder, 0o555);
        const failed = yield* comments
          .remove(projectId, first.comment.id)
          .pipe(Effect.flip, Effect.ensuring(Effect.sync(() => NodeFS.chmodSync(folder, 0o755))));
        assert.strictEqual(failed.reason, "write-failed");
        assert.strictEqual(readStore(root), saved);
        assert.deepEqual(
          NodeFS.readdirSync(stills).toSorted(),
          [`${first.comment.id}.png`, `${second.comment.id}.png`].toSorted(),
        );
        assert.strictEqual((yield* comments.list(projectId)).comments.length, 2);

        yield* comments.remove(projectId, first.comment.id);
        assert.deepEqual(NodeFS.readdirSync(stills), [`${second.comment.id}.png`]);
      }),
    ),
  );

  // S7V-083: the picture arrives with the comment and is the only file its `stillPath` can name.
  it.effect("keeps a comment's picture as its own file and reads it back", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, edits, projectId, root } = project;
        const { revision: baseRevision } = yield* edits.read(projectId);
        const before = editState(root);
        const png = Buffer.concat([
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          Buffer.from("picture"),
        ]);
        const made = yield* comments.create(projectId, {
          timelineFrame: 120,
          baseRevision,
          note: "cut this",
          stillPng: png.toString("base64"),
        });
        const { id } = made.comment;
        assert.strictEqual(made.comment.stillPath, commentStillPath(id));
        assert.deepEqual(NodeFS.readFileSync(NodePath.join(root, commentStillPath(id))), png);
        assert.strictEqual(
          (yield* comments.still(projectId, id)).pngBase64,
          png.toString("base64"),
        );
        assert.deepEqual(editState(root), before);
        assert.isTrue(isIgnored(root, commentStillPath(id)));

        // Not a PNG, or not base64: the comment is saved, with no picture.
        for (const stillPng of [Buffer.from("<svg/>").toString("base64"), "not base64!"]) {
          const plain = yield* comments.create(projectId, {
            timelineFrame: 30,
            baseRevision,
            note: "too loud",
            stillPng,
          });
          assert.isUndefined(plain.comment.stillPath);
          const missing = yield* comments.still(projectId, plain.comment.id).pipe(Effect.flip);
          assert.strictEqual(missing.reason, "no-picture");
        }
        assert.deepEqual(NodeFS.readdirSync(NodePath.join(root, ".s7comments", "stills")), [
          `${id}.png`,
        ]);

        // A refused comment leaves no picture behind.
        const refused = yield* comments
          .create(projectId, {
            timelineFrame: 120,
            baseRevision: baseRevision - 1,
            note: "late",
            stillPng: png.toString("base64"),
          })
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "edit-changed");
        assert.strictEqual(
          NodeFS.readdirSync(NodePath.join(root, ".s7comments", "stills")).length,
          1,
        );

        // A link swapped in for the picture is never followed.
        const file = NodePath.join(root, commentStillPath(id));
        NodeFS.rmSync(file);
        NodeFS.symlinkSync(NodePath.join(root, "edit.json"), file);
        const linked = yield* comments.still(projectId, id).pipe(Effect.flip);
        assert.strictEqual(linked.reason, "no-picture");
      }),
    ),
  );

  it.effect("refuses another comment once the project holds 1,000", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId, root } = project;
        const made = yield* comment(project, 120, "cut this");
        const file = JSON.parse(readStore(root));
        const full = (count: number) =>
          JSON.stringify({
            ...file,
            comments: Array.from({ length: count }, (_, index) => ({
              ...made.comment,
              id: `c${index}`,
            })),
          });
        NodeFS.writeFileSync(commentsFile(root), full(COMMENTS_PER_PROJECT_MAX));
        const refused = yield* comment(project, 60, "one too many").pipe(Effect.flip);
        assert.strictEqual(refused.reason, "too-many");
        assert.strictEqual(readStore(root), full(COMMENTS_PER_PROJECT_MAX));
        assert.strictEqual(
          (yield* comments.list(projectId)).comments.length,
          COMMENTS_PER_PROJECT_MAX,
        );
        // Removing one makes room again; one under the limit is accepted.
        yield* comments.remove(projectId, "c0");
        yield* comment(project, 60, "fits again");
        assert.strictEqual(
          (yield* comments.list(projectId)).comments.length,
          COMMENTS_PER_PROJECT_MAX,
        );
      }),
    ),
  );

  it.effect("sends the list again after a comment changes and after the edit changes", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const { comments, projectId } = project;
        const seen: CommentsSnapshot[] = [];
        const arrived = [
          yield* Deferred.make<void>(),
          yield* Deferred.make<void>(),
          yield* Deferred.make<void>(),
        ];
        const fiber = yield* comments.subscribe(projectId).pipe(
          Stream.take(3),
          Stream.runForEach((snapshot) =>
            Effect.suspend(() => {
              seen.push(snapshot);
              return Deferred.succeed(arrived[seen.length - 1]!, undefined);
            }),
          ),
          Effect.forkScoped,
        );
        yield* Deferred.await(arrived[0]!);
        assert.deepEqual(seen[0]!.comments, []);
        const made = yield* comment(project, 250, "cut this");
        yield* Deferred.await(arrived[1]!);
        assert.deepEqual(seen[1]!.comments, [made]);
        const cut = yield* change(project, [keep([[0, 200]])]);
        yield* Fiber.join(fiber);
        assert.deepEqual(seen[2]!.comments[0]!.place, { cut: true, cutInVersion: cut.version! });
        assert.strictEqual(seen[2]!.editRevision, cut.revision);
        assert.strictEqual(seen[2]!.revision, seen[1]!.revision);
      }).pipe(Effect.scoped),
    ),
  );
});
