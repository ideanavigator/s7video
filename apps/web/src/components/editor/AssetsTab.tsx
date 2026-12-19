// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor panel's Media tab (S7V-025; "Assets" until S7V-076): the project's clips and sounds with length, size and
 * thumbnail, import by drop, and the missing/relink and preparing-preview states. S7V-029 mounts it
 * in the Editor panel; nothing here knows about the panel. "Add media" is the panel's, in its tab
 * bar (S7V-122), so the list has the tab's whole room.
 */
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import type {
  MediaAsset,
  MediaImporting,
  MediaImportMode,
  MediaLibrarySnapshot,
  ScopedProjectRef,
} from "@t3tools/contracts";
import {
  AudioLinesIcon,
  CopyIcon,
  FilmIcon,
  LinkIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { create } from "zustand";

import { useAssetUrlState } from "../../assets/assetUrls";
import { requestConfirmDialog } from "../../confirmDialog";
import { mediaEnvironment, type MediaLibraryState, useMediaLibrary } from "../../state/media";
import { observeResize } from "../../lib/observeResize";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { emptyMediaHint } from "./addMediaHint";
import { TabMessage } from "./TabMessage";
import { MediaProgressBar } from "./MediaProgressBar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatBytes, ImportDialog, type ImportRequest } from "./ImportDialog";
import { explanationOf } from "./mediaErrorExplanation";
import { mediaFileName, useMediaImportByPath } from "./mediaImportByPath";
import { formatMediaLength, spokenMediaLength } from "./mediaTimecode";

const ROW_HEIGHT = 60;

export interface AssetsListProps {
  readonly state: MediaLibraryState;
  /** The row's picture; the container fetches a thumbnail URL, tests pass a stand-in. */
  readonly renderThumbnail: (item: MediaAsset) => ReactNode;
  /** False in a browser without the desktop app: files can then be neither picked nor dropped. */
  readonly canAddFiles: boolean;
  readonly onDropFiles: (files: ReadonlyArray<File>) => void;
  readonly onOpen: (item: MediaAsset) => void;
  readonly onRelink: (item: MediaAsset) => void;
  readonly onRemove: (item: MediaAsset) => void;
  /** Files the engine was too busy to add, twice (S7V-106), each with Try again. */
  readonly couldNotAdd?: ReadonlyArray<CouldNotAdd>;
  readonly onTryAgain?: (entry: CouldNotAdd) => void;
  readonly onDismissCouldNotAdd?: (entry: CouldNotAdd) => void;
  /**
   * A row to scroll into view and focus, such as a clip Search opened (S7V-152). A new object
   * asks again for the same row.
   */
  readonly reveal?: { readonly mediaId: string } | null;
  /** Called once the `reveal` row has focus, or when the list stops trying. */
  readonly onRevealed?: (() => void) | undefined;
}

/** A file that failed to add only because the engine was busy, kept so it can be tried again. */
export interface CouldNotAdd {
  readonly sourcePath: string;
  readonly label: string;
  readonly mode: MediaImportMode;
}

const NONE: ReadonlyArray<CouldNotAdd> = [];

/** Per project, shared by the Editor's Add media and the Media tab; gone on reload. */
const useCouldNotAddStore = create<{
  readonly byProject: Readonly<Record<string, ReadonlyArray<CouldNotAdd>>>;
}>(() => ({ byProject: {} }));

const setCouldNotAdd = (
  projectKey: string,
  change: (entries: ReadonlyArray<CouldNotAdd>) => ReadonlyArray<CouldNotAdd>,
) =>
  useCouldNotAddStore.setState((state) => ({
    byProject: { ...state.byProject, [projectKey]: change(state.byProject[projectKey] ?? NONE) },
  }));

const lengthOf = (item: MediaAsset, snapshot: MediaLibrarySnapshot) =>
  item.durationFrames === undefined
    ? null
    : {
        text: formatMediaLength(item.durationFrames, item.fps ?? snapshot.fps),
        spoken: spokenMediaLength(item.durationFrames, item.fps ?? snapshot.fps),
      };

/** Where a clip's file lives, said on the row's icon (S7V-104; a "Copy" badge read as a button). */
const storageWords = (item: MediaAsset) =>
  item.storage === "copy" ? "Copied into this project" : "Uses the original file";

const stateWords = (item: MediaAsset) =>
  item.state === "missing"
    ? "missing"
    : item.proxy.status === "preparing"
      ? "preparing preview"
      : item.proxy.status === "failed"
        ? "preview failed"
        : "ready";

function AssetRow(props: {
  readonly item: MediaAsset;
  readonly snapshot: MediaLibrarySnapshot;
  readonly thumbnail: ReactNode;
  readonly onOpen: () => void;
  readonly onRelink: () => void;
  readonly onRemove: () => void;
}) {
  const { item } = props;
  const length = lengthOf(item, props.snapshot);
  const resolution =
    item.width !== undefined && item.height !== undefined ? `${item.width}×${item.height}` : null;
  const details = [length?.text, resolution, formatBytes(item.sizeBytes)].filter(Boolean);
  const missing = item.state === "missing";
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter") {
      event.preventDefault();
      props.onOpen();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      props.onRemove();
    }
  };
  return (
    <div
      role="listitem"
      tabIndex={0}
      aria-label={[
        item.label,
        length && `length ${length.spoken}`,
        storageWords(item).toLowerCase(),
        stateWords(item),
      ]
        .filter(Boolean)
        .join(", ")}
      data-state={item.state}
      data-media-id={item.id}
      className="flex h-[60px] items-center gap-3 rounded-md px-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onDoubleClick={props.onOpen}
      onKeyDown={onKeyDown}
    >
      <div className="flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-muted text-muted-foreground">
        {props.thumbnail}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.label}</div>
        <div className="truncate text-xs text-muted-foreground tabular-nums">
          {details.join(" · ")}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {item.proxy.status === "preparing" && (
          <Badge variant="info" size="sm">
            Preparing preview
            {item.proxy.progress !== undefined && ` ${Math.round(item.proxy.progress * 100)}%`}
          </Badge>
        )}
        {item.proxy.status === "failed" && (
          <Badge variant="warning" size="sm">
            Preview failed
          </Badge>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                data-storage={item.storage}
                className="flex size-7 items-center justify-center text-muted-foreground"
              />
            }
          >
            {item.storage === "copy" ? (
              <CopyIcon aria-hidden className="size-3.5" />
            ) : (
              <LinkIcon aria-hidden className="size-3.5" />
            )}
          </TooltipTrigger>
          <TooltipPopup side="top">{storageWords(item)}</TooltipPopup>
        </Tooltip>
        {missing && (
          <>
            <Badge variant="warning" size="sm">
              <TriangleAlertIcon aria-hidden />
              Missing
            </Badge>
            <Button size="xs" variant="outline" onClick={props.onRelink}>
              Relink
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

type ListRow =
  | { readonly _tag: "importing"; readonly entry: MediaImporting }
  | { readonly _tag: "couldNotAdd"; readonly entry: CouldNotAdd }
  | { readonly _tag: "asset"; readonly item: MediaAsset };

function ImportingRow({ entry }: { readonly entry: MediaImporting }) {
  const percent = Math.round(entry.progress * 100);
  return (
    <div
      role="listitem"
      aria-busy
      className="flex h-[60px] items-center gap-3 px-2 text-sm text-muted-foreground"
    >
      <Spinner aria-hidden />
      <span className="min-w-0 flex-1 truncate">Adding {entry.label}</span>
      <MediaProgressBar label={`Adding ${entry.label}`} percent={percent} />
      <span className="tabular-nums">{percent}%</span>
    </div>
  );
}

function CouldNotAddRow(props: {
  readonly entry: CouldNotAdd;
  readonly onTryAgain: () => void;
  readonly onDismiss: () => void;
}) {
  const { label } = props.entry;
  return (
    <div role="listitem" className="flex h-[60px] items-center gap-3 px-2 text-sm">
      <TriangleAlertIcon aria-hidden className="size-4 shrink-0 text-warning" />
      <span role="status" className="flex min-w-0 flex-1">
        <span className="shrink-0">Couldn&rsquo;t add&nbsp;</span>
        <span className="truncate">{label}</span>
        <span className="shrink-0">&nbsp;just now.</span>
      </span>
      <IconAction label={`Try adding ${label} again`} onClick={props.onTryAgain}>
        <RotateCwIcon aria-hidden />
      </IconAction>
      <IconAction label={`Dismiss ${label}`} onClick={props.onDismiss}>
        <XIcon aria-hidden />
      </IconAction>
    </div>
  );
}

export function AssetsList(props: AssetsListProps) {
  const [dragging, setDragging] = useState(false);
  const listRef = useRef<LegendListRef | null>(null);
  const listElement = useRef<HTMLDivElement | null>(null);
  // The list's index of the row: clips being added (S7V-105) and ones that could not be added
  // (S7V-106) come first.
  const revealItem =
    props.reveal == null || props.state._tag !== "ready"
      ? -1
      : props.state.snapshot.items.findIndex((item) => item.id === props.reveal?.mediaId);
  const revealIndex =
    revealItem < 0 || props.state._tag !== "ready"
      ? -1
      : props.state.snapshot.importing.length + (props.couldNotAdd ?? NONE).length + revealItem;
  const revealed = useEffectEvent(() => props.onRevealed?.());
  const revealedRequest = useRef<AssetsListProps["reveal"]>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the virtual list and moves DOM focus (outside React) to the row asked for
  useEffect(() => {
    const reveal = props.reveal;
    const list = listElement.current;
    if (reveal == null || revealIndex < 0 || list === null) return;
    if (revealedRequest.current === reveal) return;
    // The row may not be drawn yet, or drawn but outside the list's room: the panel can still be
    // opening, and a virtual list draws a few rows past its edges. Only a row inside the list's
    // box counts. Try again as the list changes, scrolls or gets room, for up to two seconds, and
    // stop if the user does something else first.
    const selector = `[data-media-id="${CSS.escape(reveal.mediaId)}"]`;
    let frame = 0;
    const attempt = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const row = list.querySelector<HTMLElement>(selector);
        if (row === null || row.getClientRects().length === 0) {
          void Promise.resolve(
            listRef.current?.scrollIndexIntoView({ index: revealIndex, animated: false }),
          ).catch(() => undefined);
          return;
        }
        const room = list.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        if (room.height === 0) return;
        if (box.top < room.top - 0.5 || box.bottom > room.bottom + 0.5) {
          row.scrollIntoView({ block: "nearest" });
          return;
        }
        row.focus({ preventScroll: true });
        if (document.activeElement !== row) return;
        revealedRequest.current = reveal;
        stop();
        revealed();
      });
    };
    const mutations = new MutationObserver(attempt);
    // Given up (the user went on, or no row came): done with this request all the same, so a
    // later change to the list does not scroll to it and take focus. An unmount only stops,
    // leaving the request to the Editor that replaces this one.
    const giveUp = () => {
      revealedRequest.current = reveal;
      stop();
      revealed();
    };
    const deadline = window.setTimeout(giveUp, 2000);
    const stop = () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      stopResizes();
      clearTimeout(deadline);
      list.removeEventListener("scroll", attempt, true);
      document.removeEventListener("keydown", giveUp, true);
      document.removeEventListener("pointerdown", giveUp, true);
    };
    // Rows move by their style as the list measures them.
    mutations.observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });
    const stopResizes = observeResize(list, attempt);
    list.addEventListener("scroll", attempt, true);
    document.addEventListener("keydown", giveUp, true);
    document.addEventListener("pointerdown", giveUp, true);
    attempt();
    return stop;
  }, [props.reveal, revealIndex]);
  const acceptsDrop = (event: DragEvent<HTMLDivElement>) =>
    props.canAddFiles && event.dataTransfer.types.includes("Files");
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    props.onDropFiles([...event.dataTransfer.files]);
  };
  const couldNotAdd = props.couldNotAdd ?? NONE;
  const isEmpty =
    props.state._tag === "ready" &&
    props.state.snapshot.items.length === 0 &&
    props.state.snapshot.importing.length === 0 &&
    couldNotAdd.length === 0;

  const body = (() => {
    if (props.state._tag === "loading") {
      return (
        <div className="flex flex-1 items-center justify-center" role="status">
          <Spinner aria-label="Loading media" />
        </div>
      );
    }
    if (props.state._tag === "unavailable") {
      return (
        <TabMessage
          icon={<TriangleAlertIcon />}
          title="Media isn't available."
          description="This project has no video edit, or its server is offline."
        />
      );
    }
    const { snapshot } = props.state;
    if (isEmpty) {
      return (
        <TabMessage
          icon={<FilmIcon />}
          title="No clips yet."
          description={emptyMediaHint(props.canAddFiles)}
        />
      );
    }
    // Clips being added are rows of the same list: a row above it would leave the list no
    // height in a one-row tab room, and the list does not lay out again once it has room.
    const rows: ReadonlyArray<ListRow> = [
      ...snapshot.importing.map((entry) => ({ _tag: "importing" as const, entry })),
      ...couldNotAdd.map((entry) => ({ _tag: "couldNotAdd" as const, entry })),
      ...snapshot.items.map((item) => ({ _tag: "asset" as const, item })),
    ];
    return (
      <div
        ref={listElement}
        role="list"
        aria-label="Project media"
        className="flex min-h-0 flex-1 flex-col"
      >
        <LegendList<ListRow>
          ref={listRef}
          data={[...rows]}
          keyExtractor={(row) =>
            row._tag === "importing"
              ? `importing:${row.entry.key}`
              : row._tag === "couldNotAdd"
                ? `couldNotAdd:${row.entry.sourcePath}`
                : row.item.id
          }
          estimatedItemSize={ROW_HEIGHT}
          renderItem={({ item: row }) =>
            row._tag === "importing" ? (
              <ImportingRow entry={row.entry} />
            ) : row._tag === "couldNotAdd" ? (
              <CouldNotAddRow
                entry={row.entry}
                onTryAgain={() => props.onTryAgain?.(row.entry)}
                onDismiss={() => props.onDismissCouldNotAdd?.(row.entry)}
              />
            ) : (
              <AssetRow
                item={row.item}
                snapshot={snapshot}
                thumbnail={props.renderThumbnail(row.item)}
                onOpen={() => props.onOpen(row.item)}
                onRelink={() => props.onRelink(row.item)}
                onRemove={() => props.onRemove(row.item)}
              />
            )
          }
        />
      </div>
    );
  })();

  return (
    // No vertical padding: each 60 px row fills one of the tab room's 62 px rows (S7V-122).
    <div
      className="flex h-full min-h-0 flex-col gap-0.5 px-2 data-[dragging=true]:bg-accent/50"
      data-dragging={dragging}
      onDragOver={onDragOver}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {body}
    </div>
  );
}

