import { useState } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { createQueryClient } from '../../app/queryClient';
import { account, BASE_URL, problemResponse } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, newQueryClient, renderWithSilo } from '../../test/renderFlow';
import { useLibrarySections } from '../library/queries';
import { HomeRowsScreen } from './HomeRowsScreen';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const setting = (id: string, given: Partial<S['ProfileSectionSetting']> = {}) => ({
  id,
  section_type: 'recently_added',
  title: id.toUpperCase(),
  default_title: id.toUpperCase(),
  featured: false,
  item_limit: 20,
  hidden: false,
  is_custom: false,
  customized: false,
  position: 0,
  ...given,
});

const ownRow = (id: string): S['SectionOverride'] => ({
  id,
  section_id: '',
  position: null,
  hidden: false,
  removed: false,
  section_type: '',
  title: '',
  featured: null,
  item_limit: null,
  is_user_added: true,
  user_section_type: 'hidden_gems',
  user_title: id.toUpperCase(),
  created_at: null,
  updated_at: null,
});

/**
 * A page with the owner's rows A, B and C, then the profile's own ones, for Home or for the library
 * `page`. A save changes what it answers. The owner flags `flagged` as the banner, `shelf` is a row of
 * collections.
 */
function serveRows({
  page = null as string | null,
  owners = ['a', 'b', 'c'],
  own = [] as string[],
  flagged = [] as string[],
} = {}) {
  const state = {
    saved: own.map(ownRow) as S['SectionOverrideWrite'][],
    saves: [] as S['SectionOverrideSet'][],
    resets: 0,
    /** What a write, or a read of the rows, is answered with in place of its success. */
    writeStatus: 204,
    readStatus: 200,
    /** Holds the answer of a write, or of a read of the rows that starts now. */
    gate: undefined as Promise<void> | undefined,
    readGate: undefined as Promise<void> | undefined,
  };
  // Listed as the owner has them: where a row stands is its position alone.
  const rows = () =>
    [...owners, ...state.saved.flatMap((o) => (o.section_id ? [] : [o.id!]))].map((id, index) => {
      const change = state.saved.find((o) => (o.section_id || o.id) === id);
      return setting(id, {
        section_type: id === 'shelf' ? 'collection_posters' : 'recently_added',
        featured: !change?.hidden && (change?.featured ?? flagged.includes(id)),
        hidden: change?.hidden ?? false,
        is_custom: change?.is_user_added ?? false,
        position: change?.position ?? index,
      });
    });
  const url = `${BASE_URL}/api/v2/profile/sections`;
  /** A request for another page goes on to the handlers of that one. */
  const isMine = (request: Request) => new URL(request.url).searchParams.get('library_id') === page;
  const written = async (change: () => void) => {
    await state.gate;
    if (state.writeStatus !== 204) return problemResponse('internal_error', state.writeStatus);
    change();
    return new HttpResponse(null, { status: 204 });
  };
  server.use(
    http.get(`${url}/settings`, async ({ request }) => {
      if (!isMine(request)) return;
      const items = rows();
      await state.readGate;
      return state.readStatus === 200
        ? HttpResponse.json({ items })
        : new HttpResponse(null, { status: state.readStatus });
    }),
    http.get(url, ({ request }) =>
      isMine(request) ? HttpResponse.json({ items: state.saved }) : undefined,
    ),
    http.put(url, async ({ request }) => {
      if (!isMine(request)) return;
      const body = (await request.json()) as S['SectionOverrideSet'];
      state.saves.push(body);
      return written(() => {
        const listed = body.listed_ids ?? [];
        const kept = state.saved.filter((o) => !listed.includes((o.section_id || o.id)!));
        state.saved = [...kept, ...body.overrides];
      });
    }),
    http.delete(url, ({ request }) => {
      if (!isMine(request)) return;
      state.resets += 1;
      return written(() => (state.saved = []));
    }),
  );
  return state;
}

const FILMS = { id: '7', name: 'Films', type: 'movies' };
const MIXED = { id: '8', name: 'Mixed', type: 'mixed' };

/** The library list of the server, which a test may change or hold back. */
function serveLibraries(...items: (typeof FILMS)[]) {
  const state = { items, gate: undefined as Promise<void> | undefined };
  server.use(
    http.get(`${BASE_URL}/api/v2/user/libraries`, async () => {
      await state.gate;
      return HttpResponse.json({ items: state.items });
    }),
  );
  return state;
}
const gate = () => {
  let release = () => {};
  const closed = new Promise<void>((resolve) => (release = resolve));
  return { closed, release };
};

