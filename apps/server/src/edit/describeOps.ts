// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A version's line for a change whose caller gave none (S7V-069): an Editor action on the
 * timeline or transcript, worded from its ops in editing words, with the time or amount where the
 * op has one (S7V-104). Tools and imports pass their own line.
 */
import type {
  EditDocument,
  EditItemProps,
  EditOp,
  EditOrigin,
  EditRational,
  EditTrack,
  EditTrackProps,
} from "@t3tools/contracts";

type TrackKind = EditTrack["kind"];

/** What one item of each track kind is called. */
const NOUN: Record<TrackKind, { readonly one: string; readonly many: string }> = {
  video: { one: "clip", many: "clips" },
  overlay: { one: "overlay", many: "overlays" },
  caption: { one: "caption", many: "captions" },
  sfx: { one: "sound effect", many: "sound effects" },
  music: { one: "music clip", many: "music clips" },
};

const TRACK_NAME: Record<TrackKind, string> = {
  video: "a video track",
  overlay: "an overlay track",
  caption: "a captions track",
  sfx: "a sound effects track",
  music: "a music track",
};

const ADDED: Record<TrackKind, string> = {
  video: "Added a clip",
  overlay: "Added an overlay",
  caption: "Added a caption",
  sfx: "Added a sound effect",
  music: "Added music",
};

/** A place on the timeline as the player shows it: 1:33, or 1:02:05 from an hour up. */
const clockAt = (frames: number, fps: EditRational) => {
  const seconds = Math.floor((frames * fps.den) / fps.num);
  const ss = String(seconds % 60).padStart(2, "0");
  if (seconds < 3600) return `${Math.floor(seconds / 60)}:${ss}`;
  const mm = String(Math.floor(seconds / 60) % 60).padStart(2, "0");
  return `${Math.floor(seconds / 3600)}:${mm}:${ss}`;
};

/** A length in whole seconds, or tenths under ten: "14 s", "0.7 s". */
const lengthOf = (frames: number, fps: EditRational) => {
  const seconds = (frames * fps.den) / fps.num;
  return seconds < 9.95 ? `${Math.round(seconds * 10) / 10} s` : `${Math.round(seconds)} s`;
};

const kindOfItem = (document: EditDocument, itemId: string): TrackKind | undefined =>
  document.tracks.find((track) => track.items.some((item) => item.id === itemId))?.kind;

const kindOfTrack = (document: EditDocument, trackId: string): TrackKind | undefined =>
  document.tracks.find((track) => track.id === trackId)?.kind;

const itemOf = (document: EditDocument, itemId: string) => {
  for (const track of document.tracks) {
    const item = track.items.find((candidate) => candidate.id === itemId);
    if (item !== undefined) return item;
  }
  return undefined;
};

const mediaName = (document: EditDocument, mediaId: string) => {
  const media = document.media.find((entry) => entry.id === mediaId);
  const path = media?.label ?? media?.path?.split(/[\\/]/u).at(-1);
  return path?.replace(/\.[A-Za-z0-9]{1,8}$/u, "") ?? "a clip";
};

/** The kept frames of one media on one track: what a cut or a put-back changes. */
const keptFrames = (document: EditDocument, trackId: string, mediaId: string) =>
  document.tracks
    .find((track) => track.id === trackId)
    ?.items.reduce(
      (total, item) => total + ("media" in item && item.media === mediaId ? item.duration : 0),
      0,
    ) ?? 0;

const nounOf = (kind: TrackKind | undefined, count: number) => {
  const noun = NOUN[kind ?? "video"];
  return count === 1 ? `a ${noun.one}` : `${count} ${noun.many}`;
};

const article = (kind: TrackKind | undefined) => (kind === "overlay" ? "an" : "a");

function itemPropsLine(document: EditDocument, itemId: string, props: EditItemProps): string {
  const kind = kindOfItem(document, itemId);
  const noun = NOUN[kind ?? "video"].one;
  if (props.zoom !== undefined) {
    const start = itemOf(document, itemId)?.start;
    if (props.zoom === null) return "Took out a zoom";
    return start === undefined ? "Zoomed in" : `Zoomed in at ${clockAt(start, document.fps)}`;
  }
  if (props.muted !== undefined && props.muted !== null) {
    return `${props.muted ? "Muted" : "Unmuted"} ${article(kind)} ${noun}`;
  }
  if (props.gainDb !== undefined) return "Changed the volume";
  if (props.fadeInFrames !== undefined || props.fadeOutFrames !== undefined) {
    return `Changed ${article(kind)} ${noun}'s fade`;
  }
  if (props.text !== undefined || props.words !== undefined) return "Changed a caption's words";
  if (props.style !== undefined) return `Changed ${article(kind)} ${noun}'s look`;
  if (props.transform !== undefined) return `Moved or resized ${article(kind)} ${noun}`;
  if (props.opacity !== undefined) return `Changed ${article(kind)} ${noun}'s transparency`;
  if (props.label !== undefined) return `Renamed ${article(kind)} ${noun}`;
  if (props.linkId !== undefined) return `Linked ${article(kind)} ${noun}'s sound`;
  return `Changed ${article(kind)} ${noun}`;
}

function trackPropsLine(document: EditDocument, trackId: string, props: EditTrackProps): string {
  const kind = kindOfTrack(document, trackId);
  const name = kind === undefined ? "the sound" : NOUN[kind].many;
  if (props.duck !== undefined) {
    return props.duck === null ? "Stopped dipping the music" : "Dipped the music under speech";
  }
  if (props.muted !== undefined && props.muted !== null) {
    return `${props.muted ? "Muted" : "Unmuted"} all ${name}`;
  }
  if (props.locked !== undefined && props.locked !== null) {
    return `${props.locked ? "Locked" : "Unlocked"} all ${name}`;
  }
  if (props.label !== undefined)
    return `Renamed ${kind === undefined ? "a row" : TRACK_NAME[kind]}`;
  return `Changed the ${kind === undefined ? "timeline" : NOUN[kind].many} settings`;
}