function AssetThumbnail(props: {
  readonly projectRef: ScopedProjectRef;
  readonly item: MediaAsset;
}) {
  const { projectRef, item } = props;
  const url = useAssetUrlState(
    item.hasThumbnail ? projectRef.environmentId : null,
    item.hasThumbnail
      ? {
          _tag: "project-media",
          projectId: projectRef.projectId,
          mediaId: item.id,
          variant: "thumbnail",
        }
      : null,
  );
  if (url._tag === "Success") {
    return <img src={url.url} alt="" className="size-full object-cover" draggable={false} />;
  }
  return item.hasVideo ? <FilmIcon aria-hidden /> : <AudioLinesIcon aria-hidden />;
}

/**
 * A dropped file that is plainly not video or audio. An unknown kind still goes to the server,
 * which reads the file itself and refuses it with its own reason.
 */
const isNotMedia = (file: File) => {
  const kind = mediaKindFromPath(file.name);
  if (kind === "video" || kind === "audio") return false;
  return kind === "image" || (file.type !== "" && !/^(?:video|audio)\//u.test(file.type));
};

/** Import, relink and remove for one project; the dialog state lives here. */
export function useAssetsActions(projectRef: ScopedProjectRef) {
  const { environmentId, projectId } = projectRef;
  const byPath = useMediaImportByPath(environmentId);
  const relink = useAtomCommand(mediaEnvironment.relink, { reportFailure: false });
  const readEdit = useAtomCommand(mediaEnvironment.readEdit, { reportFailure: false });
  const applyEdit = useAtomCommand(mediaEnvironment.applyEdit, { reportFailure: false });
  const [request, setRequest] = useState<ImportRequest | null>(null);
  const projectKey = scopedProjectKey(projectRef);
  const couldNotAdd = useCouldNotAddStore((state) => state.byProject[projectKey] ?? NONE);

  const offerImport = async (paths: ReadonlyArray<string>) => {
    if (paths.length === 0) return;
    const planned = await byPath.plan(projectId, paths);
    if (planned._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Couldn't add media",
        description: planned.message,
      });
      return;
    }
    setRequest({ paths, plan: planned.value });
  };

  const runImport = async (sourcePath: string, mode: MediaImportMode) => {
    const result = await byPath.importOne(projectId, sourcePath, mode);
    if (result._tag === "done") return;
    const label = mediaFileName(sourcePath);
    if (result.busy) {
      // A busy engine, not a bad file (S7V-106): Media keeps it with Try again.
      setCouldNotAdd(projectKey, (entries) => [
        ...entries.filter((entry) => entry.sourcePath !== sourcePath),
        { sourcePath, label, mode },
      ]);
      toastManager.add({
        type: "warning",
        title: `Couldn't add ${label} just now.`,
        description: "Try again from Media.",
      });
      return;
    }
    toastManager.add({
      type: "error",
      title: `Couldn't add ${label}`,
      description: result.message,
    });
  };

  const confirmImport = async (mode: MediaImportMode) => {
    const paths = request?.paths ?? [];
    setRequest(null);
    // One file at a time, each failure said as it happens; a failed file does not stop the rest.
    for (const sourcePath of paths) await runImport(sourcePath, mode);
  };

  const forget = (entry: CouldNotAdd) =>
    setCouldNotAdd(projectKey, (entries) =>
      entries.filter((candidate) => candidate.sourcePath !== entry.sourcePath),
    );

  const pickFiles = async (multiple: boolean) =>
    (await window.desktopBridge?.pickMediaFiles({ multiple })) ?? [];

  const relinkItem = async (item: MediaAsset) => {
    const [sourcePath] = await pickFiles(false);
    if (sourcePath === undefined) return;
    const result = await relink({
      environmentId,
      input: { projectId, mediaId: item.id, sourcePath },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Couldn't relink",
        description: explanationOf(result),
      });
    }
  };

  const removeItem = async (item: MediaAsset) => {
    const confirmed =
      (await requestConfirmDialog(
        `Remove "${item.label}" from this project? The original file is not deleted.`,
        { variant: "destructive" },
      )) ?? false;
    if (!confirmed) return;
    const current = await readEdit({ environmentId, input: { projectId } });
    const result =
      current._tag === "Failure"
        ? current
        : await applyEdit({
            environmentId,
            input: {
              projectId,
              baseRevision: current.value.revision,
              origin: "timeline",
              ops: [{ _tag: "removeMedia", mediaId: item.id }],
            },
          });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Couldn't remove",
        description: explanationOf(result),
      });
    }
  };

  return {
    request,
    cancelImport: () => setRequest(null),
    confirmImport,
    addMedia: async () => offerImport(await pickFiles(true)),
    addFiles: (files: ReadonlyArray<File>) => {
      const refused = files.filter(isNotMedia);
      if (refused.length > 0) {
        toastManager.add({
          type: "warning",
          title: "Only video and audio files can be added",
          description: `Not added: ${refused.map((file) => file.name).join(", ")}`,
        });
      }
      const getPath = window.desktopBridge?.getPathForFile;
      const accepted = files.filter((file) => !isNotMedia(file));
      void offerImport(getPath ? accepted.map((file) => getPath(file)).filter(Boolean) : []);
    },
    relinkItem,
    removeItem,
    couldNotAdd,
    tryAgain: async (entry: CouldNotAdd) => {
      forget(entry);
      await runImport(entry.sourcePath, entry.mode);
    },
    dismissCouldNotAdd: forget,
  };
}

