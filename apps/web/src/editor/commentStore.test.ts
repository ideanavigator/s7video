// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { CommentsError, type CommentsSnapshot, ProjectId } from "@t3tools/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { commentsStateOf } from "./commentStore";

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
