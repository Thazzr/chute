/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCurrentFocusKey, HOLD_OK_MS, setFocus } from '../../app/nav';
import { catalogItem } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { LandscapeCard, PosterCard } from './Cards';
import { CatalogRow } from './CatalogRow';
import { cardFocusKey } from './Row';

const { frameRenders } = vi.hoisted(() => ({ frameRenders: vi.fn() }));
// Every card's frame calls this hook once per render, and nothing else on a card does.
vi.mock('../../app/nav', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/nav')>();
  return {
    ...actual,
    useFocusHeir: (focusKey: string) => {
      frameRenders(focusKey);
      return actual.useFocusHeir(focusKey);
    },
  };
});

const film = (n: number) => catalogItem({ content_id: `m${n}`, title: `Film ${n}`, type: 'movie' });

/** A row of three films, as Home and the library draw it, with the first one focused. */
async function row() {
  const onOpen = vi.fn();
  const onPlay = vi.fn();
  const onHold = vi.fn();
  renderWithSilo(
    <CatalogRow
      rowId="r"
      title="Films"
      shape="poster"
      items={[film(1), film(2), film(3)]}
      hasMore={false}
      mounted
      prefetchRow={false}
      rowIndex={0}
      onOpen={onOpen}
      onPlay={onPlay}
      onHoldCard={onHold}
      onExploreAll={() => undefined}
      onRowFocused={() => undefined}
    />,
  );
  await act(() => setFocus(cardFocusKey('r', 'm1')));
  return { onOpen, onPlay, onHold };
}

const card = (n: number) => screen.getByRole('button', { name: new RegExp(`Film ${n}`) });
const discs = () => screen.queryAllByTestId('card-play');
/** The pointer moves on the card's title, beside the disc. */
const pointAt = (n: number) => fireEvent.mouseMove(within(card(n)).getByTestId('card-title'));

describe('the play disc shows', () => {
  it('on the card the pointer moves over, one at a time', async () => {
    await row();
    expect(discs()).toHaveLength(0);
    pointAt(2);
    expect(discs()).toHaveLength(1);
    expect(card(2)).toContainElement(discs()[0]!);
    pointAt(3);
    expect(discs()).toHaveLength(1);
    expect(card(3)).toContainElement(discs()[0]!);
    // Moving on to the disc itself is no leaving.
    fireEvent.mouseMove(discs()[0]!);
    expect(card(3)).toContainElement(discs()[0]!);
  });

  it('not for a card that slides under a resting pointer', async () => {
    await row();
    fireEvent.mouseOver(card(1));
    fireEvent.mouseEnter(card(1));
    expect(discs()).toHaveLength(0);
    pointAt(1);
    fireEvent.mouseOver(card(2));
    fireEvent.mouseEnter(card(2));
    expect(card(1)).toContainElement(discs()[0]!);
  });

  it('until the pointer moves off the card, which keeps the focus', async () => {
    await row();
    pointAt(1);
    expect(discs()).toHaveLength(1);
    fireEvent.mouseMove(document.body);
    expect(discs()).toHaveLength(0);
    expect(getCurrentFocusKey()).toBe(cardFocusKey('r', 'm1'));
  });

  it('while the pointer moves over the symbol in its middle, an SVG', async () => {
    await row();
    pointAt(1);
    const symbol = discs()[0]!.querySelector('svg')!;
    fireEvent.mouseMove(symbol);
    expect(card(1)).toContainElement(discs()[0]!);
    fireEvent.mouseMove(symbol.firstElementChild!);
    expect(card(1)).toContainElement(discs()[0]!);
  });

  it.each([
    ['Left', KEY.left],
    ['Up', KEY.up],
    ['Right', KEY.right],
    ['Down', KEY.down],
    ['OK', KEY.enter],
    ['Back', KEY.back],
    ['Play', 415],
    ['the yellow key', 405],
  ])('until %s is pressed', async (_name, keyCode) => {
    await row();
    pointAt(1);
    expect(discs()).toHaveLength(1);
    await pressKey(keyCode);
    expect(discs()).toHaveLength(0);
  });

  it('until OK goes down on the card, which waits for a hold and stops the event', async () => {
    await row();
    pointAt(1);
    expect(discs()).toHaveLength(1);
    fireEvent.keyDown(card(1), { keyCode: KEY.enter });
    expect(discs()).toHaveLength(0);
  });

  it('without drawing the card again', () => {
    renderWithSilo(
      <>
        <PosterCard item={film(1)} focusKey="a" onOpen={vi.fn()} onPlay={vi.fn()} />
        <LandscapeCard item={film(2)} focusKey="b" onOpen={vi.fn()} onPlay={vi.fn()} />
      </>,
    );
    frameRenders.mockClear();
    for (const n of [1, 2, 1]) {
      pointAt(n);
      expect(card(n)).toContainElement(discs()[0]!);
    }
    fireEvent.mouseMove(document.body);
    expect(discs()).toHaveLength(0);
    expect(frameRenders).not.toHaveBeenCalled();
  });

  it('until any key is pressed, and again with the next movement', async () => {
    await row();
    pointAt(1);
    expect(discs()).toHaveLength(1);
    // The TV reports the hidden cursor as this key.
    await pressKey(1537);
    expect(discs()).toHaveLength(0);
    pointAt(1);
    expect(discs()).toHaveLength(1);
  });

  it.each([
    ['PosterCard', PosterCard],
    ['LandscapeCard', LandscapeCard],
  ] as const)('on a %s only with a play handler and something to play', (_name, Card) => {
    const show = (over: Partial<Parameters<typeof Card>[0]>) => {
      const view = renderWithSilo(
        <Card
          item={film(1)}
          focusKey="c"
          onOpen={() => undefined}
          onPlay={() => undefined}
          {...over}
        />,
      );
      pointAt(1);
      const shown = discs().length;
      view.unmount();
      return shown;
    };
    const series = catalogItem({ content_id: 's1', title: 'Film 1', type: 'series' });
    expect(show({})).toBe(1);
    expect(show({ onPlay: undefined })).toBe(0);
    expect(show({ item: series })).toBe(0);
    expect(show({ item: { ...series, play_content_id: 'e1' } })).toBe(1);
  });

  it('not on a card of the end screen, where OK plays already', () => {
    renderWithSilo(
      <LandscapeCard
        item={film(1)}
        focusKey="c"
        onOpen={() => undefined}
        onPlay={() => undefined}
        onDeck
      />,
    );
    pointAt(1);
    expect(discs()).toHaveLength(0);
  });
});

