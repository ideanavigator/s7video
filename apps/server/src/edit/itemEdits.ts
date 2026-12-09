// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The agent's item edits (S7V-086, `video_edit_items`): trim, move, split, delete, caption text
 * and volume, mapped onto the edit ops the timeline already uses. Pure: ops from the document.
 * Every op is checked against the edit as the ops before it leave it, so a refusal names the op
 * and nothing is applied. `video_edit_read`'s item list (`listItems`) gives the ids.
 */
import {
  type EditDocument,
  type EditItem,
  type EditOp,
  type EditTrack,
  validateEditDocument,
} from "@t3tools/contracts";
import {
  type CaptionFix,
  captionFixesOf,
  captionMediaOfItem,
  captionRuns,
  retextCaptionWords,
  transcriptCaptionTrackOf,
  withCaptionFix,
} from "@t3tools/shared/captionWords";

import { applyEditOps } from "./applyEditOps.ts";

const ITEM_OPS_MAX = 20;
/** The volume an agent may set on a clip or sound, in dB against its own level. */
const GAIN_DB = { min: -30, max: 12 } as const;
const ITEM_LIST_MAX = 200;

const ITEM_OPS_FORMAT =
  'Each op is an object with "op": trim {itemId, edge: "start" or "end", frame}, move {itemId, start, toTrackId?}, split {itemId, atFrame}, delete {itemIds, ripple}, captionText {itemId, text} or volume {itemId, gainDb?, muted?}. Frames are edit frames.';

/** The keys each op takes, as `ITEM_OPS_FORMAT` names them. */
const OP_KEYS = new Map<string, ReadonlyArray<string>>([
  ["trim", ["itemId", "edge", "frame"]],
  ["move", ["itemId", "start", "toTrackId"]],
  ["split", ["itemId", "atFrame"]],
  ["delete", ["itemIds", "ripple"]],
  ["captionText", ["itemId", "text"]],
  ["volume", ["itemId", "gainDb", "muted"]],
]);

const READ_IDS = "Read the ids with video_edit_read and items.";

export type ItemEdits =
  | {
      readonly _tag: "ops";
      readonly ops: ReadonlyArray<EditOp>;
      /** The version's line, in editing words. */
      readonly summary: string;
    }
  /** `index` is the refused op's place in the call (0-based); null when the call itself is wrong. */
  | { readonly _tag: "refused"; readonly index: number | null; readonly reason: string };

class Refusal extends Error {}
const refuse = (reason: string): never => {
  throw new Refusal(reason);
};

type Fields = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `{op: "trim", …}`, or the same op wrapped as `{trim: {…}}`. */
const shapeOf = (raw: unknown): { readonly name: string; readonly fields: Fields } => {
  if (isRecord(raw)) {
    if (typeof raw["op"] === "string") return { name: raw["op"], fields: raw };
    const [key, ...others] = Object.keys(raw);
    const inner = key === undefined ? undefined : raw[key];
    if (key !== undefined && others.length === 0 && isRecord(inner)) {
      return { name: key, fields: inner };
    }
  }
  return refuse(ITEM_OPS_FORMAT);
};

const idOf = (fields: Fields, key: string, op: string): string => {
  const value = fields[key];
  return typeof value === "string" && value !== "" ? value : refuse(`${op} needs ${key}.`);
};

const frameOf = (fields: Fields, key: string, op: string): number => {
  const value = fields[key];
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : refuse(`${op} needs ${key}: a whole edit frame, 0 or more.`);
};

const NOUNS: Record<EditTrack["kind"], string> = {
  video: "clip",
  caption: "caption",
  sfx: "sound",
  music: "sound",
  overlay: "overlay",
};

const locate = (document: EditDocument, itemId: string) => {
  for (const track of document.tracks) {
    const item = (track.items as ReadonlyArray<EditItem>).find((entry) => entry.id === itemId);
    if (item !== undefined) return { track, item, noun: NOUNS[track.kind] };
  }
  return refuse(`There is no item "${itemId}" in the edit. ${READ_IDS}`);
};

