// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The bottom of the Editor panel (S7V-033): a divider the viewer drags to size the timeline, and
 * the timeline itself. The height is remembered per viewer in local storage.
 */
import type { EditDocument, MediaAsset, ScopedProjectRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState, type KeyboardEvent, type PointerEvent } from "react";

import type { PlayerFramePlan } from "../../../editor/editPlayback";
import { getLocalStorageItem, setLocalStorageItem } from "../../../hooks/useLocalStorage";
import { observeResize } from "../../../lib/observeResize";
import {
  Timeline,
  type TimelineComments,
  type TimelineEditing,
  TimelineSkeleton,
} from "./Timeline";
import {
  TIMELINE_RULER_HEIGHT_PX,
  TIMELINE_TRACK_GAP_PX,
  TIMELINE_TRACK_HEIGHTS_PX,
} from "./vendor/opencut/theme";

const HEIGHT_STORAGE_KEY = "editor-timeline-height:v1";
/** A classic (always shown) horizontal scrollbar, as with a mouse attached. */
const SCROLLBAR_PX = 16;
const BORDER_PX = 2;
/** The ruler and the five rows, with their gaps: what the timeline shows without scrolling. */
const FIVE_ROWS_PX =
  TIMELINE_RULER_HEIGHT_PX +
  (["overlay", "video", "caption", "sfx", "music"] as const).reduce(
    (total, kind) => total + TIMELINE_TRACK_HEIGHTS_PX[kind] + TIMELINE_TRACK_GAP_PX,
    TIMELINE_TRACK_GAP_PX,
  );
/** The edit toolbar above the rows (S7V-034, `TimelineToolbar.tsx`). */
const TOOLBAR_PX = 32;
/** A drag never makes it shorter than the toolbar, five rows and a scrollbar, so no row is cut off. */
const MIN_TIMELINE_HEIGHT_PX = TOOLBAR_PX + FIVE_ROWS_PX + SCROLLBAR_PX + BORDER_PX;
const DEFAULT_TIMELINE_HEIGHT_PX = MIN_TIMELINE_HEIGHT_PX + 16;
/**
 * In a short panel the player keeps its room (S7V-101), so the timeline gives way down to the
 * toolbar, ruler and video row, and its rows scroll.
 */
export const TIMELINE_FLOOR_PX =
  TOOLBAR_PX +
  TIMELINE_RULER_HEIGHT_PX +
  TIMELINE_TRACK_HEIGHTS_PX.overlay +
  TIMELINE_TRACK_HEIGHTS_PX.video +
  2 * TIMELINE_TRACK_GAP_PX +
  SCROLLBAR_PX +
  BORDER_PX;
/** The player and tabs keep at least this much of the panel. */
const MIN_ABOVE_PX = 240;
/** In the shortest panel the timeline still shows its toolbar and ruler; its rows scroll. */
export const TIMELINE_SHORTEST_PX = TOOLBAR_PX + TIMELINE_RULER_HEIGHT_PX + BORDER_PX;
const KEY_STEP_PX = 16;

/** The height the viewer gave the timeline, from local storage. */
export function storedTimelineHeight(): number {
  try {
    return getLocalStorageItem(HEIGHT_STORAGE_KEY, Schema.Finite) ?? DEFAULT_TIMELINE_HEIGHT_PX;
  } catch {
    return DEFAULT_TIMELINE_HEIGHT_PX;
  }
}

function storeHeight(height: number): void {
  try {
    setLocalStorageItem(HEIGHT_STORAGE_KEY, height, Schema.Finite);
  } catch {
    // Storage can be unavailable; the height still applies for this session.
  }
}

/** The timeline never runs past the panel (S7V-101): below its floor, its rows scroll. */
const maxHeightIn = (panelHeight: number, minAbove: number): number =>
  Math.max(TIMELINE_SHORTEST_PX, panelHeight - Math.max(MIN_ABOVE_PX, minAbove));

const clampHeight = (height: number, maxHeight: number): number =>
  Math.round(Math.min(maxHeight, Math.max(MIN_TIMELINE_HEIGHT_PX, height)));

/** How tall the timeline's tracks show in a panel that keeps `minAbovePx` above them. */
export const timelineTracksPx = (height: number, panelHeight: number, minAbovePx: number) =>
  clampHeight(height, maxHeightIn(panelHeight, minAbovePx));

