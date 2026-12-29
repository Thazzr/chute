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
import { createQueryClient } from '../../app/queryClient';
import { SiloProvider } from '../../app/SiloContext';
import type { Session } from '../../api/session';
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
import { pickFromGroup } from '../../test/topBar';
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
    session?: Session;
  } = {},
) {
  const memory = options.memory ?? new ShellMemory();
  memory.selectTab('yourStuff');
  if (options.view) memory.lists.show(options.view);
  if (options.selection) {
    memory.lists.setOrder(memory.lists.view, options.selection);
    memory.lists.setType(memory.lists.view, options.selection.type);
  }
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
        onWatchTonight={() => undefined}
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
        <SiloProvider
          baseUrl={BASE_URL}
          session={options.session ?? signedInSession()}
          device={testDevice}
        >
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

/** Holds the next reads of a list back until the returned function is called. */
function holdReads() {
  let answer = () => undefined as void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  server.use(
    // Answers nothing itself: the read goes on to the harness once it is let go.
    http.post(`${BASE_URL}/api/v2/catalog/query`, async () => {
      await answered;
    }),
  );
  return () => act(async () => answer());
}

/**
 * A query client and a check of how often the lists were read. When it fails, it names what started
 * each read and which reads reached the server: a read has come too often on CI, with no cause found
 * (issue #26).
 */
function watchReads(state: ReturnType<typeof serve>) {
  const queryClient = newQueryClient();
  const start = performance.now();
  const log: string[] = [];
  // The ten calls of an ordinary stack end inside React Query, before the caller.
  Error.stackTraceLimit = 30;
  const note = (event: string) => log.push(`${Math.round(performance.now() - start)} ms ${event}`);
  state.options.page = ({ source }) => void note(`the server is asked for ${source}`);
  queryClient.getQueryCache().subscribe((event) => {
    const [, kind, list, , , ...selection] = event.query.queryKey;
    const what = event.type === 'updated' ? event.action.type : event.type;
    if (kind !== 'list' || !/^(added|removed|observer(Added|Removed)|fetch|invalidate)$/.test(what))
      return;
    // The names of the callers, without this listener and the cache's own way to it.
    const callers = [...new Error().stack!.matchAll(/^ +at (?:async )?([^ ]+) \(/gm)];
    const names = callers.slice(4, 16).map(([, name]) => name);
    note(`${what} ${String(list)} ${JSON.stringify(selection)} < ${names.join(' < ')}`);
  });
  const expectReads = (count: number) =>
    expect(state.reads, `reads of the lists:\n${log.join('\n')}\n`).toHaveLength(count);
  return { queryClient, expectReads };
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
    const discover = screen.getByRole('button', { name: 'Discover' });
    expect(discover).toHaveFocus();
    await act(async () => answer());
    await waitFor(() => expect(shownCards('favorites')).toEqual(['a', 'c']));
    await restoreDelayPassed();
    expect(discover).toHaveFocus();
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

/** In the list's own order a, b, c; by year upwards a, c, b; by title downwards c, b, a. */
const films = () => [
  listed('a', { year: 2001 }),
  listed('b', { year: 2003 }),
  listed('c', { year: 2002, type: 'series' }),
];

const SAVED_LISTS = ['favorites', 'watchlist'] as const;

/** The Sort button and the grid show this sort and these cards. */
async function shows(list: PersonalList, sort: string, ids: string[]) {
  await waitFor(() => expect(shownCards(list)).toEqual(ids));
  expect(element('browse-sort')).toHaveTextContent(`Sort · ${sort}`);
}

/** Chooses in the Sort list, or with `tool` in the list of types. */
async function pick(name: RegExp, tool = 'browse-sort') {
  await focus(tool);
  await pressKey(KEY.enter);
  await chooseRow(name);
}

/** The row the Sort list marks, its direction included. */
async function marked() {
  await focus('browse-sort');
  await pressKey(KEY.enter);
  const list = await screen.findByTestId('sort-list');
  const row = within(list).getByRole('menuitemradio', { checked: true }).textContent;
  await pressKey(KEY.back);
  return row;
}

/** Shows another view with OK on its segment. */
async function openView(list: PersonalList) {
  await focus(pillKey(list));
  await pressKey(KEY.enter);
}

/** Leaves the tab and comes back: a new visit. */
async function comeBack() {
  await pickFromGroup('Discover', 'Calendar');
  expect(screen.queryByTestId('browse')).toBeNull();
  await pickFromGroup('Your Stuff');
}

describe.each(SAVED_LISTS)('a sort of the %s that the server saves', (view) => {
  const write = (field: string, order: '' | 'asc' | 'desc') => ({
    collection_kind: view,
    field,
    order,
  });

  it('is written for the profile at once, turned round and given back to the own order', async () => {
    const state = serve({ [view]: films() });
    const { memory } = renderLists({ view });
    await shows(view, 'List order', ['a', 'b', 'c']);
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'c', 'a']);
    expect(state.reads[1]).toMatchObject({ sort: 'year', order: 'desc' });
    await pick(/^Year/);
    await shows(view, 'Year', ['a', 'c', 'b']);
    await pick(/^List order/);
    await shows(view, 'List order', ['a', 'b', 'c']);
    expect(state.reads[3]).toEqual({ source: view, limit: 40, ...OPENABLE });
    expect(state.sortWrites).toEqual([write('year', 'desc'), write('year', 'asc'), write('', '')]);
    expect(state.saved).toEqual({ [`p1 ${view}`]: { field: '', order: '' } });
    // Nothing of it is kept for the session.
    expect(memory.lists.orderOf(view)).toEqual({ sort: 'list', descending: false });
    // The own order again, which is shown already.
    await pick(/^List order/);
    await focusStays('browse-sort');
    expect(state.sortWrites).toHaveLength(3);
    expect(state.reads).toHaveLength(4);
  });

  it('shows and marks on entry what was saved elsewhere, and turns that round', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    renderLists({ view });
    await shows(view, 'Year', ['a', 'c', 'b']);
    expect(state.reads).toEqual([{ source: view, limit: 40, ...OPENABLE }]);
    expect(await marked()).toMatch(/^Year.*ascending$/);
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'c', 'a']);
    expect(state.sortWrites).toEqual([write('year', 'desc')]);
  });

  it('is what the next visit and the next start of the app find', async () => {
    const state = serve({ [view]: films() });
    const first = renderLists({ view, queryClient: cachingClient() });
    await shows(view, 'List order', ['a', 'b', 'c']);
    await pick(/^Title/);
    await pick(/^Title/);
    await shows(view, 'Title', ['c', 'b', 'a']);
    // Not first the order from before the choice, which was read and is out of date.
    const release = holdReads();
    await comeBack();
    expect(shownCards(view)).toEqual([]);
    await release();
    await shows(view, 'Title', ['c', 'b', 'a']);
    expect(state.reads.at(-1)).not.toHaveProperty('sort');
    first.unmount();
    const second = renderLists({ view });
    await shows(view, 'Title', ['c', 'b', 'a']);
    expect(await marked()).toMatch(/^Title.*descending$/);

    // The own order holds in the same way.
    await pick(/^List order/);
    await shows(view, 'List order', ['a', 'b', 'c']);
    await comeBack();
    await shows(view, 'List order', ['a', 'b', 'c']);
    second.unmount();
    renderLists({ view });
    await shows(view, 'List order', ['a', 'b', 'c']);
    expect(state.saved).toEqual({ [`p1 ${view}`]: { field: '', order: '' } });
  });

  it('follows on the next visit what another client saved meanwhile', async () => {
    const state = serve({ [view]: films() });
    renderLists({ view, queryClient: cachingClient() });
    await pick(/^Year/);
    // A second visit, so that the order the server applied is in the cache.
    await comeBack();
    await shows(view, 'Year', ['b', 'c', 'a']);
    state.saved[`p1 ${view}`] = { field: 'title', order: 'desc' };
    await comeBack();
    await shows(view, 'Title', ['c', 'b', 'a']);
  });

  it('is written one after another when two are chosen quickly, and the last one stays', async () => {
    const state = serve({ [view]: films() });
    const release = hold(state);
    renderLists({ view });
    await shows(view, 'List order', ['a', 'b', 'c']);
    await pick(/^Year/);
    await waitFor(() => expect(state.sortWrites).toHaveLength(1));
    // Shown while the write still runs.
    await shows(view, 'Year', ['b', 'c', 'a']);
    await pick(/^Title/);
    await pick(/^Title/);
    await shows(view, 'Title', ['c', 'b', 'a']);
    expect(state.sortWrites).toEqual([write('year', 'desc')]);
    await release();
    await waitFor(() => expect(state.sortWrites).toHaveLength(3));
    expect(state.sortWrites.slice(1)).toEqual([write('title', 'asc'), write('title', 'desc')]);
    await waitFor(() =>
      expect(state.saved).toEqual({ [`p1 ${view}`]: { field: 'title', order: 'desc' } }),
    );
    await shows(view, 'Title', ['c', 'b', 'a']);
    await comeBack();
    await shows(view, 'Title', ['c', 'b', 'a']);
  });

  it('back to the own order waits for the write before it reads, and shows no old order', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    renderLists({ view, queryClient: cachingClient() });
    await shows(view, 'Year', ['a', 'c', 'b']);
    const release = hold(state);
    await pick(/^List order/);
    await waitFor(() => expect(state.sortWrites).toEqual([write('', '')]));
    expect(element('browse-sort')).toHaveTextContent('Sort · List order');
    expect(screen.getByTestId('grid-skeleton')).toBeInTheDocument();
    expect(state.reads).toHaveLength(1);
    await release();
    await shows(view, 'List order', ['a', 'b', 'c']);
    expect(state.reads).toHaveLength(2);
  });

  it('renews what was read before in every type', async () => {
    serve({ [view]: films() });
    renderLists({ view, queryClient: cachingClient() });
    await shows(view, 'List order', ['a', 'b', 'c']);
    await pick(/^Movies$/, 'browse-filter');
    await shows(view, 'List order', ['a', 'b']);
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'a']);
    const release = holdReads();
    await comeBack();
    // The type of the view is the session's.
    expect(element('browse-filter')).toHaveTextContent('Movies');
    expect(shownCards(view)).toEqual([]);
    await pick(/^All Media/, 'browse-filter');
    expect(shownCards(view)).toEqual([]);
    await release();
    await shows(view, 'Year', ['b', 'c', 'a']);
  });

  it('comes back from a title to the cards that were read', async () => {
    const state = serve({ [view]: films() });
    renderLists({ view, queryClient: cachingClient() });
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'c', 'a']);
    await waitFor(() => expect(state.saved).not.toEqual({}));
    await focus(card(view, 'c'));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    const release = holdReads();
    await pressKey(KEY.back);
    expect(shownCards(view)).toEqual(['b', 'c', 'a']);
    await focusStays(card(view, 'c'));
    expect(element('browse-sort')).toHaveTextContent('Sort · Year');
    await release();
  });

  it.each([
    ['another sort', /^Title/, 'Title'],
    ['the own order', /^List order/, 'List order'],
  ])('goes back to the one before when %s is refused, and says so', async (_, choice, name) => {
    const state = serve({ [view]: films() }, { refuse: true });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    renderLists({ view });
    await shows(view, 'Year', ['a', 'c', 'b']);
    const release = hold(state);
    await pick(choice);
    await waitFor(() => expect(element('browse-sort')).toHaveTextContent(`Sort · ${name}`));
    expect(screen.queryByTestId('notice')).toBeNull();
    await release();
    expect(await screen.findByTestId('notice')).toHaveTextContent(
      /^The sort order could not be saved$/,
    );
    await shows(view, 'Year', ['a', 'c', 'b']);
    await focusStays('browse-sort');
    expect(state.sortWrites).toHaveLength(1);
    expect(state.saved).toEqual({ [`p1 ${view}`]: { field: 'year', order: 'asc' } });
  });

  it('goes back to the last one that was saved, not to one that was refused too', async () => {
    const state = serve({ [view]: films() });
    renderLists({ view });
    await pick(/^Year/);
    await waitFor(() => expect(state.saved).not.toEqual({}));
    state.options.refuse = true;
    const release = hold(state);
    await pick(/^Title/);
    await pick(/^Title/);
    await shows(view, 'Title', ['c', 'b', 'a']);
    await release();
    await waitFor(() => expect(state.sortWrites).toHaveLength(3));
    await shows(view, 'Year', ['b', 'c', 'a']);
  });

  it('that is refused while a card has the focus leaves the focus in the grid', async () => {
    const state = serve({ [view]: films() }, { refuse: true });
    const release = hold(state);
    renderLists({ view });
    await shows(view, 'List order', ['a', 'b', 'c']);
    await pick(/^Year/);
    await focus(card(view, 'c'));
    await release();
    await screen.findByTestId('notice');
    await shows(view, 'List order', ['a', 'b', 'c']);
    await restoreDelayPassed();
    expect(document.activeElement).not.toBe(document.body);
    expect(element(getCurrentFocusKey())).toHaveFocus();
  });

  it('is not written for a profile that is no longer open when its turn comes', async () => {
    const state = serve({ [view]: films() });
    const release = hold(state);
    const session = signedInSession();
    renderLists({ view, session });
    await pick(/^Year/);
    await pick(/^Title/);
    await waitFor(() => expect(state.sortWrites).toHaveLength(1));
    act(() => void session.update({ profileId: 'p2' }));
    await release();
    await waitFor(() => expect(state.saved).toEqual({ [`p1 ${view}`]: expect.anything() }));
    await restoreDelayPassed();
    expect(state.sortWrites).toEqual([write('year', 'desc')]);
  });

  it('leaves the other list alone when its write ends after the view was left', async () => {
    const other = SAVED_LISTS.find((list) => list !== view)!;
    const state = serve({ [view]: films(), [other]: films() });
    const release = hold(state);
    renderLists({ view });
    await pick(/^Year/);
    await waitFor(() => expect(state.sortWrites).toHaveLength(1));
    await openView(other);
    await shows(other, 'List order', ['a', 'b', 'c']);
    await release();
    await waitFor(() => expect(state.saved).toHaveProperty([`p1 ${view}`]));
    await restoreDelayPassed();
    expect(await marked()).toMatch(/^List order/);
    await shows(other, 'List order', ['a', 'b', 'c']);
    const reads = state.reads.filter(({ source }) => source === other);
    expect(reads).toEqual([{ source: other, limit: 40, ...OPENABLE }]);
  });

  it('does not hold up a sort of the other list', async () => {
    const other = SAVED_LISTS.find((list) => list !== view)!;
    const state = serve({ [view]: films(), [other]: films() });
    hold(state);
    renderLists({ view });
    await pick(/^Year/);
    await waitFor(() => expect(state.sortWrites).toHaveLength(1));
    await openView(other);
    await shows(other, 'List order', ['a', 'b', 'c']);
    await pick(/^Title/);
    await waitFor(() =>
      expect(state.sortWrites).toEqual([
        write('year', 'desc'),
        { collection_kind: other, field: 'title', order: 'asc' },
      ]),
    );
  });

  it('leaves the shown cards and the focus alone when its write succeeds', async () => {
    const state = serve({ [view]: films() });
    const release = hold(state);
    renderLists({ view, queryClient: cachingClient() });
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'c', 'a']);
    await focus(card(view, 'a'));
    const third = element(card(view, 'a'));
    await release();
    await waitFor(() => expect(state.saved).not.toEqual({}));
    await focusStays(card(view, 'a'));
    expect(element(card(view, 'a'))).toBe(third);
  });

  it('starts at the first title also when it was read before', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `t${String(i).padStart(2, '0')}`);
    serve({ [view]: ids.map((id, i) => listed(id, { year: 1980 + i })) });
    renderLists({ view, queryClient: cachingClient() });
    await pick(/^Year/);
    await waitFor(() => expect(shownCards(view)[0]).toBe('t39'));
    await pick(/^Title/);
    await waitFor(() => expect(shownCards(view)[0]).toBe('t00'));
    await focus(card(view, 't00'));
    for (let i = 0; i < 6; i += 1) await pressKey(KEY.down);
    await waitFor(() => expect(shownCards(view)).not.toContain('t00'));
    // Chosen while the cards are far down, as the list opens over them.
    await pick(/^Year/);
    expect(shownCards(view)[0]).toBe('t39');
    await restoreDelayPassed();
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(card(view, 't39'));
  });

  it('is written once when the own order is chosen again while its write runs', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    const release = hold(state);
    renderLists({ view });
    await shows(view, 'Year', ['a', 'c', 'b']);
    await pick(/^List order/);
    await pick(/^List order/);
    await release();
    await shows(view, 'List order', ['a', 'b', 'c']);
    await restoreDelayPassed();
    expect(state.sortWrites).toEqual([write('', '')]);
  });

  it('is named after what the server applies when the own order was chosen here before', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    renderLists({ view, queryClient: cachingClient() });
    await shows(view, 'Year', ['a', 'c', 'b']);
    await pick(/^List order/);
    await shows(view, 'List order', ['a', 'b', 'c']);
    await focus(card(view, 'b'));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    state.saved[`p1 ${view}`] = { field: 'title', order: 'desc' };
    await pressKey(KEY.back);
    await shows(view, 'Title', ['c', 'b', 'a']);
  });

  it('can be the own order in place of a saved one that the app does not offer', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'author', order: 'asc' };
    renderLists({ view });
    await waitFor(() => expect(shownCards(view)).toHaveLength(3));
    await pick(/^List order/);
    await waitFor(() => expect(state.sortWrites).toEqual([write('', '')]));
  });

  it('changes with a type it means nothing for, and with no other', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'latest_episode_added', order: 'desc' };
    renderLists({ view });
    await waitFor(() => expect(shownCards(view)).toHaveLength(3));
    await pick(/^Series/, 'browse-filter');
    await waitFor(() => expect(shownCards(view)).toEqual(['c']));
    expect(state.sortWrites).toEqual([]);
    await pick(/^Movies$/, 'browse-filter');
    await waitFor(() => expect(state.sortWrites).toEqual([write('title', 'asc')]));
    await shows(view, 'Title', ['a', 'b']);
  });

  it('is not touched by a type that is chosen before the list is there', async () => {
    const state = serve({ [view]: films() });
    state.saved[`p1 ${view}`] = { field: 'year', order: 'asc' };
    const release = holdReads();
    renderLists({ view });
    await pick(/^Movies$/, 'browse-filter');
    await release();
    await shows(view, 'Year', ['a', 'b']);
    expect(state.sortWrites).toEqual([]);
  });
});

