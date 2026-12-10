// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Regions that own their keys (S7V-101): the Editor panel and the file view. While focus is in
 * one, its shortcuts (S, Delete, Mod+Z, Mod+S) reach it and never the chat composer, and
 * returning to the window leaves focus there.
 */
import { isEditableFocused } from "./editableFocus";

export const EDITOR_KEYS_SELECTOR = "[data-editor-keys]";

/** Inputs that take no typed text: a letter pressed on one is still a shortcut (S7V-123). */
const NO_TEXT_INPUTS = new Set([
  "range",
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "color",
  "file",
  "image",
]);

/** Focus is in a text box: unlike `isEditableFocused`, a slider or checkbox does not count. */
export function takesText(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement && NO_TEXT_INPUTS.has(target.type)) return false;
  return isEditableFocused(target);
}

export function isInEditorKeysRegion(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITOR_KEYS_SELECTOR) !== null;
}

/** Sent to a region to take the keys back; the region focuses its own control (S7V-123). */
export const EDITOR_KEYS_FOCUS_EVENT = "editor-keys:focus";

/** What a press on a tab strip may focus or act on; anything else there is empty strip. */
const STRIP_CONTROL_SELECTOR =
  "button, a[href], input, textarea, select, [role='button'], [role='tab'], [role='menuitem']";

/**
 * A press on a strip's empty part would focus the strip and take the keys from the Editor, so the
 * next letter would go to the chat box. While the keys are a region's, such a press keeps focus.
 */
export function keepEditorKeysOnStripPress(event: {
  readonly button: number;
  readonly target: EventTarget | null;
  readonly preventDefault: () => void;
}): void {
  if (event.button !== 0 || !isInEditorKeysRegion(document.activeElement)) return;
  if (!(event.target instanceof Element) || event.target.closest(STRIP_CONTROL_SELECTOR)) return;
  event.preventDefault();
}

/** Asks the first region in `container` to take the keys back; true when one did. */
export function handBackEditorKeys(container: Element | null): boolean {
  const region = container?.querySelector(EDITOR_KEYS_SELECTOR);
  if (region === null || region === undefined) return false;
  return !region.dispatchEvent(new Event(EDITOR_KEYS_FOCUS_EVENT, { cancelable: true }));
}
