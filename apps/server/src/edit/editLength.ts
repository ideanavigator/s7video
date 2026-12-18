// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { EditDocument } from "@t3tools/contracts";

/** The edit's length: the end of its last item on any track. */
export const editDurationFrames = (document: Pick<EditDocument, "tracks">) => {
  let end = 0;
  for (const track of document.tracks) {
    for (const item of track.items) end = Math.max(end, item.start + item.duration);
  }
  return end;
};

const isFrameItem = (item: unknown): item is { start: number; duration: number } =>
  typeof item === "object" &&
  item !== null &&
  Number.isInteger((item as { start?: unknown }).start) &&
  Number.isInteger((item as { duration?: unknown }).duration);

/**
 * The length of a saved `edit.json` text, for a version's record (S7V-103); undefined when the
 * text isn't an edit, so a damaged object never blocks saving a version.
 */
export const editTextDurationFrames = (editJson: string): number | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(editJson);
  } catch {
    return undefined;
  }
  const tracks = (parsed as { tracks?: unknown } | null)?.tracks;
  if (!Array.isArray(tracks)) return undefined;
  return editDurationFrames({
    tracks: tracks.map((track: { items?: unknown }) => ({
      items: Array.isArray(track?.items) ? track.items.filter(isFrameItem) : [],
    })) as unknown as EditDocument["tracks"],
  });
};
