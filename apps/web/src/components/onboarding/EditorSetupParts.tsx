// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Pieces the steps of s7video's set-up (S7V-147) share.
import type { LibraryId } from "@t3tools/contracts";
import type { ReactNode } from "react";

/** The library made on the Library step, preset on First video. */
export interface SetupLibrary {
  readonly id: LibraryId;
  readonly name: string;
}

/**
 * A step's heading and one-line description, as in T3 Code's wizard. A step that opens on no
 * control of its own puts focus on its heading, so the keyboard starts there and a screen reader
 * reads the new step.
 */
export function SetupStepHeading(props: {
  readonly title: string;
  readonly badge?: ReactNode;
  readonly children?: ReactNode;
  readonly focusOnOpen?: boolean;
}) {
  // Once, when the step opens: the compiler keeps this function the same across renders, so
  // later renders leave focus where the editor put it.
  const focusOnce = (heading: HTMLHeadingElement | null) => heading?.focus();
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1
          ref={props.focusOnOpen ? focusOnce : undefined}
          tabIndex={props.focusOnOpen ? -1 : undefined}
          className="text-2xl font-semibold tracking-tight text-foreground outline-none"
        >
          {props.title}
        </h1>
        {props.badge}
      </div>
      {props.children ? (
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{props.children}</p>
      ) : null}
    </>
  );
}
