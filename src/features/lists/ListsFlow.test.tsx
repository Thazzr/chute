// The tab "Your Stuff" in the shell, by the remote's keys: its three views over the server's lists,
// their tools, and the way to a title and back.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Focusable, getCurrentFocusKey, Navigator, setFocus, type NavApi } from '../../app/nav';
import { NoticeProvider } from '../../app/notice';
import { ShellScreen } from '../../app/shell/ShellScreen';
import { ShellMemory } from '../../app/shell/tabs';
import { SiloProvider } from '../../app/SiloContext';
import { I18nProvider } from '../../i18n';
import { BASE_URL } from '../../test/apiFixtures';
import { branding, catalogPage, profile, profileCollection } from '../../test/flowFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { pressYellowKey } from '../../test/hold';
import { KEY, pressKey } from '../../test/keys';
import { serveLibrary, titles } from '../../test/libraryFixtures';
import { listed, serveLists } from '../../test/listsFixtures';
import { expectPlayedFromCard, pressPlayKey } from '../../test/playKey';
import { newQueryClient, testDevice, withCardMenu } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { CardPrefsProvider, gridCardKey } from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { useSetUserFlag, type UserFlag } from '../detail/itemActions';
import type { ListSelection, PersonalList } from './lists';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Screen = { name: 'shell' } | ({ name: 'detail' } & DetailTarget);

/** A title's page as far as these tests need it: its two flags, switched off by the page's own hook. */
function DetailStandIn({ id }: { id: string }) {
  const setFlag = useSetUserFlag();
  const off = (flag: UserFlag) => () => setFlag.mutate({ id, flag, on: false });
  return (
    <main data-testid="detail-stand-in">
      <Focusable focusKey="off-favorites" autoFocus onClick={off('is_favorite')}>
        Page of {id}
      </Focusable>
      <Focusable focusKey="off-watchlist" onClick={off('in_watchlist')}>
        Off the watchlist
      </Focusable>
    </main>
  );
}

function serve(
  lists: Parameters<typeof serveLists>[1] = {},
  options: Parameters<typeof serveLists>[2] = {},
) {
  serveLibrary(server);
  serveSettings(server);
  server.use(
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(profileCollection([profile({ id: 'p1', name: 'Alex' })])),
    ),
    http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())),
  );
  return serveLists(server, lists, options);
}

