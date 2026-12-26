import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  COVER_MIN_HEIGHT,
  DETAIL_INSET,
  DETAIL_SCROLLED_DIM_ALPHA,
  DETAIL_SHADE_MIN_ALPHA,
  DETAIL_BODY_TEXT_WIDTH,
  EPISODE_GRID,
  EPISODE_ROW_CARD,
  MORE_BLOCK_HEIGHT,
  SAFE_TOP,
  SEASON_CARD,
  SEASON_STEP,
  SEASON_STRIP_HEIGHT,
  SYNOPSIS_MIN_LINES,
  coverHeight,
  detailScrollOffset,
  fitSynopsisLines,
  isAbove,
  pillsScrollOffset,
  seasonsVisible,
  zoneOrder,
} from './layout';
import { SCREEN_WIDTH, rowVisibleCards } from '../../ui/media';

const detailCss = readFileSync('src/styles/detail.css', 'utf-8');

describe('coverHeight', () => {
  it('follows the title block and never falls below the least height', () => {
    expect(coverHeight(412.4)).toBe(412);
    expect(coverHeight(COVER_MIN_HEIGHT)).toBe(COVER_MIN_HEIGHT);
    expect(coverHeight(120)).toBe(COVER_MIN_HEIGHT);
    expect(coverHeight(0)).toBe(COVER_MIN_HEIGHT);
  });
});

describe('fitSynopsisLines', () => {
  // A movie: six lines of 36 px drawn out of ten the text needs, "More" on the page.
  const six = { max: 6, rendered: 6, content: 10, lineHeight: 36, moreShown: true };

  it('keeps the most lines when the hero ends on or above the safe line', () => {
    expect(fitSynopsisLines({ ...six, overflow: -40 })).toBe(6);
    expect(fitSynopsisLines({ ...six, overflow: 0 })).toBe(6);
  });

  it('takes one line off for an overflow of one line, and a line for each 36 px more', () => {
    expect(fitSynopsisLines({ ...six, overflow: 1 })).toBe(5);
    expect(fitSynopsisLines({ ...six, overflow: 36 })).toBe(5);
    expect(fitSynopsisLines({ ...six, overflow: 37 })).toBe(4);
    expect(fitSynopsisLines({ ...six, overflow: 100 })).toBe(3);
  });

  it('counts the button "More" that a cut brings in', () => {
    // The text needs exactly six lines: at six there is no button. One line less frees 36 px but
    // brings in the 91 px button, so a 20 px overflow takes more than one line to cure.
    const exact = { max: 6, rendered: 6, content: 6, lineHeight: 36, moreShown: false };
    expect(fitSynopsisLines({ ...exact, overflow: 0 })).toBe(6);
    expect(fitSynopsisLines({ ...exact, overflow: 20 })).toBe(2);
    expect(MORE_BLOCK_HEIGHT).toBe(91);
  });

  it('does not count the button twice once it is on the page', () => {
    // Cutting from 6 to 4 lines with the button already shown frees 72 px.
    expect(fitSynopsisLines({ ...six, overflow: 72 })).toBe(4);
  });

  it('gives the button back when the whole text fits again', () => {
    // Three lines drawn with the button shown, a text of three lines: the button was stale, and
    // with it gone (91 px) the hero fits at the maximum.
    const stale = { max: 6, rendered: 3, content: 3, lineHeight: 36, moreShown: true };
    expect(fitSynopsisLines({ ...stale, overflow: 50 })).toBe(6);
  });

  it('never goes below the least, and never above the most', () => {
    expect(SYNOPSIS_MIN_LINES).toBe(2);
    expect(fitSynopsisLines({ ...six, overflow: 5000 })).toBe(2);
    expect(fitSynopsisLines({ ...six, max: 3, rendered: 3, overflow: -500 })).toBe(3);
  });

  it('measures a text shorter than the most by its own line count', () => {
    // Two lines of text drawn: nothing to cut, so a small overflow still leaves the maximum
    // (the caller never draws more lines than the text has).
    const short = { max: 6, rendered: 2, content: 2, lineHeight: 36, moreShown: false };
    expect(fitSynopsisLines({ ...short, overflow: -10 })).toBe(6);
    expect(fitSynopsisLines({ ...short, overflow: 10 })).toBe(2);
  });
});

