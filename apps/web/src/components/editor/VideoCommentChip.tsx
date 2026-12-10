// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A comment's tag in the chat (S7V-084): in the chat box before it is sent, and in the creator's
 * own message afterwards. Hovering or focusing it shows the picture with the marks and the whole
 * note; pressing it shows the comment in the Editor.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, VideoCommentContextRecord } from "@t3tools/contracts";
import { videoCommentClock } from "@t3tools/shared/videoCommentContext";
import { MessageSquareIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import { useCommentCommand } from "../../editor/commentCommand";
import { useCommentStillLoader } from "../../editor/commentStill";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ComposerContextActionsContext } from "../composerContextPresentation";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const HOVER_DELAY_MS = 350;
/** The card's width: the picture at 240 px, as the ticket's hover card. */
const CARD_CLASS = "flex w-60 max-w-60 flex-col gap-1.5 p-1 text-start";

function CommentCard(props: {
  readonly record: VideoCommentContextRecord;
  readonly environmentId: EnvironmentId | null;
  /** The picture the message carries, when it does. */
  readonly sentPictureUrl?: string | null | undefined;
  readonly canShow: boolean;
  /** In the chat box, where the tag can still be taken out. */
  readonly removable: boolean;
}) {
  const { record, environmentId, sentPictureUrl } = props;
  const loadStill = useStableCallback(useCommentStillLoader());
  // undefined: still looking; null: this comment has no picture to show.
  const [stored, setStored] = useState<string | null | undefined>(undefined);
  const wantsStored = sentPictureUrl == null && environmentId !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the picture from the comment store (an RPC, outside React) when the card opens; the card is only mounted while it shows
  useEffect(() => {
    if (!wantsStored || environmentId === null) return;
    let live = true;
    void loadStill(scopeProjectRef(environmentId, record.projectId), record.commentId).then(
      (url) => (live ? setStored(url) : undefined),
    );
    return () => {
      live = false;
    };
  }, [wantsStored, environmentId, record.projectId, record.commentId, loadStill]);
  const url = sentPictureUrl ?? (wantsStored ? stored : null);
  return (
    <span className={CARD_CLASS} data-testid="video-comment-card">
      {url == null ? null : (
        <img
          src={url}
          alt={`The frame at ${videoCommentClock(record.timecode)}, with the marks`}
          className="max-h-60 w-full rounded-sm bg-muted object-contain"
        />
      )}
      <span className="font-medium tabular-nums">
        {videoCommentClock(record.timecode)}
        {record.originalTimecode === undefined ? null : (
          <span className="font-normal text-muted-foreground">
            {` · was ${videoCommentClock(record.originalTimecode)}`}
          </span>
        )}
      </span>
      <span className="whitespace-pre-wrap wrap-anywhere">{record.note}</span>
      {/* The card may still show the stored picture; say what the assistant has of it. */}
      {record.stillRemoved === true ? (
        <span className="text-muted-foreground">
          You took this picture out of the message, so the assistant does not get it.
        </span>
      ) : record.stillLeftOut === true ? (
        <span className="text-muted-foreground">
          This message went without the picture. The assistant can ask for it while it works on this
          comment.
        </span>
      ) : url === null && record.stillContextId === undefined ? (
        <span className="text-muted-foreground">No picture</span>
      ) : null}
      {props.canShow ? (
        <span className="text-muted-foreground">Click to show it in the Editor</span>
      ) : null}
      {props.removable ? (
        <span className="text-muted-foreground">Backspace takes it out of this message</span>
      ) : null}
    </span>
  );
}

export function VideoCommentChip(props: {
  readonly record: VideoCommentContextRecord;
  /** A sent message's chip: its environment, what a copy carries, and its picture. */
  readonly sent?:
    | {
        readonly environmentId: EnvironmentId;
        readonly copyMarkdown: string;
        readonly pictureUrl: string | null;
      }
    | undefined;
}) {
  const { record, sent } = props;
  const composer = use(ComposerContextActionsContext);
  const environmentId = sent?.environmentId ?? composer.environmentId;
  const show = useCommentCommand((state) => state.show);
  const canShow = show !== null;
  const name = `Comment at ${videoCommentClock(record.timecode)}: ${record.note}`;
  // The chat box draws its tags inside the text editor, where the tooltip's own hover does not
  // open it; the pointer is followed here instead. Focus still opens it through the tooltip.
  const [open, setOpen] = useState(false);
  // In the chat box the tag is taken out like a word. The text editor only deletes what it has
  // selected, so a focused tag answers Backspace and Delete itself, before the editor sees them.
  const remove = sent === undefined ? composer.removeExtraContext : undefined;
  const followPointer = (element: HTMLElement | null) => {
    if (element === null) return undefined;
    let timer: number | undefined;
    const takeOut = (event: KeyboardEvent) => {
      if (remove === undefined || (event.key !== "Backspace" && event.key !== "Delete")) return;
      event.preventDefault();
      event.stopPropagation();
      remove(record.contextId);
    };
    const enter = () => {
      timer = window.setTimeout(() => setOpen(true), HOVER_DELAY_MS);
    };
    const leave = () => {
      window.clearTimeout(timer);
      setOpen(false);
    };
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("keydown", takeOut);
    return () => {
      window.clearTimeout(timer);
      element.removeEventListener("keydown", takeOut);
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", leave);
    };
  };
  // The outer span fills the line, so the next tag or the typed words start on their own line;
  // the tag inside is as wide as its words, so only they are pressed, not the whole line.
  return (
    <span className="inline-flex w-full min-w-0">
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger
          render={
            <ContextChip
              ref={followPointer}
              kind="video"
              data-video-comment={record.commentId}
              data-markdown-copy={sent?.copyMarkdown}
              aria-label={canShow ? `${name}. Show it in the Editor` : name}
              {...(canShow
                ? {
                    render: <button type="button" />,
                    onClick: () => show(record.projectId, record.commentId),
                  }
                : { tabIndex: 0 })}
              // Tab passes the chat box's tags by (a dozen would be a dozen stops); they are
              // reached with a click or, as text, with the arrow keys.
              {...(sent === undefined ? { tabIndex: -1 } : {})}
            >
              {/* Beside the first line when the words wrap, not between the lines. */}
              <MessageSquareIcon aria-hidden className="mt-[0.1em] self-start!" />
              {/* The label is 46 characters at most, so three lines always hold all of it. */}
              <ContextChipLabel className="line-clamp-3 text-start whitespace-normal">
                {record.label}
              </ContextChipLabel>
            </ContextChip>
          }
        />
        <TooltipPopup side="top">
          <CommentCard
            record={record}
            environmentId={environmentId}
            sentPictureUrl={sent === undefined ? undefined : sent.pictureUrl}
            canShow={canShow}
            removable={remove !== undefined}
          />
        </TooltipPopup>
      </Tooltip>
    </span>
  );
}