describe('a click', () => {
  it('on the disc plays the card and does not open it', async () => {
    const { onOpen, onPlay } = await row();
    pointAt(2);
    fireEvent.click(discs()[0]!);
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(film(2));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it.each([
    ['PosterCard', PosterCard],
    ['LandscapeCard', LandscapeCard],
  ] as const)(
    'on the disc of a %s hands on the series itself, like the Play key',
    (_name, Card) => {
      const series = catalogItem({
        content_id: 's1',
        title: 'Film 1',
        type: 'series',
        play_content_id: 'e1',
      });
      const onPlay = vi.fn();
      renderWithSilo(<Card item={series} focusKey="c" onOpen={vi.fn()} onPlay={onPlay} />);
      fireEvent.keyDown(card(1), { keyCode: 415 });
      pointAt(1);
      fireEvent.click(discs()[0]!);
      expect(onPlay.mock.calls).toEqual([[series], [series]]);
    },
  );

  it('beside the disc opens the card and does not play it', async () => {
    const { onOpen, onPlay } = await row();
    pointAt(2);
    fireEvent.click(within(card(2)).getByTestId('art-tile'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(film(2));
    expect(onPlay).not.toHaveBeenCalled();
  });
});

describe('the pointer held on the disc', () => {
  afterEach(() => vi.useRealTimers());

  it('opens the menu of the card once, and the release plays and opens nothing', async () => {
    const { onOpen, onPlay, onHold } = await row();
    pointAt(1);
    const disc = discs()[0]!;
    vi.useFakeTimers();
    fireEvent.mouseDown(disc);
    act(() => vi.advanceTimersByTime(HOLD_OK_MS));
    expect(onHold).toHaveBeenCalledExactlyOnceWith(film(1));
    fireEvent.mouseUp(disc);
    fireEvent.click(disc);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onPlay).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('goes on while the pointer moves on the disc and from there onto the title', async () => {
    const { onHold } = await row();
    pointAt(1);
    const disc = discs()[0]!;
    vi.useFakeTimers();
    fireEvent.mouseDown(disc);
    fireEvent.mouseMove(disc);
    pointAt(1);
    act(() => vi.advanceTimersByTime(HOLD_OK_MS));
    expect(onHold).toHaveBeenCalledExactlyOnceWith(film(1));
  });
});

describe('the disc is no control', () => {
  it('has no focus key and no tab stop, and assistive technology does not see it', async () => {
    await row();
    const name = card(1).textContent;
    pointAt(1);
    const disc = discs()[0]!;
    expect(disc).toHaveAttribute('aria-hidden', 'true');
    for (const el of [disc, ...disc.querySelectorAll('*')]) {
      expect(el).not.toHaveAttribute('data-focus-key');
      expect(el).not.toHaveAttribute('tabindex');
      expect(el).not.toHaveAttribute('role');
      expect(el.matches('button, a, input')).toBe(false);
    }
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(card(1).textContent).toBe(name);
  });

  it('is no stop for the arrow keys: the next press goes to the next card', async () => {
    await row();
    pointAt(1);
    expect(discs()).toHaveLength(1);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(cardFocusKey('r', 'm2'));
    pointAt(2);
    expect(discs()).toHaveLength(1);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(cardFocusKey('r', 'm3'));
    pointAt(3);
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(cardFocusKey('r', 'm2'));
  });
});

describe('the look of the disc', () => {
  const PROPERTIES = ['size', 'opacity', 'fill', 'symbol', 'hover-scale'];

  it.each(PROPERTIES)('takes its %s from one place', (name) => {
    const css = readFileSync('src/styles/media.css', 'utf-8');
    expect(css.match(new RegExp(`--card-play-${name}:`, 'g'))).toHaveLength(1);
    expect(css).toContain(`var(--card-play-${name})`);
  });

  it('is a target of at least 75 px that animates transform and opacity only, on its own layer', () => {
    const css = readFileSync('src/styles/media.css', 'utf-8');
    expect(Number(/--card-play-size: (\d+)px/.exec(css)?.[1])).toBeGreaterThanOrEqual(75);
    const rule = /\.card-play \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('width: var(--card-play-size)');
    expect(rule).toContain('height: var(--card-play-size)');
    expect(rule).toContain('will-change: transform, opacity');
    expect(rule).toMatch(/transition: transform var\(--transition\);/);
    expect(/@keyframes card-play-in \{([\s\S]*?)\n\}/.exec(css)?.[1]?.replace(/\s+/g, '')).toBe(
      'from{opacity:0;}',
    );
  });
});
