// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Reads the transcript fixture and runs the engine's Python.
/**
 * S7V-075 check 2, AC-1: `mapCaptionWords` equals the engine's `map_words` on 20 seeded edits,
 * the `text-edit-cut` edit and 10 edits of words that share frames (S7V-119): always against the committed Python reference, and against Python
 * itself where uv is found (PATH or `UV`). `S7VIDEO_GOLDEN_UPDATE=1` rewrites the reference.
 */
import { type EditDocument, type EditRational, Transcript } from "@t3tools/contracts";
import { mapCaptionWords } from "@t3tools/shared/captionWords";
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const REPO = NodePath.resolve(import.meta.dirname, "../../../..");
const TRANSCRIPT = NodePath.join(REPO, "fixtures/media/talking-head-01.transcript.json");
const TEXT_EDIT_CUT = NodePath.join(
  REPO,
  "packages/engine/tests/golden/references/text-edit-cut.json",
);
const REFERENCE = NodePath.join(import.meta.dirname, "captionWordsParity.reference.json");
const UPDATE = process.env.S7VIDEO_GOLDEN_UPDATE === "1";
const UV = [
  process.env.UV,
  ...(process.env.PATH ?? "").split(NodePath.delimiter).map((dir) => NodePath.join(dir, "uv")),
  "/opt/homebrew/bin/uv",
  "/usr/local/bin/uv",
].find((path) => path !== undefined && path !== "" && NodeFS.existsSync(path));

const transcript = Schema.decodeSync(Schema.fromJsonString(Transcript))(
  NodeFS.readFileSync(TRANSCRIPT, "utf8"),
);

const PYTHON = `
import json, sys
from s7engine import captions_from_words, timebase
from s7engine.methods import export
with open(sys.argv[1]) as cases_file:
    cases = json.load(cases_file)
out = []
for case in cases:
    edit = case["edit"]
    plan = export.plan_segments(edit, edit["canvas"]["width"], edit["canvas"]["height"])
    groups = captions_from_words.map_words(plan.segments, case["transcripts"], timebase.from_rational(edit["fps"]))
    out.append([[[w.text, w.start, w.end] for w in group] for group in groups])
json.dump(out, sys.stdout)
`;

/** A fixed sequence, so the 20 edits are the same on every run. */
function* seeded(seed: number) {
  let state = seed;
  for (;;) {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    yield state / 2 ** 31;
  }
}

const RATES: ReadonlyArray<EditRational> = [
  { num: 24000, den: 1001 },
  { num: 30000, den: 1001 },
  { num: 25, den: 1 },
  { num: 30, den: 1 },
  { num: 60, den: 1 },
];

type Placed = readonly [start: number, duration: number, sourceIn: number, media?: string];

const media = (id: string) => ({
  id,
  kind: "video" as const,
  path: `${id}.mp4`,
  fingerprint: { algorithm: "sha256-head-tail-1mib" as const, value: "0".repeat(64), size: 1 },
  probe: { durationFrames: 1_000_000, hasVideo: true, hasAudio: true },
});

const documentOf = (fps: EditRational, items: ReadonlyArray<Placed>): EditDocument =>
  ({
    version: 1,
    fps,
    canvas: { width: 1080, height: 1920 },
    media: [media("cam"), media("b"), media("silent"), media("o")],
    tracks: [
      {
        kind: "video",
        id: "V1",
        items: items.map(([start, duration, sourceIn, from], index) => ({
          id: `v${index + 1}`,
          media: from ?? "cam",
          start,
          duration,
          in: sourceIn,
        })),
      },
    ],
    markers: [],
    metadata: {},
  }) as unknown as EditDocument;

/**
 * S7V-119: words that share frames, as a transcript saved before the engine kept words apart can
 * have them, at 24000/1001: words of one frame (an aligner word with no length), often two or
 * three in one frame, and words starting inside the word before them.
 */
const overlapping = (() => {
  const random = seeded(119);
  const next = () => random.next().value!;
  const words: Array<{ text: string; startFrame: number; endFrame: number }> = [];
  let at = 10;
  for (let index = 0; index < 400; index++) {
    const roll = next();
    const last = words.at(-1);
    let start = at + Math.floor(next() * 3);
    let end = start + 1 + Math.floor(next() * 10);
    if (roll < 0.15) {
      [start, end] = [at, at + 1];
    } else if (roll < 0.25 && last !== undefined && last.endFrame - last.startFrame > 1) {
      start = last.endFrame - 1 - Math.floor(next() * (last.endFrame - last.startFrame - 1));
      end = start + 2 + Math.floor(next() * 8);
    }
    words.push({ text: `o${index}`, startFrame: start, endFrame: end });
    // After a word of one frame, the next often starts in that same frame.
    at = roll < 0.15 && next() < 0.5 ? start : Math.max(at, end);
  }
  return { fps: { num: 24000, den: 1001 }, durationFrames: at + 24, words };
})();

/**
 * Keep ranges of the clip end to end, some with a split, a gap, a second clip or no transcript;
 * with `only`, every range is of that clip.
 */
