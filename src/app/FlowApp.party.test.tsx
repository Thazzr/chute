// How long the app is in a Watch Party: from entering its room until the room's page is off the
// stack, whichever way it goes. In place of the shell stands the page that enters a room.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../api/session';
import { ProfileLaunchPrefs } from '../features/profiles/launchPrefs';
import { watchPartyRoomKey, type WatchPartyRoom } from '../features/watchParty/queries';
import { WatchPartyScreen } from '../features/watchParty/WatchPartyScreen';
import { I18nProvider } from '../i18n';
import { getPlatform, setPlatformForTests, writeProfileEntry } from '../platform';
import { account, BASE_URL } from '../test/apiFixtures';
import { FakeSocket } from '../test/fakeSocket';
import { profile, profileCollection } from '../test/flowFixtures';
import { itemDetail } from '../test/detailFixtures';
import { KEY, pressKey } from '../test/keys';
import { partyRoom, roomTicket } from '../test/partyFixtures';
import { playbackCapabilities } from '../test/playbackFixtures';
import { testDevice } from '../test/renderFlow';
import { FlowApp } from './FlowApp';
import type { PlayerRoom, RoomPlayer } from '../playback/room';
import { clearInstallationCache } from '../playback/session/startSession';
import { useBackHandler, useNavigator, type NavApi } from './nav';
import { createQueryClient, SCREEN_CACHE_MS } from './queryClient';
import { ServerRegistry, serverRecordKey } from './servers';
import type { ShellScreenProps } from './shell';

const PARTY = `${BASE_URL}/api/v2/watch-together`;
const roomKey = (roomId: string) => watchPartyRoomKey(BASE_URL, 'p1', roomId);

let nav: NavApi<{ name: string; roomId?: string }>;
vi.mock('./shell', async (original) => ({
  ...(await original<typeof import('./shell')>()),
  ShellScreen: ({ onEnterRoom }: ShellScreenProps) => {
    nav = useNavigator();
    return <WatchPartyScreen onEnterRoom={onEnterRoom} />;
  },
}));

/** What the player that is open was given, and how many were opened. */
let player: { contentId: string; room: PlayerRoom; onExit: () => void; onEnded?: () => void };
let opened: number;
/** Where the latest of them starts, which a player reads once. */
let opensAt: number;
/** What each of them was ever asked to play. */
let titles: Set<string>[];
vi.mock('../playback/PlayerScreen', async () => {
  const { useState } = await import('react');
  return {
    PlayerScreen: (props: typeof player) => {
      player = props;
      const [count] = useState(() => {
        opensAt = props.room.position;
        return (opened += 1);
      });
      (titles[count] ??= new Set()).add(props.contentId);
      useBackHandler(props.onExit);
      return (
        <p data-testid="player" data-count={count}>
          {props.room.cue} {props.room.notice}
        </p>
      );
    },
  };
});

// As the development build runs, where whatever mounts is unmounted and mounted again at once.
configure({ reactStrictMode: true });

const server = setupServer();
beforeAll(() => server.listen());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  server.resetHandlers();
});
afterAll(() => server.close());

let tickets: string[];
let relaunch: (params: Record<string, unknown>) => void;
/** What the app has stored, by the platform's plain storage and the registry. */
let stored: Map<string, string>;
beforeEach(() => {
  tickets = [];
  stored = new Map();
  opened = 0;
  titles = [];
  const handlers = new Set<typeof relaunch>();
  relaunch = (params) => handlers.forEach((handler) => handler(params));
  setPlatformForTests({
    ...getPlatform(),
    storage: {
      get: (key) => stored.get(key) ?? null,
      set: (key, value) => void stored.set(key, value),
      remove: (key) => void stored.delete(key),
    },
    onRelaunch: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  });
  const answer = (room_id: string): WatchPartyRoom => ({
    room: partyRoom({ room_id }),
    room_access_token: `proof of ${room_id}`,
  });
  server.use(
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(profileCollection([profile({ id: 'p1' })])),
    ),
    http.post(`${PARTY}/join`, () => HttpResponse.json(answer('room-1'))),
    http.get(`${PARTY}/rooms/:id`, ({ params }) => HttpResponse.json(answer(String(params.id)))),
    http.post(`${PARTY}/rooms/:id/ws-ticket`, ({ params }) => {
      tickets.push(String(params.id));
      return HttpResponse.json(roomTicket(`one-use-${tickets.length}`));
    }),
    // Whatever else the app asks for has nothing to do with the party.
    http.all(`${BASE_URL}/*`, () => new HttpResponse(null, { status: 404 })),
  );
});

