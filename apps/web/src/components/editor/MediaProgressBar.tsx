// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** The thin bar Media and the chat show while a clip is copied in (S7V-105). */
export function MediaProgressBar(props: { readonly label: string; readonly percent: number }) {
  return (
    <div
      role="progressbar"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={props.percent}
      className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full bg-primary" style={{ width: `${props.percent}%` }} />
    </div>
  );
}
