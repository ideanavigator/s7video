// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A comment's picture as it goes to the assistant (S7V-084, PRD-003 §7): one JPEG, 960 px on its
 * long side. The comment store only checks a saved picture's PNG signature, so the bytes are
 * decoded here and drawn again: what is sent is a picture this page made, never the stored file.
 */
import { COMMENT_STILL_MAX_BYTES } from "@t3tools/contracts";
import { videoCommentPictureName } from "@t3tools/shared/videoCommentContext";

const COMMENT_PICTURE_LONG_SIDE = 960;
const COMMENT_PICTURE_QUALITY = 0.85;
/** A 960 px JPEG is 100 to 200 KB; anything near this is not one. */
export const COMMENT_PICTURE_MAX_BYTES = 1024 * 1024;
/** No frame the engine renders is larger; a "PNG" that claims more is not decoded further. */
const SOURCE_SIDE_MAX = 8192;
const STILL_BASE64_MAX = Math.ceil(COMMENT_STILL_MAX_BYTES / 3) * 4;

/** The size to draw at: the long side at most 960 px, never enlarged. */
export function commentPictureSize(width: number, height: number) {
  const scale = Math.min(1, COMMENT_PICTURE_LONG_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> | null {
  if (base64.length === 0 || base64.length > STILL_BASE64_MAX) return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * The stored PNG, decoded and drawn again as a JPEG. Null for bytes that are not a picture, a
 * picture of an absurd size, or a result that is too big to be one frame.
 */
export async function commentPictureJpeg(
  commentId: string,
  pngBase64: string,
): Promise<File | null> {
  const bytes = bytesOf(pngBase64);
  if (bytes === null) return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  } catch {
    return null;
  }
  try {
    if (
      bitmap.width < 1 ||
      bitmap.height < 1 ||
      bitmap.width > SOURCE_SIDE_MAX ||
      bitmap.height > SOURCE_SIDE_MAX
    ) {
      return null;
    }
    const size = commentPictureSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (context === null) return null;
    // JPEG has no transparency: anything see-through is drawn over black, like the player.
    context.fillStyle = "#000";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", COMMENT_PICTURE_QUALITY),
    );
    if (blob === null || blob.type !== "image/jpeg" || blob.size > COMMENT_PICTURE_MAX_BYTES) {
      return null;
    }
    return new File([blob], videoCommentPictureName(commentId), { type: "image/jpeg" });
  } finally {
    bitmap.close();
  }
}
