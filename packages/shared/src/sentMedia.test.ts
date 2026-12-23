// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { isSentMediaAttachment } from "./sentMedia.ts";

describe("isSentMediaAttachment", () => {
  it("takes video and audio, by type or by name, and leaves images and text alone", () => {
    const file = (name: string, mimeType: string, type = "file") => ({ type, name, mimeType });
    expect(isSentMediaAttachment(file("clip.mp4", "video/mp4"))).toBe(true);
    expect(isSentMediaAttachment(file("voice.m4a", "audio/mp4"))).toBe(true);
    expect(isSentMediaAttachment(file("clip.MOV", "application/octet-stream"))).toBe(true);
    expect(isSentMediaAttachment(file("notes.txt", "text/plain"))).toBe(false);
    expect(isSentMediaAttachment(file("frame.png", "image/png", "image"))).toBe(false);
    expect(isSentMediaAttachment(file("frame.png", "image/png"))).toBe(false);
  });
});
