// Removing a card from Continue Watching or Next Up with the entry of its menu: no question, and a
// notice that takes it back.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Focusable, getCurrentFocusKey, setFocus } from '../../app/nav';
import { ACTION_NOTICE_MS } from '../../app/notice';
import { BASE_URL } from '../../test/apiFixtures';
import { catalogPage } from '../../test/flowFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { pressYellowKey } from '../../test/hold';
import { homeSection, resumeEpisode } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { serveLibrary } from '../../test/libraryFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { cardFocusKey, FocusIndexMemory, gridCardKey, type CatalogItem } from '../../ui/media';
import { HomeScreen } from '../home/HomeScreen';
import { SectionGridScreen } from '../home/SectionGridScreen';
import { LibraryMemory } from '../library/libraryMemory';
import { LibraryScreen } from '../library/LibraryScreen';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => void serveSettings(server));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Rows = Record<string, CatalogItem[]>;

const episode = (id: string) => resumeEpisode(id);
const nextUp = (id: string) =>
  resumeEpisode(id, { item_source: 'next_up', position_seconds: undefined });

const film = (id: string) =>
  resumeEpisode(id, { type: 'movie', title: `Film ${id}`, series_id: undefined });

/**
 * A Home that hides a removed card, an episode with all of its show, and has it again after the undo,
 * as the server does.
 */
