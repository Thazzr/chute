import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '../api/generated/schema';
import type { Session } from '../api/session';
import { getPlatform, setPlatformForTests, type KeyValueStore } from '../platform';
import { BASE_URL, account, problem, problemResponse, systemInfo } from '../test/apiFixtures';
import {
  authProviders,
  branding,
  capability,
  catalogItem,
  catalogPage,
  deviceStart,
  devicePoll,
  library,
  profile,
  profileCollection,
  tokenPair,
} from '../test/flowFixtures';
import { I18nProvider } from '../i18n';
import { ProfileLaunchPrefs, type LaunchMode } from '../features/profiles/launchPrefs';
import { clearInstallationCache } from '../playback/session/startSession';
import { resetStillWatchingStreak } from '../playback/upnext/stillWatching';
import {
  episodeOf,
  itemDetail,
  rollup,
  seasonOf,
  serveDetail,
  serveUserActions,
} from '../test/detailFixtures';
import { FakeSocket } from '../test/fakeSocket';
import { homeCapabilities, homeSection, resumeEpisode, serveHome } from '../test/homeFixtures';
import { serveLibrary, titles } from '../test/libraryFixtures';
import { noTVEndpoint } from '../test/liveShellFixtures';
import { listed, serveLists } from '../test/listsFixtures';
import {
  notification,
  notificationCapabilities,
  NOTIFICATIONS,
} from '../test/notificationsFixtures';
import { REQUESTS, requestsStatus } from '../test/requestsFixtures';
import { fakeVideo, installFakeMedia } from '../test/fakeVideo';
import {
  allStopped,
  playableDecision,
  playbackPlan,
  servePlayback,
  terminalDecision,
  watchDetail,
  watchUserData,
  watchVersion,
} from '../test/playbackFixtures';
import { selectSection } from '../test/selectSection';
import { serveLearnedLimit, serveSettings } from '../test/settingsFixtures';
import { boxSetSummary, serveBoxSet } from '../test/boxSetFixtures';
import { episodeMatch, personMatch, serveSearch } from '../test/searchFixtures';
import { servePerson } from '../test/personFixtures';
import { restoreDelayPassed } from '../test/focusRestore';
import { pressYellowKey } from '../test/hold';
import { KEY, pressKey } from '../test/keys';
import { cardFocusKey, gridCardKey } from '../ui/media';
import { getCurrentFocusKey, setFocus } from './nav';
import { memoryStorage, newQueryClient, renderApp, testDevice } from '../test/renderFlow';
import { pickFromGroup } from '../test/topBar';
import { AppRoot } from './AppRoot';
import { FlowApp } from './FlowApp';
import { createQueryClient } from './queryClient';
import { ServerRegistry } from './servers';

const server = setupServer(
  http.get('*/api/v2/events/capabilities', () => new HttpResponse(null, { status: 404 })),
);
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(async () => {
  // In this order: the stop of a player that is still open finds no handler after the reset, and the
  // client sends it again half a second later, during another test.
  cleanup();
  await allStopped();
  server.resetHandlers();
});
afterAll(() => server.close());

const OTHER = 'https://other.example.test';

let storage: KeyValueStore;
let registry: ServerRegistry;
let clock: number;
beforeEach(() => {
  storage = memoryStorage();
  // A manual clock: each use of a server is later than the one before.
  clock = 1000;
  registry = new ServerRegistry(storage, () => (clock += 1000));
  clearInstallationCache();
});

/**
 * Saves a server (it becomes the current one) and signs in to it, with a profile when given. The
 * device setting is seeded so that a session with a profile reopens it (Automatic) and no
 * "Open automatically?" question comes up; the launch tests below seed their own.
 */
function signedIn(origin = BASE_URL, profileId?: string): Session {
  registry.add(origin);
  const prefs = new ProfileLaunchPrefs(storage);
  if (profileId) {
    prefs.setMode(origin, 'automatic');
    prefs.recordPick(origin, { id: profileId, has_pin: false });
  } else {
    prefs.markOffered(origin);
  }
  const session = registry.session(origin);
  session.set({
    accessToken: origin === BASE_URL ? 'a' : 'token-other',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    ...(profileId ? { profileId } : {}),
  });
  return session;
}

function flow(launchServer = '', now?: () => number, title?: string) {
  return renderApp(
    <FlowApp
      launch={{ probe: false, transport: null, server: launchServer, title }}
      registry={registry}
      device={testDevice}
      storage={storage}
      now={now}
    />,
  );
}

/** The list row of a server, the button that opens it. */
const serverRow = (origin: string) =>
  document.querySelector<HTMLElement>(`[data-focus-key="server-${origin}"]`)!;

/** A single saved server without a session: the app opens on its sign-in screen. */
async function openSignIn(origin = BASE_URL) {
  registry.add(origin);
  const view = flow();
  await screen.findByTestId('signin-screen');
  return view;
}

/** What one server answers; the Home and logout calls are recorded with the token they carried. */
interface Seen {
  catalog: (string | null)[];
  logout: (string | null)[];
}

