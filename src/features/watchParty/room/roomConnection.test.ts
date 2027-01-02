// The connection to a room against a fake socket, MSW's tickets and fake timers.
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSiloClient } from '../../../api/client';
import { directTransport, type Transport } from '../../../api/transport';
import { BASE_URL, problemResponse } from '../../../test/apiFixtures';
import { FakeSocket } from '../../../test/fakeSocket';
import { partyRoom, roomTicket } from '../../../test/partyFixtures';
import { testDevice } from '../../../test/renderFlow';
import { signedInSession } from '../../../test/spoilerFixtures';
import { connectRoom, type RoomListener } from './roomConnection';
import { serverClock } from './serverClock';

const TICKET_URL = `${BASE_URL}/api/v2/watch-together/rooms/room-1/ws-ticket`;
const ROOM_TOKEN = 'room-token-secret';

const ROOM = partyRoom({
  selected_content_id: 'film-1',
  selected_file_id: '12',
  selected_library_id: '3',
});
const CODE = ROOM.code;

/** The same room as the socket tells it: with numbers for ids. */
const snapshot = (changes: object = {}) => ({
  type: 'snapshot',
  room: {
    ...ROOM,
    selected_file_id: 12,
    selected_library_id: 3,
    members: ROOM.members!.map((member) => ({ ...member, user_id: 7 })),
    ...changes,
  },
});

const COMMAND = {
  command_id: 'c1',
  session_id: 's1',
  selection_revision: 3,
  action: 'play',
  position_seconds: 61.5,
  execute_at: '2027-01-01T20:00:00.123456789Z',
  playback_state: 'playing',
};

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let leave: () => void;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  leave();
  vi.useRealTimers();
  vi.restoreAllMocks();
  server.resetHandlers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function show(state: 'hidden' | 'visible') {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Everything the listener hears, in order, as [what, value]. */
function join(transport: Transport = directTransport, prepares = false) {
  const tickets: Headers[] = [];
  server.use(
    http.post(TICKET_URL, ({ request }) => {
      tickets.push(request.headers);
      return HttpResponse.json(roomTicket(`one-use-${tickets.length}`));
    }),
  );
  const session = signedInSession();
  const silo = {
    baseUrl: BASE_URL,
    session,
    device: testDevice,
    client: createSiloClient({
      baseUrl: BASE_URL,
      transport,
      session,
      device: testDevice,
    }),
  };
  const heard: [string, unknown][] = [];
  const hear = (what: string) => (value: unknown) => void heard.push([what, value]);
  const listener: RoomListener = {
    onState: hear('state'),
    onSnapshot: hear('room'),
    onSuggestions: hear('suggestions'),
    onActivity: hear('activity'),
    onCommand: hear('command'),
    onClock: hear('clock'),
    onEnd: hear('end'),
  };
  const connect = () => {
    const room = connectRoom(
      silo,
      { roomId: 'room-1', roomToken: ROOM_TOKEN, prepares: () => prepares },
      listener,
    );
    leave = room.stop;
    return room;
  };
  const all = (what: string) => heard.filter(([name]) => name === what).map(([, value]) => value);
  return { room: connect(), again: connect, listener, session, tickets, heard, all };
}

/** Waits for the nth socket; time moves on by a few milliseconds at most. */
async function opened(count = 1) {
  await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(count), { interval: 1 });
  const socket = FakeSocket.last();
  socket.open();
  return socket;
}

async function joined() {
  const party = join();
  const socket = await opened();
  socket.receive(snapshot());
  return { ...party, socket };
}