const open = (ui = <HomeRowsScreen />, queryClient?: QueryClient) => {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  renderWithSilo(ui, { session, queryClient, cardPrefs: false });
};
/** Opens the page; the returned function leaves it and opens it again. */
const openVisit = (queryClient?: QueryClient) => {
  let show!: (shown: boolean) => void;
  function Visit() {
    const [shown, setShown] = useState(true);
    show = setShown;
    return shown ? <HomeRowsScreen /> : null;
  }
  open(<Visit />, queryClient);
  return async () => {
    for (const shown of [false, true]) {
      act(() => show(shown));
      await settle();
    }
  };
};
/** Opens the page and waits until its first row has the focus. */
const openRows = async () => {
  open();
  await waitFor(() => expect(surface('a')).toHaveFocus());
};

const tab = (name: string) => screen.getByRole('tab', { name });
const surface = (id: string) => screen.getByTestId(`arrange-row-${id}`);
const pill = (id: string, name: 'Show' | 'Hide') =>
  within(surface(id).closest<HTMLElement>('.arrange-row')!).getByRole('radio', { name });
const order = () =>
  screen.getAllByTestId(/^arrange-row-/).map((row) => row.dataset.testid!.slice(12));
const focused = () => document.activeElement as HTMLElement;
const press = async (...keys: number[]) => {
  for (const key of keys) await pressKey(key);
};
const SAVE_FAILED = 'This setting could not be saved. Try again.';
const HOW = 'Press OK on a row to move it.';
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
const idle = () => waitFor(() => expect(surface('a')).toHaveAttribute('aria-disabled', 'false'));

