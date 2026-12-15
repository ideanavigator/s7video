// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Comments as tags in the chat box (S7V-084). A new comment adds its tag to the draft of the
 * chat the Editor belongs to; the tag is a `video-comment` record in the draft's
 * `extraContexts`. Nothing leaves the machine here: the record is local until the creator sends
 * the message, and only then is the comment read again and its picture attached.
 */
import {
  COMPOSER_CONTEXT_LABEL_MAX_CHARS,
  type CommentView,
  type ComposerContextRecord,
  type ProjectId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ScopedThreadRef,
  type VideoCommentContextRecord,
} from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  replaceComposerContextReferences,
  sanitizeComposerContextLabel,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import {
  describeCommentMarks,
  VIDEO_COMMENT_PICTURES_PER_MESSAGE,
  videoCommentChipLabel,
  videoCommentContextId,
  videoCommentPictureName,
  videoCommentTimecode,
} from "@t3tools/shared/videoCommentContext";

import { type ComposerImageAttachment, useComposerDraftStore } from "../composerDraftStore";
import { removeInlineContextReference } from "../lib/composerContextReferences";
import type { ExtraContextPlacement } from "../lib/extraContexts";
import { randomUUID } from "../lib/utils";

export const isVideoCommentRecord = (
  record: ComposerContextRecord,
): record is VideoCommentContextRecord => record.kind === "video-comment" && "commentId" in record;

/**
 * The comment as a record for the chat box, or null when it can't go to the assistant: its
 * moment was cut, or it is already sent, fixed or dismissed. The edit's rate is the one the
 * comment was made at; an edit keeps its rate.
 */
export function videoCommentRecord(
  projectId: ProjectId,
  view: CommentView,
): VideoCommentContextRecord | null {
  const { comment, place } = view;
  if ("cut" in place || comment.state !== "open") return null;
  const { anchor } = comment;
  const timecode = videoCommentTimecode(place.timelineFrame, anchor.fps);
  const madeAt = videoCommentTimecode(anchor.timelineFrame, anchor.fps);
  return {
    version: 1,
    kind: "video-comment",
    contextId: videoCommentContextId(comment.id),
    label: sanitizeComposerContextLabel(
      videoCommentChipLabel(timecode, comment.note),
      "video-comment",
    ).slice(0, COMPOSER_CONTEXT_LABEL_MAX_CHARS),
    projectId,
    commentId: comment.id,
    timecode,
    timelineFrame: place.timelineFrame,
    fps: { num: anchor.fps.num, den: anchor.fps.den },
    ...(anchor.version === undefined ? {} : { madeOnVersion: anchor.version }),
    ...(madeAt === timecode ? {} : { originalTimecode: madeAt }),
    note: comment.note,
    marks: describeCommentMarks(comment.annotation ?? []),
  };
}

const sameRecord = (a: VideoCommentContextRecord, b: VideoCommentContextRecord) =>
  JSON.stringify(a) === JSON.stringify(b);

function draftRecords(threadRef: ScopedThreadRef): ReadonlyArray<ComposerContextRecord> {
  return useComposerDraftStore.getState().getComposerDraft(threadRef)?.extraContexts ?? [];
}

/** The ids of the comments tagged in a draft's records. */
export function commentIdsInChat(
  records: ReadonlyArray<ComposerContextRecord> | undefined,
): ReadonlySet<string> {
  return new Set((records ?? []).filter(isVideoCommentRecord).map((record) => record.commentId));
}

/**
 * Where a comment's tag goes in the message (S7V-124): among the comment tags already there, in
 * the order of the video. Before the first tag whose moment plays later, otherwise right after the
 * last one; typed words stay where they are. Null, the end, when the message has no comment tag.
 */
const commentTagPlace: ExtraContextPlacement = (prompt, record, held) => {
  if (!isVideoCommentRecord(record)) return null;
  const frames = new Map<string, number>();
  for (const entry of held) {
    if (isVideoCommentRecord(entry) && entry.projectId === record.projectId) {
      frames.set(entry.contextId, entry.timelineFrame);
    }
  }
  const tags = collectComposerContextReferences(prompt).filter((occurrence) =>
    frames.has(occurrence.contextId),
  );
  const later = tags.find((occurrence) => frames.get(occurrence.contextId)! > record.timelineFrame);
  if (later !== undefined) return later.start;
  return tags.at(-1)?.end ?? null;
};

/**
 * Tags the comment in the chat box of `threadRef`, among its other comment tags in the order of
 * the video. The chat box is not asked for its caret, so focus stays where it is (the note, or the
 * player). False when the comment can't be sent.
 */
export function addCommentToChat(
  threadRef: ScopedThreadRef,
  projectId: ProjectId,
  view: CommentView,
): boolean {
  const record = videoCommentRecord(projectId, view);
  if (record === null) return false;
  useComposerDraftStore.getState().addExtraContexts(threadRef, [record], {
    insertAtCaret: false,
    placeReference: commentTagPlace,
  });
  return true;
}

