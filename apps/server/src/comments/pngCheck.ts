// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off -- Pure byte checks: zlib's CRC and inflate, no I/O.
/**
 * Is this really a PNG a provider can read (S7V-085)? The comment store checks only a saved
 * picture's signature, and a picture a provider cannot decode fails the assistant's whole reply.
 * So before a comment's picture goes out as a tool result, every chunk's CRC is checked and the
 * pixel data is inflated and measured against the header. Nothing is decoded further.
 */
import * as NodeZlib from "node:zlib";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A comment's picture is 960 px on its long side; nothing near this is one. */
const MAX_SIDE = 4096;
/** Samples per pixel by PNG colour type. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The picture's size when the bytes are a whole, sound PNG; otherwise null. */
export function soundPngSize(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 57 || SIGNATURE.some((byte, at) => bytes[at] !== byte)) return null;
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = SIGNATURE.length;
  let header: { width: number; height: number; rowBytes: number } | null = null;
  const pixels: Array<Buffer> = [];
  let ended = false;
  while (at + 12 <= data.length && !ended) {
    const length = data.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > data.length) return null;
    const type = data.toString("latin1", at + 4, at + 8);
    if (NodeZlib.crc32(data.subarray(at + 4, end - 4)) !== data.readUInt32BE(end - 4)) return null;
    const body = data.subarray(at + 8, end - 4);
    if (header === null) {
      if (type !== "IHDR" || length !== 13) return null;
      const width = body.readUInt32BE(0);
      const height = body.readUInt32BE(4);
      const depth = body[8]!;
      const channels = CHANNELS[body[9]!];
      // Interlaced pictures lay their rows out differently; ours never are.
      if (channels === undefined || ![1, 2, 4, 8, 16].includes(depth) || body[12] !== 0) {
        return null;
      }
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) return null;
      header = { width, height, rowBytes: Math.ceil((width * channels * depth) / 8) + 1 };
    } else if (type === "IDAT") pixels.push(body);
    else if (type === "IEND") ended = true;
    at = end;
  }
  if (header === null || !ended || at !== data.length || pixels.length === 0) return null;
  const expected = header.rowBytes * header.height;
  try {
    const inflated = NodeZlib.inflateSync(Buffer.concat(pixels), { maxOutputLength: expected });
    if (inflated.length !== expected) return null;
  } catch {
    return null;
  }
  return { width: header.width, height: header.height };
}
