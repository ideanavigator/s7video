// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import {
  PROJECT_COLOUR_COUNT,
  projectColourIndex,
  projectColourVariable,
} from "./projectColour.ts";

describe("projectColour", () => {
  it("project colour should be stable for the same id", () => {
    // Pinned values: a change here recolours every existing project.
    expect(projectColourVariable("a")).toBe(`var(--project-${projectColourIndex("a") + 1})`);
    expect(
      ["a", "b", "project-render", "7f9c2ba4-e88f-11ee-a951-0242ac120002"].map(projectColourIndex),
    ).toMatchInlineSnapshot(`
      [
        4,
        5,
        1,
        5,
      ]
    `);
  });

  it("should spread many projects over every colour", () => {
    const counts = Array.from({ length: PROJECT_COLOUR_COUNT }, () => 0);
    for (let index = 0; index < 400; index++) counts[projectColourIndex(`project-${index}`)]! += 1;
    for (const count of counts) expect(count).toBeGreaterThan(25);
  });

  it("should give an empty id a colour", () => {
    expect(projectColourIndex("")).toBeGreaterThanOrEqual(0);
    expect(projectColourIndex("")).toBeLessThan(PROJECT_COLOUR_COUNT);
  });
});