describe('what the room tells', () => {
  it('opens with a ticket for the room and is connected once the room lets it in', async () => {
    const { tickets, heard } = join();
    const socket = await opened();
    expect(tickets[0]?.get('X-Room-Token')).toBe(ROOM_TOKEN);
    expect(socket.url).toBe('wss://silo.example.test/api/v2/watch-together/rooms/room-1/ws');
    expect(socket.protocols).toEqual(['silo.room.v2', 'silo.ticket.one-use-1']);
    expect(heard).toEqual([['state', 'connecting']]);
    socket.receive(snapshot());
    expect(heard.slice(1)).toEqual([
      ['state', 'connected'],
      ['room', ROOM],
    ]);
  });

  it('hands on suggestions and activities', async () => {
    const { socket, all } = await joined();
    const suggestion = {
      content_id: 'film-2',
      content_type: 'movie',
      created_at: '2027-01-01T20:00:00Z',
      id: 's1',
      note: '',
      poster_url: '',
      room_id: 'room-1',
      subtitle: '',
      suggester_profile_id: 'p2',
      title: 'Moss',
      vote_count: 2,
    };
    socket.receive({
      type: 'suggestions_update',
      suggestions: [{ ...suggestion, suggester_user_id: 8, voted_by_me: false }],
    });
    socket.receive({ type: 'suggestions_update', suggestions: [] });
    // Whether this profile voted is not known here, so it is not claimed either.
    expect(all('suggestions')).toStrictEqual([[{ ...suggestion, suggester_user_id: '8' }], []]);
    const activity = { event_id: 'e1', actor_name: 'Sam', action: 'seek', position_seconds: 61.5 };
    socket.receive({ type: 'room_activity', ...activity });
    expect(all('activity')).toEqual([activity]);
  });

  it('hands on what the player has to do', async () => {
    const { socket, all } = await joined();
    socket.receive({ type: 'transport_command', command: COMMAND });
    expect(all('command')).toEqual([COMMAND]);
  });

  it('ignores what it does not know or cannot read', async () => {
    const { socket, heard } = await joined();
    const before = [...heard];
    const activity = { type: 'room_activity', event_id: 'e', actor_name: 'Sam', action: 'play' };
    const at = new Date().toISOString();
    for (const frame of [
      'no json',
      'null',
      '7',
      '[]',
      { type: 'transport_command' },
      ...[
        { command_id: undefined },
        { session_id: null },
        { selection_revision: '3' },
        { action: 'stop' },
        { position_seconds: '61' },
        { execute_at: 'soon' },
        { playback_state: 'idle' },
      ].map((wrong) => ({ type: 'transport_command', command: { ...COMMAND, ...wrong } })),
      { type: 'error', code: 'bad_request', message: 'no' },
      { type: 'snapshot' },
      { type: 'snapshot', room: null },
      snapshot({ generation: 'six' }),
      snapshot({ room_id: 'room-2' }),
      snapshot({ members: {} }),
      snapshot({ members: [null] }),
      { type: 'suggestions_update', suggestions: null },
      { type: 'suggestions_update', suggestions: [{}] },
      activity,
      { ...activity, position_seconds: 1, action: 'dance' },
      { ...activity, position_seconds: 1, actor_name: null },
      { ...activity, position_seconds: 1, event_id: null },
      { type: 'pong' },
      { type: 'pong', client_sent_at: at, server_sent_at: 'soon' },
      { type: 'pong', client_sent_at: 'then', server_sent_at: at },
      { type: 'pong', client_sent_at: at, server_sent_at: 5 },
    ])
      expect(() => socket.receive(frame)).not.toThrow();
    expect(heard).toEqual(before);
  });
});

