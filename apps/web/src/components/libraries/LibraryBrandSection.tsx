// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A library's Brand (S7V-151): logos, colour swatches (click copies the hex, + adds one) and font
// families with their weights. An empty brand says what to drop.
import type { Library, LibraryItem } from "@t3tools/contracts";
import {
  EllipsisIcon,
  FolderOpenIcon,
  ImageIcon,
  PlusIcon,
  Trash2Icon,
  TypeIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useId, useState } from "react";

import { IconAction } from "../editor/IconAction";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type LibraryItemActions, LibraryItemMenu, MissingMark } from "./LibraryAudioRow";
import { useLibraryItemUrl } from "./libraryItemUrl";
import { fontFamilies, parseHex, weightNames } from "./libraryModel";
import { useRovingFocus } from "./rovingFocus";

export interface BrandColourActions {
  readonly onCopyColour: (hex: string) => void;
  readonly onAddColour: (hex: string) => Promise<boolean>;
  readonly onRemoveColour: (hex: string) => void;
}

function LogoTile(props: {
  readonly library: Library;
  readonly item: LibraryItem;
  readonly canFind: boolean;
  readonly actions: LibraryItemActions;
}) {
  const { item } = props;
  const src = useLibraryItemUrl(props.library.id, item, item.state === "ok");
  return (
    <div
      role="listitem"
      data-item-id={item.id}
      data-state={item.state}
      className="flex w-36 flex-col gap-1.5 rounded-lg border bg-card p-2"
    >
      <div className="flex h-20 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {src !== null ? (
          <img src={src} alt={item.name} className="max-h-full max-w-full object-contain" />
        ) : (
          <ImageIcon aria-hidden />
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={<span className="min-w-0 flex-1 truncate text-xs">{item.name}</span>}
          />
          <TooltipPopup>{item.name}</TooltipPopup>
        </Tooltip>
        <LibraryItemMenu item={item} canShowInFinder={props.canFind} actions={props.actions} />
      </div>
      {item.state === "missing" && (
        <div className="flex flex-wrap items-center gap-1">
          <MissingMark item={item} canFind={props.canFind} onFind={props.actions.onFind} />
        </div>
      )}
    </div>
  );
}

