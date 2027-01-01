// How long the app is in a Watch Party: from entering its room until the room's page is off the
// stack, whichever way it goes. In place of the shell stands the page that enters a room.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../api/session';
import { ProfileLaunchPrefs } from '../features/profiles/launchPrefs';
import { watchPartyRoomKey, type WatchPartyRoom } from '../features/watchParty/queries';
import { WatchPartyScreen } from '../features/watchParty/WatchPartyScreen';
import { I18nProvider } from '../i18n';
import { getPlatform, setPlatformForTests } from '../platform';
import { account, BASE_URL } from '../test/apiFixtures';
import { FakeSocket } from '../test/fakeSocket';
import { profile, profileCollection } from '../test/flowFixtures';
import { KEY, pressKey } from '../test/keys';
import { partyRoom, roomTicket } from '../test/partyFixtures';
import { memoryStorage, testDevice } from '../test/renderFlow';
import { FlowApp } from './FlowApp';
import { useNavigator, type NavApi } from './nav';
import { createQueryClient, SCREEN_CACHE_MS } from './queryClient';
import { ServerRegistry } from './servers';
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
beforeEach(() => {
  tickets = [];
  const handlers = new Set<typeof relaunch>();
  relaunch = (params) => handlers.forEach((handler) => handler(params));
  setPlatformForTests({
    ...getPlatform(),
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
  const storage = memoryStorage();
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
