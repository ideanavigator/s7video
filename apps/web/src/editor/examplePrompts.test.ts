// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { editorRoleOf, examplePrompts } from "./examplePrompts";

describe("examplePrompts", () => {
  it("offers the general set when no role is saved, or the saved role is unknown", () => {
    const general = ["Put my video on the timeline", "Cut the pauses", "Add captions"];
    expect(examplePrompts(editorRoleOf({}))).toEqual(general);
    expect(examplePrompts(editorRoleOf({ editorRole: "director" }))).toEqual(general);
    expect(examplePrompts(editorRoleOf({ editorRole: 3 }))).toEqual(general);
    expect(examplePrompts(editorRoleOf({ editorRole: "developer" }))).toEqual(general);
  });

  it("puts a role's own requests first", () => {
    expect(examplePrompts(editorRoleOf({ editorRole: "editor" }))[0]).toBe("Remove the silences");
    expect(examplePrompts(editorRoleOf({ editorRole: "marketer" }))[0]).toBe(
      "Make a 15 s cut for Instagram",
    );
    expect(examplePrompts(editorRoleOf({ editorRole: "creative-team" }))).toContain(
      "Add music under it",
    );
  });
});