function serveData(
  origin = BASE_URL,
  items = [profile({ id: 'p1' })],
  options: { name?: string; password?: boolean } = {},
): Seen {
  const seen: Seen = { catalog: [], logout: [] };
  server.use(
    noTVEndpoint(origin),
    http.get(`${origin}/api/v2/profiles`, () => HttpResponse.json(profileCollection(items))),
    http.get(`${origin}/api/v2/user/libraries`, () => HttpResponse.json({ items: [library()] })),
    http.get(`${origin}/api/v2/home/capabilities`, () => HttpResponse.json(homeCapabilities())),
    http.get(`${origin}/api/v2/home/sections`, ({ request }) => {
      seen.catalog.push(request.headers.get('Authorization'));
      return HttpResponse.json({
        sections: [
          homeSection('recent', 0, {
            items: [catalogItem({ title: `Title of ${origin}` })],
            total_count: 1,
          }),
        ],
      });
    }),
    http.get(`${origin}/api/v2/auth/device/capability`, () =>
      HttpResponse.json({ ...capability, state: 'disabled' }),
    ),
    http.get(`${origin}/api/v2/auth/providers`, () =>
      HttpResponse.json(authProviders([], options.password ?? false)),
    ),
    http.get(`${origin}/api/v2/theme/branding`, () =>
      HttpResponse.json(
        branding(options.name ? { server_name: options.name } : { server_name: 'Test Server' }),
      ),
    ),
    http.post(`${origin}/api/v2/auth/logout`, ({ request }) => {
      seen.logout.push(request.headers.get('Authorization'));
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return seen;
}

describe('live catalog artwork', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function show(state: 'hidden' | 'visible') {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
    fireEvent(document, new Event('visibilitychange', { bubbles: true }));
  }

  function events(channels = ['catalog'], allowed = true) {
    const probes: Headers[] = [];
    const tickets: Headers[] = [];
    server.use(
      // The shell also probes optional features that these servers don't offer.
      http.get(
        /\/api\/v2\/(playback|shuffles|tv|sections|settings|recommendations|calendar)\b/,
        () => new HttpResponse(null, { status: 404 }),
      ),
      http.get('*/api/v2/events/capabilities', ({ request }) => {
        probes.push(request.headers);
        return HttpResponse.json({
          revision: 'r1',
          state: allowed ? 'available' : 'disabled',
          allowed,
          schema_version: 1,
          subscribe_frame: true,
          declared_channels: true,
          subscribe_grace_period_seconds: 5,
          max_requested_channels: 32,
          channels,
        } satisfies components['schemas']['EventsCapabilities']);
      }),
      http.post('*/api/v2/events/ws-ticket', ({ request }) => {
        tickets.push(request.headers);
        return HttpResponse.json({
          ticket: `one-use-${tickets.length}`,
          protocol: 'silo.events.v2',
          expires_in: 30,
          max_connection_seconds: 300,
        } satisfies components['schemas']['EventsSocketTicket']);
      }),
    );
    return { probes, tickets };
  }

  async function connect(count = 1, beforeAck?: ReturnType<typeof metadata>) {
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(count));
    const socket = FakeSocket.last();
    act(() => {
      socket.open();
      socket.receive({ type: 'hello', available_channels: ['catalog'] });
      if (beforeAck) socket.receive(beforeAck);
      socket.receive({ type: 'subscribed', channels: ['catalog'] });
    });
    return socket;
  }

  it('reads the unread count and the requests once for all that the notifications channel tells at a stroke', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    signedIn(BASE_URL, 'p1');
    events(['catalog', 'notifications']);
    const reads = { count: 0, requests: 0 };
    server.use(
      http.get(`${NOTIFICATIONS}/capabilities`, () =>
        HttpResponse.json(notificationCapabilities()),
      ),
      http.get(`${NOTIFICATIONS}/unread-count`, () =>
        HttpResponse.json({ count: (reads.count += 1) }),
      ),
      http.get(`${REQUESTS}/status`, () => {
        reads.requests += 1;
        return HttpResponse.json(requestsStatus());
      }),
    );
    flow();
    await screen.findByTestId('home');
    await waitFor(() => expect(reads).toEqual({ count: 1, requests: 1 }));
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const socket = FakeSocket.last();
    const channel = 'notifications';
    const told = async (...frames: object[]) => {
      vi.useFakeTimers();
      act(() => frames.forEach((frame) => socket.receive({ channel, ...frame })));
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      vi.useRealTimers();
    };
    socket.open();
    socket.receive({ type: 'subscribed', channels: ['catalog', channel] });

    const created = (type: string) => ({
      type: 'event',
      event: 'notification.created',
      data: notification({ type }),
    });
    await told({ type: 'snapshot', data: [notification({ type: 'request.fulfilled' })] });
    await waitFor(() => expect(reads).toEqual({ count: 2, requests: 2 }));
    const read = { type: 'event', event: 'notification.read', data: { all: true } };
    await told(read);
    await waitFor(() => expect(reads).toEqual({ count: 3, requests: 2 }));
    await told(created('episode.available'));
    await waitFor(() => expect(reads).toEqual({ count: 4, requests: 2 }));
    await told(
      created('request.fulfilled'),
      created('request.declined'),
      read,
      created('episode.available'),
    );
    await waitFor(() => expect(reads).toEqual({ count: 5, requests: 3 }));
    await told({ type: 'event', event: 'something.else' });
    expect(reads).toEqual({ count: 5, requests: 3 });

    // What one profile was told has nothing read again for the next, however fast that one opens.
    vi.useFakeTimers();
    act(() => socket.receive({ channel, ...created('request.fulfilled') }));
    const soon = <T,>(look: () => T) => vi.waitFor(() => act(look), { interval: 1 });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await soon(() => screen.getByRole('menuitem', { name: 'Switch profile' })));
    fireEvent.click(await soon(() => screen.getByRole('button', { name: /Sam/ })));
    await soon(() => expect(reads).toEqual({ count: 6, requests: 4 }));
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    vi.useRealTimers();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(reads).toEqual({ count: 6, requests: 4 });
  });

  it('shows what arrived while the app was away, also when it was left during a read of the notifications', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    // This server does not tell of notifications: only the return has them read again.
    events();
    const titled = (id: string, title: string) =>
      notification({ id, type: 'issue.reply', reason_flags: { title } });
    let inbox = [titled('n1', 'Moss')];
    let hold = false;
    const held: (() => void)[] = [];
    const answer = async (body: object) => {
      if (hold) await new Promise<void>((resolve) => held.push(resolve));
      return HttpResponse.json(body);
    };
    server.use(
      http.get(`${NOTIFICATIONS}/capabilities`, () =>
        HttpResponse.json(notificationCapabilities()),
      ),
      http.get(`${NOTIFICATIONS}/unread-count`, () => answer({ count: inbox.length })),
      http.get(NOTIFICATIONS, () =>
        answer({ items: inbox, page: { has_more: false }, read_cutoff: 'c' }),
      ),
    );
    flow();
    await pickFromGroup('Discover', 'Notifications, 1 unread');
    await screen.findByRole('button', { name: /Moss/ });
    show('hidden');
    hold = true;
    show('visible');
    await waitFor(() => expect(held).toHaveLength(2));

    show('hidden');
    inbox = [titled('n2', 'Fern'), ...inbox];
    hold = false;
    show('visible');
    held.forEach((release) => release());
    expect(await screen.findByRole('button', { name: /Fern/ })).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Unread (2)' })).toBeInTheDocument();
  });

  it('renews a lost connection and closes it when the profile, server or session ends', async () => {
    serveData(OTHER, [profile({ id: 'p2' })]);
    const other = signedIn(OTHER, 'p2');
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    signedIn();
    const { probes, tickets } = events();
    flow();
    await screen.findByTestId('server-list');
    fireEvent.click(serverRow(BASE_URL));
    const alex = await screen.findByRole('button', { name: /Alex/ });
    expect(probes).toHaveLength(0);
    fireEvent.click(alex);
    await screen.findByTestId('home');
    const first = await connect();
    expect(probes[0]?.get('Authorization')).toBe('Bearer a');
    expect(tickets[0]?.get('X-Profile-Id')).toBe('p1');
    expect(tickets[0]?.get('Authorization')).toBe('Bearer a');
    expect(first.url).toBe('wss://silo.example.test/api/v2/events/ws?channels=catalog');
    expect(first.protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-1']);
    vi.useFakeTimers();
    first.drop();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    vi.useRealTimers();
    const again = await connect(2);
    expect(again.protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-2']);
    expect(tickets[1]?.get('X-Profile-Id')).toBe('p1');
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    await screen.findByTestId('profile-list');
    expect(again.closeCalls).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
    const sam = await connect(3);
    expect(tickets[2]?.get('X-Profile-Id')).toBe('p2');
    fireEvent.click(await screen.findByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
    await screen.findByTestId('server-list');
    fireEvent.click(serverRow(OTHER));
    const next = await connect(4);
    expect(sam.closeCalls).toBe(1);
    expect(next.url).toBe('wss://other.example.test/api/v2/events/ws?channels=catalog');
    expect(tickets[3]?.get('Authorization')).toBe('Bearer token-other');
    const signedInProbes = probes.length;
    act(() => other.signOut());
    await screen.findByTestId('signin-screen');
    expect(next.closeCalls).toBe(1);
    expect(probes).toHaveLength(signedInProbes);
    expect(tickets).toHaveLength(4);
  });

  const advance = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  it.each(['immediate', 'retried'])('renews on 4003 with a fresh ticket (%s)', async (renewal) => {
    const { catalog } = serveData();
    signedIn(BASE_URL, 'p1');
    events();
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    const first = await connect();
    const before = catalog.length;
    const retry = renewal === 'retried';
    if (retry) {
      const unavailable = () => new HttpResponse(null, { status: 503 });
      server.use(http.post(`${BASE_URL}/api/v2/events/ws-ticket`, unavailable, { once: true }));
    }
    vi.useFakeTimers();
    first.drop(4003);
    await advance(100);
    expect(FakeSocket.instances).toHaveLength(retry ? 1 : 2);
    if (retry) await advance(5000);
    const next = await connect(2);
    expect(next.protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-2']);
    await advance(12_000);
    expect(catalog).toHaveLength(before + (retry ? 1 : 0));
  });

  it('reads once after an access change, not again when the connection is back', async () => {
    const { catalog } = serveData();
    signedIn(BASE_URL, 'p1');
    events();
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    const first = await connect();
    const before = catalog.length;
    vi.useFakeTimers();
    first.drop(4001);
    await advance(100);
    await connect(2);
    await advance(12_000);
    expect(catalog).toHaveLength(before + 1);
  });

  it('catches up missed poster edits on reconnect and resume without another event', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const film = catalogItem({ poster_url: '/img/original.webp' });
    serveHome(server, { sections: [homeSection('recent', 1, { items: [film] })] });
    flow();
    const card = await screen.findByRole('button', { name: /First Title/ });
    await pressKey(KEY.down);
    const poster = () => card.querySelector('img')?.src;
    await waitFor(() => expect(card).toHaveFocus());
    expect(poster()).toBe(`${BASE_URL}/img/original.webp`);
    const first = await connect();
    vi.useFakeTimers();
    first.drop();
    film.poster_url = '/img/offline.webp';
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    vi.useRealTimers();
    const again = await connect(2);
    await waitFor(() => expect(poster()).toBe(`${BASE_URL}/img/offline.webp`));
    expect(card).toHaveFocus();

    show('hidden');
    expect(again.closeCalls).toBe(1);
    film.poster_url = '/img/away.webp';
    show('visible');
    const resumed = await connect(3);
    expect(resumed.protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-3']);
    await waitFor(() => expect(poster()).toBe(`${BASE_URL}/img/away.webp`));
    expect(card).toHaveFocus();
  });

  it('waits for a profile choice even when device approval supplies a profile proof', async () => {
    serveData(BASE_URL, [profile({ id: 'p1', has_pin: true }), profile({ id: 'p2', name: 'Sam' })]);
    const { probes, tickets } = events();
    const approval = devicePoll({
      status: 'approved',
      tokens: tokenPair,
      profile_id: 'p1',
      profile_token: 'pvt_1',
    });
    server.use(
      http.get(`${BASE_URL}/api/v2/auth/device/capability`, () => HttpResponse.json(capability)),
      http.post(`${BASE_URL}/api/v2/auth/device/start`, () =>
        HttpResponse.json(deviceStart({ interval: 1 }), { status: 201 }),
      ),
      http.post(`${BASE_URL}/api/v2/auth/device/poll`, () => HttpResponse.json(approval)),
    );
    await openSignIn();
    const sam = await screen.findByRole('button', { name: /Sam/ });
    expect(probes).toHaveLength(0);
    expect(tickets).toHaveLength(0);
    fireEvent.click(sam);
    await connect();
    expect(tickets[0]?.get('X-Profile-Id')).toBe('p2');
    expect(tickets[0]?.has('X-Profile-Token')).toBe(false);
  });

  it.each(['access_changed', '4001', 'both'])('withdraws access at once on %s', async (signal) => {
    serveData();
    signedIn(BASE_URL, 'p1');
    const { tickets } = events();
    serveLibrary(server);
    flow();
    fireEvent.click(await screen.findByRole('button', { name: 'Movies' }));
    await screen.findByTestId('row-lib-1/lib-1-rec');
    const first = await connect();
    const withdrawn = vi.fn(() => HttpResponse.json({ items: [] }));
    server.use(http.get(`${BASE_URL}/api/v2/user/libraries`, withdrawn));
    vi.useFakeTimers();
    if (signal !== '4001') {
      first.deferClose = true;
      first.receive({ type: 'access_changed' });
    }
    if (signal !== 'access_changed') first.drop(4001);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(withdrawn).toHaveBeenCalledTimes(1);
    expect(tickets).toHaveLength(2);
    const fresh = await connect(2);
    expect(fresh.protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-2']);
    if (signal === 'access_changed') first.drop(4001);
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByTestId('library-none')).toBeInTheDocument();
    expect(withdrawn).toHaveBeenCalledTimes(1);
    expect(tickets).toHaveLength(2);
    expect(fresh.closeCalls).toBe(0);
  });

  it.each([404, 500])('handles a %i on the open title after access changes', async (status) => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const film = itemDetail({ poster_url: '/img/movie.webp' });
    let reply: typeof film | 'gone' | 'fail' = film;
    const calls = serveDetail(server, { item: () => reply });
    flow('', undefined, film.content_id);
    expect(await screen.findByTestId('detail-title')).toHaveTextContent(film.title);
    const poster = () => screen.queryByTestId('detail-poster')?.querySelector('img')?.src;
    expect(poster()).toBe(`${BASE_URL}/img/movie.webp`);
    const socket = await connect();
    const before = calls.items.length;
    reply = status === 404 ? 'gone' : 'fail';
    vi.useFakeTimers();
    socket.receive({ type: 'access_changed' });
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(calls.items.length).toBeGreaterThan(before);
    if (status === 404) {
      expect(screen.queryByTestId('detail-title')).toBeNull();
      expect(screen.queryByTestId('detail-poster')).toBeNull();
      expect(screen.getByTestId('detail-gone')).toBeInTheDocument();
    } else {
      expect(screen.getByTestId('detail-title')).toHaveTextContent(film.title);
      expect(poster()).toBe(`${BASE_URL}/img/movie.webp`);
    }
  });

  it('respects a refused ticket’s Retry-After across hide and resume', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    const { tickets } = events();
    flow();
    await screen.findByTestId('home');
    const first = await connect();
    const refuse = vi.fn(() => problemResponse('rate_limited', 429, { 'Retry-After': '10' }));
    server.use(http.post(`${BASE_URL}/api/v2/events/ws-ticket`, refuse, { once: true }));
    vi.useFakeTimers();
    first.drop(4003);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(refuse).toHaveBeenCalledOnce();
    show('hidden');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    show('visible');
    await act(async () => vi.advanceTimersByTimeAsync(5999));
    expect(tickets).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(tickets).toHaveLength(2);
    expect((await connect(2)).protocols).toEqual(['silo.events.v2', 'silo.ticket.one-use-2']);
  });

  it('rejects a socket that negotiated the ticket instead of the events protocol', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    flow();
    await screen.findByTestId('home');
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const socket = FakeSocket.last();
    socket.open('silo.ticket.one-use-1');
    expect(socket.closeCalls).toBe(1);
  });

  it.each([
    { channels: ['catalog'], allowed: false },
    { channels: ['user_state'], allowed: true },
  ])('keeps Home usable ($channels, allowed: $allowed)', async ({ channels, allowed }) => {
    serveData();
    signedIn(BASE_URL, 'p1');
    const { probes, tickets } = events(channels, allowed);
    flow();
    const card = await screen.findByRole('button', { name: /Title of/ });
    await pressKey(KEY.down);
    await waitFor(() => expect(card).toHaveFocus());
    expect(probes).toHaveLength(1);
    expect(tickets).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(0);
  });

  function metadata(content_id: string, event_id: string, library_id?: string) {
    return {
      type: 'event',
      channel: 'catalog',
      event: 'catalog.item.changed',
      event_id,
      timestamp: new Date().toISOString(),
      data: { change: 'metadata_updated', content_id, library_id },
    };
  }

  it.each([
    { page: 'Home', interval: 10_000, slow: 900 },
    { page: 'Details', interval: 2000, slow: 3000 },
  ])('paces $page reads through the last edit', async ({ page, interval, slow }) => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const home = page === 'Home';
    const film = catalogItem({ poster_url: '/img/original.webp' });
    const sections = [homeSection('recent', 1, { items: [film] })];
    serveHome(server, { sections });
    serveDetail(server, { item: () => itemDetail(film) });
    flow('', undefined, home ? undefined : film.content_id);
    const slot = home
      ? await screen.findByRole('button', { name: /First Title/ })
      : await screen.findByTestId('detail-poster');
    const poster = () => slot.querySelector('img')?.src;
    expect(poster()).toBe(`${BASE_URL}/img/original.webp`);
    const socket = await connect();
    vi.useFakeTimers();
    const start = Date.now();
    const reads: number[] = [];
    const path = home ? 'home/sections' : `catalog/items/${film.content_id}`;
    server.use(
      http.get(`${BASE_URL}/api/v2/${path}`, async () => {
        reads.push(Date.now() - start);
        // A running read cannot include edits made after the server took its snapshot.
        const snapshot = HttpResponse.json(home ? { sections } : itemDetail(film));
        await new Promise((resolve) => setTimeout(resolve, reads.length === 2 ? slow : 900));
        return snapshot;
      }),
    );
    function edit(version: number) {
      film.poster_url = `/img/${version}.webp`;
      socket.receive(metadata(film.content_id, `edit-${version}`));
    }
    socket.receive(metadata('absent', 'off-screen'));
    for (let time = 0; time < interval; time += 500) {
      edit(time);
      await advance(500);
    }
    expect.soft(reads[0]).toBeLessThan(100);
    expect.soft(poster()).toBe(`${BASE_URL}/img/0.webp`);
    // The final edit lands during the second read, even when it outlasts the next sweep.
    await advance(500);
    edit(interval + 500);
    await advance(slow);
    expect.soft(poster()).toBe(`${BASE_URL}/img/${interval - 500}.webp`);
    await advance(interval * 2);
    expect(poster()).toBe(`${BASE_URL}/img/${interval + 500}.webp`);
    expect(reads).toHaveLength(3);
    // Sweep deadlines run from the first edit; the slow response runs from the server's read.
    expect(reads[1]).toBeGreaterThanOrEqual(interval);
    expect(reads[2]).toBeGreaterThanOrEqual(Math.max(interval * 2, reads[1]! + slow));
  });

  it('updates an episode card when only its series poster changes', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const episode = episodeMatch({ series_poster_url: '/img/series.webp?v=1' });
    serveHome(server, { sections: [homeSection('recent', 1, { items: [episode] })] });
    flow();
    const card = await screen.findByRole('button', { name: /Sagas of Old/ });
    const poster = () => card.querySelector('img')?.src;
    expect(poster()).toBe(`${BASE_URL}/img/series.webp?v=1`);
    const socket = await connect();
    episode.series_poster_url = '/img/series.webp?v=2';
    socket.receive(metadata(episode.series_id!, 'series-edit'));
    await waitFor(() => expect(poster()).toBe(`${BASE_URL}/img/series.webp?v=2`));
  });

  it('keeps the card of an episode whose file has arrived until the season lists it', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const of = (n: number) => episodeOf(1, n, { content_id: `e${n}`, air_date: '2008-01-20' });
    const season = { type: 'season', series_id: 's1', season_number: 1 } as const;
    serveDetail(server, { item: (id) => itemDetail({ content_id: id, ...season }) });
    let gaps = [of(2)];
    const listed = vi.fn(() => HttpResponse.json({ items: [of(1)] }) as Response);
    server.use(
      http.get(`${BASE_URL}/api/v2/capabilities/unavailable-episodes`, () =>
        HttpResponse.json({ allowed: true, revision: 'r1', state: 'available' }),
      ),
      http.get(`${BASE_URL}/api/v2/catalog/items/season-1/unavailable-episodes`, () =>
        HttpResponse.json({ items: gaps }),
      ),
      http.get(`${BASE_URL}/api/v2/catalog/items/season-1/request-state`, () =>
        problemResponse('not_found', 404),
      ),
      http.get(`${BASE_URL}/api/v2/catalog/series/s1/seasons/1/episodes`, async () => {
        const answer = listed();
        await new Promise((resolve) => setTimeout(resolve, 500));
        return answer;
      }),
    );
    flow('', undefined, 'season-1');
    await screen.findByTestId('episode-grid');
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    const card = document.activeElement;
    expect(card).toHaveClass('card-gap');
    const socket = await connect();
    vi.useFakeTimers();

    // The event of an episode renews only the lists it was in. The season's own fails at first.
    gaps = [];
    listed.mockImplementationOnce(() => problemResponse('not_found', 404));
    socket.receive(metadata('e2', 'arrived'));
    await advance(1000);
    expect(listed).toHaveBeenCalledTimes(2);
    expect(card).toHaveFocus();

    listed.mockImplementation(() => HttpResponse.json({ items: [of(1), of(2)] }));
    socket.receive(metadata('e2', 'edited'));
    await advance(1400);
    expect(listed).toHaveBeenCalledTimes(3);
    expect(card).toHaveFocus();
    await advance(400);
    expect(getCurrentFocusKey()).toBe(gridCardKey('episodes:season-1', 'e2'));
    expect(document.activeElement).toHaveClass('card-episode');
  });

  it.each(['Home', 'Browse', 'Search', 'Details'])('refreshes %s art in place', async (page) => {
    serveData();
    signedIn(BASE_URL, 'p1');
    events();
    const film = catalogItem({ poster_url: '/img/title.webp?v=1', logo_url: '/img/logo.webp?v=1' });
    const details = serveDetail(server, { item: () => itemDetail(film) });
    const home = serveHome(server, { sections: [homeSection('recent', 1, { items: [film] })] });
    const library = serveLibrary(server, {
      browse: () => catalogPage([...titles('Film', 18), film, ...titles('More', 12)]),
    });
    const search = page === 'Search' ? serveSearch(server, { titles: () => [film] }) : null;
    flow('', undefined, page === 'Details' ? film.content_id : undefined);
    if (page === 'Browse') {
      fireEvent.click(await screen.findByRole('button', { name: 'Movies' }));
      await screen.findByRole('tab', { name: 'Library' });
      await act(async () => void (await setFocus('lib-view:browse')));
      await pressKey(KEY.enter);
      await screen.findAllByText('Film 1');
      for (let i = 0; i < 4; i++) await pressKey(KEY.down);
    } else if (page === 'Search') {
      fireEvent.click(await screen.findByRole('button', { name: 'Search' }));
      fireEvent.click(await screen.findByTestId('osk-f'));
      await screen.findByRole('button', { name: /First Title/ });
      await act(async () => void (await setFocus(gridCardKey('search', film.content_id))));
    } else if (page === 'Home') {
      await screen.findByRole('button', { name: /First Title/ });
      await pressKey(KEY.down);
    }
    const detail = page === 'Details';
    const slot = detail
      ? await screen.findByTestId('detail-poster')
      : await screen.findByRole('button', { name: /First Title/ });
    const focused = detail ? screen.getByTestId('detail-primary') : slot;
    await waitFor(() => expect(focused).toHaveFocus());
    const poster = () => slot.querySelector('img')?.src;
    const logo = () => screen.getByTestId('hero-logo').getAttribute('src');
    expect(poster()).toBe(`${BASE_URL}/img/title.webp?v=1`);
    if (page === 'Home') {
      await waitFor(() => expect(logo()).toBe(`${BASE_URL}/img/logo.webp?v=1`));
    }
    const offset = () => screen.queryByTestId('grid-track')?.style.transform;
    const scroll = offset();
    if (page === 'Browse') expect(scroll).toMatch(/translateY\(-[1-9]/);
    const reads = () =>
      home.lists.length +
      home.rows.length +
      home.capabilities +
      library.browse.length +
      library.filters.length +
      (search?.titles.length ?? 0) +
      details.items.length +
      details.similar.length;
    const before = reads();
    const frame = metadata(film.content_id, 'first', page === 'Browse' ? 'lib-1' : undefined);
    const socket = await connect(1, { ...frame, event_id: 'before-ack' });
    vi.useFakeTimers();
    socket.receive('not json');
    socket.receive({ ...frame, event_id: 'wrong-channel', channel: 'user_state' });
    socket.receive({ ...frame, event_id: 'unrelated', event: 'library.changed' });
    socket.receive({ ...frame, event_id: 'other', data: { ...frame.data, content_id: 'absent' } });
    if (page === 'Browse') {
      socket.receive({
        ...frame,
        event_id: 'other-library',
        data: { ...frame.data, library_id: 'lib-2' },
      });
    }
    socket.receive({
      ...frame,
      event_id: 'files',
      data: { ...frame.data, change: 'files_changed' },
    });
    await advance(10_000);
    expect(reads()).toBe(before);
    // Let the first read see its own version. The next twelve edits need one more read together.
    film.poster_url = '/img/first.webp';
    socket.receive(frame);
    await advance(1000);
    expect(poster()).toBe(`${BASE_URL}/img/first.webp`);
    expect(reads()).toBe(before + 1);
    film.poster_url = '/img/title.webp?v=2';
    film.logo_url = '/img/logo.webp?v=2';
    for (let i = 0; i < 12; i++) {
      socket.receive({ ...frame, event_id: `edit-${i}` });
    }
    await advance(12_000);
    vi.useRealTimers();
    await waitFor(() => expect(poster()).toBe(`${BASE_URL}/img/title.webp?v=2`));
    if (page === 'Home') {
      await waitFor(() => expect(logo()).toBe(`${BASE_URL}/img/logo.webp?v=2`));
    }
    expect(reads()).toBe(before + 2);
    expect(focused).toHaveFocus();
    if (page === 'Browse') expect(offset()).toBe(scroll);
  });
});

