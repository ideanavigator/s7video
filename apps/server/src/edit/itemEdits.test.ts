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
    // Also when a slot holds several words: the same text again must not regroup them.
    const crowded = retextCaptionWords(
      [{ text: "a", start: 5, duration: 2 }, words[3]!],
      "t0 t1 t2 t3 t4 cats.",
    )!;
    expect(crowded.words.map((word) => word.text)).toEqual(["t0 t1 t2", "t3 t4", "cats."]);
    expect(retextCaptionWords(crowded.words, "t0 t1 t2 t3 t4 cats.")).toBeNull();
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
      "a key the op does not have, by its name",
      [{ op: "move", itemId: "m1", start: 30, trackId: "M1" }],
      '0: move has no "trackId". It takes itemId, start, toTrackId.',
    ],
    [
      "an unknown key beside a known one",
      [{ op: "volume", itemId: "v1", muted: true, gain: -6 }],
      '0: volume has no "gain". It takes itemId, gainDb, muted.',
    ],
    [
      "an unknown key in an op wrapped by its name",
      [{ delete: { itemIds: ["v2"], ripple: true, items: ["v3"] } }],
      '0: delete has no "items". It takes itemIds, ripple.',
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

  const firstId = (document: EditDocument) => captionTrack(document).items[0]!.id;
  const retext = (document: EditDocument, text: string) =>
    call(document, [{ op: "captionText", itemId: firstId(document), text }]);

  it("replaces a first word the clip's start clips to under half, in a fix of several words", () => {
    // v1 starts at clip frame 30: a1 (20 to 35) shows its last 5 of 15 frames.
    const clipped = call(edit(), [{ op: "trim", itemId: "v1", edge: "start", frame: 30 }]);
    expect(wordAt(clipped, "a1")).toEqual([[30, 5]]);
    const want = "their names a3 a4 a5 a6 a7 a8 a9";
    const mended = retext(clipped, want);
    expect(texts(mended)[0]).toBe(want);
    expect(captionFixesOf(mended)).toMatchObject([{ from: 30, to: 55, cutStart: true }]);
    // A later rebuild, and the clip made longer again: a1 does not come back.
    const cut = call(mended, [{ op: "trim", itemId: "v3", edge: "end", frame: 450 }]);
    expect(texts(cut)[0]).toBe(want);
    const longer = call(cut, [{ op: "trim", itemId: "v1", edge: "start", frame: 0 }]);
    expect(texts(longer)[0]).toBe(`a0 ${want}`);
  });

  it("replaces a last word the clip's end clips to under half, in a fix of several words", () => {
    // v1 ends at 65: a3 (60 to 75) shows its first 5 of 15 frames.
    const clipped = call(edit(), [{ op: "trim", itemId: "v1", edge: "end", frame: 65 }]);
    expect(wordAt(clipped, "a3")).toEqual([[60, 5]]);
    const mended = retext(clipped, "a0 a1 TWO THREE");
    expect(texts(mended)[0]).toBe("a0 a1 TWO THREE");
    expect(captionFixesOf(mended)).toMatchObject([{ from: 40, to: 65, cutEnd: true }]);
    const longer = call(mended, [{ op: "trim", itemId: "v1", edge: "end", frame: 200 }]);
    expect(texts(longer)[0]).toBe("a0 a1 TWO THREE a4 a5 a6 a7 a8 a9");
  });

  it("a wider second fix over a fix of a clipped word keeps that word replaced", () => {
    const clipped = call(edit(), [{ op: "trim", itemId: "v1", edge: "start", frame: 30 }]);
    const one = retext(clipped, "ONE a2 a3 a4 a5 a6 a7 a8 a9");
    // Wider at the same clipped edge: the new fix stands for the old one.
    const wider = retext(one, "X Y a3 a4 a5 a6 a7 a8 a9");
    expect(texts(wider)[0]).toBe("X Y a3 a4 a5 a6 a7 a8 a9");
    expect(captionFixesOf(wider)).toHaveLength(1);
    // Wider once the clip is longer: the edge is gone, so the old fix stays to hold a1 back.
    const longer = call(one, [{ op: "trim", itemId: "v1", edge: "start", frame: 0 }]);
    expect(texts(longer)[0]).toBe("a0 ONE a2 a3 a4 a5 a6 a7 a8 a9");
    const later = retext(longer, "a0 X Y a3 a4 a5 a6 a7 a8 a9");
    expect(texts(later)[0]).toBe("a0 X Y a3 a4 a5 a6 a7 a8 a9");
    expect(captionFixesOf(later)).toHaveLength(2);
    const cut = call(later, [{ op: "split", itemId: "v1", atFrame: 100 }]);
    expect(texts(cut)[0]).toBe("a0 X Y a3 a4 a5 a6 a7 a8 a9");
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

type Random = (below: number) => number;

/** An irregular transcript whose words don't overlap, and its length in edit frames. */
const irregularWords = (random: Random) => {
  const words: Array<CaptionTranscript["words"][number]> = [];
  let frame = random(5);
  for (let index = 0; index < 40; index++) {
    const length = 1 + random(14);
    words.push({ text: `w${index}`, startFrame: frame, endFrame: frame + length });
    frame += length + random(7);
  }
  return { transcript: { fps: FPS, words }, frames: frame };
};

/**
 * Words as the engine saved them before S7V-119, at 25 or 24000/1001 fps: the aligner's 80 ms
 * steps, one word in ten with no length, one in twenty starting a step before the word before it
 * ends (as where two chunks meet), each start moved to its step's middle, then at least one frame
 * each. So words can share frames in each of the three ways `overlapKinds` counts.
 */
const alignerWords = (random: Random) => {
  const STEP = 0.08;
  const fps = random(2) === 0 ? { num: 25, den: 1 } : { num: 24000, den: 1001 };
  const frame = (seconds: number) => Math.round((seconds * fps.num) / fps.den);
  const words: Array<CaptionTranscript["words"][number]> = [];
  // The audio's clock starts up to 40 ms off the video's frames.
  let at = STEP * random(5) + random(40) / 1000;
  for (let index = 0; index < 40; index++) {
    const steps = random(10) === 0 ? 0 : 1 + random(6);
    const end = at + STEP * steps;
    const start = frame(Math.min(at + STEP / 2, end));
    words.push({ text: `w${index}`, startFrame: start, endFrame: Math.max(start + 1, frame(end)) });
    at = steps >= 2 && random(20) === 0 ? end - STEP : end + STEP * random(3);
  }
  return { transcript: { fps, words }, frames: Math.ceil(at * FPS.num) + 3 };
};

/** How each word that starts inside the word before it lies: the three cases `apart` mends. */
const overlapKinds = (
  words: CaptionTranscript["words"],
  kinds = { startsLater: 0, endsLater: 0, inside: 0 },
) => {
  words.slice(1).forEach((word, index) => {
    const before = words[index]!;
    if (word.startFrame >= before.endFrame) return;
    if (word.startFrame > before.startFrame) kinds.startsLater++;
    else if (word.endFrame > before.endFrame) kinds.endsLater++;
    else kinds.inside++;
  });
  return kinds;
};

describe("after captionText the caption reads the requested text (S7V-086 review finding 1)", () => {
  /**
   * Seeded: 3,000 edits of one clip in three runs, four captionText calls each (a word changed,
   * added, removed or a stretch replaced; one call in three at a caption's first or last word,
   * where the clip's edge clips the speech). The failures, as JSON.
   */
  const seededCalls = (
    first: number,
    transcriptOf: (random: Random) => { transcript: CaptionTranscript; frames: number },
  ) => {
    let seed = first;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % below;
    };
    const failures: string[] = [];
    let calls = 0;
    for (let round = 0; round < 3000; round++) {
      const { transcript: words, frames: frame } = transcriptOf(random);
      const transcripts = new Map([["a", words]]);
      const third = Math.floor(frame / 3);
      let at = 0;
      const clips = [0, third + random(9), 2 * third + random(9)].map((from, index) => {
        const placed = item(`v${index}`, "a", at, third - 12 - random(6), from);
        at += placed.duration;
        return placed;
      });
      const placed = applied(
        {
          version: 1,
          fps: FPS,
          canvas: { width: 1080, height: 1920 },
          media: [media("a")],
          tracks: [{ kind: "video", id: "V1", items: [] }],
          markers: [],
          metadata: {},
        },
        clips.map((clip) => ({ _tag: "insertItem", trackId: "V1", item: clip })),
      );
      let document = applied(placed, captionTrackOps(placed, transcripts));
      const textAt = (now: EditDocument, from: number, to: number) =>
        captionTrack(now).items.find(
          (entry) => entry.start < to && entry.start + entry.duration > from,
        )?.text;
      for (let step = 0; step < 4; step++) {
        const items = captionTrack(document).items;
        const target = items[random(items.length)]!;
        const tokens = target.text.split(" ");
        const edge = random(3) === 0;
        const index = edge ? random(2) * (tokens.length - 1) : random(tokens.length);
        const kind = random(4);
        const next = [...tokens];
        if (kind === 0) next[index] = `F${step}`;
        else if (kind === 1) next.splice(index, 0, `N${step}`, `M${step}`);
        else if (kind === 2 && tokens.length > 1) next.splice(index, 1);
        else next.splice(index, 2, `R${step}`, `S${step}`, `T${step}`);
        const want = next.join(" ");
        const [from, to] = [target.start, target.start + target.duration];
        calls++;
        document = call(
          document,
          [{ op: "captionText", itemId: target.id, text: want }],
          transcripts,
        );
        const got = textAt(document, from, to);
        // A later rebuild: another clip trimmed in and back out.
        const other = clips[random(3)]!;
        const end = other.start + other.duration;
        const trimmed = change(
          change(
            document,
            [{ _tag: "trimItem", itemId: other.id, edge: "end", frame: end - 7 }],
            transcripts,
          ),
          [{ _tag: "trimItem", itemId: other.id, edge: "end", frame: end }],
          transcripts,
        );
        const later = textAt(trimmed, from, to);
        if (got !== want || later !== want) {
          failures.push(JSON.stringify({ round, step, was: target.text, want, got, later }));
        }
      }
    }
    expect(calls).toBe(12_000);
    return failures;
  };

  it("in 12,000 seeded calls over words that don't overlap, also after a later rebuild", () => {
    const failures = seededCalls(86, irregularWords);
    expect(failures.length).toBe(0);
    expect(failures.slice(0, 5)).toEqual([]);
  });

  it("should handle a caption fix next to a zero-length word: 12,000 seeded calls (S7V-119)", () => {
    const kinds = overlapKinds([]);
    const failures = seededCalls(119, (random) => {
      const made = alignerWords(random);
      overlapKinds(made.transcript.words, kinds);
      return made;
    });
    expect(
      Object.values(kinds).every((count) => count > 0),
      JSON.stringify(kinds),
    ).toBe(true);
    expect(failures.length).toBe(0);
    expect(failures.slice(0, 5)).toEqual([]);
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
