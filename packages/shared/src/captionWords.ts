// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Captions in the edit (S7V-075): transcript words mapped onto the timeline, one caption item per
 * uncut run. A port of the engine's `map_words` (`captions_from_words.py`); the parity test keeps
 * them equal. Only such a track captions the export (S7V-179).
 */
import type {
  EditCaptionCustom,
  EditCaptionTrack,
  EditDocument,
  EditOp,
  EditRational,
  EditTrack,
} from "@t3tools/contracts";

import { type Span, firstVideoTrack, pieceIn, placementsOf, toRate } from "./timelinePlacement.ts";

/** What a caption item needs from a clip's transcript: its rate and its words in clip frames. */
export interface CaptionTranscript {
  readonly fps: EditRational;
  readonly words: ReadonlyArray<{
    readonly text: string;
    readonly startFrame: number;
    /** Exclusive. */
    readonly endFrame: number;
  }>;
}

/** A kept word on the timeline, `end` exclusive. */
export interface TimelineWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** The kept words of one uncut run, and the clip they come from. */
interface CaptionGroup {
  readonly media: string;
  readonly words: TimelineWord[];
}

/** A stretch of the timeline that plays `media` from `sourceIn` without a cut. */
export interface CaptionRun {
  readonly start: number;
  readonly frames: number;
  readonly media: string;
  readonly sourceIn: number;
}

/** The caption a run gives: the shape `setCaptions` takes, ids allocated by the op. */
export interface CaptionItemDraft {
  readonly start: number;
  readonly duration: number;
  readonly text: string;
  readonly words?: ReadonlyArray<{
    readonly text: string;
    readonly start: number;
    readonly duration: number;
  }>;
  /** `s7.media`: the clip the words come from, so a rebuild can keep a clip it can't read. */
  readonly metadata?: { readonly [key: string]: unknown };
}

const CAPTION_TRACK_LABEL = "Captions";
/** `metadata.s7.source` of a caption track rebuilt from the transcripts after every cut. */
const TRANSCRIPT_CAPTION_SOURCE = "transcript";

/** A word in clip frames at the edit's rate, `end` exclusive. */
interface ClipWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/**
 * `words` in time order with no two sharing a frame (S7V-119), so a transcript saved before the
 * engine kept its words apart reads as one saved after. A port of the engine's
 * `transcript_words.apart`: a word starting inside the one before it ends that one where it
 * starts; else (same start) it starts where that one ends; else (wholly inside it) they merge.
 */
function apart(words: ReadonlyArray<ClipWord>): ClipWord[] {
  const out: ClipWord[] = [];
  for (const word of [...words].sort((left, right) => left.start - right.start)) {
    if (word.end <= word.start) continue;
    const last = out.at(-1);
    if (last === undefined || word.start >= last.end) out.push(word);
    else if (word.start > last.start) {
      out[out.length - 1] = { ...last, end: word.start };
      out.push(word);
    } else if (word.end > last.end) out.push({ ...word, start: last.end });
    else out[out.length - 1] = { ...last, text: `${last.text} ${word.text}` };
  }
  return out;
}

/**
 * A caption text fix (S7V-086), kept in the transcript caption track's `metadata.s7.fixes`: the
 * words shown for one stretch of a clip's speech instead of the transcript's. It is tied to the
 * clip's own frames (at the edit's rate), not to a caption item, because items are rebuilt after
 * every cut; so the fix follows its speech through cuts, moves, undo and a fresh "add captions".
 */
export interface CaptionFix {
  readonly media: string;
  /** The speech the fix replaces, in clip frames; `to` is exclusive. */
  readonly from: number;
  readonly to: number;
  /** The words shown instead, in clip frames inside `[from, to)`; none hides the speech's words. */
  readonly words: ReadonlyArray<{
    readonly text: string;
    readonly start: number;
    readonly duration: number;
  }>;
  /**
   * True when the clip's edge cut the stretch's first (`cutStart`) or last (`cutEnd`) word as the
   * fix was made: that word reaches past the stretch, however little of it showed, and goes whole.
   */
  readonly cutStart?: boolean;
  readonly cutEnd?: boolean;
}