/** One op's line, with its time or amount, before any counting. */
function opLine(document: EditDocument, op: EditOp): string {
  const fps = document.fps;
  switch (op._tag) {
    case "setKeepRanges": {
      const before = keptFrames(document, op.trackId, op.mediaId);
      const after = op.ranges.reduce((total, range) => total + range.duration, 0);
      if (after < before)
        return `Cut ${lengthOf(before - after, fps)} from ${mediaName(document, op.mediaId)}`;
      if (after > before) return `Put back ${lengthOf(after - before, fps)}`;
      return "Changed the cuts";
    }
    case "restoreRange":
      return `Put back ${lengthOf(op.range.duration, fps)}`;
    case "setCaptions":
      return "Changed the captions";
    case "insertItem": {
      const kind = kindOfTrack(document, op.trackId);
      return `${ADDED[kind ?? "video"]} at ${clockAt(op.item.start, fps)}`;
    }
    case "moveItem":
      return `Moved ${nounOf(kindOfItem(document, op.itemId), 1)} to ${clockAt(op.start, fps)}`;
    case "trimItem":
      return `Trimmed the ${NOUN[kindOfItem(document, op.itemId) ?? "video"].one}'s ${op.edge} to ${clockAt(op.frame, fps)}`;
    case "splitItem":
      return `Split the ${NOUN[kindOfItem(document, op.itemId) ?? "video"].one} at ${clockAt(op.atFrame, fps)}`;
    case "deleteItem": {
      const kinds = new Set(op.itemIds.map((id) => kindOfItem(document, id)));
      const kind = kinds.size === 1 ? [...kinds][0] : "video";
      const what = nounOf(kind, op.itemIds.length);
      return op.ripple ? `Deleted ${what} and closed the gap` : `Deleted ${what}`;
    }
    case "setItemProps":
      return itemPropsLine(document, op.itemId, op.props);
    case "addTrack":
      return `Added ${TRACK_NAME[op.track.kind]}`;
    case "setCaptionStyle":
      return "Changed the caption style";
    case "setTrackProps":
      return trackPropsLine(document, op.trackId, op.props);
    case "putMedia":
      return `Added ${op.media.label ?? mediaName({ ...document, media: [op.media] }, op.media.id)} to Media`;
    case "removeMedia":
      return `Removed ${mediaName(document, op.mediaId)} from Media`;
    case "setMarkers":
      return "Changed the markers";
    case "setCanvas":
      return "Changed the video's shape";
  }
}

/** Several ops of one kind are one counted line ("Moved 3 clips"), as a group move is (S7V-034). */
function countedLine(document: EditDocument, ops: ReadonlyArray<EditOp>): string | null {
  const first = ops[0]!;
  const kinds = new Set(
    ops.map((op) => ("itemId" in op ? kindOfItem(document, op.itemId) : undefined)),
  );
  const kind = kinds.size === 1 ? [...kinds][0] : "video";
  const noun = NOUN[kind ?? "video"].many;
  // One place shared by every op (S splitting each clip under the playhead) keeps its time.
  const at = (frames: ReadonlyArray<string | number>, frame: number, word = "at") =>
    new Set(frames).size === 1 ? ` ${word} ${clockAt(frame, document.fps)}` : "";
  switch (first._tag) {
    case "moveItem":
      return `Moved ${ops.length} ${noun}${at(
        ops.map((op) => (op._tag === "moveItem" ? op.start : -1)),
        first.start,
        "to",
      )}`;
    case "trimItem":
      return `Trimmed ${ops.length} ${noun}${at(
        ops.map((op) => (op._tag === "trimItem" ? `${op.edge}@${op.frame}` : "")),
        first.frame,
        "to",
      )}`;
    case "splitItem":
      return `Split ${ops.length} ${noun}${at(
        ops.map((op) => (op._tag === "splitItem" ? op.atFrame : -1)),
        first.atFrame,
      )}`;
    case "setItemProps":
      return `Changed ${ops.length} ${noun}`;
    case "deleteItem": {
      const ids = ops.flatMap((op) => (op._tag === "deleteItem" ? op.itemIds : []));
      const deleted = new Set(ids.map((id) => kindOfItem(document, id)));
      const what = nounOf(deleted.size === 1 ? [...deleted][0] : "video", ids.length);
      return first.ripple ? `Deleted ${what} and closed the gap` : `Deleted ${what}`;
    }
    default:
      return null;
  }
}

/** One line naming each kind of change once, in the order the ops make them. */
export const describeOps = (
  ops: ReadonlyArray<EditOp>,
  document: EditDocument,
  origin?: EditOrigin,
): string => {
  // A text edit's splits and deletes are one change to the user (S7V-038).
  if (origin === "transcript" && ops.length > 0) {
    return ops.every((op) => op._tag === "restoreRange")
      ? "Put back words in the transcript"
      : "Cut words in the transcript";
  }
  if (ops.length === 0) return "Changed the edit";
  const groups = new Map<EditOp["_tag"], EditOp[]>();
  for (const op of ops) groups.set(op._tag, [...(groups.get(op._tag) ?? []), op]);
  const lines = [...groups.values()].flatMap((group) => {
    const counted = group.length === 1 ? null : countedLine(document, group);
    return counted === null ? group.map((op) => opLine(document, op)) : [counted];
  });
  return [...new Set(lines)].join("; ");
};