/** A font family's files: each can be shown in Finder or removed (a family has one per weight). */
function FontFamilyMenu(props: {
  readonly family: string;
  readonly items: ReadonlyArray<LibraryItem>;
  readonly canShowInFinder: boolean;
  readonly actions: LibraryItemActions;
}) {
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button size="icon-sm" variant="ghost" aria-label={`More for ${props.family}`} />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
          }
        />
        <TooltipPopup>More for {props.family}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end">
        {props.items.map((item) => (
          <MenuGroup key={item.id}>
            <MenuGroupLabel>{item.name}</MenuGroupLabel>
            {props.canShowInFinder && (
              <MenuItem onClick={() => props.actions.onShowInFinder(item)}>
                <FolderOpenIcon aria-hidden />
                Show in Finder
              </MenuItem>
            )}
            <MenuItem variant="destructive" onClick={() => props.actions.onRemove(item)}>
              <Trash2Icon aria-hidden />
              Remove from library
            </MenuItem>
          </MenuGroup>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function AddColour(props: { readonly onAdd: (hex: string) => Promise<boolean> }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const hex = parseHex(text);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (hex === null) return;
    if (await props.onAdd(hex)) {
      setText("");
      setOpen(false);
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button size="icon" variant="outline" aria-label="Add a brand colour">
                  <PlusIcon aria-hidden />
                </Button>
              }
            />
          }
        />
        <TooltipPopup>Add a brand colour</TooltipPopup>
      </Tooltip>
      <PopoverPopup align="start">
        <form className="flex w-56 flex-col gap-2" onSubmit={(event) => void submit(event)}>
          <label htmlFor={`${id}-hex`} className="text-sm font-medium">
            Colour code
          </label>
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-8 shrink-0 rounded-md border"
              style={hex === null ? undefined : { backgroundColor: hex }}
            />
            <Input
              id={`${id}-hex`}
              autoFocus
              placeholder="#1A2B3C"
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-invalid={text.trim() !== "" && hex === null}
            />
          </div>
          <Button type="submit" size="sm" disabled={hex === null}>
            Add colour
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Keeps keyboard focus in the swatches when one goes: on the next colour, else the previous one,
 * else "+" (rule 13). Does nothing when focus is elsewhere.
 */
function focusAfterRemoving(colour: string) {
  const item = document.activeElement?.closest<HTMLElement>("[data-brand-colour]");
  if (item === null || item === undefined || item.dataset.brandColour !== colour) return;
  const sibling = [item.nextElementSibling, item.previousElementSibling].find(
    (element) => element?.matches("[data-brand-colour]") === true,
  );
  const target =
    sibling?.querySelector<HTMLElement>("button") ??
    item.parentElement?.querySelector<HTMLElement>('[aria-label="Add a brand colour"]');
  target?.focus();
}

export function LibraryBrandSection(props: {
  readonly library: Library;
  readonly logos: ReadonlyArray<LibraryItem>;
  /** The font files to show: all of them, or a search's matches. */
  readonly fonts: ReadonlyArray<LibraryItem>;
  /** Shows colours and the empty sentence; false while searching, which lists only matches. */
  readonly showAll: boolean;
  readonly canFind: boolean;
  readonly itemActions: LibraryItemActions;
  readonly colourActions: BrandColourActions;
}) {
  const { library } = props;
  const families = fontFamilies(library, new Set(props.fonts.map((item) => item.file)));
  const colours = props.showAll ? library.brand.colours : [];
  const fontItems = library.items.filter((item) => item.kind === "font");
  const missingFonts = props.fonts.filter((item) => item.state === "missing");
  const { ref: logoRef, ...logoKeys } = useRovingFocus<HTMLDivElement>("flow");
  const { ref: colourRef, ...colourKeys } = useRovingFocus<HTMLDivElement>("flow");
  const { ref: fontRef, ...fontKeys } = useRovingFocus<HTMLUListElement>("flow");
  const { ref: missingRef, ...missingKeys } = useRovingFocus<HTMLDivElement>("rows");
  const empty = props.logos.length === 0 && colours.length === 0 && families.length === 0;
  return (
    <div className="flex flex-col gap-4">
      {empty && props.showAll && (
        <p className="text-sm text-muted-foreground">Drop a logo, colours or fonts.</p>
      )}
      {props.logos.length > 0 && (
        <div
          role="list"
          aria-label="Logos"
          className="flex flex-wrap gap-3"
          ref={logoRef}
          {...logoKeys}
        >
          {props.logos.map((item) => (
            <LogoTile
              key={item.id}
              library={library}
              item={item}
              canFind={props.canFind}
              actions={props.itemActions}
            />
          ))}
        </div>
      )}
      {props.showAll && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Colours</h3>
          <div
            role="list"
            aria-label="Brand colours"
            className="flex flex-wrap items-center gap-2"
            ref={colourRef}
            {...colourKeys}
          >
            {colours.map((colour) => (
              <div
                role="listitem"
                key={colour}
                data-brand-colour={colour}
                className="group flex items-center gap-1"
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={`Copy ${colour}`}
                        onClick={() => props.colourActions.onCopyColour(colour)}
                        className="flex h-8 items-center gap-2 rounded-md border bg-card pe-2 text-xs tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <span
                          aria-hidden
                          className="size-8 rounded-s-md border-e"
                          style={{ backgroundColor: colour }}
                        />
                        {colour}
                      </button>
                    }
                  />
                  <TooltipPopup>Copy {colour}</TooltipPopup>
                </Tooltip>
                <IconAction
                  label={`Remove ${colour}`}
                  onClick={() => {
                    focusAfterRemoving(colour);
                    props.colourActions.onRemoveColour(colour);
                  }}
                >
                  <XIcon aria-hidden />
                </IconAction>
              </div>
            ))}
            <AddColour onAdd={props.colourActions.onAddColour} />
          </div>
        </div>
      )}
      {families.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">Fonts</h3>
          <ul aria-label="Fonts" className="flex flex-wrap gap-2" ref={fontRef} {...fontKeys}>
            {families.map((family) => (
              <li
                key={family.family}
                className="flex h-8 items-center gap-2 rounded-md border bg-card ps-2 pe-1 text-sm"
              >
                <TypeIcon aria-hidden className="size-4 text-muted-foreground" />
                <span className="font-medium">{family.family}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {weightNames(family.weights)}
                </span>
                <FontFamilyMenu
                  family={family.family}
                  items={fontItems.filter(
                    (item) =>
                      item.state === "ok" &&
                      library.brand.fonts.some(
                        (font) => font.family === family.family && font.file === item.file,
                      ),
                  )}
                  canShowInFinder={props.canFind}
                  actions={props.itemActions}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {missingFonts.length > 0 && (
        <div
          role="list"
          aria-label="Missing fonts"
          className="flex flex-col gap-1"
          ref={missingRef}
          {...missingKeys}
        >
          {missingFonts.map((item) => (
            <div
              role="listitem"
              key={item.id}
              data-item-id={item.id}
              className="flex items-center gap-2 text-sm"
            >
              <TypeIcon aria-hidden className="size-4 text-muted-foreground" />
              <span className="min-w-0 truncate">{item.name}</span>
              <MissingMark item={item} canFind={props.canFind} onFind={props.itemActions.onFind} />
              <LibraryItemMenu
                item={item}
                canShowInFinder={props.canFind}
                actions={props.itemActions}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
