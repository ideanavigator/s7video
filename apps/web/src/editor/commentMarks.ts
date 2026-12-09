// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The marks of a review comment (S7V-083): a box, an arrow or a pen stroke, kept as shares of the
 * frame so they mean the same at any player size. One path per mark draws it on screen (SVG) and
 * into the saved picture (canvas), so what is sent is what was drawn.
 */
import { COMMENT_PEN_POINTS_MAX, type CommentShape } from "@t3tools/contracts";

/** Marks per comment in the Editor: a comment points at something, it is not a drawing. */
export const COMMENT_MARKS_MAX = 10;

export type MarkTool = CommentShape["_tag"];

export interface MarkPoint {
  readonly x: number;
  readonly y: number;
}

interface FrameSize {
  readonly width: number;
  readonly height: number;
}

const UNIT_STEPS = 10_000;
const unit = (value: number) =>
  Math.round(Math.max(0, Math.min(1, value)) * UNIT_STEPS) / UNIT_STEPS;

/** A pointer position as a share of the picture's box. */
export function unitPoint(
  client: { readonly clientX: number; readonly clientY: number },
  box: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): MarkPoint {
  return {
    x: unit(box.width === 0 ? 0 : (client.clientX - box.left) / box.width),
    y: unit(box.height === 0 ? 0 : (client.clientY - box.top) / box.height),
  };
}

/** A drag this short is a slip of the hand, not a mark. */
const MIN_MARK = 0.01;

/** The mark a drag through `points` makes with `tool`, or null for one too small to see. */
export function markFromDrag(
  tool: MarkTool,
  points: ReadonlyArray<MarkPoint>,
): CommentShape | null {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined || points.length < 2) return null;
  const reach = Math.max(
    ...points.map((point) => Math.max(Math.abs(point.x - first.x), Math.abs(point.y - first.y))),
  );
  if (reach < MIN_MARK) return null;
  if (tool === "box") {
    return {
      _tag: "box",
      x: unit(Math.min(first.x, last.x)),
      y: unit(Math.min(first.y, last.y)),
      w: unit(Math.abs(last.x - first.x)),
      h: unit(Math.abs(last.y - first.y)),
    };
  }
  if (tool === "arrow") {
    return { _tag: "arrow", x1: first.x, y1: first.y, x2: last.x, y2: last.y };
  }
  // A long stroke keeps its shape: every nth point, and always the last.
  const every = Math.ceil(points.length / COMMENT_PEN_POINTS_MAX);
  const kept = points.filter((_, at) => at % every === 0);
  if (kept.at(-1) !== last) kept[kept.length - 1] = last;
  return { _tag: "pen", points: kept };
}

/** The stroke in picture pixels: 3 px on a player 480 px on its long side, and never thinner. */
export const markStrokeWidth = (size: FrameSize) =>
  Math.max(3, Math.round(Math.max(size.width, size.height) / 160));

/**
 * Every mark has a dark edge under its colour, so it reads on white, yellow and warm footage as
 * well as on dark (non-text contrast): the same path, a third wider on each side.
 */
export const MARK_EDGE_COLOUR = "rgb(0 0 0 / 0.6)";
export const markEdgeWidth = (size: FrameSize) => {
  const stroke = markStrokeWidth(size);
  return stroke + Math.max(2, Math.round((stroke * 2) / 3));
};

const ARROW_HEAD_ANGLE = Math.PI / 7;

const at = (value: number) => Math.round(value * 100) / 100;

/** The mark as an SVG path in a picture of `size` pixels. */
export function markPath(shape: CommentShape, size: FrameSize): string {
  const { width, height } = size;
  if (shape._tag === "box") {
    const x = at(shape.x * width);
    const y = at(shape.y * height);
    return `M${x} ${y}h${at(shape.w * width)}v${at(shape.h * height)}h${at(-shape.w * width)}Z`;
  }
  if (shape._tag === "pen") {
    return shape.points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${at(point.x * width)} ${at(point.y * height)}`,
      )
      .join("");
  }
  const fromX = shape.x1 * width;
  const fromY = shape.y1 * height;
  const toX = shape.x2 * width;
  const toY = shape.y2 * height;
  const length = Math.hypot(toX - fromX, toY - fromY);
  const head = Math.min(length / 2, markStrokeWidth(size) * 5);
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const wing = (turn: number) =>
    `L${at(toX - head * Math.cos(angle + turn))} ${at(toY - head * Math.sin(angle + turn))}`;
  return `M${at(fromX)} ${at(fromY)}L${at(toX)} ${at(toY)}${wing(ARROW_HEAD_ANGLE)}M${at(toX)} ${at(toY)}${wing(-ARROW_HEAD_ANGLE)}`;
}

/** Draws the marks on a canvas holding the picture: their dark edges, then the one colour. */
function drawMarks(
  context: CanvasRenderingContext2D,
  shapes: ReadonlyArray<CommentShape>,
  size: FrameSize,
  colour: string,
): void {
  const paths = shapes.map((shape) => new Path2D(markPath(shape, size)));
  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = MARK_EDGE_COLOUR;
  context.lineWidth = markEdgeWidth(size);
  for (const path of paths) context.stroke(path);
  context.strokeStyle = colour;
  context.lineWidth = markStrokeWidth(size);
  for (const path of paths) context.stroke(path);
  context.restore();
}

const PNG_DATA_URL = "data:image/png;base64,";

export const pngDataUrl = (pngBase64: string) => `${PNG_DATA_URL}${pngBase64}`;

/**
 * The still with the marks burned in, as a base64 PNG, or null when the browser can't draw it. The
 * still is a data URL, so the canvas is never tainted, on a LAN connection either.
 */
export async function burnMarks(input: {
  readonly pngBase64: string;
  readonly width: number;
  readonly height: number;
  readonly shapes: ReadonlyArray<CommentShape>;
  readonly colour: string;
}): Promise<string | null> {
  const image = new Image();
  image.src = pngDataUrl(input.pngBase64);
  try {
    await image.decode();
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = input.width;
  canvas.height = input.height;
  const context = canvas.getContext("2d");
  if (context === null) return null;
  context.drawImage(image, 0, 0, input.width, input.height);
  drawMarks(context, input.shapes, input, input.colour);
  const url = canvas.toDataURL("image/png");
  return url.startsWith(PNG_DATA_URL) ? url.slice(PNG_DATA_URL.length) : null;
}