describe('FlowApp', () => {
  it('runs server, sign-in, profile and library in order and saves the server', async () => {
    let polls = 0;
    // Handlers added later win, so the generic data comes first.
    serveData();
    server.use(
      http.get(`${BASE_URL}/api/v2/system/info`, () => HttpResponse.json(systemInfo)),
      http.get(`${BASE_URL}/api/v2/auth/device/capability`, () => HttpResponse.json(capability)),
      http.post(`${BASE_URL}/api/v2/auth/device/start`, () =>
        HttpResponse.json(deviceStart({ interval: 1 }), { status: 201 }),
      ),
      http.post(`${BASE_URL}/api/v2/auth/device/poll`, () => {
        polls += 1;
        return HttpResponse.json(
          polls < 2
            ? devicePoll({ poll_after: 1 })
            : devicePoll({ status: 'approved', tokens: tokenPair }),
        );
      }),
    );
    flow(BASE_URL);

    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(await screen.findByTestId('user-code')).toHaveTextContent('4821 7730');
    expect(registry.get(BASE_URL)).not.toBeNull();
    // Approved on the second poll; the single profile is selected without a question.
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(registry.session(BASE_URL).get()).toMatchObject({
      accessToken: 'access-token-1',
      profileId: 'p1',
    });
    expect(polls).toBe(2);
  });

  it('"Switch profile" in the avatar menu shows the profile list even for a single profile', async () => {
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(session.get()?.profileId).toBeUndefined();
    // Choosing it again returns to the shell, on Home.
    fireEvent.click(screen.getByRole('button', { name: /Alex/ }));
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('Back on the profile list (the root) asks to exit; Sign out ends the session and returns to sign-in', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    const session = signedIn();
    flow();
    await screen.findByTestId('profile-list');
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('profile-list')).toBeInTheDocument();
    expect(session.get()).not.toBeNull();
    fireEvent.keyDown(window, { keyCode: 461 });
    await waitFor(() => expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(
      within(await screen.findByTestId('signout-dialog')).getByRole('button', { name: 'Sign out' }),
    );
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
    expect(session.get()).toBeNull();
  });

  it('loads the profile list with as many tiles as that server showed last, three at first', async () => {
    const household = ['p1', 'p2', 'p3', 'p4'].map((id) =>
      profile({ id, is_primary: id === 'p1' }),
    );
    /** Starts the app on a server; the tiles drawn while its profiles load, then once they are there. */
    const start = async (origin: string, items: typeof household) => {
      serveData(origin, items);
      signedIn(origin);
      const view = flow();
      // With a second server saved, the app asks which one first.
      if (registry.list().length > 1) fireEvent.click(serverRow(origin));
      const cue = await screen.findByRole('status', { name: 'Loading profiles …' });
      const loading = cue.children.length;
      const loaded = (await screen.findByTestId('profile-list')).children.length;
      view.unmount();
      return { loading, loaded };
    };
    const three = household.slice(0, 3);
    expect(await start(BASE_URL, three)).toEqual({ loading: 3, loaded: 4 });
    // A profile was added since: this start still draws the old number, the next one the new.
    expect(await start(BASE_URL, household)).toEqual({ loading: 4, loaded: 5 });
    expect(await start(BASE_URL, household)).toEqual({ loading: 5, loaded: 5 });
    expect(await start(OTHER, three)).toEqual({ loading: 3, loaded: 4 });
  });

  it('returns to sign-in when the session ends elsewhere (refused refresh, sign out)', async () => {
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    act(() => session.signOut());
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
  });

  it('"Sign out" in the avatar menu returns to the sign-in of that server', async () => {
    const seen = serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    fireEvent.click(
      within(await screen.findByTestId('signout-dialog')).getByRole('button', { name: 'Sign out' }),
    );
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
    expect(session.get()).toBeNull();
    expect(seen.logout).toEqual(['Bearer a']);
    // The server stays in the list.
    expect(registry.get(BASE_URL)).not.toBeNull();
  });

  it('keeps the session when the user connects to the same server again', async () => {
    server.use(http.get(`${BASE_URL}/api/v2/system/info`, () => HttpResponse.json(systemInfo)));
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow(BASE_URL);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(session.get()).not.toBeNull();
    expect(registry.list()).toHaveLength(1);
  });

  it('does not save the server when its check fails', async () => {
    server.use(http.get(`${BASE_URL}/api/v2/system/info`, () => HttpResponse.error()));
    flow(BASE_URL);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(await screen.findByTestId('server-error')).toBeInTheDocument();
    expect(registry.list()).toEqual([]);
  });

  it('sends the selected profile id on the Home request', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    const ids: (string | null)[] = [];
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, ({ request }) => {
        ids.push(request.headers.get('X-Profile-Id'));
        return HttpResponse.json({
          sections: [
            homeSection('recent', 0, {
              items: [catalogItem({ title: 'First Title' })],
              total_count: 1,
            }),
          ],
        });
      }),
    );
    signedIn();
    flow();
    fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
    await screen.findByRole('button', { name: /First Title/ });
    expect(ids).toEqual(['p2']);
    // Another profile after switching: the new request carries the new id, not a cached one.
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
    await screen.findByRole('button', { name: /First Title/ });
    expect(ids).toEqual(['p2', 'p1']);
  });

  it('returns to the profile list when Home is refused for a PIN proof, and the PIN opens Home with the new proof', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam', has_pin: true })]);
    const proofs = ['proof-old', 'proof-new'];
    const homeProofs: (string | null)[] = [];
    server.use(
      http.post(`${BASE_URL}/api/v2/profiles/p2/verify-pin`, () =>
        HttpResponse.json({ valid: true, expires_at: null, profile_token: proofs.shift() }),
      ),
      http.get(`${BASE_URL}/api/v2/home/sections`, ({ request }) => {
        const proof = request.headers.get('X-Profile-Token');
        homeProofs.push(proof);
        if (proof !== 'proof-new') {
          return problemResponse('profile_verification_required', 403);
        }
        return HttpResponse.json({
          sections: [
            homeSection('recent', 0, {
              items: [catalogItem({ title: 'After The PIN' })],
              total_count: 1,
            }),
          ],
        });
      }),
    );
    const session = signedIn();
    flow();
    const enterPin = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
      await screen.findByTestId('pin-entry');
      for (const d of '1234') fireEvent.keyDown(window, { key: d, keyCode: 48 + Number(d) });
    };
    await enterPin();

    // The refusal ends the open profile: the list is back, nothing of the profile is kept.
    await screen.findByTestId('profile-list');
    await waitFor(() => expect(session.get()?.profileId).toBeUndefined());
    expect(session.get()?.profileToken).toBeUndefined();
    // The old proof was sent once; a request the shell made while the profile was clearing has none.
    expect(homeProofs.filter(Boolean)).toEqual(['proof-old']);

    await enterPin();
    expect(await screen.findByRole('button', { name: /After The PIN/ })).toBeInTheDocument();
    expect(homeProofs.at(-1)).toBe('proof-new');
    expect(session.get()).toMatchObject({ profileId: 'p2', profileToken: 'proof-new' });
  });

  it('Back on the server screen (the root) opens the exit popup; Cancel closes it', async () => {
    flow(BASE_URL);
    await screen.findByTestId('server-screen');
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByRole('dialog')).toHaveTextContent('Exit the app?');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.queryByTestId('exit-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('server-screen')).toBeInTheDocument();
  });

  it('Back from the sign-in after a sign-out leads to the server list, then asks to exit', async () => {
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    act(() => session.signOut());
    await screen.findByTestId('signin-unavailable');
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('server-list')).toBeInTheDocument();
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
  });

  it('opens the detail page and then the player over the shell, and Back returns step by step to the title', async () => {
    const items = [
      catalogItem({ content_id: 'm1', title: 'First Title' }),
      catalogItem({ content_id: 'm2', title: 'Second Title' }),
      catalogItem({ content_id: 'm3', title: 'Third Title' }),
    ];
    serveData();
    // One title per row, so Down walks the titles.
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: items.map((item, i) =>
            homeSection(`r${i + 1}`, 0, { items: [item], total_count: 1 }),
          ),
        }),
      ),
    );
    const calls = servePlayback(server);
    serveDetail(server, {
      item: (id) => itemDetail({ content_id: id, title: `Detail of ${id}`, versions: [] }),
    });
    signedIn(BASE_URL, 'p1');
    flow();
    // The shell opens on the Home tab; Down enters the list.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await screen.findByTestId('row-r3');
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: /Third Title/ })).toHaveFocus();
    // OK opens the title's page; Play on it opens the player.
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Detail of m3');
    expect(screen.queryByTestId('home')).not.toBeInTheDocument();
    expect(calls.start).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('player')).toBeInTheDocument();
    await waitFor(() => expect(calls.start).toHaveLength(1));
    // The viewer chose on the detail page: the player does not ask again.
    expect(calls.start[0]?.body.start_position).toBe(0);
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('detail-title')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('home')).toBeInTheDocument();
    // Back lands on the title that was played, not on the first one.
    await waitFor(() => expect(screen.getByRole('button', { name: /Third Title/ })).toHaveFocus());
    await waitFor(() => expect(calls.stop).toHaveLength(1));
    // Back in the list goes to the tab bar, and Back on Home's tab asks to exit.
    fireEvent.keyDown(window, { keyCode: 461 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
  });

  it('keeps a notice of the detail page on screen when Back returns to Home', async () => {
    serveData();
    serveDetail(server, { item: (id) => itemDetail({ content_id: id, versions: [] }) });
    serveUserActions(server);
    signedIn(BASE_URL, 'p1');
    flow();
    const card = await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(card).toHaveFocus());
    await pressKey(KEY.enter);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Watched' }));
    const notice = await screen.findByTestId('notice');
    expect(notice).toHaveTextContent('Marked as watched');
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(await screen.findByTestId('home')).toBeInTheDocument();
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(screen.getByTestId('notice')).toBe(notice);
  });

  it('takes a notice away when the player opens, and does not bring it back when the player closes', async () => {
    serveData();
    servePlayback(server);
    serveDetail(server, { item: (id) => itemDetail({ content_id: id, versions: [] }) });
    serveUserActions(server);
    signedIn(BASE_URL, 'p1');
    flow();
    const card = await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(card).toHaveFocus());
    await pressKey(KEY.enter);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark Watched' }));
    expect(await screen.findByTestId('notice')).toHaveTextContent('Marked as watched');
    fireEvent.click(screen.getByTestId('detail-primary'));
    // At once, before the player has loaded anything.
    expect(screen.getByTestId('player-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('notice')).toBeNull();
    expect(await screen.findByTestId('player')).toBeInTheDocument();
    fireEvent.keyDown(window, { keyCode: KEY.back });
    expect(await screen.findByTestId('detail-title')).toBeInTheDocument();
    expect(screen.queryByTestId('notice')).toBeNull();
  });

  it('opens the page of a box set and of a person from the search, and Back lands on the card with the results as they were', async () => {
    serveData();
    serveSearch(server, {
      capabilities: { box_sets: true, people_media_scope: true },
      boxSets: () => [boxSetSummary({ id: 'bs-1', title: 'Great Saga Box Set' })],
      people: () => [personMatch({ id: 'pers-1', name: 'Sage Actor' })],
    });
    serveBoxSet(server);
    servePerson(server);
    signedIn(BASE_URL, 'p1');
    flow();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await pressKey(KEY.left);
    await pressKey(KEY.enter);
    await screen.findByTestId('search-keyboard');
    for (const char of 'sag') fireEvent.click(screen.getByTestId(`osk-${char}`));
    const boxSetCard = cardFocusKey('search-boxsets', 'bs-1');
    const personCard = cardFocusKey('search-people', 'pers-1');
    await screen.findByTestId('row-search-boxsets');
    await act(async () => void (await setFocus(boxSetCard)));
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('boxset-title')).toHaveTextContent('Great Saga Box Set');
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('row-search-boxsets');
    await waitFor(() => expect(getCurrentFocusKey()).toBe(boxSetCard));
    expect(screen.getByTestId('search-text')).toHaveTextContent('sag');
    // The person card opens its page the same way.
    await act(async () => void (await setFocus(personCard)));
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('person')).toBeInTheDocument();
    fireEvent.keyDown(window, { keyCode: 461 });
    await waitFor(() => expect(getCurrentFocusKey()).toBe(personCard));
  });

  it('opens the own page of any episode card, a Continue Watching one included, and plays it on the Play key', async () => {
    serveData();
    const plain = catalogItem({
      content_id: 'e23',
      type: 'episode',
      title: 'Episode 2.3',
      series_title: 'A Show',
      series_id: 's1',
      season_number: 2,
      episode_number: 3,
    });
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: [
            homeSection('cw', 0, {
              section_type: 'continue_watching',
              items: [resumeEpisode('e1')],
              total_count: 1,
            }),
            homeSection('added', 0, { items: [plain], total_count: 1 }),
          ],
        }),
      ),
    );
    const calls = servePlayback(server);
    const detailCalls = serveDetail(server, {
      item: (id) =>
        itemDetail({
          content_id: id,
          type: id === 's1' ? 'series' : 'episode',
          title: id === 's1' ? 'A Show' : 'Episode 2.3',
          versions: [],
        }),
      seasons: [seasonOf(1), seasonOf(2)],
      episodes: (season) => [1, 2, 3].map((n) => episodeOf(season, n)),
    });
    signedIn(BASE_URL, 'p1');
    flow();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await screen.findByTestId('row-added');
    // OK on the episode of Continue Watching opens its page, as on the web (OK tapped: opens on
    // release); Back lands on the card again.
    await pressKey(KEY.down);
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    expect(await screen.findByTestId('detail-title')).toBeInTheDocument();
    // The hero reads the focused card's detail too (for its large picture): the ids are what counts.
    const detailIds = () => [...new Set(detailCalls.items)];
    expect(detailIds()).toEqual(['e1']);
    expect(calls.start).toHaveLength(0);
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('home');
    await waitFor(() => expect(screen.getByRole('button', { name: /Show e1/ })).toHaveFocus());
    // The remote's Play key plays it at once.
    fireEvent.keyDown(document.activeElement!, { keyCode: 415 });
    expect(await screen.findByTestId('player')).toBeInTheDocument();
    await waitFor(() => expect(calls.start).toHaveLength(1));
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('home');
    await waitFor(() => expect(screen.getByRole('button', { name: /Show e1/ })).toHaveFocus());
    // Any other episode card opens the episode's own page, by its content id.
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Episode 2.3');
    expect(detailIds()).toEqual(['e1', 'e23']);
  });

  it('replaces the episode page on a Weitere Folgen hop, so Back leaves the walk at once', async () => {
    serveData();
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: [
            homeSection('added', 0, {
              items: [catalogItem({ content_id: 's1', type: 'series', title: 'A Show' })],
              total_count: 1,
            }),
          ],
        }),
      ),
    );
    serveDetail(server, {
      item: (id) =>
        itemDetail({
          content_id: id,
          type: id === 's1' ? 'series' : id.startsWith('season') ? 'season' : 'episode',
          title: id === 's1' ? 'A Show' : `Page of ${id}`,
          series_id: 's1',
          season_number: 1,
          versions: [],
        }),
      seasons: [seasonOf(1), seasonOf(2)],
      episodes: (season) => [1, 2, 3].map((n) => episodeOf(season, n)),
    });
    signedIn(BASE_URL, 'p1');
    flow();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
    await screen.findByTestId('row-added');
    await pressKey(KEY.down);
    fireEvent.keyDown(window, { keyCode: KEY.enter });
    fireEvent.keyUp(window, { keyCode: KEY.enter });
    await screen.findByTestId('row-seasons');
    const focusIs = (key: string) => waitFor(() => expect(getCurrentFocusKey()).toBe(key));
    const focus = (key: string) => act(async () => void (await setFocus(key)));

    // Series page, season 1, its first episode.
    await waitFor(() =>
      expect(document.querySelector('[data-focus-key="card:seasons:1"]')).not.toBeNull(),
    );
    await focus('card:seasons:1');
    await focusIs('card:seasons:1');
    await pressKey(KEY.enter);
    await screen.findByTestId('episode-grid');
    const grid = (id: string) => gridCardKey('episodes:season-1', id);
    await waitFor(() =>
      expect(document.querySelector(`[data-focus-key="${grid('e11')}"]`)).not.toBeNull(),
    );
    await focus(grid('e11'));
    await focusIs(grid('e11'));
    await pressKey(KEY.enter);
    // The hops: episode 1 to 2, then 2 to 3, each from the row of the page it is on.
    for (const [from, to] of [
      ['e11', 'e12'],
      ['e12', 'e13'],
    ] as const) {
      await waitFor(() =>
        expect(screen.getByTestId('detail-title')).toHaveTextContent(`Page of ${from}`),
      );
      await focus(cardFocusKey('more-episodes', from));
      await pressKey(KEY.right);
      await focusIs(cardFocusKey('more-episodes', to));
      await pressKey(KEY.enter);
    }
    await waitFor(() =>
      expect(screen.getByTestId('detail-title')).toHaveTextContent('Page of e13'),
    );

    // One Back: the season page, on the card of the last episode viewed.
    fireEvent.keyDown(window, { keyCode: KEY.back });
    await screen.findByTestId('episode-grid');
    await focusIs(grid('e13'));
    // Another Back: the series page (the hops added no page), on the season's card.
    fireEvent.keyDown(window, { keyCode: KEY.back });
    await screen.findByTestId('row-seasons');
    await focusIs('card:seasons:1');
  });

  it.each<[string, (card: HTMLElement) => Promise<void> | void]>([
    ['the Play key', (card) => void fireEvent.keyDown(card, { keyCode: 415 })],
    [
      "the menu's Resume",
      async () => {
        await pressYellowKey();
        expect(await screen.findByRole('button', { name: 'Resume' })).toHaveFocus();
        await pressKey(KEY.enter);
      },
    ],
    [
      'the play disc',
      (card) => {
        fireEvent.mouseMove(card);
        fireEvent.click(within(card).getByTestId('card-play'));
      },
    ],
  ])(
    '%s on an episode card in progress goes on at its position without asking',
    async (_how, play) => {
      serveData();
      const state = { position_seconds: 600, duration_seconds: 5400 };
      server.use(
        http.get(`${BASE_URL}/api/v2/home/sections`, () =>
          HttpResponse.json({
            sections: [
              homeSection('recent', 0, {
                items: [catalogItem({ content_id: 's1', type: 'series', title: 'A Show' })],
                total_count: 1,
              }),
            ],
          }),
        ),
      );
      const calls = servePlayback(server, { start: [playableDecision()] });
      server.use(
        http.get(`${BASE_URL}/api/v2/watch/:id`, ({ params }) =>
          HttpResponse.json(
            watchDetail({
              content_id: String(params.id),
              type: 'episode',
              user_data: watchUserData(state),
            }),
          ),
        ),
      );
      serveDetail(server, {
        item: (id) => itemDetail({ content_id: id, type: 'series', versions: [] }),
        seasons: [seasonOf(1)],
        episodes: () => [episodeOf(1, 1), episodeOf(1, 2, { user_data: rollup(state) })],
      });
      const restoreMedia = installFakeMedia();
      try {
        signedIn(BASE_URL, 'p1');
        flow();
        fireEvent.click(await screen.findByRole('button', { name: /A Show/ }));
        await screen.findByTestId('episode-grid');
        const card = screen.getByRole('button', { name: /Episode 1\.2/ });
        await act(async () => void (await setFocus(card.getAttribute('data-focus-key')!)));
        await play(card);
        await waitFor(() => expect(calls.start).toHaveLength(1));
        // 10:00, minus the default rewind of 7 s.
        expect(calls.start[0]?.body.start_position).toBe(593);
        expect(screen.queryByTestId('resume-prompt')).toBeNull();
        // Back ends the playback.
        fireEvent.keyDown(window, { keyCode: 461 });
        expect(await screen.findByTestId('episode-grid')).toBeInTheDocument();
        await waitFor(() => expect(calls.stop).toHaveLength(1));
      } finally {
        restoreMedia();
      }
    },
  );

  it('replaces the player with the next episode: the old session stops, the new one starts by the resume rule with no tracks, and Back goes where it would have', async () => {
    serveData();
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: [
            homeSection('cw', 0, {
              section_type: 'continue_watching',
              items: [resumeEpisode('e1')],
              total_count: 1,
            }),
          ],
        }),
      ),
    );
    // The second start fails, so the new entry's own title shows on the error screen.
    const calls = servePlayback(server, {
      start: [playableDecision(), terminalDecision()],
    });
    // Every watch read answers an episode with a saved position: the resume rule applies.
    const watched: string[] = [];
    server.use(
      http.get(`${BASE_URL}/api/v2/watch/:id`, ({ params }) => {
        watched.push(String(params.id));
        return HttpResponse.json(
          watchDetail({
            content_id: String(params.id),
            type: 'episode',
            series_id: 's1',
            series_title: 'A Show',
            season_number: 1,
            episode_number: 2,
            title: 'Episode 1.2',
            user_data: watchUserData({ position_seconds: 600, duration_seconds: 5400 }),
          }),
        );
      }),
    );
    const files = [{ file_id: 'f', hdr: false, file_size: 1 }];
    serveDetail(server, {
      seasons: [seasonOf(1)],
      episodes: () => [1, 2, 3].map((n) => episodeOf(1, n, { files })),
    });
    const restoreMedia = installFakeMedia();
    try {
      signedIn(BASE_URL, 'p1');
      flow();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
      await screen.findByTestId('row-cw');
      await pressKey(KEY.down);
      fireEvent.keyDown(document.activeElement!, { keyCode: 415 });
      await screen.findByTestId('player');
      fireEvent.playing(document.querySelector('video')!);
      await waitFor(() => expect(watched).toEqual(['e1']));
      await waitFor(() =>
        expect(document.querySelector('[data-focus-key="nextEpisode"]')).not.toBeNull(),
      );
      // Up opens the overlay on the scrubber, Down moves to Play, Right twice to Next.
      fireEvent.keyDown(window, { keyCode: KEY.up });
      fireEvent.keyDown(window, { keyCode: KEY.down });
      fireEvent.keyDown(window, { keyCode: KEY.right });
      fireEvent.keyDown(window, { keyCode: KEY.right });
      fireEvent.keyDown(window, { keyCode: KEY.enter });
      // The neighbour is opened in this entry's place, by its id, with no prompt.
      await waitFor(() => expect(watched).toEqual(['e1', 'e13']));
      await waitFor(() => expect(calls.start).toHaveLength(2));
      expect(screen.queryByTestId('resume-prompt')).not.toBeInTheDocument();
      expect(calls.start[1]?.body.start_position).toBeGreaterThan(0);
      // No track is carried over: the server and the settings choose them.
      for (const field of [
        'audio_track_id',
        'audio_track_index',
        'subtitle_track_id',
        'subtitle_track_index',
      ]) {
        expect(calls.start[1]?.body).not.toHaveProperty(field);
      }
      // The first session was stopped, and only it so far.
      await waitFor(() => expect(calls.stop).toHaveLength(1));
      // The new entry carries the neighbour's title (the failed start names it).
      expect(await screen.findByRole('heading', { name: 'Episode 1.3' })).toBeInTheDocument();
      // The entry was replaced, not pushed: one Back from the new episode goes where Back from
      // the old one would have, to Home, not to the old episode.
      fireEvent.keyDown(window, { keyCode: 461 });
      expect(await screen.findByTestId('home')).toBeInTheDocument();
      expect(screen.queryByTestId('player')).not.toBeInTheDocument();
      expect(screen.queryByTestId('player-error')).not.toBeInTheDocument();
      expect(calls.start).toHaveLength(2);
    } finally {
      restoreMedia();
    }
  });

  it('leaves the player its held OK: every repeat steps the subtitle delay and toggles play, and none acts on the page that follows', async () => {
    serveData();
    const track = {
      track_id: 'sub:0',
      combined_index: 0,
      source: 'embedded',
      forced: false,
      default: false,
      hearing_impaired: false,
      delivery: 'sidecar',
      language: 'de',
    };
    const calls = servePlayback(server, {
      start: [
        playableDecision(
          playbackPlan({
            selected_tracks: {
              audio: { id: 'file:file-1:audio:0', index: 0 },
              subtitle: { id: 'sub:0', index: 0 },
            },
            subtitle: { mode: 'sidecar', inventory: [track] },
          }),
        ),
      ],
      watch: watchDetail({
        effective_subtitle_mode: 'always',
        effective_subtitle_language: 'de',
        effective_subtitle_track_signature: {
          source: 'embedded',
          language: 'de',
          forced: false,
          hearing_impaired: false,
        },
      }),
    });
    serveDetail(server, {
      item: (id) => itemDetail({ content_id: id, title: `Detail of ${id}`, versions: [] }),
    });
    const restoreMedia = installFakeMedia();
    const key = (keyCode: number, repeat = false) =>
      act(async () => {
        fireEvent.keyDown(document.activeElement ?? window, { keyCode, repeat });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    const osdFocused = (name: string) =>
      document.querySelector(`[data-focus-key="${name}"]`)?.getAttribute('data-focused') === 'true';
    try {
      signedIn(BASE_URL, 'p1');
      flow();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
      await screen.findByRole('button', { name: /^Title of/ });
      await pressKey(KEY.down);
      await pressKey(KEY.enter);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
      await pressKey(KEY.enter);
      await screen.findByTestId('player');
      await waitFor(() => expect(calls.start).toHaveLength(1));
      const video = document.querySelector('video')!;
      const state = fakeVideo(video);
      state.duration = 5400;
      fireEvent.playing(video);

      // OK with the overlay hidden, then held.
      const pause = vi.spyOn(video, 'pause');
      const play = vi.spyOn(video, 'play');
      const toggles = () => pause.mock.calls.length + play.mock.calls.length;
      await key(KEY.enter);
      expect(toggles()).toBe(1);
      await key(KEY.enter, true);
      await key(KEY.enter, true);
      expect(toggles()).toBe(3);

      // The delay's plus in the subtitles menu.
      for (let i = 0; i < 7 && !osdFocused('subtitles'); i += 1) await key(KEY.right);
      await key(KEY.enter);
      await screen.findByTestId('player-menu-subtitles');
      await waitFor(() => expect(getCurrentFocusKey()).toMatch(/^player-menu-/));
      await key(KEY.down);
      await key(KEY.right);
      await waitFor(() => expect(getCurrentFocusKey()).toBe('player-menu-delay-plus'));
      await key(KEY.enter);
      await key(KEY.enter, true);
      await key(KEY.enter, true);
      expect(screen.getByTestId('menu-delay-value')).toHaveTextContent('+300 ms');

      // Exit with OK, which stays down: Play has the focus on the page and is not pressed.
      await key(KEY.back);
      await waitFor(() => expect(screen.queryByTestId('player-menu-subtitles')).toBeNull());
      await key(KEY.up);
      await key(KEY.up);
      expect(osdFocused('close')).toBe(true);
      await key(KEY.enter);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
      for (let i = 0; i < 3; i += 1) await key(KEY.enter, true);
      expect(screen.getByTestId('detail-title')).toBeInTheDocument();
      expect(screen.queryByTestId('player-loading')).toBeNull();
      expect(calls.start).toHaveLength(1);
    } finally {
      restoreMedia();
    }
  });

  it.each([
    ['the resume prompt', 90],
    ['no prompt', 0],
  ])(
    "OK held on Play opens the player and presses nothing in it (%s); the next press is the player's own",
    async (_name, position) => {
      serveData();
      const calls = servePlayback(server, {
        watch: watchDetail({ user_data: watchUserData({ position_seconds: position }) }),
      });
      // A series whose episodes cannot be read: the page has no watch state to go by, so the player
      // decides whether to ask.
      serveDetail(server, {
        item: (id) =>
          itemDetail({
            content_id: id,
            type: 'series',
            title: `Detail of ${id}`,
            versions: [],
            play_content_id: 'e11',
          }),
        seasons: [seasonOf(1)],
        episodes: () => 'fail',
      });
      const restoreMedia = installFakeMedia();
      const ok = (repeat = false) =>
        act(async () => {
          fireEvent.keyDown(document.activeElement ?? window, { keyCode: KEY.enter, repeat });
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      const release = () => fireEvent.keyUp(window, { keyCode: KEY.enter });
      const hold = async () => {
        for (let i = 0; i < 3; i += 1) await ok(true);
      };
      try {
        signedIn(BASE_URL, 'p1');
        flow();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
        await screen.findByRole('button', { name: /^Title of/ });
        await pressKey(KEY.down);
        await pressKey(KEY.enter);
        await waitFor(() => expect(screen.getByTestId('detail-primary')).toHaveFocus());
        await ok();
        if (position > 0) {
          await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Resume from 1:30' })).toHaveFocus(),
          );
          await hold();
          expect(screen.getByTestId('resume-prompt')).toBeInTheDocument();
          expect(calls.start).toHaveLength(0);
          release();
          // The press that answers the prompt is one of the player's.
          await ok();
        }
        await screen.findByTestId('player');
        await waitFor(() => expect(calls.start).toHaveLength(1));
        const video = document.querySelector('video')!;
        fakeVideo(video).duration = 5400;
        fireEvent.playing(video);
        const pause = vi.spyOn(video, 'pause');
        const play = vi.spyOn(video, 'play');
        const toggles = () => pause.mock.calls.length + play.mock.calls.length;
        if (position === 0) {
          await hold();
          expect(toggles()).toBe(0);
        }
        release();
        await ok();
        await ok(true);
        await ok(true);
        expect(toggles()).toBe(3);
      } finally {
        restoreMedia();
      }
    },
  );

  it('counts an episode that started by itself towards the still-watching gate: the next end screen counts nothing down', async () => {
    // One automatic advance is allowed; the next episode then waits for the viewer.
    window.localStorage.setItem('chute.settings.stillWatchingThreshold', '1');
    resetStillWatchingStreak();
    serveData();
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: [
            homeSection('cw', 0, {
              section_type: 'continue_watching',
              items: [resumeEpisode('e1')],
              total_count: 1,
            }),
          ],
        }),
      ),
    );
    const calls = servePlayback(server, { start: [playableDecision()] });
    server.use(
      http.get(`${BASE_URL}/api/v2/watch/:id`, ({ params }) =>
        HttpResponse.json(
          watchDetail({
            content_id: String(params.id),
            type: 'episode',
            series_id: 's1',
            series_title: 'A Show',
            season_number: 1,
            episode_number: 2,
            title: 'Episode 1.2',
            versions: [watchVersion()],
          }),
        ),
      ),
    );
    const files = [{ file_id: 'f', hdr: false, file_size: 1 }];
    serveDetail(server, {
      seasons: [seasonOf(1)],
      episodes: () => [1, 2, 3].map((n) => episodeOf(1, n, { files })),
    });
    const restoreMedia = installFakeMedia();
    try {
      signedIn(BASE_URL, 'p1');
      flow();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
      await screen.findByTestId('row-cw');
      await pressKey(KEY.down);
      fireEvent.keyDown(document.activeElement!, { keyCode: 415 });
      await screen.findByTestId('player');
      const endEpisode = async () => {
        const video = document.querySelector('video')!;
        fakeVideo(video).duration = 5400;
        fireEvent.playing(video);
        await waitFor(() =>
          expect(document.querySelector('[data-focus-key="nextEpisode"]')).not.toBeNull(),
        );
        fakeVideo(video).currentTime = 5399;
        fireEvent.timeUpdate(video);
        fakeVideo(video).ended = true;
        fireEvent.ended(video);
      };
      await endEpisode();
      // The first end screen's countdown is over with the stream: an automatic start opens the
      // next episode.
      await waitFor(() => expect(calls.start).toHaveLength(2));
      await waitFor(() => expect(screen.queryByTestId('player-end')).toBeNull());
      // That was the one automatic advance: the new player's end screen waits for the viewer.
      await endEpisode();
      expect(await screen.findByTestId('player-end-play')).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByTestId('player-end-countdown')).toBeNull();
    } finally {
      restoreMedia();
    }
  }, 30_000);

  it('drops every read of the old profile when another one is opened, and keeps those of the server', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    signedIn(BASE_URL, 'p1');
    // Default cache times: inactive queries would otherwise be dropped by the test client itself.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider lang="en">
          <FlowApp
            launch={{ probe: false, transport: null, server: '' }}
            registry={registry}
            device={testDevice}
            storage={storage}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: /Title of/ });
    // A feature nobody told the flow about, whose key does not even name the profile.
    queryClient.setQueryData(['some-new-feature', BASE_URL], 'of p1');
    queryClient.setQueryData(['tv', 'home', BASE_URL, 'p1'], []);
    // Another server's, so that nothing on screen reads it again.
    queryClient.setQueryData(['branding', OTHER], branding());
    const ofProfile = () =>
      queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.queryKey.includes('p1'));
    expect(ofProfile().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
    await screen.findByRole('button', { name: /Title of/ });
    expect(queryClient.getQueryData(['some-new-feature', BASE_URL])).toBeUndefined();
    expect(ofProfile()).toEqual([]);
    expect(queryClient.getQueryData(['branding', OTHER])).toEqual(branding());
  });

  it('reads what the Connection section needs on Home, so Settings opens with it in the list', async () => {
    serveData();
    serveSettings(server);
    const calls = serveLearnedLimit(server, { features: ['connection_speed_v1'] });
    signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    await screen.findByTestId('settings-screen');
    expect(screen.getByRole('button', { name: 'Connection' })).toBeInTheDocument();
  });

  it('opens the subtitle appearance dialog from Settings and Back returns to Settings', async () => {
    serveData();
    serveSettings(server);
    signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    // The entry lives in the Language & Subtitles section: OK on its entry shows it.
    const language = await screen.findByRole('button', { name: 'Language & Subtitles' });
    await selectSection(language);
    const entry = await screen.findByRole('button', { name: /Subtitle appearance/ });
    fireEvent.mouseMove(entry);
    await waitFor(() => expect(entry).toHaveFocus());
    fireEvent.click(entry);
    expect(await screen.findByRole('dialog', { name: 'Subtitle appearance' })).toBeInTheDocument();
    // The dialog is over the Settings screen, not a screen of its own.
    expect(screen.getByTestId('settings-screen')).toBeInTheDocument();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('subtitle-dialog')).toBeNull());
    expect(screen.getByTestId('settings-screen')).toBeInTheDocument();
    await waitFor(() => expect(entry).toHaveFocus());
  });

  it.each([
    [
      'is switched',
      async () => {
        fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
        fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
      },
    ],
    ['is locked by the server', async (session: Session) => act(() => session.lockProfile())],
  ])(
    'drops the settings the old profile read when the profile %s and another one is opened, once nothing on screen uses them',
    async (_, leave) => {
      serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
      serveSettings(server);
      const session = signedIn(BASE_URL, 'p1');
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <I18nProvider lang="en">
            <FlowApp
              launch={{ probe: false, transport: null, server: '' }}
              registry={registry}
              device={testDevice}
              storage={storage}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      await screen.findByRole('button', { name: /Title of/ });
      const settingsQueries = () =>
        queryClient
          .getQueryCache()
          .getAll()
          .filter((q) => q.queryKey[0] === 'settings' && q.queryKey.includes('p1'));
      const read = () =>
        queryClient
          .getQueriesData({ queryKey: ['settings', 'effective', BASE_URL, 'p1'] })
          .filter(([, values]) => values !== undefined);
      await waitFor(() => expect(read()).toHaveLength(1));
      // A query dropped under a mounted element comes back with that element's next effect. When
      // that runs is up to React, so what is checked is that no element is left at the drop.
      const usersAtDrop: number[] = [];
      queryClient.getQueryCache().subscribe(({ type, query }) => {
        if (type === 'removed' && query.queryKey[0] === 'settings') {
          usersAtDrop.push(query.getObserversCount());
        }
      });
      await leave(session);
      fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
      await screen.findByRole('button', { name: /Title of/ });
      expect(settingsQueries()).toHaveLength(0);
      expect(usersAtDrop.length).toBeGreaterThan(0);
      expect(usersAtDrop.filter((users) => users > 0)).toEqual([]);
    },
  );

  it("keeps a profile's own lists, and the one it had open, from the next profile", async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    const lists = serveLists(server, { favorites: [listed('a')], history: [listed('h')] });
    lists.saved = {
      'p1 favorites': { field: 'title', order: 'asc' },
      'p2 favorites': { field: 'runtime', order: 'desc' },
    };
    signedIn(BASE_URL, 'p1');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider lang="en">
          <FlowApp
            launch={{ probe: false, transport: null, server: '' }}
            registry={registry}
            device={testDevice}
            storage={storage}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const cached = () =>
      queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.queryKey[1] === 'list');
    const sources = () => lists.reads.map(({ source }) => source);
    await pickFromGroup('Your Stuff');
    expect(await screen.findByRole('button', { name: 'Sort · Title' })).toBeInTheDocument();
    await pickFromGroup('Your Stuff', 'History');
    await screen.findByRole('button', { name: /Title h/ });
    // Another tab and back: the page is still the history.
    await pickFromGroup('Discover', 'Calendar');
    await pickFromGroup('Your Stuff');
    expect(await screen.findByRole('heading', { name: 'History' })).toBeInTheDocument();
    await waitFor(() => expect(sources()).toEqual(['favorites', 'history', 'history']));
    expect(cached().length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
    await pickFromGroup('Your Stuff');
    // The next profile starts at the first list, and nothing of the last one is left.
    expect(await screen.findByRole('heading', { name: 'Favorites' })).toBeInTheDocument();
    await screen.findByRole('button', { name: /Title a/ });
    expect(screen.getByRole('button', { name: 'Sort · Runtime' })).toBeInTheDocument();
    expect(cached().map((q) => q.queryKey[4])).toEqual(['p2']);
  });

  it('shows the next profile its own saved sort while a write of the last one still runs', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    const lists = serveLists(server, { favorites: [listed('a')] });
    lists.saved = { 'p2 favorites': { field: 'runtime', order: 'desc' } };
    let release = () => undefined as void;
    lists.gate = new Promise((resolve) => (release = resolve));
    signedIn(BASE_URL, 'p1');
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider lang="en">
          <FlowApp
            launch={{ probe: false, transport: null, server: '' }}
            registry={registry}
            device={testDevice}
            storage={storage}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
    await pickFromGroup('Your Stuff');
    await screen.findByRole('button', { name: /Title a/ });
    await waitFor(() => expect(lists.capabilityReads).toEqual(['p1']));
    fireEvent.click(screen.getByRole('button', { name: 'Sort · List order' }));
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Year/ }));
    await waitFor(() => expect(lists.sortWrites).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
    await pickFromGroup('Your Stuff');
    expect(await screen.findByRole('button', { name: 'Sort · Runtime' })).toBeInTheDocument();
    // What the server saves is the profile's own answer, so the next one asks for itself.
    await waitFor(() => expect(lists.capabilityReads).toEqual(['p1', 'p2']));
    act(() => release());
    await waitFor(() => expect(lists.saved).toHaveProperty(['p1 favorites']));
    expect(screen.getByRole('button', { name: 'Sort · Runtime' })).toBeInTheDocument();
  });

  it('leaves no query of the session when it ends: only the branding is there, read again by the sign-in screen', async () => {
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    // Default cache times: inactive queries would otherwise be dropped by the test client itself.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider lang="en">
          <FlowApp
            launch={{ probe: false, transport: null, server: '' }}
            registry={registry}
            device={testDevice}
            storage={storage}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: /Title of/ });
    // Another server's, so that nothing on screen reads it again.
    queryClient.setQueryData(['branding', OTHER], branding());
    const before = queryClient
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey);
    act(() => session.signOut());
    await screen.findByTestId('signin-unavailable');
    expect(before.filter((key) => queryClient.getQueryState(key))).toEqual([
      ['branding', BASE_URL],
    ]);
  });
});

