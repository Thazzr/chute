import { useState } from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { setFocus, getCurrentFocusKey } from '../../app/nav';
import { spySpatialSearch } from '../../app/nav/testing';
import { catalogItem } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { applyTextScale } from '../textScale';
import { PosterCard } from './Cards';
import { rowHeight } from './measures';
import { cardFocusKey, EXPLORE_KEY, Row, rowFocusKey, type RowProps } from './Row';
import { FocusIndexMemory } from './scroll';

const items = (count: number, prefix = 'i') =>
  Array.from({ length: count }, (_, i) =>
    catalogItem({ content_id: `${prefix}${i + 1}`, title: `Item ${i + 1}` }),
  );

type Item = ReturnType<typeof items>[number];

function TestRow({
  rowId = 'r',
  data = items(20),
  onExploreAll,
  memory,
  initialIndex,
  metrics,
  leadSpace,
}: {
  rowId?: string;
  data?: Item[];
  onExploreAll?: () => void;
  memory?: FocusIndexMemory;
  initialIndex?: number;
  metrics?: RowProps<Item>['metrics'];
  leadSpace?: RowProps<Item>['leadSpace'];
}) {
  return (
    <Row
      rowId={rowId}
      title={`Row ${rowId}`}
      shape="poster"
      items={data}
      getKey={(item) => item.content_id}
      memory={memory}
      initialIndex={initialIndex}
      metrics={metrics}
      leadSpace={leadSpace}
      onExploreAll={onExploreAll}
      renderCard={(item, ctx) => (
        <PosterCard
          item={item}
          focusKey={ctx.focusKey}
          onFocused={ctx.onFocused}
          onOpen={() => {}}
        />
      )}
    />
  );
}

// Extra room before the third card (100 px) and the sixth (60 px), as a group boundary asks.
const leadAtTwoAndFive = (item: Item) =>
  item.content_id === 'i3' ? 100 : item.content_id === 'i6' ? 60 : 0;
const noLead = () => 0;
const slotAt = (id: string) =>
  document.querySelector<HTMLElement>(`[data-focus-key="${key('r', id)}"]`)!.parentElement!;

const key = (rowId: string, id: string) => cardFocusKey(rowId, id);
const track = (rowId = 'r') =>
  document.querySelector<HTMLElement>(`[data-testid="row-${rowId}"] [data-testid="row-track"]`)!;
const mountedCards = (rowId = 'r') =>
  document.querySelectorAll(`[data-testid="row-${rowId}"] [data-focus-key]`).length;
const focusAt = async (focusKey: string) => {
  await act(async () => {
    await setFocus(focusKey);
  });
};

