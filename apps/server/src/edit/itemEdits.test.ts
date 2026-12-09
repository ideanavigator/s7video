// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-086: the agent's item edits as edit ops, and the caption text fix that lasts. Pure: the real
 * ops (`applyEditOps`), the rebuild's own merge (`mergeCaptionTrack`) and the validator, no files.
 */
import {
  type EditCaptionTrack,
  type EditDocument,
  type EditOp,
  type EditVideoItem,
  validateEditDocument,
} from "@t3tools/contracts";
import {
  type CaptionTranscript,
  captionFixesOf,
  captionItemsFor,
  captionTrackOps,
  retextCaptionWords,
} from "@t3tools/shared/captionWords";
import { describe, expect, it } from "vite-plus/test";

import { applyEditOps } from "./applyEditOps.ts";
import { mergeCaptionTrack } from "./captionTrack.ts";
import { changedItems, itemEditOps, listItems } from "./itemEdits.ts";

const FPS = { num: 30, den: 1 };

const media = (id: string) => ({
  id,
  kind: "video" as const,
  path: `assets/${id}.mp4`,
  fingerprint: { sha256: "ab".repeat(32), size: 1 },
  probe: { durationFrames: 600, hasVideo: true, hasAudio: true, fps: FPS },
});

/** A word every 20 frames, 15 long: word n of clip `a` is `a<n>` at clip frames 20n to 20n+15. */
const transcript = (id: string, rename: Record<number, string> = {}): CaptionTranscript => ({
  fps: FPS,
  words: Array.from({ length: 30 }, (_, index) => ({
    text: rename[index] ?? `${id}${index}`,
    startFrame: index * 20,
    endFrame: index * 20 + 15,
  })),
});
const ALL = new Map([
  ["a", transcript("a")],
  ["b", transcript("b")],
]);

const applied = (document: EditDocument, ops: ReadonlyArray<EditOp>) => {
  const result = applyEditOps(document, ops);
  if (result._tag === "failed") throw result.error;
  return result.document;
};

const captionTrack = (document: EditDocument) =>
  document.tracks.find((track): track is EditCaptionTrack => track.kind === "caption")!;
const videoItems = (document: EditDocument) =>
  JSON.stringify(document.tracks.find((track) => track.kind === "video")!.items);

/** What `EditDocumentService.apply` does with ops: apply, rebuild the captions, validate. */
const change = (
  before: EditDocument,
  ops: ReadonlyArray<EditOp>,
  transcripts: ReadonlyMap<string, CaptionTranscript> = ALL,
) => {
  const after = applied(before, ops);
  const fixes = (document: EditDocument) => JSON.stringify(captionFixesOf(document));
  const rebuild = videoItems(before) !== videoItems(after) || fixes(before) !== fixes(after);
  const unreadable = ["a", "b"].filter((id) => !transcripts.has(id));
  const document = rebuild
    ? applied(after, [
        {
          _tag: "setCaptions",
          trackId: "C1",
          captions: mergeCaptionTrack(before, after, captionTrack(after), transcripts, unreadable),
        },
      ])
    : after;
  expect(validateEditDocument(document).ok).toBe(true);
  return document;
};

/** A tool call: its ops through the same change, or its refusal. */
const call = (
  document: EditDocument,
  ops: ReadonlyArray<unknown>,
  transcripts: ReadonlyMap<string, CaptionTranscript> = ALL,
) => {
  const planned = itemEditOps(document, ops);
  if (planned._tag === "refused") throw new Error(`op ${planned.index}: ${planned.reason}`);
  return change(document, planned.ops, transcripts);
};

const refusal = (document: EditDocument, ops: ReadonlyArray<unknown>) => {
  const planned = itemEditOps(document, ops);
  return planned._tag === "refused" ? `${planned.index}: ${planned.reason}` : "applied";
};

const item = (id: string, clip: string, start: number, duration: number, from: number) =>
  ({ id, media: clip, start, duration, in: from }) satisfies EditVideoItem;

/**
 * Clip `a` in two runs with a cut between them, then clip `b`, captioned from the transcripts:
 * c1 shows a0 to a9 at 0-195, c2 shows a15 to a24 at 200-395, c3 shows b0 to b4 at 400-495.
 */
