// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The timeline's edit buttons (S7V-034, icons since S7V-104): split at the playhead, delete
 * (leaves a gap), delete and close the gap, undo and redo. Each matches a key on the timeline;
 * its tooltip names the key. One Tab stop; Left, Right, Home and End move between them.
 */
import { FoldHorizontalIcon, Redo2Icon, ScissorsIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, useState } from "react";

import { IconAction } from "../IconAction";

export function TimelineToolbar(props: {
  readonly hasSelection: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onSplit: () => void;
  readonly onDelete: (ripple: boolean) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}) {
  const [active, setActive] = useState(0);
  const buttonsOf = (toolbar: HTMLElement) => [...toolbar.querySelectorAll("button")];
  const indexOf = (buttons: ReadonlyArray<HTMLButtonElement>, target: EventTarget) =>
    target instanceof HTMLButtonElement ? buttons.indexOf(target) : -1;
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const index = indexOf(buttonsOf(event.currentTarget), event.target);
    if (index >= 0) setActive(index);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = buttonsOf(event.currentTarget);
    const index = indexOf(buttons, event.target);
    if (index < 0) return;
    const next =
      event.key === "ArrowRight"
        ? buttons[(index + 1) % buttons.length]
        : event.key === "ArrowLeft"
          ? buttons[(index - 1 + buttons.length) % buttons.length]
          : event.key === "Home"
            ? buttons[0]
            : event.key === "End"
              ? buttons.at(-1)
              : undefined;
    if (next === undefined) return;
    // The timeline's own arrows and Home/End move the playhead; here they move between buttons.
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  };
  const stop = (index: number) => (index === active ? 0 : -1);
  return (
    <div
      role="toolbar"
      aria-label="Timeline editing"
      className="flex h-8 shrink-0 items-center gap-0.5 border-b px-1"
      onFocus={onFocus}
      onKeyDown={onKeyDown}
    >
      <IconAction
        tabIndex={stop(0)}
        label="Split at the playhead"
        shortcut="S"
        onClick={props.onSplit}
      >
        <ScissorsIcon aria-hidden />
      </IconAction>
      <IconAction
        tabIndex={stop(1)}
        label="Delete, leave a gap"
        shortcut="⌫"
        disabled={!props.hasSelection}
        onClick={() => props.onDelete(false)}
        explainDisabled
      >
        <Trash2Icon aria-hidden />
      </IconAction>
      <IconAction
        tabIndex={stop(2)}
        label="Delete and close the gap"
        shortcut="⇧⌫"
        disabled={!props.hasSelection}
        onClick={() => props.onDelete(true)}
        explainDisabled
      >
        <FoldHorizontalIcon aria-hidden />
      </IconAction>
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      <IconAction
        tabIndex={stop(3)}
        label="Undo"
        shortcut="⌘Z"
        disabled={!props.canUndo}
        onClick={props.onUndo}
        explainDisabled
      >
        <Undo2Icon aria-hidden />
      </IconAction>
      <IconAction
        tabIndex={stop(4)}
        label="Redo"
        shortcut="⇧⌘Z"
        disabled={!props.canRedo}
        onClick={props.onRedo}
        explainDisabled
      >
        <Redo2Icon aria-hidden />
      </IconAction>
    </div>
  );
}