function renderLists(
  options: {
    view?: PersonalList;
    selection?: ListSelection;
    memory?: ShellMemory;
    queryClient?: QueryClient;
  } = {},
) {
  const memory = options.memory ?? new ShellMemory();
  memory.selectTab('yourStuff');
  if (options.view) memory.lists.show(options.view);
  if (options.selection) memory.lists.select(memory.lists.view, options.selection);
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  const onOpenSettings = vi.fn();
  const renderScreen = (shown: Screen, nav: NavApi<Screen>) =>
    shown.name === 'detail' ? (
      <DetailStandIn id={shown.itemId} />
    ) : (
      <ShellScreen
        memory={memory}
        onPlay={onPlay}
        onOpenDetail={(target) => {
          onOpenDetail(target);
          nav.push({ name: 'detail', ...target });
        }}
        onExploreSection={() => undefined}
        onOpenCollection={() => undefined}
        onOpenPerson={() => undefined}
        onOpenBoxSet={() => undefined}
        onSwitchProfile={() => undefined}
        onSwitchServer={() => undefined}
        onOpenSettings={() => {
          onOpenSettings();
          nav.push({ name: 'detail', itemId: 'settings' });
        }}
        launchMode="every"
        onLaunchMode={() => undefined}
      />
    );
  const view = render(
    <QueryClientProvider client={options.queryClient ?? newQueryClient()}>
      <I18nProvider lang="en">
        <SiloProvider baseUrl={BASE_URL} session={signedInSession()} device={testDevice}>
          <NoticeProvider>
            <CardPrefsProvider>
              <Navigator<Screen>
                initial={{ name: 'shell' }}
                renderScreen={withCardMenu(renderScreen)}
              />
            </CardPrefsProvider>
          </NoticeProvider>
        </SiloProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { ...view, memory, onPlay, onOpenDetail, onOpenSettings };
}

const element = (key: string) => document.querySelector(`[data-focus-key="${key}"]`);
const card = (list: PersonalList, id: string) => gridCardKey(`list:${list}`, id);
const pillKey = (list: PersonalList) => `lib-view:${list}`;
const shownCards = (list: PersonalList) =>
  Array.from(document.querySelectorAll(`[data-focus-key^="${card(list, '')}"]`)).map((el) =>
    el.getAttribute('data-focus-key')!.slice(card(list, '').length),
  );
const count = () => screen.getByTestId('browse-count').textContent;

async function focus(key: string) {
  await waitFor(() => expect(element(key)).not.toBeNull());
  await act(async () => void (await setFocus(key)));
  await waitFor(() => expect(getCurrentFocusKey()).toBe(key));
}

/** The focus is there, and still is once the library's restore delay is over. */
async function focusStays(key: string) {
  await waitFor(() => expect(element(key)).toHaveFocus());
  await restoreDelayPassed();
  expect(element(key)).toHaveFocus();
  expect(getCurrentFocusKey()).toBe(key);
}

/** Goes by the arrows to an entry of what is open and presses OK. */
async function choose(entry: HTMLElement) {
  for (const key of [KEY.down, KEY.up]) {
    for (let i = 0; i < 14 && document.activeElement !== entry; i += 1) await pressKey(key);
  }
  expect(entry).toHaveFocus();
  await pressKey(KEY.enter);
}

const chooseRow = async (name: RegExp) =>
  choose(await screen.findByRole('menuitemradio', { name }));

/** Opens a card's menu with the remote and chooses an entry. */
async function chooseInMenu(key: string, name: string) {
  await focus(key);
  await pressYellowKey();
  const menu = await screen.findByTestId('card-menu');
  await choose(within(menu).getByRole('button', { name }));
}

const confirmRemoval = async () =>
  choose(
    within(await screen.findByTestId('history-remove')).getByRole('button', { name: 'Remove' }),
  );

/** Holds the writes back until the returned function is called. */
function hold(state: { gate: Promise<void> }) {
  let release = () => undefined as void;
  state.gate = new Promise((resolve) => (release = resolve));
  return () => act(async () => release());
}

/** What "All Media" asks for: the types the app can open, by name. */
const OPENABLE = {
  groups: [
    {
      match: 'any',
      rules: ['movie', 'series', 'season', 'episode'].map((value) => ({
        field: 'type',
        op: 'is',
        value,
      })),
    },
  ],
};

/** As in the app, what was read stays in the cache while something else is shown. */
const cachingClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const three = () => ['a', 'b', 'c'].map((id) => listed(id));

describe('the views', () => {
  it('are the favourites, the watchlist and the history, the favourites first', async () => {
    serve();
    renderLists();
    const pills = within(await screen.findByTestId('view-pills')).getAllByRole('tab');
    expect(pills.map((pill) => pill.textContent)).toEqual(['Favorites', 'Watchlist', 'History']);
    expect(pills[0]).toHaveAttribute('aria-selected', 'true');
  });

  it.each<[PersonalList, string]>([
    ['favorites', 'List order'],
    ['watchlist', 'List order'],
    ['history', 'Watch history'],
  ])('the %s read their source in its own order, of every type', async (view, sort) => {
    // The app cannot open a book: it is neither shown nor counted.
    const book = listed('book', { type: 'audiobook' });
    const state = serve({ [view]: [book, ...three()] });
    renderLists({ view });
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
    expect(state.reads).toEqual([{ source: view, limit: 40, ...OPENABLE }]);
    expect(state.widths).toEqual(['273']);
    expect(screen.getByRole('button', { name: `Sort · ${sort}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All Media' })).toBeInTheDocument();
    expect(count()).toBe('3 results');
    expect(document.querySelector('.alpha-rail')).toBeNull();
  });

  it('counts a single title in words of its own', async () => {
    serve({ favorites: [listed('a')] });
    renderLists();
    await waitFor(() => expect(count()).toBe('1 result'));
  });

  it('reads on page by page, asking for the total only once', async () => {
    const state = serve(
      {},
      {
        page: ({ cursor }) => ({
          ...catalogPage(titles('Page', 40, 'movie', cursor ? 40 : 0)),
          total: 80,
          page: cursor ? { has_more: false } : { has_more: true, next_cursor: 'c2' },
        }),
      },
    );
    renderLists({ view: 'watchlist' });
    await focus(card('watchlist', 'Page1'));
    for (let i = 0; i < 8 && state.reads.length < 2; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(state.reads).toHaveLength(2));
    expect(state.reads[1]).toEqual({
      source: 'watchlist',
      limit: 40,
      cursor: 'c2',
      skip_total: true,
      ...OPENABLE,
    });
    expect(count()).toBe('80 results');
    for (let i = 0; i < 3; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(shownCards('watchlist')).toContain('Page43'));
  });

  it('show the grid skeleton while the list is read', async () => {
    serve();
    let answer = () => undefined as void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post(`${BASE_URL}/api/v2/catalog/query`, async () => {
        await answered;
        return HttpResponse.json(catalogPage(three()));
      }),
    );
    renderLists();
    expect(await screen.findByTestId('grid-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('browse-count')).toBeNull();
    await act(async () => answer());
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    expect(screen.queryByTestId('grid-skeleton')).toBeNull();
  });

  it('say when a list cannot be read, and try again', async () => {
    let fail = true;
    const state = serve(
      { favorites: three() },
      { page: () => (fail ? new HttpResponse(null, { status: 500 }) : undefined) as Response },
    );
    renderLists();
    expect(await screen.findByTestId('browse-error')).toBeInTheDocument();
    fail = false;
    await focus(pillKey('favorites'));
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe('browse-retry');
    await pressKey(KEY.enter);
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    expect(state.reads).toHaveLength(2);
  });

  it('say that a list is empty in one line, and Down stays on the switch', async () => {
    serve();
    renderLists();
    expect(await screen.findByTestId('browse-empty')).toHaveTextContent(/^No items found\.$/);
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(pillKey('favorites'));
    await pressKey(KEY.down);
    await focusStays(pillKey('favorites'));
  });
});

describe('the arrows and Back', () => {
  it('go from the tab over the switch into the grid and back up, and Back step by step to Home', async () => {
    serve({ favorites: three() });
    renderLists();
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    expect(screen.getByRole('button', { name: 'Your Stuff' })).toHaveFocus();
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(pillKey('favorites'));
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(card('favorites', 'a'));
    await pressKey(KEY.up);
    expect(getCurrentFocusKey()).toBe('browse-sort');
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    expect(getCurrentFocusKey()).toBe(pillKey('favorites'));
    await pressKey(KEY.back);
    expect(screen.getByRole('button', { name: 'Your Stuff' })).toHaveFocus();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
  });

  it('change the view with OK on its segment, and go on to the tools', async () => {
    const state = serve({ favorites: three(), history: [listed('h')] });
    const { memory } = renderLists();
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    await focus(pillKey('favorites'));
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(pillKey('history'));
    await pressKey(KEY.enter);
    await waitFor(() => expect(shownCards('history')).toEqual(['h']));
    expect(memory.lists.view).toBe('history');
    expect(state.reads.map(({ source }) => source)).toEqual(['favorites', 'history']);
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe('browse-sort');
  });

  it('open a title and come back onto its card', async () => {
    serve({ watchlist: three() });
    const { onOpenDetail } = renderLists({ view: 'watchlist' });
    await focus(card('watchlist', 'b'));
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('detail-stand-in')).toHaveTextContent('Page of b');
    expect(onOpenDetail).toHaveBeenCalledOnce();
    await pressKey(KEY.back);
    await focusStays(card('watchlist', 'b'));
    expect(screen.getByRole('tab', { name: 'Watchlist' })).toHaveAttribute('aria-selected', 'true');
  });

  it('leave the focus to a viewer who has moved on before the list came back without the card', async () => {
    const state = serve({ favorites: three() });
    renderLists();
    await focus(card('favorites', 'b'));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    state.lists.favorites = [listed('a'), listed('c')];
    let answer = () => undefined as void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.post(`${BASE_URL}/api/v2/catalog/query`, async () => {
        await answered;
        return HttpResponse.json(catalogPage(state.lists.favorites!));
      }),
    );
    await pressKey(KEY.back);
    await screen.findByTestId('grid-skeleton');
    await pressKey(KEY.left);
    const calendar = screen.getByRole('button', { name: 'Calendar' });
    expect(calendar).toHaveFocus();
    await act(async () => answer());
    await waitFor(() => expect(shownCards('favorites')).toEqual(['a', 'c']));
    await restoreDelayPassed();
    expect(calendar).toHaveFocus();
  });

  it('come back from the settings onto the avatar, not into the grid', async () => {
    serve({ favorites: three() });
    const { onOpenSettings } = renderLists();
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    await focus('shell-avatar');
    await pressKey(KEY.enter);
    await choose(await screen.findByRole('menuitem', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    await screen.findByTestId('detail-stand-in');
    await pressKey(KEY.back);
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    await focusStays('shell-avatar');
  });

  it('go from the avatar to Home with Back, not to the switch', async () => {
    serve({ favorites: three() });
    renderLists();
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    await focus('shell-avatar');
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
  });

  it('play a card with the Play key', async () => {
    serve({ favorites: three() });
    const { onPlay, onOpenDetail } = renderLists();
    await focus(card('favorites', 'b'));
    await pressPlayKey();
    expectPlayedFromCard(onPlay, onOpenDetail, 'b');
  });
});

describe('the sort and the type', () => {
  it('are asked of the server, named by the buttons and kept for each view', async () => {
    const state = serve({ favorites: three(), watchlist: three() });
    const { memory, unmount } = renderLists();
    await focus(card('favorites', 'c'));
    await focus('browse-sort');
    await pressKey(KEY.enter);
    const list = await screen.findByTestId('sort-list');
    expect(within(list).getAllByRole('menuitemradio')).toHaveLength(13);
    // The own order has no direction to show.
    expect(within(list).getByRole('menuitemradio', { checked: true }).textContent).toMatch(
      /^List order\W*$/,
    );
    await chooseRow(/^Year/);
    await waitFor(() => expect(state.reads).toHaveLength(2));
    expect(state.reads[1]).toEqual({
      source: 'favorites',
      sort: 'year',
      order: 'desc',
      limit: 40,
      ...OPENABLE,
    });
    await focusStays('browse-sort');
    expect(element('browse-sort')).toHaveTextContent('Sort · Year');
    // The new list starts at its first title.
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(card('favorites', 'a'));

    await focus('browse-filter');
    await pressKey(KEY.enter);
    const types = await screen.findByTestId('type-list');
    expect(
      within(types)
        .getAllByRole('menuitemradio')
        .map((row) => row.textContent),
    ).toEqual(['All Media✓', 'Movies & Series', 'Movies', 'Series', 'Episodes']);
    await chooseRow(/^Movies & Series/);
    await waitFor(() => expect(state.reads).toHaveLength(3));
    expect(state.reads[2]).toEqual({
      source: 'favorites',
      type: 'video',
      sort: 'year',
      order: 'desc',
      limit: 40,
    });
    await focusStays('browse-filter');
    expect(element('browse-filter')).toHaveTextContent('Movies & Series');

    // The next visit of the tab: this view as it was, another one in its own order.
    unmount();
    renderLists({ memory });
    await waitFor(() => expect(state.reads).toHaveLength(4));
    expect(state.reads[3]).toEqual(state.reads[2]);
    await focus(pillKey('watchlist'));
    await pressKey(KEY.enter);
    await waitFor(() => expect(state.reads).toHaveLength(5));
    expect(state.reads[4]).toEqual({ source: 'watchlist', limit: 40, ...OPENABLE });
  });

  it('ask for the other direction when the sort is chosen again', async () => {
    const state = serve({ history: three() });
    renderLists({ view: 'history', selection: { sort: 'title', descending: false, type: 'all' } });
    await focus('browse-sort');
    await waitFor(() => expect(state.reads).toHaveLength(1));
    expect(state.reads[0]).toMatchObject({ sort: 'title', order: 'asc' });
    await pressKey(KEY.enter);
    await chooseRow(/^Title/);
    await waitFor(() => expect(state.reads).toHaveLength(2));
    expect(state.reads[1]).toMatchObject({ sort: 'title', order: 'desc' });
  });

  it.each<[PersonalList, string]>([
    ['favorites', 'Sort · Year'],
    ['watchlist', 'Sort · Year'],
    ['history', 'Sort · Watch history'],
  ])('of the %s name the order the profile saved on another client', async (view, name) => {
    const state = serve(
      {},
      {
        page: () => ({
          ...catalogPage(three()),
          effective_sort: { field: 'year', order: 'desc' },
        }),
      },
    );
    renderLists({ view });
    await waitFor(() => expect(shownCards(view)).toHaveLength(3));
    expect(element('browse-sort')).toHaveTextContent(name);
    if (view === 'history') return;
    // Chosen again it turns round, like one that was chosen here.
    await focus('browse-sort');
    await pressKey(KEY.enter);
    await chooseRow(/^Year/);
    await waitFor(() => expect(state.reads).toHaveLength(2));
    expect(state.reads[1]).toMatchObject({ sort: 'year', order: 'asc' });
  });

  it('name the type again that a cached list is shown with', async () => {
    serve({ favorites: three() });
    renderLists({ queryClient: cachingClient() });
    await focus(card('favorites', 'a'));
    for (const name of ['Movies', 'All Media']) {
      await focus('browse-filter');
      await pressKey(KEY.enter);
      await chooseRow(new RegExp(`^${name}(✓)?$`));
      await waitFor(() => expect(element('browse-filter')).toHaveTextContent(name));
    }
  });

  it('close with Back onto their button, without a new read', async () => {
    const state = serve({ favorites: three() });
    renderLists();
    await focus(card('favorites', 'a'));
    await focus('browse-filter');
    await pressKey(KEY.enter);
    await screen.findByTestId('type-list');
    await pressKey(KEY.back);
    expect(screen.queryByTestId('type-list')).toBeNull();
    await focusStays('browse-filter');
    expect(state.reads).toHaveLength(1);
  });
});

describe.each<[PersonalList, string, string, string, string]>([
  [
    'favorites',
    'Remove from Favorites',
    'off-favorites',
    'Removed from favorites',
    'Failed to update favorites',
  ],
  [
    'watchlist',
    'Remove from Watchlist',
    'off-watchlist',
    'Removed from watchlist',
    'Failed to update watchlist',
  ],
])('removing a title from the %s', (view, entry, offButton, done, failed) => {
  it('takes the card out before the server answers, and the next one has the focus', async () => {
    const state = serve({ [view]: three() });
    const release = hold(state);
    renderLists({ view });
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    expect(count()).toBe('2 results');
    await focusStays(card(view, 'c'));
    expect(state.writes).toEqual([`DELETE ${view}/b`]);
    expect(state.reads).toHaveLength(1);
    await release();
    expect(await screen.findByTestId('notice')).toHaveTextContent(new RegExp(done, 'i'));
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await focusStays(card(view, 'c'));
    expect(shownCards(view)).toEqual(['a', 'c']);
  });

  it('takes a card of a later page out at once, and one off the count', async () => {
    const state = serve(
      {},
      {
        page: ({ cursor }) => ({
          ...catalogPage(
            Array.from({ length: 40 }, (_, i) => listed(`t${(cursor ? 40 : 0) + i + 1}`)),
          ),
          total: 80,
          page: cursor ? { has_more: false } : { has_more: true, next_cursor: 'c2' },
        }),
      },
    );
    hold(state);
    renderLists({ view });
    await focus(card(view, 't1'));
    for (let i = 0; i < 7; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(shownCards(view)).toContain('t43'));
    await chooseInMenu(card(view, 't43'), entry);
    await waitFor(() => expect(shownCards(view)).not.toContain('t43'));
    expect(shownCards(view)).toContain('t44');
    expect(count()).toBe('79 results');
  });

  it('keeps the card out when a read from before the removal is answered', async () => {
    let answer = () => undefined as void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const state = serve(
      { [view]: three() },
      {
        page: async () => {
          if (state.reads.length > 1) await answered;
          return catalogPage(three());
        },
      },
    );
    hold(state);
    const queryClient = cachingClient();
    renderLists({ view, queryClient });
    await focus(card(view, 'b'));
    act(() => void queryClient.invalidateQueries({ queryKey: ['library'] }));
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    await act(async () => answer());
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'c']);
    expect(count()).toBe('2 results');
  });

  it('takes it out of every sort that was read, and off no count it was not in', async () => {
    let reading = Promise.resolve();
    const state = serve(
      { [view]: [listed('a'), listed('b'), listed('s', { type: 'series' })] },
      {
        page: async (query) => {
          await reading;
          return query.type === 'series'
            ? catalogPage([listed('s', { type: 'series' })])
            : undefined;
        },
      },
    );
    renderLists({ view, queryClient: cachingClient() });
    const pick = async (tool: string, name: RegExp, shows: string[]) => {
      await focus(tool);
      await pressKey(KEY.enter);
      await chooseRow(name);
      await waitFor(() => expect(shownCards(view)).toEqual(shows));
    };
    await focus(card(view, 'a'));
    await pick('browse-sort', /^Year/, ['a', 'b', 's']);
    await pick('browse-sort', /^List order/, ['a', 'b', 's']);
    await pick('browse-filter', /^Series/, ['s']);
    await pick('browse-filter', /^All Media/, ['a', 'b', 's']);
    await waitFor(() => expect(state.reads).toHaveLength(5));
    // From here on nothing is read or written any more: only the cache can show something.
    reading = new Promise(() => undefined);
    hold(state);
    await chooseInMenu(card(view, 'a'), entry);
    await waitFor(() => expect(shownCards(view)).toEqual(['b', 's']));
    await pick('browse-sort', /^Year/, ['b', 's']);
    expect(count()).toBe('2 results');
    await pick('browse-sort', /^List order/, ['b', 's']);
    await pick('browse-filter', /^Series/, ['s']);
    expect(count()).toBe('1 result');
  });

  it.each([
    ['before', false],
    ['after', true],
  ])(
    'puts only the refused card back, at its place, %s the list was read again',
    async (_when, readAgain) => {
      let reading = Promise.resolve();
      const state = serve(
        { [view]: ['a', 'b', 'c', 'd'].map((id) => listed(id)) },
        { page: () => reading.then(() => undefined) },
      );
      renderLists({ view });
      await waitFor(() => expect(shownCards(view)).toHaveLength(4));
      const first = hold(state);
      await chooseInMenu(card(view, 'b'), entry);
      await waitFor(() => expect(state.writes).toHaveLength(1));
      const second = hold(state);
      await chooseInMenu(card(view, 'a'), entry);
      await waitFor(() => expect(state.writes).toHaveLength(2));
      await waitFor(() => expect(shownCards(view)).toEqual(['c', 'd']));

      if (!readAgain) reading = new Promise(() => undefined);
      await second();
      await waitFor(() => expect(state.reads).toHaveLength(2));
      // The server still holds the first one, so a list that is read again shows it.
      if (readAgain) await waitFor(() => expect(shownCards(view)).toEqual(['b', 'c', 'd']));
      reading = new Promise(() => undefined);
      state.options.refuse = true;
      await first();
      await waitFor(() => expect(state.reads).toHaveLength(3));
      expect(shownCards(view)).toEqual(['b', 'c', 'd']);
      expect(count()).toBe('3 results');
    },
  );

  it('shows the empty line after the last one, with the focus on the switch', async () => {
    serve({ [view]: [listed('a')] });
    renderLists({ view });
    await chooseInMenu(card(view, 'a'), entry);
    expect(await screen.findByTestId('browse-empty')).toBeInTheDocument();
    await focusStays(pillKey(view));
    expect(count()).toBe('0 results');
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(pillKey(view));
  });

  it('puts the card back when the server refuses, and says so', async () => {
    const state = serve({ [view]: three() }, { refuse: true });
    const release = hold(state);
    renderLists({ view });
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    await release();
    expect(await screen.findByTestId('notice')).toHaveTextContent(new RegExp(failed, 'i'));
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
    expect(count()).toBe('3 results');
    await waitFor(() => expect(state.reads).toHaveLength(2));
  });

  it('puts the card back also when the list cannot be read again', async () => {
    const state = serve(
      { [view]: three() },
      {
        refuse: true,
        page: () =>
          state.reads.length > 1
            ? (new HttpResponse(null, { status: 500 }) as Response)
            : undefined,
      },
    );
    renderLists({ view });
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
  });

  it.each([
    ['a', 'b', 'the one in its place'],
    ['b', 'c', 'the one in its place'],
    ['c', 'b', 'the last one that is left'],
  ])('on the page of %s takes the card away too: Back lands on %s, %s', async (id, heir) => {
    const state = serve({ [view]: three() });
    renderLists({ view, queryClient: cachingClient() });
    await focus(card(view, id));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    await focus(offButton);
    await pressKey(KEY.enter);
    await screen.findByTestId('notice');
    await pressKey(KEY.back);
    await waitFor(() =>
      expect(shownCards(view)).toEqual(['a', 'b', 'c'].filter((left) => left !== id)),
    );
    await focusStays(card(view, heir));
    expect(state.reads).toHaveLength(2);
  });

  it('on its page as the last one leaves the focus on the switch', async () => {
    serve({ [view]: [listed('a')] });
    renderLists({ view });
    await focus(card(view, 'a'));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    await focus(offButton);
    await pressKey(KEY.enter);
    await screen.findByTestId('notice');
    await pressKey(KEY.back);
    await screen.findByTestId('browse-empty');
    await focusStays(pillKey(view));
  });
});

describe.each<[PersonalList, string]>([
  ['favorites', 'Add to Favorites'],
  ['watchlist', 'Add to Watchlist'],
])('a card of the %s that the server says is not in it', (view, entry) => {
  it('stays when it is added', async () => {
    const user_state = {
      in_watchlist: false,
      is_favorite: false,
      not_interested: false,
      played: false,
    };
    const state = serve({ [view]: ['a', 'b'].map((id) => listed(id, { user_state })) });
    hold(state);
    renderLists({ view });
    await chooseInMenu(card(view, 'a'), entry);
    await waitFor(() => expect(state.writes).toEqual([`PUT ${view}/a`]));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'b']);
  });
});

describe('removing a title from the history', () => {
  const inHistory = () => [
    listed('a'),
    listed('b'),
    listed('s', { type: 'series', title: 'Title s' }),
  ];
  const ENTRY = 'Remove from History';

  it.each<[PersonalList, boolean]>([
    ['favorites', false],
    ['watchlist', false],
    ['history', true],
  ])('is offered in the %s: %s', async (view, offered) => {
    serve({ [view]: three() });
    renderLists({ view });
    await focus(card(view, 'a'));
    await pressYellowKey();
    const menu = await screen.findByTestId('card-menu');
    expect(within(menu).queryByRole('button', { name: ENTRY }) !== null).toBe(offered);
  });

  it('asks first, on Cancel; Cancel and Back leave everything as it was', async () => {
    const state = serve({ history: inHistory() });
    renderLists({ view: 'history' });
    for (const leave of [KEY.enter, KEY.back]) {
      await chooseInMenu(card('history', 'b'), ENTRY);
      const dialog = await screen.findByTestId('history-remove');
      expect(dialog).toHaveTextContent('Remove watch data?');
      expect(dialog).toHaveTextContent(
        "This clears the item's watch history, watched status, and resume progress for this profile.",
      );
      await waitFor(() =>
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus(),
      );
      await pressKey(leave);
      expect(screen.queryByTestId('history-remove')).toBeNull();
      await focusStays(card('history', 'b'));
    }
    expect(state.removals).toEqual([]);
    expect(shownCards('history')).toEqual(['a', 'b', 's']);
  });

  it.each([
    ['b', 'item', 'Remove watch data?', 's'],
    ['s', 'show', 'Remove show watch data?', 'b'],
  ])('of %s asks the server for the scope %s, and reads again', async (id, scope, title, heir) => {
    const state = serve({ history: inHistory() });
    const release = hold(state);
    renderLists({ view: 'history' });
    await chooseInMenu(card('history', id), ENTRY);
    expect(await screen.findByTestId('history-remove')).toHaveTextContent(title);
    await confirmRemoval();
    await waitFor(() => expect(shownCards('history')).not.toContain(id));
    // At once, not only when the library restores a lost focus.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(element(card('history', heir))).toHaveFocus();
    expect(count()).toBe('2 results');
    await focusStays(card('history', heir));
    expect(state.removals).toEqual([{ targets: [{ content_id: id, scope }] }]);
    expect(state.reads).toHaveLength(1);
    expect(screen.queryByTestId('notice')).toBeNull();
    await release();
    expect(await screen.findByTestId('notice')).toHaveTextContent(/^Removed watch data$/);
    // A plain notice: nothing to press, so the focus stays.
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await focusStays(card('history', heir));
  });

  it('shows the empty line after the last one, with the focus on the switch', async () => {
    serve({ history: [listed('a')] });
    renderLists({ view: 'history' });
    await chooseInMenu(card('history', 'a'), ENTRY);
    await confirmRemoval();
    await screen.findByTestId('browse-empty');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(element(pillKey('history'))).toHaveFocus();
    await focusStays(pillKey('history'));
  });

  it('keeps the card when the server refuses, and says so', async () => {
    serve({ history: inHistory() }, { refuse: true });
    renderLists({ view: 'history' });
    await chooseInMenu(card('history', 'b'), ENTRY);
    await confirmRemoval();
    expect(await screen.findByTestId('notice')).toHaveTextContent('Failed to remove history');
    await waitFor(() => expect(shownCards('history')).toEqual(['a', 'b', 's']));
  });
});