describe('Row with lead space', () => {
  it('places each slot, and its navigation rect, after the lead space of the items up to it', () => {
    renderWithSilo(<TestRow leadSpace={leadAtTwoAndFive} />);
    // A step is 205 px (185 + 20).
    expect(slotAt('i1').style.left).toBe('0px');
    expect(slotAt('i2').style.left).toBe('205px');
    expect(slotAt('i3').style.left).toBe('510px');
    expect(slotAt('i3')).toHaveAttribute('data-nav-rect', '510,0,185,278');
    expect(slotAt('i5').style.left).toBe('920px');
    expect(slotAt('i6').style.left).toBe('1185px');
    expect(slotAt('i6')).toHaveAttribute('data-nav-rect', '1185,0,185,278');
  });

  it('gives the explore slot no lead space of its own', () => {
    renderWithSilo(
      <TestRow data={items(3)} onExploreAll={() => {}} leadSpace={leadAtTwoAndFive} />,
    );
    const explore = document.querySelector<HTMLElement>(
      `[data-focus-key="${key('r', EXPLORE_KEY)}"]`,
    )!.parentElement!;
    expect(explore.style.left).toBe(`${3 * 205 + 100}px`);
  });

  it('scrolls by the place of the first visible card, and shows fewer cards at once', async () => {
    renderWithSilo(<TestRow leadSpace={leadAtTwoAndFive} />);
    await focusAt(key('r', 'i1'));
    // 160 px of lead space take one of the eight cards: seven fit, the seventh does not scroll.
    for (let i = 0; i < 6; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i7'));
    expect(track().style.transform).toBe('translateX(0px)');
    // The eighth scrolls to index 1 (before both lead spaces' items), then 2, 4 and 5.
    await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(-205px)');
    await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(-510px)');
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(-920px)');
    await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(-1185px)');
    // To the last card: the strip stops at index 13 of 20 (seven fit).
    for (let i = 0; i < 14; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i20'));
    expect(track().style.transform).toBe(`translateX(${-(13 * 205 + 160)}px)`);
    for (let i = 0; i < 19; i += 1) await pressKey(KEY.left);
    expect(track().style.transform).toBe('translateX(0px)');
  });

  it('never shows fewer than one card, however much lead space the row has', async () => {
    // 5000 px of lead space take far more than the usual eight cards.
    renderWithSilo(
      <TestRow data={items(3)} leadSpace={(item) => (item.content_id === 'i2' ? 5000 : 0)} />,
    );
    await focusAt(key('r', 'i1'));
    expect(track().style.transform).toBe('translateX(0px)');
    // Each Right makes the focused card the first visible one: the strip moves to its place.
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i2'));
    expect(track().style.transform).toBe(`translateX(${-(205 + 5000)}px)`);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i3'));
    expect(track().style.transform).toBe(`translateX(${-(410 + 5000)}px)`);
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(key('r', 'i1'));
    expect(track().style.transform).toBe('translateX(0px)');
  });

  it('follows the lead space of new items when the list changes', async () => {
    // One stable function: only the items change, so only they can tell the row to add up again.
    const leadOfMarked = (item: Item) => (item.title === 'Boundary' ? 100 : 0);
    const marked = (list: Item[], index: number) =>
      list.map((item, i) => (i === index ? { ...item, title: 'Boundary' } : item));
    // The boundary moves from the second item to the third, and the list gains an item.
    const a = marked(items(4), 1);
    const b = marked(items(5), 2);
    function Swapping() {
      const [second, setSecond] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setSecond(true)}>
            swap
          </button>
          <TestRow data={second ? b : a} leadSpace={leadOfMarked} />
        </>
      );
    }
    renderWithSilo(<Swapping />);
    expect(slotAt('i2').style.left).toBe('305px');
    expect(slotAt('i3').style.left).toBe('510px');
    fireEvent.click(screen.getByRole('button', { name: 'swap' }));
    expect(slotAt('i2').style.left).toBe('205px');
    expect(slotAt('i3').style.left).toBe('510px');
    expect(slotAt('i3')).toHaveAttribute('data-nav-rect', '510,0,185,278');
    expect(slotAt('i4').style.left).toBe('715px');
    expect(slotAt('i5').style.left).toBe('920px');
  });

  it('is the same as a row without the prop when the lead space is 0 everywhere', async () => {
    const { unmount } = renderWithSilo(<TestRow />);
    await focusAt(key('r', 'i1'));
    for (let i = 0; i < 8; i += 1) await pressKey(KEY.right);
    const plain = [slotAt('i9').style.left, track().style.transform];
    unmount();
    renderWithSilo(<TestRow leadSpace={noLead} />);
    await focusAt(key('r', 'i1'));
    for (let i = 0; i < 8; i += 1) await pressKey(KEY.right);
    expect([slotAt('i9').style.left, track().style.transform]).toEqual(plain);
    expect(plain).toEqual(['1640px', 'translateX(-205px)']);
  });
});

