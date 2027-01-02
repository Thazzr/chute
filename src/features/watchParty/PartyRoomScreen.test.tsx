// The room's page against a fake socket: what it makes of what the room and the server tell.
import { QueryClient } from '@tanstack/react-query';
import { act, configure, fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { createQueryClient } from '../../app/queryClient';
import { BASE_URL, problemResponse } from '../../test/apiFixtures';
import { FakeSocket } from '../../test/fakeSocket';
import { KEY, pressKey } from '../../test/keys';
import { partyMember, partyRoom, partySuggestion, roomTicket } from '../../test/partyFixtures';
import { itemDetail } from '../../test/detailFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { signedInSession } from '../../test/spoilerFixtures';
import { PartyConnection, PartyProvider } from './party';
import { PartyRoomScreen } from './PartyRoomScreen';
import { watchPartyRoomKey, type RoomSnapshot, type WatchPartyRoom } from './queries';
import type { Suggestion } from './suggestions';
import { WatchPartyScreen } from './WatchPartyScreen';

const PARTY = `${BASE_URL}/api/v2/watch-together`;
const ROOM = `${PARTY}/rooms/room-1`;
const KEY_OF_ROOM = watchPartyRoomKey(BASE_URL, 'p1', 'room-1');

// As the development build runs, where a page is closed and opened again as it mounts.
configure({ reactStrictMode: true });

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
});
afterAll(() => server.close());

let tickets: Headers[];
beforeEach(() => {
  tickets = [];
  server.use(
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({
        state: 'available',
        allowed: true,
        lobby_ready: true,
        selection_mode_switch: true,
      } satisfies Partial<components['schemas']['WatchTogetherCapabilities']>),
    ),
    http.post(`${ROOM}/ws-ticket`, ({ request }) => {
      tickets.push(request.headers);
      return HttpResponse.json(roomTicket(`one-use-${tickets.length}`));
    }),
    suggested(),
  );
});

/** What reading the suggestions brings. */
function suggested(...items: Suggestion[]) {
  return http.get(`${ROOM}/suggestions`, () => HttpResponse.json({ items }));
}

const answer = (room: RoomSnapshot, room_access_token = 'proof'): WatchPartyRoom => ({
  room,
  room_access_token,
});
/** An answer that waits until the test lets it go. */
function held(response: () => Response) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { handler: () => gate.then(response), release };
}

/** Opens the page on a room that was just entered, as the app does: what it read stays for hours. */
function openPage(room = partyRoom(), read?: () => Response | Promise<Response>) {
  server.use(http.get(ROOM, read ?? (() => HttpResponse.json(answer(room)))));
  const queryClient = createQueryClient();
  queryClient.setQueryData(KEY_OF_ROOM, answer(room));
  const onLeave = vi.fn();
  const onPick = vi.fn();
  renderWithSilo(
    <PartyProvider>
      <PartyRoomScreen roomId="room-1" onPick={onPick} onWatch={vi.fn()} onLeave={onLeave} />
      <PartyConnection roomId="room-1" onShow={vi.fn()} />
    </PartyProvider>,
    { session: signedInSession(), queryClient, cardPrefs: false },
  );
  return { onLeave, onPick, queryClient };
}

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/**
 * Lets something happen, and what React Query tells of it a moment later reach the page. That is drawn
 * as the first wait ends, and an element that leaves with it hands its focus on one task later.
 */
async function settled(happens: () => void) {
  act(happens);
  await wait(20);
  await wait(0);
}
const tell = (socket: FakeSocket, room: RoomSnapshot) =>
  settled(() => socket.receive({ type: 'snapshot', room }));

/** Lets the room's nth connection in. */
async function connected(count: number, room = partyRoom()) {
  await waitFor(() => expect(FakeSocket.instances).toHaveLength(count));
  const socket = FakeSocket.last();
  socket.open();
  await tell(socket, room);
  return socket;
}

