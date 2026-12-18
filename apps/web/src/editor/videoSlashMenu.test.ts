// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { videoSkillsFirst } from "./videoSlashMenu";

describe("videoSkillsFirst (S7V-102)", () => {
  it("puts the video skills first and keeps every other item in its order", () => {
    const items = [
      { type: "slash-command", id: "model" },
      { type: "skill", id: "review", skill: { name: "review" } },
      { type: "skill", id: "captions", skill: { name: "video:captions" } },
      { type: "slash-command", id: "plan" },
      { type: "skill", id: "cut", skill: { name: "video:cut-pauses" } },
    ];
    expect(videoSkillsFirst(items).map((item) => item.id)).toEqual([
      "captions",
      "cut",
      "model",
      "review",
      "plan",
    ]);
  });
});
