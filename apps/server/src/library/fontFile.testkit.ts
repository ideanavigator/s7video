// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A minimal font file for tests: an sfnt header with a `name` table (family, Windows US English)
 * and an `OS/2` table (weight). Enough for `readFontNames`; no glyphs, so nothing can draw it.
 */
export const fontFile = (family: string, weight: number): Uint8Array => {
  const familyBytes = new Uint8Array(family.length * 2);
  for (let index = 0; index < family.length; index += 1) {
    familyBytes[index * 2] = family.charCodeAt(index) >> 8;
    familyBytes[index * 2 + 1] = family.charCodeAt(index) & 0xff;
  }
  const nameLength = 6 + 12 + familyBytes.length;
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
  view.setUint16(nameOffset + 2, 1);
  view.setUint16(nameOffset + 4, 18);
  view.setUint16(nameOffset + 6, 3);
  view.setUint16(nameOffset + 8, 1);
  view.setUint16(nameOffset + 10, 0x0409);
  view.setUint16(nameOffset + 12, 1);
  view.setUint16(nameOffset + 14, familyBytes.length);
  view.setUint16(nameOffset + 16, 0);
  bytes.set(familyBytes, nameOffset + 18);
  view.setUint16(os2Offset + 4, weight);
  return bytes;
};
