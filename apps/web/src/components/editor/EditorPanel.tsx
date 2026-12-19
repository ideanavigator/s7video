// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor right-panel kind (S7V-029): the player over the project's edit, with Versions
 * (S7V-069), Transcript and Media tabs below and Export in the header. A video dropped anywhere on
 * it is imported (S7V-076). The panel belongs to a thread; the edit belongs to
 * the project, so every thread of a project shows the same edit.
 */
import { scopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type CommentView,
  type EditOp,
  type EditSnapshot,
  type EngineJobId,
  type EnvironmentId,
  ExportStartError,
  type ProjectId,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClapperboardIcon,
  FilmIcon,
  MessageSquarePlusIcon,
  PlayIcon,
  PlusIcon,
  SendToBackIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type UIEvent,
} from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { requestConfirmDialog } from "../../confirmDialog";
import { DraftId, useComposerThreadDraft } from "../../composerDraftStore";
import {
  addCommentToChat,
  commentIdsInChat,
  commentIdsInQueue,
  cutTagsToast,
  removeCommentFromChat,
  syncCommentTags,
} from "../../editor/commentChips";
import { useCommentCommand } from "../../editor/commentCommand";
import { useQuietThreadProjection } from "../../state/entities";
import {
  commentFrame,
  commentsInTimelineOrder,
  useProjectComments,
  commentsTabLabel,
  waitingCommentCount,
} from "../../editor/commentStore";
import {
  editEnvironment,
  rememberedPlayerFrame,
  rememberPlayerFrame,
  requestPlayerSeek,
  selectPlayerSource,
  requestPlayerPause,
  subscribePlayerFrame,
  useEditPlayerStore,
  useProjectExport,
  useProjectEdit,
  useProjectVersions,
  type ProjectExport,
} from "../../editor/editStore";
import {
  editPlaybackPlan,
  formatPlaybackClock,
  type PlayerFramePlan,
  type TimelinePlan,
} from "../../editor/editPlayback";
import { playerViewOf, type PlayerView, type TimelineSourceView } from "../../editor/editorView";
import {
  timelineTranscriptPlayback,
  timelineTranscriptSegment,
  type TranscriptPlayback,
} from "../../editor/transcriptModel";
import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import { useMediaLibrary, type MediaLibraryState } from "../../state/media";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BROWSER_ADD_MEDIA_HINT, emptyMediaHint } from "./addMediaHint";
import { EditorChatTarget } from "./EditorPhraseChip";
import { AssetsTab, useAssetsActions } from "./AssetsTab";
import { takeEditorMediaRequest, useEditorMediaRequestStore } from "./editorMediaRequest";
import { CaptionOverlay } from "./CaptionOverlay";
import { EditPlayer } from "./EditPlayer";
import { ExportForEditorsDialog } from "./ExportForEditorsDialog";
import { useExportResult } from "./ExportResult";
import { IconAction } from "./IconAction";
import { listRoom, PLAYER_CAP_SHARE, TAB_ROW_PX } from "./listRoom";
import { HistoryCleanupBanner } from "./HistoryCleanupBanner";
import { focusFirstNotice, focusIsLost, handFocusOn } from "./noticeFocus";
import { ImportDialog } from "./ImportDialog";
import { MultiClipPlayer, type MultiClipSource } from "./MultiClipPlayer";
import { SpeechModelPrompt } from "./SpeechModelPrompt";
import { applyOutcomeOfError, stepOutcomeOfError } from "../../editor/timelineEditing";
import { EDITOR_KEYS_FOCUS_EVENT, takesText } from "../../lib/editorKeys";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { CommentBar } from "./CommentBar";
import { CommentLayer, CommentMarks } from "./CommentLayer";
import { useCommentMode } from "./commentMode";
import { commentLabel, CommentsTab } from "./CommentsTab";
import { editFrameToPlayerFrame } from "./timeline/editFrames";
import type { TimelineEditing } from "./timeline/Timeline";
import type { EditApplyOutcome, TimelineNotice } from "./timeline/timelineEditor";
import {
  storedTimelineHeight,
  TIMELINE_FLOOR_PX,
  TIMELINE_SHORTEST_PX,
  TimelinePane,
  timelineTracksPx,
} from "./timeline/TimelinePane";
import { cn } from "../../lib/utils";
import { TranscriptAskMark, type TranscriptEditing, TranscriptTab } from "./TranscriptTab";
import { VersionsTab } from "./VersionsTab";
import { useVersionRequestStore } from "../../editor/versionRequest";

type EditorTab = "versions" | "comments" | "transcript" | "media";

const MAX_AUTOMATIC_RETRIES = 1;

const TABS: ReadonlyArray<{ readonly id: EditorTab; readonly label: string }> = [
  { id: "versions", label: "Versions" },
  { id: "comments", label: "Comments" },
  { id: "transcript", label: "Transcript" },
  { id: "media", label: "Media" },
];

/** An Editor with no chat beside it has no chat box to tag comments in. */
const NO_CHAT = DraftId.make("editor-without-chat");

/** Why Comment is off while an older version or a clip from Media plays (PRD-003 §5.2). */
export const COMMENT_OFF_TEXT = "Comments go on the main edit";
const COMMENT_LABEL = "Comment on this moment";
/** The comment bar under the player: its tools, a one-line note and their gap. */
const COMMENT_BAR_PX = 66;

export const DROP_OVERLAY_TEXT = "Drop to add to this project. Nothing is uploaded.";

/**
 * The player gets space first (UX guide rule 3, S7V-101): its picture never gets shorter than this
 * share of the Editor. Banners and the tabs shrink and the timeline scrolls before it does.
 */
export const PLAYER_SHARE = 0.45;
/** The player's controls under the picture (28 px targets, S7V-104), with their gap. */
const PLAYER_CONTROLS_PX = 30;
/** The panel's padding on each axis. */
const PANEL_PADDING_PX = 16;
const TAB_BAR_PX = 30;
/** The gaps around the player, the tab bar, the divider and the timeline; the tab room adds one. */
const COLUMN_GAPS_PX = 4 * 8;
const GAP_PX = 8;
/** The viewer's choice on the chevron (S7V-122): the timeline's tracks over more rows of a list. */
const SHOW_TRACKS_STORAGE_KEY = "editor-timeline-tracks:v1";
/** The shadows at the tab room's edges while a list has rows out of view: about a row's gutter. */
const FADE_PX = 10;
/** The two-line hint that takes the tab room's place when not even one row fits. */
const HINT_LINE_PX = 28;
/** The four tabs' labels until measured; each action beside them (Add media, the arrow). */
const TABS_PX = 340;
const TAB_ACTION_PX = 32;
/** Where the tabs don't all fit, each gives up 4 px of padding a side and the gaps 2 px. */
const TIGHT_TABS_SAVED_PX = TABS.length * 8 + (TABS.length - 1) * 2;
/** The hint's small text per letter, with slack for whole words wrapping; then its padding. */
const HINT_LETTER_PX = 7;
const HINT_PADDING_PX = 16;

/**
 * What the hint says when not even one row of the tab fits (S7V-101, S7V-122). The arrow, when
 * offered, shows rows in one click, so the hint points at it alone; on its own line, it says
 * where the arrow is.
 */
function tabsHint(tabLabel: string, closable: boolean, arrow: boolean, ownLine = false): string {
  if (arrow) {
    return `Click the arrow${ownLine ? " beside the tabs" : ""} (Show more rows) to see ${tabLabel}.`;
  }
  return closable
    ? `Close a notice above or make the window taller to see ${tabLabel}.`
    : `Make the window taller to see ${tabLabel}.`;
}

/** Whether the hint reads whole in two lines in `widthPx`. */
const hintFits = (hint: string, widthPx: number) =>
  Math.ceil(hint.length / 2) * HINT_LETTER_PX + HINT_PADDING_PX <= widthPx;
/** The disabled "Add media" in a browser: what it does, and where files go instead. */
const ADD_MEDIA_OFF_TEXT =
  "Add media: drop files into the chat, or use the desktop app for large files.";

function storedShowTracks(): boolean {
  try {
    return getLocalStorageItem(SHOW_TRACKS_STORAGE_KEY, Schema.Boolean) ?? false;
  } catch {
    return false;
  }
}

function storeShowTracks(show: boolean): void {
  try {
    setLocalStorageItem(SHOW_TRACKS_STORAGE_KEY, show, Schema.Boolean);
  } catch {
    // Storage can be unavailable; the choice still holds for this session.
  }
}

/** The open list's scroller: the one element in its tab panel that scrolls up and down. */
function listScroller(panel: HTMLElement): HTMLElement | undefined {
  return [panel, ...panel.querySelectorAll<HTMLElement>("*")].find(
    (element) =>
      element.scrollHeight > element.clientHeight + 1 &&
      ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
  );
}

/** Scrolls a tab into view in its sideways-scrolling tab list, and nothing else on the page. */
function revealTab(list: HTMLElement, tab: Element | null) {
  if (tab === null) return;
  const box = list.getBoundingClientRect();
  const at = tab.getBoundingClientRect();
  if (at.left < box.left) list.scrollLeft -= box.left - at.left;
  else if (at.right > box.right) list.scrollLeft += at.right - box.right;
}

/** Whether a list has rows out of view above, and whether it is scrolled to its end. */
function scrollEdges(scroller: Element): { readonly above: boolean; readonly end: boolean } {
  return {
    above: scroller.scrollTop > 1,
    end: scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1,
  };
}

interface PanelSize {
  readonly width: number;
  readonly height: number;
}

/** The player area's least and most height: its share of the panel, and its canvas at full width. */
function playerRoomPx(
  panel: PanelSize,
  canvas: { readonly width: number; readonly height: number } | undefined,
): { readonly min: number; readonly max: number | undefined } {
  const min = Math.ceil(PLAYER_SHARE * panel.height) + PLAYER_CONTROLS_PX;
  if (canvas === undefined) return { min, max: undefined };
  const fullWidth = ((panel.width - PANEL_PADDING_PX) * canvas.height) / canvas.width;
  return { min, max: Math.max(min, Math.ceil(fullWidth) + PLAYER_CONTROLS_PX) };
}

/**
 * What the tab room starts from (S7V-101): one whole version row when the timeline can still keep
 * its floor beside the player's share; otherwise none, and the tab bar says why.
 */
function tabsMinPx(panelHeight: number, topPx: number, playerMinPx: number): number {
  const spare =
    panelHeight -
    PANEL_PADDING_PX -
    topPx -
    playerMinPx -
    TAB_BAR_PX -
    COLUMN_GAPS_PX -
    GAP_PX -
    TIMELINE_FLOOR_PX;
  return spare >= TAB_ROW_PX ? TAB_ROW_PX : 0;
}

