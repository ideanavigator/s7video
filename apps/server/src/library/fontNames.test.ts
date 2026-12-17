// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Reads the repo's bundled font as a fixture.
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { bytesReader, fontFile, fontWithRecords, utf16be } from "./fontFile.testkit.ts";
import { MAX_FAMILY_CHARS, readFontNames } from "./fontNames.ts";

const INTER = NodePath.resolve(
  import.meta.dirname,
  "../../../../packages/engine/assets/fonts/Inter-Bold.ttf",
);

/** Reads `bytes` and says how many bytes the reader asked for. */
const read = (bytes: Uint8Array) =>
  Effect.gen(function* () {
    const reader = bytesReader(bytes);
    const names = yield* readFontNames(reader, bytes.byteLength);
    return { names, bytesRead: reader.bytesRead };
  });

/** Far less than the crafted files below: the reader never walks the whole file. */
const READ_LIMIT = 32 * 1024;

describe("readFontNames", () => {
  it.effect("reads family names and weights", () =>
    Effect.gen(function* () {
      expect((yield* read(NodeFS.readFileSync(INTER))).names).toEqual({
        family: "Inter",
        weight: 700,
      });
      expect((yield* read(fontFile("Northwind Grotesk", 300))).names).toEqual({
        family: "Northwind Grotesk",
        weight: 300,
      });
      expect((yield* read(new Uint8Array([0, 1, 0, 0, 0, 9]))).names).toBeUndefined();
      expect((yield* read(new TextEncoder().encode("not a font at all"))).names).toBeUndefined();
    }),
  );

  // S7V-150 review: an 852 KB font with 65,535 records of 65,535 bytes froze the server.
  it.effect("reads a bounded amount from a font with 65,535 huge name records", () =>
    Effect.gen(function* () {
      const storage = new Uint8Array(65_535).fill(0x41);
      const records = Array.from({ length: 65_535 }, () => ({ offset: 0, length: 65_535 }));
      const crafted = fontWithRecords(records, storage, 400);
      expect(crafted.byteLength).toBeGreaterThan(800_000);
      const { names, bytesRead } = yield* read(crafted);
      expect(names?.family.length).toBeLessThanOrEqual(MAX_FAMILY_CHARS);
      expect(bytesRead).toBeLessThan(READ_LIMIT);
    }),
  );

  it.effect("cuts a 65,535-byte name short", () =>
    Effect.gen(function* () {
      const storage = utf16be("Acme ".repeat(6_553));
      const { names, bytesRead } = yield* read(
        fontWithRecords([{ offset: 0, length: storage.length }], storage, 400),
      );
      expect(names?.family).toBe("Acme ".repeat(13).trim());
      expect(names!.family.length).toBeLessThanOrEqual(MAX_FAMILY_CHARS);
      expect(bytesRead).toBeLessThan(READ_LIMIT);
    }),
  );

  it.effect("skips strings outside the name table and gives up cleanly", () =>
    Effect.gen(function* () {
      const storage = utf16be("Acme Sans");
      // The first record points past the table, the second is fine.
      const fallback = yield* read(
        fontWithRecords(
          [
            { nameId: 16, offset: 60_000, length: 100 },
            { offset: 0, length: storage.length },
          ],
          storage,
          400,
        ),
      );
      expect(fallback.names?.family).toBe("Acme Sans");
      const outside = yield* read(fontWithRecords([{ offset: 60_000, length: 100 }], storage, 400));
      expect(outside.names).toBeUndefined();
      // A declared count far past the table is refused rather than read.
      const lying = yield* read(
        fontWithRecords([{ offset: 0, length: storage.length }], storage, 400, 900),
      );
      expect(lying.names).toBeUndefined();
      // A name table that claims to sit past the end of the file.
      const truncated = fontFile("Acme Sans", 400).slice(0, 60);
      expect((yield* read(truncated)).names).toBeUndefined();
    }),
  );

  // Re-check R1: the cut never leaves half an emoji behind.
  it.effect("cuts a long name without splitting an emoji", () =>
    Effect.gen(function* () {
      const storage = utf16be(`${"A".repeat(63)}\u{1F600}`);
      const cut = yield* read(
        fontWithRecords([{ offset: 0, length: storage.length }], storage, 400),
      );
      expect(cut.names?.family).toBe("A".repeat(63));
      const short = utf16be("Acme \u{1F600}");
      const whole = yield* read(fontWithRecords([{ offset: 0, length: short.length }], short, 400));
      expect(whole.names?.family).toBe("Acme \u{1F600}");
    }),
  );

  it.effect("strips NUL and control characters and clamps the weight", () =>
    Effect.gen(function* () {
      const storage = utf16be("\u0000Acme\u0000\u0007 Sans\n\u2028");
      const { names } = yield* read(
        fontWithRecords([{ offset: 0, length: storage.length }], storage, 8_080),
      );
      expect(names).toEqual({ family: "Acme Sans", weight: 1_000 });
      const blank = utf16be("\u0000\u0000\u0001");
      expect(
        (yield* read(fontWithRecords([{ offset: 0, length: blank.length }], blank, 400))).names,
      ).toBeUndefined();
      const regular = yield* read(fontFile("Acme Sans", 0));
      expect(regular.names?.weight).toBe(400);
    }),
  );
});
