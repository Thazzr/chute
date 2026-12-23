import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useActiveRow } from './useActiveRow';

const rowsOf = (ids: string) => Array.from(ids, (id) => ({ id }));

function setup(ids: string, start: number) {
  const { result, rerender } = renderHook(({ rows }) => useActiveRow(rows, () => start), {
    initialProps: { rows: rowsOf(ids) },
  });
  return {
    active: () => result.current[0],
    focus: (index: number) => act(() => result.current[1](index)),
    show: (next: string) => rerender({ rows: rowsOf(next) }),
  };
}

describe('useActiveRow', () => {
  it('starts on the remembered row, also when the rows arrive later, and follows the focus', () => {
    const page = setup('', 2);
    expect(page.active()).toBe(0);
    page.show('abc');
    expect(page.active()).toBe(2);
    page.focus(1);
    expect(page.active()).toBe(1);
  });

  it.each([
    ['a row above it goes', 'bcd', 1],
    ['a row above it comes', 'xabcd', 3],
    ['a row below it goes', 'abc', 2],
    ['it goes itself: the next one takes its place', 'abd', 2],
  ])('%s', (_name, next, active) => {
    const page = setup('abcd', 2);
    page.show(next);
    expect(page.active()).toBe(active);
  });

  it('is the last row when the last one goes', () => {
    const page = setup('abc', 2);
    page.show('ab');
    expect(page.active()).toBe(1);
  });
});
