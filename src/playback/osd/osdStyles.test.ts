/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fontSizesPx } from '../../test/cssFontSize';

const css = readFileSync('src/styles.css', 'utf-8');
const tokens = readFileSync('src/styles/tokens.css', 'utf-8');

const SEGMENT_KINDS = ['intro', 'recap', 'credits', 'preview'];

// The overlay marks its focus with `data-focused` (PlayerOsd, Scrubber); these checks keep the
// stylesheet selecting exactly that, so a rename on either side cannot hide the focus again.
describe('player overlay focus styles', () => {
  it.each([
    ".player-scrubber[data-focused='true']",
    ".player-scrubber[data-focused='true'] .player-scrubber-thumb",
  ])('styles %s', (selector) => {
    expect(css).toContain(selector);
  });
});

describe('scrub preview and chapter ticks styles', () => {
  /** The declarations of the rule that starts with exactly `selector {`. */
  const rule = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
  };

  it('lets the pointer through the card, so hovering it cannot make it flicker', () => {
    expect(rule('.player-preview')).toContain('pointer-events: none');
  });

  it('moves the card by transform only, on its own layer', () => {
    const card = rule('.player-preview');
    expect(card).toContain('will-change: transform');
    expect(card).not.toMatch(/transition|backdrop-filter/);
  });

  it('rounds the card, with the thumbnail flush at the top: no padding, a thin light edge on top of it', () => {
    const card = rule('.player-preview-card');
    expect(card).toContain('border-radius: 12px');
    expect(card).toContain('overflow: hidden');
    expect(card).not.toMatch(/padding/);
    expect(rule('.player-preview-image')).not.toMatch(/padding|margin|outline/);
    // The edge is an overlay (an inset ring), so the thumbnail cannot cover it.
    const edge = rule('.player-preview-card::after');
    expect(edge).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.08)');
    expect(rule('.player-preview')).not.toMatch(/padding|overflow/);
  });

  it('sets the card text as the web does, scaled: 22 px time, 20 px lines, dot of 10 px', () => {
    const time = rule('.player-preview-time');
    expect(fontSizesPx(time)).toEqual([22]);
    expect(time).toContain('tabular-nums');
    expect(time).toContain('justify-content: space-between');
    const chapter = rule('.player-preview-chapter');
    expect(fontSizesPx(chapter)).toEqual([20]);
    expect(chapter).toContain('rgba(255, 255, 255, 0.5)');
    expect(chapter).toContain('white-space: nowrap');
    const segment = rule('.player-preview-segment');
    expect(fontSizesPx(segment)).toEqual([20]);
    expect(rule('.player-preview-range')).toContain('rgba(255, 255, 255, 0.45)');
    expect(rule('.player-preview-dot')).toContain('width: 10px');
    expect(rule('.player-preview-text')).toContain('padding: 10px 16px');
  });

  it('colours the dot of each segment kind like its tint on the track', () => {
    for (const kind of SEGMENT_KINDS) {
      expect(rule(`.player-preview-dot[data-kind='${kind}']`), kind).toContain(
        `background: rgb(var(--segment-${kind}));`,
      );
    }
  });

  it('draws the notch as a 28 by 14 px triangle outside the clipped card', () => {
    const notch = rule('.player-preview-notch');
    expect(notch).toContain('width: 28px');
    expect(notch).toContain('height: 14px');
    expect(notch).toContain('overflow: hidden');
    expect(rule('.player-preview-notch::before')).toContain('rotate(45deg)');
    expect(rule('.player-preview-notch::before')).toContain('background: rgba(23, 23, 23, 0.95)');
  });

  it('keeps the card above the Info panel, which stands above the overlay gradient', () => {
    const zOf = (body: string) => Number(/z-index: (\d+)/.exec(body)?.[1]);
    const menus = readFileSync('src/styles/player-menus.css', 'utf-8');
    const info = menus.slice(
      menus.indexOf('.player-info {'),
      menus.indexOf('}', menus.indexOf('.player-info {')),
    );
    expect(zOf(info)).toBeGreaterThan(0);
    expect(zOf(rule('.player-preview'))).toBeGreaterThan(zOf(info));
    // The gradient is the overlay's own background, so a child of the overlay paints over it
    // without the overlay needing a z-index of its own.
    expect(rule('.player-osd')).toContain('linear-gradient');
    expect(rule('.player-osd')).not.toMatch(/z-index/);
  });

  it('draws chapter ticks very fine: 2 by 14 px, white at 55 %, taller than the track', () => {
    const tick = rule('.player-scrubber-tick');
    expect(tick).toContain('width: 2px');
    expect(tick).toContain('height: 14px');
    expect(tick).toContain('rgba(255, 255, 255, 0.55)');
  });

  it('raises the highlighted segment to a 12 px pill with a 2 px white ring, above the rail', () => {
    const pill = rule('.player-scrubber-pill');
    expect(pill).toContain('height: 12px');
    expect(pill).toContain('box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.8)');
    // It comes before the progress in the markup, so the progress covers its played part.
    expect(
      readFileSync('src/playback/osd/Scrubber.tsx', 'utf-8').indexOf('player-scrubber-pill'),
    ).toBeLessThan(
      readFileSync('src/playback/osd/Scrubber.tsx', 'utf-8').indexOf('player-scrubber-played'),
    );
  });

  it('fills the card #171717 at 95 %, with no blur or shadow on it', () => {
    expect(rule('.player-preview-card')).toContain('background: rgba(23, 23, 23, 0.95)');
    for (const selector of [
      '.player-preview',
      '.player-preview-card',
      '.player-preview-image',
      '.player-preview-text',
    ]) {
      expect(rule(selector), selector).not.toMatch(/backdrop-filter|filter:|blur\(|box-shadow/);
    }
  });
});