describe('what the server saves', () => {
  it('is asked once: not after a change to a title, nor on the next visit', async () => {
    const state = serve({ favorites: three() });
    renderLists({ queryClient: cachingClient() });
    await chooseInMenu(card('favorites', 'b'), 'Remove from Favorites');
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await waitFor(() => expect(shownCards('favorites')).toEqual(['a', 'c']));
    await restoreDelayPassed();
    expect(state.capabilityReads).toEqual(['p1']);
    await comeBack();
    await waitFor(() => expect(state.reads).toHaveLength(3));
    await restoreDelayPassed();
    expect(state.capabilityReads).toEqual(['p1']);
  });

  it('is asked once of a server that cannot say', async () => {
    const state = serve(
      { favorites: three() },
      { saves: () => new HttpResponse(null, { status: 404 }) },
    );
    renderLists({ queryClient: createQueryClient() });
    await waitFor(() => expect(shownCards('favorites')).toHaveLength(3));
    // React Query tries again after one second.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1500)));
    expect(state.capabilityReads).toEqual(['p1']);
  });
});

describe('a sort the server does not save', () => {
  const never = () => new Promise<Response>(() => undefined);
  const byYear = { sort: 'year', descending: true };

  it.each<[PersonalList, string, string[] | (() => Response | Promise<Response>)]>([
    ['favorites', 'is not among the kinds it names', ['library', 'user', 'watchlist']],
    ['favorites', 'cannot be asked about', () => new HttpResponse(null, { status: 404 })],
    ['favorites', 'is still being asked about', never],
    ['watchlist', 'is not among the kinds it names', ['library', 'user', 'favorites']],
    ['watchlist', 'cannot be asked about', () => new HttpResponse(null, { status: 404 })],
    ['watchlist', 'is still being asked about', never],
    ['history', 'is never saved, whatever it names', ['watchlist', 'favorites', 'history']],
  ])('%s: %s, so it is kept for the session', async (view, _name, saves) => {
    const state = serve({ [view]: films() }, { saves });
    const { memory } = renderLists({ view });
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
    await pick(/^Year/);
    await shows(view, 'Year', ['b', 'c', 'a']);
    expect(memory.lists.orderOf(view)).toEqual(byYear);
    await comeBack();
    await shows(view, 'Year', ['b', 'c', 'a']);
    expect(state.reads.at(-1)).toMatchObject({ sort: 'year', order: 'desc' });
    expect(state.sortWrites).toEqual([]);
  });

  it('stays for the visit when the server says only later that it saves it', async () => {
    let answer = () => undefined as void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let asked = false;
    const saves = async () => {
      await answered;
      asked = true;
      return HttpResponse.json({ sort_preference_kinds: ['watchlist'] });
    };
    const state = serve({ watchlist: films() }, { saves });
    renderLists({ view: 'watchlist' });
    await shows('watchlist', 'List order', ['a', 'b', 'c']);
    await pick(/^Year/);
    await shows('watchlist', 'Year', ['b', 'c', 'a']);
    await act(async () => answer());
    await waitFor(() => expect(asked).toBe(true));
    await restoreDelayPassed();
    await shows('watchlist', 'Year', ['b', 'c', 'a']);
    // From now on a choice is written, and the next visit shows what the server holds.
    await comeBack();
    await shows('watchlist', 'List order', ['a', 'b', 'c']);
    await pick(/^Title/);
    await waitFor(() => expect(state.sortWrites).toHaveLength(1));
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
    await pick('browse-filter', /^Series/, ['s']);
    expect(count()).toBe('1 result');
    await pick('browse-filter', /^All Media/, ['b', 's']);
    // Last: the way back to the own order would wait for the write of the sort.
    await pick('browse-sort', /^Year/, ['b', 's']);
    expect(count()).toBe('2 results');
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
      const queryClient = cachingClient();
      renderLists({ view, queryClient });
      await waitFor(() => expect(shownCards(view)).toHaveLength(4));
      const first = hold(state);
      await chooseInMenu(card(view, 'b'), entry);
      await waitFor(() => expect(state.writes).toHaveLength(1));
      const second = hold(state);
      await chooseInMenu(card(view, 'a'), entry);
      await waitFor(() => expect(state.writes).toHaveLength(2));
      await waitFor(() => expect(shownCards(view)).toEqual(['c', 'd']));

      await second();
      await screen.findByTestId('notice');
      if (readAgain) {
        // The server still holds the first one; its answer does not bring it back.
        const reads = state.reads.length;
        act(() => void queryClient.invalidateQueries({ queryKey: ['library'] }));
        await waitFor(() => expect(state.reads).toHaveLength(reads + 1));
        await restoreDelayPassed();
        expect(shownCards(view)).toEqual(['c', 'd']);
      }
      const before = state.reads.length;
      reading = new Promise(() => undefined);
      state.options.refuse = true;
      await first();
      await waitFor(() => expect(state.reads).toHaveLength(before + 1));
      expect(shownCards(view)).toEqual(['b', 'c', 'd']);
      expect(count()).toBe('3 results');
    },
  );

  it('reads the list again only when the last of two removals has ended', async () => {
    const state = serve({ [view]: ['a', 'b', 'c', 'd'].map((id) => listed(id)) });
    renderLists({ view });
    const first = hold(state);
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(1));
    const second = hold(state);
    await chooseInMenu(card(view, 'c'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(2));
    await waitFor(() => expect(count()).toBe('2 results'));
    await first();
    expect(await screen.findByTestId('notice')).toHaveTextContent(new RegExp(done, 'i'));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'd']);
    expect(state.reads).toHaveLength(1);
    await second();
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'd']);
    expect(state.reads).toHaveLength(2);
  });

  it('keeps the second card out when the first is refused, and reads once at the end', async () => {
    const state = serve({ [view]: ['a', 'b', 'c', 'd'].map((id) => listed(id)) });
    renderLists({ view });
    const first = hold(state);
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(1));
    const second = hold(state);
    await chooseInMenu(card(view, 'c'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(2));
    state.options.refuse = true;
    await first();
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'd']));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'b', 'd']);
    expect(state.reads).toHaveLength(1);
    state.options.refuse = false;
    await second();
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'b', 'd']);
    expect(state.reads).toHaveLength(2);
  });

  it('reads the list again also when the last one that ends is refused', async () => {
    const state = serve({ [view]: ['a', 'b', 'c'].map((id) => listed(id)) });
    renderLists({ view });
    const first = hold(state);
    await chooseInMenu(card(view, 'a'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(1));
    const second = hold(state);
    await chooseInMenu(card(view, 'b'), entry);
    await waitFor(() => expect(state.writes).toHaveLength(2));
    await first();
    await screen.findByTestId('notice');
    state.options.refuse = true;
    await second();
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await waitFor(() => expect(shownCards(view)).toEqual(['b', 'c']));
  });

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
    const { queryClient, expectReads } = watchReads(state);
    renderLists({ view: 'history', queryClient });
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
    expectReads(1);
    expect(screen.queryByTestId('notice')).toBeNull();
    await release();
    expect(await screen.findByTestId('notice')).toHaveTextContent(/^Removed watch data$/);
    // A plain notice: nothing to press, so the focus stays.
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    await waitFor(() => expectReads(2));
    await focusStays(card('history', heir));
  });

  it.each([
    ['removed', false, ['a']],
    ['refused', true, ['a', 'b']],
  ])(
    'reads again only when the last of two has ended, the first one %s',
    async (_, refuse, left) => {
      const state = serve({ history: inHistory() });
      const { queryClient, expectReads } = watchReads(state);
      renderLists({ view: 'history', queryClient });
      const first = hold(state);
      await chooseInMenu(card('history', 'b'), ENTRY);
      await confirmRemoval();
      await waitFor(() => expect(state.removals).toHaveLength(1));
      const second = hold(state);
      await chooseInMenu(card('history', 's'), ENTRY);
      await confirmRemoval();
      await waitFor(() => expect(state.removals).toHaveLength(2));
      state.options.refuse = refuse;
      await first();
      await screen.findByTestId('notice');
      await restoreDelayPassed();
      expect(state.removals.map(({ targets }) => targets[0]!.content_id)).toEqual(['b', 's']);
      expectReads(1);
      expect(shownCards('history')).toEqual(left);
      state.options.refuse = false;
      await second();
      await waitFor(() => expectReads(2));
      await restoreDelayPassed();
      expect(shownCards('history')).toEqual(left);
      expectReads(2);
    },
  );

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

