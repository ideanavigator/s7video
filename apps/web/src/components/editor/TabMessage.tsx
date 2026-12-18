// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * An Editor tab's empty or waiting state in the room of one 62 px row (S7V-105), as Comments'
 * line already is: the tab room is sized in whole rows, so a taller block would draw over the
 * timeline's toolbar below it.
 */
import type { ReactNode } from "react";

export function TabMessage(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-15 items-center gap-3 px-2 text-sm" data-tab-message>
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-card text-foreground [&_svg]:size-4"
      >
        {props.icon}
      </span>
      <p className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">
        <span className="font-medium text-foreground">{props.title}</span>{" "}
        <span>{props.description}</span>
      </p>
      {props.children === undefined ? null : (
        <div className="flex shrink-0 items-center gap-2">{props.children}</div>
      )}
    </div>
  );
}