/** Captions made from the speech follow the clips; only their words can be changed (S7V-075). */
const refuseSpeechCaption = (document: EditDocument, track: EditTrack, itemId: string) => {
  if (track.id === transcriptCaptionTrackOf(document)?.id) {
    refuse(
      `"${itemId}" is a caption made from the speech: it follows its clip and can't be trimmed, moved, split or deleted on its own. Change its words with captionText, or cut the clip under it.`,
    );
  }
};

/**
 * The fix that keeps a changed stretch of a speech caption through later rebuilds: the stretch in
 * its clip's own frames, through the run that shows it. `base` is the edit before the call, where
 * the captions still match the video track (ops earlier in the call may have moved the clips).
 */
const fixFor = (
  base: EditDocument,
  media: string,
  changed: NonNullable<ReturnType<typeof retextCaptionWords>>["changed"],
): CaptionFix => {
  const run = captionRuns(base).find(
    (entry) =>
      entry.media === media &&
      entry.start <= changed.from &&
      changed.to <= entry.start + entry.frames,
  );
  if (run === undefined) {
    return refuse(
      "This caption no longer matches its clip, so the new words can't be kept. Run video_add_captions to refresh the captions, then try again.",
    );
  }
  const shift = run.sourceIn - run.start;
  return {
    media,
    from: changed.from + shift,
    to: changed.to + shift,
    words: changed.words.map((word) => ({ ...word, start: word.start + shift })),
    // A stretch at the run's edge may start or end with a word the edge cut (`fixedWords`).
    ...(changed.from === run.start ? { cutStart: true } : {}),
    ...(changed.to === run.start + run.frames ? { cutEnd: true } : {}),
  };
};

