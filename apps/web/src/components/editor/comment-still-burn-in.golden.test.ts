// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Golden `comment-still-burn-in` (S7V-083): a 540x960 picture of flat colour blocks drawn here (no
 * footage), with a box, an arrow and a pen stroke burned in, against the reference PNG. Mean
 * difference ≤ 2/255 over the whole picture and over each mark's own box.
 */
import type { CommentShape } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import expectedUrl from "../../../../../fixtures/images/comment-still-burn-in.expected.png?url";
import { burnMarks, markEdgeWidth, pngDataUrl } from "../../editor/commentMarks";

const WIDTH = 540;
const HEIGHT = 960;
/** The marks' colour in both themes (`--comment-mark`), fixed here so the reference is too. */
const MARK_COLOUR = "rgb(254, 154, 0)";
const MEAN_TOLERANCE = 2;

const SHAPES: ReadonlyArray<CommentShape> = [
  { _tag: "box", x: 0.3, y: 0.25, w: 0.4, h: 0.45 },
  { _tag: "arrow", x1: 0.9, y1: 0.95, x2: 0.72, y2: 0.84 },
  {
    _tag: "pen",
    points: Array.from({ length: 24 }, (_, index) => ({
      x: 0.1 + index * 0.02,
      y: 0.12 + 0.03 * Math.sin(index / 2),
    })),
  },
];

function still(): string {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgb(40, 60, 90)";
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = "rgb(200, 190, 170)";
  context.fillRect(162, 240, 216, 432);
  context.fillStyle = "rgb(250, 250, 250)";
  context.fillRect(81, 768, 378, 58);
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
}

async function pixelsOf(url: string): Promise<Uint8ClampedArray> {
  const image = new Image();
  image.src = url;
  await image.decode();
  expect([image.naturalWidth, image.naturalHeight]).toEqual([WIDTH, HEIGHT]);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, WIDTH, HEIGHT).data;
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
const WHOLE: Box = { left: 0, top: 0, right: WIDTH, bottom: HEIGHT };

/** Mean absolute difference per colour channel inside `box`, on the 0 to 255 scale. */
function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray, box: Box = WHOLE): number {
  let total = 0;
  for (let y = box.top; y < box.bottom; y += 1) {
    for (let x = box.left; x < box.right; x += 1) {
      const index = (y * WIDTH + x) * 4;
      total +=
        Math.abs(a[index]! - b[index]!) +
        Math.abs(a[index + 1]! - b[index + 1]!) +
        Math.abs(a[index + 2]! - b[index + 2]!);
    }
  }
  return total / ((box.right - box.left) * (box.bottom - box.top) * 3);
}

/** The pixels a mark can touch: its points' box, grown by its stroke with the dark edge. */
function boxOf(shape: CommentShape): Box {
  const points =
    shape._tag === "box"
      ? [
          { x: shape.x, y: shape.y },
          { x: shape.x + shape.w, y: shape.y + shape.h },
        ]
      : shape._tag === "arrow"
        ? [
            { x: shape.x1, y: shape.y1 },
            { x: shape.x2, y: shape.y2 },
          ]
        : shape.points;
  const pad = markEdgeWidth({ width: WIDTH, height: HEIGHT });
  const xs = points.map((point) => point.x * WIDTH);
  const ys = points.map((point) => point.y * HEIGHT);
  return {
    left: Math.max(0, Math.floor(Math.min(...xs)) - pad),
    top: Math.max(0, Math.floor(Math.min(...ys)) - pad),
    right: Math.min(WIDTH, Math.ceil(Math.max(...xs)) + pad),
    bottom: Math.min(HEIGHT, Math.ceil(Math.max(...ys)) + pad),
  };
}

const burn = (pngBase64: string, shapes: ReadonlyArray<CommentShape>) =>
  burnMarks({ pngBase64, width: WIDTH, height: HEIGHT, shapes, colour: MARK_COLOUR });

describe("golden comment-still-burn-in", () => {
  it("burns a box, an arrow and a pen stroke into the picture as the reference has them", async () => {
    const plain = still();
    const burned = await burn(plain, SHAPES);
    expect(burned).not.toBeNull();
    const actual = await pixelsOf(pngDataUrl(burned!));
    const expected = await pixelsOf(expectedUrl);
    const difference = meanDifference(actual, expected);
    console.log(`comment-still-burn-in: mean difference ${difference.toFixed(4)} of 255`);
    expect(difference).toBeLessThanOrEqual(MEAN_TOLERANCE);
    // The tolerance would not hide missing marks: the unmarked picture is further away than it.
    expect(meanDifference(await pixelsOf(pngDataUrl(plain)), expected)).toBeGreaterThan(
      MEAN_TOLERANCE,
    );
    // Each mark on its own: right where it is drawn, and missed at once when it is not. The
    // boxes of these three marks do not overlap, so a mark left out is the only change in its box.
    for (const shape of SHAPES) {
      const box = boxOf(shape);
      const inBox = meanDifference(actual, expected, box);
      const without = await burn(
        plain,
        SHAPES.filter((other) => other !== shape),
      );
      const missing = meanDifference(await pixelsOf(pngDataUrl(without!)), expected, box);
      console.log(
        `comment-still-burn-in: ${shape._tag} ${inBox.toFixed(4)} of 255 in its box; ${missing.toFixed(2)} without it`,
      );
      expect(inBox).toBeLessThanOrEqual(MEAN_TOLERANCE);
      expect(missing).toBeGreaterThan(MEAN_TOLERANCE * 4);
    }
    // Without marks the picture comes back as it went in.
    const untouched = await burn(plain, []);
    expect(
      meanDifference(await pixelsOf(pngDataUrl(untouched!)), await pixelsOf(pngDataUrl(plain))),
    ).toBe(0);
  });
});
