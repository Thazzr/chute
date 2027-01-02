import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, type ComponentProps } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import type { LiveGuide } from '../../features/live/guide/LiveGuide';
import type { LivePlayer } from '../../features/live/player/LivePlayer';
import { BASE_URL, account } from '../../test/apiFixtures';
import { branding, profile, profileCollection } from '../../test/flowFixtures';
import {
  homeLayout,
  homeSection,
  serveHome,
  serveRecipes,
  type HomeServe,
} from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { onNow, tvCapabilities, tvRow } from '../../test/liveShellFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { Focusable, setFocus, useBackHandler, useReturnFocus } from '../nav';
import { ShellScreen } from './ShellScreen';
import { ShellMemory } from './tabs';

// Exercise the shell's actual focus and screen ownership with small stand-ins for both screens.
vi.mock('../../features/live/guide/LiveGuide', () => ({
  LiveGuide({ onTune, initialFilter }: ComponentProps<typeof LiveGuide>) {
    return (
      <>
        <Focusable
          focusKey="guide-tune"
          onClick={() => onTune({ channel: onNow().items[0]!.channel, initialFilter: {} })}
        >
          Tune {initialFilter?.group}
        </Focusable>
      </>
    );
  },
}));
vi.mock('../../features/live/player/LivePlayer', () => ({
  LivePlayer({ channel, onClose, onChannel }: ComponentProps<typeof LivePlayer>) {
    return (
      <FullScreen
        name={channel.name}
        close={onClose}
        change={() => onChannel(onNow().items[1]!.channel)}
      />
    );
  },
}));

function FullScreen({
  name,
  close,
  change,
}: {
  name: string;
  close: () => void;
  change: () => void;
}) {
  useReturnFocus('shell-tab-live');
  useBackHandler(close);
  useEffect(() => {
    void setFocus('live-player-test');
  }, []);
  return (
    <Focusable focusKey="live-player-test" onClick={change}>
      Watching {name}
    </Focusable>
  );
}

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
const api = `${BASE_URL}/api/v2/tv`;

function open(
  document: ReturnType<typeof tvCapabilities> | null,
  rows: ReturnType<typeof tvRow>[] = [],
  page: HomeServe = {},
) {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  serveSettings(server);
  serveRecipes(server, ['marked']);
  const calls = serveHome(server, {
    sections: [homeSection('first', 1), homeSection('last', 1)],
    ...page,
  });
  const caps: Request[] = [];
  const params: URLSearchParams[] = [];
  const home = vi.fn(() => HttpResponse.json({ items: rows }));
  server.use(
    http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())),
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(profileCollection([profile({ id: 'p1' })])),
    ),
    http.get(`${api}/capabilities`, ({ request }) => {
      caps.push(request);
      return document ? HttpResponse.json(document) : new HttpResponse(null, { status: 404 });
    }),
    http.get(`${api}/home-rows`, home),
    http.get(`${api}/on-now`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      params.push(query);
      return HttpResponse.json(query.get('group') === 'Empty' ? onNow({ items: [] }) : onNow());
    }),
  );
  const memory = new ShellMemory();
  const onPlay = vi.fn();
  const view = renderWithSilo(
    <ShellScreen
      memory={memory}
      launchMode="every"
      onLaunchMode={vi.fn()}
      onPlay={onPlay}
      onOpenDetail={vi.fn()}
      onExploreSection={vi.fn()}
      onWatchTonight={vi.fn()}
      onOpenRequest={vi.fn()}
      onOpenCollection={vi.fn()}
      onOpenPerson={vi.fn()}
      onOpenBoxSet={vi.fn()}
      onEnterRoom={() => undefined}
      onSwitchProfile={vi.fn()}
      onSwitchServer={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
    { session },
  );
  return { memory, onPlay, caps, params, home, calls, ...view };
}

const rowTitles = () => screen.getAllByTestId('row-title').map((el) => el.textContent);
const button = (name: string) => screen.getByRole('button', { name });

