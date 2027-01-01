import { useState } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { Session } from '../../api/session';
import { createQueryClient } from '../../app/queryClient';
import { account, BASE_URL } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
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

/** A server with the owner's rows A, B and C, then the profile's own ones. A save changes what it answers. */
function serveRows({ owners = ['a', 'b', 'c'], own = [] as string[] } = {}) {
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
        hidden: change?.hidden ?? false,
        is_custom: change?.is_user_added ?? false,
        position: change?.position ?? index,
      });
    });
  const url = `${BASE_URL}/api/v2/profile/sections`;
  const written = async (change: () => void) => {
    await state.gate;
    if (state.writeStatus === 204) change();
    return new HttpResponse(null, { status: state.writeStatus });
  };
  server.use(
    http.get(`${url}/settings`, async () => {
      const items = rows();
      await state.readGate;
      return state.readStatus === 200
        ? HttpResponse.json({ items })
        : new HttpResponse(null, { status: state.readStatus });
    }),
    http.get(url, () => HttpResponse.json({ items: state.saved })),
    http.put(url, async ({ request }) => {
      const body = (await request.json()) as S['SectionOverrideSet'];
      state.saves.push(body);
      return written(() => {
        const listed = body.listed_ids ?? [];
        const kept = state.saved.filter((o) => !listed.includes((o.section_id || o.id)!));
        state.saved = [...kept, ...body.overrides];
      });
    }),
    http.delete(url, () => {
      state.resets += 1;
      return written(() => (state.saved = []));
    }),
  );
  return state;
}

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

const surface = (id: string) => screen.getByTestId(`arrange-row-${id}`);
const pill = (id: string, name: 'Show' | 'Hide') =>
  within(surface(id).closest<HTMLElement>('.arrange-row')!).getByRole('radio', { name });
const order = () =>
  screen.getAllByTestId(/^arrange-row-/).map((row) => row.dataset.testid!.slice(12));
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

  it('goes on from the saved list when it cannot be read again after a save', async () => {
    const rows = serveRows();
    // Every row was changed before, and none moved: only what the save sent says that they have an order.
    rows.saved = ['a', 'b', 'c'].map((id) => ({ id: `o-${id}`, section_id: id, title: id }));
    await openRows();
    rows.readStatus = 500;

    await press(KEY.enter, KEY.down, KEY.enter);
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
});
