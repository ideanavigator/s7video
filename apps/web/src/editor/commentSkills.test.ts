// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { ComposerContextRecord } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { commentSkillUnavailableText, isCommentSkillWithoutComments } from "./commentSkills";

const tag = "[0:12 cut this](t3-context://v1/video-comment/video-comment_c1)";
const record = {
  version: 1,
  kind: "video-comment",
  contextId: "video-comment_c1",
  label: "0:12 cut this",
} as unknown as ComposerContextRecord;

describe("commentSkillUnavailableText", () => {
  it("says where a comment skill works when its name is typed, and nothing for other words", () => {
    const fix =
      "Fix comments works with Claude and Codex. Here, type what you want, for example: fix these.";
    const review =
      "Review comments works with Claude and Codex. Here, type what you want, for example: tell me what you think of these.";
    expect(commentSkillUnavailableText("fix", "acpRegistry")).toBe(fix);
    expect(commentSkillUnavailableText("/Fix-Comments", "acpRegistry")).toBe(fix);
    expect(commentSkillUnavailableText("review c", "acpRegistry")).toBe(review);
    expect(commentSkillUnavailableText("comments", "acpRegistry")).toBe(
      "Fix comments and Review comments work with Claude and Codex. Here, type what you want, for example: fix these.",
    );
    // Claude and Codex get the skills: an empty menu there means something else.
    expect(commentSkillUnavailableText("fix", "claudeAgent")).toBeNull();
    expect(commentSkillUnavailableText("review", "codex")).toBeNull();
    for (const other of ["", "f", "fixx", "model", "captions", "fix comments now"]) {
      expect(commentSkillUnavailableText(other, "acpRegistry"), other).toBeNull();
    }
  });
});

describe("isCommentSkillWithoutComments", () => {
  it("holds a comment skill only when no comment is tagged in the text", () => {
    expect(isCommentSkillWithoutComments("$video:fix-comments ", [], true)).toBe(true);
    expect(isCommentSkillWithoutComments("$review-comments", [], true)).toBe(true);
    // A record whose tag was deleted from the text is not in the message.
    expect(isCommentSkillWithoutComments("$video:fix-comments be gentle", [record], true)).toBe(
      true,
    );
    expect(isCommentSkillWithoutComments(`$video:fix-comments ${tag} `, [record], true)).toBe(
      false,
    );
    // Outside a video project a skill of that name is the person's own.
    expect(isCommentSkillWithoutComments("$review-comments", [], false)).toBe(false);
    // Another skill, or no skill, is never held.
    expect(isCommentSkillWithoutComments("$video:remove-silences ", [], true)).toBe(false);
    expect(isCommentSkillWithoutComments("fix these comments please", [], true)).toBe(false);
    expect(isCommentSkillWithoutComments("$video:fix-comments-later ", [], true)).toBe(false);
  });
});