function serveRemovals(
  rows: Rows,
  options: { refuse?: 'PUT' | 'DELETE'; keepsAway?: boolean } = {},
) {
  const removed = new Set<string>();
  /** What a dismissal of this card is about: its show, or the card itself. */
  const subject = (id: string) =>
    Object.values(rows)
      .flat()
      .find((item) => item.content_id === id)?.series_id ?? id;
  const calls: { method: string; path: string; body: string }[] = [];
  const home = {
    rows,
    reads: 0,
    calls,
    /** What the next write waits for. */
    gate: Promise.resolve(),
    listed: (items: CatalogItem[]) =>
      items.filter((item) => !removed.has(item.series_id ?? item.content_id)),
  };
  server.use(
    http.get(`${BASE_URL}/api/v2/home/capabilities`, () => new HttpResponse(null, { status: 500 })),
    http.get(`${BASE_URL}/api/v2/home/sections`, () => {
      home.reads += 1;
      const sections = Object.entries(home.rows).map(([id, items]) => {
        const left = home.listed(items);
        return homeSection(id, left.length, { items: left });
      });
      return HttpResponse.json({ sections });
    }),
    http.all(`${BASE_URL}/api/v2/home/dismissals/:surface/:id`, async ({ params, request }) => {
      const { method } = request;
      calls.push({
        method,
        path: `${String(params.surface)}/${String(params.id)}`,
        body: await request.text(),
      });
      await home.gate;
      if (options.refuse === method) return new HttpResponse(null, { status: 500 });
      if (method === 'PUT') removed.add(subject(String(params.id)));
      else if (!options.keepsAway) removed.delete(subject(String(params.id)));
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return home;
}

function gated(home: { gate: Promise<void> }) {
  let release = () => undefined as void;
  home.gate = new Promise((resolve) => (release = resolve));
  return () => act(async () => release());
}

const setupHome = () =>
  renderWithSilo(
    <>
      <HomeScreen
        rowMemory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onExploreSection={vi.fn()}
        onOpenCollection={vi.fn()}
      />
      <Focusable focusKey="outside" data-testid="outside" />
    </>,
    { session: signedInSession() },
  );

const card = (id: string, row = 'a') => cardFocusKey(row, id);
const element = (key: string) => document.querySelector(`[data-focus-key="${key}"]`);
const undoButton = () => screen.getByRole('button', { name: 'Undo' });
const notice = () => screen.getByTestId('notice');

/** The focus is on the card, and still is once the library's restore delay is over. */
async function focusStays(key: string) {
  await waitFor(() => expect(element(key)).toHaveFocus());
  await restoreDelayPassed();
  expect(element(key)).toHaveFocus();
  expect(getCurrentFocusKey()).toBe(key);
}

/** Removes the card with the last entry of its menu, by the remote's keys. */
async function remove(key: string, from = 'Continue Watching') {
  await waitFor(() => expect(element(key)).not.toBeNull());
  await act(async () => void (await setFocus(key)));
  expect(element(key)).toHaveFocus();
  await pressYellowKey();
  const menu = await screen.findByTestId('card-menu');
  const entries = within(menu).getAllByRole('button');
  for (let i = 1; i < entries.length; i += 1) await pressKey(KEY.down);
  expect(within(menu).getByRole('button', { name: `Remove from ${from}` })).toHaveFocus();
  await pressKey(KEY.enter);
  await waitFor(() => expect(undoButton()).toHaveFocus());
}

describe('removing a card', () => {
  it.each([
    [
      'Continue Watching',
      film('e2'),
      'Removed from Continue Watching',
      { path: 'continue_watching/e2', body: { progress_updated_at: '2026-01-02T03:04:05.000Z' } },
    ],
    // By the card, not by its row.
    [
      'Next Up',
      nextUp('e2'),
      'Removed from Continue Watching and Next Up',
      { path: 'next_up/e2', body: { series_id: 'series-e2' } },
    ],
  ])(
    'from %s asks nothing, and the card is gone before the server answers',
    async (from, item, text, call) => {
      const home = serveRemovals({ a: [episode('e1'), item, episode('e3')] });
      const release = gated(home);
      setupHome();
      await remove(card('e2'), from);
      expect(screen.queryByTestId('card-menu')).toBeNull();
      expect(screen.getAllByRole('dialog')).toEqual([notice()]);
      expect(notice()).toHaveTextContent(new RegExp(`^${text}Undo$`));
      await waitFor(() => expect(element(card('e2'))).toBeNull());
      await waitFor(() => expect(home.calls).toHaveLength(1));
      expect({ ...home.calls[0]!, body: JSON.parse(home.calls[0]!.body) }).toEqual({
        method: 'PUT',
        ...call,
      });
      const { reads } = home;
      await release();
      await waitFor(() => expect(home.reads).toBe(reads + 1));
      await restoreDelayPassed();
      expect(undoButton()).toHaveFocus();
      expect(element(card('e2'))).toBeNull();
    },
  );

  it('leaves the focus on the card that took its place when the notice is closed', async () => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3', 'e4'].map(episode) });
    setupHome();
    await remove(card('e2'));
    await pressKey(KEY.right);
    expect(screen.queryByTestId('notice')).toBeNull();
    await focusStays(card('e3'));
    expect(home.calls.map((call) => call.method)).toEqual(['PUT']);
  });

  it('takes the whole show out of both rows, keeps it out, and Undo brings all of it back', async () => {
    const of = (item: CatalogItem) => ({ ...item, series_id: 'show' });
    const home = serveRemovals({
      a: [of(episode('s1')), episode('t1'), of(episode('s2'))],
      b: [of(nextUp('s3')), nextUp('t2')],
    });
    const release = gated(home);
    setupHome();
    const shown = () =>
      ['s1', 't1', 's2']
        .map((id) => card(id))
        .concat(['s3', 't2'].map((id) => card(id, 'b')))
        .filter((key) => element(key) !== null);
    await remove(card('s1'));
    await waitFor(() => expect(shown()).toEqual([card('t1'), card('t2', 'b')]));
    expect(home.reads).toBe(1);
    await release();
    await waitFor(() => expect(home.reads).toBe(2));
    await restoreDelayPassed();
    expect(shown()).toEqual([card('t1'), card('t2', 'b')]);
    await pressKey(KEY.enter);
    await waitFor(() => expect(shown()).toHaveLength(5));
    await focusStays(card('s1'));
  });

  it('by pointer while the last notice shows starts a notice of its own', async () => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) });
    setupHome();
    await remove(card('e1'));
    await waitFor(() => expect(home.reads).toBe(2));
    const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
    await pause(2500);
    const target = element(card('e2'))!;
    fireEvent.mouseMove(target);
    await waitFor(() => expect(target).toHaveFocus());
    fireEvent.mouseDown(target);
    const menu = await screen.findByTestId('card-menu');
    fireEvent.mouseUp(target);
    const entry = within(menu).getByRole('button', { name: 'Remove from Continue Watching' });
    fireEvent.mouseDown(entry);
    fireEvent.mouseUp(entry);
    fireEvent.click(entry);
    await waitFor(() => expect(undoButton()).toHaveFocus());
    await waitFor(() => expect(home.reads).toBe(3));
    // The time of the first one is over by now.
    await pause(ACTION_NOTICE_MS - 2500);
    expect(undoButton()).toHaveFocus();
    fireEvent.click(undoButton());
    await focusStays(card('e2'));
    expect(home.calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PUT continue_watching/e1',
      'PUT continue_watching/e2',
      'DELETE continue_watching/e2',
    ]);
    expect(element(card('e1'))).toBeNull();
  });

  it('takes the card out of the full list of its row at once', async () => {
    const items = ['e1', 'e2', 'e3'].map(episode);
    const home = serveRemovals({ row: items });
    server.use(
      http.get(`${BASE_URL}/api/v2/catalog`, () =>
        HttpResponse.json(catalogPage(home.listed(items))),
      ),
    );
    const release = gated(home);
    renderWithSilo(
      <SectionGridScreen
        target={{ id: 'row', title: 'Row' }}
        memory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onBack={vi.fn()}
      />,
      { session: signedInSession() },
    );
    await remove(gridCardKey('row', 'e2'));
    await waitFor(() => expect(element(gridCardKey('row', 'e2'))).toBeNull());
    await release();
    await pressKey(KEY.enter);
    await focusStays(gridCardKey('row', 'e2'));
  });

  it('keeps the focus on Undo when the list is empty then and offers its own button', async () => {
    const items = [episode('e1')];
    const home = serveRemovals({ row: items });
    server.use(
      http.get(`${BASE_URL}/api/v2/catalog`, () =>
        HttpResponse.json(catalogPage(home.listed(items))),
      ),
    );
    renderWithSilo(
      <SectionGridScreen
        target={{ id: 'row', title: 'Row' }}
        memory={new FocusIndexMemory()}
        onPlay={vi.fn()}
        onOpenDetail={vi.fn()}
        onBack={vi.fn()}
      />,
      { session: signedInSession() },
    );
    await remove(gridCardKey('row', 'e1'));
    await screen.findByTestId('grid-empty');
    await restoreDelayPassed();
    expect(undoButton()).toHaveFocus();
    await pressKey(KEY.back);
    await focusStays('grid-back');
  });

  it.each([
    ['Home', '.home-stage'],
    ["a library's Recommended view", '.library-stage'],
  ])('leaves the page of %s on its rows while the notice shows', async (where, stage) => {
    const items = [episode('e1'), episode('e2')];
    serveRemovals({ a: items });
    const featured = homeSection('feat', 2, { featured: true });
    const sections = { 'lib-1': [featured, homeSection('a', 2, { items })] };
    if (where === 'Home') {
      server.use(
        http.get(`${BASE_URL}/api/v2/home/sections`, () =>
          HttpResponse.json({ sections: sections['lib-1'] }),
        ),
        http.get(`${BASE_URL}/api/v2/home/sections/feat/items`, () => HttpResponse.json(featured)),
      );
      setupHome();
    } else {
      serveLibrary(server, { sections });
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
    }
    const poster = await screen.findByRole('button', { name: /Show e1/ });
    const key = poster.getAttribute('data-focus-key')!;
    const rows = () => document.querySelector(stage)!.getAttribute('data-rows');
    sections['lib-1'] = [featured, homeSection('a', 1, { items: [items[1]!] })];
    await remove(key);
    await waitFor(() => expect(element(key)).toBeNull());
    await restoreDelayPassed();
    expect(rows()).toBe('true');
    const moves: (string | null)[] = [];
    const observer = new MutationObserver(() => moves.push(rows()));
    observer.observe(document.querySelector(stage)!, { attributeFilter: ['data-rows'] });
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByRole('button', { name: /Show e2/ })).toHaveFocus());
    observer.disconnect();
    expect(rows()).toBe('true');
    // Not for a moment either: the page would start to slide.
    expect(moves).toEqual([]);
    // The last one: the row goes, and nothing is left to stand on but the slide.
    sections['lib-1'] = [featured];
    await remove(getCurrentFocusKey());
    await waitFor(() => expect(screen.queryByRole('button', { name: /Show e2/ })).toBeNull());
    expect(undoButton()).toHaveFocus();
    expect(rows()).toBe('false');
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
  });
});

