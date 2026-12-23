// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { Library, LibraryItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  addingLine,
  addSummary,
  fontFamilies,
  formatLength,
  initialOf,
  itemsIn,
  parseHex,
  projectCount,
  shows,
  weightNames,
} from "./libraryModel";

const item = (id: string, kind: LibraryItem["kind"], name = id): LibraryItem => ({
  id,
  kind,
  file: `x/${id}`,
  name,
  addedAt: "2026-12-18T10:00:00.000Z",
  meta: { bytes: 10, sha256: id },
  state: "ok",
});

describe("libraryModel", () => {
  it("groups present brand fonts by family with weights in order, named as editors say", () => {
    const font = (id: string, state: LibraryItem["state"] = "ok"): LibraryItem => ({
      ...item(id, "font"),
      file: `fonts/${id}`,
      state,
    });
    const library = {
      brand: {
        colours: [],
        logos: [],
        fonts: [
          { family: "Inter", file: "fonts/a.ttf", weight: 700 },
          { family: "Acme Display", file: "fonts/b.otf", weight: 800 },
          { family: "Inter", file: "fonts/c.ttf", weight: 400 },
          { family: "Inter", file: "fonts/d.ttf", weight: 400 },
          { family: "Gone Sans", file: "fonts/e.ttf", weight: 400 },
        ],
      },
      items: [font("a.ttf"), font("b.otf"), font("c.ttf"), font("d.ttf"), font("e.ttf", "missing")],
    } satisfies Pick<Library, "brand" | "items">;
    // A family whose files are all missing is left out: it has nothing to show or act on.
    expect(fontFamilies(library)).toEqual([
      { family: "Acme Display", weights: [800] },
      { family: "Inter", weights: [400, 700] },
    ]);
    // A search shows only the families of the matching files.
    expect(fontFamilies(library, new Set(["fonts/a.ttf"]))).toEqual([
      { family: "Inter", weights: [700] },
    ]);
    expect(weightNames([400, 700, 350])).toBe("Regular, Bold, 350");
  });

  it("filters a section's items by kind and search words", () => {
    const library = {
      items: [item("theme", "music", "Acme theme"), item("whoosh", "sound"), item("logo", "logo")],
    };
    expect(itemsIn(library, ["music", "sound"], "").map((entry) => entry.id)).toEqual([
      "theme",
      "whoosh",
    ]);
    expect(itemsIn(library, ["music", "sound"], "  ACME ").map((entry) => entry.id)).toEqual([
      "theme",
    ]);
    expect(itemsIn(library, ["template"], "")).toEqual([]);
  });

  it("shows a section under All or its own filter only", () => {
    expect(shows("all", "brand")).toBe(true);
    expect(shows("brand", "brand")).toBe(true);
    expect(shows("audio", "brand")).toBe(false);
  });

  it("says lengths, counts and initials plainly", () => {
    expect(formatLength(30_000)).toBe("0:30");
    expect(formatLength(725_400)).toBe("12:05");
    expect(formatLength(3_723_000)).toBe("1:02:03");
    expect(projectCount(1)).toBe("1 project");
    expect(projectCount(0)).toBe("0 projects");
    expect(initialOf("  acme studio")).toBe("A");
    expect(initialOf("— 9 lives")).toBe("9");
    expect(initialOf("!!!")).toBe("?");
  });

  it("reads colour codes", () => {
    expect(parseHex("1a2b3c")).toBe("#1A2B3C");
    expect(parseHex("#abc")).toBe("#AABBCC");
    expect(parseHex("#12345")).toBeNull();
    expect(parseHex("red")).toBeNull();
  });

  it("writes the adding line and the summary with what was not added", () => {
    expect(addingLine("Acme Studio", 12)).toBe("Adding 12 files to Acme Studio…");
    expect(addingLine("Acme Studio", 1)).toBe("Adding 1 file to Acme Studio…");
    expect(addingLine("Acme Studio", 0)).toBe("Adding files to Acme Studio…");
    const summary = addSummary("Acme Studio", {
      added: [item("logo", "logo"), item("theme", "music")],
      notAdded: [
        {
          path: "/Users/me/Acme drop/notes.txt",
          reason:
            "Not added: a library keeps logos, fonts, After Effects templates, music and sound effects.",
        },
      ],
    });
    expect(summary).toEqual({
      line: "Added 2 files to Acme Studio. 1 file wasn't added:",
      notAdded: [
        {
          path: "/Users/me/Acme drop/notes.txt",
          name: "notes.txt",
          reason: "A library keeps logos, fonts, After Effects templates, music and sound effects.",
        },
      ],
    });
    expect(addSummary("Acme Studio", { added: [], notAdded: [] }).line).toBe(
      "Nothing was added to Acme Studio.",
    );
  });
});
