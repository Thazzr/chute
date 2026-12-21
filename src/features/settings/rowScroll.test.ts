import { describe, expect, it } from 'vitest';
import { ROW_MARGIN, rowScrollOffset } from './rowScroll';

describe('rowScrollOffset', () => {
  it('stays put while the row is inside the pane with its margin', () => {
    expect(rowScrollOffset(100, 200, 300, 500, 2000)).toBe(100);
  });

  it('scrolls down just far enough to show a row below the pane, with the margin', () => {
    expect(rowScrollOffset(0, 600, 700, 500, 2000)).toBe(700 + ROW_MARGIN - 500);
  });

  it('scrolls up just far enough to show a row above the pane, with the margin', () => {
    expect(rowScrollOffset(400, 300, 400, 500, 2000)).toBe(300 - ROW_MARGIN);
  });

  it('never scrolls above the start or past the content', () => {
    expect(rowScrollOffset(50, 0, 100, 500, 2000)).toBe(0);
    expect(rowScrollOffset(0, 1900, 2000, 500, 2000)).toBe(1500);
  });

  it('shows the start of a row taller than the pane', () => {
    expect(rowScrollOffset(0, 300, 1300, 500, 2000)).toBe(300 - ROW_MARGIN);
  });

  it('does not scroll when everything fits', () => {
    expect(rowScrollOffset(0, 400, 500, 600, 520)).toBe(0);
  });

  it('does not scroll when the row plus its margin ends exactly at the pane bottom, one pixel more scrolls by 1', () => {
    expect(rowScrollOffset(0, 400, 500 - ROW_MARGIN, 500, 2000)).toBe(0);
    expect(rowScrollOffset(0, 400, 500 - ROW_MARGIN + 1, 500, 2000)).toBe(1);
  });

  it('scrolls by the missing part for a row that ends inside the pane but inside the bottom margin', () => {
    expect(rowScrollOffset(0, 300, 490, 500, 2000)).toBe(490 + ROW_MARGIN - 500);
  });

  it('does not scroll when the row minus its margin starts exactly at the pane top, one pixel higher scrolls by 1', () => {
    expect(rowScrollOffset(100, 100 + ROW_MARGIN, 200, 500, 2000)).toBe(100);
    expect(rowScrollOffset(100, 100 + ROW_MARGIN - 1, 200, 500, 2000)).toBe(99);
  });

  it('scrolls by the missing part for a row that starts inside the pane but inside the top margin', () => {
    expect(rowScrollOffset(100, 110, 200, 500, 2000)).toBe(110 - ROW_MARGIN);
  });
});