describe('arranging the rows of Home', () => {
  it('sends nothing for a row that is put back with Back, is put down where it was, or is carried when the app is left, nor for a pill that is marked already', async () => {
    const rows = serveRows({ own: ['mine'] });
    await openRows();

    await press(KEY.enter, KEY.down, KEY.down);
    expect(order()).toEqual(['b', 'c', 'a', 'mine']);
    // Within the pointer's reach, and of no use until the row is put down.
    fireEvent.click(screen.getByTestId('arrange-reset'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await press(KEY.back);
    expect(order()).toEqual(['a', 'b', 'c', 'mine']);
    expect(surface('a')).toHaveFocus();

    await press(KEY.enter, KEY.down, KEY.up, KEY.enter);
    expect(screen.getByText(HOW)).toBeInTheDocument();

    await press(KEY.enter, KEY.down);
    fireEvent(document, new Event('visibilitychange'));
    await press(KEY.back);
    fireEvent.click(pill('b', 'Show'));
    await settle();
    expect(rows.saves).toEqual([]);
  });

  it('does nothing for a press while a write runs, also on a page opened again meanwhile, and then shows what the server holds', async () => {
    const rows = serveRows({ own: ['mine'] });
    const openAgain = openVisit();
    await waitFor(() => expect(surface('a')).toHaveFocus());
    let answer = () => {};
    rows.gate = new Promise((resolve) => (answer = resolve));

    await press(KEY.enter, KEY.down);
    // Before the page is drawn again, and after it.
    for (let round = 0; round < 2; round += 1) {
      await act(async () => {
        fireEvent.click(surface('a'));
        fireEvent.click(surface('a'));
        fireEvent.click(pill('b', 'Hide'));
        fireEvent.click(screen.getByTestId('arrange-reset'));
      });
    }
    expect(screen.getByText(HOW)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(rows.saves).toHaveLength(1));

    // Opened again, the page must not show what a slow read has found before the write was through.
    let answerRead = () => {};
    rows.readGate = new Promise((resolve) => (answerRead = resolve));
    await openAgain();
    expect(screen.getByRole('status', { name: 'Loading rows …' })).toBeInTheDocument();
    rows.readGate = undefined;
    answer();
    await settle();
    answerRead();
    await waitFor(() => expect(order()).toEqual(['b', 'a', 'c', 'mine']));
    expect(rows.saves).toHaveLength(1);
    expect(rows.resets).toBe(0);
  });

  it('saves from what the server holds when the page is opened, not from what an earlier visit has read', async () => {
    const rows = serveRows();
    // The app's own client keeps what a screen has read for hours.
    const openAgain = openVisit(createQueryClient());
    await waitFor(() => expect(surface('a')).toHaveFocus());

    rows.saved = [{ id: 'o1', section_id: 'c', title: 'Named in the web app' }];
    await openAgain();
    fireEvent.click(pill('b', 'Hide'));
    await waitFor(() => expect(rows.saves).toHaveLength(1));
    expect(rows.saves[0]!.overrides).toContainEqual(
      expect.objectContaining({ section_id: 'c', title: 'Named in the web app' }),
    );
  });

  it('puts back what could not be saved, says so at the row, which keeps the focus, and clears the line with the next write', async () => {
    const rows = serveRows({ own: ['mine'] });
    await openRows();
    rows.writeStatus = 500;
    const failedRow = () => screen.getByText(SAVE_FAILED).closest('.settings-row')!;

    await press(KEY.enter, KEY.down, KEY.enter);
    await screen.findByText(SAVE_FAILED);
    expect(order()).toEqual(['a', 'b', 'c', 'mine']);
    expect(failedRow()).toContainElement(surface('a'));
    expect(surface('a')).toHaveFocus();

    await press(KEY.down, KEY.right, KEY.right, KEY.enter);
    await waitFor(() => expect(failedRow()).toContainElement(surface('b')));
    expect(pill('b', 'Show')).toBeChecked();
    expect(pill('b', 'Hide')).toHaveFocus();

    await press(KEY.down, KEY.down, KEY.down, KEY.enter, KEY.down, KEY.enter);
    await waitFor(() => expect(failedRow()).toContainElement(screen.getByTestId('arrange-reset')));
    expect(screen.getByTestId('arrange-reset')).toHaveFocus();
    expect(order()).toEqual(['a', 'b', 'c', 'mine']);

    rows.writeStatus = 204;
    await press(KEY.up, KEY.right, KEY.right, KEY.enter);
    await waitFor(() => expect(pill('mine', 'Hide')).toBeChecked());
    expect(screen.queryByText(SAVE_FAILED)).toBeNull();
  });

  it('changes nothing while the list is read again after a save, and goes on from the saved one when that fails', async () => {
    const rows = serveRows();
    // Every row was changed before, and none moved: only what the save sent says that they have an order.
    rows.saved = ['a', 'b', 'c'].map((id) => ({ id: `o-${id}`, section_id: id, title: id }));
    await openRows();
    rows.readStatus = 500;
    const reading = gate();
    rows.readGate = reading.closed;

    await press(KEY.enter, KEY.down, KEY.enter);
    await waitFor(() => expect(rows.saves).toHaveLength(1));
    await settle();
    fireEvent.click(pill('b', 'Hide'));
    await settle();
    expect(rows.saves).toHaveLength(1);
    reading.release();
    await idle();
    expect(order()).toEqual(['b', 'a', 'c']);
    expect(surface('a')).toHaveFocus();

    await press(KEY.right, KEY.right, KEY.enter);
    await waitFor(() => expect(pill('a', 'Hide')).toBeChecked());
    const [first, second] = rows.saves;
    expect(second!.listed_ids).toEqual(['b', 'a', 'c']);
    // The same overrides as before with one change: nothing starts from what was read before the save.
    expect(second!.overrides).toEqual(
      first!.overrides.map((o) => (o.section_id === 'a' ? { ...o, hidden: true } : o)),
    );
  });

  it('asks for the rows with Retry when they cannot be read after a reset', async () => {
    const rows = serveRows({ own: ['mine'] });
    await openRows();
    await press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter);
    rows.readStatus = 500;
    await press(KEY.down, KEY.enter);

    const retry = await screen.findByTestId('arrange-retry');
    await waitFor(() => expect(retry).toHaveFocus());
    expect(screen.queryByText(HOW)).toBeNull();
    rows.readStatus = 200;
    await press(KEY.enter);
    await waitFor(() => expect(surface('a')).toHaveFocus());
    expect(order()).toEqual(['a', 'b', 'c']);
  });

  it.each([
    [[], 'web app are lost.'],
    [['mine'], 'The row you added is deleted.'],
    [['mine', 'too'], 'The 2 rows you added are deleted.'],
  ])('says before a reset what is lost, with the own rows %j', async (own, end) => {
    const rows = serveRows({ own });
    rows.saved.push({ id: 'o1', section_id: 'b', title: 'Renamed' });
    await openRows();
    fireEvent.click(screen.getByTestId('arrange-reset'));
    const text = within(await screen.findByRole('dialog')).getByText(/^Your order, hidden rows/);
    expect(text.textContent!.endsWith(end)).toBe(true);
  });

  it('says so when Home has no rows, and nothing about moving one', async () => {
    serveRows({ owners: [] });
    open();
    await screen.findByText('Home has no rows.');
    expect(screen.queryByText(HOW)).toBeNull();
    await press(KEY.back);
    expect(await screen.findByRole('dialog')).toHaveTextContent(/exit/i);
  });

  it('opens on the way back to the rows of the server when the profile has changes but Home no rows', async () => {
    const rows = serveRows({ owners: [] });
    rows.saved = [{ id: 'o1', section_id: 'gone', hidden: true }];
    const reading = gate();
    rows.readGate = reading.closed;
    serveLibraries(FILMS);
    open();
    // The button has to take the focus from the pill, which was there first.
    await waitFor(() => expect(tab('Home')).toHaveFocus());
    reading.release();
    await waitFor(() => expect(screen.getByTestId('arrange-reset')).toHaveFocus());
    await press(KEY.enter);
    expect(await screen.findByRole('dialog')).toHaveTextContent('Your order, hidden rows');
  });
});

describe('the banner of a page', () => {
  it('is the first shown row with the flag that can be one, in its line, in the list and in the choice', async () => {
    const rows = serveRows({ owners: ['shelf', 'b', 'c'], flagged: ['shelf', 'c'] });
    // Chosen once, and hidden since.
    rows.saved = [{ id: 'o1', section_id: 'b', hidden: true, featured: true }];
    open();
    await waitFor(() => expect(surface('shelf')).toHaveFocus());
    const expectBanner = async (title: string, row?: string) => {
      await waitFor(() =>
        expect(screen.getByTestId('arrange-banner-title')).toHaveTextContent(title),
      );
      await waitFor(() => expect(surface('b')).toHaveAttribute('aria-disabled', 'false'));
      expect(order().filter((id) => surface(id).textContent!.includes('Banner'))).toEqual(
        row ? [row] : [],
      );
    };
    await expectBanner('C', 'c');

    // Also when the page goes on without having read its rows again.
    rows.readStatus = 500;
    fireEvent.click(pill('b', 'Show'));
    await waitFor(() => expect(rows.saves).toHaveLength(1));
    await expectBanner('B', 'b');
    fireEvent.click(pill('shelf', 'Hide'));
    await waitFor(() => expect(rows.saves).toHaveLength(2));
    await expectBanner('B', 'b');
    expect(rows.saved.find((o) => o.section_id === 'b')!.featured).toBe(true);

    rows.readStatus = 200;
    fireEvent.click(pill('b', 'Hide'));
    await expectBanner('C', 'c');
    // Another choice leaves a hidden row the one it has.
    fireEvent.click(screen.getByTestId('arrange-banner'));
    fireEvent.click(screen.getByRole('radio', { name: 'No banner' }));
    await expectBanner('None');
    expect(rows.saved.find((o) => o.section_id === 'b')).toMatchObject({
      hidden: true,
      featured: true,
    });
    fireEvent.click(pill('c', 'Hide'));
    await expectBanner('None');
    fireEvent.click(screen.getByTestId('arrange-banner'));
    const choices = within(screen.getByRole('dialog')).getAllByRole('radio');
    expect(choices.map((choice) => choice.textContent)).toEqual(['No banner']);
  });
});

describe('the pages of the libraries', () => {
  /** Opens the page of Films with the keys; the focus is on its pill. */
  const openFilms = async () => {
    await waitFor(() => expect(tab('Films')).toBeInTheDocument());
    await press(KEY.up, KEY.up, KEY.right, KEY.enter);
    expect(tab('Films')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Films')).toHaveFocus();
  };

  it('shows nothing of one page on another, and saves each to its own', async () => {
    const home = serveRows({ owners: ['a', 'b'] });
    const films = serveRows({ page: '7', owners: ['x', 'y'], flagged: ['x'] });
    serveLibraries(FILMS, { id: '9', name: 'Songs', type: 'music' }, MIXED);
    await openRows();
    await waitFor(() => expect(tab('Films')).toBeInTheDocument());
    expect(screen.getAllByRole('tab').map((pill) => pill.textContent)).toEqual([
      'Home',
      'Films',
      'Mixed',
    ]);

    // A pill does nothing while a row is carried.
    await press(KEY.enter, KEY.down);
    fireEvent.click(tab('Films'));
    expect(order()).toEqual(['b', 'a']);
    expect(tab('Home')).toHaveAttribute('aria-selected', 'true');
    await press(KEY.back);

    await openFilms();
    await waitFor(() => expect(order()).toEqual(['x', 'y']));
    // The banner cannot be saved: the old one stays, and the line stands at its row.
    films.writeStatus = 500;
    await press(KEY.down, KEY.enter, KEY.down, KEY.enter);
    const line = await screen.findByText(SAVE_FAILED);
    const title = () => screen.getByTestId('arrange-banner-title');
    expect(line.closest('.settings-row')).toContainElement(title());
    expect(title()).toHaveTextContent('X');
    expect(surface('x')).toHaveTextContent('Banner');

    await press(KEY.up, KEY.left, KEY.enter);
    await waitFor(() => expect(order()).toEqual(['a', 'b']));
    expect(tab('Home')).toHaveFocus();
    expect(screen.queryByText(SAVE_FAILED)).toBeNull();

    await press(KEY.right, KEY.enter);
    await waitFor(() => expect(order()).toEqual(['x', 'y']));
    expect(screen.queryByText(SAVE_FAILED)).toBeNull();
    films.writeStatus = 204;
    const write = gate();
    films.gate = write.closed;
    await press(KEY.down, KEY.enter, KEY.down, KEY.enter);
    // Nor does a pill do anything while a write runs.
    fireEvent.click(tab('Home'));
    write.release();
    await waitFor(() => expect(title()).toHaveTextContent('Y'));
    expect(films.saves).toHaveLength(2);
    expect(home.saves).toEqual([]);
  });

  it('keeps the focus on the pill while its page is read, whether the read is slow, fails or finds nothing', async () => {
    serveRows();
    const films = serveRows({ page: '7', owners: ['x'] });
    const mixed = serveRows({ page: '8', owners: [] });
    serveLibraries(FILMS, MIXED);
    await openRows();
    films.readStatus = 500;
    await openFilms();
    await screen.findByTestId('arrange-retry');
    await settle();
    expect(tab('Films')).toHaveFocus();
    await press(KEY.down);
    expect(screen.getByTestId('arrange-retry')).toHaveFocus();
    films.readStatus = 200;
    await press(KEY.enter);
    await waitFor(() => expect(surface('x')).toHaveFocus());

    // The rows of a page that was left again while it was read never show.
    await press(KEY.up, KEY.up, KEY.left, KEY.enter);
    await waitFor(() => expect(order()).toEqual(['a', 'b', 'c']));
    const slow = gate();
    films.readGate = slow.closed;
    await press(KEY.right, KEY.enter);
    const slower = gate();
    mixed.readGate = slower.closed;
    await press(KEY.right, KEY.enter);
    slow.release();
    await settle();
    expect(screen.getByRole('status', { name: 'Loading rows …' })).toBeInTheDocument();
    slower.release();
    await screen.findByText('Mixed has no rows.');
    await settle();
    expect(tab('Mixed')).toHaveFocus();
  });

  it('leaves the focus on the pill of a library when it got there before Home was read', async () => {
    const home = serveRows();
    serveRows({ page: '7', owners: ['x'] });
    serveLibraries(FILMS);
    const slow = gate();
    home.readGate = slow.closed;
    open();
    await waitFor(() => expect(tab('Home')).toHaveFocus());
    await press(KEY.right);
    slow.release();
    await waitFor(() => expect(order()).toEqual(['a', 'b', 'c']));
    await settle();
    expect(tab('Films')).toHaveFocus();
  });

  it('leaves the focus on a pill that was pressed before Home was read', async () => {
    serveRows().readGate = new Promise(() => {});
    serveRows({ page: '7', owners: ['x'] });
    serveLibraries(FILMS);
    open();
    await waitFor(() => expect(tab('Home')).toHaveFocus());
    await press(KEY.right, KEY.enter);
    await waitFor(() => expect(order()).toEqual(['x']));
    await settle();
    expect(tab('Films')).toHaveFocus();
  });

  it.each(['Home', 'Films'])(
    'puts the focus on Retry when the rows of %s cannot be read after a reset, and then on the first row',
    async (name) => {
      const rows = serveRows({ page: name === 'Home' ? null : '7', own: ['mine'] });
      serveRows({ page: name === 'Home' ? '7' : null });
      serveLibraries(FILMS);
      await openRows();
      await openFilms();
      if (name === 'Home') await press(KEY.left, KEY.enter);
      await waitFor(() => expect(surface('mine')).toBeInTheDocument());
      await press(KEY.down, KEY.down, KEY.down, KEY.down, KEY.down, KEY.down, KEY.enter);
      const reading = gate();
      rows.readGate = reading.closed;
      rows.readStatus = 500;
      await press(KEY.down, KEY.enter);
      // Long enough for the navigation to have looked for a place of its own.
      await waitFor(() => expect(rows.resets).toBe(1));
      reading.release();
      const retry = await screen.findByTestId('arrange-retry');
      await waitFor(() => expect(retry).toHaveFocus());
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));
      expect(retry).toHaveFocus();
      rows.readStatus = 200;
      await press(KEY.enter);
      await waitFor(() => expect(surface('a')).toHaveFocus());
      expect(order()).toEqual(['a', 'b', 'c']);
    },
  );

  it('leaves the focus where it is when the libraries arrive after the rows', async () => {
    serveRows();
    const list = gate();
    serveLibraries(FILMS).gate = list.closed;
    await openRows();
    await press(KEY.down);
    list.release();
    await waitFor(() => expect(tab('Films')).toBeInTheDocument());
    await settle();
    expect(surface('b')).toHaveFocus();
  });

  it('goes to Home without a save when the library of the page is gone, and keeps the page of one that is renamed', async () => {
    serveRows();
    const films = serveRows({ page: '7', owners: ['x', 'y'] });
    const list = serveLibraries(FILMS, MIXED);
    const queryClient = newQueryClient();
    open(<HomeRowsScreen />, queryClient);
    await waitFor(() => expect(surface('a')).toHaveFocus());
    await openFilms();
    await waitFor(() => expect(order()).toEqual(['x', 'y']));
    await press(KEY.down, KEY.down, KEY.enter, KEY.down);
    expect(order()).toEqual(['y', 'x']);
    const readAgain = (...items: (typeof FILMS)[]) => {
      list.items = items;
      return act(() => queryClient.refetchQueries({ queryKey: ['libraries'] }));
    };

    await readAgain(MIXED, { ...FILMS, name: 'Cinema' });
    await waitFor(() => expect(tab('Cinema')).toHaveAttribute('aria-selected', 'true'));
    expect(order()).toEqual(['y', 'x']);
    expect(surface('x')).toHaveFocus();

    await readAgain(MIXED);
    await waitFor(() => expect(surface('a')).toHaveFocus());
    expect(tab('Home')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(HOW)).toBeInTheDocument();
    // It does not pull the viewer back when it returns.
    await readAgain(FILMS, MIXED);
    await settle();
    expect(order()).toEqual(['a', 'b', 'c']);
    expect(surface('a')).toHaveFocus();
    expect(films.saves).toEqual([]);

    // With the focus on the pill that goes, and every other pill with it.
    await openFilms();
    await waitFor(() => expect(order()).toEqual(['x', 'y']));
    await readAgain();
    await waitFor(() => expect(order()).toEqual(['a', 'b', 'c']));
    await waitFor(() => expect(screen.getByTestId('arrange-rows')).toContainElement(focused()));
  });

  it('leaves a library that is opened before the write is through with the new rows', async () => {
    serveRows();
    const films = serveRows({ page: '7', owners: ['x', 'y'] });
    serveLibraries(FILMS);
    const write = gate();
    const before = gate();
    let reads = 0;
    server.use(
      http.get(`${BASE_URL}/api/v2/library/7/sections`, async () => {
        const ids = films.saves.length > 0 && reads > 0 ? ['y', 'x'] : ['x', 'y'];
        reads += 1;
        if (reads === 1) await before.closed;
        return HttpResponse.json({ sections: ids.map((id) => setting(id)) });
      }),
    );
    function Library() {
      const sections = useLibrarySections('7').data ?? [];
      return <p data-testid="library">{sections.map(({ id }) => id).join(' ')}</p>;
    }
    let leave!: () => void;
    function App() {
      const [left, setLeft] = useState(false);
      leave = () => setLeft(true);
      return left ? <Library /> : <HomeRowsScreen />;
    }
    open(<App />);
    await waitFor(() => expect(surface('a')).toHaveFocus());
    await openFilms();
    await waitFor(() => expect(order()).toEqual(['x', 'y']));
    films.gate = write.closed;
    await press(KEY.down, KEY.down, KEY.enter, KEY.down, KEY.enter);
    await waitFor(() => expect(films.saves).toHaveLength(1));

    act(() => leave());
    await waitFor(() => expect(reads).toBe(1));
    write.release();
    await waitFor(() => expect(screen.getByTestId('library')).toHaveTextContent('y x'));
    before.release();
    await settle();
    expect(screen.getByTestId('library')).toHaveTextContent('y x');
  });
});
