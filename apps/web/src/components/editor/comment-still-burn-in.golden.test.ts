// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Golden `comment-still-burn-in` (S7V-083): a picture the size `edit.frameStill` gives (540x960),
 * with a box, an arrow and a pen stroke burned in, against the reference PNG. The picture is flat
 * colour blocks drawn here, so the reference holds no footage. Mean difference ≤ 2/255.
 */
import type { CommentShape } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import expectedUrl from "../../../../../fixtures/images/comment-still-burn-in.expected.png?url";
import { burnMarks, pngDataUrl } from "../../editor/commentMarks";

const WIDTH = 540;
const HEIGHT = 960;
/** The marks' colour in both themes (`--warning`), fixed here so the reference is too. */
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

/** Mean absolute difference per colour channel, on the 0 to 255 scale. */
function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let total = 0;
  for (let index = 0; index < a.length; index += 4) {
    total +=
      Math.abs(a[index]! - b[index]!) +
      Math.abs(a[index + 1]! - b[index + 1]!) +
      Math.abs(a[index + 2]! - b[index + 2]!);
  }
  return total / ((a.length / 4) * 3);
}

describe("golden comment-still-burn-in", () => {
  it("burns a box, an arrow and a pen stroke into the picture as the reference has them", async () => {
    const plain = still();
    const burned = await burnMarks({
      pngBase64: plain,
      width: WIDTH,
      height: HEIGHT,
      shapes: SHAPES,
      colour: MARK_COLOUR,
    });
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
    // Without marks the picture comes back as it went in.
    const untouched = await burnMarks({
      pngBase64: plain,
      width: WIDTH,
      height: HEIGHT,
      shapes: [],
      colour: MARK_COLOUR,
    });
    expect(
      meanDifference(await pixelsOf(pngDataUrl(untouched!)), await pixelsOf(pngDataUrl(plain))),
    ).toBe(0);
  });
});