/** The edit ops for one op of the call, and its phrase for the version's line. */
const opsFor = (
  base: EditDocument,
  now: EditDocument,
  raw: unknown,
): { readonly ops: EditOp[]; readonly phrase: string } => {
  const { name, fields } = shapeOf(raw);
  // The ops are bare objects, so a misnamed key would be dropped without a word: refuse it.
  const keys = OP_KEYS.get(name) ?? refuse(ITEM_OPS_FORMAT);
  const unknown = Object.keys(fields).find((key) => key !== "op" && !keys.includes(key));
  if (unknown !== undefined) {
    refuse(`${name} has no "${unknown}". It takes ${keys.join(", ")}.`);
  }
  switch (name) {
    case "trim": {
      const itemId = idOf(fields, "itemId", name);
      const edge = fields["edge"];
      if (edge !== "start" && edge !== "end") refuse('trim needs edge: "start" or "end".');
      const frame = frameOf(fields, "frame", name);
      const { track, noun } = locate(now, itemId);
      refuseSpeechCaption(now, track, itemId);
      return {
        ops: [{ _tag: "trimItem", itemId, edge: edge as "start" | "end", frame }],
        phrase: `Trimmed a ${noun}`,
      };
    }
    case "move": {
      const itemId = idOf(fields, "itemId", name);
      const start = frameOf(fields, "start", name);
      const toTrackId = fields["toTrackId"];
      if (toTrackId !== undefined && typeof toTrackId !== "string") {
        refuse("move's toTrackId is a track id, as video_edit_read lists them.");
      }
      const { track, noun } = locate(now, itemId);
      refuseSpeechCaption(now, track, itemId);
      return {
        ops: [
          {
            _tag: "moveItem",
            itemId,
            start,
            ...(typeof toTrackId === "string" ? { toTrackId } : {}),
          },
        ],
        phrase: `Moved a ${noun}`,
      };
    }
    case "split": {
      const itemId = idOf(fields, "itemId", name);
      const atFrame = frameOf(fields, "atFrame", name);
      const { track, noun } = locate(now, itemId);
      refuseSpeechCaption(now, track, itemId);
      return { ops: [{ _tag: "splitItem", itemId, atFrame }], phrase: `Split a ${noun}` };
    }
    case "delete": {
      const ids = fields["itemIds"];
      if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string")) {
        return refuse("delete needs itemIds: a list of item ids.");
      }
      const ripple = fields["ripple"];
      if (ripple !== undefined && typeof ripple !== "boolean") {
        refuse("delete's ripple is true (close the gap) or false (leave it).");
      }
      const itemIds = ids as ReadonlyArray<string>;
      const nouns = itemIds.map((itemId) => {
        const { track, noun } = locate(now, itemId);
        refuseSpeechCaption(now, track, itemId);
        return noun;
      });
      return {
        ops: [{ _tag: "deleteItem", itemIds, ripple: ripple === true }],
        phrase: itemIds.length === 1 ? `Deleted a ${nouns[0]}` : `Deleted ${itemIds.length} items`,
      };
    }
    case "captionText": {
      const itemId = idOf(fields, "itemId", name);
      const { track, noun } = locate(now, itemId);
      const item =
        track.kind === "caption" ? track.items.find((entry) => entry.id === itemId) : undefined;
      if (track.kind !== "caption" || item === undefined) {
        return refuse(
          `"${itemId}" is a ${noun}, not a caption. captionText changes a caption's words.`,
        );
      }
      const text =
        typeof fields["text"] === "string" ? fields["text"].trim().split(/\s+/u).join(" ") : "";
      if (text === "") {
        return refuse("captionText needs text: the caption's words as they should read.");
      }
      const phrase = "Fixed a caption's words";
      // No word timing: only the text changes, and the export spreads it over the caption.
      if (item.words === undefined || item.words.length === 0) {
        return {
          ops: text === item.text ? [] : [{ _tag: "setItemProps", itemId, props: { text } }],
          phrase,
        };
      }
      const next = retextCaptionWords(item.words, text);
      if (next === null) return { ops: [], phrase };
      const ops: EditOp[] = [
        {
          _tag: "setItemProps",
          itemId,
          props: { text: next.words.map((word) => word.text).join(" "), words: next.words },
        },
      ];
      const media = captionMediaOfItem(item);
      if (track.id === transcriptCaptionTrackOf(now)?.id && media !== undefined) {
        const fixes = withCaptionFix(captionFixesOf(now), fixFor(base, media, next.changed));
        const s7 = isRecord(track.metadata?.["s7"]) ? track.metadata["s7"] : {};
        ops.push({
          _tag: "setTrackProps",
          trackId: track.id,
          props: { metadata: { ...track.metadata, s7: { ...s7, fixes } } },
        });
      }
      return { ops, phrase };
    }
    case "volume": {
      const itemId = idOf(fields, "itemId", name);
      const { gainDb, muted } = fields;
      if (gainDb === undefined && muted === undefined) refuse("volume needs gainDb or muted.");
      if (
        gainDb !== undefined &&
        !(
          typeof gainDb === "number" &&
          Number.isFinite(gainDb) &&
          gainDb >= GAIN_DB.min &&
          gainDb <= GAIN_DB.max
        )
      ) {
        refuse(
          `volume's gainDb is from ${GAIN_DB.min} to ${GAIN_DB.max} dB; 0 is the clip's own level.`,
        );
      }
      if (muted !== undefined && typeof muted !== "boolean") {
        refuse("volume's muted is true or false.");
      }
      const { track, noun } = locate(now, itemId);
      if (track.kind !== "video" && track.kind !== "sfx" && track.kind !== "music") {
        return refuse(`"${itemId}" is a ${noun}; it has no sound to change.`);
      }
      if (track.kind !== "video" && muted !== undefined) {
        return refuse(
          `"${itemId}" is a sound, and a sound has no mute. Turn it down with gainDb, or delete it.`,
        );
      }
      return {
        ops: [
          {
            _tag: "setItemProps",
            itemId,
            props: {
              ...(typeof gainDb === "number" ? { gainDb } : {}),
              ...(typeof muted === "boolean" ? { muted } : {}),
            },
          },
        ],
        phrase:
          muted === undefined
            ? `Changed a ${noun}'s volume`
            : `${muted ? "Muted" : "Unmuted"} a ${noun}`,
      };
    }
    default:
      return refuse(ITEM_OPS_FORMAT);
  }
};

/**
 * The edit ops for the call's ops, in order, or the first op that can't apply and why. A call that
 * would leave the edit invalid (an overlap, a trim past the clip's media) is refused at the first
 * op after which it is.
 */
