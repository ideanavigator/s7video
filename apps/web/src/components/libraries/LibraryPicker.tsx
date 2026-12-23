// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Picks a project's library (S7V-149): every library with what it holds, then New library… and No
// library. The New video project dialog and the project page use it; set-up (S7V-147) and the
// Libraries page (S7V-151) will too.
import type { LibraryId, LibrarySummary } from "@t3tools/contracts";
import { PlusIcon, XIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { libraryHoldsLine } from "../projects/projects.logic";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Separator } from "../ui/separator";

export type LibraryChoice =
  | { readonly _tag: "library"; readonly id: LibraryId }
  | { readonly _tag: "none" }
  | { readonly _tag: "new" };

const NONE = "none";
const NEW = "new";

const valueOf = (choice: LibraryChoice) =>
  choice._tag === "library" ? `library:${choice.id}` : choice._tag;

/** A library's colour square; libraries without a colour show a neutral one. */
export function LibrarySwatch(props: {
  readonly library: Pick<LibrarySummary, "colour">;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-3.5 shrink-0 rounded-sm",
        props.library.colour === undefined && "bg-muted-foreground/40",
        props.className,
      )}
      // The library's own colour, picked by the editor: data, not a brand value.
      style={
        props.library.colour === undefined ? undefined : { backgroundColor: props.library.colour }
      }
    />
  );
}

export function LibraryPicker(props: {
  readonly id?: string;
  readonly libraries: ReadonlyArray<LibrarySummary>;
  readonly value: LibraryChoice;
  readonly onChange: (choice: LibraryChoice) => void;
  readonly disabled?: boolean;
}) {
  const value = props.value;
  const chosen =
    value._tag === "library"
      ? props.libraries.find((library) => library.id === value.id)
      : undefined;
  return (
    <Select
      value={valueOf(props.value)}
      disabled={props.disabled ?? false}
      onValueChange={(value) => {
        if (value === null) return;
        if (value === NONE) props.onChange({ _tag: "none" });
        else if (value === NEW) props.onChange({ _tag: "new" });
        else props.onChange({ _tag: "library", id: value.slice("library:".length) as LibraryId });
      }}
    >
      <SelectTrigger id={props.id} aria-label="Library">
        <SelectValue>
          {chosen !== undefined ? (
            <span className="flex min-w-0 items-center gap-2">
              <LibrarySwatch library={chosen} />
              <span className="truncate">{chosen.name}</span>
            </span>
          ) : props.value._tag === "new" ? (
            "New library"
          ) : (
            "No library"
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {props.libraries.map((library) => (
          <SelectItem key={library.id} value={`library:${library.id}`}>
            <span className="flex min-w-0 items-center gap-2.5 py-0.5">
              <LibrarySwatch library={library} className="size-5" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{library.name}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {libraryHoldsLine(library)}
                </span>
              </span>
            </span>
          </SelectItem>
        ))}
        {props.libraries.length > 0 ? <Separator className="my-1" /> : null}
        <SelectItem value={NEW}>
          <span className="flex items-center gap-2">
            <PlusIcon aria-hidden />
            New library…
          </span>
        </SelectItem>
        <SelectItem value={NONE}>
          <span className="flex items-center gap-2">
            <XIcon aria-hidden />
            No library
          </span>
        </SelectItem>
      </SelectPopup>
    </Select>
  );
}