const isFrame = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

function isCaptionFix(value: unknown): value is CaptionFix {
  if (typeof value !== "object" || value === null) return false;
  const fix = value as Record<string, unknown>;
  return (
    typeof fix["media"] === "string" &&
    isFrame(fix["from"]) &&
    isFrame(fix["to"]) &&
    fix["to"] > fix["from"] &&
    Array.isArray(fix["words"]) &&
    fix["words"].every(
      (word: Record<string, unknown> | null) =>
        typeof word === "object" &&
        word !== null &&
        typeof word["text"] === "string" &&
        isFrame(word["start"]) &&
        isFrame(word["duration"]) &&
        word["duration"] > 0,
    )
  );
}

/** The edit's caption text fixes, oldest first; anything malformed in the metadata is left out. */
export function captionFixesOf(document: EditDocument): CaptionFix[] {
  const s7 = transcriptCaptionTrackOf(document)?.metadata?.["s7"] as
    | { readonly fixes?: unknown }
    | undefined;
  return Array.isArray(s7?.fixes) ? s7.fixes.filter(isCaptionFix) : [];
}

/**
 * `words` with one fix applied. A word is replaced when at least half of it, or at least half of
 * the fixed stretch, lies in the other (so a neighbour that only touches the stretch stays, and a
 * new transcript's words there go), and when it holds the frame at an end of the stretch that the
 * clip's edge had cut: such a word showed only its piece inside the stretch, of any length.
 */
function fixedWords(words: ReadonlyArray<ClipWord>, fix: CaptionFix): ClipWord[] {
  const holds = (word: ClipWord, frame: number) => word.start <= frame && frame < word.end;
  const kept = words.filter((word) => {
    const overlap = Math.min(word.end, fix.to) - Math.max(word.start, fix.from);
    if (overlap <= 0) return true;
    if (fix.cutStart === true && holds(word, fix.from)) return false;
    if (fix.cutEnd === true && holds(word, fix.to - 1)) return false;
    return overlap * 2 < Math.min(word.end - word.start, fix.to - fix.from);
  });
  return [
    ...kept,
    ...fix.words.map((word) => ({
      text: word.text.trim(),
      start: word.start,
      end: word.start + word.duration,
    })),
  ];
}

/**
 * `fixes` plus `fix`. An older fix of the same clip lying wholly inside the new one is replaced,
 * unless it holds back a word the clip's edge had cut that the new fix does not: a cut word
 * reaches outside the stretch, so only a fix cut at that same frame stands for it.
 */
export function withCaptionFix(fixes: ReadonlyArray<CaptionFix>, fix: CaptionFix): CaptionFix[] {
  const replaces = (old: CaptionFix) =>
    old.media === fix.media &&
    old.from >= fix.from &&
    old.to <= fix.to &&
    (old.cutStart !== true || (fix.cutStart === true && fix.from === old.from)) &&
    (old.cutEnd !== true || (fix.cutEnd === true && fix.to === old.to));
  return [...fixes.filter((old) => !replaces(old)), fix];
}

type CaptionWord = NonNullable<CaptionItemDraft["words"]>[number];

/**
 * A caption's words after its text changes to `text`, timing kept (S7V-086). The stretch between
 * the first and last differing word is replaced: one for one when the count is the same, else the
 * new words share its time evenly; words only added share a neighbour's time. Null when the same.
 */