describe('Row', () => {
  it('decides Left and Right by index, without the library searching; its ends still go to the library', async () => {
    renderWithSilo(<TestRow data={items(4)} onExploreAll={() => {}} />);
    await act(async () => {});
    const search = spySpatialSearch();
    try {
      await pressKey(KEY.right);
      await pressKey(KEY.right);
      await pressKey(KEY.left);
      expect(getCurrentFocusKey()).toBe(key('r', 'i2'));
      // Through to the Explore all card at the end.
      await pressKey(KEY.right);
      await pressKey(KEY.right);
      await pressKey(KEY.right);
      expect(getCurrentFocusKey()).toBe(cardFocusKey('r', EXPLORE_KEY));
      expect(search.count).toBe(0);
      // The last card has no right neighbour: the library is asked (and finds none).
      await pressKey(KEY.right);
      expect(search.count).toBeGreaterThan(0);
      expect(getCurrentFocusKey()).toBe(cardFocusKey('r', EXPLORE_KEY));
    } finally {
      search.restore();
    }
  });

  it('shows its title and moves the focus card by card with Left and Right', async () => {
    renderWithSilo(<TestRow />);
    expect(screen.getByRole('heading', { name: 'Row r' })).toBeInTheDocument();
    await focusAt(key('r', 'i1'));
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i2'));
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i3'));
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(key('r', 'i2'));
    // Left at the first card stays put.
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(key('r', 'i1'));
  });

  it('scrolls with a transform only when the focus leaves the screen, and back', async () => {
    renderWithSilo(<TestRow />);
    await focusAt(key('r', 'i1'));
    expect(track().style.transform).toBe('translateX(0px)');
    // Eight poster cards fit; moving to the eighth does not scroll.
    for (let i = 0; i < 7; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i8'));
    expect(track().style.transform).toBe('translateX(0px)');
    // The ninth needs one step of 205 px (185 + 20).
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i9'));
    expect(track().style.transform).toBe('translateX(-205px)');
    await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(-410px)');
    // Back to the left edge the strip scrolls back.
    for (let i = 0; i < 9; i += 1) await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(key('r', 'i1'));
    expect(track().style.transform).toBe('translateX(0px)');
  });

  it('focuses a hovered, partly visible card without moving the strip; the next key scrolls as before', async () => {
    renderWithSilo(
      <>
        <TestRow />
        <TestRow rowId="other" data={items(3)} />
      </>,
    );
    await focusAt(key('r', 'i1'));
    // Eight poster cards fit; the ninth is mounted and peeks in at the right edge.
    const peeking = document.querySelector(`[data-focus-key="${key('r', 'i9')}"]`)!;
    fireEvent.mouseMove(peeking);
    await waitFor(() => expect(getCurrentFocusKey()).toBe(key('r', 'i9')));
    await act(async () => {});
    expect(track().style.transform).toBe('translateX(0px)');
    // The next key moves on from the hovered card and brings the tenth into view.
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i10'));
    expect(track().style.transform).toBe('translateX(-410px)');
    // The row was left on a hovered card: it is entered on that one, not where it last scrolled to.
    fireEvent.mouseMove(document.querySelector(`[data-focus-key="${key('r', 'i5')}"]`)!);
    await waitFor(() => expect(getCurrentFocusKey()).toBe(key('r', 'i5')));
    await focusAt(rowFocusKey('other'));
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i5'));
  });

  it('turns by the cards in view with the pointer, to both ends and no further, Explore all included', async () => {
    const memory = new FocusIndexMemory();
    renderWithSilo(
      <>
        <TestRow data={items(18)} onExploreAll={() => {}} memory={memory} />
        <TestRow rowId="other" data={items(3)} />
      </>,
    );
    fireEvent.mouseMove(document.body);
    // Nineteen cards of 205 px, eight in view: the last page starts at the twelfth.
    for (const card of [8, 11, 11]) {
      fireEvent.click(screen.getByTestId('page-on'));
      expect(track().style.transform).toBe(`translateX(${-card * 205}px)`);
    }
    // The row is entered on the card in view that is nearest to the one it was left on.
    expect(memory.get('r')).toBe(11);
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i12'));
    for (const card of [3, 0, 0]) {
      fireEvent.click(screen.getByTestId('page-back'));
      await act(async () => {});
      expect(track().style.transform).toBe(`translateX(${card === 0 ? 0 : -card * 205}px)`);
    }
    expect(getCurrentFocusKey()).toBe(key('r', 'i8'));
    // Left on the eighth card, which stays mounted beside the next page, and entered again.
    await focusAt(rowFocusKey('other'));
    fireEvent.click(screen.getByTestId('page-on'));
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i9'));
  });

  it('turns from where it starts, and by fewer cards where group gaps take room', () => {
    renderWithSilo(<TestRow initialIndex={12} leadSpace={leadAtTwoAndFive} />);
    fireEvent.mouseMove(document.body);
    // Seven of the twenty cards are in view, the thirteenth last: the row starts at the seventh.
    const at = (card: number) => `translateX(${card === 0 ? 0 : -(card * 205 + 160)}px)`;
    const dimmed = () =>
      ['page-back', 'page-on'].map((id) => screen.getByTestId(id).getAttribute('data-dimmed'));
    expect(track().style.transform).toBe(at(6));
    expect(dimmed()).toEqual(['false', 'false']);
    fireEvent.click(screen.getByTestId('page-on'));
    expect(track().style.transform).toBe(at(13));
    expect(dimmed()).toEqual(['false', 'true']);
    fireEvent.click(screen.getByTestId('page-back'));
    expect(track().style.transform).toBe(at(6));
    fireEvent.click(screen.getByTestId('page-back'));
    expect(track().style.transform).toBe(at(0));
    expect(dimmed()).toEqual(['true', 'false']);
  });

  it('stands at a page of its cards when their number changes after a turn', async () => {
    const counts = [30, 14, 8, 5];
    function Changing() {
      const [count, setCount] = useState(20);
      return (
        <>
          {counts.map((n) => (
            <button key={n} type="button" onClick={() => setCount(n)}>
              {`show ${n}`}
            </button>
          ))}
          <TestRow data={items(count)} />
        </>
      );
    }
    renderWithSilo(<Changing />);
    fireEvent.mouseMove(document.body);
    fireEvent.click(screen.getByTestId('page-on'));
    fireEvent.click(screen.getByTestId('page-on'));
    // More cards: the row stays, and there is a page to turn to. Fewer: it ends with the last one.
    const seen = counts.map((n) => {
      fireEvent.click(screen.getByText(`show ${n}`));
      const on = screen.queryByTestId('page-on')?.getAttribute('data-dimmed');
      return [track().style.transform, on];
    });
    expect(seen).toEqual([
      ['translateX(-2460px)', 'false'],
      ['translateX(-1230px)', 'true'],
      ['translateX(0px)', undefined],
      ['translateX(0px)', undefined],
    ]);
    // Six cards lie before the last page of fourteen: one turn back shows the first.
    fireEvent.click(screen.getByText('show 14'));
    fireEvent.click(screen.getByTestId('page-back'));
    expect(track().style.transform).toBe('translateX(0px)');
    // Its card is the eighth now, which a list of five does not have.
    fireEvent.click(screen.getByText('show 5'));
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i5'));
  });

  it('has no arrows when its cards fit', () => {
    renderWithSilo(<TestRow data={items(7)} onExploreAll={() => {}} />);
    fireEvent.mouseMove(document.body);
    expect(screen.queryByTestId('page-on')).toBeNull();
  });

  it('has arrows for Explore all alone, and keeps its card as long as a turn leaves it in view', async () => {
    renderWithSilo(<TestRow data={items(8)} onExploreAll={() => {}} initialIndex={3} />);
    fireEvent.mouseMove(document.body);
    const on = screen.getByTestId('page-on');
    expect(on).toHaveAttribute('data-dimmed', 'false');
    fireEvent.click(on);
    expect(track().style.transform).toBe('translateX(-205px)');
    expect(on).toHaveAttribute('data-dimmed', 'true');
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i4'));
    fireEvent.click(screen.getByTestId('page-back'));
    await act(async () => {});
    expect(track().style.transform).toBe('translateX(0px)');
    expect(getCurrentFocusKey()).toBe(key('r', 'i4'));
  });

  it('mounts only the cards near the viewport and follows the focus', async () => {
    renderWithSilo(<TestRow data={items(40)} />);
    // Eight visible plus four ahead.
    expect(mountedCards()).toBe(12);
    expect(document.querySelector(`[data-focus-key="${key('r', 'i30')}"]`)).toBeNull();
    await focusAt(key('r', 'i1'));
    for (let i = 0; i < 20; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i21'));
    expect(mountedCards()).toBeLessThanOrEqual(14);
    expect(document.querySelector(`[data-focus-key="${key('r', 'i21')}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-focus-key="${key('r', 'i1')}"]`)).toBeNull();
  });

  it('ends with an Explore all card when the row has more, and opens the row with OK', async () => {
    const onExploreAll = vi.fn();
    renderWithSilo(<TestRow data={items(3)} onExploreAll={onExploreAll} />);
    await focusAt(key('r', 'i3'));
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', EXPLORE_KEY));
    // It is the last card: Right goes nowhere.
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', EXPLORE_KEY));
    await pressKey(KEY.enter);
    expect(onExploreAll).toHaveBeenCalledTimes(1);
  });

  it('has no Explore all card without more cards', () => {
    renderWithSilo(<TestRow data={items(3)} />);
    expect(screen.queryByTestId('explore-all-art')).toBeNull();
    expect(mountedCards()).toBe(3);
  });

  it('remembers the focused card of each row: Down and Up land where the row was left', async () => {
    renderWithSilo(
      <>
        <TestRow rowId="a" data={items(10, 'a')} />
        <TestRow rowId="b" data={items(10, 'b')} />
      </>,
    );
    await focusAt(key('a', 'a1'));
    for (let i = 0; i < 4; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('a', 'a5'));
    await pressKey(KEY.down);
    // The second row was never visited: its first card.
    expect(getCurrentFocusKey()).toBe(key('b', 'b1'));
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('b', 'b3'));
    await pressKey(KEY.up);
    expect(getCurrentFocusKey()).toBe(key('a', 'a5'));
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(key('b', 'b3'));
  });

  it('starts at the remembered card, scrolled into view, when it is shown again', () => {
    const memory = new FocusIndexMemory();
    memory.set('r', 12);
    renderWithSilo(<TestRow data={items(20)} memory={memory} />);
    expect(document.querySelector(`[data-focus-key="${key('r', 'i13')}"]`)).not.toBeNull();
    // Scrolled so that card 13 is the last visible one: first visible index 5.
    expect(track().style.transform).toBe('translateX(-1025px)');
  });

  it('writes the focused index into the memory', async () => {
    const memory = new FocusIndexMemory();
    renderWithSilo(<TestRow memory={memory} />);
    await focusAt(key('r', 'i1'));
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(memory.get('r')).toBe(2);
  });
});

describe('Row initialIndex', () => {
  it('starts on that card, scrolled into view, when the memory holds none', () => {
    renderWithSilo(<TestRow data={items(20)} initialIndex={12} />);
    expect(document.querySelector(`[data-focus-key="${key('r', 'i13')}"]`)).not.toBeNull();
    expect(track().style.transform).toBe('translateX(-1025px)');
  });

  it('is entered on that card when the focus comes into the row', async () => {
    renderWithSilo(<TestRow data={items(20)} initialIndex={12} />);
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i13'));
  });

  it('gives way to the remembered card', async () => {
    const memory = new FocusIndexMemory();
    memory.set('r', 2);
    renderWithSilo(<TestRow data={items(20)} initialIndex={12} memory={memory} />);
    expect(track().style.transform).toBe('translateX(0px)');
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i3'));
  });

  it('starts on the first card for a negative index, with an Explore all card at the end', async () => {
    renderWithSilo(<TestRow data={items(3)} initialIndex={-1} onExploreAll={() => {}} />);
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i1'));
  });

  it('clamps an index past the end to the last card', async () => {
    renderWithSilo(<TestRow data={items(5)} initialIndex={40} />);
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i5'));
  });

  it('clamps a remembered index past the end to the last card, and one just past it too', async () => {
    const memory = new FocusIndexMemory();
    memory.set('r', 5);
    renderWithSilo(<TestRow data={items(5)} memory={memory} />);
    await focusAt(rowFocusKey('r'));
    expect(getCurrentFocusKey()).toBe(key('r', 'i5'));
  });
});

describe('Row metrics', () => {
  const metrics = { width: 330, height: 186, captionOffset: 14, captionHeight: 135 };

  it('steps by the card width plus the gap and fits as many cards as that leaves room for', async () => {
    renderWithSilo(<TestRow data={items(12)} metrics={metrics} />);
    await focusAt(key('r', 'i1'));
    // 1920 - 2 x 80 insets + 40 gap, over 370 px a card: four whole cards.
    for (let i = 0; i < 3; i += 1) await pressKey(KEY.right);
    expect(track().style.transform).toBe('translateX(0px)');
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('r', 'i5'));
    expect(track().style.transform).toBe('translateX(-370px)');
    const slot = document.querySelector<HTMLElement>('[data-testid="row-r"] .row-slot')!;
    expect(slot.style.left).toBe('0px');
    expect(slot.getAttribute('data-nav-rect')).toBe('0,0,330,186');
  });

  it('sizes the strip from the metrics, not from the shape', () => {
    renderWithSilo(<TestRow data={items(3)} metrics={metrics} />);
    const strip = document.querySelector<HTMLElement>('[data-testid="row-r"] .row-strip')!;
    // 186 + 14 + 135 of card block and 14 px padding above and below.
    expect(strip.style.height).toBe(`${186 + 14 + 135 + 28}px`);
  });

  it('is as tall as its cards need', () => {
    renderWithSilo(<TestRow data={items(3)} metrics={metrics} />);
    expect(screen.getByTestId('row-r').style.height).toBe(`${rowHeight(metrics, 1)}px`);
    expect(rowHeight(metrics, 1)).toBeGreaterThan(rowHeight('landscape', 1));
  });
});