const NOTICE_GAP_PX = 8;
/** The speech model's one-line notice with its gap: the room the tabs get back when it folds. */
const SPEECH_NOTICE_PX = 36 + NOTICE_GAP_PX;
/** The "Show N more notices" line under the notices that fit, while they are closed. */
const NOTICE_CUE_PX = 28;

/**
 * How many notices show whole (S7V-101): from the top, as many as fit in `roomPx` with the cue
 * line (`cuePx`) when some are left out, and never fewer than `atLeast` (a refused change; once opened,
 * the next notice too).
 */
function fitNotices(
  heights: ReadonlyArray<number>,
  roomPx: number,
  atLeast: number,
  cuePx: number,
): { readonly shown: number; readonly heightPx: number } {
  let shown = 0;
  let heightPx = 0;
  for (const height of heights) {
    const next = heightPx + (shown > 0 ? NOTICE_GAP_PX : 0) + height;
    const cue = shown + 1 < heights.length ? cuePx : 0;
    if (next + cue > roomPx && shown >= atLeast) break;
    heightPx = next;
    shown += 1;
  }
  return { shown, heightPx };
}

function PlayerMessage(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  /** Lets a control below point at the description (`aria-describedby`). */
  readonly descriptionId?: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center overflow-y-auto rounded-md bg-muted/40">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">{props.icon}</EmptyMedia>
          <EmptyTitle>{props.title}</EmptyTitle>
          <EmptyDescription id={props.descriptionId}>{props.description}</EmptyDescription>
        </EmptyHeader>
        {props.children}
      </Empty>
    </div>
  );
}

/**
 * The Media tab's "Add media" (S7V-122), in the tab bar so the list keeps the tab's room. Off in a
 * browser, where only the desktop app can hand the server a file: its tooltip says what to do.
 */
function AddMediaButton(props: { readonly canAddFiles: boolean; readonly onAdd: () => void }) {
  const hintId = useId();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Add media"
            aria-disabled={!props.canAddFiles}
            aria-describedby={props.canAddFiles ? undefined : hintId}
            data-testid="editor-add-media"
            onClick={props.canAddFiles ? props.onAdd : undefined}
          >
            <PlusIcon aria-hidden />
            {props.canAddFiles ? null : (
              <span id={hintId} className="sr-only">
                {BROWSER_ADD_MEDIA_HINT}
              </span>
            )}
          </Button>
        }
      />
      <TooltipPopup side="bottom">
        {props.canAddFiles ? "Add media" : ADD_MEDIA_OFF_TEXT}
      </TooltipPopup>
    </Tooltip>
  );
}

/** What a comment adds to the player (S7V-083): its layer over the picture, and a still player. */
interface PlayerComment {
  readonly overlay: ReactNode;
  readonly frozen: boolean;
}

function PlayingSource(props: {
  readonly projectRef: ScopedProjectRef;
  readonly view: Extract<PlayerView, { _tag: "play" }>;
  readonly comment: PlayerComment;
}) {
  const { projectRef, view } = props;
  const projectKey = scopedProjectKey(projectRef);
  const [attempt, setAttempt] = useState(0);
  const [errors, setErrors] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [variant, setVariant] = useState(view.variant);
  // A proxy that finishes mid-playback takes over at the next pause, not by stopping playback.
  // A new source starts with a fresh retry, even when the old one failed to decode.
  if (variant !== view.variant && !playing) {
    setVariant(view.variant);
    setErrors(0);
  }
  const url = useAssetUrlState(
    projectRef.environmentId,
    {
      _tag: "project-media",
      projectId: projectRef.projectId,
      mediaId: view.asset.id,
      variant,
    },
    // A new revision mints a fresh URL, so an expired one recovers on retry.
    String(attempt),
  );
  const retry = () => {
    setErrors(0);
    setAttempt((current) => current + 1);
  };
  if (url._tag === "Failure" || errors > MAX_AUTOMATIC_RETRIES) {
    return (
      <PlayerMessage
        icon={<TriangleAlertIcon />}
        title="Video unavailable"
        description={
          url._tag === "Failure"
            ? `${view.asset.label} can't be opened right now.`
            : `${view.asset.label} can't be played. The file may be damaged or in a format this Mac can't play.`
        }
      >
        <Button size="sm" variant="outline" onClick={retry}>
          Retry
        </Button>
      </PlayerMessage>
    );
  }
  if (url._tag !== "Success") {
    return (
      <div
        role="status"
        aria-label="Loading video"
        className="flex min-h-0 flex-1 items-center justify-center rounded-md bg-muted/40"
      >
        <Spinner />
      </div>
    );
  }
  return (
    <EditPlayer
      key={`${variant}:${attempt}`}
      projectKey={projectKey}
      src={url.url}
      label={view.asset.label}
      plan={view.plan}
      startFrame={rememberedPlayerFrame(projectKey)}
      onPositionChange={(frame) => rememberPlayerFrame(projectKey, frame)}
      onPlayingChange={setPlaying}
      overlay={
        view.mode === "edit" ? (
          <>
            <CaptionOverlay projectRef={projectRef} />
            {props.comment.overlay}
          </>
        ) : null
      }
      frozen={props.comment.frozen}
      // A source that loaded earns its quiet retry back, for the next URL expiry.
      onLoaded={() => setErrors(0)}
      onError={() => {
        setPlaying(false);
        setErrors((current) => current + 1);
        // One quiet retry covers an expired URL; a second failure shows the message.
        if (errors < MAX_AUTOMATIC_RETRIES) setAttempt((current) => current + 1);
      }}
    />
  );
}

/** Resolves one source's URL for the multi-clip player; renders nothing. */
function SourceUrl(props: {
  readonly projectRef: ScopedProjectRef;
  readonly mediaId: string;
  readonly variant: TimelineSourceView["variant"];
  readonly attempt: number;
  readonly onChange: (mediaId: string, url: string | null, failed: boolean) => void;
}) {
  const { mediaId, onChange } = props;
  const state = useAssetUrlState(
    props.projectRef.environmentId,
    {
      _tag: "project-media",
      projectId: props.projectRef.projectId,
      mediaId,
      variant: props.variant,
    },
    // A new revision mints a fresh URL, so an expired one recovers on retry.
    String(props.attempt),
  );
  const url = state._tag === "Success" ? state.url : null;
  const failed = state._tag === "Failure";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one hook per source cannot run in a loop, so each source reports its URL up to the player
  useEffect(() => onChange(mediaId, url, failed), [mediaId, url, failed, onChange]);
  return null;
}

interface SourceAttempts {
  readonly attempt: number;
  readonly errors: number;
}

/** The edit on the player clock: each source with its own URL, retry and missing state. */
function PlayingTimeline(props: {
  readonly projectRef: ScopedProjectRef;
  readonly view: Extract<PlayerView, { _tag: "play-timeline" }>;
  readonly actions: ReturnType<typeof useAssetsActions>;
  readonly comment: PlayerComment;
}) {
  const { projectRef, view, actions } = props;
  const projectKey = scopedProjectKey(projectRef);
  const [playing, setPlaying] = useState(false);
  const [attempts, setAttempts] = useState<ReadonlyMap<string, SourceAttempts>>(new Map());
  const [urls, setUrls] = useState<ReadonlyMap<string, { url: string | null; failed: boolean }>>(
    new Map(),
  );
  // A proxy that finishes mid-playback takes over at the next pause, as in Engine A's player.
  const [variants, setVariants] = useState(
    () => new Map(view.sources.map((source) => [source.mediaId, source.variant])),
  );
  const changed = view.sources.some((source) => variants.get(source.mediaId) !== source.variant);
  if (changed && !playing) {
    setVariants(new Map(view.sources.map((source) => [source.mediaId, source.variant])));
  }
  const attemptsOf = (mediaId: string) => attempts.get(mediaId) ?? { attempt: 0, errors: 0 };
  const onUrl = useStableCallback((mediaId: string, url: string | null, failed: boolean) => {
    setUrls((current) => {
      const before = current.get(mediaId);
      if (before?.url === url && before.failed === failed) return current;
      return new Map(current).set(mediaId, { url, failed });
    });
  });
  const retry = (mediaId: string) =>
    setAttempts((current) =>
      new Map(current).set(mediaId, { attempt: attemptsOf(mediaId).attempt + 1, errors: 0 }),
    );
  const onSourceError = (mediaId: string) => {
    const { attempt, errors } = attemptsOf(mediaId);
    // One quiet retry covers an expired URL; a second failure marks the source failed.
    setAttempts((current) =>
      new Map(current).set(mediaId, {
        attempt: errors < MAX_AUTOMATIC_RETRIES ? attempt + 1 : attempt,
        errors: errors + 1,
      }),
    );
  };

  const sources = new Map<string, MultiClipSource>();
  for (const source of view.sources) {
    const { label } = source;
    const resolved = urls.get(source.mediaId);
    if (source.asset === undefined || source.asset.state === "missing") {
      sources.set(source.mediaId, { label, url: null, status: "missing" });
    } else if (resolved?.failed || attemptsOf(source.mediaId).errors > MAX_AUTOMATIC_RETRIES) {
      sources.set(source.mediaId, { label, url: null, status: "failed" });
    } else if (resolved !== undefined && resolved.url !== null) {
      sources.set(source.mediaId, { label, url: resolved.url, status: "ready" });
    } else {
      sources.set(source.mediaId, { label, url: null, status: "loading" });
    }
  }
  const stableSources = useStableSources(sources);
  const firstLabel = view.sources[0]?.label ?? "the edit";

  return (
    <>
      {view.sources.map((source) =>
        source.asset === undefined || source.asset.state === "missing" ? null : (
          <SourceUrl
            key={source.mediaId}
            projectRef={projectRef}
            mediaId={source.mediaId}
            variant={variants.get(source.mediaId) ?? source.variant}
            attempt={attemptsOf(source.mediaId).attempt}
            onChange={onUrl}
          />
        ),
      )}
      <MultiClipPlayer
        projectKey={projectKey}
        plan={view.plan}
        sources={stableSources}
        label={
          view.sources.length > 1 ? `${firstLabel} and ${view.sources.length - 1} more` : firstLabel
        }
        startFrame={rememberedPlayerFrame(projectKey)}
        onPositionChange={(frame) => rememberPlayerFrame(projectKey, frame)}
        onPlayingChange={setPlaying}
        onSourceError={onSourceError}
        overlay={
          <>
            <CaptionOverlay projectRef={projectRef} />
            {props.comment.overlay}
          </>
        }
        frozen={props.comment.frozen}
        renderSourceProblem={(mediaId) => {
          const source = view.sources.find((entry) => entry.mediaId === mediaId);
          const status = sources.get(mediaId)?.status;
          if (status === "failed") {
            return (
              <Button size="sm" variant="outline" onClick={() => retry(mediaId)}>
                Retry
              </Button>
            );
          }
          const asset = source?.asset;
          if (asset === undefined) return null;
          return (
            <Button
              size="sm"
              variant="outline"
              disabled={window.desktopBridge === undefined}
              onClick={() => void actions.relinkItem(asset)}
            >
              Find file…
            </Button>
          );
        }}
      />
    </>
  );
}