/** Lets the newest connection in, and what it tells reach the page. */
async function connected(roomId: string) {
  await waitFor(() => expect(tickets.at(-1)).toBe(roomId));
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(tickets.length));
  const socket = FakeSocket.last();
  await act(async () => {
    socket.open();
    socket.receive({ type: 'snapshot', room: partyRoom({ room_id: roomId }) });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return socket;
}

/** Opens the app and joins room-1 by its code. */
async function joinParty() {
  const { storage } = getPlatform();
  const registry = new ServerRegistry(storage);
  registry.add(BASE_URL);
  const prefs = new ProfileLaunchPrefs(storage);
  prefs.setMode(BASE_URL, 'automatic');
  prefs.recordPick(BASE_URL, { id: 'p1', has_pin: false });
  const session = registry.session(BASE_URL);
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const queryClient = createQueryClient();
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
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'QWERTY' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  const socket = await connected('room-1');
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
  return { queryClient, session, socket };
}

it('stays in the party however long another screen covers its room, and the page is as it was after Back', async () => {
  const { socket } = await joinParty();
  await pressKey(KEY.right);
  await pressKey(KEY.right);
  expect(screen.getByRole('button', { name: 'End room' })).toHaveFocus();
  vi.useFakeTimers();
  act(() => nav.push({ name: 'watchTonight' }));
  expect(screen.queryByTestId('party-room')).toBeNull();
  // Longer than what a page has read is kept without it. What happened in the room is there on return.
  await act(() => vi.advanceTimersByTimeAsync(SCREEN_CACHE_MS + 1000));
  vi.useRealTimers();
  act(() =>
    socket.receive({ type: 'snapshot', room: partyRoom({ generation: 6, member_count: 4 }) }),
  );
  await pressKey(KEY.back);
  expect(screen.getByText('Live · 4 here')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'End room' })).toHaveFocus());
  expect(socket.readyState).toBe(1);
  expect(tickets).toEqual(['room-1']);
});