const edit = (): EditDocument => {
  const placed = applied(
    {
      version: 1,
      fps: FPS,
      canvas: { width: 1080, height: 1920 },
      media: [media("a"), media("b")],
      tracks: [
        { kind: "video", id: "V1", items: [] },
        { kind: "music", id: "M1", items: [] },
      ],
      markers: [],
      metadata: {},
    },
    [
      { _tag: "insertItem", trackId: "V1", item: item("v1", "a", 0, 200, 0) },
      { _tag: "insertItem", trackId: "V1", item: item("v2", "a", 200, 200, 300) },
      { _tag: "insertItem", trackId: "V1", item: item("v3", "b", 400, 100, 0) },
      {
        _tag: "insertItem",
        trackId: "M1",
        item: { id: "m1", media: "b", start: 0, duration: 300, in: 0, gainDb: -18 },
      },
    ],
  );
  return applied(placed, captionTrackOps(placed, ALL));
};

const captions = (document: EditDocument) =>
  captionTrack(document).items.map(({ id: _id, ...rest }) => rest);
const texts = (document: EditDocument) => captionTrack(document).items.map((entry) => entry.text);
const wordAt = (document: EditDocument, text: string) =>
  captionTrack(document)
    .items.flatMap((entry) => entry.words ?? [])
    .filter((word) => word.text === text)
    .map((word) => [word.start, word.duration]);

const SPEECH = "a0 a1 a2 a3 a4 a5 a6 a7 a8 a9";
const fixed = (from: string, to: string) => SPEECH.replace(from, to);

describe("retextCaptionWords: a caption's words keep their timing (S7V-086 decision 2)", () => {
  const words = [
    { text: "there", start: 10, duration: 8 },
    { text: "are", start: 20, duration: 5 },
    { text: "two", start: 30, duration: 6 },
    { text: "cats.", start: 40, duration: 12 },
  ];
  const timing = (text: string) =>
    retextCaptionWords(words, text)?.words.map((word) => [word.text, word.start, word.duration]);

  it("gives each new word the old word's time when the count is the same", () => {
    expect(timing("their are too cats.")).toEqual([
      ["their", 10, 8],
      ["are", 20, 5],
      ["too", 30, 6],
      ["cats.", 40, 12],
    ]);
    // Only the changed stretch is reported: `there` alone, then `there are two`.
    expect(retextCaptionWords(words, "their are two cats.")?.changed).toEqual({
      from: 10,
      to: 18,
      words: [{ text: "their", start: 10, duration: 8 }],
    });
    expect(retextCaptionWords(words, "their are too cats.")?.changed.to).toBe(36);
  });

  it("spreads another number of words evenly over the changed stretch, and leaves the rest", () => {
    // `are two` (frames 20 to 36) becomes three words, then one.
    expect(timing("there is one more cats.")).toEqual([
      ["there", 10, 8],
      ["is", 20, 5],
      ["one", 25, 5],
      ["more", 30, 6],
      ["cats.", 40, 12],
    ]);
    expect(timing("there go cats.")).toEqual([
      ["there", 10, 8],
      ["go", 20, 16],
      ["cats.", 40, 12],
    ]);
  });

  it("gives added words the time of the word before them, or after at the start", () => {
    expect(timing("there are two cats. Yes")).toEqual([
      ["there", 10, 8],
      ["are", 20, 5],
      ["two", 30, 6],
      ["cats.", 40, 6],
      ["Yes", 46, 6],
    ]);
    expect(timing("So there are two cats.")?.slice(0, 2)).toEqual([
      ["So", 10, 4],
      ["there", 14, 4],
    ]);
  });

  it("removes words, and puts several words in a slot when frames run out", () => {
    expect(timing("there two cats.")).toEqual([
      ["there", 10, 8],
      ["two", 30, 6],
      ["cats.", 40, 12],
    ]);
    const short = [{ text: "a", start: 5, duration: 2 }];
    expect(retextCaptionWords(short, "one two three four")?.words).toEqual([
      { text: "one two", start: 5, duration: 1 },
      { text: "three four", start: 6, duration: 1 },
    ]);
  });

  it("answers null for the same words, whatever the spacing", () => {
    expect(retextCaptionWords(words, "  there are\ttwo  cats. ")).toBeNull();
  });
});

