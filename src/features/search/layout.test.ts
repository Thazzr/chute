import { describe, expect, it } from 'vitest';
import { gridRowPitch, rowHeight } from '../../ui/media/measures';
import { fieldShift, SEARCH_GRID, rowsScrolledOut } from './layout';

describe('the results grid', () => {
  it('fits four posters across the 1064 px of the results column', () => {
    expect(SEARCH_GRID.columns).toBe(4);
    expect(SEARCH_GRID.card).toEqual({ width: 236, height: 354 });
    expect(SEARCH_GRID.columns * SEARCH_GRID.card.width + 3 * SEARCH_GRID.gap).toBe(1064);
    // A row is the poster, its two caption lines and the gap to the next row.
    expect(gridRowPitch(SEARCH_GRID, 1)).toBe(354 + 16 + 57 + 57);
  });
});

describe('rowsScrolledOut', () => {
  it('rests at the top while the focus is above the titles', () => {
    expect(rowsScrolledOut('top', true, true)).toEqual([]);
  });

  it('moves the rows of box sets and people out of the way for the titles', () => {
    expect(rowsScrolledOut('grid', true, true)).toEqual(['poster', 'person']);
    expect(rowsScrolledOut('foot', true, true)).toEqual(['poster', 'person']);
    expect(rowsScrolledOut('grid', true, false)).toEqual(['poster']);
    expect(rowsScrolledOut('grid', false, true)).toEqual(['person']);
    expect(rowsScrolledOut('grid', false, false)).toEqual([]);
  });
});

describe('the compact people row', () => {
  it('is about 270 px high, so the titles stay in view under box sets and people', () => {
    expect(rowHeight('person', 1)).toBeLessThanOrEqual(280);
    expect(rowHeight('person', 1)).toBeLessThan(rowHeight('poster', 1) * 0.7);
  });
});

describe('fieldShift', () => {
  it('does not move a text that fits the field', () => {
    expect(fieldShift(200, 500)).toBe(0);
    expect(fieldShift(500, 500)).toBe(0);
  });

  it('moves a wider text left by the part that does not fit, so its end stays in view', () => {
    expect(fieldShift(620, 500)).toBe(120);
    expect(fieldShift(500.4, 500)).toBe(1);
  });
});
