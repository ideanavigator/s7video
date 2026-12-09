// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Review comments on the ruler (S7V-083): one pin where each comment's moment plays now. A pin
 * is a button beside the ruler's slider, never inside it; the controller leaves a press on a pin
 * alone, so it jumps to the comment instead of starting a scrub.
 */
import type { CommentState } from "@t3tools/contracts";
import type { KeyboardEvent } from "react";

import { cn } from "../../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { PIN_ATTRIBUTE, spanX } from "./laneGeometry";

export interface TimelinePin {
  readonly id: string;
  /** The edit frame the comment's moment plays at. */
  readonly frame: number;
  readonly state: CommentState;
  /** What a screen reader says: "Comment at 0:12: cut this look-away". */
  readonly label: string;
  /** Its place among the comments on the same frame, from 0; each dot sits a little further right. */
  readonly stack?: number | undefined;
  /** What the tooltip says for comments that share a frame: "2 comments at 0:10". */
  readonly tooltip?: string | undefined;
}

/** How far the dot of each further comment on one frame sits from the one before. */
const STACK_STEP_PX = 5;

const PIN_COLOUR: Record<CommentState, string> = {
  open: "bg-primary",
  sent: "bg-info",
  resolved: "bg-success",
  dismissed: "bg-muted-foreground",
};

export function TimelinePins(props: {
  readonly pins: ReadonlyArray<TimelinePin>;
  readonly durationFrames: number;
  /** The pin whose comment is shown on the player. */
  readonly shownId: string | null;
  readonly onPin: (id: string) => void;
}) {
  const { pins } = props;
  if (pins.length === 0) return null;
  // One Tab stop for the pins: the shown one, else the first; arrows move along them.
  const tabStop = pins.some((pin) => pin.id === props.shownId) ? props.shownId : pins[0]!.id;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
      `[${PIN_ATTRIBUTE}]`,
    )[index + step];
    next?.focus();
  };
  return (
    <div
      role="group"
      aria-label="Comments on the timeline"
      className="pointer-events-none absolute inset-0"
      data-testid="timeline-pins"
    >
      {pins.map((pin, index) => (
        <Tooltip key={pin.id}>
          <TooltipTrigger
            render={
              <button
                type="button"
                {...{ [PIN_ATTRIBUTE]: pin.id }}
                data-state={pin.state}
                aria-label={pin.label}
                tabIndex={pin.id === tabStop ? 0 : -1}
                className="group pointer-events-auto absolute -top-px flex h-6 w-6 -translate-x-1/2 cursor-pointer items-end justify-center rounded-sm pb-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                style={{
                  left: spanX(pin.frame, props.durationFrames),
                  marginLeft: (pin.stack ?? 0) * STACK_STEP_PX,
                  // The first comment of a frame takes the press on its spot.
                  zIndex: pin.stack === 0 ? 1 : undefined,
                }}
                onClick={() => props.onPin(pin.id)}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-2 rounded-full ring-1 ring-background group-hover:scale-125",
                    PIN_COLOUR[pin.state],
                    pin.id === props.shownId && "scale-125 ring-2 ring-foreground",
                  )}
                />
              </button>
            }
          />
          <TooltipPopup side="top">{pin.tooltip ?? pin.label}</TooltipPopup>
        </Tooltip>
      ))}
    </div>
  );
}
