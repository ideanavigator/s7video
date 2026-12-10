// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-084: a comment's stored PNG becomes the small JPEG a message carries, or nothing. */
import { describe, expect, it } from "vite-plus/test";

import {
  COMMENT_PICTURE_MAX_BYTES,
  commentPictureJpeg,
  commentPictureSize,
} from "./commentPicture";

/** A synthetic frame: a gradient with a box drawn on it, as a base64 PNG. */
async function pngOf(width: number, height: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#204060");
  gradient.addColorStop(1, "#e0a040");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#ff7a00";
  context.lineWidth = 8;
  context.strokeRect(width * 0.4, height * 0.2, width * 0.2, height * 0.2);
  return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}

const sizeOf = async (file: File) => {
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
};

const base64Of = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

describe("a comment's picture for the assistant", () => {
  it("draws the long side at 960 px and never enlarges", () => {
    expect(commentPictureSize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(commentPictureSize(1080, 1920)).toEqual({ width: 540, height: 960 });
    expect(commentPictureSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(commentPictureSize(4000, 1)).toEqual({ width: 960, height: 1 });
  });

  it("turns a landscape and a portrait frame into a JPEG of the right size", async () => {
    const wide = await commentPictureJpeg("c-wide", await pngOf(1920, 1080));
    expect(wide).not.toBeNull();
    expect(wide!.type).toBe("image/jpeg");
    expect(wide!.name).toBe("comment-c-wide.jpg");
    expect(await sizeOf(wide!)).toEqual({ width: 960, height: 540 });
    expect(wide!.size).toBeLessThan(COMMENT_PICTURE_MAX_BYTES);
    // JPEG's own signature: the bytes were made here, not passed on.
    expect([...new Uint8Array(await wide!.arrayBuffer()).slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

    const tall = await commentPictureJpeg("c-tall", await pngOf(540, 960));
    expect(await sizeOf(tall!)).toEqual({ width: 540, height: 960 });
  });

  it("gives nothing for bytes that only carry a PNG signature, or are no picture at all", async () => {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const fake = new Uint8Array(4096).fill(0x41);
    fake.set(signature);
    expect(await commentPictureJpeg("c1", base64Of(fake))).toBeNull();
    expect(await commentPictureJpeg("c1", base64Of(new TextEncoder().encode("<svg/>")))).toBeNull();
    expect(await commentPictureJpeg("c1", "not base64 at all!")).toBeNull();
    expect(await commentPictureJpeg("c1", "")).toBeNull();
    // Over the store's own 4 MB limit: not decoded at all.
    expect(await commentPictureJpeg("c1", "A".repeat(6 * 1024 * 1024))).toBeNull();
  });
});