it('shows the newest room whoever tells of it, and keeps the newest proof of having entered', async () => {
  const read = held(() => HttpResponse.json(answer(partyRoom({ members: [] }), 'newer proof')));
  const { queryClient } = openPage(partyRoom(), read.handler);
  const alex = partyMember('Alex', { is_host: true, is_self: true });
  const people = partyRoom({ members: [alex, partyMember('Sam')] });
  const kim = partyMember('Kim');
  const socket = await connected(1, people);
  expect(screen.getByText('Live · 2 here')).toBeInTheDocument();

  // The read was under way before Sam came.
  read.release();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.getByText('Live · 2 here')).toBeInTheDocument();

  // The vote's answer comes after the socket has told more than it knows.
  const voting = { ...people, selection_mode: 'vote' } as const;
  const vote = held(() => HttpResponse.json(answer({ ...voting, generation: 6 }, 'newest proof')));
  server.use(http.patch(`${ROOM}/selection-mode`, vote.handler));
  await pressKey(KEY.enter);
  const members = [...people.members!, kim];
  await tell(socket, { ...voting, generation: 7, members, member_count: 3 });
  await settled(vote.release);
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await tell(socket, { ...people, generation: 6 });
  expect(screen.getByText('Voting · 3 here')).toBeInTheDocument();

  act(() => socket.receive({ type: 'connection_replaced' }));
  await pressKey(KEY.enter);
  await waitFor(() => expect(tickets).toHaveLength(2));
  expect(tickets[1]?.get('X-Room-Token')).toBe('newest proof');
});

it('says when the connection is lost, but not when it is only renewed', async () => {
  // The read does not get through either, which ends nothing.
  openPage(partyRoom(), () => problemResponse('dependency_unavailable', 503));
  expect(screen.getByText('Connecting…')).toBeInTheDocument();
  const first = await connected(1);
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();

  act(() => first.drop(4003));
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
  const second = await connected(2);

  const ticket = held(() => HttpResponse.json(roomTicket('late')));
  server.use(http.post(`${ROOM}/ws-ticket`, ticket.handler, { once: true }));
  act(() => second.drop());
  expect(screen.getByText('Disconnected')).toBeInTheDocument();
  expect(await screen.findByText('Connecting…')).toBeInTheDocument();
  ticket.release();
  await connected(3);
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
});

it.each<[string, string, () => void]>([
  [
    'the room is closed',
    'The room has ended',
    () => FakeSocket.last().receive({ type: 'room_closed' }),
  ],
  [
    'the room gives no ticket any more',
    'That watch party is no longer available',
    () => {
      server.use(http.post(`${ROOM}/ws-ticket`, () => problemResponse('gone', 410)));
      FakeSocket.last().drop(4003);
    },
  ],
])('is over when %s, with one way back', async (_, title, happens) => {
  const { onLeave } = openPage();
  const socket = await connected(1);
  // Also over the question whether to end it.
  await press('End room');
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  act(happens);
  expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button')).toHaveFocus());
  expect(screen.getByRole('button')).toHaveTextContent('Back to Watch Party');
  expect(screen.queryByText(/here$/)).toBeNull();
  expect(socket.readyState).toBe(3);
  await pressKey(KEY.back);
  expect(onLeave).toHaveBeenCalledTimes(1);
});

it.each([403, 404, 409, 410])(
  'is over when reading the room is refused with %i',
  async (status) => {
    const { onLeave } = openPage(partyRoom(), () => problemResponse('no', status));
    await screen.findByRole('heading', { name: 'That watch party is no longer available' });
    await waitFor(() => expect(screen.getByRole('button')).toHaveFocus());
    // Nothing holds on to the room behind it.
    for (const socket of FakeSocket.instances) expect(socket.readyState).toBe(3);
    await pressKey(KEY.enter);
    expect(onLeave).toHaveBeenCalledTimes(1);
  },
);

