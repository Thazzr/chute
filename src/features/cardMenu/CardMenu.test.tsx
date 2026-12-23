import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { getCurrentFocusKey, HOLD_OK_MS, Navigator, setFocus } from '../../app/nav';
import { NoticeProvider } from '../../app/notice';
import { SiloProvider } from '../../app/SiloContext';
import { I18nProvider } from '../../i18n';
import { BASE_URL } from '../../test/apiFixtures';
import { serveUserActions, type UserActionCall } from '../../test/detailFixtures';
import { catalogItem, catalogPage } from '../../test/flowFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { holdOk, pressYellowKey } from '../../test/hold';
import { homeSection, resumeEpisode } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { serveLibrary, titles } from '../../test/libraryFixtures';
import { newQueryClient, renderWithSilo, testDevice, withCardMenu } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import {
  cardFocusKey,
  CardPrefsProvider,
  FocusIndexMemory,
  gridCardKey,
  type CatalogItem,
} from '../../ui/media';
import { HomeScreen } from '../home/HomeScreen';
import { SectionGridScreen } from '../home/SectionGridScreen';
import { LibraryMemory } from '../library/libraryMemory';
import { LibraryScreen } from '../library/LibraryScreen';
import { useCardMenu } from './CardMenu';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => void serveSettings(server));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const state = (overrides: Partial<S['CatalogItemUserState']> = {}) => ({
  in_watchlist: false,
  is_favorite: false,
  not_interested: false,
  played: false,
  ...overrides,
});
const movie = (id: string, overrides: Partial<CatalogItem> = {}) =>
  catalogItem({
    content_id: id,
    title: `Movie ${id}`,
    type: 'movie',
    user_state: state(),
    ...overrides,
  });

