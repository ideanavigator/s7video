// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Where focus goes when an Editor notice closes under it (S7V-101, S7V-108). The page body has
 * none of the Editor's keys, so focus moves on to what is still up, or into the Editor.
 */

/** The first notice in view, else "Show more notices", else the player or the open tab. */
function noticeFocusTarget(): HTMLElement | null {
  const notice = [...document.querySelectorAll<HTMLElement>("[data-notice]")].find(
    (candidate) => candidate.offsetHeight > 0 && !candidate.inert,
  );
  return (
    notice ??
    document.querySelector<HTMLElement>("[data-testid=editor-notices-cue] button") ??
    document.querySelector<HTMLElement>('[data-testid=editor-player-area] [tabindex="0"]') ??
    document.querySelector<HTMLElement>(
      '[data-testid=editor-panel] [role="tab"][aria-selected="true"]',
    )
  );
}

export function focusFirstNotice(): void {
  noticeFocusTarget()?.focus({ preventScroll: true });
}

/** Whether focus is nowhere: on the page body, or on an element that has gone. */
export function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/**
 * After a notice's own button closed it: a frame later, once it is gone, moves focus on if it
 * fell to the page. Returns a cancel.
 */
export function handFocusOn(): () => void {
  const frame = window.requestAnimationFrame(() => {
    if (focusIsLost()) focusFirstNotice();
  });
  return () => window.cancelAnimationFrame(frame);
}
