// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Comment mode (S7V-083): the player pauses, the frame under the playhead is fetched as the export
 * draws it, and the creator marks it and types a note. Saving burns the marks into the picture
 * and makes one comment; it never touches the edit. The picture is asked for once per attempt:
 * a slow or failed one (a frame far into a camcorder clip can take 25 s) saves the note alone.
 */
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  COMMENT_STILL_MAX_BYTES,
  type CommentShape,
  type CommentView,
  type EditDocument,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { anchorTimelineOf, commentAnchorAt } from "@t3tools/shared/commentAnchors";
import { useRef, useState } from "react";

import { burnMarks, COMMENT_MARKS_MAX, type MarkTool } from "../../editor/commentMarks";
import { commentEnvironment, commentsErrorOf } from "../../editor/commentStore";
import { rememberedPlayerFrame, requestPlayerPause } from "../../editor/editStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { type CommentStillState, MARKS_FULL_TEXT, STILL_FAILED_TEXT } from "./CommentLayer";

export interface CommentDraft {
  /** The edit frame the comment is on. */
  readonly frame: number;
  /** The edit revision that frame was read in. */
  readonly baseRevision: number;
  readonly still: CommentStillState;
  readonly shapes: ReadonlyArray<CommentShape>;
  readonly tool: MarkTool;
  readonly note: string;
  readonly saving: boolean;
  readonly message: string | null;
}

export const SAVED_WITHOUT_PICTURE = "Comment saved without a picture";
/** A comment needs a clip under it (the store's own rule); said at C, before anything is drawn. */
export const NO_CLIP_TITLE = "There is no clip at this moment";
export const NO_CLIP_TEXT = "Move to a moment with a clip, then comment there.";
const SAVE_FAILED_TEXT = "Couldn't save the comment. Try again.";
const STILL_BASE64_MAX = Math.ceil(COMMENT_STILL_MAX_BYTES / 3) * 4;

/** The marks' colour as the page shows it, for the canvas that burns them in. */
function markColour(): string {
  const marks = document.querySelector("[data-comment-marks]");
  return getComputedStyle(marks ?? document.documentElement).color;
}

export function useCommentMode(input: {
  readonly projectRef: ScopedProjectRef;
  readonly projectKey: string;
  /** The edit on screen, or null while it can't take a comment. */
  readonly edit: { readonly revision: number; readonly document: EditDocument } | null;
  readonly onSaved: (view: CommentView) => void;
  /** Comment mode ended, saved or not. */
  readonly onClosed: () => void;
}) {
  const { projectRef, projectKey } = input;
  const { environmentId, projectId } = projectRef;
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const frameStill = useAtomCommand(commentEnvironment.frameStill, { reportFailure: false });
  const create = useAtomCommand(commentEnvironment.create, { reportFailure: false });
  // Only the newest picture request lands; leaving comment mode drops whatever is on its way.
  const request = useRef(0);
  // One number per comment being written: a save that comes back after its comment was left
  // (Esc, or a new comment started) changes nothing.
  const opened = useRef(0);
  const latestRevision = useStableCallback(() => input.edit?.revision ?? null);

  const change = (next: (current: CommentDraft) => CommentDraft) =>
    setDraft((current) => (current === null ? null : next(current)));

  const loadStill = async (frame: number) => {
    const token = ++request.current;
    const result = await frameStill({ environmentId, input: { projectId, timelineFrame: frame } });
    if (token !== request.current) return;
    change((current) =>
      result._tag === "Success"
        ? { ...current, still: { _tag: "ready", ...result.value } }
        : { ...current, still: { _tag: "failed" }, message: STILL_FAILED_TEXT },
    );
  };

  /** Starts a comment on the frame under the playhead; false when there is nothing to start. */
  const start = (): boolean => {
    if (draft !== null || input.edit === null) return false;
    const frame = requestPlayerPause(projectKey) ?? rememberedPlayerFrame(projectKey);
    if (commentAnchorAt(anchorTimelineOf(input.edit.document), frame) === undefined) {
      toastManager.add({ type: "info", title: NO_CLIP_TITLE, description: NO_CLIP_TEXT });
      return false;
    }
    opened.current += 1;
    setDraft({
      frame,
      baseRevision: input.edit.revision,
      still: { _tag: "loading" },
      shapes: [],
      tool: "box",
      note: "",
      saving: false,
      message: null,
    });
    void loadStill(frame);
    return true;
  };

  const close = () => {
    request.current += 1;
    opened.current += 1;
    setDraft(null);
    input.onClosed();
  };

  const save = async () => {
    const current = draft;
    const note = current?.note.trim() ?? "";
    if (current === null || current.saving || note === "") return;
    change((now) => ({ ...now, saving: true, message: null }));
    const { still } = current;
    const mine = opened.current;
    const burned =
      still._tag === "ready"
        ? await burnMarks({ ...still, shapes: current.shapes, colour: markColour() })
        : null;
    // Left while the picture was being made: nothing is saved.
    if (mine !== opened.current) return;
    const stillPng = burned !== null && burned.length <= STILL_BASE64_MAX ? burned : undefined;
    const result = await create({
      environmentId,
      input: {
        projectId,
        timelineFrame: current.frame,
        baseRevision: current.baseRevision,
        note,
        ...(current.shapes.length === 0 ? {} : { annotation: current.shapes }),
        ...(stillPng === undefined ? {} : { stillPng }),
      },
    });
    // Left while the store was answering: a comment it already made is in the list, and the
    // Editor stays where the creator took it.
    if (mine !== opened.current) return;
    if (result._tag === "Failure") {
      const error = commentsErrorOf(squashAtomCommandFailure(result));
      const revision = latestRevision();
      if (error?.reason === "edit-changed" && revision !== null) {
        // The edit moved on: the frame is read again in the edit as it is now, once.
        change((now) => ({
          ...now,
          saving: false,
          baseRevision: revision,
          still: { _tag: "loading" },
          message: error.message,
        }));
        void loadStill(current.frame);
        return;
      }
      change((now) => ({ ...now, saving: false, message: error?.message ?? SAVE_FAILED_TEXT }));
      return;
    }
    if (result.value.comment.stillPath === undefined) {
      toastManager.add({
        type: "info",
        title: SAVED_WITHOUT_PICTURE,
        description:
          still._tag === "loading"
            ? "The frame was still on its way. Your note is saved."
            : "This frame's picture couldn't be made. Your note is saved.",
      });
    }
    close();
    input.onSaved(result.value);
  };

  return {
    draft,
    start,
    cancel: close,
    save: () => void save(),
    setNote: (note: string) => change((current) => ({ ...current, note })),
    setTool: (tool: MarkTool) => change((current) => ({ ...current, tool })),
    addShape: (shape: CommentShape) =>
      change((current) =>
        current.shapes.length >= COMMENT_MARKS_MAX
          ? current
          : { ...current, shapes: [...current.shapes, shape], message: null },
      ),
    refuseShape: () => change((current) => ({ ...current, message: MARKS_FULL_TEXT })),
    undoShape: () =>
      change((current) => ({ ...current, shapes: current.shapes.slice(0, -1), message: null })),
    clearShapes: () => change((current) => ({ ...current, shapes: [], message: null })),
  };
}