it('grows with the text size while it is drawn: the settings answer after the first screen is up', () => {
  renderWithSilo(<TestRow />);
  const heights = () =>
    [screen.getByTestId('row-r'), document.querySelector<HTMLElement>('.row-strip')!].map((el) =>
      parseFloat(el.style.height),
    );
  const [row, strip] = heights();
  act(() => applyTextScale(1.25));
  // The title line (48 px) is 12 px higher, the caption (57 px) 15 px.
  expect(heights()).toEqual([row! + 12 + 15, strip! + 15]);
  act(() => applyTextScale(null));
  expect(heights()).toEqual([row, strip]);
});

describe('Row visibleCards', () => {
  it('scrolls once the focus passes the cards that fit the narrower column', async () => {
    renderWithSilo(
      <Row
        rowId="n"
        title="Narrow"
        shape="poster"
        items={items(12)}
        getKey={(item) => item.content_id}
        visibleCards={5}
        renderCard={(item, ctx) => (
          <PosterCard
            item={item}
            focusKey={ctx.focusKey}
            onFocused={ctx.onFocused}
            onOpen={() => {}}
          />
        )}
      />,
    );
    await act(async () => {
      await setFocus(cardFocusKey('n', 'i1'));
    });
    for (let i = 0; i < 5; i += 1) await pressKey(KEY.right);
    // The sixth card is focused: with five visible the strip has moved by one card (205 px).
    expect(screen.getByTestId('row-track').style.transform).toBe('translateX(-205px)');
  });
});