it('can take the room over again after the profile joined on another device', async () => {
  openPage();
  const first = await connected(1);
  act(() => first.receive({ type: 'connection_replaced', reason: 'elsewhere' }));
  await screen.findByRole('heading', { name: 'Joined on another device' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rejoin' })).toHaveFocus());
  await pressKey(KEY.down);
  expect(screen.getByRole('button', { name: 'Back to Watch Party' })).toHaveFocus();
  await pressKey(KEY.up);
  await pressKey(KEY.enter);
  await connected(2);
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
});

it.each([
  [204, 1, 0],
  [404, 1, 0],
  [409, 1, 0],
  [503, 0, 1],
])(
  'ends the room, which tells of it first: %i leads back %i times',
  async (status, back, failures) => {
    const { onLeave, queryClient } = openPage();
    const socket = await connected(1);
    const ended = held(() =>
      status === 204 ? new HttpResponse(null, { status }) : problemResponse('no', status),
    );
    server.use(http.delete(ROOM, ended.handler));
    await press('End room');
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    act(() => socket.receive({ type: 'room_closed' }));
    expect(screen.queryByText('The room has ended')).toBeNull();
    await settled(ended.release);
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(onLeave).toHaveBeenCalledTimes(back);
    expect(screen.queryAllByText(/That didn't work/)).toHaveLength(failures);
  },
);

it('keeps the room usable when its title cannot be read or changes, and lets only guests say they are ready, where the server hears it', async () => {
  const next = held(() => problemResponse('gone', 404));
  server.use(
    http.get(`${BASE_URL}/api/v2/catalog/items/lost`, () => problemResponse('gone', 404)),
    http.get(`${BASE_URL}/api/v2/catalog/items/slow`, next.handler),
  );
  const guest = (
    selected_content_id: string,
    generation: number,
    phase: RoomSnapshot['phase'] = 'lobby',
  ) =>
    partyRoom({
      generation,
      phase,
      selected_content_id,
      self_can_manage_room: false,
      self_role: 'guest',
      members: [partyMember('Mia', { is_host: true }), partyMember('Alex', { is_self: true })],
    });
  const { queryClient } = openPage(guest('lost', 5));
  const socket = await connected(1, guest('lost', 5));
  expect(await screen.findByText('Title unavailable')).toBeInTheDocument();
  expect(screen.getByText('0 of 1 ready')).toBeInTheDocument();
  const ready = await screen.findByRole('button', { name: "I'm ready" });
  await pressKey(KEY.down);
  expect(ready).toHaveFocus();
  await tell(socket, guest('slow', 6));
  expect(screen.getByRole('status', { name: 'Loading title' })).toBeInTheDocument();
  expect(ready).toHaveFocus();

  // The button goes when the title starts, and the next key already has a place to go on from.
  await tell(socket, guest('slow', 7, 'playing'));
  expect(screen.getByRole('button', { name: 'Watch along' })).toHaveFocus();
  await tell(socket, { ...guest('slow', 8), self_can_manage_room: true });
  expect(screen.getByRole('status', { name: 'Loading title' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: "I'm ready" })).toBeNull();
  await tell(socket, guest('slow', 9));
  expect(screen.getByRole('button', { name: "I'm ready" })).toHaveFocus();

  act(() => socket.drop());
  await pressKey(KEY.enter);
  expect(await screen.findByText('Not connected to the room yet')).toBeInTheDocument();
  next.release();

  server.use(
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({ state: 'available', allowed: true }),
    ),
  );
  await act(() => queryClient.invalidateQueries({ queryKey: ['watchParty', 'capabilities'] }));
  await waitFor(() => expect(screen.queryByRole('button', { name: "I'm ready" })).toBeNull());
  expect(screen.getByTestId('party-title')).toBeInTheDocument();
});

/** Opens the start page, whose titles are named as the profile's cards name them. */
function openStart({
  queryClient,
  ...page
}: Parameters<typeof WatchPartyScreen>[0] & { queryClient?: QueryClient }) {
  server.use(
    http.get(`${BASE_URL}/api/v2/settings/*`, () => problemResponse('dependency_unavailable', 503)),
  );
  renderWithSilo(
    <PartyProvider>
      <WatchPartyScreen {...page} />
    </PartyProvider>,
    { session: signedInSession(), queryClient },
  );
}

/** Follows the focus to a control of the strip. */
const press = async (name: string) => {
  act(() => screen.getByRole('button', { name }).focus());
  await pressKey(KEY.enter);
};
const switches = () =>
  screen.getAllByRole('switch').map((one) => [one.textContent, one.getAttribute('aria-checked')]);

it('tells the host who has given guests the pause alone so, gives them the rest at once, and shows what the room says', async () => {
  server.use(
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({ state: 'available', allowed: true, party_upgrades: true }),
    ),
  );
  const half = partyRoom({ guest_control_policy: 'guest_play_pause', auto_advance: false });
  openPage(half);
  const socket = await connected(1, half);
  await press('Rules');
  const before = [
    ['Playback controlsGuests can play and pause', 'false'],
    ['Next episode automatically', 'false'],
  ];
  expect(switches()).toEqual(before);
  await pressKey(KEY.enter);
  const asked = () => socket.frames().at(-1)!;
  expect(asked()).toEqual({
    type: 'party_options',
    guest_control_policy: 'guest_play_pause',
    guests_can_seek: true,
    request_id: expect.any(String) as string,
  });
  expect(switches()).toEqual(before);
  await settled(() =>
    socket.receive({ type: 'party_result', request_id: asked().request_id, ok: false }),
  );
  expect(screen.getByTestId('notice')).toHaveTextContent("That didn't work.");

  const everything = { ...half, generation: 6, guests_can_seek: true };
  await tell(socket, everything);
  expect(switches()[0]).toEqual([
    'Playback controlsEveryone can play, pause, seek and skip intros',
    'true',
  ]);
  await aWhile();
  await pressKey(KEY.enter);
  expect(asked()).toMatchObject({ guest_control_policy: 'host_only', guests_can_seek: false });
  // What comes next in a vote is for everyone to say.
  await tell(socket, { ...everything, generation: 7, selection_mode: 'vote' });
  expect(switches()).toHaveLength(1);
});

it('offers the grant to pause alone on a server that knows no other', async () => {
  const sent: unknown[] = [];
  server.use(
    http.patch(`${ROOM}/policy`, async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json(
        answer(partyRoom({ generation: 6, guest_control_policy: 'guest_play_pause' })),
      );
    }),
  );
  openPage();
  await connected(1);
  await press('Rules');
  expect(switches()).toEqual([['Guests can pause', 'false']]);
  await pressKey(KEY.enter);
  await waitFor(() => expect(switches()).toEqual([['Guests can pause', 'true']]));
  expect(sent).toEqual([{ guest_control_policy: 'guest_play_pause' }]);
});

const episode = {
  content_id: 'e7',
  content_type: 'episode',
  title: 'Low Tide',
  subtitle: 'Moss · S1 · E7',
};
it.each<[string, string, number, [path: string, token: string | null, body: object], string?]>([
  ['puts the title up next', 'e7', 200, ['staged-selection', null, { content_id: 'e7' }]],
  [
    'opens without the title that cannot be put up next',
    'e7',
    503,
    ['staged-selection', null, { content_id: 'e7' }],
    'Could not stage that',
  ],
  ['suggests the title for a vote', 'e7', 201, ['suggestions', 'proof', episode]],
  [
    'suggests the title by what it was called, as its page cannot be read',
    'e8',
    201,
    ['suggestions', 'proof', { content_id: 'e8', content_type: 'episode', title: 'Moss' }],
  ],
])(
  'the room that is opened for a title: %s, before it is shown',
  async (_, contentId, status, request, notice) => {
    const sent: unknown[] = [];
    const created: string[] = [];
    const placed = held(() =>
      status === 503
        ? problemResponse('dependency_unavailable', status)
        : HttpResponse.json(answer(partyRoom()), { status }),
    );
    server.use(
      http.get(`${BASE_URL}/api/v2/catalog/items/:id`, ({ params }) =>
        params.id === 'e7'
          ? HttpResponse.json(
              itemDetail({
                content_id: 'e7',
                type: 'episode',
                title: 'Low Tide',
                series_title: 'Moss',
                season_number: 1,
                episode_number: 7,
              }),
            )
          : problemResponse('gone', 404),
      ),
      http.post(`${PARTY}/rooms`, async ({ request }) => {
        const { room_id } = (await request.json()) as { room_id: string };
        created.push(room_id);
        return HttpResponse.json(answer(partyRoom({ room_id })), { status: 201 });
      }),
      http.all(`${PARTY}/rooms/:id/:what`, async ({ request, params }) => {
        sent.push([params.what, request.headers.get('X-Room-Token'), await request.json()]);
        return placed.handler();
      }),
    );
    const onEnterRoom = vi.fn();
    openStart({ title: { contentId, type: 'episode', title: 'Moss' }, onEnterRoom });
    expect(screen.queryByRole('textbox')).toBeNull();
    const shown = contentId === 'e7' ? 'With: Moss · S1 · E7' : 'With: Moss';
    expect(await screen.findByText(shown)).toBeInTheDocument();
    if (request[0] === 'suggestions')
      fireEvent.click(screen.getByRole('radio', { name: /^Everyone votes/ }));
    await press('Create Watch Party');
    await waitFor(() => expect(sent).toHaveLength(1));
    const [path, token, body] = request;
    expect(sent).toEqual([[path, token, expect.objectContaining(body)]]);
    // Another press opens no second room.
    await pressKey(KEY.enter);
    await aWhile();
    expect(created).toHaveLength(1);
    expect(onEnterRoom).not.toHaveBeenCalled();
    await settled(placed.release);
    await waitFor(() => expect(onEnterRoom).toHaveBeenCalledWith(created[0]));
    expect(sent).toHaveLength(1);
    expect(screen.queryByTestId('notice')?.textContent).toBe(notice);
  },
);

it('asks for another room after the server refused the id of the first', async () => {
  const ids: string[] = [];
  server.use(
    http.post(`${PARTY}/rooms`, async ({ request }) => {
      const { room_id } = (await request.json()) as { room_id: string };
      ids.push(room_id);
      return ids.length < 3
        ? problemResponse('no', ids.length === 1 ? 503 : 409)
        : HttpResponse.json(answer(partyRoom({ room_id })), { status: 201 });
    }),
  );
  const onEnterRoom = vi.fn();
  openStart({ onEnterRoom });
  const create = screen.getByRole('button', { name: 'Create Watch Party' });
  act(() => create.focus());
  for (let press = 1; press <= 3; press += 1) {
    await pressKey(KEY.enter);
    await waitFor(() => expect(ids).toHaveLength(press));
    await waitFor(() => expect(create).toHaveAttribute('aria-busy', 'false'));
    if (press < 3) expect(screen.getByRole('alert')).toHaveTextContent("That didn't work.");
  }
  // Without an answer the room may exist, so the same one is asked for again.
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[1]);
  expect(onEnterRoom).toHaveBeenCalledWith(ids[2]);
});

