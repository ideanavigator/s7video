// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import {
  leastUsedProjectColour,
  PROJECT_COLOUR_COUNT,
  projectColour,
  projectColourVariable,
} from "./projectColour.ts";

describe("projectColour", () => {
  it("project colour should be stable for the same id", () => {
    expect(projectColourVariable({ id: "a", colour: 3 })).toBe("var(--project-3)");
    // Projects without a stored colour: pinned values, as a change recolours them.
    expect(
      ["a", "b", "project-render", "7f9c2ba4-e88f-11ee-a951-0242ac120002"].map((id) =>
        projectColour({ id }),
      ),
    ).toEqual([5, 6, 2, 6]);
  });

  it("should fall back to the id for a colour outside the palette", () => {
    for (const colour of [0, PROJECT_COLOUR_COUNT + 1, 2.5]) {
      expect(projectColour({ id: "a", colour })).toBe(projectColour({ id: "a" }));
    }
  });

  it("should give new projects the least-used colour, so the first eight never share", () => {
    const used: number[] = [];
    for (let index = 0; index < PROJECT_COLOUR_COUNT; index++) {
      used.push(leastUsedProjectColour(used));
    }
    expect(used).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(leastUsedProjectColour([...used, 1, 2])).toBe(3);
    // A deleted project's colour comes back first.
    expect(leastUsedProjectColour([1, 2, 4, 5, 6, 7, 8, null])).toBe(3);
  });
});