export function TimelinePane(props: {
  readonly projectKey: string;
  readonly document: EditDocument | null;
  readonly playheadVisible: boolean;
  readonly initialFrame: number;
  readonly onSeek: (editFrame: number) => void;
  readonly plan: PlayerFramePlan | null;
  readonly projectRef: ScopedProjectRef;
  readonly mediaById: ReadonlyMap<string, MediaAsset>;
  readonly editing?: TimelineEditing | undefined;
  /** What the panel keeps above the timeline, when more than the default (S7V-076). */
  readonly minAbovePx?: number | undefined;
  readonly pins?: TimelineComments | undefined;
  /** A comment is being written (S7V-083): the timeline shows, and waits. */
  readonly frozen?: boolean | undefined;
  /**
   * A list in the tabs wants the room (S7V-122): only the toolbar and ruler show, and the
   * divider waits. The stored height is kept for when the tracks come back.
   */
  readonly folded?: boolean | undefined;
  /** Folded beside a picture that can't use the room, the timeline keeps this much of it. */
  readonly foldedHeightPx?: number | undefined;
  /** The viewer dragged the divider or used its arrow keys. */
  readonly onHeightChange?: ((height: number) => void) | undefined;
}) {
  const [height, setHeight] = useState(storedTimelineHeight);
  const [drag, setDrag] = useState<{
    readonly startY: number;
    readonly startHeight: number;
  } | null>(null);
  // The panel's height, so a stored height re-clamps when the window shrinks and the player
  // keeps its room; unknown (no upper clamp) until measured.
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const observePanel = (element: HTMLElement | null) => {
    const panel = element?.parentElement;
    if (panel === null || panel === undefined) return undefined;
    return observeResize(panel, () => setPanelHeight(panel.clientHeight));
  };
  const maxHeight =
    panelHeight === null
      ? Number.POSITIVE_INFINITY
      : maxHeightIn(panelHeight, props.minAbovePx ?? MIN_ABOVE_PX);
  const shown = clampHeight(height, maxHeight);
  const folded = props.folded === true;
  const foldedPx = props.foldedHeightPx ?? TIMELINE_SHORTEST_PX;

  const resize = (next: number) => {
    const clamped = clampHeight(next, maxHeight);
    setHeight(clamped);
    props.onHeightChange?.(clamped);
    return clamped;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ startY: event.clientY, startHeight: shown });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    resize(drag.startHeight + drag.startY - event.clientY);
  };
  const onPointerEnd = () => {
    if (drag === null) return;
    setDrag(null);
    storeHeight(shown);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    storeHeight(resize(shown + (event.key === "ArrowUp" ? KEY_STEP_PX : -KEY_STEP_PX)));
  };

  return (
    <>
      <div
        role="separator"
        aria-label="Resize timeline"
        aria-orientation="horizontal"
        aria-valuenow={shown}
        aria-valuemin={Math.min(MIN_TIMELINE_HEIGHT_PX, shown)}
        tabIndex={0}
        inert={props.frozen === true || folded}
        data-dragging={drag !== null}
        data-folded={folded}
        className="group relative -my-1 h-2 shrink-0 cursor-row-resize touch-none outline-none select-none data-[folded=true]:invisible"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary group-data-[dragging=true]:bg-primary/60"
        />
      </div>
      <section
        ref={observePanel}
        aria-label="Timeline"
        data-testid="editor-timeline"
        inert={props.frozen}
        className="min-h-0 shrink-0 overflow-hidden rounded-md border data-[frozen=true]:opacity-60"
        data-frozen={props.frozen === true}
        data-folded={folded}
        style={{ height: folded ? foldedPx : shown }}
      >
        {props.document === null ? (
          <TimelineSkeleton />
        ) : (
          <Timeline
            key={props.projectKey}
            projectKey={props.projectKey}
            document={props.document}
            playheadVisible={props.playheadVisible}
            initialFrame={props.initialFrame}
            onSeek={props.onSeek}
            plan={props.plan}
            projectRef={props.projectRef}
            mediaById={props.mediaById}
            editing={props.editing}
            pins={props.pins}
            foldedPx={folded ? foldedPx : undefined}
          />
        )}
      </section>
    </>
  );
}