describe('FlowApp app language', () => {
  /** Like `flow`, but the provider has no `lang` prop: the open profile's language decides. */
  function flowFromProfile() {
    return render(
      <QueryClientProvider client={newQueryClient()}>
        <I18nProvider>
          <FlowApp
            launch={{ probe: false, transport: null, server: '' }}
            registry={registry}
            device={testDevice}
            storage={storage}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );
  }

  // The test TV speaks English (jsdom); the profile's `ui.app_language` is `de`.
  beforeEach(() => {
    window.localStorage.clear();
    serveData();
    serveSettings(server, { values: { 'ui.app_language': 'de' } });
    signedIn(BASE_URL, 'p1');
  });

  it('shows the card screens in the profile language', async () => {
    flowFromProfile();
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('shows the settings screen in the profile language', async () => {
    flowFromProfile();
    fireEvent.click(await screen.findByRole('button', { name: /Profile menu for|Profilmenü für/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Settings|Einstellungen/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Einstellungen' }),
    ).toBeInTheDocument();
  });

  it('shows the player in the profile language, with no other profile screen under it', async () => {
    servePlayback(server, { start: [terminalDecision()] });
    server.use(
      http.get(`${BASE_URL}/api/v2/home/sections`, () =>
        HttpResponse.json({
          sections: [
            homeSection('r1', 0, {
              items: [catalogItem({ content_id: 'm1', title: 'First Title' })],
              total_count: 1,
            }),
          ],
        }),
      ),
    );
    serveDetail(server, {
      item: (id) => itemDetail({ content_id: id, title: `Detail of ${id}`, versions: [] }),
      // The detail fixtures serve the settings themselves.
      settings: { values: { 'ui.app_language': 'de' } },
    });
    flowFromProfile();
    await screen.findByRole('button', { name: 'Start' });
    await screen.findByTestId('row-r1');
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findByTestId('detail-title');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abspielen' })).toHaveFocus());
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('player-error')).toBeInTheDocument();
    // Nothing else of the profile is mounted: the player's own language provider holds German.
    expect(screen.queryByTestId('detail-title')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Zurück' })).toBeInTheDocument();
  });
});

describe('FlowApp launch', () => {
  it('opens the add-server screen when no server is saved', async () => {
    flow();
    expect(await screen.findByTestId('server-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('server-list')).not.toBeInTheDocument();
  });

  it('goes straight on when exactly one server is saved and it has a session', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    flow();
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(screen.queryByTestId('server-list')).not.toBeInTheDocument();
  });

  it('opens the profile step for a single server whose session has no profile yet', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    signedIn();
    flow();
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
  });

  it('opens the sign-in of a single saved server that has no session, and Back leads to the list', async () => {
    serveData();
    registry.add(BASE_URL);
    flow();
    expect(await screen.findByTestId('signin-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('server-list')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('server-list')).toBeInTheDocument();
  });

  it('shows the server list when several servers are saved and none has a session', async () => {
    serveData();
    serveData(OTHER, [profile({ id: 'p9' })], { name: 'Other Server' });
    registry.add(BASE_URL);
    registry.add(OTHER);
    flow();
    expect(await screen.findByTestId('server-list')).toBeInTheDocument();
    expect(screen.queryByTestId('signin-screen')).not.toBeInTheDocument();
  });

  it('shows the server list when several servers are saved, even when all have a session', async () => {
    serveData();
    serveData(OTHER, [profile({ id: 'p9' })], { name: 'Other Server' });
    signedIn(BASE_URL, 'p1');
    signedIn(OTHER, 'p9');
    flow();
    expect(await screen.findByTestId('server-list')).toBeInTheDocument();
    // The server used last is current: first, and focused.
    await waitFor(() => expect(serverRow(OTHER)).toHaveFocus());
    const rows = screen.getByTestId('server-list').querySelectorAll('.server-row .server-name');
    expect(rows).toHaveLength(2);
  });

  it('shows the add-server screen first when a server is given at launch, even with a saved one', async () => {
    signedIn(BASE_URL, 'p1');
    flow('other.example.test');
    expect(await screen.findByLabelText('Server address')).toHaveValue('other.example.test');
  });

  it('does not show the branding of a saved server on the add-server screen', async () => {
    serveData();
    signedIn(BASE_URL, 'p1');
    flow('other.example.test');
    await screen.findByTestId('server-screen');
    expect(screen.queryByTestId('brand-header')).not.toBeInTheDocument();
  });
});

describe('FlowApp launched on a title', () => {
  let relaunch: (params: Record<string, unknown>) => void;
  beforeEach(() => {
    const handlers = new Set<typeof relaunch>();
    relaunch = (params) => act(() => handlers.forEach((handler) => handler(params)));
    setPlatformForTests({
      ...getPlatform(),
      onRelaunch: (handler) => {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    });
    serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
    serveDetail(server, {
      item: (id) => itemDetail({ content_id: id, title: `Detail of ${id}`, versions: [] }),
    });
  });

  const backToHome = async () => {
    await pressKey(KEY.back);
    expect(await screen.findByTestId('home')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus());
  };

  it('opens its page straight away, and Back goes to Home', async () => {
    signedIn(BASE_URL, 'p1');
    flow('', undefined, 'm1');
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Detail of m1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
    await backToHome();
  });

  it('says that a title the server does not know is not available; both ways back lead to Home', async () => {
    serveDetail(server, { item: () => 'gone' });
    signedIn(BASE_URL, 'p1');
    flow('', undefined, 'elsewhere');
    expect(await screen.findByTestId('detail-gone')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus());
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('home')).toBeInTheDocument();
    relaunch({ title: 'elsewhere' });
    expect(await screen.findByTestId('detail-gone')).toBeInTheDocument();
    await backToHome();
  });

  it('asks for the profile first, and opens the title for that one pick only', async () => {
    signedIn();
    flow('', undefined, 'm1');
    fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Detail of m1');
    await backToHome();
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
    expect(await screen.findByTestId('home')).toBeInTheDocument();
  });

  it('goes to the title of a relaunch from the player, which stops; Back goes to Home', async () => {
    const calls = servePlayback(server);
    signedIn(BASE_URL, 'p1');
    flow('', undefined, 'm1');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(calls.start).toHaveLength(1));
    // Launched again without a title, the app only comes to the front.
    relaunch({});
    expect(screen.getByTestId('player')).toBeInTheDocument();
    relaunch({ title: 'm2' });
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Detail of m2');
    await waitFor(() => expect(calls.stop).toHaveLength(1));
    await backToHome();
  });

  it('keeps the title of a relaunch until a profile is open', async () => {
    signedIn();
    flow();
    await screen.findByTestId('profile-list');
    relaunch({ title: 'm2' });
    expect(screen.getByTestId('profile-list')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Alex/ }));
    expect(await screen.findByTestId('detail-title')).toHaveTextContent('Detail of m2');
  });
});

describe('FlowApp several servers', () => {
  it('"Switch server" in the avatar menu opens the server list and keeps the session; Back returns', async () => {
    serveData();
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
    expect(await screen.findByTestId('server-list')).toBeInTheDocument();
    await waitFor(() => expect(serverRow(BASE_URL)).toHaveFocus());
    expect(session.get()).not.toBeNull();
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(session.get()?.profileId).toBe('p1');
  });

  it.each([
    ['Settings', 'settings-screen'],
    ['Switch server', 'server-list'],
  ])('Back from "%s" of the avatar menu lands on the avatar', async (entry, opened) => {
    serveData();
    serveSettings(server);
    signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    const item = await screen.findByRole('menuitem', { name: entry });
    fireEvent.mouseMove(item);
    await waitFor(() => expect(item).toHaveFocus());
    fireEvent.click(item);
    await screen.findByTestId(opened);
    await restoreDelayPassed();
    await pressKey(KEY.back);
    await screen.findByRole('button', { name: /Title of/ });
    await restoreDelayPassed();
    expect(screen.getByRole('button', { name: /Profile menu for/ })).toHaveFocus();
  });

  describe("the open profile's reads on the way over the server list", () => {
    /** OK on a server of the list, and on a profile when its picker shows. */
    async function choose(origin: string, name?: string) {
      await screen.findByTestId('server-list');
      fireEvent.click(serverRow(origin));
      if (!name) return;
      const picker = within(await screen.findByTestId('profile-list'));
      fireEvent.click(picker.getByRole('button', { name: new RegExp(name) }));
    }

    async function openList() {
      fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
      await screen.findByTestId('server-list');
    }

    /**
     * Alex's Home was read once and the server list is open; his later reads wait for `release`.
     * The other server reopens its profile by itself, which has the same id as Alex.
     */
    async function leaveAlex(alex?: 'Alex') {
      serveData(OTHER);
      signedIn(OTHER, 'p1');
      serveData(BASE_URL, [profile({ id: 'p1' }), profile({ id: 'p2', name: 'Sam' })]);
      signedIn(BASE_URL, alex ? undefined : 'p1');
      let reads = 0;
      let release = () => undefined as void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      server.use(
        http.get(`${BASE_URL}/api/v2/home/sections`, async ({ request }) => {
          // Sam's answer is the one of `serveData`.
          if (request.headers.get('X-Profile-Id') !== 'p1') return undefined;
          reads += 1;
          const title = `Home read ${reads}`;
          if (reads > 1) await gate;
          return HttpResponse.json({
            sections: [
              homeSection('recent', 0, { items: [catalogItem({ title })], total_count: 1 }),
            ],
          });
        }),
      );
      render(
        // The app's cache times: the test client would drop what no screen shows by itself.
        <QueryClientProvider client={createQueryClient()}>
          <I18nProvider lang="en">
            <FlowApp
              launch={{ probe: false, transport: null, server: '' }}
              registry={registry}
              device={testDevice}
              storage={storage}
            />
          </I18nProvider>
        </QueryClientProvider>,
      );
      await choose(BASE_URL, alex);
      await screen.findByRole('button', { name: /Home read 1/ });
      await openList();
      return release;
    }

    it.each([
      ['another profile was picked', 'Alex', BASE_URL, 'Sam'],
      ['another server reopened its profile', undefined, OTHER, undefined],
    ] as const)('are gone once %s', async (_way, alex, origin, name) => {
      const release = await leaveAlex(alex);
      await choose(origin, name);
      await screen.findByRole('button', { name: new RegExp(`Title of ${origin}`) });
      // Alex again: his Home waits for its own answer instead of showing the first one.
      await openList();
      await choose(BASE_URL, alex);
      await screen.findByRole('button', { name: 'Home' });
      expect(screen.queryByRole('button', { name: /Home read 1/ })).toBeNull();
      release();
      expect(await screen.findByRole('button', { name: /Home read 2/ })).toBeInTheDocument();
    });

    it.each([
      ['Back', () => fireEvent.keyDown(window, { keyCode: 461 })],
      ['a server that reopens the same profile', () => fireEvent.click(serverRow(BASE_URL))],
    ])('are still shown after %s', async (_way, leave) => {
      const release = await leaveAlex();
      leave();
      expect(await screen.findByRole('button', { name: /Home read 1/ })).toBeInTheDocument();
      release();
      // The cached row stays only until the new read answers. Let it finish in this test.
      expect(await screen.findByRole('button', { name: /Home read 2/ })).toBeInTheDocument();
    });
  });

  it('adds a second server from the list: its own sign-in, and both stay in the list', async () => {
    serveData();
    serveData(OTHER, [profile({ id: 'p9' })], { name: 'Other Server' });
    server.use(http.get(`${OTHER}/api/v2/system/info`, () => HttpResponse.json(systemInfo)));
    signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add server' }));
    const input = await screen.findByLabelText('Server address');
    // The list's own address is not pre-filled: this is a new server.
    expect(input).toHaveValue('');
    await userEvent.type(input, OTHER);
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    // No session for it yet: its sign-in, not the first server's shell.
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
    expect(registry.list().map((s) => s.origin)).toEqual([OTHER, BASE_URL]);
    expect(registry.current()?.origin).toBe(OTHER);
    expect(registry.hasSession(BASE_URL)).toBe(true);
    expect(registry.hasSession(OTHER)).toBe(false);
    // Back steps through the add screen to the list, which shows both.
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('server-screen');
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('server-list');
    expect(screen.getByTestId('server-list').querySelectorAll('.server-row')).toHaveLength(2);
  });

  it('keeps one session per server: choosing, signing out of one and coming back', async () => {
    const seenA = serveData(BASE_URL, [profile({ id: 'p1' })], { name: 'Alpha' });
    const seenB = serveData(OTHER, [profile({ id: 'p9' })], { name: 'Bravo' });
    const sessionA = signedIn(BASE_URL, 'p1');
    const sessionB = signedIn(OTHER, 'p9');
    flow();
    // Both servers are saved, so the list opens; the later one (B) is current.
    await waitFor(() => expect(serverRow(OTHER)).toHaveFocus());

    // OK on A (which has a session) goes on without a sign-in, with A's token.
    fireEvent.click(serverRow(BASE_URL));
    expect(
      await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) }),
    ).toBeInTheDocument();
    expect(seenA.catalog).toEqual(['Bearer a']);
    expect(registry.current()?.origin).toBe(BASE_URL);

    // Sign out of A through the avatar menu: only A's session goes.
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    fireEvent.click(
      within(await screen.findByTestId('signout-dialog')).getByRole('button', { name: 'Sign out' }),
    );
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
    expect(sessionA.get()).toBeNull();
    expect(sessionB.get()).not.toBeNull();
    expect(seenA.logout).toEqual(['Bearer a']);
    expect(seenB.logout).toEqual([]);
    expect(registry.hasSession(OTHER)).toBe(true);

    // Back to the list, then B: straight in with B's token, no sign-in.
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('server-list');
    fireEvent.click(serverRow(OTHER));
    expect(
      await screen.findByRole('button', { name: new RegExp(`Title of ${OTHER}`) }),
    ).toBeInTheDocument();
    expect(seenB.catalog).toEqual(['Bearer token-other']);
    // And A asks for a sign-in again.
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
    fireEvent.click(await screen.findByTestId('server-list').then(() => serverRow(BASE_URL)));
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
  });

  it('OK on a server without a session opens its sign-in', async () => {
    serveData();
    serveData(OTHER, [profile({ id: 'p9' })], { name: 'Other Server' });
    signedIn(BASE_URL, 'p1');
    registry.add(OTHER);
    flow();
    await screen.findByTestId('server-list');
    fireEvent.click(serverRow(OTHER));
    expect(await screen.findByTestId('signin-unavailable')).toBeInTheDocument();
    expect(registry.current()?.origin).toBe(OTHER);
  });

  it.each([
    ['chosen in the list', () => fireEvent.click(serverRow(OTHER))],
    [
      'just added',
      async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Add server' }));
        await userEvent.type(await screen.findByLabelText('Server address'), OTHER);
        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
      },
    ],
  ])(
    'Back from the unfinished sign-in of a server %s leads to the server that was open, with its profile',
    async (_way, open) => {
      const seen = serveData();
      serveData(OTHER, [profile({ id: 'p9' })], { password: true });
      server.use(http.get(`${OTHER}/api/v2/system/info`, () => HttpResponse.json(systemInfo)));
      registry.add(OTHER);
      const session = signedIn(BASE_URL, 'p1');
      flow();
      await screen.findByTestId('server-list');
      fireEvent.click(serverRow(BASE_URL));
      await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) });
      fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
      await screen.findByTestId('server-list');
      await open();
      // As far as the password, and all the way back.
      fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }));
      await screen.findByLabelText('Username');
      while (!screen.queryByRole('button', { name: /Profile menu for/ })) {
        expect(screen.queryByTestId('exit-dialog')).toBeNull();
        await pressKey(461);
      }
      expect(
        await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) }),
      ).toBeInTheDocument();
      expect(session.get()?.profileId).toBe('p1');
      expect(new Set(seen.catalog)).toEqual(new Set(['Bearer a']));
      expect(registry.current()?.origin).toBe(BASE_URL);
    },
  );

  it('removing the active server returns to the list with the other server, not to the removed one', async () => {
    serveData();
    serveData(OTHER, [profile({ id: 'p9' })], { name: 'Other Server' });
    signedIn(BASE_URL, 'p1');
    signedIn(OTHER, 'p9');
    flow();
    await screen.findByTestId('server-list');
    fireEvent.click(serverRow(BASE_URL));
    await screen.findByRole('button', { name: new RegExp(`Title of ${BASE_URL}`) });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch server' }));
    await screen.findByTestId('server-list');
    fireEvent.click(await screen.findByRole('button', { name: /^Remove Test Server/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(screen.queryByTestId('remove-server-dialog')).not.toBeInTheDocument(),
    );
    expect(registry.get(BASE_URL)).toBeNull();
    expect(registry.hasSession(BASE_URL)).toBe(false);
    expect(registry.hasSession(OTHER)).toBe(true);
    expect(screen.getByTestId('server-list').querySelectorAll('.server-row')).toHaveLength(1);
    // The list is the root now: Back asks to exit instead of returning to the removed server.
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Title of/ })).not.toBeInTheDocument();
  });

  it('removing the last server leads to the add-server screen', async () => {
    serveData();
    registry.add(BASE_URL);
    flow();
    // A single server without a session opens on its sign-in; Back leads to the list.
    await screen.findByTestId('signin-screen');
    fireEvent.keyDown(window, { keyCode: 461 });
    await screen.findByTestId('server-list');
    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByTestId('server-screen')).toBeInTheDocument();
    expect(registry.list()).toEqual([]);
  });
});

