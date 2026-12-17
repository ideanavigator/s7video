// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Reads a font's family name and weight from its `name` and `OS/2` tables (OpenType spec), for
 * `.ttf`, `.otf` and the first font of a `.ttc`. Small on purpose: no font library is needed to
 * list a brand's fonts (S7V-150). Anything it cannot read gives `undefined`.
 */

export interface FontNames {
  readonly family: string;
  readonly weight: number;
}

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

interface NameRecord {
  readonly platform: number;
  readonly language: number;
  readonly nameId: number;
  readonly text: string;
}

const decodeUtf16be = (bytes: Uint8Array) => {
  let text = "";
  for (let index = 0; index + 1 < bytes.length; index += 2) {
    text += String.fromCharCode((bytes[index]! << 8) | bytes[index + 1]!);
  }
  return text;
};

// Mac Roman's lower half is ASCII; family names outside it are rare and also in a Windows record.
const decodeMacRoman = (bytes: Uint8Array) =>
  String.fromCharCode(...bytes.filter((byte) => byte < 0x80));

const tableOffsets = (view: DataView, fontOffset: number) => {
  const tables = new Map<string, { readonly offset: number; readonly length: number }>();
  const count = view.getUint16(fontOffset + 4);
  for (let index = 0; index < count; index += 1) {
    const record = fontOffset + 12 + index * 16;
    const tag = String.fromCharCode(
      view.getUint8(record),
      view.getUint8(record + 1),
      view.getUint8(record + 2),
      view.getUint8(record + 3),
    );
    tables.set(tag, { offset: view.getUint32(record + 8), length: view.getUint32(record + 12) });
  }
  return tables;
};

const nameRecords = (bytes: Uint8Array, view: DataView, table: number): NameRecord[] => {
  const count = view.getUint16(table + 2);
  const strings = table + view.getUint16(table + 4);
  const records: NameRecord[] = [];
  for (let index = 0; index < count; index += 1) {
    const record = table + 6 + index * 12;
    const platform = view.getUint16(record);
    const nameId = view.getUint16(record + 6);
    if (nameId !== NAME_FAMILY && nameId !== NAME_TYPOGRAPHIC_FAMILY) continue;
    const start = strings + view.getUint16(record + 10);
    const raw = bytes.subarray(start, start + view.getUint16(record + 8));
    const text = (platform === PLATFORM_MAC ? decodeMacRoman(raw) : decodeUtf16be(raw)).trim();
    if (text !== "") records.push({ platform, language: view.getUint16(record + 4), nameId, text });
  }
  return records;
};

/** Windows US English first, then any Windows, Unicode or Mac record; typographic family first. */
const pickFamily = (records: ReadonlyArray<NameRecord>) => {
  const rank = (record: NameRecord) =>
    (record.nameId === NAME_TYPOGRAPHIC_FAMILY ? 0 : 10) +
    (record.platform === PLATFORM_WINDOWS && record.language === WINDOWS_ENGLISH_US
      ? 0
      : record.platform === PLATFORM_WINDOWS
        ? 1
        : record.platform === PLATFORM_UNICODE
          ? 2
          : 3);
  return records.toSorted((left, right) => rank(left) - rank(right))[0]?.text;
};

export const readFontNames = (bytes: Uint8Array): FontNames | undefined => {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = view.getUint32(0);
    const fontOffset = tag === COLLECTION ? view.getUint32(12) : 0;
    const version = view.getUint32(fontOffset);
    if (version !== TRUETYPE && version !== OPENTYPE_CFF && version !== APPLE_TRUE)
      return undefined;
    const tables = tableOffsets(view, fontOffset);
    const name = tables.get("name");
    if (name === undefined) return undefined;
    const family = pickFamily(nameRecords(bytes, view, name.offset));
    if (family === undefined) return undefined;
    const os2 = tables.get("OS/2");
    const weight =
      os2 !== undefined && os2.length >= 6 ? view.getUint16(os2.offset + 4) : DEFAULT_WEIGHT;
    return { family, weight: weight > 0 ? weight : DEFAULT_WEIGHT };
  } catch {
    // A truncated or damaged file reads past its end: it is not a font we can list.
    return undefined;
  }
};