describe.each<[PersonalList, PersonalList, string]>([
  ['favorites', 'watchlist', 'Remove from Favorites'],
  ['watchlist', 'favorites', 'Remove from Watchlist'],
  ['history', 'favorites', 'Remove from History'],
])('a read of the %s while a title is being removed', (view, other, entry) => {
  const remove = async (id: string) => {
    await chooseInMenu(card(view, id), entry);
    if (view === 'history') await confirmRemoval();
    await waitFor(() => expect(shownCards(view)).not.toContain(id));
  };
  const openAndComeBack = async () => {
    await focus(card(view, 'a'));
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-stand-in');
    await pressKey(KEY.back);
  };

  it('keeps it out on Back and in a type opened first, until the server refuses', async () => {
    let reading = Promise.resolve();
    const state = serve(
      { [view]: three(), [other]: three() },
      { page: () => reading.then(() => undefined) },
    );
    renderLists({ view, queryClient: cachingClient() });
    const release = hold(state);
    await remove('b');
    await openAndComeBack();
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await restoreDelayPassed();
    expect(shownCards(view)).toEqual(['a', 'c']);
    expect(count()).toBe('2 results');
    await pick(/^Movies$/, 'browse-filter');
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    expect(count()).toBe('2 results');
    // Another list keeps the title.
    await openView(other);
    await waitFor(() => expect(shownCards(other)).toEqual(['a', 'b', 'c']));
    await openView(view);
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    await restoreDelayPassed();
    // From here on no read is answered: the title is back without one.
    reading = new Promise(() => undefined);
    state.options.refuse = true;
    await release();
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
    expect(count()).toBe('3 results');
  });

  it('keeps it out of an answer that comes after the removal, and shows it once it is added again', async () => {
    let reading = Promise.resolve();
    const state = serve(
      { [view]: three() },
      {
        // What the list held when it was asked for.
        page: async () => {
          const asked = catalogPage(state.lists[view]!);
          await reading;
          return asked;
        },
      },
    );
    renderLists({ view, queryClient: cachingClient() });
    const release = hold(state);
    await remove('b');
    let answer = () => undefined as void;
    reading = new Promise((resolve) => (answer = resolve));
    await pick(/^Movies$/, 'browse-filter');
    await waitFor(() => expect(state.reads).toHaveLength(2));
    await release();
    await screen.findByTestId('notice');
    await act(async () => answer());
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'c']));
    expect(count()).toBe('2 results');
    state.lists[view] = three();
    await openAndComeBack();
    await waitFor(() => expect(shownCards(view)).toEqual(['a', 'b', 'c']));
    expect(count()).toBe('3 results');
  });
});