describe('detailScrollOffset', () => {
  it('scrolls a block to the safe line: its measured top minus 54', () => {
    expect(SAFE_TOP).toBe(54);
    // A tall hero (logo, four lines, credits) pushes the seasons block to 812 px.
    expect(detailScrollOffset('episodes', { episodes: 812 })).toBe(758);
    expect(detailScrollOffset('episodes', { episodes: 760 })).toBe(706);
    expect(detailScrollOffset('cast', { cast: 760, similar: 1180 })).toBe(706);
    expect(detailScrollOffset('similar', { cast: 760, similar: 1180 })).toBe(1126);
    expect(detailScrollOffset('extras', { cast: 760, extras: 1000 })).toBe(946);
    expect(detailScrollOffset('similar', { episodes: 812, similar: 1424 })).toBe(1370);
  });

  it('keeps the hero at the origin whatever is measured', () => {
    expect(detailScrollOffset('hero', { episodes: 812 })).toBe(0);
    expect(detailScrollOffset('hero', {})).toBe(0);
  });

  it('leaves the page at the origin for a block that is missing or not yet measured', () => {
    expect(detailScrollOffset('episodes', {})).toBe(0);
    expect(detailScrollOffset('similar', { cast: 760 })).toBe(0);
    // Never above the origin, even for a block that starts within the safe area.
    expect(detailScrollOffset('cast', { cast: 20 })).toBe(0);
  });
});

describe('pillsScrollOffset', () => {
  it('scrolls just far enough that the pills row ends on the bottom safe line', () => {
    expect(pillsScrollOffset(1100, 1080)).toBe(74);
    expect(pillsScrollOffset(1040, 1080)).toBe(14);
    expect(pillsScrollOffset(1100, 720)).toBe(434);
  });

  it('does not scroll a row that already ends inside the safe area', () => {
    expect(pillsScrollOffset(1026, 1080)).toBe(0);
    expect(pillsScrollOffset(900, 1080)).toBe(0);
  });
});

describe('the seasons row and the episode grid', () => {
  it('scrolls the seasons block to the safe line like any other block', () => {
    expect(detailScrollOffset('seasons', { seasons: 812 })).toBe(758);
    expect(detailScrollOffset('seasons', { episodes: 812 })).toBe(0);
  });

  it('draws season posters of 220 x 330, 260 px apart, six and a bit across', () => {
    expect(SEASON_CARD).toEqual({ width: 220, height: 330 });
    expect(SEASON_STEP).toBe(260);
    expect(seasonsVisible()).toBe(6);
    // Poster, 22 px, the 57 px caption and the 14 px padding above and below.
    expect(SEASON_STRIP_HEIGHT).toBe(437);
  });

  it('fills the width between the insets with five stills, 16:9, 25 px apart', () => {
    const { columns, card, gap, inset, rowPitch } = EPISODE_GRID;
    expect(inset).toBe(DETAIL_INSET);
    expect(columns * card.width + (columns - 1) * gap).toBe(SCREEN_WIDTH - 2 * DETAIL_INSET);
    expect(Math.abs(card.width / card.height - 16 / 9)).toBeLessThan(0.01);
    // Still, 14 px, three caption lines of 31 + 26 + 78 px, a 40 px gap between the rows.
    expect(rowPitch).toBe(182 + 14 + 135 + 40);
  });
});

describe('the More Episodes row', () => {
  it('draws 330 x 186 stills (16:9) with the grid caption under them, four and a bit across', () => {
    expect(EPISODE_ROW_CARD.width).toBe(330);
    expect(EPISODE_ROW_CARD.height).toBe(186);
    expect(EPISODE_ROW_CARD.captionHeight).toBe(
      EPISODE_GRID.rowPitch - EPISODE_GRID.card.height - EPISODE_ROW_CARD.captionOffset - 40,
    );
    expect(rowVisibleCards(EPISODE_ROW_CARD)).toBe(4);
  });
});

