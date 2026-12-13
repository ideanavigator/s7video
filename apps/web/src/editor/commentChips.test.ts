// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-084: comment tags in the chat box's draft, and what a send makes of them. */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type CommentId,
  type CommentState,
  type CommentView,
  type ComposerContextRecord,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  composerDraftHasUserContent,
  partializeComposerDraftStoreState,
  useComposerDraftStore,
} from "../composerDraftStore";
import { buildMessageContext } from "../lib/composerContextRecords";
import {
  addCommentToChat,
  commentIdsInChat,
  commentIdsInQueue,
  type CommentPictureLoader,
  commentsUncheckedToast,
  isVideoCommentRecord,
  prepareCommentSend,
  providerTakesCommentPictures,
  removeCommentFromChat,
  sendTakesCommentPictures,
  syncCommentTags,
  unchangedCommentSend,
  videoCommentRecord,
} from "./commentChips";

const projectId = ProjectId.make("project-1");
const threadRef = scopeThreadRef(
  EnvironmentId.make("environment-local"),
  ThreadId.make("thread-1"),
);

const view = (
  id: string,
  frame: number | null,
  options: {
    readonly state?: CommentState;
    readonly note?: string;
    readonly madeAt?: number;
    readonly picture?: boolean;
    readonly version?: number;
  } = {},
): CommentView => ({
  comment: {
    id: id as CommentId,
    createdAt: 0,
    author: "you",
    note: options.note ?? `note of ${id}`,
    annotation: [{ _tag: "box", x: 0.42, y: 0.18, w: 0.19, h: 0.22 }],
    anchor: {
      mediaId: "cam",
      itemId: "a",
      sourceFrame: 0,
      fps: { num: 30, den: 1 },
      timelineFrame: options.madeAt ?? frame ?? 0,
      ...(options.version === undefined ? {} : { version: options.version }),
      copiesAtCreation: [],
    },
    state: options.state ?? "open",
    ...(options.picture === false ? {} : { stillPath: `.s7comments/stills/${id}.png` }),
  },
  place: frame === null ? { cut: true } : { timelineFrame: frame, itemId: "a" },
});

const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
const tagOf = (id: string, label: string) =>
  `[${label}](t3-context://v1/video-comment/video-comment_${id})`;

beforeEach(() => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
});

describe("a comment as a record", () => {
  it("carries the time, frame, rate, version, note and marks", () => {
    expect(
      videoCommentRecord(projectId, view("c1", 372, { note: "cut this", version: 14 })),
    ).toEqual({
      version: 1,
      kind: "video-comment",
      contextId: "video-comment_c1",
      label: "0:12 cut this",
      projectId,
      commentId: "c1",
      timecode: "0:12.4",
      timelineFrame: 372,
      fps: { num: 30, den: 1 },
      madeOnVersion: 14,
      note: "cut this",
      marks: ["box at x 0.42-0.61, y 0.18-0.40"],
    });
  });

  it("says where a moved comment was, and is nothing for one that can't be sent", () => {
    expect(videoCommentRecord(projectId, view("c1", 300, { madeAt: 420 }))).toMatchObject({
      timecode: "0:10.0",
      originalTimecode: "0:14.0",
    });
    expect(videoCommentRecord(projectId, view("c1", null))).toBeNull();
    for (const state of ["sent", "resolved", "dismissed"] as const) {
      expect(videoCommentRecord(projectId, view("c1", 30, { state }))).toBeNull();
    }
  });

  it("keeps a note with markdown and brackets out of the chip's link", () => {
    const record = videoCommentRecord(
      projectId,
      view("c1", 30, { note: "cut [this](x) ]\n**now** \\ please" }),
    )!;
    expect(record.label).toBe("0:01 cut this (x) **now** please");
    expect(record.note).toBe("cut [this](x) ]\n**now** \\ please");
  });
});

