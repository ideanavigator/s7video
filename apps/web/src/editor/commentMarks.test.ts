// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { COMMENT_PEN_POINTS_MAX, CommentAnnotation } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { markFromDrag, markPath, markStrokeWidth, unitPoint } from "./commentMarks";

const accepts = Schema.is(CommentAnnotation);

/** The same drag, as a share of the picture, on a player `width` px wide at 9:16. */
const dragOn = (width: number) => {
  const box = { left: 40, top: 100, width, height: (width * 16) / 9 };
  const at = (x: number, y: number) =>
    unitPoint({ clientX: box.left + x * box.width, clientY: box.top + y * box.height }, box);
  return [at(0.25, 0.1), at(0.4, 0.3), at(0.75, 0.6)];
};

describe("comment marks", () => {
  it("stores marks as shares of the frame, the same at any player size", () => {
    for (const tool of ["box", "arrow", "pen"] as const) {
      expect(markFromDrag(tool, dragOn(207))).toEqual(markFromDrag(tool, dragOn(383)));
    }
    expect(markFromDrag("box", dragOn(300))).toEqual({
      _tag: "box",
      x: 0.25,
      y: 0.1,
      w: 0.5,
      h: 0.5,
    });
    expect(markFromDrag("arrow", dragOn(300))).toEqual({
      _tag: "arrow",
      x1: 0.25,
      y1: 0.1,
      x2: 0.75,
      y2: 0.6,
    });
  });

  it("keeps a drag that leaves the picture inside it, and drops a slip of the hand", () => {
    const box = { left: 0, top: 0, width: 100, height: 100 };
    expect(unitPoint({ clientX: -30, clientY: 250 }, box)).toEqual({ x: 0, y: 1 });
    const still = [
      { x: 0.5, y: 0.5 },
      { x: 0.502, y: 0.503 },
    ];
    expect(markFromDrag("box", still)).toBeNull();
    expect(markFromDrag("pen", [{ x: 0.5, y: 0.5 }])).toBeNull();
    // A box dragged up and to the left is the same box.
    expect(
      markFromDrag("box", [
        { x: 0.8, y: 0.9 },
        { x: 0.2, y: 0.4 },
      ]),
    ).toEqual({ _tag: "box", x: 0.2, y: 0.4, w: 0.6, h: 0.5 });
  });

  it("thins a long pen stroke to what a comment can hold, keeping both ends", () => {
    const points = Array.from({ length: 2_345 }, (_, index) => ({
      x: index / 2_344,
      y: 0.5 + 0.4 * Math.sin(index / 50),
    }));
    const pen = markFromDrag("pen", points);
    expect(pen?._tag).toBe("pen");
    if (pen?._tag !== "pen") return;
    expect(pen.points.length).toBeLessThanOrEqual(COMMENT_PEN_POINTS_MAX);
    expect(pen.points[0]).toEqual(points[0]);
    expect(pen.points.at(-1)).toEqual(points.at(-1));
    expect(accepts([pen])).toBe(true);
  });

  it("draws each mark as one path in the picture's pixels", () => {
    const size = { width: 540, height: 960 };
    expect(markStrokeWidth(size)).toBe(6);
    expect(markStrokeWidth({ width: 120, height: 90 })).toBe(3);
    expect(markPath({ _tag: "box", x: 0.25, y: 0.1, w: 0.5, h: 0.5 }, size)).toBe(
      "M135 96h270v480h-270Z",
    );
    expect(
      markPath(
        {
          _tag: "pen",
          points: [
            { x: 0, y: 0 },
            { x: 0.5, y: 0.25 },
            { x: 1, y: 1 },
          ],
        },
        size,
      ),
    ).toBe("M0 0L270 240L540 960");
    // An arrow is its line and two head strokes that end at its tip.
    const arrow = markPath({ _tag: "arrow", x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }, size);
    expect(arrow.startsWith("M54 480L486 480L")).toBe(true);
    expect(arrow.match(/M486 480/gu)).toHaveLength(1);
    const wings = [...arrow.matchAll(/L([\d.]+) ([\d.]+)/gu)].slice(1).map((match) => ({
      x: Number(match[1]),
      y: Number(match[2]),
    }));
    expect(wings).toHaveLength(2);
    expect(wings[0]!.x).toBeLessThan(486);
    expect(wings[0]!.y + wings[1]!.y).toBeCloseTo(960, 1);
  });
});