export function retextCaptionWords(
  words: ReadonlyArray<CaptionWord>,
  text: string,
): {
  readonly words: CaptionWord[];
  /** The changed stretch in the words' own frames (`to` exclusive), and the words now in it. */
  readonly changed: { readonly from: number; readonly to: number; readonly words: CaptionWord[] };
} | null {
  const next = text.split(/\s+/u).filter((token) => token !== "");
  // A slot can hold several words (below), so the same text is judged on the joined words.
  const shown = words.flatMap((word) => word.text.split(/\s+/u)).filter((token) => token !== "");
  if (shown.join(" ") === next.join(" ")) return null;
  const same = (index: number, token: number) => words[index]!.text.trim() === next[token];
  let head = 0;
  while (head < words.length && head < next.length && same(head, head)) head++;
  let tail = 0;
  while (
    tail < words.length - head &&
    tail < next.length - head &&
    same(words.length - 1 - tail, next.length - 1 - tail)
  ) {
    tail++;
  }
  if (head + tail === words.length && words.length === next.length) return null;
  let [oldFrom, oldTo, newFrom, newTo] = [head, words.length - tail, head, next.length - tail];
  if (oldFrom === oldTo) {
    // Words only added: they share the time of a word beside them.
    if (oldFrom > 0) [oldFrom, newFrom] = [oldFrom - 1, newFrom - 1];
    else if (oldTo < words.length) [oldTo, newTo] = [oldTo + 1, newTo + 1];
    else return null;
  }
  const old = words.slice(oldFrom, oldTo);
  const tokens = next.slice(newFrom, newTo);
  const from = Math.min(...old.map((word) => word.start));
  const to = Math.max(...old.map((word) => word.start + word.duration));
  let changed: CaptionWord[];
  if (tokens.length === old.length) {
    changed = old.map((word, index) => ({ ...word, text: tokens[index]! }));
  } else {
    const slots = Math.min(tokens.length, to - from);
    const at = (slot: number) => from + Math.floor(((to - from) * slot) / slots);
    changed = Array.from({ length: slots }, (_, slot) => ({
      text: tokens
        .filter((_token, index) => Math.floor((index * slots) / tokens.length) === slot)
        .join(" "),
      start: at(slot),
      duration: at(slot + 1) - at(slot),
    }));
  }
  return {
    words: [...words.slice(0, oldFrom), ...changed, ...words.slice(oldTo)],
    changed: { from, to, words: changed },
  };
}

/**
 * The video track's items as runs, joining items that continue their source exactly (a split), in
 * timeline order. Sound placement (S7V-036) maps clip frames through these, as captions do.
 */
export function captionRuns(document: EditDocument): CaptionRun[] {
  const items = [...(firstVideoTrack(document)?.items ?? [])].sort((a, b) => a.start - b.start);
  const runs: CaptionRun[] = [];
  for (const item of items) {
    if (item.duration <= 0) continue;
    const last = runs.at(-1);
    if (
      last !== undefined &&
      last.media === item.media &&
      last.start + last.frames === item.start &&
      last.sourceIn + last.frames === item.in
    ) {
      runs[runs.length - 1] = { ...last, frames: last.frames + item.duration };
    } else {
      runs.push({ start: item.start, frames: item.duration, media: item.media, sourceIn: item.in });
    }
  }
  return runs;
}

/** The kept words on the timeline, one list per uncut run that has any, in timeline order. */
export function mapCaptionWords(
  document: EditDocument,
  transcripts: ReadonlyMap<string, CaptionTranscript>,
): TimelineWord[][] {
  return captionGroups(document, transcripts).map((group) => group.words);
}

function captionGroups(
  document: EditDocument,
  transcripts: ReadonlyMap<string, CaptionTranscript>,
  fixes: ReadonlyArray<CaptionFix> = [],
): CaptionGroup[] {
  const groups: CaptionGroup[] = [];
  // Each clip's words in clip frames at the edit's rate, text fixes applied: once per clip.
  const sources = new Map<string, ReadonlyArray<ClipWord>>();
  const sourceOf = (media: string, transcript: CaptionTranscript) => {
    let source = sources.get(media);
    if (source === undefined) {
      source = apart(
        transcript.words
          .map((word) => ({
            // Python's `str.strip()`; the export joins and splits words on whitespace either way.
            text: word.text.trim(),
            start: toRate(word.startFrame, transcript.fps, document.fps),
            end: toRate(word.endFrame, transcript.fps, document.fps),
          }))
          .filter((word) => word.text !== ""),
      );
      for (const fix of fixes) if (fix.media === media) source = fixedWords(source, fix);
      sources.set(media, source);
    }
    return source;
  };
  for (const run of captionRuns(document)) {
    const transcript = transcripts.get(run.media);
    if (transcript === undefined) continue;
    const low = run.sourceIn;
    const high = run.sourceIn + run.frames;
    const shift = run.start - low;
    const words: TimelineWord[] = [];
    for (const word of sourceOf(run.media, transcript)) {
      const start = Math.max(word.start, low);
      const end = Math.min(word.end, high);
      if (word.text !== "" && end > start) {
        words.push({ text: word.text, start: start + shift, end: end + shift });
      }
    }
    words.sort((left, right) => left.start - right.start);
    if (words.length > 0) groups.push({ media: run.media, words });
  }
  return groups;
}

