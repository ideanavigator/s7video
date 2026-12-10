// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  COMMENT_NOTE_MAX,
  COMMENT_PEN_POINTS_MAX,
  COMMENT_SHAPES_MAX,
  COMMENT_STILL_MAX_BYTES,
  CommentCreateInput,
  CommentsFile,
  commentStillPath,
} from "./comments.ts";

const decodeCreate = Schema.decodeUnknownOption(CommentCreateInput);
const decodeFile = Schema.decodeUnknownOption(CommentsFile);
const createAccepts = (value: unknown) => decodeCreate(value)._tag === "Some";
const fileAccepts = (value: unknown) => decodeFile(value)._tag === "Some";

const input = (fields: Record<string, unknown>) => ({
  projectId: "project",
  timelineFrame: 12,
  baseRevision: 3,
  note: "cut this look-away",
  ...fields,
});

describe("comment contracts", () => {
  it("bounds the note, the drawing and its coordinates", () => {
    expect(createAccepts(input({}))).toBe(true);
    expect(createAccepts(input({ note: "" }))).toBe(false);
    expect(createAccepts(input({ note: "n".repeat(COMMENT_NOTE_MAX) }))).toBe(true);
    expect(createAccepts(input({ note: "n".repeat(COMMENT_NOTE_MAX + 1) }))).toBe(false);
    expect(createAccepts(input({ timelineFrame: 1.5 }))).toBe(false);

    const box = { _tag: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    const arrow = { _tag: "arrow", x1: 0, y1: 0, x2: 1, y2: 1 };
    const pen = (points: number) => ({
      _tag: "pen",
      points: Array.from({ length: points }, (_, index) => ({ x: index / points, y: 0.5 })),
    });
    expect(createAccepts(input({ annotation: [box, arrow, pen(COMMENT_PEN_POINTS_MAX)] }))).toBe(
      true,
    );
    expect(createAccepts(input({ annotation: [pen(COMMENT_PEN_POINTS_MAX + 1)] }))).toBe(false);
    expect(createAccepts(input({ annotation: [pen(1)] }))).toBe(false);
    // Frame-relative only: a pixel position is refused.
    expect(createAccepts(input({ annotation: [{ ...box, x: 540 }] }))).toBe(false);
    expect(createAccepts(input({ annotation: [{ _tag: "circle", x: 0, y: 0, r: 1 }] }))).toBe(
      false,
    );
    expect(
      createAccepts(input({ annotation: Array.from({ length: COMMENT_SHAPES_MAX }, () => box) })),
    ).toBe(true);
    expect(
      createAccepts(
        input({ annotation: Array.from({ length: COMMENT_SHAPES_MAX + 1 }, () => box) }),
      ),
    ).toBe(false);
  });

  // S7V-083: the picture travels with the comment, and a request can't carry more than one fits.
  it("takes a comment's picture up to 4 MB", () => {
    const base64Of = (bytes: number) => "A".repeat(Math.ceil(bytes / 3) * 4);
    expect(createAccepts(input({ stillPng: base64Of(600_000) }))).toBe(true);
    expect(createAccepts(input({ stillPng: base64Of(COMMENT_STILL_MAX_BYTES) }))).toBe(true);
    expect(createAccepts(input({ stillPng: base64Of(COMMENT_STILL_MAX_BYTES + 3) }))).toBe(false);
  });

  it("reads only version 1 of the comments file", () => {
    const base = { format: "s7comments", version: 1, revision: 0, comments: [] };
    expect(fileAccepts(base)).toBe(true);
    expect(fileAccepts({ ...base, version: 2 })).toBe(false);
    expect(fileAccepts({ ...base, comments: [{ id: "../escape" }] })).toBe(false);
  });

  it("lets a comment's picture be only its own file in the stills folder", () => {
    const record = (fields: Record<string, unknown>) => ({
      format: "s7comments",
      version: 1,
      revision: 1,
      comments: [
        {
          id: "c1",
          createdAt: 1,
          author: "you",
          note: "cut this",
          anchor: {
            mediaId: "cam",
            itemId: "i1",
            sourceFrame: 120,
            fps: { num: 30, den: 1 },
            timelineFrame: 120,
            copiesAtCreation: [],
          },
          state: "open",
          ...fields,
        },
      ],
    });
    expect(commentStillPath("c1")).toBe(".s7comments/stills/c1.png");
    expect(fileAccepts(record({}))).toBe(true);
    expect(fileAccepts(record({ stillPath: ".s7comments/stills/c1.png" }))).toBe(true);
    for (const stillPath of [
      "../../.ssh/id_rsa",
      ".s7comments/stills/../../edit.json",
      ".s7comments/stills/../../../outside.png",
      "/etc/passwd",
      "assets/cam.mp4",
      // Another comment's picture, and near misses of the right one.
      ".s7comments/stills/c2.png",
      ".s7comments/stills/c1.png/../../../secret.png",
      "./.s7comments/stills/c1.png",
      ".s7comments/stills/C1.png",
      ".s7comments\\stills\\c1.png",
      ".s7comments/stills/c1.jpg",
      "",
    ]) {
      expect(fileAccepts(record({ stillPath })), stillPath).toBe(false);
    }
  });
});
