import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Focusable,
  FocusGroup,
  focusPlace,
  getCurrentFocusKey,
  Navigator,
  setFocus,
  useFocusHeir,
  type FocusPlace,
  type NavApi,
} from '../nav';
import { Button } from '../ui';
import { KEY } from '../../test/keys';
import { ACTION_NOTICE_MS, ActionNotice, NoticeProvider, QuietNotices, useNotify } from '.';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Lets time pass, with the navigation's promises run too. */
const settle = (ms = 20) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Longer than the navigation library waits before it restores a focus it believes lost. */
const RESTORE = 400;

/** False when the browser's own action was cancelled. */
async function press(keyCode: number, options: { repeat?: boolean } = {}) {
  let left = true;
  act(() => {
    left = fireEvent.keyDown(document.activeElement ?? window, { keyCode, ...options });
  });
  await settle();
  return left;
}
async function tap(keyCode: number) {
  await press(keyCode);
  act(() => void fireEvent.keyUp(window, { keyCode }));
  await settle();
}

const ALL = ['c1', 'c2', 'c3', 'c4'];

let notify: (text: string) => void;
let setCards: (cards: string[]) => void;
/** Shows an element that takes the focus when it appears, unless somebody has it. */
let showLate: () => void;
let nav: NavApi<string>;
const undo = vi.fn();
beforeEach(() => undo.mockReset());

function Card({ id, onClick }: { id: string; onClick: () => void }) {
  const noteFocus = useFocusHeir(id);
  return (
    <Focusable focusKey={id} onFocused={noteFocus} onClick={onClick}>
      {id}
    </Focusable>
  );
}

/** A list whose cards leave it on OK. Entering it lands on its second card, the place `c2` left. */
function List() {
  const say = useNotify();
  const [cards, setShown] = useState(ALL);
  const [late, setLate] = useState(false);
  const [place, setPlace] = useState<FocusPlace | null>(null);
  useEffect(() => {
    notify = say;
    setCards = setShown;
    showLate = () => setLate(true);
  }, [say]);
  return (
    <>
      <FocusGroup focusKey="list" enterable preferredChildFocusKey={cards[1]}>
        {cards.map((id) => (
          <Card
            key={id}
            id={id}
            onClick={() => {
              setPlace(focusPlace());
              setShown(cards.filter((card) => card !== id));
            }}
          />
        ))}
      </FocusGroup>
      {late ? (
        <Focusable focusKey="late" autoFocus>
          late
        </Focusable>
      ) : null}
      {place ? (
        <ActionNotice
          text="Removed"
          label="Undo"
          place={place}
          onAction={undo}
          onClose={() => setPlace(null)}
        />
      ) : null}
    </>
  );
}

function renderList() {
  render(
    <NoticeProvider>
      <Navigator
        initial="list"
        renderScreen={(name, api) => {
          nav = api;
          if (name === 'list') return <List />;
          return (
            <>
              {name === 'player' ? <QuietNotices /> : null}
              <Button focusKey={name} autoFocus>
                {name}
              </Button>
            </>
          );
        }}
      />
    </NoticeProvider>,
  );
}

const button = () => screen.getByRole('button', { name: 'Undo' });
const gone = () => expect(screen.queryByRole('dialog')).toBeNull();
/** The element has the focus, now and once the library's restore delay is over. */
async function focusStays(text: string) {
  expect(screen.getByText(text)).toHaveFocus();
  await settle(RESTORE);
  expect(screen.getByText(text)).toHaveFocus();
  expect(getCurrentFocusKey()).toBe(text);
}
async function removeSecond() {
  renderList();
  await settle();
  await act(() => setFocus('c2'));
  await tap(KEY.enter);
  expect(screen.queryByText('c2')).toBeNull();
}