it('the page follows the pointer again at the next key, also while the notice shows', async () => {
  const featured = homeSection('feat', 2, { featured: true });
  const items = [episode('e1'), episode('e2')];
  serveRemovals({ a: items });
  server.use(
    http.get(`${BASE_URL}/api/v2/home/sections`, () =>
      HttpResponse.json({ sections: [featured, homeSection('a', 2, { items })] }),
    ),
    http.get(`${BASE_URL}/api/v2/home/sections/feat/items`, () => HttpResponse.json(featured)),
  );
  setupHome();
  await screen.findByRole('button', { name: 'Play' });
  await remove(card('e1'));
  const rows = () => document.querySelector('.home-stage')!.getAttribute('data-rows');
  expect(rows()).toBe('true');
  // Stands for the shell's tab bar, which is outside the page.
  fireEvent.mouseMove(screen.getByTestId('outside'));
  await waitFor(() => expect(screen.getByTestId('outside')).toHaveFocus());
  expect(rows()).toBe('true');
  await pressKey(415);
  expect(notice()).toBeInTheDocument();
  await waitFor(() => expect(rows()).toBe('false'));
});

describe('undo', () => {
  it.each(['OK', 'a click'])(
    'by %s takes the removal back, and the card has the focus again',
    async (how) => {
      const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) });
      setupHome();
      await remove(card('e2'));
      await waitFor(() => expect(home.reads).toBe(2));
      const release = gated(home);
      if (how === 'OK') await pressKey(KEY.enter);
      else fireEvent.click(undoButton());
      await waitFor(() => expect(home.calls).toHaveLength(2));
      expect(home.calls[1]).toEqual({ method: 'DELETE', path: 'continue_watching/e2', body: '' });
      expect(screen.queryByTestId('notice')).toBeNull();
      // Until the card is back the focus is on the place it left.
      await focusStays(card('e3'));
      await release();
      await waitFor(() => expect(home.reads).toBe(3));
      await focusStays(card('e2'));
      expect(screen.queryByTestId('notice')).toBeNull();
    },
  );

  it('brings back the only card of a row, with the row', async () => {
    serveRemovals({ a: [episode('e1')], b: [episode('b1')] });
    setupHome();
    await remove(card('e1'));
    await waitFor(() => expect(screen.queryByTestId('row-a')).toBeNull());
    await pressKey(KEY.enter);
    await focusStays(card('e1'));
  });

  it('leaves the focus on the place of a card that does not come back', async () => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) }, { keepsAway: true });
    setupHome();
    await remove(card('e2'));
    await waitFor(() => expect(home.reads).toBe(2));
    await pressKey(KEY.enter);
    await waitFor(() => expect(home.reads).toBe(3));
    await focusStays(card('e3'));
    expect(element(card('e2'))).toBeNull();
  });

  it('waits for a removal that is still on its way', async () => {
    const home = serveRemovals({ a: ['e1', 'e2'].map(episode) });
    const release = gated(home);
    setupHome();
    await remove(card('e2'));
    await pressKey(KEY.enter);
    await restoreDelayPassed();
    expect(home.calls.map((call) => call.method)).toEqual(['PUT']);
    await release();
    await waitFor(() => expect(home.calls.map((call) => call.method)).toEqual(['PUT', 'DELETE']));
    await focusStays(card('e2'));
  });

  it('that fails says so, and the card stays away', async () => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) }, { refuse: 'DELETE' });
    setupHome();
    await remove(card('e2'));
    await waitFor(() => expect(home.reads).toBe(2));
    await pressKey(KEY.enter);
    expect(await screen.findByRole('status')).toHaveTextContent('Failed to undo removal');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    await focusStays(card('e3'));
    expect(element(card('e2'))).toBeNull();
  });
});

describe('a removal that fails', () => {
  const failed = 'It could not be removed. Try again.';

  it.each([
    ['shows', () => Promise.resolve()],
    ['was closed by a key', () => pressKey(KEY.left)],
  ])('puts the card back with the focus on it when the notice %s', async (_name, meanwhile) => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) }, { refuse: 'PUT' });
    const release = gated(home);
    setupHome();
    await remove(card('e2'));
    await waitFor(() => expect(element(card('e2'))).toBeNull());
    await meanwhile();
    await release();
    await waitFor(() => expect(notice()).toHaveTextContent(failed));
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    await focusStays(card('e2'));
    expect(home.calls).toHaveLength(1);
  });

  it('leaves nothing to undo for an Undo that was pressed before', async () => {
    const home = serveRemovals({ a: ['e1', 'e2', 'e3'].map(episode) }, { refuse: 'PUT' });
    const release = gated(home);
    setupHome();
    await remove(card('e2'));
    await pressKey(KEY.enter);
    await release();
    await waitFor(() => expect(notice()).toHaveTextContent(failed));
    await focusStays(card('e2'));
    expect(home.calls.map((call) => call.method)).toEqual(['PUT']);
    expect(notice()).toHaveTextContent(failed);
  });
});
