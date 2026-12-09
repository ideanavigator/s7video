import { type ChatFileAttachment, type ChatImageAttachment } from "../../types";
import type { ComposerContextRecord, KnownComposerContextRecord } from "@t3tools/contracts";
import { asKnownContextRecord } from "~/lib/composerContextRecords";
import { isVideoCommentPictureName } from "@t3tools/shared/videoCommentContext";

export function userMessageFileLabel(file: Pick<ChatFileAttachment, "name" | "source">) {
  return file.source?._tag === "pasted-text" ? "Pasted text" : file.name;
}

/**
 * Images a context chip shows in its own card, so the message does not show them again as media:
 * a preview annotation's crop and (s7video, S7V-084) a comment's picture.
 */
export const isChipOwnedImage = (image: Pick<ChatImageAttachment, "name">) =>
  image.name.startsWith("preview-annotation-") || isVideoCommentPictureName(image.name);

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
