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

/** A step's heading and one-line description, as in T3 Code's wizard. */
export function SetupStepHeading(props: {
  readonly title: string;
  readonly badge?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{props.title}</h1>
        {props.badge}
      </div>
      {props.children ? (
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{props.children}</p>
      ) : null}
    </>
  );
}