describe("itemEditOps: the timeline's own ops (AC-1)", () => {
  it("maps each op onto the edit op the timeline sends", () => {
    const document = edit();
    const ops = (op: unknown) => {
      const planned = itemEditOps(document, [op]);
      return planned._tag === "ops" ? planned : planned.reason;
    };
    expect(ops({ op: "trim", itemId: "v1", edge: "end", frame: 150 })).toEqual({
      _tag: "ops",
      ops: [{ _tag: "trimItem", itemId: "v1", edge: "end", frame: 150 }],
      summary: "Trimmed a clip",
    });
    expect(ops({ op: "move", itemId: "m1", start: 30, toTrackId: "M1" })).toEqual({
      _tag: "ops",
      ops: [{ _tag: "moveItem", itemId: "m1", start: 30, toTrackId: "M1" }],
      summary: "Moved a sound",
    });
    expect(ops({ op: "split", itemId: "v2", atFrame: 250 })).toEqual({
      _tag: "ops",
      ops: [{ _tag: "splitItem", itemId: "v2", atFrame: 250 }],
      summary: "Split a clip",
    });
    expect(ops({ op: "delete", itemIds: ["v2"], ripple: true })).toEqual({
      _tag: "ops",
      ops: [{ _tag: "deleteItem", itemIds: ["v2"], ripple: true }],
      summary: "Deleted a clip",
    });
    expect(ops({ op: "volume", itemId: "v1", gainDb: -6, muted: true })).toEqual({
      _tag: "ops",
      ops: [{ _tag: "setItemProps", itemId: "v1", props: { gainDb: -6, muted: true } }],
      summary: "Muted a clip",
    });
    // The same op wrapped by its name is read the same way.
    expect(ops({ split: { itemId: "v2", atFrame: 250 } })).toEqual(
      ops({ op: "split", itemId: "v2", atFrame: 250 }),
    );
  });

  it("names several kinds of change once each, in order", () => {
    const planned = itemEditOps(edit(), [
      { op: "trim", itemId: "v3", edge: "end", frame: 480 },
      { op: "volume", itemId: "m1", gainDb: -24 },
      { op: "trim", itemId: "m1", edge: "end", frame: 200 },
    ]);
    expect(planned._tag === "ops" && planned.summary).toBe(
      "Trimmed a clip; Changed a sound's volume; Trimmed a sound",
    );
  });

  it("delete with ripple closes the gap, and without leaves it", () => {
    const rippled = call(edit(), [{ op: "delete", itemIds: ["v2"], ripple: true }]);
    expect(JSON.parse(videoItems(rippled)).map((entry: EditVideoItem) => entry.start)).toEqual([
      0, 200,
    ]);
    const left = call(edit(), [{ op: "delete", itemIds: ["v2"] }]);
    expect(JSON.parse(videoItems(left)).map((entry: EditVideoItem) => entry.start)).toEqual([
      0, 400,
    ]);
  });
});

