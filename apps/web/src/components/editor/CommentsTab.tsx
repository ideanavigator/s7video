// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor panel's Comments tab (S7V-083): the project's review comments along the timeline,
 * with the ones whose moment was cut last. A row jumps to its moment and shows its marks; its
 * actions follow the comment's state. Comments are not part of the edit, so nothing here makes a
 * version.
 */
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  COMMENT_NOTE_MAX,
  type CommentState,
  type CommentView,
  type EditRational,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import {
  ArchiveIcon,
  CheckIcon,
  ImageOffIcon,
  MessageSquareOffIcon,
  MessageSquareShareIcon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import {
  commentEnvironment,
  commentFrame,
  commentsErrorOf,
  commentsInTimelineOrder,
  type ProjectCommentsState,
} from "../../editor/commentStore";
import { useCommentStillLoader } from "../../editor/commentStill";
import { formatPlaybackClock } from "../../editor/editPlayback";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { IconAction } from "./IconAction";

/** One line, so it reads whole in the one row the tabs often get (S7V-083 UX review). */
export const COMMENTS_EMPTY_TEXT = "No comments yet. Pause the video and press C to leave one.";
/** A line of the tab's own, in the room of one row. */
const LINE_CLASS =
  "flex min-h-15 shrink-0 items-center justify-center rounded-md px-2 text-center text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
/** One plain sentence for the list that started again after a damaged file was put aside. */
export const COMMENTS_DAMAGED_TEXT =
  "Your earlier comments could not be read, so this list starts again; the old file is kept in the project folder.";

const STATE_WORDS: Record<CommentState, string> = {
  open: "Not sent",
  sent: "Sent",
  resolved: "Resolved",
  dismissed: "Dismissed",
};
/** An open comment whose tag is in the chat box: it goes with the next message. */
const IN_CHAT_WORDS = "In your message";
/** Sent by the creator in a message the assistant has not started on yet. */
const IN_QUEUE_WORDS = "Waiting to send";
/** Sent, and the assistant said why it could not do it (S7V-123). */
const LEFT_OPEN_WORDS = "Left open";
const STATE_BADGE: Record<CommentState, "outline" | "info" | "success" | "secondary"> = {
  open: "outline",
  sent: "info",
  resolved: "success",
  dismissed: "secondary",
};

/** "0:12", or null for a comment whose moment the edit no longer shows. */
const timeOf = (view: CommentView, fps: EditRational) => {
  const frame = commentFrame(view);
  return frame === null ? null : formatPlaybackClock(frame, fps);
};

/** A cut comment has no time, so its actions are told apart by its note (S7V-123). */
const CUT_NAME_NOTE_MAX = 30;

/**
 * How a comment is named in its actions: "comment at 0:12", or for a cut one
 * "cut comment “drop this beat”", its note cut to 30 characters.
 */
const nameOf = (view: CommentView, fps: EditRational) => {
  const time = timeOf(view, fps);
  if (time !== null) return `comment at ${time}`;
  const note = view.comment.note.replace(/\s+/gu, " ").trim();
  const short =
    note.length > CUT_NAME_NOTE_MAX ? `${note.slice(0, CUT_NAME_NOTE_MAX).trimEnd()}…` : note;
  return `cut comment “${short}”`;
};

/** "Comment at 0:12: cut this look-away", for a pin and a row alike (AC-5). */
export const commentLabel = (view: CommentView, fps: EditRational) => {
  const time = timeOf(view, fps);
  return `${time === null ? "Cut comment" : `Comment at ${time}`}: ${view.comment.note}`;
};

/** A sent comment the assistant could not do, with its reason. */
const leftOpenOf = (view: CommentView) =>
  view.comment.state === "sent" ? view.comment.leftOpen : undefined;

/**
 * The word on a row's badge. "Fixed in vN" needs a version from the reply that resolved the
 * comment (S7V-085); one resolved with no change to the edit, or by hand, is "Resolved".
 */
const stateWordsOf = (view: CommentView) =>
  view.comment.state === "resolved" && view.fixedInVersion !== undefined
    ? `Fixed in v${view.fixedInVersion}`
    : leftOpenOf(view) !== undefined
      ? LEFT_OPEN_WORDS
      : STATE_WORDS[view.comment.state];

/**
 * The line under a row's note: the assistant's note alone (the badge has the state), or that
 * the moment is gone. A cut comment's badge says "Cut" (or "Dismissed"), so a resolved one's line
 * carries the state as well.
 */
function statusLineOf(view: CommentView): string | null {
  const { comment, place } = view;
  if ("cut" in place && comment.state !== "resolved") {
    return place.cutInVersion === undefined
      ? "This moment was cut"
      : `This moment was cut in v${place.cutInVersion}`;
  }
  const leftOpen = leftOpenOf(view);
  if (leftOpen !== undefined) return leftOpen.note === "" ? null : leftOpen.note;
  if (comment.state !== "resolved" || comment.resolution === undefined) return null;
  const { note } = comment.resolution;
  if (!("cut" in place)) return note === "" ? null : note;
  return note === "" ? stateWordsOf(view) : `${stateWordsOf(view)} · ${note}`;
}

/** A one-line text that does not show all of itself. */
const isCut = (element: HTMLElement | null) =>
  element !== null &&
  (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth);

/** The comment's picture, fetched when its row first scrolls into view. */
function CommentThumb(props: {
  readonly projectRef: ScopedProjectRef;
  readonly view: CommentView;
  readonly name: string;
  readonly tabIndex: number;
  readonly onOpen: (url: string) => void;
}) {
  const { projectRef, view } = props;
  const loadStill = useCommentStillLoader();
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const hasPicture = view.comment.stillPath !== undefined;
  const watch = (element: HTMLElement | null) => {
    if (element === null || !hasPicture) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void loadStill(projectRef, view.comment.id).then(setUrl);
    });
    observer.observe(element);
    return () => observer.disconnect();
  };
  const box =
    "my-1 flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-muted text-muted-foreground";
  if (!hasPicture || url === null) {
    return (
      <span className={box} data-testid="comment-no-picture">
        <ImageOffIcon aria-hidden className="size-4" />
        <span className="sr-only">Saved without a picture</span>
      </span>
    );
  }
  if (url === undefined) {
    return (
      <span ref={watch} className={box}>
        <Spinner aria-label="Loading the picture" />
      </span>
    );
  }
  return (
    <button
      type="button"
      tabIndex={props.tabIndex}
      aria-label={`Show the picture of the ${props.name} full size`}
      className={`${box} cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
      onClick={() => props.onOpen(url)}
    >
      <img src={url} alt="" className="size-full object-contain" />
    </button>
  );
}

function NoteEditor(props: {
  readonly name: string;
  readonly initial: string;
  readonly onSave: (note: string) => void;
  readonly onCancel: () => void;
}) {
  const [note, setNote] = useState(props.initial);
  const trimmed = note.trim();
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      // The Editor's own Esc is for comment mode; this one only leaves the note.
      event.stopPropagation();
      props.onCancel();
    } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (trimmed !== "") props.onSave(trimmed);
    }
  };
  return (
    <div className="flex min-w-0 flex-1 items-start gap-1 py-1">
      <textarea
        value={note}
        maxLength={COMMENT_NOTE_MAX}
        rows={2}
        autoFocus
        aria-label={`Note of the ${props.name}`}
        className="block max-h-24 min-h-13 min-w-0 flex-1 resize-none rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground outline-none [field-sizing:content] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset dark:bg-input/32"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <IconAction label="Cancel" shortcut="Esc" onClick={props.onCancel}>
        <XIcon aria-hidden />
      </IconAction>
      <IconAction
        label="Save note"
        shortcut="Enter"
        disabled={trimmed === ""}
        onClick={() => props.onSave(trimmed)}
      >
        <CheckIcon aria-hidden />
      </IconAction>
    </div>
  );
}

interface RowActions {
  readonly onShow: (view: CommentView) => void;
  readonly onEdit: (view: CommentView) => void;
  readonly onSaveNote: (view: CommentView, note: string) => void;
  readonly onCancelEdit: () => void;
  readonly onReopen: (view: CommentView) => void;
  readonly onDismiss: (view: CommentView) => void;
  readonly onDelete: (view: CommentView) => void;
  readonly onOpenPicture: (view: CommentView, url: string) => void;
  /** Tags the comment in the chat box again; absent when the Editor has no chat. */
  readonly onAddToChat: ((view: CommentView) => void) | undefined;
  /** Takes the comment's tag out of the chat box. */
  readonly onRemoveFromChat: ((view: CommentView) => void) | undefined;
  /** Shows a version in the Versions tab; a "Fixed in vN" badge leads there. */
  readonly onShowVersion: ((version: number) => void) | undefined;
}

function CommentRow(
  props: RowActions & {
    readonly projectRef: ScopedProjectRef;
    readonly view: CommentView;
    readonly fps: EditRational;
    /** The row whose controls take Tab; the others are reached with the arrow keys. */
    readonly current: boolean;
    readonly shown: boolean;
    readonly editing: boolean;
    /** Its tag waits in the chat box, to go with the next message. */
    readonly tagged: boolean;
    /** It is in a message that waits for the assistant to finish its current work. */
    readonly queued: boolean;
    readonly onCurrent: () => void;
  },
) {
  const { view, fps } = props;
  const { comment } = view;
  const time = timeOf(view, fps);
  const name = nameOf(view, fps);
  const statusLine = statusLineOf(view);
  const tabIndex = props.current ? 0 : -1;
  // One the assistant left open can be reopened, so its note can be changed and sent again.
  const reopenable =
    comment.state === "resolved" || comment.state === "dismissed" || leftOpenOf(view) !== undefined;
  // An open comment whose tag waits in the chat box is on its way; without one it is "Not sent".
  const inChat = comment.state === "open" && time !== null && props.tagged;
  const inQueue = comment.state === "open" && !inChat && props.queued;
  const stateWords = inChat ? IN_CHAT_WORDS : inQueue ? IN_QUEUE_WORDS : stateWordsOf(view);
  // A cut comment put aside says so; one waiting still says it was cut (S7V-123).
  const dismissedCut = time === null && comment.state === "dismissed";
  const badgeVariant = dismissedCut
    ? "secondary"
    : time === null || leftOpenOf(view) !== undefined
      ? "warning"
      : inQueue
        ? "info"
        : STATE_BADGE[comment.state];
  const badgeWords = dismissedCut ? STATE_WORDS.dismissed : time === null ? "Cut" : stateWords;
  const fixedIn =
    time !== null && comment.state === "resolved" && props.onShowVersion !== undefined
      ? view.fixedInVersion
      : undefined;
  // The whole line in a tooltip, only when the row cuts it: a note that shows whole needs none.
  const statusElement = useRef<HTMLSpanElement | null>(null);
  const [wholeLineOpen, setWholeLineOpen] = useState(false);
  return (
    <div
      role="listitem"
      data-comment={comment.id}
      data-shown={props.shown}
      // 60 px, whatever it holds, so the tabs show whole rows. The note's button takes the row's
      // whole height, so a press anywhere on its text shows the comment (S7V-123).
      className="flex min-h-15 items-start gap-2 rounded-md px-2 hover:bg-accent data-[shown=true]:bg-muted/60"
      onFocus={props.onCurrent}
    >
      <CommentThumb
        projectRef={props.projectRef}
        view={view}
        name={name}
        tabIndex={tabIndex}
        onOpen={(url) => props.onOpenPicture(view, url)}
      />
      {props.editing ? (
        <NoteEditor
          name={name}
          initial={comment.note}
          onSave={(note) => props.onSaveNote(view, note)}
          onCancel={props.onCancelEdit}
        />
      ) : (
        <>
          <div className="relative flex min-w-0 flex-1 flex-col items-start self-stretch">
            <Tooltip
              open={wholeLineOpen}
              onOpenChange={(open) => setWholeLineOpen(open && isCut(statusElement.current))}
            >
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-comment-main
                    tabIndex={tabIndex}
                    aria-label={
                      time === null
                        ? `${commentLabel(view, fps)}. ${dismissedCut ? `${badgeWords}. ` : ""}${statusLine ?? ""}`
                        : `Go to ${name}: ${comment.note}. ${stateWords}${statusLine === null ? "" : `. ${statusLine}`}`
                    }
                    aria-current={props.shown ? "true" : undefined}
                    // 4 px inside, so the focus ring clears the text (S7V-123).
                    className="flex w-full min-w-0 flex-1 cursor-pointer flex-col items-start rounded-sm p-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    onClick={() => props.onShow(view)}
                  >
                    <span className="flex max-w-full items-center gap-1.5 text-sm leading-4">
                      {time === null ? null : (
                        <span className="shrink-0 font-medium tabular-nums">{time}</span>
                      )}
                      {/* A badge that is a button of its own is drawn over this one's place. */}
                      <span
                        className={fixedIn === undefined ? "contents" : "invisible inline-flex"}
                      >
                        <Badge variant={badgeVariant} size="sm">
                          {badgeWords}
                        </Badge>
                      </span>
                    </span>
                    {/* With a status line under it the note keeps to one line, so the row fits the tab. */}
                    <span
                      className={cn(
                        "max-w-full text-sm wrap-anywhere",
                        statusLine === null ? "line-clamp-2 leading-4.5" : "line-clamp-1",
                      )}
                    >
                      {comment.note}
                    </span>
                    {statusLine === null ? null : (
                      <span
                        ref={statusElement}
                        data-comment-status
                        className="line-clamp-1 max-w-full text-xs text-muted-foreground"
                      >
                        {statusLine}
                      </span>
                    )}
                  </button>
                }
              />
              <TooltipPopup side="top">
                <span className="block max-w-80 text-start wrap-anywhere">{statusLine}</span>
              </TooltipPopup>
            </Tooltip>
            {fixedIn === undefined ? null : (
              // Over the first line, in the badge's own place: a button cannot sit inside a button.
              <span className="pointer-events-none absolute top-1 left-1 flex max-w-full items-center gap-1.5 text-sm leading-4">
                <span aria-hidden className="invisible shrink-0 font-medium tabular-nums">
                  {time}
                </span>
                <span className="pointer-events-auto inline-flex">
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        // The badge is 16 px tall; the button around it gives the press 28 px.
                        <button
                          type="button"
                          className="-mt-1 -mb-2 inline-flex h-7 pb-1 cursor-pointer items-center rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          tabIndex={tabIndex}
                          aria-label={`${badgeWords}. Show v${fixedIn} in Versions`}
                          onClick={() => props.onShowVersion?.(fixedIn)}
                        >
                          <Badge variant={badgeVariant} size="sm">
                            {badgeWords}
                          </Badge>
                        </button>
                      }
                    />
                    <TooltipPopup side="top">{`Show v${fixedIn} in Versions`}</TooltipPopup>
                  </Tooltip>
                </span>
              </span>
            )}
          </div>
          <div className="mt-1 flex shrink-0 items-center gap-0.5">
            {comment.state === "open" &&
            time !== null &&
            !props.tagged &&
            !inQueue &&
            props.onAddToChat !== undefined ? (
              <IconAction
                label={`Add the ${name} to chat`}
                tabIndex={tabIndex}
                onClick={() => props.onAddToChat?.(view)}
              >
                <MessageSquareShareIcon aria-hidden />
              </IconAction>
            ) : null}
            {inChat && props.onRemoveFromChat !== undefined ? (
              <IconAction
                label={`Take the ${name} out of chat`}
                tabIndex={tabIndex}
                onClick={() => props.onRemoveFromChat?.(view)}
              >
                <MessageSquareOffIcon aria-hidden />
              </IconAction>
            ) : null}
            {/* A queued message already carries the note as it was, so it is not edited then. */}
            {comment.state === "open" && !inQueue ? (
              <IconAction
                label={`Edit ${name}`}
                tabIndex={tabIndex}
                onClick={() => props.onEdit(view)}
              >
                <PencilIcon aria-hidden />
              </IconAction>
            ) : null}
            {reopenable ? (
              <IconAction
                label={`Reopen ${name}`}
                tabIndex={tabIndex}
                onClick={() => props.onReopen(view)}
              >
                <RotateCcwIcon aria-hidden />
              </IconAction>
            ) : null}
            {comment.state === "dismissed" ? null : (
              <IconAction
                label={`Dismiss ${name}`}
                tabIndex={tabIndex}
                onClick={() => props.onDismiss(view)}
              >
                <ArchiveIcon aria-hidden />
              </IconAction>
            )}
            <IconAction
              label={`Delete ${name}`}
              tabIndex={tabIndex}
              onClick={() => props.onDelete(view)}
            >
              <Trash2Icon aria-hidden />
            </IconAction>
          </div>
        </>
      )}
    </div>
  );
}

export function CommentsTab(props: {
  readonly projectRef: ScopedProjectRef;
  readonly state: ProjectCommentsState;
  /** The edit's rate, for each comment's time. */
  readonly fps: EditRational;
  /** The comment whose marks the player shows. */
  readonly shownId: string | null;
  /** Jumps to the comment's moment and shows its marks; a cut comment only shows as chosen. */
  readonly onShow: (view: CommentView) => void;
  /** The comments tagged in the chat box now (S7V-084). */
  readonly taggedIds?: ReadonlySet<string> | undefined;
  /** Tags a comment in the chat box again after its tag was removed. */
  readonly onAddToChat?: ((view: CommentView) => void) | undefined;
  readonly onRemoveFromChat?: ((view: CommentView) => void) | undefined;
  /** The comments in messages that wait in this chat's queue. */
  readonly queuedIds?: ReadonlySet<string> | undefined;
  /** Opens the Versions tab at a version. */
  readonly onShowVersion?: ((version: number) => void) | undefined;
}) {
  const { projectRef, state, fps } = props;
  const { environmentId, projectId } = projectRef;
  const update = useAtomCommand(commentEnvironment.update, { reportFailure: false });
  const remove = useAtomCommand(commentEnvironment.remove, { reportFailure: false });
  const reopen = useAtomCommand(commentEnvironment.reopen, { reportFailure: false });
  const dismiss = useAtomCommand(commentEnvironment.dismiss, { reportFailure: false });
  const [editing, setEditing] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [picture, setPicture] = useState<{
    readonly view: CommentView;
    readonly url: string;
  } | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  // The row that takes focus once the list shows what an action did. An action unmounts the
  // control that was pressed; without this focus falls to the page, and the next C or S is
  // typed into the chat. After a delete (`gone`) it is the row that follows, or the empty line.
  const focusNext = useRef<{ readonly row: string | null; readonly gone?: string } | null>(null);
  const mainOf = (id: string) =>
    root.current?.querySelector<HTMLElement>(`[data-comment="${id}"] [data-comment-main]`) ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus, outside React, after the render that shows an action's result; it has no dependencies because the result arrives with a later snapshot
  useLayoutEffect(() => {
    const want = focusNext.current;
    if (want === null || root.current === null) return;
    if (want.gone !== undefined && mainOf(want.gone) !== null) return;
    const target =
      (want.row === null ? null : mainOf(want.row)) ??
      (want.gone === undefined
        ? null
        : (root.current.querySelector<HTMLElement>("[data-comment-main]") ??
          root.current.querySelector<HTMLElement>("[data-comments-empty]")));
    if (target === null) return;
    focusNext.current = null;
    target.focus({ preventScroll: want.gone === undefined });
  });

  if (state._tag === "loading") {
    return (
      <div className="flex h-full items-center justify-center" role="status">
        <Spinner aria-label="Loading comments" />
      </div>
    );
  }
  if (state._tag === "unavailable") {
    return (
      <p role="status" className={LINE_CLASS}>
        {state.message}
      </p>
    );
  }

  const comments = commentsInTimelineOrder(state.snapshot.comments);
  const currentId = comments.some((view) => view.comment.id === current)
    ? current
    : (comments[0]?.comment.id ?? null);

  const failed = (title: string, error: unknown) =>
    toastManager.add({
      type: "error",
      title,
      description: commentsErrorOf(error)?.message ?? "Try again.",
    });
  const input = (view: CommentView) => ({
    environmentId,
    input: { projectId, commentId: view.comment.id },
  });
  /** Back from the note's editor to the row it belongs to. */
  const leaveNote = (view: CommentView) => {
    focusNext.current = { row: view.comment.id };
    setEditing(null);
  };
  const saveNote = async (view: CommentView, note: string) => {
    const result = await update({
      environmentId,
      input: { projectId, commentId: view.comment.id, note },
    });
    if (result._tag === "Failure") {
      failed("Couldn't save the note", squashAtomCommandFailure(result));
      return;
    }
    leaveNote(view);
  };
  const run = async (command: typeof reopen, view: CommentView, title: string) => {
    // The pressed button goes away with the comment's state; its row stays, and keeps focus.
    mainOf(view.comment.id)?.focus({ preventScroll: true });
    const result = await command(input(view));
    if (result._tag === "Failure") failed(title, squashAtomCommandFailure(result));
  };
  const deleteComment = async (view: CommentView) => {
    const confirmed =
      (await requestConfirmDialog(
        `Delete this comment? "${view.comment.note.slice(0, 80)}" Your edit is not changed.`,
        { variant: "destructive", confirmLabel: "Delete" },
      )) ?? false;
    if (!confirmed) return;
    const at = comments.indexOf(view);
    const neighbour = comments[at + 1] ?? comments[at - 1];
    focusNext.current = { gone: view.comment.id, row: neighbour?.comment.id ?? null };
    const result = await remove(input(view));
    if (result._tag === "Failure") {
      focusNext.current = null;
      failed("Couldn't delete the comment", squashAtomCommandFailure(result));
    }
  };
  /** Up and Down move between rows; Tab then walks the current row's own controls. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.target instanceof HTMLTextAreaElement) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-comment-main]")];
    const at = rows.findIndex((row) =>
      row.closest("[data-comment]")?.contains(event.target as Node),
    );
    const next = rows[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      {/* The warning scrolls with the rows, so it never takes the list's only row for good. */}
      {/* Scrolled to a row, the list keeps the 2 px above it, so its focus ring shows whole. */}
      <div className="flex min-h-0 flex-1 scroll-pt-0.5 flex-col gap-1 overflow-y-auto">
        {state.snapshot.warning === undefined ? null : (
          <Alert variant="warning" role="status">
            <TriangleAlertIcon aria-hidden />
            <AlertDescription>{COMMENTS_DAMAGED_TEXT}</AlertDescription>
          </Alert>
        )}
        {comments.length === 0 ? (
          <p data-comments-empty tabIndex={-1} className={LINE_CLASS}>
            {COMMENTS_EMPTY_TEXT}
          </p>
        ) : (
          <div
            role="list"
            aria-label="Comments"
            // The first row's focus ring shows whole (S7V-123); rows are 60 px and gaps 2, so
            // this keeps the list at whole 62 px rows.
            className="flex shrink-0 flex-col gap-0.5 pt-0.5"
            onKeyDown={onKeyDown}
          >
            {comments.map((view) => (
              <CommentRow
                key={view.comment.id}
                projectRef={projectRef}
                view={view}
                fps={fps}
                current={view.comment.id === currentId}
                shown={view.comment.id === props.shownId}
                editing={view.comment.id === editing}
                tagged={props.taggedIds?.has(view.comment.id) ?? false}
                queued={props.queuedIds?.has(view.comment.id) ?? false}
                onAddToChat={
                  props.onAddToChat === undefined
                    ? undefined
                    : (target) => {
                        // The button goes away with the tag's return; its row keeps focus.
                        mainOf(target.comment.id)?.focus({ preventScroll: true });
                        props.onAddToChat?.(target);
                      }
                }
                onRemoveFromChat={
                  props.onRemoveFromChat === undefined
                    ? undefined
                    : (target) => {
                        mainOf(target.comment.id)?.focus({ preventScroll: true });
                        props.onRemoveFromChat?.(target);
                      }
                }
                onCurrent={() => setCurrent(view.comment.id)}
                onShow={props.onShow}
                onEdit={(target) => setEditing(target.comment.id)}
                onSaveNote={(target, note) => void saveNote(target, note)}
                onCancelEdit={() => leaveNote(view)}
                onReopen={(target) => void run(reopen, target, "Couldn't reopen the comment")}
                onDismiss={(target) => void run(dismiss, target, "Couldn't dismiss the comment")}
                onDelete={(target) => void deleteComment(target)}
                onOpenPicture={(target, url) => setPicture({ view: target, url })}
                onShowVersion={props.onShowVersion}
              />
            ))}
          </div>
        )}
      </div>
      <Dialog open={picture !== null} onOpenChange={(open) => !open && setPicture(null)}>
        {picture === null ? null : (
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{nameOf(picture.view, fps).replace(/^c/, "C")}</DialogTitle>
              <DialogDescription>{picture.view.comment.note}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <img
                src={picture.url}
                alt={`The frame of the ${nameOf(picture.view, fps)}, with its marks`}
                className="mx-auto max-h-[60vh] max-w-full rounded-sm"
              />
            </DialogPanel>
          </DialogPopup>
        )}
      </Dialog>
    </div>
  );
}
