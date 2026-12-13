// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-084: the draft's generic `extraContexts` field, apart from any one kind of record. */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type ComposerContextRecord, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import {
  addExtraContexts,
  draftExtraContext,
  normalizeExtraContexts,
  reconcileExtraContextReferences,
  setExtraContexts,
  unbindMissingCommentPictures,
} from "./extraContexts";

const environmentId = EnvironmentId.make("environment-local");
const record = (id: string, title = id): ComposerContextRecord =>
  threadContextRecord(scopeThreadRef(environmentId, ThreadId.make(id)), title);
type Draft = { prompt: string; extraContexts?: ReadonlyArray<ComposerContextRecord> };
const tag = (entry: ComposerContextRecord) =>
  `[${entry.label}](t3-context://v1/${entry.kind}/${entry.contextId})`;

describe("extraContexts", () => {
  it("adds a record with its tag, and replaces one it already holds without a second tag", () => {
    const one = record("one");
    const added = addExtraContexts<Draft>({ prompt: "see" }, [one]);
    expect(added).toEqual({ prompt: `see ${tag(one)} `, extraContexts: [one] });
    const renamed = record("one", "renamed");
    const again = addExtraContexts(added, [renamed, record("two")]);
    expect(again.prompt).toBe(`see ${tag(renamed)} ${tag(record("two"))} `);
    expect(again.extraContexts).toEqual([renamed, record("two")]);
    // An editor that placed the tag itself only wants the record kept.
    expect(addExtraContexts({ prompt: "see" }, [one], { appendReference: false })).toEqual({
      prompt: "see",
      extraContexts: [one],
    });
    const untouched = { prompt: "see" };
    expect(addExtraContexts(untouched, [])).toBe(untouched);
  });

  // S7V-124: a feature can say where a new record's tag goes.
  it("puts a new record's tag where the placement says, or at the end for none", () => {
    const [one, two, three] = [record("one"), record("two"), record("three")];
    const start = addExtraContexts<Draft>({ prompt: "see" }, [one!, three!]);
    const before = (target: ComposerContextRecord) => (prompt: string) =>
      prompt.indexOf(tag(target));
    const placed = addExtraContexts(start, [two!], { placeReference: before(three!) });
    expect(placed.prompt).toBe(`see ${tag(one!)} ${tag(two!)} ${tag(three!)} `);
    // Right after a tag, its following space is shared, not doubled.
    const after = addExtraContexts<Draft>({ prompt: `${tag(one!)} fix` }, [two!], {
      placeReference: (prompt) => tag(one!).length + prompt.indexOf(tag(one!)),
    });
    expect(after.prompt).toBe(`${tag(one!)} ${tag(two!)} fix`);
    const ended = addExtraContexts(start, [two!], { placeReference: () => null });
    expect(ended.prompt).toBe(`see ${tag(one!)} ${tag(three!)} ${tag(two!)} `);
    // A record whose tag is already in the text keeps its place.
    expect(addExtraContexts(placed, [two!], { placeReference: () => 0 }).prompt).toBe(
      placed.prompt,
    );
  });

  it("sets the records: a dropped one loses its tag, a kept one keeps its place", () => {
    const [one, two, three] = [record("one"), record("two"), record("three")];
    const draft = addExtraContexts<Draft>({ prompt: "see" }, [one!, two!, three!]);
    const next = setExtraContexts(draft, [three!, one!]);
    expect(next.prompt).toBe(`see ${tag(one!)} ${tag(three!)} `);
    expect(next.extraContexts).toEqual([three, one]);
    const empty = setExtraContexts(next, []);
    expect(empty).toEqual({ prompt: "see" });
    expect("extraContexts" in empty).toBe(false);
  });

  it("keeps only valid records from storage, each once", () => {
    const one = record("one");
    expect(normalizeExtraContexts(undefined)).toEqual([]);
    expect(normalizeExtraContexts("nope")).toEqual([]);
    expect(normalizeExtraContexts([one, { ...one }, { kind: "thread" }, null, 7])).toEqual([one]);
  });

  it("sets a record aside when its tag leaves the text and brings it back on undo", () => {
    const [one, two] = [record("one"), record("two")];
    const retained = { extras: new Map<string, ComposerContextRecord>() };
    const both = new Set<string>([one!.contextId, two!.contextId]);
    expect(reconcileExtraContextReferences(both, [one!, two!], retained)).toBeNull();
    const afterDelete = reconcileExtraContextReferences(
      new Set([two!.contextId]),
      [one!, two!],
      retained,
    );
    expect(afterDelete).toEqual([two]);
    expect(reconcileExtraContextReferences(both, afterDelete!, retained)).toEqual([two, one]);
  });

  it("gives a draft a sent comment's record without the picture the message bound", () => {
    const sent = {
      version: 1,
      kind: "video-comment",
      contextId: "video-comment_c1",
      label: "0:12 cut this",
      projectId: "project-1",
      commentId: "c1",
      timecode: "0:12.4",
      timelineFrame: 372,
      fps: { num: 30, den: 1 },
      note: "cut this",
      marks: [],
      stillContextId: "image_comment-still-1",
      stillLeftOut: false,
      stillRemoved: true,
    } as unknown as ComposerContextRecord;
    const draft = draftExtraContext(sent);
    expect(draft).not.toHaveProperty("stillContextId");
    expect(draft).not.toHaveProperty("stillLeftOut");
    expect(draft).not.toHaveProperty("stillRemoved");
    expect(draft).toMatchObject({ commentId: "c1", note: "cut this" });
    expect(draftExtraContext(record("one"))).toEqual(record("one"));
  });

  it("stops a comment naming a picture that an edit took out of the message", () => {
    const comment = (id: string, stillContextId?: string) =>
      ({
        version: 1,
        kind: "video-comment",
        contextId: `video-comment_${id}`,
        label: "0:12 cut this",
        projectId: "project-1",
        commentId: id,
        timecode: "0:12.4",
        timelineFrame: 372,
        fps: { num: 30, den: 1 },
        note: "cut this",
        marks: [],
        ...(stillContextId === undefined ? {} : { stillContextId }),
      }) as unknown as ComposerContextRecord;
    const picture = {
      version: 1,
      kind: "image",
      contextId: "image_kept",
      label: "comment-kept.jpg",
      attachmentId: "attachment-1",
      name: "comment-kept.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1,
    } as unknown as ComposerContextRecord;
    const kept = comment("kept", "image_kept");
    const text = comment("text");
    const other = record("one");
    // "removed" pointed at an image record the edit dropped with its attachment.
    const [first, second, third, fourth, fifth] = unbindMissingCommentPictures([
      kept,
      comment("removed", "image_removed"),
      text,
      picture,
      other,
    ]);
    expect(first).toBe(kept);
    // Marked as the creator's own removal, which the assistant's picture tool respects (S7V-085).
    expect(second).toEqual({ ...comment("removed"), stillLeftOut: true, stillRemoved: true });
    expect(second).not.toHaveProperty("stillContextId");
    expect([third, fourth, fifth]).toEqual([text, picture, other]);
  });
});
