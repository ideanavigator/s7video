// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A library's items as rows (S7V-151): music and sounds play here, templates show their "Ae" mark.
// Each row has the item's menu (Rename, Remove from library, Show in Finder); a missing file shows
// "Missing" with Find it…. No waveform: library audio has no waveform cache (Check 2).
import type { LibraryId, LibraryItem } from "@t3tools/contracts";
import {
  EllipsisIcon,
  FolderOpenIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { IconAction } from "../editor/IconAction";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useLibraryItemUrl } from "./libraryItemUrl";
import { formatLength, formatSize } from "./libraryModel";

export interface LibraryItemActions {
  readonly onRename: (item: LibraryItem) => void;
  readonly onRemove: (item: LibraryItem) => void;
  readonly onShowInFinder: (item: LibraryItem) => void;
  readonly onFind: (item: LibraryItem) => void;
}

export function LibraryItemMenu(props: {
  readonly item: LibraryItem;
  /** False in a web browser, which has no Finder to show the file in. */
  readonly canShowInFinder: boolean;
  readonly actions: LibraryItemActions;
}) {
  const { item, actions } = props;
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button size="icon-sm" variant="ghost" aria-label={`More for ${item.name}`} />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
          }
        />
        <TooltipPopup>More for {item.name}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end">
        <MenuItem onClick={() => actions.onRename(item)}>
          <PencilIcon aria-hidden />
          Rename
        </MenuItem>
        {item.state === "ok" && props.canShowInFinder && (
          <MenuItem onClick={() => actions.onShowInFinder(item)}>
            <FolderOpenIcon aria-hidden />
            Show in Finder
          </MenuItem>
        )}
        <MenuItem variant="destructive" onClick={() => actions.onRemove(item)}>
          <Trash2Icon aria-hidden />
          Remove from library
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

export function MissingMark(props: {
  readonly item: LibraryItem;
  readonly canFind: boolean;
  readonly onFind: (item: LibraryItem) => void;
}) {
  if (props.item.state !== "missing") return null;
  return (
    <>
      <Badge variant="warning" size="sm">
        <TriangleAlertIcon aria-hidden />
        Missing
      </Badge>
      {props.canFind && (
        <Button size="xs" variant="outline" onClick={() => props.onFind(props.item)}>
          Find it…
        </Button>
      )}
    </>
  );
}

const ROW_CLASS =
  "flex min-h-12 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent/60 focus-within:bg-accent/60";

interface AudioRowProps {
  readonly libraryId: LibraryId;
  readonly item: LibraryItem;
  /** Whether this row is the one playing; the page lets only one play at a time. */
  readonly playing: boolean;
  readonly onToggle: (item: LibraryItem) => void;
  readonly onEnded: (item: LibraryItem) => void;
  readonly canFind: boolean;
  readonly actions: LibraryItemActions;
}

export function LibraryAudioRow(props: AudioRowProps) {
  const { item, onEnded } = props;
  const src = useLibraryItemUrl(props.libraryId, item, item.state === "ok");
  const audio = useRef<HTMLAudioElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays or pauses the <audio> element (outside React) as the page's one playing row changes
  useEffect(() => {
    const element = audio.current;
    if (element === null) return;
    if (props.playing) {
      element.play().catch(() => onEnded(item));
    } else if (!element.paused) {
      element.pause();
    }
  }, [props.playing, item, onEnded]);
  const kind = item.kind === "music" ? "Music" : "Sound effect";
  const length = item.meta.durationMs === undefined ? null : formatLength(item.meta.durationMs);
  const playable = item.state === "ok" && src !== null;
  return (
    <div role="listitem" className={ROW_CLASS} data-item-id={item.id} data-state={item.state}>
      <IconAction
        label={props.playing ? `Pause ${item.name}` : `Play ${item.name}`}
        pressed={props.playing}
        disabled={!playable}
        onClick={() => props.onToggle(item)}
      >
        {props.playing ? <PauseIcon aria-hidden /> : <PlayIcon aria-hidden />}
      </IconAction>
      {src !== null && (
        <audio
          ref={audio}
          src={src}
          preload="none"
          data-testid={`audio-${item.id}`}
          onEnded={() => onEnded(item)}
          onPause={() => props.playing && onEnded(item)}
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.name}</div>
        <div className="truncate text-xs text-muted-foreground tabular-nums">
          {[kind, length].filter(Boolean).join(" · ")}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <MissingMark item={item} canFind={props.canFind} onFind={props.actions.onFind} />
        <LibraryItemMenu item={item} canShowInFinder={props.canFind} actions={props.actions} />
      </div>
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** "12 MB · added 18 Dec": what a template row says until S7V-134 reads what can change. */
function templateDetails(item: LibraryItem): string {
  const added = new Date(item.addedAt);
  return Number.isNaN(added.getTime())
    ? formatSize(item.meta.bytes)
    : `${formatSize(item.meta.bytes)} · added ${dateFormat.format(added)}`;
}

export function LibraryTemplateRow(props: {
  readonly item: LibraryItem;
  readonly canFind: boolean;
  readonly actions: LibraryItemActions;
}) {
  const { item } = props;
  return (
    <div role="listitem" className={ROW_CLASS} data-item-id={item.id} data-state={item.state}>
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              aria-label="After Effects template"
              className="flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted text-xs font-semibold"
            >
              Ae
            </span>
          }
        />
        <TooltipPopup>After Effects template</TooltipPopup>
      </Tooltip>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.name}</div>
        <div className="truncate text-xs text-muted-foreground tabular-nums">
          {templateDetails(item)}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <MissingMark item={item} canFind={props.canFind} onFind={props.actions.onFind} />
        <LibraryItemMenu item={item} canShowInFinder={props.canFind} actions={props.actions} />
      </div>
    </div>
  );
}