/** One caption item per uncut run, its words in timeline frames. */
export function captionItemsFor(
  document: EditDocument,
  transcripts: ReadonlyMap<string, CaptionTranscript>,
): CaptionItemDraft[] {
  return captionGroups(document, transcripts, captionFixesOf(document)).map(({ media, words }) => {
    const start = words[0]!.start;
    const end = Math.max(...words.map((word) => word.end));
    return {
      start,
      duration: end - start,
      text: words.map((word) => word.text).join(" "),
      words: words.map((word) => ({
        text: word.text,
        start: word.start,
        duration: word.end - word.start,
      })),
      metadata: { s7: { media } },
    };
  });
}

/** The clip a caption item was made from, as `captionItemsFor` records it. */
export function captionMediaOfItem(item: { readonly metadata?: unknown }): string | undefined {
  const s7 = (item.metadata as { readonly s7?: { readonly media?: unknown } } | undefined)?.s7;
  return typeof s7?.media === "string" ? s7.media : undefined;
}

/**
 * The media "add captions" captions: those on the first video track that have sound. A clip
 * without audio cannot be transcribed, so it gets no captions.
 */
export function captionMediaOf(document: EditDocument): string[] {
  const audible = new Set(
    document.media.filter((entry) => entry.probe.hasAudio).map((entry) => entry.id),
  );
  const items = firstVideoTrack(document)?.items ?? [];
  return [...new Set(items.map((item) => item.media))].filter((media) => audible.has(media));
}

/** True for a caption track made by "add captions", which is rebuilt after every cut. */
function isTranscriptCaptionTrack(track: EditTrack): track is EditCaptionTrack {
  if (track.kind !== "caption") return false;
  const s7 = track.metadata?.["s7"];
  return (
    typeof s7 === "object" &&
    s7 !== null &&
    (s7 as Record<string, unknown>)["source"] === TRANSCRIPT_CAPTION_SOURCE
  );
}

export const transcriptCaptionTrackOf = (document: EditDocument): EditCaptionTrack | undefined =>
  document.tracks.find(isTranscriptCaptionTrack);

/**
 * Whether the export burns captions in (S7V-179): a caption track that isn't muted has items.
 * A transcript alone never captions the edit.
 */
export const burnsInCaptions = (document: EditDocument): boolean =>
  document.tracks.some(
    (track) => track.kind === "caption" && track.muted !== true && track.items.length > 0,
  );

/**
 * The caption tracks whose captions show (S7V-037): the transcript track, and any caption track
 * with items. With none, picking a look adds the captions in it.
 */
export function shownCaptionTracks(document: EditDocument): EditCaptionTrack[] {
  const transcript = transcriptCaptionTrackOf(document);
  return document.tracks.filter(
    (track): track is EditCaptionTrack =>
      track.kind === "caption" && (track === transcript || track.items.length > 0),
  );
}

/**
 * The edit's one caption look (S7V-037), as the export reads it (`export.caption_style`): the
 * first shown caption track with items that names one, else any shown caption track's, else ours.
 */
