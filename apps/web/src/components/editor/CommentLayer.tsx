// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The drawing layer of a review comment (S7V-083), in the player's overlay slot: the frame as the
 * export draws it, frozen, with the marks over it. It repaints only on pointer events.
 */
import type { CommentShape } from "@t3tools/contracts";
import { useRef, useState, type PointerEvent } from "react";

import {
  COMMENT_MARKS_MAX,
  MARK_EDGE_COLOUR,
  markEdgeWidth,
  markFromDrag,
  markPath,
  type MarkPoint,
  markStrokeWidth,
  type MarkTool,
  pngDataUrl,
  unitPoint,
} from "../../editor/commentMarks";

/** The picture of the frame being commented on. */
export type CommentStillState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed" }
  | {
      readonly _tag: "ready";
      readonly pngBase64: string;
      readonly width: number;
      readonly height: number;
    };

export const STILL_LOADING_TEXT = "Getting the frame…";
export const STILL_FAILED_TEXT = "Couldn't get this frame. You can still save the note.";
export const MARKS_FULL_TEXT = `A comment holds up to ${COMMENT_MARKS_MAX} marks. Undo one to draw another.`;

interface FrameSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The marks in one bright colour: the theme's warning orange, which both themes keep bright (the
 * accent is darkened for white pages), so a saved picture looks the same whichever theme made
 * it. Under it each mark has a dark edge, as the saved picture has, so it shows on light and
 * yellow footage. `data-comment-marks` lets the save read the colour off the page.
 */
export function CommentMarks(props: {
  readonly shapes: ReadonlyArray<CommentShape>;
  readonly size: FrameSize;
  readonly label?: string | undefined;
}) {
  const { size } = props;
  const paths = props.shapes.map((shape) => ({ tag: shape._tag, d: markPath(shape, size) }));
  return (
    <svg
      data-comment-marks
      role={props.label === undefined ? undefined : "img"}
      aria-label={props.label}
      aria-hidden={props.label === undefined}
      viewBox={`0 0 ${size.width} ${size.height}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 size-full text-warning"
      fill="none"
      stroke="currentColor"
      strokeWidth={markStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g stroke={MARK_EDGE_COLOUR} strokeWidth={markEdgeWidth(size)}>
        {paths.map((path, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- marks are only ever added at the end or removed from it
          <path key={index} d={path.d} />
        ))}
      </g>
      {paths.map((path, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- as above
        <path key={index} data-mark={path.tag} d={path.d} />
      ))}
    </svg>
  );
}

export function CommentLayer(props: {
  readonly still: CommentStillState;
  /** The picture's size in pixels, or the edit's canvas while there is no picture. */
  readonly size: FrameSize;
  readonly shapes: ReadonlyArray<CommentShape>;
  readonly tool: MarkTool;
  readonly onAdd: (shape: CommentShape) => void;
  /** A press that could not start a mark: the comment already holds as many as it can. */
  readonly onFull: () => void;
}) {
  const { still, size, tool } = props;
  // The drag lives outside React, so no pointer event is lost between two renders; the mark
  // being drawn is state, and repaints once per event.
  const drag = useRef<{ readonly pointerId: number; points: MarkPoint[] } | null>(null);
  const [drawing, setDrawing] = useState<CommentShape | null>(null);
  const canDraw = still._tag === "ready";

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !canDraw) return;
    event.preventDefault();
    if (props.shapes.length >= COMMENT_MARKS_MAX) {
      props.onFull();
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is already gone can't be captured; the drag then ends at the picture's edge.
    }
    const point = unitPoint(event, event.currentTarget.getBoundingClientRect());
    drag.current = { pointerId: event.pointerId, points: [point] };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    const point = unitPoint(event, event.currentTarget.getBoundingClientRect());
    // A pen keeps its whole way; a box and an arrow only need where the drag is now.
    current.points = tool === "pen" ? [...current.points, point] : [current.points[0]!, point];
    setDrawing(markFromDrag(tool, current.points));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>, keep: boolean) => {
    const current = drag.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDrawing(null);
    const mark = keep ? markFromDrag(tool, current.points) : null;
    if (mark !== null) props.onAdd(mark);
  };

  return (
    <div
      data-testid="comment-layer"
      data-tool={canDraw ? tool : undefined}
      className={
        canDraw
          ? "absolute inset-0 cursor-crosshair touch-none select-none"
          : "absolute inset-0 select-none"
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(event, true)}
      onPointerCancel={(event) => endDrag(event, false)}
    >
      {still._tag === "ready" ? (
        <img
          src={pngDataUrl(still.pngBase64)}
          alt=""
          draggable={false}
          data-testid="comment-still"
          className="pointer-events-none absolute inset-0 size-full"
        />
      ) : null}
      <CommentMarks
        shapes={drawing === null ? props.shapes : [...props.shapes, drawing]}
        size={size}
      />
      {still._tag === "loading" ? (
        <span
          role="status"
          className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white"
        >
          {STILL_LOADING_TEXT}
        </span>
      ) : null}
    </div>
  );
}
