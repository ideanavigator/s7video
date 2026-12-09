// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  COMMENT_NOTE_MAX,
  COMMENT_PEN_POINTS_MAX,
  COMMENT_SHAPES_MAX,
  CommentCreateInput,
  CommentsFile,
} from "./comments.ts";

const accepts = (schema: Schema.Schema<unknown>, value: unknown) =>
  Schema.decodeUnknownOption(schema)(value)._tag === "Some";

const input = (fields: Record<string, unknown>) => ({
  projectId: "project",
  timelineFrame: 12,
  baseRevision: 3,
  note: "cut this look-away",
  ...fields,
});

describe("comment contracts", () => {
  it("bounds the note, the drawing and its coordinates", () => {
    const create = CommentCreateInput as unknown as Schema.Schema<unknown>;
    expect(accepts(create, input({}))).toBe(true);
    expect(accepts(create, input({ note: "" }))).toBe(false);
    expect(accepts(create, input({ note: "n".repeat(COMMENT_NOTE_MAX) }))).toBe(true);
    expect(accepts(create, input({ note: "n".repeat(COMMENT_NOTE_MAX + 1) }))).toBe(false);
    expect(accepts(create, input({ timelineFrame: 1.5 }))).toBe(false);

    const box = { _tag: "box", x: 0.1, y: 0.2, w: 0.3, h: 0.4 };
    const arrow = { _tag: "arrow", x1: 0, y1: 0, x2: 1, y2: 1 };
    const pen = (points: number) => ({
      _tag: "pen",
      points: Array.from({ length: points }, (_, index) => ({ x: index / points, y: 0.5 })),
    });
    expect(accepts(create, input({ annotation: [box, arrow, pen(COMMENT_PEN_POINTS_MAX)] }))).toBe(
      true,
    );
    expect(accepts(create, input({ annotation: [pen(COMMENT_PEN_POINTS_MAX + 1)] }))).toBe(false);
    expect(accepts(create, input({ annotation: [pen(1)] }))).toBe(false);
    // Frame-relative only: a pixel position is refused.
    expect(accepts(create, input({ annotation: [{ ...box, x: 540 }] }))).toBe(false);
    expect(accepts(create, input({ annotation: [{ _tag: "circle", x: 0, y: 0, r: 1 }] }))).toBe(
      false,
    );
    expect(
      accepts(create, input({ annotation: Array.from({ length: COMMENT_SHAPES_MAX }, () => box) })),
    ).toBe(true);
    expect(
      accepts(
        create,
        input({ annotation: Array.from({ length: COMMENT_SHAPES_MAX + 1 }, () => box) }),
      ),
    ).toBe(false);
  });

  it("reads only version 1 of the comments file", () => {
    const file = CommentsFile as unknown as Schema.Schema<unknown>;
    const base = { format: "s7comments", version: 1, revision: 0, comments: [] };
    expect(accepts(file, base)).toBe(true);
    expect(accepts(file, { ...base, version: 2 })).toBe(false);
    expect(accepts(file, { ...base, comments: [{ id: "../escape" }] })).toBe(false);
  });
});
