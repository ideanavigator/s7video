// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Which chat attachments are clips (S7V-105): a video or audio file sent in a video project's chat
 * goes to Media when the message is sent. Images and text stay chat attachments only.
 */
import { mediaKindFromPath } from "./mediaPreview.ts";

export function isSentMediaAttachment(attachment: {
  readonly type: string;
  readonly name: string;
  readonly mimeType: string;
}): boolean {
  if (attachment.type === "image") return false;
  const mimeType = attachment.mimeType.toLowerCase();
  if (mimeType.startsWith("video/") || mimeType.startsWith("audio/")) return true;
  const kind = mediaKindFromPath(attachment.name);
  return kind === "video" || kind === "audio";
}