describe('FlowApp password sign-in', () => {
  it('signs in with a password from the sign-in screen and lands in the app for this server', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' })], { password: true });
    const logins: unknown[] = [];
    server.use(
      http.post(`${BASE_URL}/api/v2/auth/login`, async ({ request }) => {
        logins.push(await request.json());
        return HttpResponse.json(tokenPair);
      }),
    );
    await openSignIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }));
    await userEvent.type(await screen.findByLabelText('Username'), 'test-viewer');
    await userEvent.type(screen.getByLabelText('Password'), 'fake-password-0000');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(logins).toEqual([{ username: 'test-viewer', password: 'fake-password-0000' }]);
    expect(registry.session(BASE_URL).get()).toMatchObject({ accessToken: 'access-token-1' });
    // The tokens live under this server's own key.
    expect(storage.get(`chute.session.v1.${BASE_URL}`)).toContain('refresh-token-1');
    expect(storage.get(`chute.session.v1.${BASE_URL}`)).not.toContain('access-token-1');
    expect(storage.get('chute.session.v1')).toBeNull();
  });

  it('keeps the sign-in in the secrets store and not in storage', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' })], { password: true });
    server.use(http.post(`${BASE_URL}/api/v2/auth/login`, () => HttpResponse.json(tokenPair)));
    const secrets = memoryStorage();
    new ServerRegistry(storage).add(BASE_URL);
    renderApp(
      <FlowApp
        launch={{ probe: false, transport: null, server: '' }}
        device={testDevice}
        storage={storage}
        secrets={secrets}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }));
    await userEvent.type(await screen.findByLabelText('Username'), 'test-viewer');
    await userEvent.type(screen.getByLabelText('Password'), 'fake-password-0000');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(secrets.get(`chute.session.v1.${BASE_URL}`)).toContain('refresh-token-1');
    expect(storage.get(`chute.session.v1.${BASE_URL}`)).toBeNull();
    expect(secrets.get('chute.servers.v1')).toBeNull();
    expect(storage.get('chute.servers.v1')).toContain(BASE_URL);
  });

  it('Back from the password screen returns to the code screen, which starts a fresh code', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' })], { password: true });
    const starts: unknown[] = [];
    const cancels: unknown[] = [];
    server.use(
      http.get(`${BASE_URL}/api/v2/auth/device/capability`, () => HttpResponse.json(capability)),
      http.post(`${BASE_URL}/api/v2/auth/device/start`, async ({ request }) => {
        starts.push(await request.json());
        return HttpResponse.json(deviceStart({ device_code: `code-${starts.length}` }), {
          status: 201,
        });
      }),
      http.post(`${BASE_URL}/api/v2/auth/device/cancel`, async ({ request }) => {
        cancels.push(await request.json());
        return HttpResponse.json({ status: 'canceled' });
      }),
    );
    await openSignIn();
    await screen.findByTestId('user-code');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }));
    await screen.findByTestId('password-screen');
    // The first code was withdrawn when the user left for the password screen.
    await waitFor(() => expect(cancels).toEqual([{ device_code: 'code-1' }]));
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(await screen.findByTestId('user-code')).toBeInTheDocument();
    expect(starts).toHaveLength(2);
  });

  it('shows the wrong-password message and keeps the user on the password screen', async () => {
    serveData(BASE_URL, [profile({ id: 'p1' })], { password: true });
    server.use(
      http.post(`${BASE_URL}/api/v2/auth/login`, () => problemResponse('invalid_credentials', 401)),
    );
    await openSignIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with password' }));
    await userEvent.type(await screen.findByLabelText('Username'), 'test-viewer');
    await userEvent.type(screen.getByLabelText('Password'), 'fake-password-0000');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('password-error')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(registry.hasSession(BASE_URL)).toBe(false);
  });
});

