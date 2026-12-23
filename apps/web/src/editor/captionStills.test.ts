// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { EditDocument } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { captionStillsSignature } from "./captionStills";

const media = (id: string, sha = "ab") => ({
  id,
  kind: "video" as const,
  path: `assets/${id}.mp4`,
  fingerprint: { sha256: sha.repeat(32), size: 10 },
  probe: { durationFrames: 300, hasVideo: true, hasAudio: true },
});

/** Two clips on the video track, and a caption track with `captions` items. */
const documentOf = (
  captions: number,
  edit: (document: EditDocument) => EditDocument = (document) => document,
): EditDocument =>
  edit({
    version: 1,
    fps: { num: 30, den: 1 },
    canvas: { width: 1080, height: 1920 },
    media: [media("cam"), media("broll")],
    tracks: [
      {
        kind: "video",
        id: "V1",
        items: [
          { id: "v1", media: "cam", start: 0, duration: 90, in: 0 },
          { id: "v2", media: "cam", start: 90, duration: 90, in: 120 },
        ],
      },
      {
        kind: "caption",
        id: "C1",
        items: Array.from({ length: captions }, (_, index) => ({
          id: `c${index}`,
          start: index * 30,
          duration: 30,
          text: `word ${index}`,
        })),
      },
    ],
    markers: [],
    metadata: {},
  });

/** The second clip swapped for b-roll, the edit's end unchanged. */
const brollPlaced = (document: EditDocument): EditDocument => ({
  ...document,
  tracks: document.tracks.map((track) =>
    track.kind === "video"
      ? {
          ...track,
          items: track.items.map((item) => (item.id === "v2" ? { ...item, media: "broll" } : item)),
        }
      : track,
  ),
});

const reFingerprinted = (document: EditDocument): EditDocument => ({
  ...document,
  media: document.media.map((entry) => (entry.id === "cam" ? media("cam", "cd") : entry)),
});

const withMarker = (document: EditDocument): EditDocument => ({
  ...document,
  markers: [{ id: "m1", start: 10, duration: 0, label: "here" }],
});

// S7V-179: with captions, which clips lack a transcript decides the note; without, nothing can
// change the (empty) stills but the canvas, the rate and the end, so nothing else refetches.
describe("captionStillsSignature", () => {
  it.each([
    ["a finished transcription", 0, (d: EditDocument) => d, 2, false],
    ["a finished transcription", 3, (d: EditDocument) => d, 2, true],
    ["a clip placed on the video track", 0, brollPlaced, 1, false],
    ["a clip placed on the video track", 3, brollPlaced, 1, true],
    ["a clip's file changing", 0, reFingerprinted, 1, false],
    ["a clip's file changing", 3, reFingerprinted, 1, true],
    ["a marker", 3, withMarker, 1, false],
  ] as const)(
    "%s, with %i captions, refetches: %s",
    (_, captions, edit, transcriptions, changes) => {
      const before = captionStillsSignature(documentOf(captions), 1);
      const after = captionStillsSignature(documentOf(captions, edit), transcriptions);
      expect(after !== before).toBe(changes);
    },
  );

  it("refetches when the captions, the canvas or the end change", () => {
    const before = captionStillsSignature(documentOf(3), 1);
    expect(captionStillsSignature(documentOf(4), 1)).not.toBe(before);
    expect(
      captionStillsSignature(
        documentOf(3, (d) => ({ ...d, canvas: { width: 1080, height: 1080 } })),
        1,
      ),
    ).not.toBe(before);
    expect(
      captionStillsSignature(
        documentOf(3, (d) => ({
          ...d,
          tracks: d.tracks.map((track) =>
            track.kind === "video" ? { ...track, items: track.items.slice(0, 1) } : track,
          ),
        })),
        1,
      ),
    ).not.toBe(before);
  });
});