/** Home as the server has it: a test changes `rows` and the next read shows it. */
function serveRows(first: Record<string, CatalogItem[]>, section_type = 'recently_added') {
  const home = { rows: first, reads: 0, dismissals: [] as { path: string; body: unknown }[] };
  server.use(
    http.get(`${BASE_URL}/api/v2/home/capabilities`, () => new HttpResponse(null, { status: 500 })),
    http.get(`${BASE_URL}/api/v2/home/sections`, () => {
      home.reads += 1;
      const sections = Object.entries(home.rows).map(([id, items]) =>
        homeSection(id, items.length, { items, section_type }),
      );
      return HttpResponse.json({ sections });
    }),
    http.put(`${BASE_URL}/api/v2/home/dismissals/:surface/:id`, async ({ params, request }) => {
      home.dismissals.push({
        path: `${String(params.surface)}/${String(params.id)}`,
        body: await request.json(),
      });
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return home;
}

function setupHome() {
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  const ui = (
    <HomeScreen
      rowMemory={new FocusIndexMemory()}
      onPlay={onPlay}
      onOpenDetail={onOpenDetail}
      onExploreSection={vi.fn()}
    />
  );
  return { onPlay, onOpenDetail, ...renderWithSilo(ui, { session: signedInSession() }) };
}

/** The app around its screens: what is given here stands outside the screen stack and its menu. */
function renderOutside(ui: ReactNode) {
  const queryClient = newQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider lang="en">
        <SiloProvider baseUrl={BASE_URL} session={signedInSession()} device={testDevice}>
          <NoticeProvider>
            <CardPrefsProvider>{ui}</CardPrefsProvider>
          </NoticeProvider>
        </SiloProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { queryClient };
}

const card = (id: string, row = 'a') => cardFocusKey(row, id);
const focusIs = (key: string) => waitFor(() => expect(getCurrentFocusKey()).toBe(key));
/** The focus is where it should be, on a live element, and the arrow keys start from there. */
const focusStays = async (key: string) => {
  expect(getCurrentFocusKey()).toBe(key);
  expect(document.querySelector(`[data-focus-key="${key}"]`)).toHaveFocus();
  await restoreDelayPassed();
  expect(getCurrentFocusKey()).toBe(key);
};
async function openMenu(id: string, row = 'a') {
  await screen.findByTestId(`row-${row}`);
  await act(async () => void (await setFocus(card(id, row))));
  await focusIs(card(id, row));
  await pressYellowKey();
  return screen.findByTestId('card-menu');
}
const entries = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('button')
    .map((button) => button.textContent);
/** Goes down to the entry with the remote and presses OK. */
async function pick(menu: HTMLElement, label: string) {
  const index = entries(menu).indexOf(label);
  expect(index).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < index; i += 1) await pressKey(KEY.down);
  expect(within(menu).getByRole('button', { name: label })).toHaveFocus();
  await pressKey(KEY.enter);
}

describe('opening and closing', () => {
  it('opens on a held OK with its first entry focused, and a tapped OK opens the page', async () => {
    serveRows({ a: [movie('m1'), movie('m2')] });
    const { onOpenDetail, onPlay } = setupHome();
    await focusIs(card('m1'));
    await pressKey(KEY.right);
    await focusIs(card('m2'));
    await pressKey(KEY.enter);
    expect(onOpenDetail).toHaveBeenCalledExactlyOnceWith({ itemId: 'm2' });
    expect(screen.queryByTestId('card-menu')).toBeNull();

    await holdOk();
    // Named like the card, and the release of the held key chose nothing.
    const menu = screen.getByRole('dialog', { name: 'Movie m2' });
    expect(within(menu).getByRole('button', { name: 'Play' })).toHaveFocus();
    expect(onPlay).not.toHaveBeenCalled();
    expect(onOpenDetail).toHaveBeenCalledTimes(1);
  });

  it('is named by the series for an episode, as its card is', async () => {
    serveRows({ a: [resumeEpisode('e1')] });
    setupHome();
    await openMenu('e1');
    expect(screen.getByRole('dialog', { name: 'Show e1' })).toBeInTheDocument();
  });

  it('Back closes it onto the card and does nothing else', async () => {
    serveRows({ a: [movie('m1'), movie('m2')] });
    setupHome();
    await openMenu('m2');
    await pressKey(KEY.back);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
    await focusStays(card('m2'));
  });

  it('opens nothing on a card that offers nothing', async () => {
    serveRows({ a: [catalogItem({ content_id: 's1', type: 'series' })] });
    setupHome();
    await focusIs(card('s1'));
    await holdOk();
    expect(screen.queryByTestId('card-menu')).toBeNull();
    await focusStays(card('s1'));
  });

  it('works with the pointer: held on a card it opens, its release chooses nothing, a click does', async () => {
    serveRows({ a: [movie('m1'), movie('m2')] });
    const writes = serveUserActions(server);
    const { onOpenDetail, onPlay } = setupHome();
    await focusIs(card('m1'));
    const target = document.querySelector(`[data-focus-key="${card('m2')}"]`)!;
    fireEvent.mouseMove(target);
    await focusIs(card('m2'));
    fireEvent.mouseDown(target);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, HOLD_OK_MS + 50)));
    const menu = screen.getByRole('dialog', { name: 'Movie m2' });
    // The cursor rests on an entry by now.
    const play = within(menu).getByRole('button', { name: 'Play' });
    fireEvent.mouseUp(play);
    fireEvent.click(play);
    expect(screen.getByTestId('card-menu')).toBeInTheDocument();
    expect(onPlay).not.toHaveBeenCalled();
    expect(onOpenDetail).not.toHaveBeenCalled();

    const entry = within(menu).getByRole('button', { name: 'Mark Watched' });
    fireEvent.mouseDown(entry);
    fireEvent.mouseUp(entry);
    fireEvent.click(entry);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ method: 'POST', group: 'watched', id: 'm2' });
  });

  it('cannot be used by a card outside a provider', () => {
    const Lost = () => {
      useCardMenu(() => undefined);
      return null;
    };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderOutside(<Lost />)).toThrow('CardMenuProvider');
    quiet.mockRestore();
  });
});