describe("itemEditOps: an invalid op refuses the whole call (AC-3)", () => {
  const document = edit();
  const cases: ReadonlyArray<readonly [string, ReadonlyArray<unknown>, string]> = [
    [
      "an unknown item",
      [{ op: "trim", itemId: "nope", edge: "end", frame: 10 }],
      '0: There is no item "nope" in the edit. Read the ids with video_edit_read and items.',
    ],
    [
      "the second op, by its index",
      [
        { op: "trim", itemId: "v3", edge: "end", frame: 480 },
        { op: "split", itemId: "v1", atFrame: 0 },
      ],
      '1: Frame 0 is not inside "v1" (0 to 200).',
    ],
    [
      "a split at the item's last frame",
      [{ op: "split", itemId: "v1", atFrame: 200 }],
      '0: Frame 200 is not inside "v1" (0 to 200).',
    ],
    [
      "a gain out of range",
      [{ op: "volume", itemId: "v1", gainDb: 13 }],
      "0: volume's gainDb is from -30 to 12 dB; 0 is the clip's own level.",
    ],
    [
      "a caption op on a video item",
      [{ op: "captionText", itemId: "v1", text: "hello" }],
      '0: "v1" is a clip, not a caption. captionText changes a caption\'s words.',
    ],
    [
      "volume on a caption",
      [{ op: "volume", itemId: "c1", muted: true }],
      '0: "c1" is a caption; it has no sound to change.',
    ],
    [
      "mute on a sound",
      [{ op: "volume", itemId: "m1", muted: true }],
      '0: "m1" is a sound, and a sound has no mute. Turn it down with gainDb, or delete it.',
    ],
    [
      "a trim of a caption made from the speech",
      [{ op: "trim", itemId: "c1", edge: "end", frame: 100 }],
      '0: "c1" is a caption made from the speech: it follows its clip and can\'t be trimmed, moved, split or deleted on its own. Change its words with captionText, or cut the clip under it.',
    ],
    [
      "empty caption text",
      [{ op: "captionText", itemId: "c1", text: "  " }],
      "0: captionText needs text: the caption's words as they should read.",
    ],
    [
      "a frame that is not a whole number",
      [{ op: "trim", itemId: "v1", edge: "end", frame: 10.5 }],
      "0: trim needs frame: a whole edit frame, 0 or more.",
    ],
  ];
  it.each(cases)("refuses %s", (_name, ops, expected) => {
    expect(refusal(document, ops)).toBe(expected);
  });

  it("refuses a trim past the clip's media and an overlap, at the op that makes it", () => {
    // v3 plays b from 0; its media has 600 frames.
    expect(refusal(document, [{ op: "trim", itemId: "v3", edge: "end", frame: 1100 }])).toMatch(
      /^0: .*(media|past|beyond)/u,
    );
    expect(
      refusal(document, [
        { op: "volume", itemId: "v1", gainDb: -3 },
        { op: "move", itemId: "v3", start: 100 },
      ]),
    ).toMatch(/^1: /u);
    // A move that only overlaps on the way is fine once a later op clears it.
    expect(
      refusal(document, [
        { op: "move", itemId: "v3", start: 300 },
        { op: "delete", itemIds: ["v2"] },
      ]),
    ).toBe("applied");
  });

  it("refuses an empty call, more than 20 ops and an unknown op", () => {
    expect(refusal(document, [])).toMatch(/^null: Give 1 to 20 ops\./u);
    const many = Array.from({ length: 21 }, () => ({ op: "volume", itemId: "v1", gainDb: 0 }));
    expect(refusal(document, many)).toMatch(/^null: Give 1 to 20 ops\./u);
    expect(refusal(document, [{ op: "brighten", itemId: "v1" }])).toMatch(/^0: Each op is/u);
    expect(refusal(document, ["trim v1"])).toMatch(/^0: Each op is/u);
  });
});