export function AssetsTab(props: {
  readonly projectRef: ScopedProjectRef;
  /** Enter on a row: the Editor plays that clip. */
  readonly onOpenMedia?: (mediaId: string) => void;
  readonly reveal?: AssetsListProps["reveal"];
  readonly onRevealed?: AssetsListProps["onRevealed"];
}) {
  const state = useMediaLibrary(props.projectRef);
  const actions = useAssetsActions(props.projectRef);
  return (
    <>
      <AssetsList
        state={state}
        canAddFiles={window.desktopBridge !== undefined}
        renderThumbnail={(item) => <AssetThumbnail projectRef={props.projectRef} item={item} />}
        onDropFiles={actions.addFiles}
        onOpen={(item) => props.onOpenMedia?.(item.id)}
        onRelink={(item) => void actions.relinkItem(item)}
        onRemove={(item) => void actions.removeItem(item)}
        couldNotAdd={actions.couldNotAdd}
        onTryAgain={(entry) => void actions.tryAgain(entry)}
        onDismissCouldNotAdd={actions.dismissCouldNotAdd}
        reveal={props.reveal ?? null}
        onRevealed={props.onRevealed}
      />
      <ImportDialog
        request={actions.request}
        onConfirm={(mode) => void actions.confirmImport(mode)}
        onCancel={actions.cancelImport}
      />
    </>
  );
}