describe('FlowApp branding', () => {
  const rootStyle = () => document.documentElement.style.getPropertyValue('--accent');

  function serveBranding(doc: ReturnType<typeof branding>) {
    server.use(http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(doc)));
  }

  it('the sign-in screen shows the wordmark, the subtitle and the darkened background', async () => {
    serveData();
    serveBranding(
      branding({
        server_name: 'Movie Barn',
        login_subtitle: 'Welcome back',
        wordmark_url: '/api/v2/branding/assets/wordmark?v=2',
        login_bg_url: '/api/v2/branding/assets/login_bg?v=3',
      }),
    );
    await openSignIn();
    expect(await screen.findByTestId('wordmark')).toHaveAttribute(
      'src',
      `${BASE_URL}/api/v2/branding/assets/wordmark?v=2`,
    );
    expect(screen.getByTestId('wordmark')).toHaveAttribute('alt', 'Movie Barn');
    expect(screen.getByTestId('brand-subtitle')).toHaveTextContent('Welcome back');
    const backdrop = screen.getByTestId('brand-backdrop');
    expect(backdrop.querySelector('img')).toHaveAttribute(
      'src',
      `${BASE_URL}/api/v2/branding/assets/login_bg?v=3`,
    );
    // The shade over the picture is what keeps the text readable.
    expect(backdrop.querySelector('.brand-backdrop-shade')).toBeInTheDocument();
  });

  it('falls back to the server name without a wordmark, and to the host without branding', async () => {
    serveData();
    serveBranding(branding({ server_name: 'Movie Barn' }));
    const first = await openSignIn();
    await waitFor(() => expect(screen.getByTestId('brand-name')).toHaveTextContent('Movie Barn'));
    expect(screen.queryByTestId('wordmark')).not.toBeInTheDocument();
    expect(screen.queryByTestId('brand-backdrop')).not.toBeInTheDocument();
    first.unmount();

    server.use(http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.error()));
    flow();
    await screen.findByTestId('signin-unavailable');
    expect(screen.getByTestId('brand-name')).toHaveTextContent('silo.example.test');
  });

  it('shows the plain name when the wordmark or the background cannot be loaded', async () => {
    serveData();
    serveBranding(
      branding({ server_name: 'Movie Barn', wordmark_url: '/w.png', login_bg_url: '/bg.png' }),
    );
    await openSignIn();
    fireEvent.error(await screen.findByTestId('wordmark'));
    expect(screen.getByTestId('brand-name')).toHaveTextContent('Movie Barn');
    fireEvent.error(screen.getByTestId('brand-backdrop').querySelector('img')!);
    expect(screen.queryByTestId('brand-backdrop')).not.toBeInTheDocument();
  });

  it('applies a light accent as --accent, also on the screens after a sign-out', async () => {
    serveData();
    serveBranding(branding({ accent_color: '#e5a00d' }));
    const session = signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    await waitFor(() => expect(rootStyle()).toBe('#e5a00d'));
    act(() => session.signOut());
    await screen.findByTestId('signin-unavailable');
    // Signed out: the branding is fetched again for the sign-in screen and applied there too.
    await waitFor(() => expect(rootStyle()).toBe('#e5a00d'));
  });

  it('ignores an accent that is too dark for the black page', async () => {
    serveData();
    serveBranding(branding({ accent_color: '#1a2b6d' }));
    signedIn(BASE_URL, 'p1');
    flow();
    await screen.findByRole('button', { name: /Title of/ });
    await waitFor(() => expect(screen.getByTestId('server-name')).toHaveTextContent('Test Server'));
    expect(rootStyle()).toBe('');
  });
});