describe("a caption text fix lasts (S7V-086 decision 1)", () => {
  const fix = { op: "captionText", itemId: "c1", text: fixed("a3", "FIXED") };

  it("changes the word and keeps every word's time", () => {
    const before = edit();
    const after = call(before, [fix]);
    expect(texts(after)[0]).toBe(fixed("a3", "FIXED"));
    expect(wordAt(after, "FIXED")).toEqual(wordAt(before, "a3"));
    const timing = (document: EditDocument) =>
      captionTrack(document).items.map((entry) =>
        entry.words?.map((word) => [word.start, word.duration]),
      );
    expect(timing(after)).toEqual(timing(before));
    // The mark: the fix on the track, in the clip's own frames.
    expect(captionFixesOf(after)).toEqual([
      { media: "a", from: 60, to: 75, words: [{ text: "FIXED", start: 60, duration: 15 }] },
    ]);
    // The same text again changes nothing.
    expect(itemEditOps(after, [fix])).toEqual({ _tag: "ops", ops: [], summary: "" });
  });

  it("is what a rebuild from a transcript with that word gives, whatever cut comes later", () => {
    const corrected = new Map([
      ["a", transcript("a", { 3: "FIXED" })],
      ["b", transcript("b")],
    ]);
    const later: ReadonlyArray<ReadonlyArray<unknown>> = [
      [{ op: "trim", itemId: "v3", edge: "end", frame: 450 }],
      [{ op: "trim", itemId: "v1", edge: "start", frame: 30 }],
      [
        { op: "split", itemId: "v1", atFrame: 70 },
        { op: "move", itemId: "v3", start: 500 },
      ],
      [{ op: "delete", itemIds: ["v2"], ripple: true }],
      [{ op: "move", itemId: "v1", start: 600 }],
    ];
    for (const ops of later) {
      // The fix first and the cut after, and both in one call.
      for (const after of [call(call(edit(), [fix]), ops), call(edit(), [fix, ...ops])]) {
        expect(captions(after)).toEqual(
          captionItemsFor({ ...after, tracks: after.tracks.slice(0, 2) }, corrected),
        );
        expect(texts(after).join(" ")).toContain("FIXED");
      }
    }
  });

  it("follows its speech: gone while the speech is cut, back when it is put back", () => {
    const three = call(edit(), [
      { op: "captionText", itemId: "c1", text: fixed("a3 a4 a5", "one two three four") },
    ]);
    // 55 frames (60 to 115) shared by four words.
    expect(captionFixesOf(three)[0]?.words.map((word) => [word.text, word.start])).toEqual([
      ["one", 60],
      ["two", 73],
      ["three", 87],
      ["four", 101],
    ]);
    // Partly cut: the clip now ends inside the stretch; the words with frames left stay.
    const partly = call(three, [{ op: "trim", itemId: "v1", edge: "end", frame: 90 }]);
    expect(texts(partly)[0]).toBe("a0 a1 a2 one two three");
    expect(wordAt(partly, "three")).toEqual([[87, 3]]);
    // Wholly cut: nothing of it shows, and the caption is the transcript's.
    const wholly = call(partly, [{ op: "trim", itemId: "v1", edge: "end", frame: 55 }]);
    expect(texts(wholly)[0]).toBe("a0 a1 a2");
    // Put back: the fix is still there.
    const back = call(wholly, [{ op: "trim", itemId: "v1", edge: "end", frame: 200 }]);
    expect(captions(back)).toEqual(captions(three));
  });

  it("a word the cut clipped when it was fixed stays replaced once the clip is longer", () => {
    // v1 ends at 70: a3 (60 to 75) shows only its first 10 frames.
    const clipped = call(edit(), [{ op: "trim", itemId: "v1", edge: "end", frame: 70 }]);
    const mended = call(clipped, [{ op: "captionText", itemId: "c1", text: "a0 a1 a2 FIXED" }]);
    const longer = call(mended, [{ op: "trim", itemId: "v1", edge: "end", frame: 200 }]);
    expect(texts(longer)[0]).toBe(fixed("a3", "FIXED"));
    expect(wordAt(longer, "FIXED")).toEqual([[60, 10]]);
  });

  it("shows on every place the edit plays that speech", () => {
    const twice = change(edit(), [
      { _tag: "insertItem", trackId: "V1", item: item("v4", "a", 500, 100, 40) },
    ]);
    const after = call(twice, [fix]);
    expect(wordAt(after, "FIXED")).toEqual([
      [60, 15],
      [520, 15],
    ]);
    expect(texts(after).join(" ")).not.toContain("a3");
  });

  it("a later fix inside an earlier one replaces it; one beside it is kept", () => {
    const first = call(edit(), [fix]);
    const again = call(first, [
      { op: "captionText", itemId: "c1", text: fixed("a3", "BETTER") },
      { op: "captionText", itemId: "c1", text: fixed("a3", "BETTER").replace("a7", "ALSO") },
    ]);
    expect(captionFixesOf(again).map((entry) => entry.words[0]?.text)).toEqual(["BETTER", "ALSO"]);
    expect(texts(again)[0]).toBe("a0 a1 a2 BETTER a4 a5 a6 ALSO a8 a9");
  });

  it('survives a fresh "add captions" and a new transcript of the clip', () => {
    const after = call(edit(), [fix]);
    expect(applied(after, captionTrackOps(after, ALL))).toEqual(after);
    // Transcribed again with other words: the fix still covers its moment of the clip.
    const again = new Map([
      ["a", transcript("a", { 2: "new2", 3: "new3" })],
      ["b", transcript("b")],
    ]);
    const cut = call(after, [{ op: "trim", itemId: "v3", edge: "end", frame: 450 }], again);
    expect(texts(cut)[0]).toBe("a0 a1 new2 FIXED a4 a5 a6 a7 a8 a9");
  });

  it("is carried with its clip while the transcript can't be read", () => {
    const unreadable = new Map([["b", transcript("b")]]);
    const after = call(edit(), [fix], unreadable);
    expect(texts(after)[0]).toBe(fixed("a3", "FIXED"));
    const cut = call(after, [{ op: "trim", itemId: "v1", edge: "start", frame: 30 }], unreadable);
    // The carry starts a new caption after the clipped first word (S7V-075); the words are kept.
    expect(texts(cut).slice(0, 2).join(" ")).toBe("a1 a2 FIXED a4 a5 a6 a7 a8 a9");
    expect(wordAt(cut, "FIXED")).toEqual([[60, 15]]);
    // Readable again: the same captions come from the transcript and the fix.
    const read = call(cut, [{ op: "trim", itemId: "v3", edge: "end", frame: 450 }]);
    expect(texts(read)[0]).toBe("a1 a2 FIXED a4 a5 a6 a7 a8 a9");
  });

  it("changes a hand-made caption in place, with no fix to keep", () => {
    const own = applied(edit(), [
      { _tag: "addTrack", track: { kind: "caption", id: "C2", items: [] } },
      {
        _tag: "setCaptions",
        trackId: "C2",
        captions: [
          { id: "h1", start: 500, duration: 40, text: "by hand" },
          {
            id: "h2",
            start: 560,
            duration: 40,
            text: "two words",
            words: [
              { text: "two", start: 560, duration: 20 },
              { text: "words", start: 580, duration: 20 },
            ],
          },
        ],
      },
    ]);
    const after = call(own, [
      { op: "captionText", itemId: "h1", text: "by  hand, fixed" },
      { op: "captionText", itemId: "h2", text: "three words" },
      { op: "trim", itemId: "h1", edge: "end", frame: 530 },
    ]);
    const made = after.tracks.find((track) => track.id === "C2") as EditCaptionTrack;
    expect(made.items.map(({ text, duration, words }) => [text, duration, words?.[0]])).toEqual([
      ["by hand, fixed", 30, undefined],
      ["three words", 40, { text: "three", start: 560, duration: 20 }],
    ]);
    expect(captionFixesOf(after)).toEqual([]);
  });
});