describe('zoneOrder', () => {
  // The web's order below the hero (docs/roadmap.md, Detail pages).
  it("puts a movie's cast and crew first, then extras, trailers, the box set and similar titles", () => {
    expect(zoneOrder('item')).toEqual(['hero', 'cast', 'extras', 'trailers', 'boxSet', 'similar']);
  });

  it("puts a series' seasons and episodes first, its cast and crew after the trailers", () => {
    expect(zoneOrder('series')).toEqual([
      'hero',
      'seasons',
      'episodes',
      'extras',
      'trailers',
      'cast',
      'similar',
    ]);
  });

  it('ends a season and an episode with the cast and then the crew', () => {
    expect(zoneOrder('season')).toEqual(['hero', 'episodes', 'cast', 'crew']);
    expect(zoneOrder('episode')).toEqual(['hero', 'episodes', 'cast', 'crew']);
  });
});

describe('isAbove', () => {
  const movie = zoneOrder('item');
  const series = zoneOrder('series');

  it('is true for every block above the focused one', () => {
    expect(isAbove('hero', 'cast', movie)).toBe(true);
    expect(isAbove('hero', 'similar', movie)).toBe(true);
    expect(isAbove('cast', 'similar', movie)).toBe(true);
    expect(isAbove('hero', 'seasons', series)).toBe(true);
    expect(isAbove('seasons', 'episodes', series)).toBe(true);
    expect(isAbove('episodes', 'similar', series)).toBe(true);
  });

  it('is false for the focused block, the ones below it and the hero while it is focused', () => {
    expect(isAbove('hero', 'hero', movie)).toBe(false);
    expect(isAbove('cast', 'cast', movie)).toBe(false);
    expect(isAbove('similar', 'cast', movie)).toBe(false);
    expect(isAbove('similar', 'hero', movie)).toBe(false);
    expect(isAbove('episodes', 'seasons', series)).toBe(false);
  });

  it('follows the order of the page type: the cast is above the extras on a movie, below on a series', () => {
    expect(isAbove('cast', 'extras', movie)).toBe(true);
    expect(isAbove('extras', 'cast', movie)).toBe(false);
    expect(isAbove('cast', 'extras', series)).toBe(false);
    expect(isAbove('extras', 'cast', series)).toBe(true);
    expect(isAbove('trailers', 'cast', series)).toBe(true);
  });

  it('puts the extras before the trailers and the trailers before the box set', () => {
    expect(isAbove('extras', 'trailers', movie)).toBe(true);
    expect(isAbove('trailers', 'boxSet', movie)).toBe(true);
    expect(isAbove('boxSet', 'trailers', movie)).toBe(false);
    expect(isAbove('boxSet', 'similar', movie)).toBe(true);
    expect(isAbove('similar', 'boxSet', movie)).toBe(false);
  });

  it('puts the crew box below the cast on a season page', () => {
    const season = zoneOrder('season');
    expect(isAbove('cast', 'crew', season)).toBe(true);
    expect(isAbove('crew', 'cast', season)).toBe(false);
    expect(isAbove('episodes', 'cast', season)).toBe(true);
  });
});

describe('hero text column', () => {
  const luminance = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

  it('ends inside the full-strength shade of the stylesheet', () => {
    const stop = /rgba\(0, 0, 0, 0\.92\) (\d+)%/.exec(detailCss);
    expect(stop).not.toBeNull();
    const fullStrengthEdge = (Number(stop![1]) / 100) * SCREEN_WIDTH;
    expect(DETAIL_INSET + DETAIL_BODY_TEXT_WIDTH).toBeLessThanOrEqual(fullStrengthEdge);
  });

  it('keeps the secondary text at 4.5:1 over a white backdrop under the weakest shade', () => {
    const backdrop = 255 * (1 - DETAIL_SHADE_MIN_ALPHA);
    // --text-secondary is rgba(237, 237, 237, 0.6).
    const text = 0.6 * 237 + 0.4 * backdrop;
    expect(contrast(luminance(text), luminance(backdrop))).toBeGreaterThanOrEqual(4.5);
  });

  it('dims the backdrop to at least 0.85 black once scrolled, so text keeps 4.5:1 anywhere', () => {
    expect(DETAIL_SCROLLED_DIM_ALPHA).toBeGreaterThanOrEqual(0.85);
    const backdrop = 255 * (1 - DETAIL_SCROLLED_DIM_ALPHA);
    const text = 0.6 * 237 + 0.4 * backdrop;
    expect(contrast(luminance(text), luminance(backdrop))).toBeGreaterThanOrEqual(4.5);
    // The stylesheet draws exactly that alpha; e2e/flows/detail.hero.spec.ts checks the computed colour.
  });
});
