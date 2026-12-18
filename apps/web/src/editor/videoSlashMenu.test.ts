// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Test reads the shipped skills folder; no Effect runtime.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_VIDEO_SKILLS, videoSkillsFirst } from "./videoSlashMenu";

describe("videoSkillsFirst (S7V-102)", () => {
  it("puts Claude's video skills first and keeps every other item in its order", () => {
    const items = [
      { type: "slash-command", id: "model" },
      { type: "skill", id: "review", skill: { name: "review" } },
      { type: "skill", id: "captions", skill: { name: "video:add-captions" } },
      { type: "slash-command", id: "plan" },
      { type: "skill", id: "cut", skill: { name: "video:remove-silences" } },
    ];
    expect(videoSkillsFirst(items).map((item) => item.id)).toEqual([
      "captions",
      "cut",
      "model",
      "review",
      "plan",
    ]);
  });

  it("puts Codex's video skills first, which have no video: prefix", () => {
    const items = [
      { type: "slash-command", id: "model" },
      { type: "skill", id: "deploy", skill: { name: "deploy" } },
      { type: "skill", id: "cut", skill: { name: "remove-silences" } },
    ];
    expect(videoSkillsFirst(items).map((item) => item.id)).toEqual(["cut", "model", "deploy"]);
  });

  it("knows every skill the app ships", () => {
    const shipped = NodeFS.readdirSync(new URL("../../../server/skills/skills/", import.meta.url), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
    expect([...BUILT_IN_VIDEO_SKILLS].toSorted()).toEqual(shipped);
  });
});