export function itemEditOps(document: EditDocument, raw: ReadonlyArray<unknown>): ItemEdits {
  if (raw.length === 0 || raw.length > ITEM_OPS_MAX) {
    return {
      _tag: "refused",
      index: null,
      reason: `Give 1 to ${ITEM_OPS_MAX} ops. ${ITEM_OPS_FORMAT}`,
    };
  }
  const ops: EditOp[] = [];
  const phrases: string[] = [];
  const steps: EditDocument[] = [];
  let now = document;
  for (const [index, entry] of raw.entries()) {
    try {
      const step = opsFor(document, now, entry);
      const applied = applyEditOps(now, step.ops);
      if (applied._tag === "failed") refuse(applied.error.explanation);
      else now = applied.document;
      ops.push(...step.ops);
      if (step.ops.length > 0 && !phrases.includes(step.phrase)) phrases.push(step.phrase);
      steps.push(now);
    } catch (cause) {
      if (!(cause instanceof Refusal)) throw cause;
      return { _tag: "refused", index, reason: cause.message };
    }
  }
  const checked = validateEditDocument(now);
  if (!checked.ok) {
    const index = steps.findIndex((step) => !validateEditDocument(step).ok);
    const first = validateEditDocument(steps[index]!);
    return {
      _tag: "refused",
      index,
      reason: (first.ok ? checked : first).issues[0]?.explanation ?? "The edit would not be valid.",
    };
  }
  return { _tag: "ops", ops, summary: phrases.join("; ") };
}

/** One item as `video_edit_read` lists it: what an agent needs to name it and edit it. */
export interface ItemLine {
  readonly id: string;
  readonly trackId: string;
  readonly start: number;
  readonly duration: number;
  readonly media?: string;
  /** The first frame of the media the item plays. */
  readonly in?: number;
  readonly text?: string;
  readonly gainDb?: number;
  readonly muted?: boolean;
}

const itemLine = (trackId: string, item: EditItem): ItemLine => {
  const fields = item as Partial<Omit<ItemLine, "id" | "trackId" | "start" | "duration">>;
  return {
    id: item.id,
    trackId,
    start: item.start,
    duration: item.duration,
    ...(fields.media === undefined ? {} : { media: fields.media }),
    ...(fields.in === undefined ? {} : { in: fields.in }),
    ...(fields.text === undefined ? {} : { text: fields.text }),
    ...(fields.gainDb === undefined ? {} : { gainDb: fields.gainDb }),
    ...(fields.muted === undefined ? {} : { muted: fields.muted }),
  };
};

const ITEMS_FORMAT =
  "items is a track id as video_edit_read lists them, or edit frames, end exclusive: 0-300.";

/**
 * The items of one track (`where` is its id), or of every track between two edit frames
 * (`"0-300"`, end exclusive), in track then time order; at most 200, with a note when cut short.
 */
export function listItems(
  document: EditDocument,
  where: string,
):
  | { readonly items: ReadonlyArray<ItemLine>; readonly note?: string }
  | { readonly error: string } {
  const track = document.tracks.find((entry) => entry.id === where.trim());
  const range = /^\s*(\d+)\s*-\s*(\d+)\s*$/u.exec(where);
  if (track === undefined && (range === null || Number(range[1]) >= Number(range[2]))) {
    return { error: ITEMS_FORMAT };
  }
  const [from, to] = range === null ? [0, Infinity] : [Number(range[1]), Number(range[2])];
  const all = (track === undefined ? document.tracks : [track]).flatMap((entry) =>
    (entry.items as ReadonlyArray<EditItem>)
      .filter(
        (item) => track !== undefined || (item.start < to && item.start + item.duration > from),
      )
      .map((item) => itemLine(entry.id, item)),
  );
  return all.length <= ITEM_LIST_MAX
    ? { items: all }
    : {
        items: all.slice(0, ITEM_LIST_MAX),
        note: `Showing the first ${ITEM_LIST_MAX} of ${all.length} items. Narrow it with a frame range such as 0-900.`,
      };
}

/** The items of `after` that `before` didn't have as they are now: what a call changed or made. */
export function changedItems(before: EditDocument, after: EditDocument): ItemLine[] {
  const old = new Map(
    before.tracks.flatMap((track) =>
      (track.items as ReadonlyArray<EditItem>).map(
        (item) => [item.id, JSON.stringify([track.id, item])] as const,
      ),
    ),
  );
  return after.tracks.flatMap((track) =>
    (track.items as ReadonlyArray<EditItem>)
      .filter((item) => old.get(item.id) !== JSON.stringify([track.id, item]))
      .map((item) => itemLine(track.id, item)),
  );
}
