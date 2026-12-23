import { useState } from 'react';

/**
 * Which of a page's rows is the active one (the one it scrolls to), and what a row calls when it
 * gets the focus. The active row stays the same row when rows above it come or go: a change made
 * from a card's menu has the page read again while the focus stands in it. When the active row
 * itself goes, the one that took its place is active, or the last one.
 */
export function useActiveRow(
  rows: readonly { id: string }[],
  start: () => number,
): [number, (index: number) => void] {
  const [focusedRow, setFocusedRow] = useState(start);
  const [shown, setShown] = useState(rows);
  if (rows !== shown) {
    setShown(rows);
    const now = rows.findIndex((row) => row.id === shown[focusedRow]?.id);
    if (now >= 0) setFocusedRow(now);
  }
  return [Math.min(focusedRow, Math.max(0, rows.length - 1)), setFocusedRow];
}
