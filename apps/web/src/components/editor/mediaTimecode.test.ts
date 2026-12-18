// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { formatMediaLength, spokenMediaLength } from "./mediaTimecode";

describe("formatMediaLength", () => {
  // S7V-104: a short sound reads "0.7 s", not "0:00".
  it("shows tenths under 10 s, rounded down", () => {
    const at30 = { num: 30, den: 1 };
    expect(formatMediaLength(0, at30)).toBe("0.0 s");
    expect(formatMediaLength(9, at30)).toBe("0.3 s");
    expect(formatMediaLength(21, at30)).toBe("0.7 s");
    expect(formatMediaLength(8, { num: 24, den: 1 })).toBe("0.3 s");
    // 9.95 s stays under 10 s rather than rounding up to "10.0 s".
    expect(formatMediaLength(9.95 * 1000, { num: 1000, den: 1 })).toBe("9.9 s");
    expect(formatMediaLength(300, at30)).toBe("0:10");
    expect(formatMediaLength(30 * 61, at30)).toBe("1:01");
    // 29.97 fps: 30 frames are 1.001 s.
    expect(formatMediaLength(30, { num: 30_000, den: 1_001 })).toBe("1.0 s");
  });

  it("shows whole minutes and seconds at the media's own rate", () => {
    expect(formatMediaLength(4_829, { num: 30, den: 1 })).toBe("2:40");
    expect(formatMediaLength(300, { num: 25, den: 1 })).toBe("0:12");
    // 139.8 s at 23.976 fps reads as 2:19, not 2:19:20 (which looks like hours).
    expect(formatMediaLength(3_352, { num: 24_000, den: 1_001 })).toBe("2:19");
    expect(formatMediaLength(30 * 3_599 + 29, { num: 30, den: 1 })).toBe("59:59");
    // Hours only from one hour up.
    expect(formatMediaLength(30 * 3_725, { num: 30, den: 1 })).toBe("1:02:05");
  });

  it("speaks the length, with tenths under 10 s", () => {
    expect(spokenMediaLength(21, { num: 30, den: 1 })).toBe("0.7 seconds");
    expect(spokenMediaLength(45, { num: 30, den: 1 })).toBe("1.5 seconds");
    expect(spokenMediaLength(30, { num: 30, den: 1 })).toBe("1 second");
    expect(spokenMediaLength(30 * 65, { num: 30, den: 1 })).toBe("1 minute 5 seconds");
    expect(spokenMediaLength(30 * 120, { num: 30, den: 1 })).toBe("2 minutes");
  });
});