/** The same map object while its entries are equal, so the player's effect runs only on change. */
function useStableSources(
  next: ReadonlyMap<string, MultiClipSource>,
): ReadonlyMap<string, MultiClipSource> {
  const [kept, setKept] = useState(next);
  const same =
    kept.size === next.size &&
    [...next].every(([mediaId, source]) => {
      const other = kept.get(mediaId);
      return (
        other !== undefined &&
        other.url === source.url &&
        other.status === source.status &&
        other.label === source.label
      );
    });
  if (!same) setKept(next);
  return same ? kept : next;
}

function PlayerArea(props: {
  readonly projectRef: ScopedProjectRef;
  readonly view: PlayerView;
  readonly actions: ReturnType<typeof useAssetsActions>;
  readonly comment: PlayerComment;
}) {
  const { view, actions } = props;
  const canAddFiles = window.desktopBridge !== undefined;
  const hintId = useId();
  switch (view._tag) {
    case "loading":
      return (
        <div
          role="status"
          aria-label="Loading the edit"
          className="flex min-h-0 flex-1 items-center justify-center rounded-md bg-muted/40"
        >
          <Spinner />
        </div>
      );
    case "unavailable":
      return (
        <PlayerMessage
          icon={<ClapperboardIcon />}
          title="No edit to play"
          description={view.message}
        />
      );
    case "empty":
      return (
        <div className="flex min-h-0 flex-1 flex-col rounded-md">
          <PlayerMessage
            icon={<FilmIcon />}
            title="No clips yet"
            description={emptyMediaHint(canAddFiles)}
            descriptionId={hintId}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={!canAddFiles}
              aria-describedby={canAddFiles ? undefined : hintId}
              onClick={() => void actions.addMedia()}
            >
              <PlusIcon aria-hidden />
              Add media
            </Button>
          </PlayerMessage>
        </div>
      );
    case "all-cut":
      return (
        <PlayerMessage
          icon={<ClapperboardIcon />}
          title="Everything is cut"
          description="Every part of the clip was removed, so there is nothing to play. Ask the agent to undo or restore a part."
        />
      );
    case "missing":
      return (
        <PlayerMessage
          icon={<TriangleAlertIcon />}
          title="Clip not found"
          description={`${view.asset.label} was moved or deleted from ${view.asset.location}.`}
        >
          <Button
            size="sm"
            variant="outline"
            disabled={!canAddFiles}
            onClick={() => void actions.relinkItem(view.asset)}
          >
            Find file…
          </Button>
        </PlayerMessage>
      );
    case "play-timeline":
      return (
        <PlayingTimeline
          key="timeline"
          projectRef={props.projectRef}
          view={view}
          actions={actions}
          comment={props.comment}
        />
      );
    case "play":
      return (
        <PlayingSource
          key={`${view.mode}:${view.asset.id}`}
          projectRef={props.projectRef}
          view={view}
          comment={props.comment}
        />
      );
  }
}

/** The clip the Transcript tab reads, and what of it plays. */
function transcriptSourceOf(
  view: PlayerView,
  library: MediaLibraryState,
  edit: ReturnType<typeof useProjectEdit>,
): { readonly mediaId: string | null; readonly playback: TranscriptPlayback | null } {
  switch (view._tag) {
    case "play":
      return {
        mediaId: view.asset.id,
        playback: { fps: view.plan.fps, segments: view.plan.segments },
      };
    case "missing":
      return { mediaId: view.asset.id, playback: null };
    case "all-cut": {
      // The edit's own clip: every one of its words is struck.
      const document = edit._tag === "ready" ? edit.snapshot.document : null;
      const ownId =
        (document === null ? undefined : editPlaybackPlan(document)?.mediaId) ??
        document?.media.find((media) => media.kind === "video")?.id;
      const fallback =
        library._tag === "ready" ? library.snapshot.items.find((item) => item.hasVideo) : undefined;
      return {
        mediaId: ownId ?? fallback?.id ?? null,
        playback: edit._tag === "ready" ? { fps: edit.snapshot.document.fps, segments: [] } : null,
      };
    }
    default:
      return { mediaId: null, playback: null };
  }
}

/**
 * The Transcript tab over a multi-clip edit: the words of the clip on screen. It re-renders only
 * when the playhead crosses into another item, never per frame.
 */