/**
 * The comments of messages that wait in the chat's queue: sent by the creator, not yet with the
 * assistant, so still "open" in the store. A tag deleted from a queued message does not count.
 */
export function commentIdsInQueue(
  thread: {
    readonly runs: ReadonlyArray<{ readonly status: string; readonly userMessageId: string }>;
    readonly messages: ReadonlyArray<{
      readonly id: string;
      readonly text: string;
      readonly context?: { readonly records: ReadonlyArray<ComposerContextRecord> } | undefined;
    }>;
  } | null,
): ReadonlySet<string> {
  const waiting = new Set<string>();
  if (thread === null) return waiting;
  const queued = new Set(
    thread.runs.filter((run) => run.status === "queued").map((run) => run.userMessageId),
  );
  for (const message of thread.messages) {
    if (!queued.has(message.id)) continue;
    const tagged = new Set<string>(
      collectComposerContextReferences(message.text).map((occurrence) => occurrence.contextId),
    );
    for (const record of message.context?.records ?? []) {
      if (isVideoCommentRecord(record) && tagged.has(record.contextId)) {
        waiting.add(record.commentId);
      }
    }
  }
  return waiting;
}

/** Takes a comment's tag out of the chat box; the comment stays, not sent. */
export function removeCommentFromChat(threadRef: ScopedThreadRef, commentId: string): void {
  const held = draftRecords(threadRef);
  const next = held.filter(
    (record) => !isVideoCommentRecord(record) || record.commentId !== commentId,
  );
  if (next.length !== held.length) {
    useComposerDraftStore.getState().setExtraContexts(threadRef, next);
  }
}

/**
 * Brings the draft's comment tags in step with the comments as they are now: a tag whose comment
 * was edited or moved shows the new note and time; one whose comment can no longer be sent is
 * removed. Returns how many were removed because their moment was cut, for the creator to be
 * told.
 */
export function syncCommentTags(
  threadRef: ScopedThreadRef,
  projectId: ProjectId,
  comments: ReadonlyArray<CommentView>,
): { readonly cut: number } {
  const held = draftRecords(threadRef);
  if (!held.some(isVideoCommentRecord)) return { cut: 0 };
  const views = new Map(comments.map((view) => [view.comment.id, view]));
  let cut = 0;
  let changed = false;
  const next = held.flatMap((record) => {
    if (!isVideoCommentRecord(record) || record.projectId !== projectId) return [record];
    const view = views.get(record.commentId);
    const fresh = view === undefined ? null : videoCommentRecord(projectId, view);
    if (fresh === null) {
      changed = true;
      if (view !== undefined && "cut" in view.place && view.comment.state === "open") cut += 1;
      return [];
    }
    if (sameRecord(fresh, record)) return [record];
    changed = true;
    return [fresh];
  });
  if (changed) useComposerDraftStore.getState().setExtraContexts(threadRef, next);
  return { cut };
}

export const cutTagsToast = (count: number) => ({
  type: "info" as const,
  title: count === 1 ? "A comment's moment was cut" : `${count} comments' moments were cut`,
  description:
    count === 1
      ? "It was taken out of your message. It stays in the Comments tab."
      : "They were taken out of your message. They stay in the Comments tab.",
});

/**
 * Whether a provider's adapter takes a message's images. An ACP agent that did not negotiate
 * image prompts refuses the whole turn, and the page can't see that, so only Claude and Codex
 * get pictures; every other provider gets the comments as text.
 */
export const providerTakesCommentPictures = (provider: string) =>
  provider === "claudeAgent" || provider === "codex";

/**
 * A message sent to several models shares one attachment list, so it carries pictures only when
 * every model's provider takes them; one that doesn't would refuse its whole turn.
 */
export const sendTakesCommentPictures = (providers: ReadonlyArray<string>) =>
  providers.length > 0 && providers.every(providerTakesCommentPictures);

/** The list could not be read at send, so nothing was sent (a cut or closed comment might be). */
export const commentsUncheckedToast = () => ({
  type: "warning" as const,
  title: "Couldn't check your comments",
  description: "Your message wasn't sent. Try again.",
});

export interface CommentSend {
  /** The message text, without the tags that were dropped and with every tag's current words. */
  readonly prompt: string;
  /** Every extra record of the message; comment records are as the comments are now. */
  readonly records: ReadonlyArray<ComposerContextRecord>;
  /** The pictures, as image attachments made for this send. */
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly sendOnlyImageIds: ReadonlySet<string>;
  /** What a failed send puts back in the chat box. */
  readonly restorable: ReadonlyArray<ComposerContextRecord>;
  /** Tags dropped because their moment was cut. */
  readonly cut: number;
}