describe('the play entries', () => {
  it.each([
    ['Resume', { kind: 'resume' }],
    ['Play from Beginning', { kind: 'beginning' }],
  ])('%s starts the player and leaves the focus on the card', async (label, intent) => {
    serveRows({ a: [movie('m1'), movie('m2', { position_seconds: 90 })] });
    const { onPlay, onOpenDetail } = setupHome();
    // The player covers the screen at this moment, and Back returns to what had the focus.
    let left = '';
    onPlay.mockImplementation(() => (left = getCurrentFocusKey()));
    await pick(await openMenu('m2'), label);
    await waitFor(() => expect(onPlay).toHaveBeenCalled());
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content_id: 'm2' }),
      intent,
    );
    expect(left).toBe(card('m2'));
    expect(onOpenDetail).not.toHaveBeenCalled();
    expect(screen.queryByTestId('card-menu')).toBeNull();
    await focusStays(card('m2'));
  });

  it('uses the newest way into the player of its screen, through a handler that never changes', async () => {
    const item = movie('m1');
    const first = vi.fn();
    const second = vi.fn();
    const handlers = new Set<unknown>();
    let change = () => undefined as void;
    const Caller = () => {
      const [play, setPlay] = useState(() => first);
      change = () => setPlay(() => second);
      const menu = useCardMenu(play);
      useEffect(() => void handlers.add(menu));
      return <button onClick={() => menu(item)}>card</button>;
    };
    renderWithSilo(<Caller />);
    act(() => change());
    fireEvent.click(screen.getByRole('button', { name: 'card' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
    await waitFor(() => expect(second).toHaveBeenCalledExactlyOnceWith(item, { kind: 'resume' }));
    expect(first).not.toHaveBeenCalled();
    expect(handlers.size).toBe(1);
  });

  it('plays the episode a series card points at', async () => {
    serveRows({ a: [movie('s1', { type: 'series', play_content_id: 'e7' })] });
    const { onPlay } = setupHome();
    await pick(await openMenu('s1'), 'Play');
    await waitFor(() =>
      expect(onPlay).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ content_id: 'e7' }),
        { kind: 'resume' },
      ),
    );
  });
});