function TimelineTranscriptTab(props: {
  readonly projectRef: ScopedProjectRef;
  readonly plan: TimelinePlan;
  readonly editing: TranscriptEditing | undefined;
  readonly open: boolean;
}) {
  const { plan } = props;
  const projectKey = scopedProjectKey(props.projectRef);
  const [segment, setSegment] = useState(() =>
    timelineTranscriptSegment(plan, rememberedPlayerFrame(projectKey)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the player clock (outside React) to switch clips at a join
  useEffect(
    () =>
      subscribePlayerFrame(projectKey, (frame) => {
        const next = timelineTranscriptSegment(plan, frame);
        setSegment((current) => (current === next ? current : next));
      }),
    [projectKey, plan],
  );
  const index = Math.min(segment, plan.segments.length - 1);
  return (
    <TranscriptTab
      projectRef={props.projectRef}
      editing={props.editing}
      open={props.open}
      {...timelineTranscriptPlayback(plan, index)}
    />
  );
}

const isExportStartError = Schema.is(ExportStartError);
const isNoTranscript = (error: unknown) =>
  isExportStartError(error) && error.reason === "no-transcript";

interface StartedExport {
  readonly jobId: EngineJobId;
  readonly path: string;
}

function ExportButton(props: {
  readonly projectRef: ScopedProjectRef;
  readonly projectExport: ProjectExport;
  readonly started: StartedExport | null;
  readonly onStarted: (started: StartedExport) => void;
}) {
  const { environmentId, projectId } = props.projectRef;
  const start = useAtomCommand(editEnvironment.exportStart, { reportFailure: false });
  const cancel = useAtomCommand(editEnvironment.cancelJob, { reportFailure: false });
  const { started, onStarted: setStarted } = props;
  const { job } = props.projectExport;
  // Started but not yet in the jobs stream counts as running.
  const running = job?.state === "running" || (started !== null && job === null);
  const progress = Math.round((job?.progress ?? 0) * 100);
  // Set from the click until the job stops running, so a repeat click can't resend the cancel.
  const [cancellingJobId, setCancellingJobId] = useState<EngineJobId | null>(null);
  const cancelling = cancellingJobId !== null && cancellingJobId === (job?.id ?? started?.jobId);
  const [editorsOpen, setEditorsOpen] = useState(false);

  const exportEdit = async (captions?: false) => {
    const result = await start({
      environmentId,
      input: captions === false ? { projectId, captions } : { projectId },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      const toastId = toastManager.add({
        type: "error",
        title: "Couldn't start the export",
        description: error instanceof Error ? error.message : "Check the project, then try again.",
        // Captions stay on by default; without a transcript the user can still export, uncaptioned.
        ...(isNoTranscript(error)
          ? {
              actionProps: {
                children: "Export without captions",
                // The export starts, so "Couldn't start" goes (S7V-101).
                onClick: () => {
                  toastManager.close(toastId);
                  void exportEdit(false);
                },
              },
            }
          : {}),
      });
      return;
    }
    setStarted(result.value);
  };

  const cancelExport = async () => {
    const jobId = job?.id ?? started?.jobId;
    if (jobId === undefined) return;
    setCancellingJobId(jobId);
    const result = await cancel({ environmentId, input: { jobId } });
    if (result._tag === "Failure") {
      setCancellingJobId(null);
      toastManager.add({ type: "error", title: "Couldn't cancel the export" });
    }
  };

  return (
    <>
      <ExportForEditorsDialog
        projectRef={props.projectRef}
        open={editorsOpen}
        onClose={() => setEditorsOpen(false)}
        onStarted={setStarted}
      />
      <div className="flex min-w-0 items-center gap-2">
        {running ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              role="progressbar"
              aria-label="Export"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">{progress}%</span>
          </div>
        ) : null}
        {running ? (
          <Button
            size="compact"
            variant="outline"
            aria-label="Cancel export"
            disabled={cancelling}
            onClick={() => void cancelExport()}
          >
            Cancel
          </Button>
        ) : (
          <>
            <Button size="compact" variant="outline" onClick={() => void exportEdit()}>
              <UploadIcon aria-hidden />
              Export
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="Export for editors"
                    onClick={() => setEditorsOpen(true)}
                  >
                    <SendToBackIcon aria-hidden />
                  </Button>
                }
              />
              <TooltipPopup side="bottom">Export for editors</TooltipPopup>
            </Tooltip>
          </>
        )}
      </div>
    </>
  );
}

/** Brings a comment's row into the tab's view, once the tab has drawn it. */
function revealCommentRow(id: string) {
  // Two frames: the list arrives with the next snapshot, a frame after the tab is chosen.
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() =>
      document
        .querySelector(`[role=list][aria-label=Comments] [data-comment="${id}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    ),
  );
}

/** Gives the chat back the room a wide picture's comment took from it (S7V-083). */
function giveBackPanel(widened: { current: ScopedThreadRef | null }) {
  const thread = widened.current;
  widened.current = null;
  if (thread !== null) useRightPanelStore.getState().setMaximized(thread, false);
}

/** The notice when the edit changed under a gesture (S7V-034 AC-7). */
export const CHANGED_ELSEWHERE_NOTICE = "The assistant changed the edit; try again.";

function showTimelineNotice(notice: TimelineNotice) {
  if (notice.kind === "changed-elsewhere") {
    toastManager.add({ type: "info", title: CHANGED_ELSEWHERE_NOTICE });
  } else if (notice.kind === "refused") {
    toastManager.add({ type: "info", title: notice.message, timeout: 4000 });
  } else {
    toastManager.add({ type: "error", title: notice.title, description: notice.message });
  }
}

/** `edit.apply` as an edit outcome, for the timeline and the transcript alike. */
function useEditApply(projectRef: ScopedProjectRef, origin: "timeline" | "transcript") {
  const apply = useAtomCommand(editEnvironment.apply, { reportFailure: false });
  const { environmentId, projectId } = projectRef;
  return async (ops: ReadonlyArray<EditOp>, baseRevision: number): Promise<EditApplyOutcome> => {
    const result = await apply({
      environmentId,
      input: { projectId, baseRevision, origin, ops: [...ops] },
    });
    return result._tag === "Success"
      ? { _tag: "applied", revision: result.value.revision }
      : applyOutcomeOfError(squashAtomCommandFailure(result));
  };
}

/** Timeline edits go through `edit.apply`/`undo`/`redo`, origin `timeline` (S7V-034). */
function useTimelineEditing(
  projectRef: ScopedProjectRef,
  snapshot: EditSnapshot | null,
  enabled: boolean,
): TimelineEditing | undefined {
  const apply = useEditApply(projectRef, "timeline");
  const undo = useAtomCommand(editEnvironment.undo, { reportFailure: false });
  const redo = useAtomCommand(editEnvironment.redo, { reportFailure: false });
  const { environmentId, projectId } = projectRef;
  if (snapshot === null || !enabled) return undefined;
  const step = async (run: typeof undo) => {
    const result = await run({ environmentId, input: { projectId } });
    return result._tag === "Success"
      ? ({ _tag: "applied", revision: result.value.revision } as const)
      : stepOutcomeOfError(squashAtomCommandFailure(result));
  };
  return {
    revision: snapshot.revision,
    canUndo: snapshot.canUndo,
    canRedo: snapshot.canRedo,
    actions: {
      apply,
      undo: () => step(undo),
      redo: () => step(redo),
      notify: showTimelineNotice,
    },
  };
}

/** Text edits from the Transcript tab, origin `transcript` (S7V-038), on the edit as it plays. */
function useTranscriptEditing(
  projectRef: ScopedProjectRef,
  snapshot: EditSnapshot | null,
  enabled: boolean,
): TranscriptEditing | undefined {
  const apply = useEditApply(projectRef, "transcript");
  if (snapshot === null || !enabled) return undefined;
  return { document: snapshot.document, revision: snapshot.revision, apply };
}

/**
 * Why an outside change to the edit was not kept (S7V-054), until dismissed or the next snapshot:
 * a change, or a history choice such as "Not now" on old versions (S7V-108).
 */
function RefusedChangeNotice(props: { readonly snapshot: EditSnapshot | null }) {
  const [dismissed, setDismissed] = useState<EditSnapshot | null>(null);
  const { snapshot } = props;
  if (snapshot?.notice === undefined || snapshot === dismissed) return null;
  return (
    <Alert variant="warning" role="status">
      <TriangleAlertIcon aria-hidden />
      <AlertDescription>{snapshot.notice}</AlertDescription>
      <AlertAction>
        <Button
          size="compact"
          variant="ghost"
          onClick={() => {
            setDismissed(snapshot);
            handFocusOn();
          }}
        >
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  );
}

export default function EditorPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  /** The chat this panel belongs to, so comment mode can widen the panel for a wide picture. */
  readonly threadRef?: ScopedThreadRef | undefined;
}) {
  const projectRef: ScopedProjectRef = {
    environmentId: props.environmentId,
    projectId: props.projectId,
  };
  const projectKey = scopedProjectKey(projectRef);
  const edit = useProjectEdit(projectRef);
  const library = useMediaLibrary(projectRef);
  const source = useEditPlayerStore((state) =>
    selectPlayerSource(state.sourceByProjectKey, projectKey),
  );
  const setSource = useEditPlayerStore((state) => state.setSource);
  const actions = useAssetsActions(projectRef);
  const [tab, setTab] = useState<EditorTab>("versions");
  /** From a comment's "Fixed in vN": the Versions tab, with that version's row in view. */
  const showVersionInTab = (n: number) => {
    setTab("versions");
    // After the render that shows the tab: its rows are laid out, and the pressed badge is gone.
    window.requestAnimationFrame(() => {
      document.getElementById("editor-tab-versions")?.focus({ preventScroll: true });
      document
        .querySelector(`[role=list][aria-label=Versions] [data-version="${n}"]`)
        ?.scrollIntoView({ block: "nearest" });
    });
  };
  // A chat's "→ vN" (S7V-103), also when it opened this panel: the tab now, the row once laid out.
  const versionRequest = useVersionRequestStore((state) => state.byProjectKey[projectKey]);
  const [shownRequestNonce, setShownRequestNonce] = useState(0);
  if (versionRequest !== undefined && versionRequest.nonce !== shownRequestNonce) {
    setShownRequestNonce(versionRequest.nonce);
    setTab("versions");
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the requested row into view and clears the request in its store
  useEffect(() => {
    if (versionRequest === undefined || versionRequest.nonce !== shownRequestNonce) return;
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector(`[role=list][aria-label=Versions] [data-version="${versionRequest.n}"]`)
        ?.scrollIntoView({ block: "nearest" });
      useVersionRequestStore.getState().settle(projectKey, versionRequest.nonce);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [projectKey, versionRequest, shownRequestNonce]);
  // A clip Search opened (S7V-152): the Media tab with its row focused and the clip in the player.
  const mediaRequest = useEditorMediaRequestStore((state) =>
    state.request?.projectKey === projectKey ? state.request : null,
  );
  const requestedMediaId =
    mediaRequest !== null &&
    library._tag === "ready" &&
    library.snapshot.items.some((item) => item.id === mediaRequest.mediaId)
      ? mediaRequest.mediaId
      : null;
  const [shownRequest, setShownRequest] = useState<typeof mediaRequest>(null);
  if (requestedMediaId !== null && shownRequest !== mediaRequest) {
    setShownRequest(mediaRequest);
    setTab("media");
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- answers Search's request (an outside store): drops one for a clip the project lacks, else loads the clip in the player store
  useEffect(() => {
    if (mediaRequest === null || library._tag === "loading") return;
    if (requestedMediaId === null) {
      takeEditorMediaRequest(mediaRequest);
      return;
    }
    rememberPlayerFrame(projectKey, 0);
    setSource(projectKey, { kind: "clip", mediaId: requestedMediaId });
  }, [mediaRequest, requestedMediaId, library._tag, projectKey, setSource]);
  const [panelSize, setPanelSize] = useState<PanelSize | null>(null);
  const panelElement = useRef<HTMLDivElement | null>(null);
  // The panel's tab above hands the keys back (S7V-123): to the note while a comment is written,
  // else to what had them last here, else the timeline (S splits) or the player.
  const lastFocused = useRef<HTMLElement | null>(null);
  const takeKeys = useStableCallback((event: Event) => {
    const panel = panelElement.current;
    if (panel === null) return;
    const last = lastFocused.current;
    const target =
      panel.querySelector<HTMLElement>("[data-testid=comment-bar] textarea") ??
      (last !== null && last.isConnected && panel.contains(last) ? last : null) ??
      panel.querySelector<HTMLElement>("[data-testid=timeline-scroller]") ??
      panel.querySelector<HTMLElement>("[role=group][aria-label^=Player]");
    if (target === null) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
  });
  const observePanel = (element: HTMLDivElement | null) => {
    panelElement.current = element;
    if (element === null) return undefined;
    element.addEventListener(EDITOR_KEYS_FOCUS_EVENT, takeKeys);
    const stopObserving = observeResize(element, () =>
      setPanelSize((current) =>
        current?.width === element.clientWidth && current.height === element.clientHeight
          ? current
          : { width: element.clientWidth, height: element.clientHeight },
      ),
    );
    return () => {
      element.removeEventListener(EDITOR_KEYS_FOCUS_EVENT, takeKeys);
      stopObserving();
    };
  };
  // The header, the export row and the notices (S7V-101), and whether anything closable is up.
  // `plainPx` is the block without its notices, and `otherNotices` whether one besides the speech
  // model's is up; both read in the same pass, so they never disagree with each other.
  const [top, setTop] = useState({
    px: 0,
    closable: false,
    aboveNoticesPx: 0,
    plainPx: 0,
    otherNotices: false,
  });
  const observeTop = (element: HTMLDivElement | null) =>
    element === null
      ? undefined
      : observeResize(element, () => {
          const closable = [...element.children]
            .slice(1)
            .some((child) => child.getBoundingClientRect().height > 0);
          const group = element.querySelector<HTMLElement>("[data-testid=editor-notices-group]");
          const aboveNoticesPx = group === null ? 0 : group.offsetTop - element.offsetTop;
          const rows = [...element.children].filter(
            (child): child is HTMLElement =>
              child instanceof HTMLElement && child !== group && child.offsetHeight > 0,
          );
          const plainPx =
            rows.reduce((total, row) => total + row.offsetHeight, 0) +
            Math.max(0, rows.length - 1) * GAP_PX;
          const otherNotices = [
            ...(group?.querySelectorAll<HTMLElement>("[data-notice]") ?? []),
          ].some((notice) => notice.dataset.notice !== "speech-model" && notice.offsetHeight > 0);
          setTop((current) =>
            current.px === element.offsetHeight &&
            current.closable === closable &&
            current.aboveNoticesPx === aboveNoticesPx &&
            current.plainPx === plainPx &&
            current.otherNotices === otherNotices
              ? current
              : { px: element.offsetHeight, closable, aboveNoticesPx, plainPx, otherNotices },
          );
        });
  const topPx = top.px;
  // The notices up, in order, each with its own height, measured unclipped.
  const [notices, setNotices] = useState<{
    readonly keys: ReadonlyArray<string>;
    readonly heights: ReadonlyArray<number>;
  }>({ keys: [], heights: [] });
  const observeNotices = (element: HTMLDivElement | null) =>
    element === null
      ? undefined
      : observeResize(element, () => {
          const up = [...element.children].filter(
            (child): child is HTMLElement => child instanceof HTMLElement && child.offsetHeight > 0,
          );
          const keys = up.map((child) => child.dataset.notice ?? "");
          const heights = up.map((child) => child.offsetHeight);
          setNotices((current) =>
            current.keys.join() === keys.join() && current.heights.join() === heights.join()
              ? current
              : { keys, heights },
          );
        });
  // Opened for one set of notices: a notice arriving later never opens straight away.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  // Whether keyboard focus is in the notices, and whether the user just opened or closed them.
  const focusInNotices = useRef(false);
  const toggledByUser = useRef(false);
  // The room the tabs got; a panel shows whole rows of it, or the hint under one row.
  const [tabRoomPx, setTabRoomPx] = useState<number | null>(null);
  const observeTabRoom = (element: HTMLDivElement | null) =>
    element === null ? undefined : observeResize(element, () => setTabRoomPx(element.clientHeight));
  const [startedExport, setStartedExport] = useState<StartedExport | null>(null);
  const projectExport = useProjectExport(
    props.environmentId,
    props.projectId,
    startedExport?.jobId ?? null,
  );
  const exportResult = useExportResult({ projectRef, projectExport });
  const canAddFiles = window.desktopBridge !== undefined;
  const [dragging, setDragging] = useState(false);
  const acceptsDrop = (event: DragEvent<HTMLDivElement>) =>
    canAddFiles && event.dataTransfer.types.includes("Files");
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    // Moving onto a child fires a leave too; only leaving the panel ends the drag.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setDragging(false);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    // The Media list imports its own drops.
    if (!acceptsDrop(event) || event.defaultPrevented) return;
    event.preventDefault();
    actions.addFiles([...event.dataTransfer.files]);
  };
  const view = playerViewOf(edit, library, source);
  const playerRoom =
    panelSize === null
      ? null
      : playerRoomPx(
          panelSize,
          view._tag === "play" || view._tag === "play-timeline" ? view.plan.canvas : undefined,
        );
  const tabsMin =
    panelSize === null || playerRoom === null
      ? TAB_ROW_PX
      : tabsMinPx(panelSize.height, topPx, playerRoom.min);
  const tabsCollapsed = tabsMin < TAB_ROW_PX;
  const comments = useProjectComments(projectRef);
  const commentViews = comments._tag === "ready" ? comments.snapshot.comments : [];
  const versions = useProjectVersions(projectRef);
  // The open list's rows (S7V-122): a list with more than the tab room shows folds the timeline.
  const listCount =
    tab === "comments"
      ? comments._tag === "ready"
        ? commentViews.length + (comments.snapshot.warning === undefined ? 0 : 1)
        : 0
      : tab === "versions"
        ? versions._tag === "ready"
          ? versions.versions.length
          : 0
        : tab === "media" && library._tag === "ready"
          ? library.snapshot.items.length + library.snapshot.importing.length
          : 0;
  const [showTracks, setShowTracks] = useState(storedShowTracks);
  // The divider's height, so the fold is worked out beside the tracks as tall as they show.
  const [timelineHeight, setTimelineHeight] = useState(storedTimelineHeight);
  // What the column keeps above the timeline besides the tab room or its hint, with their gap.
  const aboveTabsPx =
    playerRoom === null
      ? null
      : PANEL_PADDING_PX + topPx + playerRoom.min + TAB_BAR_PX + COLUMN_GAPS_PX;
  /** The column's split for `rows` of the open list, with `hintPx` for the hint's own line. */
  const roomFor = (rows: number, hintPx: number) =>
    panelSize === null || playerRoom === null || aboveTabsPx === null
      ? null
      : listRoom({
          roomPx:
            panelSize.height - PANEL_PADDING_PX - topPx - TAB_BAR_PX - COLUMN_GAPS_PX - GAP_PX,
          playerMinPx: playerRoom.min,
          playerMaxPx: playerRoom.max,
          playerCapPx: Math.ceil(PLAYER_CAP_SHARE * panelSize.height) + PLAYER_CONTROLS_PX,
          timelineTracksPx: timelineTracksPx(
            timelineHeight,
            panelSize.height,
            aboveTabsPx + (tabsCollapsed ? hintPx : GAP_PX + TAB_ROW_PX),
          ),
          timelineShortestPx: TIMELINE_SHORTEST_PX,
          rows,
          baseRows: tabsCollapsed ? 0 : 1,
          showTracks,
        });
  const tabLabel = TABS.find((entry) => entry.id === tab)?.label ?? "this";
  // The tab labels' own width, measured, and the chosen tab kept whole when the tab list scrolls
  // sideways in a narrow panel.
  const [tabsPx, setTabsPx] = useState(TABS_PX);
  const tabListElement = useRef<HTMLDivElement | null>(null);
  const observeTabList = (element: HTMLDivElement | null) => {
    tabListElement.current = element;
    return element === null
      ? undefined
      : observeResize(element, () => {
          setTabsPx(element.scrollWidth);
          measureLongTabs(element);
          revealTab(element, element.querySelector("[role=tab][aria-selected=true]"));
        });
  };
  // The tabs' width with the Comments tab's word "waiting" shown, measured whether or not it shows
  // (S7V-123), and with the tabs' own room. Where the tabs and their actions don't all fit, the
  // tab drops the word and the tabs close up, so no tab is pushed out of sight.
  const [longTabsPx, setLongTabsPx] = useState<number | null>(null);
  const waitingWordPx = useRef(0);
  const measureLongTabs = (list: HTMLElement) => {
    const word = list.querySelector<HTMLElement>("[data-waiting-word]");
    if (word !== null && !word.hidden) waitingWordPx.current = word.offsetWidth;
    setLongTabsPx(
      list.scrollWidth +
        (word?.hidden === true ? waitingWordPx.current : 0) +
        (list.dataset.tight === "true" ? TIGHT_TABS_SAVED_PX : 0),
    );
  };
  const observeCommentsTab = (element: HTMLButtonElement | null) =>
    element === null
      ? undefined
      : observeResize(element, () => {
          if (tabListElement.current !== null) measureLongTabs(tabListElement.current);
        });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the tab list (DOM, outside React) so the newly chosen tab shows whole
  useEffect(() => {
    const list = tabListElement.current;
    if (list !== null) revealTab(list, list.querySelector(`#editor-tab-${tab}`));
  }, [tab]);
  // The hint sits beside the tabs and their actions; where it can't read whole there, it takes
  // its own line. Worked out with the hint beside the tabs, so its place doesn't change the answer.
  const arrowBeside = roomFor(listCount, 0)?.folds === true;
  // Its own line only where the timeline keeps at least its toolbar and ruler below it.
  const hintOwnLine =
    panelSize !== null &&
    aboveTabsPx !== null &&
    panelSize.height - aboveTabsPx - GAP_PX - HINT_LINE_PX >= TIMELINE_SHORTEST_PX &&
    !hintFits(
      tabsHint(tabLabel, top.closable, arrowBeside),
      panelSize.width -
        PANEL_PADDING_PX -
        tabsPx -
        (tab === "media" ? TAB_ACTION_PX : 0) -
        (arrowBeside ? TAB_ACTION_PX : 0),
    );
  const hintLinePx = hintOwnLine ? GAP_PX + HINT_LINE_PX : 0;
  const commentsShort =
    panelSize !== null &&
    longTabsPx !== null &&
    panelSize.width -
      PANEL_PADDING_PX -
      longTabsPx -
      (tab === "media" ? TAB_ACTION_PX : 0) -
      (arrowBeside ? TAB_ACTION_PX : 0) <
      0;
  // The speech model's notice gives way before the tabs do (UX guide rule 3, S7V-083): when it
  // alone keeps a row of the tabs from fitting, it folds into an icon beside Comment. Worked out
  // from the top block without its notices, so folding does not change the answer; with another
  // notice up, the notices keep their own rules (S7V-101).
  const [speechSlot, setSpeechSlot] = useState<HTMLSpanElement | null>(null);
  const speechFolds =
    panelSize !== null &&
    playerRoom !== null &&
    !top.otherNotices &&
    tabsMinPx(panelSize.height, top.plainPx + SPEECH_NOTICE_PX, playerRoom.min) < TAB_ROW_PX &&
    tabsMinPx(panelSize.height, top.plainPx, playerRoom.min) >= TAB_ROW_PX;
  // The top block never takes the timeline's toolbar and ruler: past this, its notices scroll.
  // The notices take what the player's share and the timeline leave: closed, the timeline keeps
  // its video row; opened, only its toolbar and ruler. Whole notices only, the urgent one first.
  // The tab room keeps at least its hint's line (S7V-122).
  const noticeRoom = (keepPx: number) =>
    panelSize === null || playerRoom === null
      ? Number.POSITIVE_INFINITY
      : panelSize.height -
        PANEL_PADDING_PX -
        playerRoom.min -
        TAB_BAR_PX -
        COLUMN_GAPS_PX -
        hintLinePx -
        top.aboveNoticesPx -
        keepPx;
  const urgentFirst = notices.keys[0] === "refused";
  const closedFit = fitNotices(
    notices.heights,
    noticeRoom(TIMELINE_FLOOR_PX),
    urgentFirst ? 1 : 0,
    NOTICE_CUE_PX + NOTICE_GAP_PX,
  );
  const noticesFit = closedFit.shown === notices.heights.length;
  const noticesOpen = openedFor === notices.keys.join();
  // A changed set closes them for good: the same set coming back later doesn't reopen.
  if (openedFor !== null && !noticesOpen) setOpenedFor(null);
  // Opening always shows at least the next whole notice; the timeline may drop to its toolbar
  // and ruler for it. When even that leaves no room beside the ones already shown, opening pages:
  // the notices from the next one on take their place.
  const openRoom = noticeRoom(TIMELINE_SHORTEST_PX);
  // Opened, what is still left out shows as a count on "Show fewer notices", beside the notices.
  const fromTop = fitNotices(notices.heights, openRoom, 0, 0);
  const page =
    noticesFit || !noticesOpen
      ? { from: 0, ...closedFit }
      : fromTop.shown > closedFit.shown
        ? { from: 0, ...fromTop }
        : {
            from: closedFit.shown,
            ...fitNotices(notices.heights.slice(closedFit.shown), openRoom, 1, 0),
          };
  const pageOffsetPx = notices.heights
    .slice(0, page.from)
    .reduce((total, height) => total + height + NOTICE_GAP_PX, 0);
  const noticesLeft = notices.heights.length - page.shown;
  /** A notice out of view is clipped at a notice boundary and kept out of the Tab order. */
  const noticeOutOfView = (key: string) => {
    const at = notices.keys.indexOf(key);
    // A notice not measured yet (it just arrived) is in view until the next fit says otherwise.
    if (at === -1) return false;
    return !noticesFit && (at < page.from || at >= page.from + page.shown);
  };
  const opened = noticesOpen && !noticesFit;
  /** Opening focuses the first notice it brought into view; closing, the "Show more" button. */
  const toggleNotices = () => {
    const next = !opened;
    // The first notice opening brings into view is the one after those shown closed.
    const target = next
      ? `[data-notice="${notices.keys[closedFit.shown] ?? ""}"]`
      : "[data-testid=editor-notices-cue] button";
    toggledByUser.current = true;
    setOpenedFor(next ? notices.keys.join() : null);
    window.requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(target)?.focus({ preventScroll: true }),
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus, outside React, to the first notice in view when a new notice closes the opened list while focus was in it
  useEffect(() => {
    const byUser = toggledByUser.current;
    toggledByUser.current = false;
    if (openedFor !== null || byUser || !focusInNotices.current) return;
    const frame = window.requestAnimationFrame(() => {
      // Only focus still in the notices, or fallen to the page, moves (S7V-108).
      const inNotices = document.activeElement?.closest("[data-testid=editor-notices-group]");
      if (focusIsLost() || inNotices) focusFirstNotice();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [openedFor]);
  const tabPanelStyle = {
    height:
      tabRoomPx === null || tabRoomPx < TAB_ROW_PX
        ? undefined
        : Math.floor(tabRoomPx / TAB_ROW_PX) * TAB_ROW_PX,
  };

  const showEdit = () => {
    rememberPlayerFrame(projectKey, 0);
    setSource(projectKey, { kind: "edit" });
  };

  const previewingClip = view._tag === "play" && view.mode === "clip";
  const previewingVersion = source.kind === "version" ? source.n : null;
  const playingPlan: PlayerFramePlan | null =
    previewingVersion !== null
      ? null
      : view._tag === "play-timeline"
        ? view.plan
        : view._tag === "play" && view.mode === "edit"
          ? view.plan
          : null;
  // A click while a clip previews goes back to the edit, at the clicked frame. A frame past the
  // edit's end moves only the timeline's playhead.
  const seekFromTimeline = (editFrame: number) => {
    if (source.kind !== "edit") {
      rememberPlayerFrame(projectKey, editFrame);
      setSource(projectKey, { kind: "edit" });
      return;
    }
    const frame = editFrameToPlayerFrame(editFrame, playingPlan);
    if (frame === null) return;
    rememberPlayerFrame(projectKey, frame);
    requestPlayerSeek(projectKey, frame);
  };
  // While vN previews, the timeline still shows the main edit: it is read-only, and a press goes back to main.
  const editing = useTimelineEditing(
    projectRef,
    edit._tag === "ready" ? edit.snapshot : null,
    previewingVersion === null,
  );
  // Outlives a swap between the one-clip and the timeline transcript views (S7V-105).
  const transcriptAskMark = useRef(false);
  // Words are edited only on the edit itself: not while a clip or an older version is previewed.
  const transcriptEditing = useTranscriptEditing(
    projectRef,
    edit._tag === "ready" ? edit.snapshot : null,
    source.kind === "edit" &&
      (view._tag === "play-timeline" ||
        view._tag === "all-cut" ||
        (view._tag === "play" && view.mode === "edit")),
  );
  const mediaById = new Map(
    library._tag === "ready" ? library.snapshot.items.map((item) => [item.id, item] as const) : [],
  );

  const waitingComments = waitingCommentCount(commentViews);
  const playerShowsVideo = view._tag === "play" || view._tag === "play-timeline";
  // Comments go on the main edit only; its canvas is what the marks are placed on.
  const commentPlan =
    source.kind === "edit" &&
    edit._tag === "ready" &&
    (view._tag === "play-timeline" || (view._tag === "play" && view.mode === "edit")) &&
    view.plan.canvas !== undefined
      ? { ...view.plan, canvas: view.plan.canvas }
      : null;
  const fps = edit._tag === "ready" ? edit.snapshot.document.fps : null;
  const [shownCommentId, setShownCommentId] = useState<string | null>(null);
  // The chat whose panel comment mode widened, so its room is given back however the mode ends.
  const widenedFor = useRef<ScopedThreadRef | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const commentMode = useCommentMode({
    projectRef,
    projectKey,
    edit: commentPlan !== null && edit._tag === "ready" ? edit.snapshot : null,
    onSaved: (saved) => {
      setTab("comments");
      setShownCommentId(saved.comment.id);
      revealCommentRow(saved.comment.id);
      // Every new comment is tagged in this chat's box (S7V-084). The tag is added to the end
      // of the draft without asking the chat box for its caret, so the keys stay in the Editor.
      if (props.threadRef !== undefined)
        addCommentToChat(props.threadRef, projectRef.projectId, saved);
    },
    onClosed: () => {
      // The keys go back to the player, so Space plays and C comments again (UX guide rule 12).
      window.requestAnimationFrame(() => {
        const panel = panelElement.current;
        const target =
          panel?.querySelector<HTMLElement>("[role=group][aria-label^=Player]") ??
          panel?.querySelector<HTMLElement>("[data-testid=editor-comment]");
        target?.focus({ preventScroll: true });
      });
    },
  });
  const draft = commentPlan === null ? null : commentMode.draft;
  const commenting = draft !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the right panel's width is kept per chat outside this panel: a comment that ends, or is hidden because the edit can no longer take one, gives the room back
  useEffect(() => {
    if (!commenting) giveBackPanel(widenedFor);
  }, [commenting]);
  const threadKey = props.threadRef === undefined ? null : scopedThreadKey(props.threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the same room, given back when the Editor closes or moves to another chat while a comment is open
  useEffect(
    () => () => {
      const widened = widenedFor.current;
      if (widened !== null && scopedThreadKey(widened) === threadKey) giveBackPanel(widenedFor);
    },
    [threadKey],
  );
  const startComment = () => {
    if (commentPlan === null || commentMode.draft !== null) return;
    if (!commentMode.start()) return;
    setShownCommentId(null);
    const { threadRef } = props;
    if (threadRef !== undefined && panelSize !== null) {
      // A picture that already fills the panel's width only grows when the panel does.
      const roomPx =
        panelSize.height -
        PANEL_PADDING_PX -
        topPx -
        PLAYER_CONTROLS_PX -
        COMMENT_BAR_PX -
        TIMELINE_FLOOR_PX -
        COLUMN_GAPS_PX;
      const { canvas } = commentPlan;
      const fullWidthPx = ((panelSize.width - PANEL_PADDING_PX) * canvas.height) / canvas.width;
      const panel = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        threadRef,
      );
      if (fullWidthPx < roomPx && panel.maximized !== true) {
        widenedFor.current = threadRef;
        useRightPanelStore.getState().setMaximized(threadRef, true);
      }
    }
  };
  const canStartComment = commentPlan !== null && !commenting;
  const offerComment = useStableCallback(startComment);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- offers "Add comment at playhead" to the command palette, outside this panel, while the edit can take a comment
  useEffect(() => {
    if (!canStartComment) return;
    useCommentCommand.setState({ start: offerComment });
    return () => useCommentCommand.setState({ start: null });
  }, [canStartComment, offerComment]);

  const listRows = commenting ? 0 : listCount;
  const room = roomFor(listRows, hintLinePx);
  const folded = room?.folded === true;
  // Not even one row fits beside the tracks: the hint says why (S7V-101).
  const tabsHidden = tabsCollapsed && !folded && !commenting;
  const hint = tabsHint(tabLabel, top.closable, room?.folds === true, hintOwnLine);
  const roomTabsMin = room?.tabsMinPx ?? tabsMin;
  const chooseTracks = (show: boolean) => {
    setShowTracks(show);
    storeShowTracks(show);
  };
  // A divider resize with a list open is a choice for the tracks, so it never folds them midway.
  const onTimelineHeight = (height: number) => {
    setTimelineHeight(height);
    if (listRows >= 2 && !showTracks) chooseTracks(true);
  };
  // Rows out of view, for the fades at the tab room's edges (S7V-122): from the counts, so a
  // virtual list that lays out its rows late still gets them, then from where the list scrolls.
  const tabRoomElement = useRef<HTMLDivElement | null>(null);
  const tabPanelPx = tabPanelStyle.height;
  const shownRows = tabPanelPx === undefined ? 0 : Math.floor(tabPanelPx / TAB_ROW_PX);
  const scrollKey = `${tab}:${listRows}:${shownRows}`;
  const [scrolled, setScrolled] = useState({ key: "", above: false, end: false });
  const edges = scrolled.key === scrollKey ? scrolled : { above: false, end: false };
  const listCut = shownRows > 0 && listRows > shownRows;
  const rowsBelow = listCut && !edges.end;
  const rowsAbove = listCut && edges.above;
  const onListScroll = (event: UIEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const next = { key: scrollKey, ...scrollEdges(event.target) };
    setScrolled((current) =>
      current.key === next.key && current.above === next.above && current.end === next.end
        ? current
        : next,
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads where the laid-out list is scrolled (outside React) when the tab, its rows or its room change: each tab keeps its own scroll
  useEffect(() => {
    if (shownRows === 0) return;
    const frame = window.requestAnimationFrame(() => {
      const panel = tabRoomElement.current?.querySelector<HTMLElement>(`#editor-tabpanel-${tab}`);
      const scroller = panel === null || panel === undefined ? undefined : listScroller(panel);
      if (scroller !== undefined) setScrolled({ key: scrollKey, ...scrollEdges(scroller) });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab, shownRows, scrollKey]);

  const shownComment =
    commenting || commentPlan === null
      ? undefined
      : commentViews.find((entry) => entry.comment.id === shownCommentId);
  const shownFrame = shownComment === undefined ? null : commentFrame(shownComment);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the player clock (outside React): a comment's marks stay on the picture until it moves off the comment's frame
  useEffect(() => {
    if (shownFrame === null || shownCommentId === null) return;
    return subscribePlayerFrame(projectKey, (frame) => {
      // A seek can settle a frame beside the one asked for; playing moves further at once.
      if (Math.abs(frame - shownFrame) <= 1) return;
      setShownCommentId((current) => (current === shownCommentId ? null : current));
    });
  }, [projectKey, shownFrame, shownCommentId]);
  const showComment = (target: CommentView) => {
    const frame = commentFrame(target);
    if (frame !== null) {
      requestPlayerPause(projectKey);
      seekFromTimeline(frame);
    }
    setShownCommentId(target.comment.id);
  };
  // The comments tagged in this chat's box, so a row can say it waits there or offer to add it.
  const chatDraft = useComposerThreadDraft(props.threadRef ?? NO_CHAT);
  const taggedIds = commentIdsInChat(chatDraft.extraContexts);
  const queuedIds = commentIdsInQueue(
    useQuietThreadProjection(props.threadRef ?? null)?.projection ?? null,
  );
  const tagsReady = comments._tag === "ready";
  const syncTags = useStableCallback(
    (views: ReadonlyArray<CommentView>, forChat: string | null) => {
      if (props.threadRef === undefined || forChat === null) return;
      const { cut } = syncCommentTags(props.threadRef, projectRef.projectId, views);
      if (cut > 0) toastManager.add(cutTagsToast(cut));
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the chat box's draft is a store outside this panel: when the comments or the edit change, a tag shows its comment's new note and time, and one whose moment was cut is taken out (S7V-084 AC-4)
  useEffect(() => {
    if (tagsReady) syncTags(commentViews, threadKey);
  }, [tagsReady, commentViews, threadKey, syncTags]);
  const showFromChat = useStableCallback((forProject: string, id: string) => {
    if (forProject !== projectRef.projectId) return;
    const target = commentViews.find((entry) => entry.comment.id === id);
    if (target === undefined) return;
    setTab("comments");
    showComment(target);
    revealCommentRow(id);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- offers "show this comment" to the comment tags in the chat, outside this panel, while this Editor is open
  useEffect(() => {
    useCommentCommand.setState({ show: showFromChat });
    return () => useCommentCommand.setState({ show: null });
  }, [showFromChat]);
  const playerComment = {
    frozen: commenting,
    overlay:
      draft !== null && commentPlan !== null ? (
        <CommentLayer
          still={draft.still}
          size={draft.still._tag === "ready" ? draft.still : commentPlan.canvas}
          shapes={draft.shapes}
          tool={draft.tool}
          // A finished mark hands the keys back to the note: draw, then type.
          onAdd={(shape) => {
            commentMode.addShape(shape);
            noteRef.current?.focus({ preventScroll: true });
          }}
          onFull={() => {
            commentMode.refuseShape();
            noteRef.current?.focus({ preventScroll: true });
          }}
        />
      ) : shownComment !== undefined &&
        shownFrame !== null &&
        commentPlan !== null &&
        fps !== null &&
        (shownComment.comment.annotation?.length ?? 0) > 0 ? (
        <CommentMarks
          shapes={shownComment.comment.annotation ?? []}
          size={commentPlan.canvas}
          label={`Marks of the ${commentLabel(shownComment, fps).replace(/^C/, "c")}`}
        />
      ) : null,
  };
  // One pin per comment that still plays somewhere, along the timeline, so the arrow keys walk
  // them in the order they sit; a dismissed one is only in the list. The pins are the main
  // edit's: none while an older version or a clip plays.
  const pinned = commentsInTimelineOrder(commentViews).filter(
    (entry) => commentFrame(entry) !== null && entry.comment.state !== "dismissed",
  );
  const pins =
    fps === null || commentPlan === null
      ? undefined
      : {
          shownId: shownComment?.comment.id ?? null,
          onPin: (id: string) => {
            const target = commentViews.find((entry) => entry.comment.id === id);
            if (target === undefined) return;
            setTab("comments");
            showComment(target);
            revealCommentRow(id);
          },
          pins: pinned.map((entry, index) => {
            const frame = commentFrame(entry) ?? 0;
            // Comments on one frame share a spot: each dot sits a little further right, and
            // the tooltip says how many there are.
            const together = pinned.filter((other) => commentFrame(other) === frame);
            return {
              id: entry.comment.id,
              frame,
              state: entry.comment.state,
              label: commentLabel(entry, fps),
              ...(together.length < 2
                ? {}
                : {
                    stack: index - pinned.indexOf(together[0]!),
                    tooltip: `${together.length} comments at ${formatPlaybackClock(frame, fps)}`,
                  }),
            };
          }),
        };
  /** A comment with a note or marks asks before it is thrown away (S7V-104); an empty one goes. */
  const leaveComment = async () => {
    const draft = commentMode.draft;
    if (draft !== null && (draft.note.trim() !== "" || draft.shapes.length > 0)) {
      const confirmed =
        (await requestConfirmDialog("Discard this comment? Its note and marks will be lost.", {
          variant: "destructive",
          confirmLabel: "Discard",
        })) ?? false;
      if (!confirmed) {
        noteRef.current?.focus({ preventScroll: true });
        return;
      }
    }
    commentMode.cancel();
  };
  const onEditorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    // A dialog opened from the Editor is elsewhere on the page; its keys are its own.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    // Escape while an input method is composing only ends the composition; the comment stays.
    if (event.key === "Escape" && commenting && !event.nativeEvent.isComposing) {
      event.preventDefault();
      // The discard dialog opens during this press; its own Escape listener must not see it.
      event.stopPropagation();
      void leaveComment();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    // The scrub bar is a slider: C on it still comments (S7V-123).
    if (takesText(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === "t") {
      // T jumps to the timeline (S7V-104), whose keys then split, delete and nudge.
      const scroller = event.currentTarget.querySelector<HTMLElement>(
        "[data-testid=timeline-scroller]",
      );
      if (scroller === null) return;
      event.preventDefault();
      scroller.focus({ preventScroll: true });
      return;
    }
    if (key !== "c" || !canStartComment) return;
    event.preventDefault();
    startComment();
  };
  /** The tabs are one Tab stop; Left, Right, Home and End move between them and open one. */
  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((entry) => entry.id === tab);
    const next =
      event.key === "ArrowRight"
        ? TABS[(index + 1) % TABS.length]
        : event.key === "ArrowLeft"
          ? TABS[(index - 1 + TABS.length) % TABS.length]
          : event.key === "Home"
            ? TABS[0]
            : event.key === "End"
              ? TABS.at(-1)
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setTab(next.id);
    event.currentTarget.querySelector<HTMLElement>(`#editor-tab-${next.id}`)?.focus();
  };
  // A press on what waits while a comment is open (the timeline, the player's controls, the
  // panel's own background) would take focus out of the Editor, and the next letters would go
  // to the chat box. The note keeps the keys; the picture and the comment bar have their own rules.
  const keepNoteFocused = (event: MouseEvent<HTMLDivElement>) => {
    if (!commenting) return;
    // A dialog opened from the Editor is elsewhere on the page; its presses are its own.
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    // Only the bar's own controls take focus; its label, the room between them and the picture
    // (drawn on with pointer events, which this leaves alone) hand it back to the note.
    if (event.target.closest("[data-testid=comment-bar] :is(button, textarea)")) return;
    event.preventDefault();
    noteRef.current?.focus({ preventScroll: true });
  };

  return (
    <EditorChatTarget value={props.threadRef ?? null}>
      <div
        ref={observePanel}
        className="relative flex h-full min-h-0 flex-col gap-2 overflow-hidden p-2"
        data-testid="editor-panel"
        // The Editor owns its keys: S, Delete and Mod+Z never reach the chat composer (S7V-101).
        data-editor-keys
        data-dragging={dragging}
        data-commenting={commenting}
        onKeyDown={onEditorKeyDown}
        onFocus={(event) => {
          if (event.target instanceof HTMLElement) lastFocused.current = event.target;
        }}
        onMouseDownCapture={keepNoteFocused}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragging ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-1 z-20 flex items-center justify-center rounded-md border-2 border-dashed border-ring bg-background/85 p-4 text-center text-sm font-medium"
          >
            {DROP_OVERLAY_TEXT}
          </div>
        ) : null}
        <div role="status" aria-live="polite" className="sr-only">
          {dragging ? DROP_OVERLAY_TEXT : ""}
        </div>
        <div
          ref={observeTop}
          // While a comment is written, the export row and the notices wait: the picture gets
          // their room (UX guide rule 3), and they are back when the comment is saved or left.
          className="flex shrink-0 flex-col gap-2 [&[data-commenting=true]>*:not(:first-child)]:hidden"
          data-commenting={commenting}
          data-testid="editor-top"
        >
          <div className="flex min-h-7 shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              {view._tag === "play" && view.mode === "clip" ? (
                <>
                  <span className="min-w-0 truncate text-muted-foreground">
                    Clip: {view.asset.label}
                  </span>
                  {source.kind === "clip" ? (
                    <Button size="compact" variant="ghost" onClick={showEdit}>
                      Back to edit
                    </Button>
                  ) : null}
                </>
              ) : null}
              {previewingVersion !== null ? (
                <>
                  <span role="status" className="min-w-0 truncate text-muted-foreground">
                    Previewing v{previewingVersion}
                  </span>
                  <Button size="compact" variant="ghost" onClick={showEdit}>
                    Back to main
                  </Button>
                </>
              ) : null}
            </div>
            <div className="flex min-w-0 items-center gap-2">
              {/* Where the speech model's notice folds to when it would hide the tabs. */}
              <span ref={setSpeechSlot} className="contents" data-testid="editor-folded-notices" />
              {edit._tag === "ready" && playerShowsVideo ? (
                <>
                  {/* Off, not gone, while an older version or a clip plays: its tooltip says why. */}
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-sm"
                          variant={commenting ? "secondary" : "ghost"}
                          data-testid="editor-comment"
                          aria-label={
                            commentPlan === null
                              ? `${COMMENT_LABEL}. ${COMMENT_OFF_TEXT}.`
                              : COMMENT_LABEL
                          }
                          aria-pressed={commenting}
                          aria-disabled={commentPlan === null}
                          onClick={() => (commenting ? void leaveComment() : startComment())}
                        >
                          <MessageSquarePlusIcon aria-hidden />
                        </Button>
                      }
                    />
                    <TooltipPopup side="bottom">
                      {commentPlan === null ? COMMENT_OFF_TEXT : `${COMMENT_LABEL} (C)`}
                    </TooltipPopup>
                  </Tooltip>
                  {previewingVersion === null &&
                  (view._tag === "play-timeline" ||
                    (view._tag === "play" && view.mode === "edit")) ? (
                    <>
                      {exportResult.playHidden === null ? null : (
                        // The hidden export row's way back, so the latest export stays reachable.
                        <IconAction
                          label="Play the latest export"
                          onClick={exportResult.playHidden}
                        >
                          <PlayIcon aria-hidden />
                        </IconAction>
                      )}
                      <ExportButton
                        projectRef={projectRef}
                        projectExport={projectExport}
                        started={startedExport}
                        onStarted={setStartedExport}
                      />
                    </>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
          {exportResult.row}
          {/*
          The one to read now comes first. Only whole notices show; the rest wait behind
          "Show N more notices"; once opened, a count on "Show fewer notices" says how many are
          still left out.
        */}
          <div
            className="flex flex-col [&:not(:has([data-notice]:not(:empty)))]:hidden"
            data-testid="editor-notices-group"
            onFocus={(event) => {
              // A folded notice's button is this group's child in React only, not on the page.
              if (event.currentTarget.contains(event.target)) focusInNotices.current = true;
            }}
            onBlur={(event) => {
              // A notice or button that goes away blurs with nowhere to go: focus is still "here".
              const next = event.relatedTarget;
              if (next instanceof Node && !event.currentTarget.contains(next)) {
                focusInNotices.current = false;
              }
            }}
          >
            <div className="flex items-start gap-2">
              <div
                className="min-w-0 flex-1 overflow-hidden"
                style={{ maxHeight: noticesFit ? undefined : page.heightPx }}
                data-testid="editor-notices-scroller"
              >
                <div
                  ref={observeNotices}
                  className="flex flex-col gap-2"
                  style={{ marginTop: pageOffsetPx === 0 ? undefined : -pageOffsetPx }}
                  data-testid="editor-notices"
                >
                  <div
                    data-notice="refused"
                    tabIndex={-1}
                    className="rounded-xl outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    inert={noticeOutOfView("refused")}
                  >
                    <RefusedChangeNotice snapshot={edit._tag === "ready" ? edit.snapshot : null} />
                  </div>
                  <div
                    data-notice="old-versions"
                    tabIndex={-1}
                    className="rounded-xl outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    inert={noticeOutOfView("old-versions")}
                  >
                    <HistoryCleanupBanner
                      projectRef={projectRef}
                      snapshot={edit._tag === "ready" ? edit.snapshot : null}
                    />
                  </div>
                  <div
                    data-notice="speech-model"
                    tabIndex={-1}
                    className="rounded-xl outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    inert={noticeOutOfView("speech-model")}
                  >
                    <SpeechModelPrompt
                      projectRef={projectRef}
                      foldInto={speechFolds && !commenting ? speechSlot : null}
                    />
                  </div>
                </div>
              </div>
              {/* Once opened, the way back stays beside the notices, even when they all fit. */}
              {opened ? (
                <div className="relative shrink-0">
                  <IconAction
                    label={
                      noticesLeft > 0
                        ? `Show fewer notices · ${noticesLeft} more: close one to see ${noticesLeft === 1 ? "it" : "them"}`
                        : "Show fewer notices"
                    }
                    onClick={toggleNotices}
                  >
                    <ChevronUpIcon aria-hidden />
                  </IconAction>
                  {noticesLeft > 0 ? (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute -end-1 -bottom-1 rounded-full bg-muted px-1 text-3xs leading-4 text-muted-foreground tabular-nums"
                      data-testid="editor-notices-left"
                    >
                      +{noticesLeft}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            {!noticesFit && !opened ? (
              <div
                className={cn("flex h-7 items-center", page.shown > 0 && "mt-2")}
                data-testid="editor-notices-cue"
              >
                <Button size="sm" variant="ghost" aria-expanded={false} onClick={toggleNotices}>
                  <ChevronDownIcon aria-hidden />
                  {`Show ${noticesLeft} more ${noticesLeft === 1 ? "notice" : "notices"}`}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {exportResult.dialog}
        {/*
        The player takes the room first, in its canvas shape, and keeps its share of the panel. It
        grows far ahead of the tabs, so they get only what is left once its canvas fills the width.
      */}
        <div
          className="flex min-h-0 flex-col"
          style={{
            flex: "1000 0 0%",
            minHeight: playerRoom?.min,
            // While a comment is written the tabs are away and the picture takes their room too.
            maxHeight: commenting ? undefined : room === null ? playerRoom?.max : room.playerMaxPx,
          }}
          data-testid="editor-player-area"
        >
          <PlayerArea
            projectRef={projectRef}
            view={view}
            actions={actions}
            comment={playerComment}
          />
        </div>
        {draft !== null && fps !== null ? (
          <CommentBar
            timecode={formatPlaybackClock(draft.frame, fps)}
            tool={draft.tool}
            onTool={commentMode.setTool}
            canDraw={draft.still._tag === "ready"}
            marks={draft.shapes.length}
            onUndo={commentMode.undoShape}
            onClear={commentMode.clearShapes}
            note={draft.note}
            onNote={commentMode.setNote}
            saving={draft.saving}
            message={draft.message}
            onSave={commentMode.save}
            onCancel={() => void leaveComment()}
            onNoteElement={(element) => {
              noteRef.current = element;
            }}
          />
        ) : null}
        <div
          hidden={commenting}
          className={commenting ? "hidden" : "flex shrink-0 gap-1 border-b"}
          data-testid="editor-tab-bar"
        >
          {/*
          In the narrowest panel the tabs scroll sideways under the actions rather than run into
          them. The tab list reaches over the bar's border, so the chosen tab's line still covers it.
        */}
          <div
            ref={observeTabList}
            role="tablist"
            aria-label="Editor views"
            data-tight={commentsShort}
            onKeyDown={onTabsKeyDown}
            className={cn(
              "-mb-px flex overflow-x-auto pb-px [scrollbar-width:none]",
              commentsShort ? "gap-0.5" : "gap-1",
              tabsHidden && !hintOwnLine ? "shrink-0" : "min-w-0",
            )}
          >
            {TABS.map((entry) => (
              <button
                key={entry.id}
                ref={entry.id === "comments" ? observeCommentsTab : undefined}
                type="button"
                role="tab"
                id={`editor-tab-${entry.id}`}
                aria-selected={tab === entry.id}
                tabIndex={tab === entry.id ? 0 : -1}
                aria-controls={`editor-tabpanel-${entry.id}`}
                aria-label={
                  entry.id === "comments" ? commentsTabLabel(waitingComments).name : undefined
                }
                className={cn(
                  "-mb-px shrink-0 border-b-2 border-transparent py-1 text-sm whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:border-primary aria-selected:text-foreground",
                  commentsShort ? "px-1" : "px-2",
                )}
                onClick={() => setTab(entry.id)}
              >
                {entry.id === "comments" ? (
                  <>
                    {commentsTabLabel(waitingComments).text}
                    {waitingComments > 0 ? (
                      <span data-waiting-word hidden={commentsShort}>
                        {commentsTabLabel(waitingComments).waiting}
                      </span>
                    ) : null}
                  </>
                ) : (
                  entry.label
                )}
              </button>
            ))}
          </div>
          {/* The open tab's own actions, beside the tabs and outside the tab list. */}
          <div className="ms-auto flex min-w-0 items-center gap-1">
            {tab === "media" ? (
              <AddMediaButton canAddFiles={canAddFiles} onAdd={() => void actions.addMedia()} />
            ) : null}
            {room?.folds === true ? (
              <IconAction
                label={room.folded ? "Show the timeline's tracks" : "Show more rows"}
                onClick={() => chooseTracks(!showTracks)}
              >
                {room.folded ? <ChevronDownIcon aria-hidden /> : <ChevronUpIcon aria-hidden />}
              </IconAction>
            ) : null}
            {tabsHidden && !hintOwnLine ? (
              <p
                className="line-clamp-2 min-w-0 self-center ps-2 text-end text-xs leading-3.5 text-muted-foreground"
                data-testid="editor-tabs-hint"
              >
                {hint}
              </p>
            ) : null}
          </div>
        </div>
        {tabsHidden && hintOwnLine ? (
          <p
            className="line-clamp-2 shrink-0 px-2 text-xs leading-3.5 text-muted-foreground"
            style={{ height: HINT_LINE_PX }}
            data-testid="editor-tabs-hint"
          >
            {hint}
          </p>
        ) : null}
        {/*
        The tab room: whole rows of the active tab, or one plain line when not even one row fits.
        Every tab stays mounted, so each keeps its scroll position.
      */}
        <div
          ref={(element) => {
            tabRoomElement.current = element;
            return observeTabRoom(element);
          }}
          hidden={(tabsCollapsed && !folded) || commenting}
          className={
            (tabsCollapsed && !folded) || commenting ? "hidden" : "relative flex min-h-0 flex-col"
          }
          style={{ flex: "1 1 0%", minHeight: roomTabsMin }}
          data-testid="editor-tab-room"
          onScrollCapture={onListScroll}
        >
          {/* Rows wait out of view (S7V-122): a soft shadow on that edge, over the rows' gutter. */}
          {rowsAbove ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-linear-to-b from-foreground/10 to-transparent"
              style={{ height: FADE_PX }}
              data-testid="editor-rows-above"
            />
          ) : null}
          {rowsBelow ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 z-10 bg-linear-to-t from-foreground/10 to-transparent"
              style={{ top: (tabPanelPx ?? 0) - FADE_PX, height: FADE_PX }}
              data-testid="editor-rows-below"
            />
          ) : null}
          <div
            role="tabpanel"
            id="editor-tabpanel-transcript"
            aria-labelledby="editor-tab-transcript"
            hidden={tab !== "transcript"}
            className="min-h-0"
            style={tabPanelStyle}
          >
            <TranscriptAskMark value={transcriptAskMark}>
              {view._tag === "play-timeline" ? (
                <TimelineTranscriptTab
                  projectRef={projectRef}
                  plan={view.plan}
                  editing={transcriptEditing}
                  open={tab === "transcript"}
                />
              ) : (
                <TranscriptTab
                  projectRef={projectRef}
                  editing={transcriptEditing}
                  open={tab === "transcript"}
                  {...transcriptSourceOf(view, library, edit)}
                />
              )}
            </TranscriptAskMark>
          </div>
          <div
            role="tabpanel"
            id="editor-tabpanel-media"
            aria-labelledby="editor-tab-media"
            hidden={tab !== "media"}
            className="min-h-0"
            style={tabPanelStyle}
          >
            <AssetsTab
              projectRef={projectRef}
              // Only while the request is live: once the user's key or click (or its time) has
              // ended it, a list that draws later must not take focus. Kept until its row has
              // focus, so an Editor that goes before drawing its rows leaves it for the next.
              reveal={shownRequest !== null && shownRequest === mediaRequest ? shownRequest : null}
              onRevealed={() => {
                if (shownRequest !== null) takeEditorMediaRequest(shownRequest);
              }}
              onOpenMedia={(mediaId) => {
                rememberPlayerFrame(projectKey, 0);
                setSource(projectKey, { kind: "clip", mediaId });
              }}
            />
          </div>
          <div
            role="tabpanel"
            id="editor-tabpanel-comments"
            aria-labelledby="editor-tab-comments"
            hidden={tab !== "comments"}
            className="min-h-0"
            style={tabPanelStyle}
          >
            {fps === null ? null : (
              <CommentsTab
                projectRef={projectRef}
                state={comments}
                fps={fps}
                shownId={shownCommentId}
                onShow={showComment}
                taggedIds={taggedIds}
                queuedIds={queuedIds}
                onAddToChat={
                  props.threadRef === undefined
                    ? undefined
                    : (target) => addCommentToChat(props.threadRef!, projectRef.projectId, target)
                }
                onRemoveFromChat={
                  props.threadRef === undefined
                    ? undefined
                    : (target) => removeCommentFromChat(props.threadRef!, target.comment.id)
                }
                onShowVersion={showVersionInTab}
              />
            )}
          </div>
          <div
            role="tabpanel"
            id="editor-tabpanel-versions"
            aria-labelledby="editor-tab-versions"
            hidden={tab !== "versions"}
            className="min-h-0"
            style={tabPanelStyle}
          >
            <VersionsTab
              projectRef={projectRef}
              previewing={previewingVersion}
              onPreview={(n, document) => {
                rememberPlayerFrame(projectKey, 0);
                setSource(projectKey, { kind: "version", n, document });
              }}
              onShowCurrent={showEdit}
            />
          </div>
        </div>
        {edit._tag === "unavailable" ? null : (
          <TimelinePane
            projectKey={projectKey}
            document={edit._tag === "ready" ? edit.snapshot.document : null}
            playheadVisible={!previewingClip && previewingVersion === null}
            initialFrame={rememberedPlayerFrame(projectKey)}
            onSeek={seekFromTimeline}
            plan={playingPlan}
            projectRef={projectRef}
            mediaById={mediaById}
            editing={editing}
            pins={pins}
            frozen={commenting}
            minAbovePx={
              aboveTabsPx === null
                ? undefined
                : commenting && panelSize !== null
                  ? // The timeline keeps its ruler, with the pins, and the video row.
                    panelSize.height - TIMELINE_FLOOR_PX
                  : aboveTabsPx + (tabsHidden ? hintLinePx : GAP_PX + roomTabsMin)
            }
            folded={folded && !commenting}
            foldedHeightPx={room?.timelinePx}
            onHeightChange={onTimelineHeight}
          />
        )}
        <ImportDialog
          request={actions.request}
          onConfirm={(mode) => void actions.confirmImport(mode)}
          onCancel={actions.cancelImport}
        />
      </div>
    </EditorChatTarget>
  );
}
