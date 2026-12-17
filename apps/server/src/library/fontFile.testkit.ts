// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as Effect from "effect/Effect";

import type { FontByteReader } from "./fontNames.ts";

/** A reader over bytes in memory that counts what it was asked for, to prove reads are bounded. */
export const bytesReader = (bytes: Uint8Array) => {
  const reader = Object.assign(
    ((offset, length) => {
      reader.bytesRead += length;
      return Effect.succeed(bytes.subarray(offset, offset + length));
    }) as FontByteReader<never>,
    { bytesRead: 0 },
  );
  return reader;
};

export const utf16be = (text: string) => {
  const bytes = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index * 2] = text.charCodeAt(index) >> 8;
    bytes[index * 2 + 1] = text.charCodeAt(index) & 0xff;
  }
  return bytes;
};

export interface NameRecordSpec {
  readonly platform?: number;
  readonly language?: number;
  readonly nameId?: number;
  /** Where the string starts in the storage area, and its length in bytes. */
  readonly offset: number;
  readonly length: number;
}

/**
 * An sfnt with a `name` table holding `records` over `storage`, and an `OS/2` table with
 * `weight`. `count` overrides the record count the table declares. Crafted fonts for the reader.
 */
export const fontWithRecords = (
  records: ReadonlyArray<NameRecordSpec>,
  storage: Uint8Array,
  weight: number,
  count: number = records.length,
): Uint8Array => {
  const storageOffset = 6 + records.length * 12;
  const nameLength = storageOffset + storage.length;
  const os2Length = 8;
  const headerLength = 12 + 2 * 16;
  const bytes = new Uint8Array(headerLength + nameLength + os2Length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, 2);
  const table = (index: number, tag: string, offset: number, length: number) => {
    const record = 12 + index * 16;
    for (let char = 0; char < 4; char += 1) view.setUint8(record + char, tag.charCodeAt(char));
    view.setUint32(record + 8, offset);
    view.setUint32(record + 12, length);
  };
  const nameOffset = headerLength;
  const os2Offset = headerLength + nameLength;
  table(0, "OS/2", os2Offset, os2Length);
  table(1, "name", nameOffset, nameLength);
  view.setUint16(nameOffset + 2, count);
  view.setUint16(nameOffset + 4, storageOffset);
  records.forEach((spec, index) => {
    const record = nameOffset + 6 + index * 12;
    view.setUint16(record, spec.platform ?? 3);
    view.setUint16(record + 2, 1);
    view.setUint16(record + 4, spec.language ?? 0x0409);
    view.setUint16(record + 6, spec.nameId ?? 1);
    view.setUint16(record + 8, spec.length);
    view.setUint16(record + 10, spec.offset);
  });
  bytes.set(storage, nameOffset + storageOffset);
  view.setUint16(os2Offset + 4, weight);
  return bytes;
};

/**
 * A minimal font file for tests: one family record (Windows US English) and a weight. Enough for
 * `readFontNames`; no glyphs, so nothing can draw it.
 */
export const fontFile = (family: string, weight: number): Uint8Array => {
  const storage = utf16be(family);
  return fontWithRecords([{ offset: 0, length: storage.length }], storage, weight);
};