describe('the entries that change the title', () => {
  /** Follows a write the way the server does. */
  const applied = (item: CatalogItem, { method, group }: UserActionCall): CatalogItem => {
    const flags = {
      watched: 'played',
      favorites: 'is_favorite',
      watchlist: 'in_watchlist',
      'not-interested': 'not_interested',
    } as const;
    const flag = flags[group as keyof typeof flags];
    return {
      ...item,
      ...(group === 'watched' ? { position_seconds: undefined } : {}),
      user_state: { ...item.user_state!, [flag]: method !== 'DELETE' },
    };
  };

  it.each<[string, Partial<S['CatalogItemUserState']>, string, string | null, string]>([
    ['Mark Watched', {}, 'POST watched', 'Marked as watched', 'Mark Unwatched'],
    ['Mark Unwatched', { played: true }, 'DELETE watched', 'Marked as unwatched', 'Mark Watched'],
    ['Add to Favorites', {}, 'PUT favorites', 'Added to favorites', 'Remove from Favorites'],
    [
      'Remove from Favorites',
      { is_favorite: true },
      'DELETE favorites',
      'Removed from favorites',
      'Add to Favorites',
    ],
    ['Add to Watchlist', {}, 'PUT watchlist', 'Added to watchlist', 'Remove from Watchlist'],
    [
      'Remove from Watchlist',
      { in_watchlist: true },
      'DELETE watchlist',
      'Removed from watchlist',
      'Add to Watchlist',
    ],
    ['Not Interested', {}, 'PUT not-interested', null, 'Show in Recommendations'],
    [
      'Show in Recommendations',
      { not_interested: true },
      'DELETE not-interested',
      null,
      'Not Interested',
    ],
  ])('%s', async (label, before, request, notice, after) => {
    const home = serveRows({ a: [movie('m1'), movie('m2', { user_state: state(before) })] });
    const writes = serveUserActions(server, {
      // Called once the write is recorded: from here on the server knows the new state.
      fail: (call) => {
        home.rows = { a: [home.rows.a![0]!, applied(home.rows.a![1]!, call)] };
        return false;
      },
    });
    setupHome();
    const menu = await openMenu('m2');
    const reads = home.reads;
    await pick(menu, label);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    await waitFor(() => expect(home.reads).toBe(reads + 1));
    expect(writes.map(({ method, group, id }) => `${method} ${group} ${id}`)).toEqual([
      `${request} m2`,
    ]);
    if (notice === null) expect(screen.queryByTestId('notice')).toBeNull();
    else expect(screen.getByTestId('notice')).toHaveTextContent(notice);
    await focusStays(card('m2'));
    // The card shows the new state, and its menu offers the way back.
    expect(entries(await openMenu('m2'))).toContain(after);
  });

  it.each([
    ['series', 'Mark Series Watched', 'watched'],
    ['series', 'Add to Favorites', 'favorites'],
    ['series', 'Add to Watchlist', 'watchlist'],
    ['series', 'Not Interested', 'not-interested'],
    ['season', 'Mark Season Watched', 'watched'],
  ])('a %s: %s names the title itself, not the episode it plays', async (type, label, group) => {
    serveRows({ a: [movie('own', { type, play_content_id: 'e7' })] });
    const writes = serveUserActions(server);
    setupHome();
    await pick(await openMenu('own'), label);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ group, id: 'own' });
  });

  it.each([
    [false, 'Add to Watchlist', 'lucide-plus', 'lucide-check'],
    [true, 'Remove from Watchlist', 'lucide-check', 'lucide-plus'],
  ])('draws the watchlist entry by the state (%s)', async (on, name, shown, hidden) => {
    serveRows({ a: [movie('m1', { user_state: state({ in_watchlist: on }) })] });
    setupHome();
    const entry = within(await openMenu('m1')).getByRole('button', { name });
    expect(entry.querySelector(`svg.${shown}`)).not.toBeNull();
    expect(entry.querySelector(`svg.${hidden}`)).toBeNull();
  });

  it('a movie in progress marked watched shows the tick and no bar', async () => {
    const home = serveRows(
      { a: [movie('m1', { position_seconds: 90, duration_seconds: 900 })] },
      'continue_watching',
    );
    serveUserActions(server, {
      fail: (call) => {
        home.rows = { a: [applied(home.rows.a![0]!, call)] };
        return false;
      },
    });
    setupHome();
    await screen.findByTestId('card-progress');
    await pick(await openMenu('m1'), 'Mark Watched');
    const shown = document.querySelector<HTMLElement>(`[data-focus-key="${card('m1')}"]`)!;
    await waitFor(() => expect(within(shown).getByTestId('watch-status-done')).toBeInTheDocument());
    expect(within(shown).queryByTestId('card-progress')).toBeNull();
  });

  it.each<[string, string]>([
    ['Mark Watched', 'Failed to update watched state'],
    ['Add to Favorites', 'Failed to update favorites'],
    ['Add to Watchlist', 'Failed to update watchlist'],
    ['Not Interested', 'Failed to update Not interested'],
  ])('%s that fails leaves the card as it was', async (label, notice) => {
    const home = serveRows({ a: [movie('m1')] });
    const writes = serveUserActions(server, { fail: () => true });
    const { queryClient } = setupHome();
    const menu = await openMenu('m1');
    const reads = home.reads;
    await pick(menu, label);
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(await screen.findByTestId('notice')).toHaveTextContent(notice);
    expect(home.reads).toBe(reads);
    expect(entries(await openMenu('m1'))).toContain(label);
  });

  it('says so and reads again even when the screen is gone before the server answers', async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    serveRows({ a: [movie('m1')] });
    const writes = serveUserActions(server, { gate });
    let leave = () => undefined as void;
    const home = (
      <HomeScreen
        rowMemory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onExploreSection={vi.fn()}
      />
    );
    const Leaving = () => {
      const [gone, setGone] = useState(false);
      leave = () => setGone(true);
      return gone ? null : <Navigator initial={null} renderScreen={withCardMenu(() => home)} />;
    };
    const { queryClient } = renderOutside(<Leaving />);
    // A list kept from an earlier screen, which nothing on this one reads.
    queryClient.setQueryDefaults(['library'], { gcTime: Infinity });
    queryClient.setQueryData(['library', 'sections'], []);
    await pick(await openMenu('m1'), 'Add to Favorites');
    await waitFor(() => expect(writes).toHaveLength(1));
    act(() => leave());
    expect(screen.queryByTestId('row-a')).toBeNull();
    await act(async () => release());
    expect(await screen.findByTestId('notice')).toHaveTextContent('Added to favorites');
    expect(queryClient.getQueryState(['library', 'sections'])?.isInvalidated).toBe(true);
  });
});

