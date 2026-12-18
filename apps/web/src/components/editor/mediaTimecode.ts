// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { EditRational } from "@t3tools/contracts";

/** Under this many seconds a length shows tenths, so a short sound reads "0.7 s", not "0:00". */
const TENTHS_BELOW_SECONDS = 10;

/** Whole tenths of a second in `frames` at `rate`, rounded down. */
const tenthsOf = (frames: number, rate: EditRational) =>
  Math.floor((Math.max(0, Math.trunc(frames)) * rate.den * 10) / rate.num);

/**
 * A clip length: "0.7 s" under 10 s (S7V-104), else `m:ss`, or `h:mm:ss` from one hour up, rounded
 * down at the media's rate.
 */
export function formatMediaLength(frames: number, rate: EditRational): string {
  const tenths = tenthsOf(frames, rate);
  if (tenths < TENTHS_BELOW_SECONDS * 10) return `${Math.floor(tenths / 10)}.${tenths % 10} s`;
  const seconds = Math.floor(tenths / 10);
  const ss = seconds % 60;
  const minutes = Math.floor(seconds / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(ss)}`
    : `${minutes}:${pad(ss)}`;
}

/** A spoken length for screen readers: "0.7 seconds", "1 minute 5 seconds". */
export function spokenMediaLength(frames: number, rate: EditRational): string {
  const tenths = tenthsOf(frames, rate);
  const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? "" : "s"}`;
  if (tenths < TENTHS_BELOW_SECONDS * 10 && tenths % 10 !== 0) {
    return `${Math.floor(tenths / 10)}.${tenths % 10} seconds`;
  }
  const seconds = Math.floor(tenths / 10);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return unit(rest, "second");
  return rest === 0
    ? unit(minutes, "minute")
    : `${unit(minutes, "minute")} ${unit(rest, "second")}`;
}