export function captionLookOf(document: EditDocument): string {
  const shown = document.tracks.filter(
    (track): track is EditCaptionTrack => track.kind === "caption" && track.muted !== true,
  );
  const withItems = shown.filter((track) => track.items.length > 0);
  const tracks = withItems.length > 0 ? withItems : shown;
  return tracks.find((track) => track.style !== undefined)?.style ?? "s7-neutral";
}

/** The user's own colours, size and place on that look (S7V-099), by the same rule (`export.caption_custom`). */
export function captionCustomOf(document: EditDocument): EditCaptionCustom | undefined {
  const shown = document.tracks.filter(
    (track): track is EditCaptionTrack => track.kind === "caption" && track.muted !== true,
  );
  const withItems = shown.filter((track) => track.items.length > 0);
  const tracks = withItems.length > 0 ? withItems : shown;
  return tracks.find((track) => track.custom !== undefined)?.custom;
}

/** The first free track id `C1`, `C2`…; ids share one space across the edit. */
function freeTrackId(document: EditDocument): string {
  const taken = new Set<string>([
    ...document.media.map((media) => media.id),
    ...document.markers.map((marker) => marker.id),
    ...document.tracks.flatMap((track) => [track.id, ...track.items.map((item) => item.id)]),
  ]);
  for (let index = 1; ; index++) {
    if (!taken.has(`C${index}`)) return `C${index}`;
  }
}

/**
 * The ops that make the edit's transcript caption track match `transcripts`: a `setCaptions` on
 * the track, after an `addTrack` when the edit has none. Never a second track.
 */
export function captionTrackOps(
  document: EditDocument,
  transcripts: ReadonlyMap<string, CaptionTranscript>,
): EditOp[] {
  const captions = captionItemsFor(document, transcripts);
  const existing = transcriptCaptionTrackOf(document);
  if (existing !== undefined) {
    return [{ _tag: "setCaptions", trackId: existing.id, captions }];
  }
  const trackId = freeTrackId(document);
  return [
    {
      _tag: "addTrack",
      track: {
        kind: "caption",
        id: trackId,
        label: CAPTION_TRACK_LABEL,
        metadata: { s7: { source: TRANSCRIPT_CAPTION_SOURCE } },
        items: [],
      },
    },
    { _tag: "setCaptions", trackId, captions },
  ];
}

/** True when the captions of `track` already equal `captions` (ids aside). */
export function sameCaptions(
  track: EditCaptionTrack,
  captions: ReadonlyArray<CaptionItemDraft>,
): boolean {
  if (track.items.length !== captions.length) return false;
  return track.items.every((item, index) => {
    const want = captions[index]!;
    return (
      item.start === want.start &&
      item.duration === want.duration &&
      item.text === want.text &&
      item.style === undefined &&
      JSON.stringify(item.metadata) === JSON.stringify(want.metadata) &&
      JSON.stringify(item.words) === JSON.stringify(want.words)
    );
  });
}

/**
 * Where timeline frames `[from, to)` of `media` in `before` play in `after`, and the video item
 * they lie in. A word goes through the item it came from (same id) while that item still shows
 * it; else (a split's new half, a delete) through the longest piece of another item of the clip
 * that did not already show those frames, since such an item carries its own copy (a repeat).
 */
function carrySpan(before: EditDocument, after: EditDocument, media: string, span: Span) {
  const beforeItems = placementsOf(before, media);
  const afterItems = placementsOf(after, media);
  let best: { readonly span: Span; readonly item: string; readonly own: boolean } | undefined;
  for (const old of beforeItems) {
    const from = Math.max(span[0], old.start);
    const to = Math.min(span[1], old.end);
    if (to <= from) continue;
    const source: Span = [from - old.start + old.in, to - old.start + old.in];
    const showedIt = new Set(
      beforeItems.filter((item) => pieceIn(item, source) !== undefined).map((item) => item.id),
    );
    for (const now of afterItems) {
      const own = now.id === old.id;
      if (!own && showedIt.has(now.id)) continue;
      const piece = pieceIn(now, source);
      if (piece === undefined) continue;
      const longer = best === undefined || piece[1] - piece[0] > best.span[1] - best.span[0];
      if ((own && !best?.own) || (own === (best?.own ?? false) && longer)) {
        best = { span: piece, item: now.id, own };
      }
    }
  }
  return best === undefined ? undefined : { span: best.span, item: best.item };
}