describe('removing from Continue Watching and Next Up', () => {
  it('asks, sends the card with its progress date, and the next card has the focus at once', async () => {
    const home = serveRows({ a: ['e1', 'e2', 'e3'].map((id) => resumeEpisode(id)) });
    setupHome();
    await pick(await openMenu('e2'), 'Remove from Continue Watching');
    const dialog = await screen.findByTestId('remove-dialog');
    // An episode is removed with its whole show: the dialog names the series.
    expect(dialog).toHaveTextContent('Remove Show e2 from Continue Watching?');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    const reads = home.reads;
    home.rows = { a: [resumeEpisode('e1'), resumeEpisode('e3')] };
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByTestId('remove-dialog')).toBeNull());
    expect(home.dismissals).toEqual([
      { path: 'continue_watching/e2', body: { progress_updated_at: '2026-01-02T03:04:05.000Z' } },
    ]);
    expect(document.querySelector(`[data-focus-key="${card('e2')}"]`)).toBeNull();
    await focusIs(card('e3'));
    await focusStays(card('e3'));
    expect(home.reads).toBe(reads + 1);
  });

  it('goes by the card, not by its row: a Next Up card by its series', async () => {
    const next = resumeEpisode('n1', { item_source: 'next_up', position_seconds: undefined });
    const home = serveRows({ a: [resumeEpisode('e1'), next] });
    setupHome();
    await pick(await openMenu('n1'), 'Remove from Next Up');
    const dialog = await screen.findByTestId('remove-dialog');
    expect(dialog).toHaveTextContent('Remove Show n1 from Next Up?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(home.dismissals).toHaveLength(1));
    expect(home.dismissals[0]).toEqual({ path: 'next_up/n1', body: { series_id: 'series-n1' } });
  });

  it.each([
    ['Cancel', async () => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Back', () => pressKey(KEY.back)],
  ])('%s sends nothing and gives the focus back to the card', async (_name, close) => {
    const home = serveRows({ a: [resumeEpisode('e1'), resumeEpisode('e2')] });
    setupHome();
    await pick(await openMenu('e2'), 'Remove from Continue Watching');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await close();
    await waitFor(() => expect(screen.queryByTestId('remove-dialog')).toBeNull());
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
    await focusIs(card('e2'));
    await focusStays(card('e2'));
    expect(home.dismissals).toEqual([]);
  });

  it('takes no second answer while the request runs', async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let requests = 0;
    serveRows({ a: [resumeEpisode('e1'), resumeEpisode('e2')] });
    server.use(
      http.put(`${BASE_URL}/api/v2/home/dismissals/:surface/:id`, async () => {
        requests += 1;
        await gate;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    setupHome();
    await pick(await openMenu('e1'), 'Remove from Continue Watching');
    const remove = await screen.findByRole('button', { name: 'Remove' });
    await act(async () => void (await setFocus('remove-confirm')));
    await waitFor(() => expect(remove).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(requests).toBe(1));
    expect(remove).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await pressKey(KEY.enter);
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByTestId('remove-dialog')).toBeNull());
    expect(requests).toBe(1);
  });

  it('stays open and says so when the server refuses, and forgets it for the next card', async () => {
    serveRows({ a: [resumeEpisode('e1'), resumeEpisode('e2')] });
    server.use(
      http.put(
        `${BASE_URL}/api/v2/home/dismissals/:surface/:id`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    setupHome();
    await pick(await openMenu('e1'), 'Remove from Continue Watching');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const dialog = screen.getByTestId('remove-dialog');
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await pressKey(KEY.back);
    await pick(await openMenu('e2'), 'Remove from Continue Watching');
    const again = await screen.findByTestId('remove-dialog');
    expect(within(again).queryByRole('alert')).toBeNull();
  });
});

describe('a card that leaves when the lists are read again', () => {
  /** Marks a card watched; the server drops it from its list with that. */
  async function markWatchedAndLose(key: string, drop: () => void) {
    serveUserActions(server, {
      fail: () => {
        drop();
        return false;
      },
    });
    await act(async () => void (await setFocus(key)));
    await focusIs(key);
    await pressYellowKey();
    await pick(await screen.findByTestId('card-menu'), 'Mark Watched');
    // Looks at every change of the page, so the check below runs in the moment the card is gone.
    await waitFor(() => expect(document.querySelector(`[data-focus-key="${key}"]`)).toBeNull());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }

  const renderRecommended = () =>
    renderWithSilo(
      <LibraryScreen
        kind="movie"
        memory={new LibraryMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onExploreSection={vi.fn()}
        onOpenCollection={vi.fn()}
      />,
      { session: signedInSession() },
    );

  it.each([
    ['the next card of the row', 'm2', ['m1', 'm3'], card('m3')],
    ['the previous one when it was the last', 'm3', ['m1', 'm2'], card('m2')],
  ])('hands the focus to %s, and the arrow keys work from there', async (_name, id, left, heir) => {
    const home = serveRows({ a: ['m1', 'm2', 'm3'].map((m) => movie(m)) });
    setupHome();
    await screen.findByTestId('row-a');
    await markWatchedAndLose(card(id), () => (home.rows = { a: left.map((m) => movie(m)) }));
    expect(getCurrentFocusKey()).toBe(heir);
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe(card('m1'));
    await restoreDelayPassed();
    expect(getCurrentFocusKey()).toBe(card('m1'));
  });

  it.each([
    ['the next row', 'a', 'b', card('b1', 'b')],
    ['the previous row when it was the last', 'b', 'a', card('m1', 'a')],
  ])('hands the focus to %s when its row went with it', async (_name, gone, left, heir) => {
    const rows: Record<string, CatalogItem[]> = { a: [movie('m1')], b: [movie('b1')] };
    const home = serveRows(rows);
    setupHome();
    await screen.findByTestId('row-b');
    const id = rows[gone]![0]!.content_id;
    await markWatchedAndLose(card(id, gone), () => (home.rows = { [left]: rows[left]! }));
    await focusStays(heir);
  });

  it('keeps the page on the row with the focus when a row above it goes', async () => {
    const rest = { b: [movie('b1')], c: [movie('c1')], d: [movie('d1')] };
    const home = serveRows({ a: [movie('m1')], ...rest });
    const { container } = setupHome();
    await screen.findByTestId('row-c');
    const scrolled = () =>
      container.querySelector<HTMLElement>('.home-rows-inner')!.style.transform;
    await act(async () => void (await setFocus(card('b1', 'b'))));
    const oneRow = scrolled();
    await act(async () => void (await setFocus(card('c1', 'c'))));
    expect(scrolled()).not.toBe(oneRow);
    await openMenu('c1', 'c');
    serveUserActions(server);
    home.rows = rest;
    await pick(screen.getByTestId('card-menu'), 'Mark Watched');
    await waitFor(() => expect(screen.queryByTestId('row-a')).toBeNull());
    expect(scrolled()).toBe(oneRow);
    await focusStays(card('c1', 'c'));
  });

  it('hands the focus to the featured slide when the only row went', async () => {
    const featured = homeSection('feat', 2, { featured: true, item_limit: 5 });
    let rows = [homeSection('a', 1, { items: [movie('m1')] })];
    serveRows({});
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({ sections: [featured, ...rows] }),
      ),
      http.get(`${BASE_URL}/api/v2/home/sections/feat/items`, () => HttpResponse.json(featured)),
    );
    setupHome();
    await screen.findByTestId('row-a');
    await markWatchedAndLose(card('m1'), () => (rows = []));
    const now = getCurrentFocusKey();
    expect(document.querySelector(`[data-focus-key="${now}"]`)).toHaveTextContent('Play');
    await focusStays(now);
  });

  it("keeps a library's Recommended view on the row with the focus when a row above it goes", async () => {
    const sections = {
      'lib-1': ['a', 'b', 'c', 'd'].map((id) => homeSection(id, 1, { items: [movie(`${id}1`)] })),
    };
    serveLibrary(server, { sections });
    serveUserActions(server);
    const { container } = renderRecommended();
    const scrolled = () =>
      container.querySelector<HTMLElement>('.library-rows-inner')!.style.transform;
    const focusOn = async (title: string) => {
      const poster = await screen.findByRole('button', { name: new RegExp(title) });
      await act(async () => void (await setFocus(poster.getAttribute('data-focus-key')!)));
      expect(poster).toHaveFocus();
    };
    await focusOn('Movie b1');
    const oneRow = scrolled();
    await focusOn('Movie c1');
    expect(scrolled()).not.toBe(oneRow);
    const key = getCurrentFocusKey();
    await pressYellowKey();
    sections['lib-1'].shift();
    await pick(await screen.findByTestId('card-menu'), 'Mark Watched');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Movie a1/ })).toBeNull());
    expect(scrolled()).toBe(oneRow);
    await focusStays(key);
  });

  it("hands the focus to a library's featured slide when the only row went", async () => {
    const featured = homeSection('feat', 2, { featured: true, item_limit: 5 });
    const sections = {
      'lib-1': [featured, homeSection('a', 1, { items: [movie('m1')] })],
    };
    serveLibrary(server, { sections });
    renderRecommended();
    const poster = await screen.findByRole('button', { name: /Movie m1/ });
    await screen.findByRole('button', { name: 'Play' });
    await markWatchedAndLose(poster.getAttribute('data-focus-key')!, () => sections['lib-1'].pop());
    expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus();
    await focusStays(getCurrentFocusKey());
  });

  it.each([
    ['the next poster', 't2', 't3'],
    ['the previous one when it was the last', 't4', 't3'],
  ])('hands the focus of a grid to %s', async (_name, id, heir) => {
    let list = titles('t', 4).map((item, i) => ({
      ...item,
      content_id: `t${i + 1}`,
      user_state: state(),
    }));
    server.use(http.get(`${BASE_URL}/api/v2/catalog`, () => HttpResponse.json(catalogPage(list))));
    renderWithSilo(
      <SectionGridScreen
        sectionId="row"
        title="Row"
        memory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onBack={vi.fn()}
      />,
      { session: signedInSession() },
    );
    await screen.findByRole('button', { name: /t 1/ });
    const key = (of: string) => gridCardKey('row', of);
    await markWatchedAndLose(key(id), () => (list = list.filter((i) => i.content_id !== id)));
    await focusStays(key(heir));
  });

  it('hands the focus on when the card left while its menu was open', async () => {
    const home = serveRows({ a: ['m1', 'm2', 'm3'].map((m) => movie(m)) });
    const { queryClient } = setupHome();
    await openMenu('m2');
    home.rows = { a: [movie('m1'), movie('m3')] };
    await act(() => queryClient.invalidateQueries({ queryKey: ['home'] }));
    await waitFor(() =>
      expect(document.querySelector(`[data-focus-key="${card('m2')}"]`)).toBeNull(),
    );
    // The menu keeps the focus until it closes.
    expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus();
    await pressKey(KEY.back);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    await focusStays(card('m3'));
  });
});