describe('overlay layout styles', () => {
  const rule = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
  };

  it('keeps Exit a pill at least 75 px tall with text of at least 20 px', () => {
    const exit = rule('.player-exit');
    expect(exit).toContain('height: var(--target)');
    expect(exit).toContain('border-radius: calc(var(--target) / 2)');
    expect(exit).toContain('font-size: var(--fs-tab)');
  });

  it('tints each segment kind on the scrubber in the web player’s colour, without a filter', () => {
    const channels = SEGMENT_KINDS.map(
      (kind) => new RegExp(`--segment-${kind}: ([^;]*);`).exec(tokens)?.[1],
    );
    // Blue, orange, purple and cyan.
    expect(channels).toEqual(['81, 162, 255', '255, 137, 4', '194, 122, 255', '0, 211, 242']);
    for (const kind of SEGMENT_KINDS) {
      // One rule for the stretch and for the pill under the preview time.
      const body = rule(
        `.player-scrubber-band[data-kind='${kind}'],\n.player-scrubber-pill[data-kind='${kind}']`,
      );
      expect(body, kind).toContain(`background: rgba(var(--segment-${kind}), 0.45);`);
      expect(body, kind).not.toMatch(/backdrop-filter|filter:|blur\(/);
    }
    expect(rule('.player-scrubber-band')).not.toMatch(/backdrop-filter|filter:|blur\(/);
  });

  it('right-aligns the clock above the scrubber, 22 px, never shrinking, inside the safe area', () => {
    const clock = rule('.player-osd-clock');
    expect(clock).toContain('text-align: right');
    expect(clock).toContain('flex-shrink: 0');
    expect(clock).toContain('white-space: pre');
    expect(fontSizesPx(clock)[0]).toBeGreaterThanOrEqual(22);
    // The overlay's own padding keeps its content, the clock included, off the screen edge.
    expect(rule('.player-osd')).toContain('padding: 72px var(--safe-x) var(--safe-y)');
    // The title block's second line no longer carries it.
    expect(rule('.player-osd-meta')).not.toContain('tabular');
  });

  it('uses no backdrop filter or blur on the overlay, its buttons and Exit', () => {
    for (const selector of ['.player-osd', '.player-osd-top', '.player-btn', '.player-exit']) {
      expect(rule(selector), selector).not.toMatch(/backdrop-filter|filter:|blur\(/);
    }
  });

  it('makes every button a target of at least 75 px, and draws the small ones inside it', () => {
    const size = (body: string, property: 'width' | 'height') =>
      /var\(--target\)/.test(new RegExp(`${property}: ([^;]*);`).exec(body)?.[1] ?? '')
        ? 75
        : /var\(--player-play\)/.test(new RegExp(`${property}: ([^;]*);`).exec(body)?.[1] ?? '')
          ? 88
          : Number.parseInt(new RegExp(`${property}: (\\d+)px`).exec(body)?.[1] ?? '0', 10);
    for (const selector of ['.player-btn', '.player-btn-play']) {
      expect(size(rule(selector), 'width'), selector).toBeGreaterThanOrEqual(75);
      expect(size(rule(selector), 'height'), selector).toBeGreaterThanOrEqual(75);
    }
    // The spacer of a missing episode neighbour has the footprint of a button, so Play stays centred.
    expect(rule('.player-btn-spacer')).toContain('width: var(--target)');
    expect(rule('.player-btn-spacer')).toContain('height: var(--target)');
    // The small buttons draw 67 px (75 less 4 px each side) in their 75 px target; play draws 88.
    expect(rule('.player-btn-small::before')).toContain('inset: 4px');
    expect(rule('.player-btn-play')).toContain('width: var(--player-play)');
  });

  it('keeps the skip number at 20 px', () => {
    expect(fontSizesPx(rule('.player-skip-glyph-number'))).toEqual([20]);
  });

  it('sets the title 28 px and the episode line 20 px, single line', () => {
    const title = rule('.player-osd-title');
    expect(fontSizesPx(title)).toEqual([28]);
    expect(fontSizesPx(rule('.player-osd-meta'))).toEqual([20]);
    expect(rule('.player-osd-meta')).toContain('white-space: nowrap');
  });

  it('has no row of the old times and no heading cover', () => {
    expect(css).not.toContain('.player-osd-times');
    expect(css).not.toContain('data-covered');
    expect(css).not.toContain('player-cue-aside');
  });
});

describe('player menu styles', () => {
  const menus = readFileSync('src/styles/player-menus.css', 'utf-8');
  const tokens = readFileSync('src/styles/tokens.css', 'utf-8');
  const block = (selector: string) => {
    const start = menus.indexOf(`${selector} {`);
    return start < 0 ? '' : menus.slice(start, menus.indexOf('}', start));
  };

  it('is flat: no blur, no backdrop filter, no shadow', () => {
    expect(menus).not.toMatch(/backdrop-filter|filter:|blur\(|box-shadow/);
  });

  it('stands the popover above its button, right-aligned, with a solid rounded surface', () => {
    const popover = block('.player-popover');
    expect(popover).toContain('right: 0');
    expect(popover).toMatch(/bottom: calc\(100% \+ var\(--player-menu-gap\)\)/);
    const box = block('.player-menu');
    expect(box).toContain('background: rgba(0, 0, 0, 0.9)');
    expect(box).toContain('border-radius: 12px');
  });

  it('keeps the popover inside the safe area: no wider than the screen less both margins, no taller than the room above the buttons', () => {
    const box = block('.player-menu');
    expect(box).toContain('max-width: calc(100vw - 2 * var(--safe-x))');
    // The top safe margin and what is under the popover (see menuStyles.test.ts).
    expect(box).toContain('max-height: calc(100vh - var(--safe-y) - var(--player-menu-below))');
    // A longer list scrolls inside it.
    expect(block('.player-menu-scroll')).toContain('overflow-y: auto');
  });

  it('shows the focus of a row as the white fill with dark text and a ring', () => {
    const row =
      /\.player-menu-row:focus,\s*\.player-menu-row:hover \{([^}]*)\}/.exec(menus)?.[1] ?? '';
    expect(row).toContain('background: var(--focus-fill)');
    expect(row).toContain('color: var(--focus-content)');
    expect(row).toContain('var(--focus-ring)');
  });

  it('keeps rows at least 75 px tall and headings at 20 px', () => {
    expect(tokens).toContain('--target: 75px');
    expect(block('.player-menu-row')).toContain('min-height: var(--target)');
    expect(block('.player-menu-heading')).toContain('font-size: var(--fs-small)');
    expect(fontSizesPx(block('.player-menu-heading'))).toEqual([20]);
  });

  it('fills the focused row of the playing chapter with the focus fill, like any focused row', () => {
    const rule =
      /\.player-menu-chapter\[data-current='true'\]:focus,\s*\.player-menu-chapter\[data-current='true'\]:hover \{([^}]*)\}/.exec(
        menus,
      )?.[1] ?? '';
    expect(rule).toContain('background: var(--focus-fill)');
    expect(rule).toContain('color: var(--focus-content)');
  });

  it('sets the headings in small letter-spaced capitals', () => {
    const heading = block('.player-menu-heading');
    expect(heading).toContain('text-transform: uppercase');
    expect(heading).toContain('letter-spacing');
  });

  it('puts the Info panel on the left inside the safe area, below Exit, solid and flat', () => {
    const panel = block('.player-info');
    expect(panel).toContain('left: var(--safe-x)');
    expect(panel).toContain('top: calc(var(--safe-y) + var(--target)');
    // A little see-through, so it sits on the picture; no blur or filter for it.
    const alpha = Number(/background: rgba\(21, 23, 28, (0\.\d+)\)/.exec(panel)?.[1]);
    expect(alpha).toBeGreaterThanOrEqual(0.7);
    expect(alpha).toBeLessThanOrEqual(0.9);
    // Fixed, so it is placed against the screen although it is a child of the overlay.
    expect(panel).toContain('position: fixed');
    expect(panel).not.toMatch(/backdrop-filter|filter:|blur\(|box-shadow/);
  });

  it('makes the Info panel about 1100 px wide with two columns, as tall as its content', () => {
    const panel = block('.player-info');
    expect(panel).toContain('width: 1100px');
    expect(panel).toContain('display: grid');
    expect(panel).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)');
    // It stays inside the safe area on a narrower screen and above the scrubber and the buttons.
    expect(panel).toContain('max-width: calc(100vw - 2 * var(--safe-x))');
    expect(panel).toContain('max-height: calc(100vh - 2 * var(--safe-y)');
    // No fixed height or bottom: it takes its content's height.
    expect(panel).not.toMatch(/(^|[\s;])(height|bottom):/);
  });

  it('lays the Info footer in the right column (no spanning) and lets its long text wrap', () => {
    const footer = block('.player-info-footer');
    expect(footer).not.toContain('grid-column');
    expect(footer).toContain('border-top');
    const text = block('.player-info-footer .player-info-fact dd');
    expect(text).toContain('white-space: normal');
    expect(text).not.toContain('nowrap');
  });

  it('keeps the Info rows compact: 30 px rows, 22 px text, nothing under 20 px', () => {
    expect(block('.player-info-fact')).toContain('min-height: 30px');
    expect(fontSizesPx(block('.player-info-fact'))).toEqual([22]);
    const sizes = fontSizesPx(menus.slice(menus.indexOf('.player-info {')));
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) expect(size).toBeGreaterThanOrEqual(20);
    expect(block('.player-info .player-menu-heading')).not.toMatch(/font-size/);
    expect(block('.player-menu-heading')).toContain('font-size: var(--fs-small)');
  });

  it('no longer carries the options panel', () => {
    expect(menus).not.toContain('player-options');
    expect(menus).not.toContain('--options-width');
  });
});