describe('FlowApp profile at launch', () => {
  const T0 = 1_700_000_000_000;
  const HOUR = 3_600_000;
  const alex = profile({ id: 'p1', name: 'Alex' });
  const sam = profile({ id: 'p2', name: 'Sam', has_pin: true, is_primary: false });
  const mia = profile({ id: 'p3', name: 'Mia', is_child: true, is_primary: false });

  /** A TV that used p1 at T0 under a mode, with the session still holding that profile. */
  function usedAt(
    mode: LaunchMode,
    options: { profile?: { id: string; has_pin: boolean }; at?: number; token?: string } = {},
  ): Session {
    const picked = options.profile ?? { id: 'p1', has_pin: false };
    const session = signedIn(BASE_URL, picked.id);
    session.update({ profileToken: options.token });
    const prefs = new ProfileLaunchPrefs(storage, () => options.at ?? T0);
    prefs.setMode(BASE_URL, mode);
    prefs.recordPick(BASE_URL, picked);
    return session;
  }

  const stored = (origin = BASE_URL) => new ProfileLaunchPrefs(storage).get(origin);

  it('Automatic opens the last profile without the picker, however long ago', async () => {
    const seen = serveData(BASE_URL, [alex, sam]);
    const session = usedAt('automatic', { at: T0 - 400 * HOUR });
    flow('', () => T0);
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(screen.queryByTestId('profile-list')).not.toBeInTheDocument();
    expect(session.get()?.profileId).toBe('p1');
    expect(seen.catalog).toHaveLength(1);
  });

  it('Every time shows the picker even though the session holds a profile, and forgets it', async () => {
    serveData(BASE_URL, [alex, sam]);
    const session = usedAt('every', { token: 'pvt_old' });
    flow('', () => T0);
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(session.get()?.profileId).toBeUndefined();
    expect(session.get()?.profileToken).toBeUndefined();
    // The picker starts on the profile used last.
    await waitFor(() => expect(screen.getByRole('button', { name: /Alex/ })).toHaveFocus());
  });

  it('the picker starts on the remembered profile, not on the first one', async () => {
    serveData(BASE_URL, [alex, mia]);
    usedAt('every', { profile: { id: 'p3', has_pin: false } });
    flow('', () => T0);
    await screen.findByTestId('profile-list');
    await waitFor(() => expect(screen.getByRole('button', { name: /Mia/ })).toHaveFocus());
  });

  it.each([
    ['hour', HOUR],
    ['halfday', 12 * HOUR],
  ] as const)(
    '%s: reopens at exactly the limit and shows the picker just past it',
    async (mode, limit) => {
      serveData(BASE_URL, [alex, sam]);
      usedAt(mode);
      const first = flow('', () => T0 + limit);
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      first.unmount();

      const session = usedAt(mode);
      flow('', () => T0 + limit + 1);
      expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
      expect(session.get()?.profileId).toBeUndefined();
    },
  );

  describe('verifying the remembered profile before Automatic opens it', () => {
    it('opens it only after the list confirmed it', async () => {
      const seen = serveData(BASE_URL, [alex, sam]);
      const session = usedAt('automatic');
      flow('', () => T0);
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(session.get()?.profileId).toBe('p1');
      expect(seen.catalog).toHaveLength(1);
    });

    it('shows the picker when the remembered profile was deleted', async () => {
      const seen = serveData(BASE_URL, [sam, mia]);
      const session = usedAt('automatic');
      flow('', () => T0);
      expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
      expect(session.get()?.profileId).toBeUndefined();
      expect(seen.catalog).toHaveLength(0);
    });

    it('shows the picker when the remembered profile now has a PIN', async () => {
      const seen = serveData(BASE_URL, [{ ...alex, has_pin: true }, mia]);
      const session = usedAt('automatic');
      flow('', () => T0);
      expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
      expect(session.get()?.profileId).toBeUndefined();
      expect(seen.catalog).toHaveLength(0);
    });

    it('never opens silently when the list cannot be read: error with Try again, then opens', async () => {
      const seen = serveData(BASE_URL, [alex, sam]);
      server.use(
        http.get(
          `${BASE_URL}/api/v2/profiles`,
          () => HttpResponse.json(problem('internal', 500), { status: 500 }),
          {
            once: true,
          },
        ),
      );
      const session = usedAt('automatic');
      flow('', () => T0);
      expect(await screen.findByTestId('error-state')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Title of/ })).not.toBeInTheDocument();
      expect(session.get()?.profileId).toBeUndefined();
      expect(seen.catalog).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(session.get()?.profileId).toBe('p1');
    });
  });

  it('shows the mode in Settings under This TV and writes a pick to the store the menu reads', async () => {
    serveData(BASE_URL, [alex, sam]);
    serveSettings(server);
    usedAt('hour');
    flow('', () => T0);
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    const tv = await screen.findByRole('button', { name: 'This TV' });
    await selectSection(tv);
    const launch = within(await screen.findByTestId('settings-launch'));
    expect(launch.getByRole('radio', { name: 'After 1 hour' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(launch.getByRole('radio', { name: 'After 12 hours' }));
    expect(stored().mode).toBe('halfday');
    expect(launch.getByRole('radio', { name: 'After 12 hours' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // Back to Home: the avatar menu reads the same record.
    await pressKey(KEY.back);
    await pressKey(KEY.back);
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    expect(await screen.findByTestId('launch-value')).toHaveTextContent('After 12 hours');
  });

  it('shows the picker when the clock reads earlier than the last use', async () => {
    serveData(BASE_URL, [alex, sam]);
    usedAt('hour');
    flow('', () => T0 - 1);
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
  });

  it.each(['automatic', 'hour', 'halfday'] as const)(
    'never opens a PIN profile by itself in mode %s: the picker asks for the PIN',
    async (mode) => {
      serveData(BASE_URL, [alex, sam]);
      const session = usedAt(mode, {
        profile: { id: 'p2', has_pin: true },
        token: 'pvt_still_valid',
      });
      flow('', () => T0);
      expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
      expect(session.get()?.profileToken).toBeUndefined();
      await waitFor(() => expect(screen.getByRole('button', { name: /Sam/ })).toHaveFocus());
      fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
      expect(await screen.findByTestId('pin-entry')).toBeInTheDocument();
    },
  );

  it('a change of server follows the same rule: Every time shows that server picker', async () => {
    serveData(BASE_URL, [alex, sam]);
    serveData(OTHER, [profile({ id: 'q1', name: 'Quinn' }), profile({ id: 'q2', name: 'Robin' })]);
    signedIn(BASE_URL, 'p1');
    const other = signedIn(OTHER, 'q1');
    new ProfileLaunchPrefs(storage, () => T0).setMode(OTHER, 'every');
    flow('', () => T0);
    await screen.findByTestId('server-list');
    // The server with Automatic opens its profile; the one with Every time shows its picker.
    fireEvent.click(serverRow(OTHER));
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(other.get()?.profileId).toBeUndefined();
  });

  describe('the "Open automatically?" question', () => {
    /** A TV that never chose a profile: signed in, default setting, nothing offered yet. */
    function newTv() {
      const session = signedIn();
      new ProfileLaunchPrefs(storage).clear(BASE_URL);
      return session;
    }

    it('comes once after the first pick with the default; Yes stores Automatic for this server', async () => {
      serveData(BASE_URL, [alex, sam]);
      newTv();
      const first = flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      const dialog = await screen.findByTestId('launch-offer');
      expect(dialog).toHaveTextContent('Open Alex automatically next time?');
      expect(stored().mode).toBe('every');
      fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
      await waitFor(() => expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument());
      expect(stored()).toMatchObject({ mode: 'automatic', lastProfileId: 'p1', offered: true });
      first.unmount();

      // Restart: the profile opens by itself.
      flow('', () => T0 + 5000);
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(screen.queryByTestId('profile-list')).not.toBeInTheDocument();
    });

    it('No keeps Every time and the question does not come again', async () => {
      serveData(BASE_URL, [alex, sam]);
      newTv();
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      await screen.findByTestId('launch-offer');
      fireEvent.click(screen.getByRole('button', { name: 'No' }));
      await waitFor(() => expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument());
      expect(stored()).toMatchObject({ mode: 'every', offered: true });

      // Switch profile and pick again: no second question.
      fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument();
    });

    it('Back answers No', async () => {
      serveData(BASE_URL, [alex, sam]);
      newTv();
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      await screen.findByTestId('launch-offer');
      fireEvent.keyDown(window, { keyCode: 461 });
      await waitFor(() => expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument());
      await restoreDelayPassed();
      expect(getCurrentFocusKey()).toBe('shell-tab-home');
      expect(stored().mode).toBe('every');
    });

    it('does not come for a PIN profile, which never opens by itself', async () => {
      serveData(BASE_URL, [alex, sam]);
      newTv();
      server.use(
        http.post(`${BASE_URL}/api/v2/profiles/p2/verify-pin`, () =>
          HttpResponse.json({ valid: true, expires_at: null, profile_token: 'pvt_1' }),
        ),
      );
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
      await screen.findByTestId('pin-entry');
      for (const d of '1234') fireEvent.keyDown(window, { key: d, keyCode: 48 + Number(d) });
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument();
      expect(stored()).toMatchObject({ lastProfileId: 'p2', lastProfileHasPin: true });
    });

    it('also comes for a kids profile, which opens by itself like any other without a PIN', async () => {
      serveData(BASE_URL, [alex, mia]);
      newTv();
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Mia/ }));
      expect(await screen.findByTestId('launch-offer')).toHaveTextContent('Open Mia');
    });

    it('does not come when the account has a single profile that opens without a question', async () => {
      serveData(BASE_URL, [alex]);
      newTv();
      flow('', () => T0);
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument();
      // The pick is still remembered for the picker's start.
      expect(stored()).toMatchObject({ lastProfileId: 'p1', offered: false });
    });

    it('does not come when the mode is not the default any more', async () => {
      serveData(BASE_URL, [alex, sam]);
      newTv();
      // A timed mode that was never offered: only the default (Every time) gets the question.
      storage.set(
        'chute.profileLaunch.v1.' + BASE_URL,
        JSON.stringify({
          v: 1,
          record: {
            mode: 'hour',
            lastProfileId: null,
            lastProfileHasPin: false,
            lastUsedAt: null,
            offered: false,
          },
        }),
      );
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
      expect(screen.queryByTestId('launch-offer')).not.toBeInTheDocument();
    });
  });

  describe('the avatar menu', () => {
    async function openMenu() {
      fireEvent.click(await screen.findByRole('button', { name: /Profile menu for/ }));
      await screen.findByTestId('avatar-menu');
    }

    it('"Profile at launch" stores the choice for this server only', async () => {
      serveData(BASE_URL, [alex]);
      serveData(OTHER, [alex]);
      usedAt('automatic');
      signedIn(OTHER, 'p1');
      registry.touch(BASE_URL);
      // Only one server shown at launch: remove the other from the list view by opening BASE directly.
      flow('', () => T0);
      await screen.findByTestId('server-list');
      fireEvent.click(serverRow(BASE_URL));
      await screen.findByRole('button', { name: /Title of/ });
      await openMenu();
      expect(screen.getByTestId('launch-value')).toHaveTextContent('Automatic');
      fireEvent.click(screen.getByRole('menuitem', { name: /Profile at launch/ }));
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /After 12 hours/ }));
      expect(stored(BASE_URL).mode).toBe('halfday');
      expect(stored(OTHER).mode).toBe('automatic');
      // The menu shows the new value at once.
      await waitFor(() =>
        expect(screen.getByTestId('launch-value')).toHaveTextContent('After 12 hours'),
      );
    });

    it('choosing a mode in the menu answers the open question', async () => {
      serveData(BASE_URL, [alex, sam]);
      signedIn();
      new ProfileLaunchPrefs(storage).clear(BASE_URL);
      flow('', () => T0);
      fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
      await screen.findByTestId('launch-offer');
      fireEvent.click(screen.getByRole('button', { name: 'No' }));
      await openMenu();
      fireEvent.click(screen.getByRole('menuitem', { name: /Profile at launch/ }));
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /Automatic/ }));
      expect(stored()).toMatchObject({ mode: 'automatic', offered: true });
    });
  });

  describe('kids profile', () => {
    it('has no Switch server and no Sign out, and Switch profile to a PIN profile asks for the PIN', async () => {
      serveData(BASE_URL, [alex, sam, mia]);
      usedAt('automatic', { profile: { id: 'p3', has_pin: false } });
      flow('', () => T0);
      await screen.findByRole('button', { name: /Title of/ });
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Profile menu for Mia' })).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
      await screen.findByTestId('avatar-menu');
      expect(screen.queryByRole('menuitem', { name: 'Switch server' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Sign out' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Switch profile' }));
      fireEvent.click(await screen.findByRole('button', { name: /Sam/ }));
      expect(await screen.findByTestId('pin-entry')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Title of/ })).not.toBeInTheDocument();
    });
  });

  it('stamps the use every five minutes while a profile is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      serveData(BASE_URL, [alex]);
      usedAt('hour');
      let clock = T0 + 1000;
      flow('', () => clock);
      await screen.findByRole('button', { name: /Title of/ });
      clock = T0 + 5 * 60_000 + 1000;
      act(() => {
        vi.advanceTimersByTime(5 * 60_000);
      });
      expect(stored().lastUsedAt).toBe(clock);
    } finally {
      vi.useRealTimers();
    }
  });

  it('removing a server forgets its launch setting', async () => {
    serveData(BASE_URL, [alex]);
    serveData(OTHER, [alex]);
    signedIn(BASE_URL, 'p1');
    signedIn(OTHER, 'p1');
    flow();
    await screen.findByTestId('server-list');
    // The server used last is the first row.
    expect(storage.get('chute.profileLaunch.v1.' + OTHER)).not.toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove/ })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(registry.get(OTHER)).toBeNull());
    expect(storage.get('chute.profileLaunch.v1.' + OTHER)).toBeNull();
    expect(storage.get('chute.profileLaunch.v1.' + BASE_URL)).not.toBeNull();
  });
});