describe('Live TV in the shell', () => {
  it.each([
    null,
    tvCapabilities({ allowed: false, home_rows: true }),
    tvCapabilities({ state: 'disabled', home_rows: true }),
  ])('keeps a missing or disabled TV feature silent (%j)', async (document) => {
    const { queryClient, home, caps } = open(document);
    await screen.findByTestId('row-first');
    await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tv'] })).toBe(0));
    expect(caps).toHaveLength(1);
    expect(caps[0]!.headers.get('X-Profile-Id')).toBe('p1');
    expect(screen.queryByRole('button', { name: 'Live' })).toBeNull();
    expect(home).not.toHaveBeenCalled();
  });

  it('tunes from the guide and stops with Back', async () => {
    const { memory, home } = open(tvCapabilities());
    await screen.findByRole('button', { name: 'Live' });
    await waitFor(() => expect(button('Home')).toHaveFocus());
    for (let i = 0; i < 3; i++) await pressKey(KEY.right);
    expect(button('Live')).toHaveFocus();
    expect(screen.queryByTestId('tab-live')).toBeNull();
    await pressKey(KEY.enter);
    await pressKey(KEY.down);
    const opener = button('Tune');
    expect(opener).toHaveFocus();
    await pressKey(KEY.enter);
    await waitFor(() => expect(button('Watching Local')).toHaveFocus());
    expect(memory.focusOf('live')).toBe('guide-tune');
    await pressKey(KEY.enter);
    expect(button('Watching Music')).toHaveFocus();
    await pressKey(KEY.back);
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.queryByText('Watching Music')).toBeNull();
    await pressKey(KEY.back);
    expect(button('Live')).toHaveFocus();
    await pressKey(KEY.back);
    expect(button('Home')).toHaveFocus();
    fireEvent.click(button('Live'));
    expect(home).not.toHaveBeenCalled();
  });

  it('leaves Live when access is revoked during playback', async () => {
    const caps = tvCapabilities();
    const { queryClient } = open(caps);
    fireEvent.click(await screen.findByRole('button', { name: 'Live' }));
    fireEvent.click(button('Tune'));
    await waitFor(() => expect(button('Watching Local')).toHaveFocus());
    caps.allowed = false;
    await act(() => queryClient.invalidateQueries({ queryKey: ['tv', 'capabilities'] }));
    await waitFor(() => expect(button('Home')).toHaveFocus());
    expect(screen.queryByTestId('tab-live')).toBeNull();
    expect(screen.queryByText('Watching Local')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Live' })).toBeNull();
  });

  it('positions visible On Now rows in order, filters each source, and excludes empty groups', async () => {
    const { params } = open(tvCapabilities({ home_rows: true }), [
      tvRow('Top', { title: '' }),
      tvRow('Missing', { after: 'gone', source: 'group', group: 'News' }),
      tvRow('A', { after: 'first', source: 'collection', collection_id: 'c1', item_limit: 1 }),
      tvRow('B', { after: 'first' }),
      tvRow('Empty', { source: 'group', group: 'Empty' }),
      tvRow('Hidden', { hidden: true }),
      tvRow('Unavailable', { available: false }),
    ]);
    await waitFor(() =>
      expect(screen.getAllByTestId('row-title').map((el) => el.textContent)).toEqual([
        'On Now',
        'Missing',
        'Row first',
        'A',
        'B',
        'Row last',
      ]),
    );
    expect(params).toHaveLength(5);
    expect(params.filter((q) => q.get('favorites_only') === 'true')).toHaveLength(2);
    expect(params.find((q) => q.get('group') === 'News')?.get('limit')).toBe('2');
    expect(params.find((q) => q.get('collection_id') === 'c1')?.get('limit')).toBe('1');
    expect(
      within(screen.getByTestId('row-tv:A')).queryByRole('button', { name: /Music/ }),
    ).toBeNull();
  });

  it('keeps the place of an On Now row whose section has no cards, but not of one after the banner', async () => {
    const first = homeSection('first', 1);
    open(
      tvCapabilities({ home_rows: true }),
      [
        tvRow('After banner', { after: 'banner' }),
        tvRow('After empty', { after: 'empty' }),
        tvRow('After repeated', { after: 'repeated' }),
      ],
      {
        sections: [
          first,
          homeSection('banner', 1, { featured: true }),
          homeSection('empty', 0),
          homeSection('second', 1),
          // The recipe drops the cards a row above shows, here all of them.
          homeSection('repeated', 1, { section_type: 'marked', items: first.items }),
          homeSection('last', 1),
        ],
      },
    );
    await waitFor(() =>
      expect(rowTitles()).toEqual([
        'After banner',
        'Row first',
        'After empty',
        'Row second',
        'After repeated',
        'Row last',
      ]),
    );
  });

  describe('after sections Home was not sent', () => {
    const rows = [
      tvRow('At start', { after: 'start' }),
      tvRow('Lost', { after: 'unknown' }),
      tvRow('Known', { after: 'first' }),
      tvRow('Gone', { after: 'gone' }),
      tvRow('Gone too', { after: 'gone too' }),
    ];

    it('draws the On Now rows at their place in the layout once that is read', async () => {
      let answer!: (layout: Response) => void;
      const layout = new Promise<Response>((resolve) => (answer = resolve));
      open(tvCapabilities({ home_rows: true }), rows, { layout: () => layout });
      await screen.findByText('Known');
      expect(rowTitles()).toEqual(['Row first', 'Known', 'Row last']);
      answer(homeLayout(['start', 'first', 'gone', 'gone too', 'last']));
      await screen.findByText('Gone');
      expect(rowTitles()).toEqual([
        'Lost',
        'At start',
        'Row first',
        'Known',
        'Gone',
        'Gone too',
        'Row last',
      ]);
    });

    it('keeps the focus on an On Now row whose section loses its last card', async () => {
      const sections = [homeSection('resume', 1), homeSection('last', 1)];
      const { queryClient } = open(
        tvCapabilities({ home_rows: true }),
        [tvRow('Stations', { after: 'resume' })],
        { sections, layout: () => homeLayout(['resume', 'last']) },
      );
      const card = await screen.findByRole('button', { name: /Local.*Morning Report/ });
      await waitFor(() => expect(queryClient.isFetching({ queryKey: ['home'] })).toBe(0));
      await pressKey(KEY.down);
      await pressKey(KEY.down);
      expect(card).toHaveFocus();
      sections.shift();
      await act(() => queryClient.invalidateQueries({ queryKey: ['home'] }));
      await waitFor(() => expect(rowTitles()).toEqual(['Stations', 'Row last']));
      expect(card).toHaveFocus();
    });

    it('draws them at the top when the layout cannot be read', async () => {
      const { calls } = open(tvCapabilities({ home_rows: true }), rows, {
        layout: () => new HttpResponse(null, { status: 503 }),
      });
      await screen.findByText('Gone');
      expect(rowTitles()).toEqual([
        'At start',
        'Lost',
        'Gone',
        'Gone too',
        'Row first',
        'Known',
        'Row last',
      ]);
      expect(calls.layouts).toBe(1);
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('follows a Home channel in the hero and returns to the exact card without starting a library video', async () => {
    const { onPlay, calls } = open(tvCapabilities({ home_rows: true }), [
      tvRow('Stations', { source: 'group', group: 'News' }),
    ]);
    const channel = await screen.findByRole('button', { name: /7 · Local · Morning Report/ });
    await pressKey(KEY.down);
    expect(channel).toHaveFocus();
    expect(channel.querySelector('.card-progress-fill')).toHaveStyle({ width: '25%' });
    expect(screen.getByTestId('live-hero')).toHaveTextContent('Next · Weather');
    await pressKey(KEY.right);
    expect(button('8 · Music · No listings')).toHaveFocus();
    expect(screen.getByTestId('live-hero')).toHaveTextContent('No listings');
    await pressKey(KEY.enter);
    expect(button('Home')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByTestId('tab-live')).toBeNull();
    await waitFor(() => expect(button('Watching Music')).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(button('8 · Music · No listings')).toHaveFocus());
    expect(screen.queryByText('Watching Music')).toBeNull();
    expect(onPlay).not.toHaveBeenCalled();
    // The row stands at the top, which takes no layout.
    expect(calls.layouts).toBe(0);
  });

  it('keeps a focused On Now card when either background refresh fails, until TV is turned off', async () => {
    const access = tvCapabilities({ home_rows: true });
    const { queryClient, caps } = open(access, [tvRow('Stations')]);
    // As in the app, what was read, a failure included, outlasts the screen.
    queryClient.setQueryDefaults(['tv'], { gcTime: Infinity });
    const card = await screen.findByRole('button', { name: /Local.*Morning Report/ });
    await pressKey(KEY.down);
    expect(card).toHaveFocus();
    server.use(
      http.get(api + '/home-rows', () => new HttpResponse(null, { status: 503 })),
      http.get(api + '/on-now', () => new HttpResponse(null, { status: 503 })),
    );
    /** The rows are read again, and with them the access: once, as the list of the rows fails. */
    const rowsFail = async (reads: number) => {
      await act(() => queryClient.invalidateQueries({ queryKey: ['tv', 'home'] }));
      await waitFor(() => expect(caps).toHaveLength(reads));
      await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tv'] })).toBe(0));
    };
    await rowsFail(2);
    expect(card).toBeInTheDocument();
    expect(card).toHaveFocus();
    access.state = 'disabled';
    await rowsFail(3);
    await waitFor(() => expect(rowTitles()).toEqual(['Row first', 'Row last']));
    expect(screen.queryByRole('button', { name: 'Live' })).toBeNull();
    await waitFor(() => expect(button('Home')).toHaveFocus());
    // Home opens again with the failure it kept, which asks nothing.
    fireEvent.click(button('Movies'));
    expect(screen.queryByTestId('tab-home')).toBeNull();
    fireEvent.click(button('Home'));
    await screen.findByTestId('row-first');
    await waitFor(() => expect(queryClient.isFetching({ queryKey: ['tv'] })).toBe(0));
    expect(caps).toHaveLength(3);
  });

  it('opens Explore all on the matching group without playing', async () => {
    open(tvCapabilities({ home_rows: true }), [
      tvRow('Music', { source: 'group', group: 'Charts' }),
    ]);
    const row = await screen.findByTestId('row-tv:Music');
    fireEvent.click(within(row).getByRole('button', { name: /Explore all/ }));
    expect(button('Tune Charts')).toBeInTheDocument();
    expect(screen.queryByText(/Watching/)).toBeNull();
  });
});
