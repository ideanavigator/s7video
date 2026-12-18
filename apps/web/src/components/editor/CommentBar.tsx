// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * What a review comment is written with (S7V-083), under the player: the three marks, undo and
 * clear, and the note. The note is the instruction; Enter saves it and Esc leaves without saving.
 * It sits outside the player's group, so Space types a space instead of playing.
 */
import { COMMENT_NOTE_MAX } from "@t3tools/contracts";
import {
  CheckIcon,
  EraserIcon,
  MoveUpRightIcon,
  PencilIcon,
  SquareIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";

import { COMMENT_MARKS_MAX, type MarkTool } from "../../editor/commentMarks";
import { Spinner } from "../ui/spinner";
import { IconAction } from "./IconAction";

export const NOTE_PLACEHOLDER = "What should change here?";
/** The counter shows once the note is this long. */
const NOTE_COUNTER_FROM = 1800;

const TOOLS: ReadonlyArray<{
  readonly id: MarkTool;
  readonly label: string;
  readonly icon: typeof SquareIcon;
}> = [
  { id: "box", label: "Draw a box", icon: SquareIcon },
  { id: "arrow", label: "Draw an arrow", icon: MoveUpRightIcon },
  { id: "pen", label: "Draw freehand", icon: PencilIcon },
];

export function CommentBar(props: {
  /** Where the comment goes, as the player's clock shows it: "0:12". */
  readonly timecode: string;
  readonly tool: MarkTool;
  readonly onTool: (tool: MarkTool) => void;
  /** False until the frame's picture is there to draw on. */
  readonly canDraw: boolean;
  readonly marks: number;
  readonly onUndo: () => void;
  readonly onClear: () => void;
  readonly note: string;
  readonly onNote: (note: string) => void;
  readonly saving: boolean;
  /** One plain sentence about the picture or a refused save. */
  readonly message: string | null;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  /** The note's field, so a finished mark can hand the keys back to it. */
  readonly onNoteElement: (element: HTMLTextAreaElement | null) => void;
}) {
  const note = useRef<HTMLTextAreaElement | null>(null);
  const noteId = useId();
  const messageId = useId();
  const momentId = useId();
  const trimmed = props.note.trim();
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (trimmed !== "" && !props.saving) props.onSave();
  };
  // Tab stays in the bar while a comment is open (S7V-104): past the note it comes back round to
  // the first tool, so the keys don't leave the Editor for the page behind it.
  const keepTabInBar = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || event.altKey || event.metaKey || event.ctrlKey) return;
    const stops = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        "button:not(:disabled):not([tabindex='-1']), textarea",
      ),
    ];
    const edge = event.shiftKey ? stops[0] : stops.at(-1);
    if (edge === undefined || event.target !== edge) return;
    event.preventDefault();
    (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
  };
  return (
    <div
      className="flex shrink-0 flex-col gap-1.5"
      data-testid="comment-bar"
      onKeyDown={keepTabInBar}
    >
      <div className="flex min-h-7 items-center gap-1">
        <div
          role="toolbar"
          aria-label="Marks"
          className="flex items-center gap-1"
          // A tool picked with the mouse is followed by typing: the note takes the keys back.
          // Picked from the keyboard (no pointer, `detail` 0), focus stays on the tool.
          onClick={(event) => {
            if (event.detail > 0) note.current?.focus({ preventScroll: true });
          }}
        >
          {TOOLS.map((tool) => (
            <IconAction
              key={tool.id}
              label={tool.label}
              tooltipSide="top"
              pressed={props.canDraw && props.tool === tool.id}
              disabled={!props.canDraw}
              onClick={() => props.onTool(tool.id)}
            >
              <tool.icon aria-hidden />
            </IconAction>
          ))}
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <IconAction
            label="Undo last mark"
            tooltipSide="top"
            disabled={props.marks === 0}
            onClick={props.onUndo}
          >
            <Undo2Icon aria-hidden />
          </IconAction>
          <IconAction
            label="Clear marks"
            tooltipSide="top"
            disabled={props.marks === 0}
            onClick={props.onClear}
          >
            <EraserIcon aria-hidden />
          </IconAction>
        </div>
        <span
          id={momentId}
          className="ms-1 min-w-0 truncate text-xs text-muted-foreground tabular-nums"
        >
          {props.marks >= COMMENT_MARKS_MAX
            ? `Comment at ${props.timecode} · ${props.marks} of ${COMMENT_MARKS_MAX} marks`
            : `Comment at ${props.timecode}`}
        </span>
        <div className="ms-auto flex shrink-0 items-center gap-1">
          {props.saving ? <Spinner aria-label="Saving the comment" /> : null}
          <IconAction label="Cancel" shortcut="Esc" tooltipSide="top" onClick={props.onCancel}>
            <XIcon aria-hidden />
          </IconAction>
          <IconAction
            label="Save comment"
            shortcut="Enter"
            tooltipSide="top"
            disabled={trimmed === "" || props.saving}
            onClick={props.onSave}
          >
            <CheckIcon aria-hidden />
          </IconAction>
        </div>
      </div>
      <label htmlFor={noteId} className="sr-only">
        Comment
      </label>
      <div className="relative">
        <textarea
          ref={(element) => {
            note.current = element;
            props.onNoteElement(element);
          }}
          id={noteId}
          value={props.note}
          maxLength={COMMENT_NOTE_MAX}
          rows={1}
          autoFocus
          placeholder={NOTE_PLACEHOLDER}
          // A screen reader says which moment the note is for (S7V-123 VoiceOver pass).
          aria-describedby={props.message === null ? momentId : `${momentId} ${messageId}`}
          className="block max-h-20 min-h-8 w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-sm text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset dark:bg-input/32"
          onChange={(event) => props.onNote(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {props.note.length >= NOTE_COUNTER_FROM ? (
          <span className="pointer-events-none absolute end-2 bottom-1 text-3xs text-muted-foreground tabular-nums">
            {props.note.length} / {COMMENT_NOTE_MAX}
          </span>
        ) : null}
      </div>
      {props.message === null ? null : (
        <p id={messageId} role="status" className="text-xs text-muted-foreground">
          {props.message}
        </p>
      )}
    </div>
  );
}
