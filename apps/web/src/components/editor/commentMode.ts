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
  type ScopedProjectRef,
} from "@t3tools/contracts";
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
  /** The edit revision on screen, or null while the edit can't take a comment. */
  readonly revision: number | null;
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
  const latestRevision = useStableCallback(() => input.revision);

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

  const start = () => {
    if (draft !== null || input.revision === null) return;
    const frame = requestPlayerPause(projectKey) ?? rememberedPlayerFrame(projectKey);
    setDraft({
      frame,
      baseRevision: input.revision,
      still: { _tag: "loading" },
      shapes: [],
      tool: "box",
      note: "",
      saving: false,
      message: null,
    });
    void loadStill(frame);
  };

  const close = () => {
    request.current += 1;
    setDraft(null);
    input.onClosed();
  };

  const save = async () => {
    const current = draft;
    const note = current?.note.trim() ?? "";
    if (current === null || current.saving || note === "") return;
    change((now) => ({ ...now, saving: true, message: null }));
    const { still } = current;
    const burned =
      still._tag === "ready"
        ? await burnMarks({ ...still, shapes: current.shapes, colour: markColour() })
        : null;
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
