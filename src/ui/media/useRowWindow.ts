import { useEffect, useMemo, useState } from 'react';
import { whenNavIdle } from '../../app/nav';

/** No arrow key for this long: the window settles to its resting size. */
export const ROW_IDLE_MS = 450;
/** The most rows a window keeps mounted, however fast the focus runs. */
export const MAX_MOUNTED_ROWS = 8;
/** Rows kept above and below the focused one while the focus moves (cards are built as it comes). */
const MOVING_BEFORE = 1;
const MOVING_AFTER = 2;
/** Rows kept above and below it at rest: the next presses find them built. */
const RESTING_BEFORE = 2;
const RESTING_AFTER = 3;

interface WindowState {
  focused: number;
  rows: ReadonlySet<number>;
}

// Not cut at the last row: the rows of a screen arrive after the window is first made, and a
// window made while there were none must still hold the rows that come.
function span(focused: number, before: number, after: number): number[] {
  const first = Math.max(0, focused - before);
  return Array.from({ length: focused + after - first + 1 }, (_, i) => first + i);
}

/** The farthest rows go first; of two equally far, the one above (the focus mostly runs down). */
function capped(rows: Set<number>, focused: number, rowCount: number): Set<number> {
  const existing = [...rows].filter((row) => row < rowCount);
  if (existing.length <= MAX_MOUNTED_ROWS) return new Set(existing);
  const byNearness = existing.sort(
    (a, b) => Math.abs(a - focused) - Math.abs(b - focused) || b - a,
  );
  return new Set(byNearness.slice(0, MAX_MOUNTED_ROWS));
}

function sameRows(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  return a.size === b.size && [...a].every((row) => b.has(row));
}

export interface RowWindow {
  /** Whether the row at `index` has its cards mounted. */
  has: (index: number) => boolean;
  /** The row directly above the topmost mounted one, and the one directly below the lowest. */
  above: number;
  below: number;
}

/**
 * Which rows of a vertical stack have their cards mounted. While the focus moves, the rows from 1
 * above to 2 below the focused one come at once and nothing is taken down (a row that is taken
 * down and built in the frames of the page's slide costs more than the memory it saves). When no
 * arrow key has been pressed for ROW_IDLE_MS the window settles to exactly 2 above to 3 below:
 * rows outside go, rows inside are built while the viewer rests. Never more than MAX_MOUNTED_ROWS.
 */
export function useRowWindow(focusedRow: number, rowCount: number): RowWindow {
  const [state, setState] = useState<WindowState>(() => ({
    focused: focusedRow,
    rows: new Set(span(focusedRow, MOVING_BEFORE, MOVING_AFTER)),
  }));

  // Adjusted while rendering, so the new rows are in the same render as the new focus.
  let current = state;
  if (state.focused !== focusedRow) {
    const grown = new Set(state.rows);
    for (const row of span(focusedRow, MOVING_BEFORE, MOVING_AFTER)) grown.add(row);
    current = { focused: focusedRow, rows: capped(grown, focusedRow, rowCount) };
    setState(current);
  }

  useEffect(
    () =>
      whenNavIdle(ROW_IDLE_MS, () => {
        const resting = new Set(
          span(focusedRow, RESTING_BEFORE, RESTING_AFTER).filter((row) => row < rowCount),
        );
        setState((now) => (sameRows(now.rows, resting) ? now : { ...now, rows: resting }));
      }),
    [focusedRow, rowCount],
  );

  const { rows } = current;
  return useMemo(() => {
    const existing = [...rows].filter((row) => row < rowCount);
    return {
      has: (index) => rows.has(index),
      above: Math.min(...existing) - 1,
      below: Math.max(...existing) + 1,
    };
  }, [rows, rowCount]);
}