function seededEdits(
  seed = 75,
  count = 20,
  only?: string,
  durationFrames = transcript.durationFrames,
): EditDocument[] {
  const random = seeded(seed);
  const next = () => random.next().value!;
  const edits: EditDocument[] = [];
  for (let index = 0; index < count; index++) {
    const fps = RATES[index % RATES.length]!;
    const sourceFrames = Math.floor(
      (durationFrames * fps.num * transcript.fps.den) / (fps.den * transcript.fps.num),
    );
    const items: Placed[] = [];
    let at = 0;
    let source = Math.floor(next() * 40);
    while (source < sourceFrames - 10 && items.length < 30) {
      const length = 5 + Math.floor(next() * 120);
      const duration = Math.min(length, sourceFrames - source);
      const roll = next();
      const from = only ?? (roll < 0.1 ? "b" : roll < 0.15 ? "silent" : "cam");
      if (next() < 0.2 && duration > 10) {
        // A split: two items that continue their source exactly, one run for the captions.
        const half = Math.floor(duration / 2);
        items.push([at, half, source, from], [at + half, duration - half, source + half, from]);
      } else {
        items.push([at, duration, source, from]);
      }
      at += duration + (next() < 0.15 ? 1 + Math.floor(next() * 20) : 0);
      source += duration + Math.floor(next() * 60);
    }
    edits.push(documentOf(fps, items));
  }
  return edits;
}

const textEditCut = (): EditDocument => {
  const reference = JSON.parse(NodeFS.readFileSync(TEXT_EDIT_CUT, "utf8")) as {
    readonly items: ReadonlyArray<Placed>;
  };
  return documentOf({ num: 30000, den: 1001 }, reference.items);
};

/** Long enough for a cold `uv` sync on a loaded machine; a normal run takes seconds. */
const ENGINE_LIMIT_MS = 120_000;

/**
 * The cases go in a file and the child's stdin is closed (S7V-125): a stall once left the
 * engine's Python waiting on its stdin pipe for ten minutes. A hang now fails at the limit with
 * the child's output.
 */
const pythonGroups = (cases: ReadonlyArray<unknown>) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-caption-parity-"));
  try {
    const input = NodePath.join(dir, "cases.json");
    NodeFS.writeFileSync(input, JSON.stringify(cases));
    const run = NodeChildProcess.spawnSync(
      UV!,
      ["run", "--frozen", "--project", "packages/engine", "python", "-I", "-c", PYTHON, input],
      {
        cwd: REPO,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: ENGINE_LIMIT_MS,
        killSignal: "SIGTERM",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (run.error !== undefined || run.status !== 0) {
      const how =
        run.error !== undefined && "code" in run.error && run.error.code === "ETIMEDOUT"
          ? `did not finish within ${ENGINE_LIMIT_MS / 1000} s`
          : run.error !== undefined
            ? `failed: ${run.error.message}`
            : `exited with ${run.status ?? run.signal}`;
      const tail = (output: Buffer | null) => output?.toString().slice(-4000).trim() || "(none)";
      throw new Error(
        `The engine's map_words (${UV} run … python) ${how}.\nstderr:\n${tail(run.stderr)}\nstdout:\n${tail(run.stdout)}`,
      );
    }
    return JSON.parse(run.stdout.toString()) as unknown;
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

const words = transcript.words.map(({ text, startFrame, endFrame }) => ({
  text,
  startFrame,
  endFrame,
}));
const entry = { fps: transcript.fps, words };
const edits = () => [
  ...seededEdits(),
  textEditCut(),
  ...seededEdits(119, 10, "o", overlapping.durationFrames),
];

const typescriptGroups = () => {
  const transcripts = new Map([
    ["cam", entry],
    ["b", entry],
    ["o", overlapping],
  ]);
  return edits().map((edit) =>
    mapCaptionWords(edit, transcripts).map((group) =>
      group.map((word) => [word.text, word.start, word.end]),
    ),
  );
};

const enginesGroups = () =>
  pythonGroups(
    edits().map((edit) => ({
      edit,
      transcripts: {
        cam: { media: "cam", ...entry },
        b: { media: "b", ...entry },
        o: { media: "o", ...overlapping },
      },
    })),
  );

describe("captionItemsFor parity with the engine", () => {
  it("should map every word like map_words, as the committed Python reference records it", () => {
    expect(textEditCut().tracks[0]!.items.at(-1)).toMatchObject({ start: 443, duration: 3636 });
    const actual = typescriptGroups();
    expect(actual.flat(2).length).toBeGreaterThan(2000);
    expect(actual).toEqual(JSON.parse(NodeFS.readFileSync(REFERENCE, "utf8")));
  });

  // Shown as skipped, never silently passed, where uv is missing; the test above still runs.
  it.skipIf(UV === undefined)(
    "should map every word like map_words run now, which matches the reference",
    () => {
      const expected = enginesGroups();
      if (UPDATE) NodeFS.writeFileSync(REFERENCE, `${JSON.stringify(expected)}\n`);
      expect(typescriptGroups()).toEqual(expected);
      expect(expected).toEqual(JSON.parse(NodeFS.readFileSync(REFERENCE, "utf8")));
    },
  );
});