describe('a notice with a button', () => {
  it('is a dialog named by its text, not a modal one, and its button has and keeps the focus', async () => {
    await removeSecond();
    const notice = screen.getByRole('dialog', { name: 'Removed' });
    expect(notice).toBe(screen.getByTestId('notice'));
    expect(notice).not.toHaveAttribute('aria-modal');
    expect(notice).toHaveAttribute('data-focus-trap');
    expect(screen.queryByRole('status')).toBeNull();
    expect(button()).toHaveFocus();
    await settle(RESTORE);
    expect(button()).toHaveFocus();
  });

  it.each(['OK', 'a click'])('%s runs the action once and closes it', async (how) => {
    await removeSecond();
    if (how === 'OK') await tap(KEY.enter);
    else fireEvent.click(button());
    await settle();
    expect(undo).toHaveBeenCalledTimes(1);
    gone();
    await focusStays('c3');
  });

  it.each([
    ['Left', KEY.left],
    ['Right', KEY.right],
    ['Up', KEY.up],
    ['Down', KEY.down],
    ['Back', KEY.back],
  ])('%s closes it and does nothing else', async (_name, key) => {
    await removeSecond();
    await tap(key);
    gone();
    expect(undo).not.toHaveBeenCalled();
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
    await focusStays('c3');
    // The keys go on from there.
    await tap(KEY.down);
    expect(screen.getByText('c4')).toHaveFocus();
  });

  it('closes when its time is over, not before', async () => {
    renderList();
    await settle();
    await act(() => setFocus('c2'));
    act(() => screen.getByText('c2').click());
    // Nothing has been waited for since the notice appeared.
    act(() => vi.advanceTimersByTime(ACTION_NOTICE_MS - 1));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    gone();
    await settle();
    expect(undo).not.toHaveBeenCalled();
    await focusStays('c3');
  });

  it('has its time from when it appeared, also when its owner renders again', async () => {
    await removeSecond();
    await settle(ACTION_NOTICE_MS / 2);
    act(() => setCards(['c1', 'c3']));
    await settle(ACTION_NOTICE_MS / 2);
    gone();
  });

  it('leaves its successor the full time', async () => {
    await removeSecond();
    await tap(KEY.right);
    await settle(4000);
    await tap(KEY.enter);
    expect(screen.queryByText('c3')).toBeNull();
    // The time of the first one is over by now.
    await settle(3000);
    expect(button()).toHaveFocus();
    await settle(3000);
    gone();
  });

  it.each([
    ['Play', 415],
    ['the yellow key', 405],
    ['a digit', 48],
  ])(
    '%s is no business of its own: neither kept from the app nor a reason to close or to stay',
    async (_name, keyCode) => {
      const heard = vi.fn();
      const listen = (e: KeyboardEvent) => heard(e.keyCode);
      renderList();
      await settle();
      await act(() => setFocus('c2'));
      act(() => screen.getByText('c2').click());
      window.addEventListener('keydown', listen);
      act(() => vi.advanceTimersByTime(ACTION_NOTICE_MS / 2));
      act(() => void fireEvent.keyDown(document.body, { keyCode }));
      window.removeEventListener('keydown', listen);
      expect(heard).toHaveBeenCalledExactlyOnceWith(keyCode);
      act(() => vi.advanceTimersByTime(ACTION_NOTICE_MS / 2 - 1));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      gone();
      await settle();
    },
  );

  it('gives way to a plain notice', async () => {
    await removeSecond();
    act(() => notify('Marked as watched'));
    expect(screen.getAllByTestId('notice')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Marked as watched');
    await settle();
    expect(undo).not.toHaveBeenCalled();
    await focusStays('c3');
  });

  it('takes the place of a plain notice, and a later plain one is shown as ever', async () => {
    renderList();
    await settle();
    act(() => notify('Marked as watched'));
    await act(() => setFocus('c2'));
    await tap(KEY.enter);
    expect(screen.getAllByTestId('notice')).toHaveLength(1);
    expect(screen.getByTestId('notice')).toHaveTextContent('Removed');
    await tap(KEY.back);
    expect(screen.queryByTestId('notice')).toBeNull();
    act(() => notify('Added to favorites'));
    expect(screen.getByRole('status')).toHaveTextContent('Added to favorites');
  });

  it.each(['player', 'page'])('goes with its screen (%s), which has the focus', async (next) => {
    await removeSecond();
    act(() => nav.push(next));
    expect(screen.queryByTestId('notice')).toBeNull();
    await settle();
    expect(undo).not.toHaveBeenCalled();
    await focusStays(next);
    act(() => nav.pop());
    await settle();
    expect(screen.queryByTestId('notice')).toBeNull();
  });
});

describe('a held key', () => {
  it('OK that led to the notice does not press its button', async () => {
    await removeSecond();
    await press(KEY.enter, { repeat: true });
    await press(KEY.enter, { repeat: true });
    expect(undo).not.toHaveBeenCalled();
    expect(button()).toHaveFocus();
  });

  it.each([
    ['an arrow key', KEY.down],
    ['Back', KEY.back],
  ])('%s that closed it does nothing more until it is pressed again', async (_name, key) => {
    await removeSecond();
    await press(key);
    gone();
    for (let i = 0; i < 4; i += 1) {
      await settle(100);
      expect(await press(key, { repeat: true })).toBe(false);
    }
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
    expect(screen.getByText('c3')).toHaveFocus();
    // The next press is the screen's again, and so are its repeats.
    await tap(KEY.up);
    expect(screen.getByText('c1')).toHaveFocus();
    await press(KEY.down);
    await settle(100);
    await press(KEY.down, { repeat: true });
    expect(screen.getByText('c4')).toHaveFocus();
  });
});

describe('the focus while the notice shows and after it', () => {
  it('is not taken by an element that appears and asks for it', async () => {
    await removeSecond();
    act(() => setCards(['c1', 'c3', 'c4', 'c5']));
    act(() => showLate());
    await settle(RESTORE);
    expect(button()).toHaveFocus();
  });

  it('goes to the card when that is there again before the notice closes', async () => {
    await removeSecond();
    act(() => setCards(ALL));
    await settle();
    expect(button()).toHaveFocus();
    await tap(KEY.back);
    await focusStays('c2');
  });

  it('goes to the card when that comes back later', async () => {
    await removeSecond();
    await tap(KEY.enter);
    expect(screen.getByText('c3')).toHaveFocus();
    act(() => setCards(ALL));
    await settle();
    await focusStays('c2');
  });

  it('stays where the viewer has gone in the meantime', async () => {
    await removeSecond();
    await tap(KEY.enter);
    await tap(KEY.down);
    act(() => setCards(ALL));
    await settle();
    await focusStays('c4');
  });

  it('stays where the pointer has put it, and an arrow key still closes the notice only', async () => {
    await removeSecond();
    fireEvent.mouseMove(screen.getByText('c4'));
    await settle();
    expect(screen.getByText('c4')).toHaveFocus();
    await tap(KEY.up);
    gone();
    await focusStays('c4');
    // Not for the card either, when that comes back.
    act(() => setCards(ALL));
    await settle();
    await focusStays('c4');
  });
});
