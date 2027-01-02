// Hiding a title of the picker against a fake socket: what the room is asked, and what follows from what
// it says, or from the picker when it says nothing.
import { act, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../../app/queryClient';
import { BASE_URL } from '../../../test/apiFixtures';
import { FakeSocket } from '../../../test/fakeSocket';
import { pressYellowKey } from '../../../test/hold';
import { homeSection, resumeEpisode } from '../../../test/homeFixtures';
import { KEY, pressKey } from '../../../test/keys';
import { partyRoom, roomTicket } from '../../../test/partyFixtures';
import { renderWithSilo } from '../../../test/renderFlow';
import { signedInSession } from '../../../test/spoilerFixtures';
import { PartyConnection, PartyProvider } from '../party';
import { watchPartyRoomKey } from '../queries';
import { PickerMemory } from './pickerMemory';
import { PickerScreen } from './PickerScreen';
import type { Picker } from './rows';

const FAILED = "That didn't work. Try again.";
const PARTY = `${BASE_URL}/api/v2/watch-together`;
const server = setupServer();
beforeAll(() => server.listen());
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
  hidden = [];
  reads = 0;
});
afterAll(() => server.close());

/** What the server has hidden, and how often it was asked for the picker. */
let hidden: string[] = [];
let reads = 0;

const entered = { room: partyRoom(), room_access_token: 'proof' };
const film = (id: string) => resumeEpisode(id, { type: 'movie', title: id, series_id: undefined });
const button = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name}`) });

/** Opens the picker, goes to the second of three films the viewer has begun, and asks for its menu. */
async function openMenu(party_upgrades = true) {
  server.use(
    http.get(`${PARTY}/capabilities`, () =>
      HttpResponse.json({ state: 'available', allowed: true, party_upgrades }),
    ),
    http.post(`${PARTY}/rooms/room-1/ws-ticket`, () => HttpResponse.json(roomTicket('one-use'))),
    http.get(`${PARTY}/rooms/room-1`, () => HttpResponse.json(entered)),
    http.get(`${PARTY}/rooms/room-1/picker`, () => {
      reads += 1;
      const rest: Picker = { continue_together: [], members: [], watchlist_union: [] };
      return HttpResponse.json({ ...rest, hidden_personal: hidden });
    }),
    http.get(`${BASE_URL}/api/v2/home/sections`, () => {
      const items = ['One', 'Two', 'Three'].map(film);
      const sections = [homeSection('mine', 3, { section_type: 'continue_watching', items })];
      return HttpResponse.json({ sections });
    }),
    http.all(`${BASE_URL}/*`, () => new HttpResponse(null, { status: 404 })),
  );
  const queryClient = createQueryClient();
  queryClient.setQueryData(watchPartyRoomKey(BASE_URL, 'p1', 'room-1'), entered);
  const onOpen = vi.fn();
  renderWithSilo(
    <PartyProvider>
      <PartyConnection roomId="room-1" onShow={vi.fn()} />
      <PickerScreen roomId="room-1" memory={new PickerMemory().of({})} onOpen={onOpen} />
    </PartyProvider>,
    { session: signedInSession(), queryClient },
  );
  await waitFor(() => expect(button('Two')).not.toBeNull());
  await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
  const socket = FakeSocket.last();
  await act(async () => {
    socket.open();
    socket.receive({ type: 'snapshot', room: partyRoom() });
  });
  await pressKey(KEY.down);
  await pressKey(KEY.right);
  expect(button('Two')).toHaveFocus();
  await pressYellowKey();
  /** What the room was asked last, without the id of the question, which `answer` answers. */
  const asked = () => {
    const { request_id, ...frame } = socket
      .frames()
      .filter(({ type }) => String(type).startsWith('hide_'))
      .at(-1)!;
    return { frame, answer: (ok: boolean) => receive({ type: 'party_result', request_id, ok }) };
  };
  const receive = (frame: object) => act(async () => socket.receive(frame));
  return { asked, onOpen, queryClient };
}

/** Chooses the menu's one entry; the focus is on the notice's button then, and the film is gone. */
async function hide() {
  expect(button('Hide for me')).toHaveFocus();
  await pressKey(KEY.enter);
  await waitFor(() => expect(button('Undo')).toHaveFocus());
  await waitFor(() => expect(button('Two')).toBeNull());
  await waitFor(() => expect(FakeSocket.last().sent.join()).toContain('hide_personal'));
}

it('hides a film of the viewer at once, and brings it back with the focus', async () => {
  const { asked, queryClient } = await openMenu();
  // The picker is being read as the viewer hides the film, and that answer does not know of it.
  let answer!: () => void;
  const before = new Promise<void>((resolve) => (answer = resolve));
  server.use(http.get(`${PARTY}/rooms/room-1/picker`, () => before, { once: true }));
  const queryKey = [...watchPartyRoomKey(BASE_URL, 'p1', 'room-1'), 'picker'];
  act(() => void queryClient.invalidateQueries({ queryKey }));
  await hide();
  answer();
  await waitFor(() => expect(reads).toBe(2));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(button('Two')).toBeNull();
  expect(asked().frame).toEqual({ type: 'hide_personal', content_id: 'Two', hidden: true });
  hidden = ['Two'];
  await asked().answer(true);
  await waitFor(() => expect(reads).toBe(3));
  expect(button('Two')).toBeNull();
  await pressKey(KEY.enter);
  await waitFor(() => expect(asked().frame).toMatchObject({ content_id: 'Two', hidden: false }));
  hidden = [];
  await asked().answer(true);
  await waitFor(() => expect(button('Two')).toHaveFocus());
});

it('gives the focus to the neighbour, and says so and brings the film back when the room refuses', async () => {
  const { asked } = await openMenu();
  await hide();
  await pressKey(KEY.down);
  await waitFor(() => expect(button('Three')).toHaveFocus());
  // The picker cannot be read then either.
  server.use(
    http.get(`${PARTY}/rooms/room-1/picker`, () => new HttpResponse(null, { status: 500 })),
  );
  await asked().answer(false);
  expect(await screen.findByText(FAILED)).toBeInTheDocument();
  await waitFor(() => expect(button('Two')).not.toBeNull());
});

it('asks for nothing when the viewer wants the film back before the room has refused to hide it', async () => {
  const { asked } = await openMenu();
  await hide();
  await pressKey(KEY.enter);
  await asked().answer(false);
  expect(await screen.findByText(FAILED)).toBeInTheDocument();
  await waitFor(() => expect(button('Two')).not.toBeNull());
  expect(asked().frame).toMatchObject({ hidden: true });
});

it.each([
  ['has hidden it', ['Two'], null],
  ['has not', [], FAILED],
])('goes by what the picker says when there is no answer: the server %s', async (_, now, told) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openMenu();
  await hide();
  hidden = now;
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await waitFor(() => expect(reads).toBe(2));
  if (told) await screen.findByText(told);
  expect(button('Two') === null).toBe(told === null);
  if (!told) expect(screen.queryByText(FAILED)).toBeNull();
});

it('has no menu where the server cannot hide', async () => {
  const { onOpen } = await openMenu(false);
  expect(button('Hide for me')).toBeNull();
  await pressKey(KEY.enter);
  expect(onOpen).toHaveBeenCalledOnce();
});