/** `span` minus `blocked` (sorted or not): the free pieces, in order. */
function freePieces(span: Span, blocked: ReadonlyArray<Span>): Span[] {
  let pieces: Span[] = [span];
  for (const [from, to] of blocked) {
    pieces = pieces.flatMap(([start, end]): Span[] =>
      to <= start || from >= end
        ? [[start, end]]
        : (
            [
              [start, Math.min(end, from)],
              [Math.max(start, to), end],
            ] satisfies Span[]
          ).filter(([a, b]) => b > a),
    );
  }
  return pieces;
}

/** A carried word: its new frames, the video item they lie in, and how far it moved. */
interface CarriedWord {
  readonly text: string;
  readonly span: Span;
  readonly item: string;
  readonly shift: number;
}

/**
 * Consecutive words in the same video item that moved by the same amount. A caption is made from
 * one run, so it lies wholly inside one item: it can never span a hole or another clip.
 */
function runsOf(words: ReadonlyArray<CarriedWord>): CarriedWord[][] {
  const runs: CarriedWord[][] = [];
  for (const word of words) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run !== undefined && last?.item === word.item && last.shift === word.shift) run.push(word);
    else runs.push([word]);
  }
  return runs;
}

/**
 * Captions of clips whose transcript can't be read, carried from `before` to `after` (S7V-075):
 * words follow their source frames; each caption stays inside one video item (`runsOf`); nothing
 * shares a frame with `rebuilt` or another kept caption, so the track always validates.
 */
export function carryCaptions(
  before: EditDocument,
  after: EditDocument,
  kept: ReadonlyArray<CaptionItemDraft & { readonly metadata?: unknown }>,
  rebuilt: ReadonlyArray<CaptionItemDraft>,
): CaptionItemDraft[] {
  const runs: Array<{
    readonly media: string;
    readonly timed: boolean;
    readonly words: CarriedWord[];
  }> = [];
  for (const item of [...kept].sort((a, b) => a.start - b.start)) {
    const media = captionMediaOfItem(item);
    if (media === undefined) continue;
    const words = (item.words ?? [{ text: item.text, start: item.start, duration: item.duration }])
      .map((word) => {
        const carried = carrySpan(before, after, media, [word.start, word.start + word.duration]);
        return carried === undefined
          ? undefined
          : { text: word.text, ...carried, shift: carried.span[0] - word.start };
      })
      .filter((word) => word !== undefined);
    for (const run of runsOf(words))
      runs.push({ media, timed: item.words !== undefined, words: run });
  }
  const blocked: Span[] = rebuilt.map((item) => [item.start, item.start + item.duration]);
  const carried: CaptionItemDraft[] = [];
  for (const run of runs.sort((a, b) => a.words[0]!.span[0] - b.words[0]!.span[0])) {
    const whole: Span = [run.words[0]!.span[0], Math.max(...run.words.map((word) => word.span[1]))];
    const from = carried.length;
    // Each free stretch keeps the words wholly inside it; words reaching into a taken frame go.
    for (const piece of freePieces(whole, blocked)) {
      const inside = run.words.filter(
        (word) => word.span[0] >= piece[0] && word.span[1] <= piece[1],
      );
      if (inside.length === 0) continue;
      const start = inside[0]!.span[0];
      const end = Math.max(...inside.map((word) => word.span[1]));
      carried.push({
        start,
        duration: end - start,
        text: inside.map((word) => word.text).join(" "),
        ...(run.timed
          ? {
              words: inside.map((word) => ({
                text: word.text,
                start: word.span[0],
                duration: word.span[1] - word.span[0],
              })),
            }
          : {}),
        metadata: { s7: { media: run.media } },
      });
    }
    for (const item of carried.slice(from)) blocked.push([item.start, item.start + item.duration]);
  }
  return carried;
}
