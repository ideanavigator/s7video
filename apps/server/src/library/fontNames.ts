// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Reads a font's family name and weight from its `name` and `OS/2` tables (OpenType spec), for
 * `.ttf`, `.otf` and the first font of a `.ttc` (S7V-150). The file is untrusted: it reads only
 * the table directory, the name records and one string, each capped, so a crafted font costs a
 * few kilobytes and gives a short clean name or `undefined`, never a hang.
 */
import * as Effect from "effect/Effect";

export interface FontNames {
  readonly family: string;
  readonly weight: number;
}

/** Reads `length` bytes at `offset`; fewer bytes back (past the end) means the font is damaged. */
export type FontByteReader<E> = (offset: number, length: number) => Effect.Effect<Uint8Array, E>;

const TRUETYPE = 0x00010000;
const OPENTYPE_CFF = 0x4f54544f; // "OTTO"
const APPLE_TRUE = 0x74727565; // "true"
const COLLECTION = 0x74746366; // "ttcf"

const NAME_FAMILY = 1;
const NAME_TYPOGRAPHIC_FAMILY = 16;
const PLATFORM_UNICODE = 0;
const PLATFORM_MAC = 1;
const PLATFORM_WINDOWS = 3;
const WINDOWS_ENGLISH_US = 0x0409;
const DEFAULT_WEIGHT = 400;

/** Real fonts have a few dozen tables and name records; these caps bound every read. */
const MAX_TABLES = 256;
const MAX_NAME_RECORDS = 1024;
const MAX_NAME_BYTES = 256;
const MAX_CANDIDATES = 4;
export const MAX_FAMILY_CHARS = 64;

interface Candidate {
  readonly rank: number;
  readonly platform: number;
  readonly start: number;
  readonly length: number;
}

const decodeUtf16be = (bytes: Uint8Array) => {
  const codes: number[] = [];
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    codes.push((bytes[index]! << 8) | bytes[index + 1]!);
  }
  return String.fromCharCode(...codes);
};

// Mac Roman's lower half is ASCII; family names outside it are rare and also in a Windows record.
const decodeMacRoman = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes.filter((byte) => byte < 0x80));

/**
 * No control characters, single spaces, at most `MAX_FAMILY_CHARS` UTF-16 units. The cut comes
 * first and never splits an emoji (a trailing half is dropped); broken surrogates go last.
 */
const cleanFamily = (text: string) => {
  const cut = text
    .replaceAll(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_FAMILY_CHARS);
  const whole = /[\ud800-\udbff]$/u.test(cut) ? cut.slice(0, -1) : cut;
  return whole.toWellFormed().trim();
};

/** Windows US English first, then any Windows, Unicode or Mac record; typographic family first. */
const rankOf = (platform: number, language: number, nameId: number) =>
  (nameId === NAME_TYPOGRAPHIC_FAMILY ? 0 : 10) +
  (platform === PLATFORM_WINDOWS && language === WINDOWS_ENGLISH_US
    ? 0
    : platform === PLATFORM_WINDOWS
      ? 1
      : platform === PLATFORM_UNICODE
        ? 2
        : 3);

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** A weight outside 1 to 1000 is damage: missing reads as regular, too high as the heaviest. */
const clampWeight = (weight: number) =>
  weight < 1 ? DEFAULT_WEIGHT : Math.min(1000, Math.round(weight));

export const readFontNames = Effect.fn("fontNames.readFontNames")(function* <E>(
  read: FontByteReader<E>,
  size: number,
) {
  // Every read is checked against the file size and its own length before it is used.
  const exact = (offset: number, length: number) =>
    (offset < 0 || length < 0 || offset + length > size
      ? Effect.succeed(new Uint8Array(0))
      : read(offset, length)
    ).pipe(Effect.map((bytes) => (bytes.byteLength === length ? bytes : undefined)));

  const head = yield* exact(0, 12);
  if (head === undefined) return undefined;
  let fontOffset = 0;
  if (view(head).getUint32(0) === COLLECTION) {
    const first = yield* exact(12, 4);
    if (first === undefined) return undefined;
    fontOffset = view(first).getUint32(0);
  }
  const offsetTable = yield* exact(fontOffset, 12);
  if (offsetTable === undefined) return undefined;
  const version = view(offsetTable).getUint32(0);
  if (version !== TRUETYPE && version !== OPENTYPE_CFF && version !== APPLE_TRUE) {
    return undefined;
  }
  const tableCount = view(offsetTable).getUint16(4);
  if (tableCount === 0 || tableCount > MAX_TABLES) return undefined;
  const directory = yield* exact(fontOffset + 12, tableCount * 16);
  if (directory === undefined) return undefined;
  const tables = new Map<string, { readonly offset: number; readonly length: number }>();
  for (let index = 0; index < tableCount; index += 1) {
    const record = index * 16;
    const tag = String.fromCharCode(...directory.subarray(record, record + 4));
    const entry = {
      offset: view(directory).getUint32(record + 8),
      length: view(directory).getUint32(record + 12),
    };
    if (entry.offset + entry.length <= size && !tables.has(tag)) tables.set(tag, entry);
  }

  const name = tables.get("name");
  if (name === undefined || name.length < 6) return undefined;
  const nameHead = yield* exact(name.offset, 6);
  if (nameHead === undefined) return undefined;
  const recordCount = Math.min(view(nameHead).getUint16(2), MAX_NAME_RECORDS);
  const storage = view(nameHead).getUint16(4);
  if (6 + recordCount * 12 > name.length) return undefined;
  const records = yield* exact(name.offset + 6, recordCount * 12);
  if (records === undefined) return undefined;
  const candidates: Candidate[] = [];
  for (let index = 0; index < recordCount; index += 1) {
    const record = view(records.subarray(index * 12, index * 12 + 12));
    const nameId = record.getUint16(6);
    if (nameId !== NAME_FAMILY && nameId !== NAME_TYPOGRAPHIC_FAMILY) continue;
    const length = record.getUint16(8);
    const within = storage + record.getUint16(10);
    // A string must sit inside the name table; anything else is skipped, not followed.
    if (length === 0 || within + length > name.length) continue;
    const platform = record.getUint16(0);
    candidates.push({
      rank: rankOf(platform, record.getUint16(4), nameId),
      platform,
      start: name.offset + within,
      length,
    });
  }

  let family: string | undefined;
  for (const candidate of candidates.toSorted((a, b) => a.rank - b.rank).slice(0, MAX_CANDIDATES)) {
    // UTF-16 strings are cut on a whole code unit.
    const length = Math.min(candidate.length, MAX_NAME_BYTES);
    const raw = yield* exact(candidate.start, length);
    if (raw === undefined) continue;
    const text = cleanFamily(
      candidate.platform === PLATFORM_MAC ? decodeMacRoman(raw) : decodeUtf16be(raw),
    );
    if (text !== "") {
      family = text;
      break;
    }
  }
  if (family === undefined) return undefined;

  const os2 = tables.get("OS/2");
  const weightBytes =
    os2 !== undefined && os2.length >= 6 ? yield* exact(os2.offset + 4, 2) : undefined;
  const weight =
    weightBytes === undefined ? DEFAULT_WEIGHT : clampWeight(view(weightBytes).getUint16(0));
  return { family, weight } satisfies FontNames;
});
