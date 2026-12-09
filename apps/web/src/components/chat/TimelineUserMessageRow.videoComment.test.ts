// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-084: a sent comment's picture belongs to its tag, not to the message's media. */
import type { ComposerContextRecord, KnownComposerContextRecord } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ChatImageAttachment } from "../../types";
import { isChipOwnedImage, resolveVideoCommentImage } from "./TimelineUserMessageRow.logic";

const image = (id: string, name: string): ChatImageAttachment => ({
  type: "image",
  id,
  name,
  mimeType: "image/jpeg",
  sizeBytes: 1,
  previewUrl: `blob:${id}`,
});

const comment = {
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
  stillContextId: "image_still-1",
} as unknown as Extract<KnownComposerContextRecord, { kind: "video-comment" }>;

const imageRecord = {
  version: 1,
  kind: "image",
  contextId: "image_still-1",
  label: "comment-c1.jpg",
  attachmentId: "attachment-9",
  name: "comment-c1.jpg",
  mimeType: "image/jpeg",
  sizeBytes: 1,
} as unknown as ComposerContextRecord;

describe("a sent comment's picture", () => {
  it("is found through the comment's image record", () => {
    const userImages = [
      image("attachment-1", "holiday.jpg"),
      image("attachment-9", "comment-c1.jpg"),
    ];
    const recordsById = new Map([[imageRecord.contextId as string, imageRecord]]);
    expect(resolveVideoCommentImage({ record: comment, recordsById, userImages })?.id).toBe(
      "attachment-9",
    );
    // Sent as text: there is no image to find.
    const { stillContextId: _still, ...textOnly } = comment;
    expect(resolveVideoCommentImage({ record: textOnly, recordsById, userImages })).toBeNull();
    expect(
      resolveVideoCommentImage({ record: comment, recordsById: new Map(), userImages }),
    ).toBeNull();
  });

  it("is not shown again as the message's own media", () => {
    expect(isChipOwnedImage(image("a", "comment-c1.jpg"))).toBe(true);
    expect(isChipOwnedImage(image("a", "preview-annotation-7.png"))).toBe(true);
    expect(isChipOwnedImage(image("a", "holiday.jpg"))).toBe(false);
  });
});
