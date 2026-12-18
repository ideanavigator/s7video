// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The chat's messages fade out above the composer and, while it shows, the "Scroll to end" pill
 * (S7V-105, audit finding 16): the composer floats over the list's end, so without this a reply
 * scrolled up shows through around the composer and under the pill.
 */
import type { CSSProperties } from "react";

/** The pill's row: its `xs` button and `py-1.5` padding, plus the 4 px it sits above the composer. */
const SCROLL_TO_END_BAND_PX = 40;
const FADE_PX = 16;

export function timelineBottomMask(input: {
  /** Height from the list's bottom edge to the composer's top. */
  readonly composerClearance: number;
  readonly scrollToEndShown: boolean;
}): CSSProperties {
  const clear = input.composerClearance + (input.scrollToEndShown ? SCROLL_TO_END_BAND_PX : 0);
  const gradient = `linear-gradient(to bottom, black calc(100% - ${clear + FADE_PX}px), transparent calc(100% - ${clear}px))`;
  return { maskImage: gradient, WebkitMaskImage: gradient };
}