describe('FlowApp boot view', () => {
  const alex = profile({ id: 'p1', name: 'Alex' });
  const sam = profile({ id: 'p2', name: 'Sam', has_pin: true, is_primary: false });
  const mia = profile({ id: 'p3', name: 'Mia', is_primary: false });
  let boot: HTMLElement;

  // The page's static boot view, beside the app root as in index.html.
  beforeEach(() => {
    boot = document.createElement('div');
    boot.id = 'boot';
    document.body.append(boot);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    boot.remove();
  });

  /** Through the app root: it settles the boot view once the first screen is committed. */
  const bootFlow = () =>
    renderApp(<AppRoot launch={{}} registry={registry} device={testDevice} storage={storage} />);

  /** The session's profile at each moment the boot view is taken out of the document. */
  function watchRemoval() {
    const seen: (string | undefined)[] = [];
    const remove = Element.prototype.remove;
    vi.spyOn(Element.prototype, 'remove').mockImplementation(function (this: Element) {
      if (this.id === 'boot') seen.push(registry.session(BASE_URL).get()?.profileId);
      remove.call(this);
    });
    return seen;
  }

  const bootNow = () => document.getElementById('boot');

  /** Answers the profiles request only when the returned function is called. */
  function holdProfiles(items: ReturnType<typeof profile>[]) {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    server.use(
      http.get(`${BASE_URL}/api/v2/profiles`, async () => {
        await gate;
        return HttpResponse.json(profileCollection(items));
      }),
    );
    return open;
  }

  it('stays, as the same node, while the remembered profile is awaited and opened, and goes with the shell', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn(BASE_URL, 'p1');
    const open = holdProfiles([alex, mia]);
    bootFlow();
    expect(await screen.findByRole('status', { name: 'Loading profiles …' })).toBeInTheDocument();
    expect(bootNow()).toBe(boot);
    open();
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(bootNow()).toBeNull();
  });

  it('is still up in the commit that renders the resume cue, and goes only when the screen is left', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn(BASE_URL, 'p1');
    // Home waits, so the shell's own skeletons are all there is to see once the profile is open.
    server.use(http.get(`${BASE_URL}/api/v2/home/sections`, () => new Promise(() => {})));
    const profileAtRemoval = watchRemoval();
    bootFlow();
    await waitFor(() => expect(bootNow()).toBeNull());
    // Removed once the profile was opened, not in the commit that showed the resume skeleton.
    expect(profileAtRemoval).toEqual(['p1']);
  });

  it('stays while the only profile is selected by itself, and goes with the shell', async () => {
    serveData(BASE_URL, [alex]);
    signedIn();
    const profileAtRemoval = watchRemoval();
    const open = holdProfiles([alex]);
    bootFlow();
    expect(await screen.findByRole('status', { name: 'Loading profiles …' })).toBeInTheDocument();
    expect(bootNow()).toBe(boot);
    open();
    expect(await screen.findByRole('button', { name: /Title of/ })).toBeInTheDocument();
    expect(bootNow()).toBeNull();
    // Taken out once the profile was selected, not in the commit that showed the cue.
    expect(profileAtRemoval).toEqual(['p1']);
  });

  it('goes at once when the profiles cannot be read: the error and Try again are seen', async () => {
    serveData(BASE_URL, [alex]);
    signedIn();
    server.use(
      http.get(`${BASE_URL}/api/v2/profiles`, () =>
        HttpResponse.json(problem('internal', 500), { status: 500 }),
      ),
    );
    bootFlow();
    expect(await screen.findByTestId('error-state')).toBeInTheDocument();
    expect(bootNow()).toBeNull();
  });

  it('goes when the remembered profile has a PIN: the list shows, and a PIN entry after it', async () => {
    serveData(BASE_URL, [sam, alex]);
    signedIn(BASE_URL, 'p2');
    bootFlow();
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(bootNow()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Sam/ }));
    expect(await screen.findByTestId('pin-entry')).toBeInTheDocument();
  });

  it('goes when several profiles and no remembered one show the list', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn();
    bootFlow();
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(bootNow()).toBeNull();
  });

  it('goes when the account has no profile', async () => {
    serveData(BASE_URL, []);
    signedIn();
    bootFlow();
    expect(await screen.findByText('This account has no profile.')).toBeInTheDocument();
    expect(bootNow()).toBeNull();
  });

  it('goes with the first render when a screen other than the profiles opens first', async () => {
    registry.add(BASE_URL);
    bootFlow();
    await screen.findByTestId('signin-screen');
    expect(bootNow()).toBeNull();
  });

  it('goes with the first render on the add-server screen', async () => {
    bootFlow();
    await screen.findByTestId('server-screen');
    expect(bootNow()).toBeNull();
  });

  it('does not come back: a later profile screen shows without it', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn();
    bootFlow();
    fireEvent.click(await screen.findByRole('button', { name: /Alex/ }));
    await screen.findByRole('button', { name: /Title of/ });
    fireEvent.click(screen.getByRole('button', { name: /Profile menu for/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Switch profile' }));
    expect(await screen.findByTestId('profile-list')).toBeInTheDocument();
    expect(bootNow()).toBeNull();
  });

  it('any key during the wait removes it first, so the key acts in plain sight', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn(BASE_URL, 'p1');
    const open = holdProfiles([alex, mia]);
    bootFlow();
    expect(await screen.findByRole('status', { name: 'Loading profiles …' })).toBeInTheDocument();
    expect(bootNow()).toBe(boot);
    // Back on the root asks to exit; the question must not open out of sight.
    const seen: (HTMLElement | null)[] = [];
    window.addEventListener('keydown', () => seen.push(bootNow()));
    fireEvent.keyDown(window, { keyCode: 461 });
    expect(seen).toEqual([null]);
    expect(await screen.findByTestId('exit-dialog')).toBeInTheDocument();
    open();
  });

  it('removes it before a key reaches the screen, whatever bubbles from the focused element', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn(BASE_URL, 'p1');
    const open = holdProfiles([alex, mia]);
    bootFlow();
    expect(await screen.findByRole('status', { name: 'Loading profiles …' })).toBeInTheDocument();
    // A bubbling listener below the window stands for the screen's own key handling.
    const seen: (HTMLElement | null)[] = [];
    const onKey = () => seen.push(bootNow());
    document.addEventListener('keydown', onKey);
    fireEvent.keyDown(document.body, { keyCode: 39 });
    document.removeEventListener('keydown', onKey);
    expect(seen).toEqual([null]);
    open();
  });

  it('leaves no key listener behind once it is gone', async () => {
    serveData(BASE_URL, [alex, mia]);
    signedIn(BASE_URL, 'p1');
    const open = holdProfiles([alex, mia]);
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    bootFlow();
    expect(await screen.findByRole('status', { name: 'Loading profiles …' })).toBeInTheDocument();
    const keyCalls = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === 'keydown');
    const listener = keyCalls(added).find(([, , capture]) => capture === true)![1];
    fireEvent.keyDown(window, { keyCode: 39 });
    expect(removed.mock.calls).toContainEqual(['keydown', listener, true]);
    open();
  });
});