const NO_IMAGE_IDS: ReadonlySet<string> = new Set();

/** A message with no comment tags goes out as it is. */
export function unchangedCommentSend(
  prompt: string,
  records: ReadonlyArray<ComposerContextRecord>,
): CommentSend {
  return {
    prompt,
    records,
    images: [],
    sendOnlyImageIds: NO_IMAGE_IDS,
    restorable: records,
    cut: 0,
  };
}

/** A comment's picture as a small JPEG, or null when it has none or it can't be read. */
export type CommentPictureLoader = (
  record: VideoCommentContextRecord,
) => Promise<{ readonly file: File; readonly previewUrl: string } | null>;

/**
 * Makes a message's comment records ready to send, against the list as it is now. A comment that
 * is cut, sent, closed or gone is dropped with its tag. The first comments, in the order of their
 * tags, get their picture. Null when the list could not be read (`comments: null`): the send
 * stops, because a tag might be of a comment that was cut or closed since it was last shown.
 */
export async function prepareCommentSend(input: {
  readonly prompt: string;
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly comments: ReadonlyArray<CommentView> | null;
  /** Images and files the message already carries. */
  readonly attachmentCount: number;
  /** False for a provider that takes no pictures: every comment goes as text. */
  readonly pictures: boolean;
  readonly loadPicture: CommentPictureLoader;
}): Promise<CommentSend | null> {
  if (input.comments === null) return null;
  const views = new Map(input.comments.map((view) => [view.comment.id, view]));
  const tagOrder = collectComposerContextReferences(input.prompt).map(
    (occurrence) => occurrence.contextId as string,
  );
  const position = (record: ComposerContextRecord) => {
    const at = tagOrder.indexOf(record.contextId);
    return at === -1 ? Number.POSITIVE_INFINITY : at;
  };
  let cut = 0;
  const dropped = new Set<string>();
  const current = new Map<string, VideoCommentContextRecord>();
  for (const record of input.records) {
    if (!isVideoCommentRecord(record)) continue;
    // A record whose tag is no longer in the text is not part of the message.
    if (!tagOrder.includes(record.contextId)) {
      dropped.add(record.contextId);
      continue;
    }
    const view = views.get(record.commentId);
    const fresh = view === undefined ? null : videoCommentRecord(record.projectId, view);
    if (fresh === null) {
      dropped.add(record.contextId);
      if (view !== undefined && "cut" in view.place && view.comment.state === "open") cut += 1;
      continue;
    }
    current.set(record.contextId, fresh);
  }

  const pictureSlots = input.pictures
    ? Math.max(
        0,
        Math.min(
          VIDEO_COMMENT_PICTURES_PER_MESSAGE,
          PROVIDER_SEND_TURN_MAX_ATTACHMENTS - input.attachmentCount,
        ),
      )
    : 0;
  const inMessageOrder = [...current.values()].toSorted((a, b) => position(a) - position(b));
  const hasPicture = (record: VideoCommentContextRecord) =>
    views.get(record.commentId)?.comment.stillPath !== undefined;
  const withPicture = inMessageOrder.filter(hasPicture);
  const loaded = await Promise.all(
    withPicture.slice(0, pictureSlots).map(async (record) => ({
      record,
      picture: await input.loadPicture(record).catch(() => null),
    })),
  );
  const images: ComposerImageAttachment[] = [];
  const sent = new Map<string, VideoCommentContextRecord>(current);
  for (const { record, picture } of loaded) {
    if (picture === null) continue;
    const id = `comment-still-${randomUUID()}`;
    images.push({
      type: "image",
      id,
      name: videoCommentPictureName(record.commentId),
      mimeType: picture.file.type,
      sizeBytes: picture.file.size,
      previewUrl: picture.previewUrl,
      file: picture.file,
    });
    sent.set(record.contextId, {
      ...record,
      stillContextId: toKindScopedComposerContextId("image", id),
    });
  }
  for (const record of withPicture.slice(pictureSlots)) {
    sent.set(record.contextId, { ...record, stillLeftOut: true });
  }

  let prompt = input.prompt;
  for (const contextId of dropped) prompt = removeInlineContextReference(prompt, contextId).prompt;
  prompt = replaceComposerContextReferences(prompt, (occurrence) => {
    const record = sent.get(occurrence.contextId);
    return record === undefined || record.label === occurrence.label
      ? occurrence.source
      : formatComposerContextReference(record);
  });
  const others = input.records.filter((record) => !isVideoCommentRecord(record));
  return {
    prompt,
    records: [...others, ...inMessageOrder.map((record) => sent.get(record.contextId)!)],
    images,
    sendOnlyImageIds: new Set(images.map((image) => image.id)),
    restorable: [...others, ...inMessageOrder],
    cut,
  };
}
