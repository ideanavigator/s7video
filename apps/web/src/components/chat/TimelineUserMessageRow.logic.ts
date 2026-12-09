import { type ChatFileAttachment, type ChatImageAttachment } from "../../types";
import type { ComposerContextRecord, KnownComposerContextRecord } from "@t3tools/contracts";
import { asKnownContextRecord } from "~/lib/composerContextRecords";

export function userMessageFileLabel(file: Pick<ChatFileAttachment, "name" | "source">) {
  return file.source?._tag === "pasted-text" ? "Pasted text" : file.name;
}

/**
 * The attachments that are a comment's picture in this message (s7video, S7V-084): the images a
 * `video-comment` record points at through `stillContextId`. A file name alone decides nothing,
 * so a picture the user attached is never taken for one.
 */
export function videoCommentPictureIds(
  recordsById: ReadonlyMap<string, ComposerContextRecord>,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const entry of recordsById.values()) {
    const record = asKnownContextRecord(entry);
    if (record?.kind !== "video-comment" || record.stillContextId === undefined) continue;
    const still = asKnownContextRecord(recordsById.get(record.stillContextId));
    if (still?.kind === "image") ids.add(still.attachmentId);
  }
  return ids;
}

/**
 * Images a context chip shows in its own card, so the message does not show them again as media:
 * a preview annotation's crop and a comment's picture.
 */
export const isChipOwnedImage = (
  image: Pick<ChatImageAttachment, "id" | "name">,
  commentPictureIds: ReadonlySet<string>,
) => image.name.startsWith("preview-annotation-") || commentPictureIds.has(image.id);

/** The picture a sent comment carries, found through its image record. */
export function resolveVideoCommentImage(input: {
  record: Extract<KnownComposerContextRecord, { kind: "video-comment" }>;
  recordsById: ReadonlyMap<string, ComposerContextRecord>;
  userImages: ReadonlyArray<ChatImageAttachment>;
}): ChatImageAttachment | null {
  const still = input.record.stillContextId
    ? asKnownContextRecord(input.recordsById.get(input.record.stillContextId))
    : undefined;
  return still?.kind === "image"
    ? (input.userImages.find((image) => image.id === still.attachmentId) ?? null)
    : null;
}

export function resolvePreviewAnnotationImage(input: {
  record: Extract<KnownComposerContextRecord, { kind: "preview-annotation" }>;
  recordsById: ReadonlyMap<string, ComposerContextRecord>;
  userImages: ReadonlyArray<ChatImageAttachment>;
  previewImages: ReadonlyArray<ChatImageAttachment>;
  annotationRecordIds: ReadonlyArray<string>;
}): ChatImageAttachment | null {
  const screenshotRecord = input.record.screenshotContextId
    ? asKnownContextRecord(input.recordsById.get(input.record.screenshotContextId))
    : undefined;
  return (
    (screenshotRecord?.kind === "image"
      ? input.userImages.find((image) => image.id === screenshotRecord.attachmentId)
      : undefined) ??
    input.previewImages.find(
      (image) => image.name === `preview-annotation-${input.record.annotationId}.png`,
    ) ??
    input.previewImages[input.annotationRecordIds.indexOf(input.record.contextId)] ??
    null
  );
}
