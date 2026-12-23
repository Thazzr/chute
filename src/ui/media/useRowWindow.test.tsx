import { act, fireEvent, renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEY } from '../../test/keys';
import { MAX_MOUNTED_ROWS, ROW_IDLE_MS, useRowWindow } from './useRowWindow';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const COUNT = 30;

/** The rows that have cards, among the first `COUNT`. */
function mountedOf(window: { has: (index: number) => boolean }): number[] {
  return Array.from({ length: COUNT }, (_, i) => i).filter((i) => window.has(i));
}

function setup(start: number, count = COUNT) {
  return renderHook(({ row, rows }) => useRowWindow(row, rows), {
    initialProps: { row: start, rows: count },
  });
}

/** One arrow press that moves the focus to `row`. */
function goTo(view: ReturnType<typeof setup>, row: number, rows = COUNT) {
  act(() => {
    fireEvent.keyDown(window, { keyCode: KEY.down });
  });
  view.rerender({ row, rows });
}

describe('useRowWindow', () => {
  it('starts with the rows from 1 above to 2 below the focused one', () => {
    const view = setup(5);
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7]);
  });

  it('keeps the rows that fell out of the window until the keys are quiet', () => {
    const view = setup(5);
    goTo(view, 6);
    // 1 above to 2 below of row 6 is 5..8; row 4 was mounted and stays.
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8]);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS - 1);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8]);
  });

  it('settles to exactly 2 above to 3 below when no arrow key was pressed for ROW_IDLE_MS', () => {
    const view = setup(5);
    goTo(view, 6);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8, 9]);
    goTo(view, 7);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS);
    });
    expect(mountedOf(view.result.current)).toEqual([5, 6, 7, 8, 9, 10]);
  });

  it('restarts the wait on a key press, also one that does not move the focus', () => {
    const view = setup(5);
    goTo(view, 6);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS - 50);
      fireEvent.keyDown(window, { keyCode: KEY.right, repeat: true });
      vi.advanceTimersByTime(ROW_IDLE_MS - 50);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8]);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('never keeps more than MAX_MOUNTED_ROWS and drops the farthest rows first', () => {
    const view = setup(0);
    for (let row = 1; row <= 5; row += 1) goTo(view, row);
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(MAX_MOUNTED_ROWS).toBe(8);
    goTo(view, 6);
    expect(mountedOf(view.result.current)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    goTo(view, 7);
    expect(mountedOf(view.result.current)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('drops the farthest row of either side when the focus turns back', () => {
    const view = setup(10);
    for (let row = 9; row >= 5; row -= 1) goTo(view, row);
    // Rows 4..12 would be mounted; the focus is on 5, so row 12 (7 away) goes.
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('drops the farther side first, and the one above when both are as far', () => {
    const view = setup(3);
    goTo(view, 8);
    goTo(view, 6);
    // Rows 2..10 would be mounted; 2 and 10 are both 4 from the focus.
    expect(mountedOf(view.result.current)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('does not count rows past the end against the maximum', () => {
    const view = setup(4, 10);
    goTo(view, 7, 10);
    goTo(view, 9, 10);
    // Rows 3..11 are asked for, but 10 and 11 do not exist: 3..9 are seven rows.
    expect(mountedOf(view.result.current)).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  it('counts only rows that exist', () => {
    const view = setup(8, 10);
    expect(view.result.current.below).toBe(10);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS);
    });
    expect(mountedOf(view.result.current)).toEqual([6, 7, 8, 9]);
    expect(view.result.current.below).toBe(10);
  });

  it('settles at 450 ms and not a millisecond before', () => {
    const view = setup(5);
    goTo(view, 6);
    act(() => {
      vi.advanceTimersByTime(449);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mountedOf(view.result.current)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(ROW_IDLE_MS).toBe(450);
  });

  it('does not render again when a quiet moment finds the window resting already', () => {
    let renders = 0;
    const view = renderHook(
      ({ row, rows }) => {
        renders += 1;
        return useRowWindow(row, rows);
      },
      { initialProps: { row: 5, rows: COUNT } },
    );
    act(() => {
      vi.advanceTimersByTime(450);
    });
    // A new row count starts a new wait; the window it finds is the one that already rests.
    view.rerender({ row: 5, rows: COUNT + 1 });
    const resting = renders;
    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(renders).toBe(resting);
    expect(mountedOf(view.result.current)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('follows a changed row count with the same focused row', () => {
    const view = setup(5, 6);
    expect(view.result.current.below).toBe(6);
    view.rerender({ row: 5, rows: 30 });
    expect(view.result.current.below).toBe(8);
    view.rerender({ row: 5, rows: 5 });
    expect(view.result.current.below).toBe(5);
  });

  it('has no row above the first: nothing before row 0 counts, whether moving or resting', () => {
    const view = setup(0);
    expect(view.result.current.above).toBe(-1);
    goTo(view, 1);
    expect(view.result.current.above).toBe(-1);
    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2, 3, 4]);
    expect(view.result.current.above).toBe(-1);
  });

  it('names the rows next to the mounted ones for the picture prefetch', () => {
    const view = setup(5);
    expect(view.result.current.above).toBe(3);
    expect(view.result.current.below).toBe(8);
    goTo(view, 6);
    expect(view.result.current.above).toBe(3);
    expect(view.result.current.below).toBe(9);
  });

  it('builds the rows that arrive after the first render', () => {
    const view = setup(0, 0);
    view.rerender({ row: 0, rows: 6 });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2]);
  });

  it('builds the rows that arrive after a quiet wait in the same render, and settles later', () => {
    const view = setup(0, 0);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mountedOf(view.result.current)).toEqual([]);
    view.rerender({ row: 0, rows: 10 });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2]);
    expect(view.result.current.below).toBe(3);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS - 1);
    });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2, 3]);
  });

  it('builds the rows that join a few settled ones in the same render', () => {
    const view = setup(0, 1);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS);
    });
    expect(mountedOf(view.result.current)).toEqual([0]);
    view.rerender({ row: 0, rows: 10 });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2]);
  });

  it('keeps the rows that arrive when the wait ends in the middle of their commit', () => {
    const view = renderHook(
      ({ row, rows }) => {
        // Runs after the commit and before the hook's effect has cancelled the old wait, as when
        // the wait runs out while a slow TV builds the rows.
        useLayoutEffect(() => {
          if (rows > 0) vi.advanceTimersByTime(1);
        }, [rows]);
        return useRowWindow(row, rows);
      },
      { initialProps: { row: 0, rows: 0 } },
    );
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS - 1);
    });
    view.rerender({ row: 0, rows: 10 });
    expect(mountedOf(view.result.current)).toEqual([0, 1, 2, 3]);
  });

  it('takes no settled row down when more rows arrive', () => {
    const view = setup(5, 7);
    act(() => {
      vi.advanceTimersByTime(ROW_IDLE_MS);
    });
    expect(mountedOf(view.result.current)).toEqual([3, 4, 5, 6]);
    view.rerender({ row: 5, rows: 10 });
    expect(mountedOf(view.result.current)).toEqual([3, 4, 5, 6, 7]);
  });

  it('clears its timer when it unmounts', () => {
    const view = setup(5);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