describe("comment tags in the chat box", () => {
  it("adds a tag for a new comment after what is typed, once, in the order of the video", () => {
    useComposerDraftStore.getState().setPrompt(threadRef, "fix these");
    expect(addCommentToChat(threadRef, projectId, view("c1", 372, { note: "cut this" }))).toBe(
      true,
    );
    expect(addCommentToChat(threadRef, projectId, view("c1", 372, { note: "cut this" }))).toBe(
      true,
    );
    expect(addCommentToChat(threadRef, projectId, view("c2", 30, { note: "too loud" }))).toBe(true);
    expect(draft()?.prompt).toBe(
      `fix these ${tagOf("c2", "0:01 too loud")} ${tagOf("c1", "0:12 cut this")} `,
    );
    expect([...commentIdsInChat(draft()?.extraContexts)]).toEqual(["c1", "c2"]);
    expect(composerDraftHasUserContent(draft())).toBe(true);
    // A comment that can't be sent gets no tag.
    expect(addCommentToChat(threadRef, projectId, view("c3", null))).toBe(false);
    expect([...commentIdsInChat(draft()?.extraContexts)]).toEqual(["c1", "c2"]);
  });

  it("removes a tag, leaves the others, and adds it back", () => {
    const first = view("c1", 372, { note: "cut this" });
    addCommentToChat(threadRef, projectId, first);
    addCommentToChat(threadRef, projectId, view("c2", 30, { note: "too loud" }));
    const store = useComposerDraftStore.getState();
    store.setExtraContexts(
      threadRef,
      (draft()?.extraContexts ?? []).filter(
        (record) => !isVideoCommentRecord(record) || record.commentId !== "c1",
      ),
    );
    expect(draft()?.prompt).toBe(tagOf("c2", "0:01 too loud"));
    expect([...commentIdsInChat(draft()?.extraContexts)]).toEqual(["c2"]);
    addCommentToChat(threadRef, projectId, first);
    expect([...commentIdsInChat(draft()?.extraContexts)]).toEqual(["c2", "c1"]);
    expect(draft()?.prompt).toBe(
      `${tagOf("c2", "0:01 too loud")} ${tagOf("c1", "0:12 cut this")} `,
    );
    // Removing the last tag of an otherwise empty box leaves no draft behind.
    store.setExtraContexts(threadRef, []);
    expect(draft()).toBeNull();
  });

  // S7V-124 (A17)
  it("should place a comment tag in timeline order among the others", () => {
    const at = (id: string, frame: number) => view(id, frame, { note: `at ${id}` });
    const labels: Record<string, string> = {};
    const tag = (id: string) => tagOf(id, labels[id]!);
    for (const [id, frame] of [
      ["c02", 60],
      ["c10", 300],
    ] as const) {
      addCommentToChat(threadRef, projectId, at(id, frame));
      labels[id] = videoCommentRecord(projectId, at(id, frame))!.label;
    }
    const store = useComposerDraftStore.getState();
    store.setPrompt(threadRef, `${draft()!.prompt}fix`);
    // Between two tags, before the first that plays later; the typed word stays last.
    addCommentToChat(threadRef, projectId, at("c05", 150));
    labels.c05 = videoCommentRecord(projectId, at("c05", 150))!.label;
    expect(draft()?.prompt).toBe(`${tag("c02")} ${tag("c05")} ${tag("c10")} fix`);
    // First, when it plays before them all.
    addCommentToChat(threadRef, projectId, at("c01", 30));
    labels.c01 = videoCommentRecord(projectId, at("c01", 30))!.label;
    expect(draft()?.prompt).toBe(`${tag("c01")} ${tag("c02")} ${tag("c05")} ${tag("c10")} fix`);
    // Last of the tags, still before the words, when it plays after them all.
    addCommentToChat(threadRef, projectId, at("c20", 600));
    labels.c20 = videoCommentRecord(projectId, at("c20", 600))!.label;
    expect(draft()?.prompt).toBe(
      `${tag("c01")} ${tag("c02")} ${tag("c05")} ${tag("c10")} ${tag("c20")} fix`,
    );
    // Words typed between tags stay where they are; a comment at the same moment goes after.
    store.setPrompt(
      threadRef,
      `${tag("c01")} cut here ${tag("c02")} ${tag("c05")} ${tag("c10")} ${tag("c20")} fix`,
    );
    addCommentToChat(threadRef, projectId, at("c02b", 60));
    labels.c02b = videoCommentRecord(projectId, at("c02b", 60))!.label;
    expect(draft()?.prompt).toBe(
      `${tag("c01")} cut here ${tag("c02")} ${tag("c02b")} ${tag("c05")} ${tag("c10")} ${tag("c20")} fix`,
    );
    // Added back after it was taken out: back in its place.
    removeCommentFromChat(threadRef, "c05");
    addCommentToChat(threadRef, projectId, at("c05", 150));
    expect(draft()?.prompt).toBe(
      `${tag("c01")} cut here ${tag("c02")} ${tag("c02b")} ${tag("c05")} ${tag("c10")} ${tag("c20")} fix`,
    );
  });

  it("puts the first tag after the words, and ignores another project's tags for the order", () => {
    const store = useComposerDraftStore.getState();
    store.setPrompt(threadRef, "look at");
    const other = {
      ...videoCommentRecord(projectId, view("x1", 900))!,
      projectId: ProjectId.make("p2"),
    };
    store.addExtraContexts(threadRef, [other]);
    addCommentToChat(threadRef, projectId, view("c1", 30, { note: "early" }));
    expect(draft()?.prompt).toBe(
      `look at ${tagOf("x1", other.label)} ${tagOf("c1", "0:01 early")} `,
    );
  });

  it("survives a reload: the tags and their text come back as they were", () => {
    useComposerDraftStore.getState().setPrompt(threadRef, "fix these");
    addCommentToChat(threadRef, projectId, view("c1", 372, { note: "cut this" }));
    addCommentToChat(threadRef, projectId, view("c2", 30, { note: "too loud" }));
    const before = draft()!;
    const merge = useComposerDraftStore.persist.getOptions().merge!;
    const hydrated = merge(
      JSON.parse(
        JSON.stringify(partializeComposerDraftStoreState(useComposerDraftStore.getState())),
      ),
      useComposerDraftStore.getInitialState(),
    );
    const restored = hydrated.draftsByThreadKey[scopedThreadKey(threadRef)];
    expect(restored?.extraContexts).toEqual(before.extraContexts);
    expect(restored?.prompt).toBe(before.prompt);
    // A stored record that is no longer valid is left out; its tag stays as plain words.
    const damaged = JSON.parse(
      JSON.stringify(partializeComposerDraftStoreState(useComposerDraftStore.getState())),
    );
    damaged.draftsByThreadKey[scopedThreadKey(threadRef)].extraContexts[0].commentId = "../x";
    const partly = merge(damaged, useComposerDraftStore.getInitialState());
    expect([
      ...commentIdsInChat(partly.draftsByThreadKey[scopedThreadKey(threadRef)]?.extraContexts),
    ]).toEqual(["c2"]);
  });

  it("follows the comments: a changed note, a moved moment, a cut one and a closed one", () => {
    useComposerDraftStore.getState().setPrompt(threadRef, "fix these");
    for (const id of ["edited", "moved", "cut", "dismissed", "deleted", "same"]) {
      addCommentToChat(threadRef, projectId, view(id, 300, { note: id }));
    }
    const result = syncCommentTags(threadRef, projectId, [
      view("edited", 300, { note: "new words" }),
      view("moved", 150, { note: "moved", madeAt: 300 }),
      view("cut", null, { note: "cut" }),
      view("dismissed", 300, { note: "dismissed", state: "dismissed" }),
      view("same", 300, { note: "same" }),
    ]);
    expect(result).toEqual({ cut: 1 });
    expect(draft()?.prompt).toBe(
      `fix these ${tagOf("edited", "0:10 new words")} ${tagOf("moved", "0:05 moved")} ${tagOf("same", "0:10 same")} `,
    );
    const records = (draft()?.extraContexts ?? []).filter(isVideoCommentRecord);
    expect(
      records.map((record) => [record.commentId, record.note, record.originalTimecode]),
    ).toEqual([
      ["edited", "new words", undefined],
      ["moved", "moved", "0:10.0"],
      ["same", "same", undefined],
    ]);
    // Nothing to do the second time: the draft object is left alone.
    const settled = draft();
    expect(
      syncCommentTags(threadRef, projectId, [
        view("edited", 300, { note: "new words" }),
        view("moved", 150, { note: "moved", madeAt: 300 }),
        view("same", 300, { note: "same" }),
      ]),
    ).toEqual({ cut: 0 });
    expect(draft()).toBe(settled);
  });

  it("leaves another project's tags and other kinds of record alone", () => {
    const other = ProjectId.make("project-2");
    addCommentToChat(threadRef, other, view("theirs", 30));
    const thread = threadContextRecord(threadRef, "Another chat");
    useComposerDraftStore.getState().addExtraContexts(threadRef, [thread]);
    expect(syncCommentTags(threadRef, projectId, [])).toEqual({ cut: 0 });
    expect(draft()?.extraContexts?.map((record) => record.kind)).toEqual([
      "video-comment",
      "thread",
    ]);
  });
});