describe('how a connection ends', () => {
  it.each([
    [{ type: 'room_closed', reason: 'host_left' }, 'closed'],
    [{ type: 'connection_replaced', reason: 'elsewhere' }, 'replaced'],
  ])('is over after %j until the caller joins again', async (frame, reason) => {
    const { socket, tickets, heard, all, again } = await joined();
    socket.receive(frame);
    expect(heard.slice(-2)).toEqual([
      ['state', 'disconnected'],
      ['end', reason],
    ]);
    expect(socket.closeCalls).toBe(1);
    await advance(60_000);
    show('hidden');
    show('visible');
    await advance(60_000);
    expect(tickets).toHaveLength(1);
    again();
    (await opened(2)).receive(snapshot());
    expect(all('state').pop()).toBe('connected');
  });

  it.each<[string, () => Response]>([
    ['403', () => problemResponse('no', 403)],
    ['404', () => problemResponse('no', 404)],
    ['409', () => problemResponse('no', 409)],
    ['410', () => problemResponse('no', 410)],
    ['no ticket', () => HttpResponse.json({ protocol: 'silo.room.v2' })],
    ['a malformed ticket', () => HttpResponse.json(roomTicket('two words'))],
    [
      'a ticket for another protocol',
      () => HttpResponse.json({ ...roomTicket('fine'), protocol: 'silo.room.v3' }),
    ],
  ])('is over when asking for a ticket brings %s', async (_, answer) => {
    const { socket, all, tickets } = await joined();
    server.use(http.post(TICKET_URL, answer, { once: true }));
    socket.drop();
    await advance(1100);
    expect(all('end')).toEqual(['refused']);
    expect(all('state').pop()).toBe('disconnected');
    await advance(60_000);
    show('hidden');
    show('visible');
    await advance(60_000);
    expect(tickets).toHaveLength(1);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('is over when the server answers with something else than this protocol', async () => {
    const { all } = join();
    await vi.waitFor(() => expect(FakeSocket.instances).toHaveLength(1), { interval: 1 });
    FakeSocket.last().open('silo.ticket.one-use-1');
    expect(all('end')).toEqual(['refused']);
  });

  it.each([
    ['cannot be reached', () => HttpResponse.error()],
    ['is not available', () => problemResponse('dependency_unavailable', 503)],
  ])('is tried again while the server %s', async (_, answer) => {
    const { socket, all } = await joined();
    server.use(http.post(TICKET_URL, answer, { once: true }));
    socket.drop();
    expect(all('state').pop()).toBe('disconnected');
    await advance(4000);
    (await opened(2)).receive(snapshot());
    expect(all('state').pop()).toBe('connected');
    expect(all('end')).toEqual([]);
  });

  it.each([
    { code: 4001, atLeast: 0, atMost: 100 },
    { code: 4003, atLeast: 0, atMost: 100 },
    { code: 4004, atLeast: 4900, atMost: 5100 },
    { code: 4002, atLeast: 29_900, atMost: 30_100 },
  ])('waits after $code as long as it means', async ({ code, atLeast, atMost }) => {
    const { socket, tickets, session, all } = await joined();
    const refreshed = vi.fn(() =>
      HttpResponse.json({ access_token: 'b', refresh_token: 'r2', expires_in: 3600 }),
    );
    server.use(http.post(`${BASE_URL}/api/v2/auth/refresh`, refreshed));
    socket.drop(code);
    await advance(atLeast);
    if (atLeast) expect(tickets).toHaveLength(1);
    await advance(atMost - atLeast);
    expect(tickets).toHaveLength(2);
    // Only a credential the server no longer takes is renewed.
    expect(session.get()?.accessToken).toBe(code === 4002 ? 'b' : 'a');
    // The scheduled renewal is no interruption to show.
    if (code === 4003) expect(all('state')).toEqual(['connecting', 'connected', 'connecting']);
  });

  it('keeps an access token that was renewed since the connection that is refused for it', async () => {
    const { socket, session } = await joined();
    session.update({ accessToken: 'renewed' });
    socket.drop(4002);
    expect(session.get()?.accessToken).toBe('renewed');
  });

  it('waits longer each time the room is reached but does not let it in', async () => {
    const { tickets } = join();
    async function waitAfter(socket: FakeSocket, code?: number) {
      const count = tickets.length;
      const from = Date.now();
      socket.drop(code);
      while (tickets.length === count) await advance(50);
      return Date.now() - from;
    }
    // Not even the end of a lifetime is renewed at once for a connection that was never let in.
    expect(await waitAfter(await opened(1), 4003)).toBeGreaterThan(450);
    await waitAfter(await opened(2));
    await waitAfter(await opened(3));
    // Five seconds are the longest, of which chance takes up to a half.
    for (let count = 4; count <= 8; count += 1) {
      const waited = await waitAfter(await opened(count));
      expect(waited).toBeGreaterThan(2450);
      expect(waited).toBeLessThan(5100);
    }
    const socket = await opened(9);
    socket.receive(snapshot());
    expect(await waitAfter(socket)).toBeLessThan(1100);
  });

  it('lets go in the background and comes back at once', async () => {
    const { socket, tickets, all } = await joined();
    show('hidden');
    expect(socket.closeCalls).toBe(1);
    expect(all('state').pop()).toBe('disconnected');
    await advance(60_000);
    expect(tickets).toHaveLength(1);
    show('visible');
    (await opened(2)).receive(snapshot());
    expect(all('state').pop()).toBe('connected');
  });
});

it('asks for no ticket until the app is in the foreground', async () => {
  show('hidden');
  const { tickets } = join();
  await advance(60_000);
  expect(tickets).toHaveLength(0);
  show('visible');
  await opened();
  expect(tickets).toHaveLength(1);
});

describe('the server’s clock', () => {
  const pings = (socket: FakeSocket) => socket.frames().filter(({ type }) => type === 'ping');

  /** Answers the last ping after `trip` ms, by a clock that is `ahead` ms before ours. */
  async function answer(socket: FakeSocket, trip: number, ahead: number) {
    const { client_sent_at } = pings(socket).pop()!;
    await advance(trip);
    const read = new Date(Date.parse(String(client_sent_at)) + trip + ahead).toISOString();
    // The whole delay lies on the way there: the worst a slow answer can do to the estimate.
    socket.receive({
      type: 'pong',
      client_sent_at,
      server_received_at: read,
      server_sent_at: read,
    });
  }

  it('is read quickly four times, then every 15 seconds, and again on a new connection', async () => {
    const { socket } = await joined();
    for (let count = 1; count <= 4; count += 1) {
      expect(pings(socket)).toHaveLength(count);
      await answer(socket, 20, 0);
      await advance(1900);
      expect(pings(socket)).toHaveLength(count);
      await advance(100);
    }
    expect(pings(socket)).toHaveLength(4);
    await advance(12_900);
    expect(pings(socket)).toHaveLength(4);
    await advance(100);
    expect(pings(socket)).toHaveLength(5);

    // An answer that never comes does not stop the reading.
    socket.drop(4003);
    const next = await opened(2);
    next.receive(snapshot());
    await advance(4000);
    expect(pings(next)).toHaveLength(3);
  });

  it('keeps its estimate through a slow answer and follows a clock that was set', async () => {
    const { socket, all } = await joined();
    const last = () => all('clock').pop() as number;
    await answer(socket, 20, 90_000);
    expect(Math.abs(last() - 90_000)).toBeLessThanOrEqual(10);
    await advance(2000);
    await answer(socket, 1800, 90_000);
    expect(Math.abs(last() - 90_000)).toBeLessThanOrEqual(10);
    // The TV's clock is set forward by a minute: the server is now only 30 s ahead of it.
    await advance(2000);
    vi.setSystemTime(Date.now() + 60_000);
    await advance(2000);
    await answer(socket, 200, 30_000);
    expect(Math.abs(last() - 30_000)).toBeLessThanOrEqual(100);
    // Set back while an answer was under way, that answer says nothing.
    await advance(2000);
    const told = all('clock').length;
    const { client_sent_at } = pings(socket).pop()!;
    vi.setSystemTime(Date.now() - 60_000);
    socket.receive({ type: 'pong', client_sent_at, server_sent_at: new Date().toISOString() });
    expect(all('clock')).toHaveLength(told);
  });
});

it('takes newer answers for the clock over a quick one from long ago', () => {
  const read = serverClock();
  expect(read(0, 10, 20)).toBe(0);
  // Slower ones since then, by a clock that has drifted 40 ms: each alone could be just their delay.
  let offset: number | undefined;
  for (let sent = 15_000; sent <= 300_000; sent += 15_000)
    offset = read(sent, sent + 100 + 40, sent + 200);
  expect(offset).toBe(40);
});

it('says whether the room could be told something about the player', async () => {
  const { room, socket } = await joined();
  const frame = { type: 'attach_session', session_id: 's1' } as const;
  expect(room.send(frame)).toBe(true);
  expect(socket.frames().pop()).toEqual(frame);
  socket.drop();
  expect(room.send(frame)).toBe(false);
});

it.each([true, false])(
  'says after every connect that it can prepare the next title, before its player is heard, where the server asks (%s)',
  async (prepares) => {
    const { room, all, listener } = join(directTransport, prepares);
    const attach = { type: 'attach_session', session_id: 's1' } as const;
    listener.onState = (state) => void (state === 'connected' && room.send(attach));
    for (const count of [1, 2]) {
      const socket = await opened(count);
      const said = () => socket.frames().filter(({ type }) => type !== 'ping');
      expect(said()).toEqual([]);
      socket.receive(snapshot());
      expect(said()).toEqual([
        ...(prepares ? [{ type: 'party_features', preparation: true }] : []),
        attach,
      ]);
      socket.drop(4003);
    }
    expect(all('end')).toEqual([]);
  },
);

it('says whether the host was obeyed, and after five seconds without an answer that it is not known', async () => {
  const { room, socket } = await joined();
  const ask = (next = false) => {
    const done = next ? room.advance('t1', 'cancel') : room.resume();
    const { request_id, ...frame } = socket.frames().pop() as Record<string, unknown>;
    expect(frame).toEqual(
      next
        ? { type: 'advance_action', transition_id: 't1', action: 'cancel' }
        : { type: 'party_start', resume: true },
    );
    return {
      done,
      answer: (ok: boolean) => socket.receive({ type: 'party_result', request_id, ok }),
    };
  };
  const first = ask();
  const second = ask(true);
  second.answer(false);
  first.answer(true);
  expect(await Promise.all([first.done, second.done])).toEqual([true, false]);
  const heard = vi.fn();
  void ask().done.then(heard);
  await vi.advanceTimersByTimeAsync(4900);
  expect(heard).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(heard).toHaveBeenCalledWith(undefined);
  socket.drop();
  void room.resume().then(heard);
  await vi.advanceTimersByTimeAsync(100);
  expect(heard).toHaveBeenCalledTimes(2);
  expect(heard).toHaveBeenLastCalledWith(false);
});

it('says whether the lobby could be told of being ready', async () => {
  const { room, socket } = await joined();
  expect(room.lobbyReady(true)).toBe(true);
  expect(socket.frames().pop()).toEqual({ type: 'lobby_ready', ready: true });
  expect(room.lobbyReady(false)).toBe(true);
  expect(socket.frames().pop()).toEqual({ type: 'lobby_ready', ready: false });
  socket.deferClose = true;
  socket.close();
  expect(room.lobbyReady(true)).toBe(false);
  socket.drop();
  expect(room.lobbyReady(true)).toBe(false);
});

describe('leaving', () => {
  it.each(['while connected', 'while waiting to try again', 'while asking for a ticket'])(
    'leaves nothing behind %s',
    async (when) => {
      const { room, socket, tickets, heard, all } = await joined();
      if (when !== 'while connected') socket.drop();
      if (when === 'while asking for a ticket') {
        let answer!: () => void;
        const gate = new Promise<void>((resolve) => (answer = resolve));
        server.use(http.post(TICKET_URL, () => gate, { once: true }));
        await advance(1100);
        setTimeout(answer, 1000);
      }
      const sent = socket.sent.length;
      room.stop();
      expect(all('state').pop()).toBe('disconnected');
      const before = { heard: heard.length, sockets: FakeSocket.instances.length };
      socket.receive(snapshot({ generation: 9 }));
      await advance(60_000);
      const asked = tickets.length;
      show('hidden');
      show('visible');
      await advance(60_000);
      expect(socket.readyState).toBe(3);
      expect(socket.sent).toHaveLength(sent);
      expect(heard).toHaveLength(before.heard);
      expect(FakeSocket.instances).toHaveLength(before.sockets);
      expect(tickets).toHaveLength(asked);
    },
  );
});

it('opens nothing when it is left while the ticket is still being read', async () => {
  let finish: (() => void) | undefined;
  // Like the app's transport once the headers are in: stopping cancels the request no more.
  const { room } = join(() => {
    const body = new ReadableStream({
      start(stream) {
        finish = () => {
          stream.enqueue(new TextEncoder().encode(JSON.stringify(roomTicket('late'))));
          stream.close();
        };
      },
    });
    return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json' } }));
  });
  await vi.waitFor(() => expect(finish).toBeDefined(), { interval: 1 });
  room.stop();
  finish!();
  await advance(1000);
  expect(FakeSocket.instances).toHaveLength(0);
});

it('keeps the token, the ticket and the code out of everything it says', async () => {
  const said: unknown[] = [];
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...words) => void said.push(...words));
  const { socket, all, heard } = await joined();
  socket.receive({ type: 'error', code: 'bad_request', message: `${CODE} ${ROOM_TOKEN}` });
  // An engine names the protocols it refuses in its error, and the ticket is one of them. Were it
  // not caught, the run would fail on the unhandled rejection.
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor(_: string, protocols: string[]) {
        throw new DOMException(protocols.join(), 'SyntaxError');
      }
    },
  );
  socket.drop();
  await advance(3000);
  vi.stubGlobal('WebSocket', FakeSocket);
  await advance(10_000);
  (await opened(2)).receive({ type: 'room_closed', reason: CODE });
  expect(all('end')).toEqual(['closed']);
  expect(said).toEqual([]);
  const words = JSON.stringify(heard.filter(([what]) => what !== 'room'));
  for (const secret of [ROOM_TOKEN, CODE, 'one-use']) expect(words).not.toContain(secret);
});