it('does not go back to an older room when it is joined again', async () => {
  const known = partyRoom({ generation: 9, selection_mode: 'vote' });
  server.use(http.post(`${PARTY}/join`, () => HttpResponse.json(answer(partyRoom(), 'newer'))));
  const queryClient = new QueryClient();
  queryClient.setQueryData(KEY_OF_ROOM, answer(known));
  const onEnterRoom = vi.fn();
  openStart({ onEnterRoom, queryClient });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: known.code } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  await waitFor(() => expect(onEnterRoom).toHaveBeenCalledWith('room-1'));
  expect(queryClient.getQueryData(KEY_OF_ROOM)).toEqual(answer(known, 'newer'));
});

const rows = () =>
  screen
    .getAllByTestId('party-suggestion')
    .map((row) => row.querySelector('.line-title')!.textContent);
const row = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title}.*vote`) });
/** Everyone is told the same: nobody's votes are marked. */
const tellSuggestions = (socket: FakeSocket, ...suggestions: Suggestion[]) =>
  settled(() =>
    socket.receive({
      type: 'suggestions_update',
      suggestions: suggestions.map((one) => ({ ...one, voted_by_me: false })),
    }),
  );
const at = (minute: number) => ({ created_at: `2027-01-01T20:0${minute}:00.000Z` });

it('ranks what is suggested, and keeps the viewer’s own votes, of which the socket does not tell', async () => {
  const reed = partySuggestion('Reed', { ...at(2), vote_count: 1, voted_by_me: true });
  const moss = partySuggestion('Moss', { ...at(1), vote_count: 1, poster_url: '/img/moss.png' });
  const fern = partySuggestion('Fern', { ...at(0), poster_url: 'https://elsewhere.test/f.png' });
  const voting = partyRoom({ selection_mode: 'vote' });
  server.use(suggested(fern, reed, moss));
  openPage(voting);
  const first = await connected(1, voting);
  await waitFor(() => expect(rows()).toEqual(['Moss', 'Reed', 'Fern']));
  expect(row('Reed')).toHaveAttribute('aria-pressed', 'true');
  expect(row('Moss')).toHaveAttribute('aria-pressed', 'false');
  // The address comes from whoever suggested it, and no other host is asked.
  expect(
    [...document.querySelectorAll('.line-poster img')].map((img) => img.getAttribute('src')),
  ).toEqual([`${BASE_URL}/img/moss.png`]);

  await tellSuggestions(first, { ...reed, vote_count: 2 }, moss, fern);
  expect(rows()).toEqual(['Reed', 'Moss', 'Fern']);
  expect(row('Reed')).toHaveAttribute('aria-pressed', 'true');

  // Every connection reads them anew, and the socket can tell of a newer list before the answer.
  const read = held(() =>
    HttpResponse.json({ items: [fern, { ...moss, voted_by_me: true }] satisfies Suggestion[] }),
  );
  server.use(http.get(`${ROOM}/suggestions`, read.handler));
  act(() => first.drop(4003));
  const second = await connected(2, voting);
  await tellSuggestions(second, { ...moss, vote_count: 3 }, partySuggestion('Kelp'));
  await settled(read.release);
  await waitFor(() => expect(row('Moss')).toHaveAttribute('aria-pressed', 'true'));
  expect(rows()).toEqual(['Moss', 'Kelp']);
});

it('marks a vote as soon as the server has it, and reads the list again when it refuses one', async () => {
  const voting = asGuest({ selection_mode: 'vote' });
  const moss = partySuggestion('Moss');
  server.use(suggested(moss));
  const { queryClient } = openPage(voting);
  await connected(1, voting);
  await waitFor(() => expect(row('Moss')).toHaveFocus());

  const read = held(() => HttpResponse.json({ items: [{ ...moss, voted_by_me: true }] }));
  server.use(
    http.get(`${ROOM}/suggestions`, read.handler),
    http.post(`${ROOM}/suggestions/Moss/vote`, ({ request }) =>
      request.headers.get('X-Room-Token') === 'proof'
        ? new HttpResponse(null, { status: 204 })
        : problemResponse('permission_denied', 403),
    ),
    http.delete(`${ROOM}/suggestions/Moss/vote`, () => problemResponse('not_found', 404)),
  );
  await pressKey(KEY.enter);
  await waitFor(() => expect(row('Moss')).toHaveAttribute('aria-pressed', 'true'));
  await settled(read.release);
  expect(row('Moss')).toHaveAttribute('aria-pressed', 'true');

  server.use(suggested(partySuggestion('Kelp')));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await pressKey(KEY.enter);
  expect(await screen.findByText('Vote failed')).toBeInTheDocument();
  await waitFor(() => expect(rows()).toEqual(['Kelp']));
  await waitFor(() => expect(row('Kelp')).toHaveFocus());
});

it('takes one vote at a time for a suggestion, and one of two fast presses', async () => {
  const voting = asGuest({ selection_mode: 'vote' });
  server.use(suggested(partySuggestion('Moss', at(0)), partySuggestion('Reed', at(1))));
  openPage(voting);
  await connected(1, voting);
  await waitFor(() => expect(row('Moss')).toHaveFocus());

  const sent: string[] = [];
  const slow = held(() => new HttpResponse(null, { status: 204 }));
  server.use(
    http.all(`${ROOM}/suggestions/:id/vote`, ({ request, params }) => {
      sent.push(`${request.method} ${String(params.id)}`);
      return slow.handler();
    }),
  );
  const aWhile = () => wait(300);
  await pressKey(KEY.enter);
  await pressKey(KEY.down);
  await pressKey(KEY.enter);
  await aWhile();
  expect(sent).toEqual(['POST Moss']);
  await pressKey(KEY.enter);
  await waitFor(() => expect(sent).toEqual(['POST Moss', 'POST Reed']));
  await aWhile();
  await pressKey(KEY.up);
  await pressKey(KEY.enter);
  await aWhile();
  expect(sent).toEqual(['POST Moss', 'POST Reed']);
  await settled(slow.release);
});

it.each(['vote', 'host_pick'] as const)(
  'says that the suggestions could not be read and reads them again, with the mode still to change: %s',
  async (selection_mode) => {
    server.use(http.get(`${ROOM}/suggestions`, () => problemResponse('internal', 500)));
    openPage(partyRoom({ selection_mode }));
    await connected(1, partyRoom({ selection_mode }));
    // The app asks a second time by itself.
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 3000 });
    expect(screen.getByRole('alert')).toHaveTextContent('The suggestions could not be loaded.');
    expect(screen.queryByText('Nothing suggested yet.')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^(Pick it myself|Open the floor to votes)$/ }),
    ).toBeInTheDocument();
    act(() => retry.focus());

    const read = held(() => HttpResponse.json({ items: [partySuggestion('Moss')] }));
    server.use(http.get(`${ROOM}/suggestions`, read.handler));
    await pressKey(KEY.enter);
    expect(retry).toHaveFocus();
    await settled(read.release);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(/Moss|Suggestions · 1|Open/),
    );
  },
);

it('closes the list with its last suggestion, and the focus stays in the room', async () => {
  server.use(suggested(partySuggestion('Moss')));
  openPage();
  const socket = await connected(1);
  const open = await screen.findByRole('button', { name: 'Suggestions · 1' });
  act(() => open.focus());
  await pressKey(KEY.enter);
  await waitFor(() =>
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true),
  );
  await tellSuggestions(socket);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Open the floor to votes' })).toHaveFocus();
});

const asGuest = (changes: Partial<RoomSnapshot> = {}) =>
  partyRoom({
    self_can_manage_room: false,
    self_role: 'guest',
    members: [partyMember('Mia', { is_host: true }), partyMember('Alex', { is_self: true })],
    ...changes,
  });

it.each<[string, RoomSnapshot, Suggestion[], string | RegExp]>([
  ['being ready', asGuest({ selected_content_id: 'lost' }), [partySuggestion('Moss')], "I'm ready"],
  ['the first suggestion', asGuest({ selection_mode: 'vote' }), [partySuggestion('Moss')], /^Moss/],
  [
    'starting the leading title',
    partyRoom({ selection_mode: 'vote' }),
    [partySuggestion('Moss')],
    'Start the leading title',
  ],
  ['the way back to host picks', partyRoom({ selection_mode: 'vote' }), [], 'Pick it myself'],
  ['the vote', partyRoom(), [], 'Open the floor to votes'],
  ['the suggestions', asGuest(), [partySuggestion('Moss')], 'Suggestions · 1'],
  ['leaving, as there is nothing else', asGuest(), [], 'Leave'],
])('opens with the focus on %s', async (_, room, suggestions, name) => {
  server.use(
    suggested(...suggestions),
    http.get(`${BASE_URL}/api/v2/catalog/items/lost`, () => problemResponse('gone', 404)),
  );
  const { queryClient } = openPage(room);
  // The app knows them before it can open this page.
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await connected(1, room);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await settled(() => undefined);
  const target = screen
    .getAllByRole('button', { name })
    .find((button) => !button.classList.contains('party-remove'));
  expect(target).toHaveFocus();
});

it('opens with the focus on picking a title, before the other buttons', async () => {
  server.use(
    suggested(partySuggestion('Moss')),
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({
        state: 'available',
        allowed: true,
        picker: true,
        selection_mode_switch: true,
      }),
    ),
  );
  const { onPick, queryClient } = openPage();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await connected(1);
  expect(await screen.findByRole('button', { name: 'Suggestions · 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Pick a title' })).toHaveFocus();
  await pressKey(KEY.enter);
  expect(onPick).toHaveBeenCalled();
});

/** Lets a double press pass. */
const aWhile = () => wait(350);

/** A server that is slow to start and to stop, with what it was asked. */
function slowPlayback(can: Partial<components['schemas']['WatchTogetherCapabilities']>) {
  const sent: string[] = [];
  const slow = held(() => problemResponse('dependency_unavailable', 503));
  server.use(
    suggested(partySuggestion('Moss'), partySuggestion('Reed', { vote_count: 2 })),
    http.get(`${BASE_URL}/api/v2/catalog/items/lost`, () => problemResponse('gone', 404)),
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({ state: 'available', allowed: true, ...can }),
    ),
    http.post(`${ROOM}/:what/:how`, async ({ request, params }) => {
      sent.push(`${String(params.what)}/${String(params.how)} ${await request.text()}`.trim());
      return slow.handler();
    }),
  );
  return { sent, slow };
}

// The place is none of its own progress: a server without the upgrades cannot go on there.
const upNext = partyRoom({ selected_content_id: 'lost', resume_position_seconds: 2467 });
it.each<[string, RoomSnapshot, boolean, string, string]>([
  ['what is up next', upNext, true, 'Start for everyone', 'playback/start'],
  [
    'the leading suggestion',
    // Nor is anything up next in a vote that could go on.
    partyRoom({ selection_mode: 'vote', resume_position_seconds: 2467 }),
    false,
    'Start the leading title',
    'suggestions/promote {"suggestion_id":"Reed"}',
  ],
])(
  'starts %s once however often it is asked, and stops only what plays',
  async (_, room, stop_playback, start, request) => {
    const { sent, slow } = slowPlayback({ stop_playback, party_upgrades: !stop_playback });
    const { queryClient } = openPage(room);
    const socket = await connected(1, room);
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const stop = () => screen.queryByRole('button', { name: 'Stop for everyone' });
    expect(stop()).toBeNull();
    expect(screen.queryByRole('button', { name: 'From the beginning' })).toBeNull();
    const button = screen.getByRole('button', { name: start });
    act(() => button.focus());
    await pressKey(KEY.enter);
    await aWhile();
    await pressKey(KEY.enter);
    expect(sent).toEqual([request]);
    await settled(slow.release);
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    await tell(socket, { ...room, generation: 6, phase: 'playing', selected_content_id: 'lost' });
    expect(stop() !== null).toBe(stop_playback);
  },
);

it('stops once however often it is asked', async () => {
  const { sent, slow } = slowPlayback({ stop_playback: true });
  const room = partyRoom({ phase: 'playing', selected_content_id: 'lost' });
  openPage(room);
  await connected(1, room);
  const stop = await screen.findByRole('button', { name: 'Stop for everyone' });
  act(() => stop.focus());
  await pressKey(KEY.enter);
  await aWhile();
  await pressKey(KEY.enter);
  expect(sent).toEqual(['playback/stop']);
  await settled(slow.release);
});

it('goes on where the party was, or from the beginning, and says when it cannot', async () => {
  const { sent, slow } = slowPlayback({ party_upgrades: true });
  const { queryClient } = openPage(upNext);
  const socket = await connected(1, upNext);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  const resumed = () => socket.frames().filter((frame) => frame.type === 'party_start');
  const resume = screen.getByRole('button', { name: 'Resume at 41:07' });
  expect(resume).toHaveFocus();
  await pressKey(KEY.enter);
  await aWhile();
  await pressKey(KEY.enter);
  expect(resumed()).toHaveLength(1);
  const { request_id } = resumed()[0]!;
  await settled(() => socket.receive({ type: 'party_result', request_id, ok: false }));
  expect(await screen.findByText(/^That didn't work/)).toBeInTheDocument();
  expect(sent).toEqual([]);

  await aWhile();
  await pressKey(KEY.right);
  expect(screen.getByRole('button', { name: 'From the beginning' })).toHaveFocus();
  await pressKey(KEY.enter);
  await waitFor(() => expect(sent).toEqual(['playback/start']));
  expect(resumed()).toHaveLength(1);
  await settled(slow.release);

  // A guest hears nothing of it.
  await tell(socket, asGuest({ generation: 6, selected_content_id: 'lost' }));
  expect(screen.queryByRole('button', { name: /^(Resume|From|Start)/ })).toBeNull();
});

it('leaves the focus where it is when something better comes later', async () => {
  const { queryClient } = openPage(asGuest());
  const socket = await connected(1, asGuest());
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await tellSuggestions(socket, partySuggestion('Moss'));
  expect(screen.getByRole('button', { name: 'Suggestions · 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Leave' })).toHaveFocus();
});

it.each<[string, () => unknown]>([
  ['a key', () => pressKey(KEY.up, document.activeElement!)],
  ['the pointer', () => fireEvent.mouseMove(screen.getByTestId('party-people'))],
  ['a click', () => fireEvent.mouseDown(screen.getByTestId('party-people'))],
])(
  'leaves the focus to a viewer who was quicker than the suggestions, with %s',
  async (_, acts) => {
    const read = held(() => HttpResponse.json({ items: [partySuggestion('Moss')] }));
    server.use(http.get(`${ROOM}/suggestions`, read.handler));
    openPage(asGuest());
    await connected(1, asGuest());
    await acts();
    await settled(read.release);
    expect(await screen.findByRole('button', { name: 'Suggestions · 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave' })).toHaveFocus();
  },
);

it('says that the host is away once that has lasted three seconds, but not to the host', async () => {
  openPage(asGuest());
  const socket = await connected(1, asGuest());
  vi.useFakeTimers();
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const host = async (host_connected: boolean, room = asGuest()) => {
    act(() => socket.receive({ type: 'snapshot', room: { ...room, host_connected } }));
    await pass(20);
  };
  await host(false);
  await pass(2900);
  await host(true);
  await host(false);
  await pass(2900);
  expect(screen.getByText('Live · 2 here')).toBeInTheDocument();
  await pass(100);
  expect(screen.getByText('The host is not connected right now')).toBeInTheDocument();
  await host(true);
  expect(screen.getByText('Live · 2 here')).toBeInTheDocument();
  await host(false, partyRoom());
  await pass(3100);
  expect(screen.getByText('Live · 1 here')).toBeInTheDocument();
});

it('leads with each arrow key to the control beside it, or nowhere', async () => {
  server.use(
    suggested(partySuggestion('Moss')),
    http.get(`${BASE_URL}/api/v2/catalog/items/lost`, () => problemResponse('gone', 404)),
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({
        state: 'available',
        allowed: true,
        picker: true,
        lobby_ready: true,
        selection_mode_switch: true,
      }),
    ),
  );
  openPage();
  const socket = await connected(1);
  await screen.findByRole('button', { name: 'Suggestions · 1' });
  const walk = async (...steps: [keyof typeof KEY, string][]) => {
    for (const [key, name] of steps) {
      await pressKey(KEY[key]);
      expect(document.activeElement, `after ${key}`).toHaveTextContent(name);
    }
  };
  await walk(
    ['left', 'Pick a title'],
    ['right', 'Pick a title'],
    ['down', 'Suggestions · 1'],
    ['right', 'Suggestions · 1'],
    ['down', 'Open the floor to votes'],
    ['down', 'Open the floor to votes'],
    ['right', 'Open the floor to votes'],
    ['up', 'Suggestions · 1'],
    ['up', 'Pick a title'],
    ['up', 'Rules'],
    ['left', 'Rules'],
    ['up', 'Rules'],
    ['right', 'Leave'],
    ['right', 'End room'],
    ['right', 'End room'],
    ['down', 'Pick a title'],
  );

  // With a title they stand beside each other, and the third one below the first two.
  const room = asGuest({ generation: 6, selected_content_id: 'lost' });
  await tell(socket, room);
  const last = screen.getByRole('button', { name: 'Suggestions · 1' });
  Object.defineProperty(last, 'offsetTop', { value: 90 });
  await walk(
    ['left', "I'm ready"],
    ['right', 'Suggest something'],
    ['right', 'Suggest something'],
    ['down', 'Suggestions · 1'],
    ['right', 'Suggestions · 1'],
    ['up', "I'm ready"],
    ['up', 'Leave'],
  );
});
