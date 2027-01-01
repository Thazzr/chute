// The room's page against a fake socket: what it makes of what the room and the server tell. The
// tests' layout stacks everything, so Down leads from Leave to End room and on to the stage.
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
import { partyMember, partyRoom, roomTicket } from '../../test/partyFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { signedInSession } from '../../test/spoilerFixtures';
import { PartyRoomScreen } from './PartyRoomScreen';
import { watchPartyRoomKey, type RoomSnapshot, type WatchPartyRoom } from './queries';
import { WatchPartyScreen } from './WatchPartyScreen';

const PARTY = `${BASE_URL}/api/v2/watch-together`;
const ROOM = `${PARTY}/rooms/room-1`;
const KEY_OF_ROOM = watchPartyRoomKey(BASE_URL, 'p1', 'room-1');

// As the development build runs, where a page is closed and opened again as it mounts.
configure({ reactStrictMode: true });

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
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
  );
});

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
  const { unmount } = renderWithSilo(<PartyRoomScreen roomId="room-1" onLeave={onLeave} />, {
    session: signedInSession(),
    queryClient,
    cardPrefs: false,
  });
  return { onLeave, queryClient, unmount };
}

/** Lets something happen, and what React Query tells of it a moment later reach the page. */
const settled = (happens: () => void) =>
  act(async () => {
    happens();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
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
  await pressKey(KEY.down);
  await pressKey(KEY.down);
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
  await pressKey(KEY.down);
  await pressKey(KEY.enter);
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

it('can take the room over again after the profile joined on another device, and forgets it with the page', async () => {
  const { queryClient, unmount } = openPage();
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
  await settled(unmount);
  expect(queryClient.getQueryData(KEY_OF_ROOM)).toBeUndefined();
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
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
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
  expect(screen.getByRole('button', { name: 'Leave' })).toHaveFocus();
  await tell(socket, { ...guest('slow', 8), self_can_manage_room: true });
  expect(screen.getByRole('status', { name: 'Loading title' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: "I'm ready" })).toBeNull();
  await tell(socket, guest('slow', 9));
  expect(screen.getByRole('button', { name: 'Leave' })).toHaveFocus();

  act(() => socket.drop());
  await pressKey(KEY.down);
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

it('counts the people it has no room for', async () => {
  openPage();
  const members = [...'ABCDEFGHI'].map((name) => partyMember(name));
  await connected(1, partyRoom({ members }));
  expect(screen.getByText('People · 9')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  expect(screen.getByText('and 3 more')).toBeInTheDocument();
});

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
  renderWithSilo(<WatchPartyScreen onEnterRoom={onEnterRoom} />, {
    session: signedInSession(),
    cardPrefs: false,
  });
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
  renderWithSilo(<WatchPartyScreen onEnterRoom={onEnterRoom} />, {
    session: signedInSession(),
    queryClient,
    cardPrefs: false,
  });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: known.code } });
  fireEvent.click(screen.getByRole('button', { name: 'Join' }));
  await waitFor(() => expect(onEnterRoom).toHaveBeenCalledWith('room-1'));
  expect(queryClient.getQueryData(KEY_OF_ROOM)).toEqual(answer(known, 'newer'));
});