describe("comments in the chat's queue", () => {
  it("names the comments of queued messages only, and only while their tag is in the text", () => {
    const [queued, untagged, started] = ["queued", "untagged", "started"].map((id) =>
      videoCommentRecord(projectId, view(id, 30))!,
    );
    const tag = (record: ComposerContextRecord) =>
      `[${record.label}](t3-context://v1/video-comment/${record.contextId})`;
    expect([
      ...commentIdsInQueue({
        runs: [
          { status: "running", userMessageId: "m-1" },
          { status: "queued", userMessageId: "m-2" },
        ],
        messages: [
          { id: "m-1", text: `go ${tag(started!)}`, context: { records: [started!] } },
          {
            id: "m-2",
            text: `and ${tag(queued!)}`,
            // The second tag was deleted while the message was edited in the queue.
            context: { records: [queued!, untagged!] },
          },
          { id: "m-3", text: "no context at all" },
        ],
      }),
    ]).toEqual(["queued"]);
    expect(commentIdsInQueue(null).size).toBe(0);
  });

  it("takes one comment's tag out of the chat box and leaves the rest", () => {
    addCommentToChat(threadRef, projectId, view("c1", 372, { note: "cut this" }));
    addCommentToChat(threadRef, projectId, view("c2", 30, { note: "too loud" }));
    removeCommentFromChat(threadRef, "c1");
    expect([...commentIdsInChat(draft()?.extraContexts)]).toEqual(["c2"]);
    const settled = draft();
    removeCommentFromChat(threadRef, "not-there");
    expect(draft()).toBe(settled);
  });
});

