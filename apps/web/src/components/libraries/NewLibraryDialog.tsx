// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Libraries page's dialogs (S7V-151): a new library (name and colour), rename, change colour,
// rename an item, and the confirmations for deleting a library or removing an item.
import { PROJECT_COLOUR_COUNT } from "@t3tools/shared/projectColour";
import { CheckIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

/**
 * The library colours on offer: the theme's project colours (`--project-1` …), read as hex when
 * the dialog opens, so a library and a project can share a colour. A slot the theme leaves unset
 * is skipped.
 */
function libraryColourChoices(): ReadonlyArray<string> {
  if (typeof document === "undefined") return [];
  const style = getComputedStyle(document.documentElement);
  const choices: string[] = [];
  for (let slot = 1; slot <= PROJECT_COLOUR_COUNT; slot++) {
    const value = style.getPropertyValue(`--project-${slot}`).trim().toUpperCase();
    if (/^#[0-9A-F]{6}$/u.test(value) && !choices.includes(value)) choices.push(value);
  }
  return choices;
}

function ColourChoices(props: {
  readonly choices: ReadonlyArray<string>;
  /** The library's own colour when the theme doesn't offer it; listed first as "Current colour". */
  readonly current: string | null;
  readonly value: string | null;
  readonly onChange: (colour: string) => void;
  readonly labelledBy: string;
}) {
  return (
    <div role="radiogroup" aria-labelledby={props.labelledBy} className="flex flex-wrap gap-2">
      {props.choices.map((colour, index) => {
        const chosen = props.value === colour;
        return (
          <button
            key={colour}
            type="button"
            role="radio"
            aria-checked={chosen}
            aria-label={
              colour === props.current
                ? "Current colour"
                : `Colour ${props.current === null ? index + 1 : index}`
            }
            data-colour={colour}
            // One Tab stop: the chosen colour, or the first when none is chosen.
            tabIndex={chosen || (props.value === null && index === 0) ? 0 : -1}
            onClick={() => props.onChange(colour)}
            onKeyDown={(event) => {
              const step =
                event.key === "ArrowRight" || event.key === "ArrowDown"
                  ? 1
                  : event.key === "ArrowLeft" || event.key === "ArrowUp"
                    ? -1
                    : 0;
              if (step === 0) return;
              event.preventDefault();
              const next = props.choices.at((index + step) % props.choices.length)!;
              props.onChange(next);
              const sibling = event.currentTarget.parentElement?.querySelector<HTMLElement>(
                `[data-colour="${next}"]`,
              );
              sibling?.focus();
            }}
            className="flex size-8 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            style={{ backgroundColor: colour }}
          >
            {/* The choice is the tick and an outline; the focus ring stays the ring (rule 14). */}
            {chosen && (
              <span className="flex size-5 items-center justify-center rounded-full bg-background text-foreground shadow-sm">
                <CheckIcon aria-hidden className="size-3.5" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export type LibraryDialogMode =
  | { readonly kind: "new"; readonly suggestedColour: string | null }
  | { readonly kind: "rename"; readonly name: string }
  | { readonly kind: "colour"; readonly name: string; readonly colour: string | null };

/** New library, Rename or Change colour. `onSubmit` resolves true when the change is saved. */
export function LibraryDialog(props: {
  readonly mode: LibraryDialogMode | null;
  readonly onSubmit: (value: { name: string; colour: string | null }) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={props.mode !== null} onOpenChange={(open) => !open && props.onClose()}>
      {props.mode !== null && (
        <LibraryDialogBody mode={props.mode} onSubmit={props.onSubmit} onClose={props.onClose} />
      )}
    </Dialog>
  );
}

function LibraryDialogBody(props: {
  readonly mode: LibraryDialogMode;
  readonly onSubmit: (value: { name: string; colour: string | null }) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const { mode } = props;
  const id = useId();
  const [{ choices, current }] = useState(() => {
    const offered = libraryColourChoices();
    const own = mode.kind === "colour" ? (mode.colour?.toUpperCase() ?? null) : null;
    return own === null || offered.includes(own)
      ? { choices: offered, current: null }
      : { choices: [own, ...offered], current: own };
  });
  const [name, setName] = useState(mode.kind === "new" ? "" : mode.name);
  const [colour, setColour] = useState<string | null>(
    mode.kind === "new"
      ? (mode.suggestedColour ?? choices[0] ?? null)
      : mode.kind === "colour"
        ? (mode.colour?.toUpperCase() ?? null)
        : null,
  );
  const [saving, setSaving] = useState(false);
  const asksName = mode.kind !== "colour";
  const asksColour = mode.kind !== "rename" && choices.length > 0;
  const trimmed = name.trim();
  const canSave = !saving && (!asksName || trimmed.length > 0);
  const title =
    mode.kind === "new"
      ? "New library"
      : mode.kind === "rename"
        ? `Rename ${mode.name}`
        : `Change ${mode.name}'s colour`;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    const saved = await props.onSubmit({ name: trimmed, colour });
    setSaving(false);
    if (saved) props.onClose();
  };
  return (
    <DialogPopup>
      <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {mode.kind === "new" && (
            <DialogDescription>
              One library per brand or client: its logos, colours, fonts, templates and music.
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {asksName && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-name`}>Name</Label>
                <Input
                  id={`${id}-name`}
                  autoFocus
                  maxLength={80}
                  placeholder="Client or brand name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            )}
            {asksColour && (
              <div className="flex flex-col gap-2">
                <span id={`${id}-colour`} className="text-sm font-medium">
                  Colour
                </span>
                <ColourChoices
                  choices={choices}
                  current={current}
                  value={colour}
                  onChange={setColour}
                  labelledBy={`${id}-colour`}
                />
              </div>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            {mode.kind === "new" ? "Create library" : "Save"}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

/** Renames an item as the library shows it; its file keeps its own name. */
export function RenameItemDialog(props: {
  readonly name: string | null;
  readonly onSubmit: (name: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={props.name !== null} onOpenChange={(open) => !open && props.onClose()}>
      {props.name !== null && (
        <RenameItemBody name={props.name} onSubmit={props.onSubmit} onClose={props.onClose} />
      )}
    </Dialog>
  );
}

function RenameItemBody(props: {
  readonly name: string;
  readonly onSubmit: (name: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(props.name);
  const [saving, setSaving] = useState(false);
  const trimmed = name.trim();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || trimmed.length === 0) return;
    setSaving(true);
    const saved = await props.onSubmit(trimmed);
    setSaving(false);
    if (saved) props.onClose();
  };
  return (
    <DialogPopup>
      <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>Rename {props.name}</DialogTitle>
          <DialogDescription>The file on your Mac keeps its name.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              autoFocus
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={saving || trimmed.length === 0}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

export interface ConfirmRequest {
  readonly title: string;
  readonly description: string;
  /** Names listed under the description, such as the projects that use a library. */
  readonly list?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly confirmLabel: string;
  readonly onConfirm: () => Promise<void>;
}

/** Asks before a delete or remove; the confirming button names the action. */
export function ConfirmDialog(props: {
  readonly request: ConfirmRequest | null;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const request = props.request;
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && props.onClose()}>
      {request !== null && (
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
            <DialogDescription>{request.description}</DialogDescription>
          </DialogHeader>
          {request.list !== undefined && request.list.length > 0 && (
            <DialogPanel>
              <ul className="list-disc space-y-1 ps-5 text-sm">
                {request.list.map((entry) => (
                  <li key={entry.id}>{entry.name}</li>
                ))}
              </ul>
            </DialogPanel>
          )}
          <DialogFooter variant="bare">
            <Button variant="outline" size="sm" onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void request.onConfirm().finally(() => {
                  setBusy(false);
                  props.onClose();
                });
              }}
            >
              {request.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogPopup>
      )}
    </Dialog>
  );
}