it.each<[string, (app: { session: Session; socket: FakeSocket }) => unknown]>([
  ['Back on its page', () => pressKey(KEY.back)],
  ['the server locks the profile', ({ session }) => act(() => session.lockProfile())],
  ['the session ends', ({ session }) => act(() => session.signOut())],
  ['the app is launched again on a title', () => act(() => relaunch({ title: 'm1' }))],
  [
    'the page has failed and is closed',
    async ({ socket }) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const nameless = [{ profile_id: 'p2' }];
      await act(async () => {
        socket.receive({
          type: 'snapshot',
          room: { ...partyRoom({ generation: 6 }), members: nameless },
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(screen.getByTestId('failure')).toBeInTheDocument();
      await pressKey(KEY.back);
    },
  ],
])('leaves the party for good when %s', async (_, happens) => {
  const { queryClient, session, socket } = await joinParty();
  await happens({ session, socket });
  // With what was read of it beside the room itself, its suggestions.
  const read = () => queryClient.getQueryCache().findAll({ queryKey: roomKey('room-1') });
  await waitFor(() => expect(read()).toEqual([]));
  expect(screen.queryByTestId('party-room')).toBeNull();
  expect(socket.readyState).toBe(3);
  const kept = [
    ...queryClient.getQueryCache().getAll(),
    ...queryClient.getMutationCache().getAll(),
  ];
  expect(JSON.stringify(kept.map(({ state }) => state))).not.toContain('proof of');
  expect(tickets).toEqual(['room-1']);
});

it('is back on the page of the room when the room ends while a title is chosen', async () => {
  const { socket } = await joinParty();
  act(() => nav.push({ name: 'partyPicker', roomId: 'room-1' }));
  act(() => nav.push({ name: 'partyTitle', roomId: 'room-1' }));
  expect(screen.getByTestId('party-choice')).toBeInTheDocument();
  act(() => socket.receive({ type: 'room_closed' }));
  expect(screen.getByRole('heading', { name: 'The room has ended' })).toBeInTheDocument();
  await pressKey(KEY.enter);
  expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
});

it('leaves the first room when a second one is entered', async () => {
  const { queryClient, socket: first } = await joinParty();
  act(() => first.receive({ type: 'room_closed' }));
  expect(screen.getByRole('heading', { name: 'The room has ended' })).toBeInTheDocument();
  queryClient.setQueryData<WatchPartyRoom>(roomKey('room-2'), {
    room: partyRoom({ room_id: 'room-2' }),
    room_access_token: 'proof of room-2',
  });
  act(() => nav.push({ name: 'partyRoom', roomId: 'room-2' }));
  const second = await connected('room-2');
  expect(first.readyState).toBe(3);
  expect(queryClient.getQueryData(roomKey('room-1'))).toBeUndefined();
  // The end of the first room is not the second one's.
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
  expect(second.readyState).toBe(1);
  expect(tickets).toEqual(['room-1', 'room-2']);
});

/** Tells the app of the room while it plays its nth title. */
const plays = (socket: FakeSocket, title: number, changes: Parameters<typeof partyRoom>[0] = {}) =>
  act(async () => {
    socket.receive({
      type: 'snapshot',
      room: partyRoom({
        generation: 5 + title,
        selection_revision: title,
        phase: 'playing',
        playback_state: 'playing',
        is_paused: false,
        selected_content_id: `m${title}`,
        selected_file_id: `file-${title}`,
        ...changes,
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

it('opens a player for every title the room plays, once, from any page of the party, until it plays no more', async () => {
  const { socket } = await joinParty();
  act(() => nav.push({ name: 'partyPicker', roomId: 'room-1' }));
  await plays(socket, 2, { anchor_position_seconds: 1000 });
  const first = screen.getByTestId('player').dataset.count;
  expect(player.contentId).toBe('m2');
  expect(player.room.fileId).toBe('file-2');
  expect(player.room.position).toBeGreaterThanOrEqual(1000);
  expect(player.room.position).toBeLessThan(1002);

  await pressKey(KEY.back);
  const along = screen.getByRole('button', { name: 'Watch along' });
  await waitFor(() => expect(along).toHaveFocus());
  await plays(socket, 2, { generation: 8, anchor_position_seconds: 1100 });
  expect(screen.queryByTestId('player')).toBeNull();
  // The room has gone on by the time one comes back.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
  await pressKey(KEY.enter);
  expect(opensAt).toBeGreaterThanOrEqual(1160);
  vi.useRealTimers();
  const second = screen.getByTestId('player').dataset.count;
  expect(second).not.toBe(first);

  // The next title is there in place of this one, and Back from it leads to the room as well.
  await plays(socket, 4);
  expect(screen.getByTestId('player').dataset.count).not.toBe(second);
  expect(player).toMatchObject({ contentId: 'm4', room: { fileId: 'file-4' } });
  // None of them has started a stream for the title of another one.
  titles.forEach((played) => expect(played.size).toBe(1));
  await plays(socket, 5, { phase: 'lobby', playback_state: 'idle' });
  expect(screen.queryByTestId('player')).toBeNull();
  expect(screen.getByTestId('party-room')).toBeInTheDocument();

  await plays(socket, 6);
  act(() => socket.receive({ type: 'connection_replaced' }));
  expect(screen.queryByTestId('player')).toBeNull();
  // The party goes on, on another device: it can be joined again from the start page.
  expect([...stored.values()].join()).toContain('QWERTY');
  await pressKey(KEY.enter);
  const again = await connected('room-1');
  await plays(again, 6, { generation: 12 });
  expect(screen.getByTestId('player')).toBeInTheDocument();
  // Leaving the party takes the player with it.
  act(() => relaunch({ title: 'm1' }));
  expect(screen.queryByTestId('player')).toBeNull();
  await waitFor(() => expect(again.readyState).toBe(3));
});

const count = () => screen.getByTestId('player').dataset.count;

/** A player far from where any room is, that tells what it is made to do. */
const ledPlayer = (does: (call: string) => void): RoomPlayer => ({
  position: 1000,
  paused: true,
  ended: false,
  seeking: false,
  hasMedia: true,
  duration: 5400,
  delivery: 'direct',
  canReach: () => true,
  play: () => does('play'),
  pause: () => does('pause'),
  prepared: false,
  begin: () => does('begin'),
  seek: (to) => does(`seek ${to}`),
});

it('closes the player when the server refuses the room, whose page tells why', async () => {
  const { queryClient, socket } = await joinParty();
  await plays(socket, 2);
  expect(screen.getByTestId('player')).toBeInTheDocument();
  server.use(http.get(`${PARTY}/rooms/:id`, () => new HttpResponse(null, { status: 404 })));
  await act(() => queryClient.invalidateQueries({ queryKey: roomKey('room-1') }));
  expect(
    await screen.findByRole('heading', { name: 'That watch party is no longer available' }),
  ).toBeInTheDocument();
  expect(screen.queryByTestId('player')).toBeNull();
});

/** What the app asks the server for once it does not play the room's file here. */
function servesVersions(answer: () => Response, features = ['watch_party_source_fallback_v1']) {
  const asked: unknown[] = [];
  clearInstallationCache();
  server.use(
    http.get(`${BASE_URL}/api/v2/playback/capabilities`, () =>
      HttpResponse.json(playbackCapabilities({ features: ['sequenced_progress_v1', ...features] })),
    ),
    http.post(`${PARTY}/rooms/room-1/source-fallback`, async ({ request }) => {
      asked.push([await request.json(), request.headers.get('X-Room-Token')]);
      return answer();
    }),
  );
  return asked;
}
const sameTitle = (file: string) => ({ selected_content_id: 'm2', selected_file_id: file });

it('goes on with another version of a file that does not play here, and says so once', async () => {
  const { socket } = await joinParty();
  await plays(socket, 2);
  const room = partyRoom({
    phase: 'playing',
    selection_revision: 3,
    generation: 8,
    ...sameTitle('smaller'),
  });
  const asked = servesVersions(() => HttpResponse.json({ room, room_access_token: 'proof' }));
  expect(player.room.replace('adaptation_exhausted')).toBeUndefined();
  const before = count();
  await act(async () => expect(await player.room.replace('transcoding_disabled')).toBe(true));
  expect(asked).toEqual([
    [
      { selection_revision: 2, failed_file_id: 'file-2', reason: 'transcoding_disabled' },
      'proof of room-1',
    ],
  ]);
  await waitFor(() => expect(count()).not.toBe(before));
  expect(player.room.fileId).toBe('smaller');
  expect(screen.getByTestId('player')).toHaveTextContent('Playing another version.');

  // Whoever plays it is told, whoever has asked. Another title, or the same file again, is no such thing.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await plays(socket, 4, sameTitle('smallest'));
  expect(screen.getByTestId('player')).toHaveTextContent('Playing another version.');
  act(() => vi.advanceTimersByTime(4000));
  expect(screen.getByTestId('player')).not.toHaveTextContent('Playing another version.');
  await plays(socket, 5, sameTitle('smallest'));
  expect(screen.getByTestId('player')).not.toHaveTextContent('Playing another version.');
  await plays(socket, 6);
  expect(screen.getByTestId('player')).not.toHaveTextContent('Playing another version.');
});

it.each<[string, number, () => Response, string[]?]>([
  ['there is no other version', 1, () => new HttpResponse(null, { status: 409 })],
  ['the server cannot look for one', 0, () => HttpResponse.error(), []],
  [
    'the room has not changed',
    1,
    () => HttpResponse.json({ room: partyRoom({ selection_revision: 2 }) }),
  ],
  ['the request fails', 3, () => new HttpResponse(null, { status: 503 })],
])('stays with the file when %s, which is asked once', async (_, requests, answer, features) => {
  const { socket } = await joinParty();
  await plays(socket, 2);
  const asked = servesVersions(answer, features);
  const before = count();
  for (const reason of [
    'no_alternate_version',
    'hdr_transcode_unsupported',
    'subtitle_conversion_unsupported',
  ])
    await act(async () => expect(await player.room.replace(reason)).toBe(false));
  // Only a request that came to nothing is made again.
  expect(asked).toHaveLength(requests);
  expect(count()).toBe(before);
});

it('shows each notice for its full time', async () => {
  const { socket } = await joinParty();
  await plays(socket, 2);
  act(() => player.room.join(ledPlayer(() => undefined)).attach('s1'));
  vi.useFakeTimers();
  const did = (action: string) =>
    act(() =>
      socket.receive({
        type: 'room_activity',
        event_id: action,
        actor_name: 'Mia',
        action,
        position_seconds: 0,
      }),
    );
  did('pause');
  act(() => vi.advanceTimersByTime(3000));
  did('play');
  act(() => vi.advanceTimersByTime(3900));
  expect(screen.getByTestId('player')).toHaveTextContent('Mia plays on');
  act(() => vi.advanceTimersByTime(200));
  expect(screen.getByTestId('player')).not.toHaveTextContent('Mia');
});

/** The clock of the server becomes known before there is a player, or after. */
it.each([
  ['tells what was skipped', true, ['skip_intro', 'skip_recap'], 'before'],
  ['does not where the server cannot hear it', false, [undefined, undefined], 'after'],
])(
  'has the room lead the player from the first word on, and %s',
  async (_, party_upgrades, [intro, recap], clock) => {
    server.use(
      http.get(`${PARTY}/capabilities`, () =>
        HttpResponse.json({ state: 'available', allowed: true, party_upgrades }),
      ),
    );
    const { socket } = await joinParty();
    const now = new Date().toISOString();
    // It can do nothing without it.
    const tellClock = () =>
      act(() => socket.receive({ type: 'pong', client_sent_at: now, server_sent_at: now }));
    if (clock === 'before') tellClock();
    await plays(socket, 2, { attached_session_id: 's1' });

    const calls: string[] = [];
    const led = ledPlayer((call) => calls.push(call));
    const sent = () => socket.sent.map((frame) => JSON.parse(frame) as Record<string, unknown>);
    const asked = () => sent().filter(({ type }) => type === 'transport_request');
    const command = (position_seconds: number) =>
      act(async () => {
        socket.receive({
          type: 'transport_command',
          command: {
            command_id: `to ${position_seconds}`,
            session_id: 's1',
            selection_revision: 2,
            action: 'play',
            position_seconds,
            execute_at: now,
            playback_state: 'playing',
          },
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    const join = () => {
      let lead!: ReturnType<PlayerRoom['join']>;
      act(() => {
        lead = player.room.join(led);
        lead.attach('s1');
      });
      return lead;
    };
    const first = join();
    if (clock === 'after') tellClock();
    expect(sent()).toContainEqual({ type: 'attach_session', session_id: 's1' });
    // Far from where the room is, it goes there, which takes longer than a viewer wonders about.
    await command(2000);
    expect(calls.some((call) => call.startsWith('seek'))).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(screen.getByTestId('player')).not.toHaveTextContent('Catching up');
    await waitFor(() => expect(screen.getByTestId('player')).toHaveTextContent('Catching up …'), {
      timeout: 2000,
    });

    first.pause();
    first.seek(300, 'intro');
    first.seek(400, 'recap');
    first.seek(5300, 'credits');
    expect(asked().map((one) => [one.action, one.position_seconds, one.intent])).toEqual([
      ['pause', undefined, undefined],
      ['seek', 300, intro],
      ['seek', 400, recap],
      ['seek', 5300, undefined],
    ]);

    // A viewing that goes on after its end is led anew, and the one before hears nothing more.
    act(() => first.stop());
    calls.length = 0;
    await command(2100);
    expect(calls).toEqual([]);
    const second = join();
    await command(2200);
    expect(calls.some((call) => call.startsWith('seek'))).toBe(true);

    // What is shown is what the room does, and why a wish did not get there.
    expect(player.room.paused).toBe(false);
    await plays(socket, 2, {
      generation: 8,
      is_paused: true,
      playback_state: 'paused',
      attached_session_id: 's1',
      self_can_control_transport: false,
      self_can_seek: false,
    });
    expect(player.room.paused).toBe(true);
    act(() => second.play());
    expect(screen.getByTestId('player')).toHaveTextContent('Only the host can do that here.');
    act(() => socket.drop());
    act(() => second.seek(500));
    expect(screen.getByTestId('player')).toHaveTextContent('No connection to the party.');
    expect(asked()).toHaveLength(4);
    act(() => second.stop());
  },
);

/** What a room says of the next episode, which starts in `seconds` by its own clock. */
const SERVER_AHEAD_MS = -90_000;
const serverTime = (seconds: number) =>
  new Date(Date.now() + SERVER_AHEAD_MS + seconds * 1000).toISOString();
const announced = (seconds: number): Parameters<typeof partyRoom>[0] => ({
  playback_state: 'waiting',
  is_paused: true,
  up_next: {
    transition_id: 't1',
    starts_at: serverTime(seconds),
    ready_count: 1,
    participant_count: 3,
  },
});

/** In a party that plays an episode, on a server that lets it prepare the next one. */
async function watchEpisode(party_upgrades = true) {
  server.use(
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({ state: 'available', allowed: true, party_upgrades }),
    ),
    http.get(`${BASE_URL}/api/v2/catalog/items/:id`, ({ params }) =>
      HttpResponse.json(
        itemDetail({
          content_id: String(params.id),
          type: params.id === 'm1' ? 'movie' : 'episode',
          title: `Part ${String(params.id)}`,
          series_title: 'Northern Light',
          season_number: 1,
          episode_number: 3,
        }),
      ),
    ),
  );
  const app = await joinParty();
  const { socket } = app;
  act(() =>
    socket.receive({
      type: 'pong',
      client_sent_at: new Date().toISOString(),
      server_sent_at: serverTime(0),
    }),
  );
  await plays(socket, 2);
  await waitFor(() => expect(player.onEnded !== undefined).toBe(party_upgrades));
  return app;
}
const next = () => screen.queryByRole('dialog', { name: 'Up next' });

it('shows what comes next over its player, which begins when the room does', async () => {
  const { socket } = await watchEpisode();
  act(() => player.onEnded!());
  expect(screen.getByTestId('player')).toHaveTextContent('Loading …');
  const before = count();
  expect(player.room.preparation()).toBeUndefined();

  await plays(socket, 3, announced(8));
  const prepared = count();
  expect(prepared).not.toBe(before);
  // One, which starts one stream.
  expect(titles.filter((played) => played.has('m3'))).toHaveLength(1);
  expect(player).toMatchObject({ contentId: 'm3', room: { fileId: 'file-3', covered: true } });
  // The player keeps what it was given first, and asks that again when its session is lost.
  const { preparation } = player.room;
  expect(preparation()).toEqual({ room_id: 'room-1', transition_id: 't1' });
  expect(next()).toHaveTextContent('Northern Light');
  expect(await screen.findByText('Part m3')).toBeInTheDocument();
  expect(next()).toHaveTextContent('Starts in 8s');
  expect(next()).toHaveTextContent('1 of 3 ready');

  // After a new connection the server tells of a lobby until it knows what this app can do.
  await plays(socket, 3, { phase: 'lobby', playback_state: 'idle', preparation_pending: true });
  expect(count()).toBe(prepared);

  await waitFor(() => expect(screen.getByRole('button', { name: 'Play now' })).toHaveFocus());
  await pressKey(KEY.enter);
  const asked = socket.frames().filter(({ type }) => type === 'advance_action');
  expect(asked).toMatchObject([{ transition_id: 't1', action: 'play_now' }]);
  act(() => socket.receive({ type: 'party_result', request_id: asked[0]!.request_id, ok: true }));

  // The word comes before the moment.
  await plays(socket, 3, { generation: 9, anchor_updated_at: serverTime(1.6) });
  expect(next()).toHaveTextContent('Starts in 2s');
  await new Promise((resolve) => setTimeout(resolve, 400));
  await pressKey(KEY.enter);
  expect(socket.frames().filter(({ type }) => type === 'advance_action')).toHaveLength(1);
  expect(player.room.covered).toBe(true);
  await waitFor(() => expect(next()).toBeNull(), { timeout: 2000 });
  expect(player.room.covered).toBe(false);
  expect(preparation()).toBeUndefined();
  expect(count()).toBe(prepared);
});

it('lets a guest only see what comes next, and says so when the host’s word is not taken', async () => {
  const { socket } = await watchEpisode();
  await plays(socket, 3, { ...announced(-1), self_can_manage_room: false });
  expect(next()).toHaveTextContent('Starting in a moment');
  expect(screen.queryByRole('button')).toBeNull();

  vi.useFakeTimers({ shouldAdvanceTime: true });
  const room = { ...announced(8), generation: 9 };
  await plays(socket, 3, room);
  for (const seconds of [8, 7, 6, 5]) {
    expect(next()).toHaveTextContent(`Starts in ${seconds}s`);
    act(() => vi.advanceTimersByTime(1000));
  }
  await plays(socket, 3, { ...room, up_next: { ...room.up_next!, ready_count: 2 } });
  expect(next()).toHaveTextContent('2 of 3 ready');

  // It can be called off while the server has not answered yet.
  fireEvent.click(screen.getByRole('button', { name: 'Play now' }));
  act(() => vi.advanceTimersByTime(400));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  const asks = () => socket.frames().filter(({ type }) => type === 'advance_action');
  await waitFor(() => expect(asks()).toHaveLength(2));
  const asked = asks()[1]!;
  expect(asked).toMatchObject({ transition_id: 't1', action: 'cancel' });
  act(() => socket.receive({ type: 'party_result', request_id: asked.request_id, ok: false }));
  expect(await screen.findByRole('alert')).toHaveTextContent("That didn't work. Try again.");
});

it.each<[string, boolean, (socket: FakeSocket) => unknown]>([
  ['Back', true, () => pressKey(KEY.back)],
  [
    'the app goes into the background',
    true,
    () => {
      const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
      state.mockRestore();
    },
  ],
  [
    'the host calls it off',
    false,
    (socket) => plays(socket, 4, { phase: 'lobby', playback_state: 'idle' }),
  ],
])('leaves what was prepared for the page of the room when %s', async (_, goesOn, happens) => {
  const { socket } = await watchEpisode();
  await plays(socket, 3, announced(8));
  await act(async () => void (await happens(socket)));
  expect(screen.queryByTestId('player')).toBeNull();
  expect(next()).toBeNull();
  expect(screen.getByTestId('party-room')).toBeInTheDocument();
  // Not even for a moment is there a player for what nobody watches yet.
  expect(player.contentId).toBe('m3');
  if (!goesOn) return;
  // Neither the countdown nor its end takes the viewer back.
  await plays(socket, 3, { ...announced(5), generation: 9 });
  await plays(socket, 3, { generation: 10 });
  expect(screen.queryByTestId('player')).toBeNull();
});

it('waits after an episode for what the room says, but not for ever', async () => {
  const { socket } = await watchEpisode();
  // A film has nothing that follows it.
  await plays(socket, 3, { selected_content_id: 'm1' });
  expect(player.onEnded).toBeUndefined();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await plays(socket, 4);
  await waitFor(() => expect(player.onEnded).toBeDefined());
  act(() => vi.advanceTimersByTime(15_000));
  expect(screen.getByTestId('player')).toBeInTheDocument();
  act(() => player.onEnded!());
  act(() => vi.advanceTimersByTime(9000));
  expect(screen.getByTestId('player')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1100));
  expect(screen.queryByTestId('player')).toBeNull();
});

it('leaves at the end of an episode where the server cannot prepare the next', async () => {
  const { socket } = await watchEpisode(false);
  expect(player.onEnded).toBeUndefined();
  expect(socket.frames().some(({ type }) => type === 'party_features')).toBe(false);
});

const recent = () =>
  within(screen.getByRole('group', { name: 'Recent parties' }))
    .getAllByRole('button')
    .map((button) => button.textContent);

it('offers the parties of the last day again, the newest first, by their code and last title', async () => {
  const { socket } = await joinParty();
  server.use(
    http.get(`${BASE_URL}/api/v2/catalog/items/:id`, ({ params }) =>
      HttpResponse.json(itemDetail({ content_id: String(params.id), title: `Film ${params.id}` })),
    ),
    http.post(`${PARTY}/join`, async ({ request }) => {
      const { code } = (await request.json()) as { code: string };
      const room = partyRoom({ room_id: `room-${code}`, code });
      return HttpResponse.json({ room, room_access_token: `proof of ${code}` });
    }),
  );
  await plays(socket, 2);
  await waitFor(() => expect([...stored.values()].join()).toContain('Film m2'));
  await plays(socket, 3, { selected_content_id: undefined, phase: 'lobby' });
  expect([...stored.values()].join()).not.toContain('proof');
  await pressKey(KEY.back);
  expect(recent()).toEqual(['QWERTYFilm m2']);

  for (const code of ['B', 'C', 'D', 'C']) {
    fireEvent.change(screen.getByRole('textbox'), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('heading', { name: `Room code ${code}` })).toBeInTheDocument();
    await pressKey(KEY.back);
  }
  expect(recent()).toEqual(['C', 'D', 'B']);
  expect(screen.queryByText('How it works')).toBeNull();

  act(() => nav.push({ name: 'watchTonight' }));
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 24 * 3_600_000 });
  await pressKey(KEY.back);
  expect(screen.queryByText('Recent parties')).toBeNull();
  expect(screen.getByText('How it works')).toBeInTheDocument();
});

it.each<[string, (socket: FakeSocket) => unknown]>([
  ['the room ends', (socket) => act(() => socket.receive({ type: 'room_closed' }))],
  [
    'the server lets the app in no more',
    (socket) => {
      server.use(
        http.post(`${PARTY}/rooms/:id/ws-ticket`, () => new HttpResponse(null, { status: 403 })),
      );
      act(() => socket.drop());
    },
  ],
  [
    'its host ends it',
    async () => {
      server.use(http.delete(`${PARTY}/rooms/:id`, () => new HttpResponse(null, { status: 204 })));
      fireEvent.click(screen.getByRole('button', { name: 'End room' }));
      fireEvent.click(await screen.findByRole('button', { name: 'End Party' }));
    },
  ],
])('offers a party no more once %s', async (_, ends) => {
  const { socket } = await joinParty();
  expect([...stored.values()].join()).toContain('QWERTY');
  await ends(socket);
  await waitFor(() => expect([...stored.values()].join()).not.toContain('QWERTY'));
});

it('takes away the button of a party that is over, says so, and has the focus on the next or the code', async () => {
  await joinParty();
  await pressKey(KEY.back);
  const openWith = async (entry: unknown) => {
    writeProfileEntry(getPlatform().storage, serverRecordKey(BASE_URL), 'parties:p1', entry);
    act(() => nav.push({ name: 'watchTonight' }));
    await pressKey(KEY.back);
  };
  const at = Date.now();
  const kept = ['FIRST', 'MIDDLE', 'NEXT', 'LAST'].map((code) => ({ code, at }));
  // What is damaged is left out.
  await openWith([null, { code: 5, at }, ...kept]);
  const answers = (status: number) =>
    server.use(http.post(`${PARTY}/join`, () => new HttpResponse(null, { status })));
  const press = async (name: string) => {
    act(() => screen.getByRole('button', { name }).focus());
    await pressKey(KEY.enter);
  };
  const next = () => screen.getByRole('button', { name: 'NEXT' });
  const code = () => screen.getByRole('textbox');
  answers(500);
  await press('MIDDLE');
  await screen.findByText("That didn't work. Try again.");
  expect(recent()).toEqual(['FIRST', 'MIDDLE', 'NEXT', 'LAST']);
  answers(410);
  await press('MIDDLE');
  await waitFor(() => expect(next()).toHaveFocus());
  expect(screen.getByRole('alert')).toHaveTextContent('That room is no longer active.');
  answers(404);
  await press('LAST');
  await waitFor(() => expect(next()).toHaveFocus());

  // A viewer who has gone on meanwhile stays where they are.
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  server.use(http.post(`${PARTY}/join`, () => held));
  await press('NEXT');
  act(() => code().focus());
  answer();
  await waitFor(() => expect(recent()).toEqual(['FIRST']));
  expect(code()).toHaveFocus();
  await press('FIRST');
  await waitFor(() => expect(code()).toHaveFocus());
  expect(stored.get(serverRecordKey(BASE_URL))).not.toMatch(/FIRST|MIDDLE|NEXT|LAST/);

  await openWith('FIRST');
  expect(screen.getByText('How it works')).toBeInTheDocument();
});
