// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// One Tab stop per list (UX guide rule 13) for the Libraries page's lists. The list's rows are its
// direct `listitem` children; each row's buttons are its cells. Tab lands on the last focused cell;
// arrows move between them. `rows` lists go row by row (↑/↓) and cell by cell (←/→); `flow` lists
// (tiles, swatches) move through every cell with ←/→. Keys are taken in the capture phase, so a
// row's ⋯ menu button doesn't open on ↓ instead of moving to the next row; Enter and Space open it.
import { type FocusEvent, type KeyboardEvent, useLayoutEffect, useRef } from "react";

const VERTICAL: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };
const HORIZONTAL: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };
const CELL = "button:not([disabled]), a[href], input:not([disabled])";

function rowsOf(list: HTMLElement): HTMLElement[][] {
  return [...list.querySelectorAll<HTMLElement>(":scope > [role=listitem], :scope > li")]
    .map((row) => [...row.querySelectorAll<HTMLElement>(CELL)])
    .filter((cells) => cells.length > 0);
}

export function useRovingFocus<T extends HTMLElement>(layout: "rows" | "flow") {
  const ref = useRef<T | null>(null);
  const at = useRef({ row: 0, cell: 0 });

  const locate = (rows: HTMLElement[][], target: EventTarget | null) => {
    for (const [row, cells] of rows.entries()) {
      const cell = cells.indexOf(target as HTMLElement);
      if (cell !== -1) return { row, cell };
    }
    return null;
  };

  const apply = (list: HTMLElement) => {
    const rows = rowsOf(list);
    if (rows.length === 0) return;
    // Rows shift when one goes (a removed colour); the focused cell keeps the Tab stop.
    const focused = locate(rows, document.activeElement);
    if (focused !== null) at.current = focused;
    const row = Math.min(at.current.row, rows.length - 1);
    const cell = Math.min(at.current.cell, rows[row]!.length - 1);
    rows.forEach((cells, r) =>
      cells.forEach((element, c) => {
        element.tabIndex = r === row && c === cell ? 0 : -1;
      }),
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets tabindex on DOM cells after every render, since rows come and go with search, filters and adds
  useLayoutEffect(() => {
    if (ref.current !== null) apply(ref.current);
  });

  const onFocus = (event: FocusEvent<T>) => {
    const found = locate(rowsOf(event.currentTarget), event.target);
    if (found === null) return;
    at.current = found;
    apply(event.currentTarget);
  };

  const onKeyDownCapture = (event: KeyboardEvent<T>) => {
    const rows = rowsOf(event.currentTarget);
    // Keys from a menu or popover opened from a row reach here through React's portal bubbling.
    const from = locate(rows, event.target);
    if (from === null) return;
    let next: { row: number; cell: number } | null = null;
    if (layout === "rows") {
      const step = VERTICAL[event.key];
      const side = HORIZONTAL[event.key];
      if (step !== undefined) {
        const row = Math.min(rows.length - 1, Math.max(0, from.row + step));
        next = { row, cell: Math.min(from.cell, rows[row]!.length - 1) };
      } else if (side !== undefined) {
        const cells = rows[from.row]!;
        next = { row: from.row, cell: Math.min(cells.length - 1, Math.max(0, from.cell + side)) };
      }
    } else {
      const step = HORIZONTAL[event.key];
      if (step !== undefined) {
        const flat = rows.flatMap((cells, row) => cells.map((_, cell) => ({ row, cell })));
        const index = flat.findIndex((entry) => entry.row === from.row && entry.cell === from.cell);
        next = flat[Math.min(flat.length - 1, Math.max(0, index + step))] ?? null;
      }
    }
    if (event.key === "Home") next = { row: 0, cell: 0 };
    if (event.key === "End") {
      const row = rows.length - 1;
      next = { row, cell: layout === "flow" ? rows[row]!.length - 1 : 0 };
    }
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    at.current = next;
    apply(event.currentTarget);
    rows[next.row]?.[next.cell]?.focus();
  };

  return { ref, onFocus, onKeyDownCapture };
}
