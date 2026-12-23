import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import {
  BAR_LINGER_MS,
  BarAwayStore,
  ShellBarContext,
  useBarPointer,
  useContentAway,
  useReportBarHidden,
} from '../../app/shell/ShellBar';
import { account } from '../../test/apiFixtures';
import { library } from '../../test/flowFixtures';
import { homeSection } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { collectionCard, collectionTab, serveLibrary, titles } from '../../test/libraryFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { cardFocusKey, gridCardKey } from '../../ui/media';
import { HERO_PLAY_KEY } from '../home/Carousel';
import { LibraryScreen } from './LibraryScreen';
import { LibraryMemory } from './libraryMemory';

// The header leaves and returns with the shell's top bar, in every view.
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
});
afterAll(() => server.close());

const WITH_HERO = [
  homeSection('feat', 12, { featured: true, item_limit: 5, title: 'Trending' }),
  homeSection('first', 3, { title: 'First' }),
];
const TWO_ROWS = [
  homeSection('first', 3, { title: 'First' }),
  homeSection('second', 3, { title: 'Second' }),
];

/**
 * The top bar's part of the chain: it leaves while the content is away, tells the store, and
 * listens for what forgets the pointer.
 */
function FakeBar() {
  useBarPointer();
  useReportBarHidden(useContentAway());
  return null;
}

type View = 'recommended' | 'browse' | 'collections';

function setup(sections: ReturnType<typeof homeSection>[], view: View = 'recommended') {
  serveLibrary(server, {
    libraries: [library({ id: 'lib-1', name: 'Films', type: 'movies' })],
    sections: { 'lib-1': sections },
    browse: () => ({
      items: titles('Title', 40),
      total: 40,
      total_exact: true,
      window_cursor: 'c',
    }),
    collections: {
      'lib-1': collectionTab('lib-1', [
        {
          name: 'All',
          order: 0,
          cards: Array.from({ length: 20 }, (_, i) =>
            collectionCard(`c${i + 1}`, { title: `Coll ${i + 1}` }),
          ),
        },
      ]),
    },
  });
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const memory = new LibraryMemory();
  memory.selectView('movie', view);
  const store = new BarAwayStore();
  renderWithSilo(
    <ShellBarContext.Provider value={store}>
      <FakeBar />
      <LibraryScreen
        kind="movie"
        memory={memory}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onExploreSection={vi.fn()}
        onOpenCollection={vi.fn()}
      />
    </ShellBarContext.Provider>,
    { session },
  );
  return { store };
}

const head = () => screen.getByTestId('library-screen').querySelector('.library-head');
const away = () => head()?.getAttribute('data-away');
const focus = (key: string) => act(async () => void (await setFocus(key)));
const firstCard = cardFocusKey('lib-1/first', 'first-1');

describe('the library header and the top bar', () => {
  it('leaves with the top bar while the focus is in the rows under a hero, and is back when it returns to the hero', async () => {
    setup(WITH_HERO);
    await screen.findByTestId('hero-carousel');
    await screen.findByText('First');
    await focus(HERO_PLAY_KEY);
    expect(away()).toBe('false');
    await focus(firstCard);
    await waitFor(() => expect(away()).toBe('true'));
    await focus(HERO_PLAY_KEY);
    await waitFor(() => expect(away()).toBe('false'));
  });

  it('follows the bar answer, not the content: a bar shown by its key or pointer shows the header', async () => {
    const { store } = setup(WITH_HERO);
    await screen.findByText('First');
    await focus(firstCard);
    await waitFor(() => expect(away()).toBe('true'));
    act(() => store.reportBarHidden(false));
    expect(away()).toBe('false');
    act(() => store.reportBarHidden(true));
    expect(away()).toBe('true');
  });

  it('is shown when the focus returns from the rows to the selected segment, without hero buttons', async () => {
    setup(TWO_ROWS);
    await screen.findByText('First');
    await focus(cardFocusKey('lib-1/second', 'second-1'));
    await waitFor(() => expect(away()).toBe('true'));
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await waitFor(() => expect(getCurrentFocusKey()).toBe('lib-view:recommended'));
    expect(away()).toBe('false');
  });

  it('holds the top bar while a key has the focus on the header, and lets go when it leaves', async () => {
    const { store } = setup(TWO_ROWS);
    await screen.findByText('First');
    await focus(cardFocusKey('lib-1/second', 'second-1'));
    await waitFor(() => expect(away()).toBe('true'));
    expect(store.isHeld()).toBe(false);
    await focus('lib-view:recommended');
    expect(store.isHeld()).toBe(true);
    await waitFor(() => expect(away()).toBe('false'));
    await focus(firstCard);
    expect(store.isHeld()).toBe(false);
  });

  it('holds the top bar while the pointer moves over the header and for a moment after, and a key forgets it', async () => {
    const { store } = setup(TWO_ROWS);
    await screen.findByText('First');
    await focus(firstCard);
    fireEvent.mouseEnter(head()!);
    expect(store.isHeld()).toBe(false);
    fireEvent.mouseMove(head()!);
    expect(store.isHeld()).toBe(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.mouseLeave(head()!);
    act(() => vi.advanceTimersByTime(BAR_LINGER_MS - 1));
    expect(store.isHeld()).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(store.isHeld()).toBe(false);
    fireEvent.mouseMove(head()!);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(store.isHeld()).toBe(false);
  });

  it('without a hero: shown at the top, away once a later row has scrolled up, shown when back', async () => {
    setup(TWO_ROWS);
    await screen.findByText('First');
    await focus(firstCard);
    await act(async () => {});
    expect(away()).toBe('false');
    await focus(cardFocusKey('lib-1/second', 'second-1'));
    await waitFor(() => expect(away()).toBe('true'));
    await focus(firstCard);
    await waitFor(() => expect(away()).toBe('false'));
  });

  it('Browse: away once the grid has scrolled, shown at scroll 0', async () => {
    setup([], 'browse');
    await screen.findAllByText('Title 2');
    await focus(gridCardKey('browse:lib-1:movie', 'Title1'));
    expect(away()).toBe('false');
    for (let i = 0; i < 2; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(away()).toBe('true'));
    for (let i = 0; i < 2; i += 1) await pressKey(KEY.up);
    await waitFor(() => expect(away()).toBe('false'));
  });

  it('Collections: away once the grid has scrolled, shown at scroll 0', async () => {
    setup([], 'collections');
    await screen.findByText('Coll 1');
    await focus(gridCardKey('collections:lib-1', 'c1'));
    expect(away()).toBe('false');
    for (let i = 0; i < 2; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(away()).toBe('true'));
    for (let i = 0; i < 2; i += 1) await pressKey(KEY.up);
    await waitFor(() => expect(away()).toBe('false'));
  });
});
