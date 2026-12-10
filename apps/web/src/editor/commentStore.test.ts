// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import {
  type CommentId,
  CommentsError,
  type CommentsSnapshot,
  type CommentState,
  type CommentView,
  ProjectId,
} from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  commentsErrorOf,
  commentsInTimelineOrder,
  commentsStateOf,
  waitingCommentCount,
} from "./commentStore";

const snapshot: CommentsSnapshot = { revision: 2, editRevision: 7, comments: [] };

describe("commentsStateOf", () => {
  it("shows the list once it arrives and keeps a damaged-file warning with it", () => {
    expect(commentsStateOf(AsyncResult.initial())).toEqual({ _tag: "loading" });
    const warned = { ...snapshot, warning: "The saved comments could not be read." };
    expect(commentsStateOf(AsyncResult.success(warned))).toEqual({
      _tag: "ready",
      snapshot: warned,
    });
  });

  it("shows the server's plain reason when comments are unavailable", () => {
    const error = new CommentsError({
      projectId: ProjectId.make("project"),
      reason: "unsupported-version",
      explanation: "These comments were saved by a newer version of the app.",
    });
    expect(commentsStateOf(AsyncResult.failure(Cause.fail(error)))).toEqual({
      _tag: "unavailable",
      message: "These comments were saved by a newer version of the app.",
    });
    expect(commentsStateOf(AsyncResult.failure(Cause.fail(new Error("socket closed"))))).toEqual({
      _tag: "unavailable",
      message: "Comments could not be loaded.",
    });
  });
});

const view = (
  id: string,
  frame: number | null,
  state: CommentState,
  createdAt = 0,
): CommentView => ({
  comment: {
    id: id as CommentId,
    createdAt,
    author: "you",
    note: id,
    anchor: {
      mediaId: "cam",
      itemId: "a",
      sourceFrame: 0,
      fps: { num: 30, den: 1 },
      timelineFrame: 0,
      copiesAtCreation: [],
    },
    state,
  },
  place: frame === null ? { cut: true } : { timelineFrame: frame, itemId: "a" },
});

// S7V-083
describe("the Comments tab's list", () => {
  const comments = [
    view("late", 600, "sent"),
    view("cut-open", null, "open", 2),
    view("early", 30, "open"),
    view("same-frame-newer", 30, "resolved", 5),
    view("cut-older", null, "dismissed", 1),
    view("put-aside", 90, "dismissed"),
  ];

  it("runs along the timeline, oldest first on one frame, with cut comments last", () => {
    expect(commentsInTimelineOrder(comments).map((entry) => entry.comment.id)).toEqual([
      "early",
      "same-frame-newer",
      "put-aside",
      "late",
      "cut-older",
      "cut-open",
    ]);
  });

  it("counts the comments still waiting for an answer on a moment that still plays", () => {
    expect(waitingCommentCount(comments)).toBe(2);
    expect(waitingCommentCount([])).toBe(0);
  });

  it("reads a refused request's reason, and nothing from any other failure", () => {
    const error = new CommentsError({
      projectId: ProjectId.make("project"),
      reason: "edit-changed",
      explanation: "The edit changed while you were writing.",
    });
    expect(commentsErrorOf(error)).toEqual({
      reason: "edit-changed",
      message: "The edit changed while you were writing.",
    });
    expect(commentsErrorOf(new Error("socket closed"))).toBeNull();
  });
});