describe("listItems and changedItems", () => {
  it("lists a track's items, or every track's between two frames", () => {
    const document = edit();
    expect(listItems(document, "V1")).toEqual({
      items: [
        { id: "v1", trackId: "V1", start: 0, duration: 200, media: "a", in: 0 },
        { id: "v2", trackId: "V1", start: 200, duration: 200, media: "a", in: 300 },
        { id: "v3", trackId: "V1", start: 400, duration: 100, media: "b", in: 0 },
      ],
    });
    const some = listItems(document, "390-400");
    expect("items" in some && some.items).toEqual([
      { id: "v2", trackId: "V1", start: 200, duration: 200, media: "a", in: 300 },
      {
        id: "c2",
        trackId: "C1",
        start: 200,
        duration: 195,
        text: "a15 a16 a17 a18 a19 a20 a21 a22 a23 a24",
      },
    ]);
    expect(listItems(document, "M1")).toEqual({
      items: [{ id: "m1", trackId: "M1", start: 0, duration: 300, media: "b", in: 0, gainDb: -18 }],
    });
    for (const bad of ["V9", "300-300", "ten to twenty"]) {
      expect(listItems(document, bad)).toEqual({
        error:
          "items is a track id as video_edit_read lists them, or edit frames, end exclusive: 0-300.",
      });
    }
  });

  it("cuts a long list short and says so", () => {
    const long = applied(edit(), [
      { _tag: "addTrack", track: { kind: "caption", id: "C2", items: [] } },
      {
        _tag: "setCaptions",
        trackId: "C2",
        captions: Array.from({ length: 250 }, (_, index) => ({
          start: index * 10,
          duration: 10,
          text: `line ${index}`,
        })),
      },
    ]);
    const listed = listItems(long, "C2");
    expect("items" in listed && [listed.items.length, listed.note]).toEqual([
      200,
      "Showing the first 200 of 250 items. Narrow it with a frame range such as 0-900.",
    ]);
  });

  it("names what a call changed or made", () => {
    const before = edit();
    const after = call(before, [{ op: "split", itemId: "v3", atFrame: 450 }]);
    expect(changedItems(before, after).map((entry) => [entry.id, entry.start])).toEqual([
      ["v3", 400],
      ["v4", 450],
    ]);
  });
});