describe("sending comments", () => {
  const checkedSend = async (input: Parameters<typeof prepareCommentSend>[0]) => {
    const prepared = await prepareCommentSend(input);
    if (prepared === null) throw new Error("the comments were not checked");
    return prepared;
  };
  const picture: CommentPictureLoader = async (record) => ({
    file: new File([new Uint8Array(8)], `comment-${record.commentId}.jpg`, { type: "image/jpeg" }),
    previewUrl: `data:image/jpeg;base64,${record.commentId}`,
  });
  const recordsFor = (views: ReadonlyArray<CommentView>): ComposerContextRecord[] =>
    views.map((entry) => videoCommentRecord(projectId, entry)!);
  const promptFor = (records: ReadonlyArray<ComposerContextRecord>, words = "fix these") =>
    `${words} ${records.map((record) => `[${record.label}](t3-context://v1/video-comment/${record.contextId})`).join(" ")}`;

  it("sends twelve comments as twelve records and ten pictures, in the order of their tags", async () => {
    const views = Array.from({ length: 12 }, (_unused, index) =>
      view(`c${index + 1}`, 30 * (index + 1), { note: `note ${index + 1}` }),
    );
    const records = recordsFor(views);
    // The tags were typed around: the last comment made is the first in the message.
    const inMessage = [records[11]!, ...records.slice(0, 11)];
    const prepared = await checkedSend({
      prompt: promptFor(inMessage),
      records,
      comments: views,
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    const sent = prepared.records.filter(isVideoCommentRecord);
    expect(sent.map((record) => record.commentId)).toEqual([
      "c12",
      ...Array.from({ length: 11 }, (_unused, index) => `c${index + 1}`),
    ]);
    expect(prepared.images).toHaveLength(10);
    expect(prepared.images.map((image) => image.name)).toEqual([
      "comment-c12.jpg",
      ...Array.from({ length: 9 }, (_unused, index) => `comment-c${index + 1}.jpg`),
    ]);
    expect(sent.filter((record) => record.stillContextId !== undefined)).toHaveLength(10);
    expect(sent.slice(10).map((record) => [record.commentId, record.stillLeftOut])).toEqual([
      ["c10", true],
      ["c11", true],
    ]);
    expect(prepared.sendOnlyImageIds).toEqual(new Set(prepared.images.map((image) => image.id)));
    // What a failed send puts back holds no picture.
    expect(
      prepared.restorable.every(
        (record) => !isVideoCommentRecord(record) || record.stillContextId === undefined,
      ),
    ).toBe(true);

    // Each picture's image record is the one its comment points at, and the provider reads all twelve.
    const context = buildMessageContext({
      terminalContexts: [],
      reviewComments: [],
      previewAnnotations: [],
      extraContexts: prepared.records,
      attachments: prepared.images.map((attachment) => ({
        attachment,
        attachmentId: `uploaded-${attachment.id}`,
      })),
    })!;
    expect(context.records.filter((record) => record.kind === "video-comment")).toHaveLength(12);
    const imageIds = new Set(
      context.records.filter((record) => record.kind === "image").map((record) => record.contextId),
    );
    expect(imageIds.size).toBe(10);
    expect(sent.slice(0, 10).every((record) => imageIds.has(record.stillContextId!))).toBe(true);
    const providerText = projectComposerContextForProvider({
      text: prepared.prompt,
      records: context.records,
    });
    expect(providerText.match(/<context kind="video-comment"/g)).toHaveLength(12);
    expect(providerText.match(/picture: attached as "comment-c\d+\.jpg"/g)).toHaveLength(10);
    expect(providerText.match(/picture: not attached/g)).toHaveLength(2);
    expect(providerText).toContain('note: "note 7"');
    expect(providerText).toContain("time: 0:07.0 (frame 210 at 30 fps)");
  });

  // S7V-124 (AC-2)
  it("should give pictures to the first ten tags in timeline order", async () => {
    const views = Array.from({ length: 12 }, (_unused, index) =>
      view(`c${index + 1}`, 30 * (index + 1), { note: `note ${index + 1}` }),
    );
    // Added out of order, as a creator reviewing back and forth would.
    for (const index of [6, 11, 0, 9, 3, 7, 1, 10, 5, 2, 8, 4]) {
      addCommentToChat(threadRef, projectId, views[index]!);
    }
    const held = draft()!;
    const prepared = await checkedSend({
      prompt: held.prompt,
      records: held.extraContexts ?? [],
      comments: views,
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    const sent = prepared.records.filter(isVideoCommentRecord);
    expect(sent.map((record) => record.commentId)).toEqual(views.map((entry) => entry.comment.id));
    expect(prepared.images.map((image) => image.name)).toEqual(
      Array.from({ length: 10 }, (_unused, index) => `comment-c${index + 1}.jpg`),
    );
    expect(sent.slice(10).map((record) => record.stillLeftOut)).toEqual([true, true]);
  });

  it("drops a comment cut before the send and says so; a moved one goes with both times", async () => {
    const made = [view("cut", 300, { note: "gone" }), view("moved", 300, { note: "still here" })];
    const records = recordsFor(made);
    const prepared = await checkedSend({
      prompt: promptFor(records),
      records,
      comments: [
        view("cut", null, { note: "gone" }),
        view("moved", 150, { note: "still here", madeAt: 300 }),
      ],
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    expect(prepared.cut).toBe(1);
    expect(prepared.records.filter(isVideoCommentRecord)).toMatchObject([
      { commentId: "moved", timecode: "0:05.0", originalTimecode: "0:10.0" },
    ]);
    expect(prepared.prompt).toBe(`fix these ${tagOf("moved", "0:05 still here")}`);
    expect(prepared.images.map((image) => image.name)).toEqual(["comment-moved.jpg"]);
    expect(
      projectComposerContextForProvider({ text: prepared.prompt, records: prepared.records }),
    ).toContain("time: 0:05.0 (frame 150 at 30 fps; was 0:10.0 when it was made)");
  });

  it("does not send a comment that is already sent, fixed, dismissed or deleted", async () => {
    const made = ["sent", "resolved", "dismissed", "deleted", "open"].map((id) => view(id, 30));
    const records = recordsFor(made);
    const prepared = await checkedSend({
      prompt: promptFor(records),
      records,
      comments: [
        view("sent", 30, { state: "sent" }),
        view("resolved", 30, { state: "resolved" }),
        view("dismissed", 30, { state: "dismissed" }),
        view("open", 30),
      ],
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    expect(prepared.cut).toBe(0);
    expect([...commentIdsInChat(prepared.records)]).toEqual(["open"]);
    expect(prepared.prompt).toBe(`fix these ${tagOf("open", "0:01 note of open")}`);
  });

  it("sends a comment without a picture as text, and one whose picture can't be read", async () => {
    const views = [view("bare", 30, { picture: false }), view("broken", 60), view("fine", 90)];
    const records = recordsFor(views);
    const prepared = await checkedSend({
      prompt: promptFor(records),
      records,
      comments: views,
      attachmentCount: 0,
      pictures: true,
      loadPicture: async (record) => {
        if (record.commentId === "broken") throw new Error("not a picture");
        return picture(record);
      },
    });
    expect(prepared.images.map((image) => image.name)).toEqual(["comment-fine.jpg"]);
    const text = projectComposerContextForProvider({
      text: prepared.prompt,
      records: prepared.records,
    });
    expect(text.match(/picture: none/g)).toHaveLength(2);
    expect(text.match(/picture: attached/g)).toHaveLength(1);
  });

  it("leaves a record out when its tag was deleted from the text, and keeps other records", async () => {
    const views = [view("kept", 30), view("untagged", 60)];
    const records = recordsFor(views);
    const thread = threadContextRecord(threadRef, "Another chat");
    const prepared = await checkedSend({
      prompt: promptFor([records[0]!]),
      records: [thread, ...records],
      comments: views,
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    expect(prepared.records.map((record) => record.kind)).toEqual(["thread", "video-comment"]);
    expect([...commentIdsInChat(prepared.records)]).toEqual(["kept"]);
  });

  it("makes room for the message's own attachments, and sends nothing when the list can't be read", async () => {
    const views = [view("a", 30), view("b", 60), view("c", 90)];
    const records = recordsFor(views);
    const crowded = await checkedSend({
      prompt: promptFor(records),
      records,
      comments: views,
      attachmentCount: 98,
      pictures: true,
      loadPicture: picture,
    });
    expect(crowded.images).toHaveLength(2);
    expect(
      crowded.records.filter(isVideoCommentRecord).map((record) => record.stillLeftOut),
    ).toEqual([undefined, undefined, true]);

    const unread = await prepareCommentSend({
      prompt: promptFor(records),
      records,
      comments: null,
      attachmentCount: 0,
      pictures: true,
      loadPicture: picture,
    });
    // A tag might be of a comment cut or closed since it was shown: the send stops (AC-4).
    expect(unread).toBeNull();
    expect(commentsUncheckedToast().title).toBe("Couldn't check your comments");
  });

  it("gives pictures to Claude and Codex, and text to every other provider", () => {
    expect(["claudeAgent", "codex"].map(providerTakesCommentPictures)).toEqual([true, true]);
    expect(
      ["acpRegistry", "antigravity", "cursor", "opencode", ""].map(providerTakesCommentPictures),
    ).toEqual([false, false, false, false, false]);
  });

  it("sends pictures to several models only when every one of them takes pictures", () => {
    expect(sendTakesCommentPictures(["claudeAgent"])).toBe(true);
    expect(sendTakesCommentPictures(["claudeAgent", "codex"])).toBe(true);
    expect(sendTakesCommentPictures(["claudeAgent", "acpRegistry"])).toBe(false);
    // A model whose provider is not known counts as text only.
    expect(sendTakesCommentPictures(["codex", ""])).toBe(false);
    expect(sendTakesCommentPictures([])).toBe(false);
  });

  it("sends text only to a provider that takes no pictures", async () => {
    const views = [view("a", 30), view("b", 60)];
    const records = recordsFor(views);
    const prepared = await checkedSend({
      prompt: promptFor(records),
      records,
      comments: views,
      attachmentCount: 0,
      pictures: false,
      loadPicture: () => Promise.reject(new Error("no picture is read for this provider")),
    });
    expect(prepared.images).toEqual([]);
    const text = projectComposerContextForProvider({
      text: prepared.prompt,
      records: prepared.records,
    });
    expect(text.match(/picture: not attached to this message/g)).toHaveLength(2);
    expect(text).toContain('note: "note of a"');
  });

  it("passes a message without comment tags through untouched", () => {
    const thread = threadContextRecord(threadRef, "Another chat");
    expect(unchangedCommentSend("hello", [thread])).toEqual({
      prompt: "hello",
      records: [thread],
      images: [],
      sendOnlyImageIds: new Set(),
      restorable: [thread],
      cut: 0,
    });
  });
});
