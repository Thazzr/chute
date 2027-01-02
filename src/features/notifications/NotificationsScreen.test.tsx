import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { delay, HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { ShellScreen } from '../../app/shell/ShellScreen';
import { ShellMemory } from '../../app/shell/tabs';
import { SiloProvider } from '../../app/SiloContext';
import { Session } from '../../api/session';
import { BASE_URL, problemResponse } from '../../test/apiFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { serveForYou } from '../../test/forYouFixtures';
import { serveHome } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import {
  notification,
  notificationCapabilities,
  NOTIFICATIONS,
} from '../../test/notificationsFixtures';
import { memoryStorage, renderWithSilo, testDevice } from '../../test/renderFlow';
import { requestsStatus } from '../../test/requestsFixtures';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { pickFromGroup } from '../../test/topBar';
import { NotificationsMemory } from './notificationsMemory';
import { NotificationsScreen } from './NotificationsScreen';
import { useNotifications, useNotificationsOffered, useUnreadCount } from './queries';

type Page = components['schemas']['NotificationListOutputBody'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const says = (more: Parameters<typeof notificationCapabilities>[0]) => () =>
  HttpResponse.json(notificationCapabilities(more));
const yes = says({});
const refuses = (status: number) => () => problemResponse('refused', status);

it.each<[string, reads: (() => Response)[], offered: boolean]>([
  ['the server says yes', [yes], true],
  ['a later read fails', [yes, refuses(500)], true],
  ['the route is missing later', [yes, refuses(404)], false],
  ['the first read fails', [refuses(500)], false],
  ['the profile may not', [says({ allowed: false })], false],
  ['they are not set up', [says({ state: 'not_configured' })], false],
  ['the inbox is off', [says({ in_app: { enabled: false } })], false],
])('whether there is a page when %s', async (_, reads, offered) => {
  let read = 0;
  let asked = 0;
  server.use(
    http.get(`${NOTIFICATIONS}/capabilities`, () => {
      asked += 1;
      return reads[read]!();
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const session = signedInSession();
  const { result } = renderHook(useNotificationsOffered, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
          {children}
        </SiloProvider>
      </QueryClientProvider>
    ),
  });
  const readAgain = () =>
    act(async () => {
      await queryClient.refetchQueries();
      // React Query tells the hook a task later.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  // Not before the first answer.
  expect(result.current).toBe(false);
  for (; read < reads.length; read += 1) await readAgain();
  expect(result.current).toBe(offered);

  // Only a server without the route is not asked any more.
  read = reads.length - 1;
  const before = asked;
  await readAgain();
  expect(asked > before).toBe(reads[read]!().status !== 404);
});

const film = (number: number) =>
  notification({
    id: `n${number}`,
    type: 'request.approved',
    reason_flags: { title: `Film ${number}` },
  });
const page = (cutoff: string, from: number, count: number, next_cursor?: string): Page => ({
  items: Array.from({ length: count }, (_, i) => film(from + i)),
  page: { has_more: !!next_cursor, next_cursor },
  read_cutoff: cutoff,
});

/** Five films on two pages; one has come in between the two reads, so the second repeats the last one. */
function serveInbox(render = true) {
  server.use(
    http.get(NOTIFICATIONS, ({ request }) =>
      HttpResponse.json(
        new URL(request.url).searchParams.has('cursor')
          ? page('second', 3, 3)
          : page('first', 1, 3, 'c'),
      ),
    ),
    http.get(`${NOTIFICATIONS}/unread-count`, () => HttpResponse.json({ count: 5 })),
    http.get(`${BASE_URL}/api/v2/requests/status`, refuses(404)),
  );
  serveSettings(server);
  if (render) renderPage();
}

function renderPage(open = () => undefined) {
  renderWithSilo(
    <NotificationsScreen
      memory={new NotificationsMemory()}
      onOpenDetail={open}
      onOpenRequest={open}
    />,
    { session: signedInSession() },
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });

it('marks all as read up to where the first page was read, with the second one loaded', async () => {
  serveInbox();
  const through: unknown[] = [];
  server.use(
    http.post(`${NOTIFICATIONS}/read-all`, async ({ request }) => {
      through.push(await request.json());
      await delay(50);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  await waitFor(() => expect(button(/Film 5/)).toBeInTheDocument());
  // The repeated one is one line, and not one that unfolds.
  expect(button(/Film 3/)).not.toHaveAttribute('aria-expanded');
  act(() => button('Mark all as read').click());
  await waitFor(() => expect(button('Mark all as read')).toHaveAttribute('aria-disabled', 'true'));
  act(() => button('Mark all as read').click());
  await waitFor(() => expect(button('Mark all as read')).toHaveAttribute('aria-disabled', 'false'));
  expect(through).toEqual([{ through: 'first' }]);
});

it('says when a notification could not be marked, and reads the list again', async () => {
  serveInbox();
  const read = vi.fn();
  server.events.on('request:start', ({ request }) => {
    if (request.url.startsWith(`${NOTIFICATIONS}?`)) read();
  });
  server.use(http.post(`${NOTIFICATIONS}/n1/read`, refuses(500)));
  await waitFor(() => expect(button(/Film 5/)).toBeInTheDocument());
  expect(read).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  await pressKey(KEY.down);
  expect(button(/Film 1/)).toHaveFocus();
  await pressKey(KEY.enter);
  expect(await screen.findByText('The notification could not be marked as read.')).toBeVisible();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  server.events.removeAllListeners();
});

it('shows the count from after the marking, not one that was asked for before it', async () => {
  serveInbox();
  const held: (() => void)[] = [];
  server.use(
    http.get(`${NOTIFICATIONS}/unread-count`, async () => {
      const count = held.length === 0 ? 5 : 4;
      const wait = new Promise<void>((resolve) => held.push(resolve));
      if (count === 5) await wait;
      return HttpResponse.json({ count });
    }),
    http.post(`${NOTIFICATIONS}/n1/read`, () => new HttpResponse(null, { status: 204 })),
  );
  await waitFor(() => expect(button(/Film 1/)).toBeInTheDocument());
  await waitFor(() => expect(held).toHaveLength(1));
  act(() => button(/Film 1/).click());
  expect(await screen.findByRole('tab', { name: 'Unread (4)' })).toBeInTheDocument();
  await act(async () => {
    held[0]!();
    await delay(50);
  });
  expect(screen.getByRole('tab', { name: 'Unread (4)' })).toBeInTheDocument();
});

it('asks for the next page near the end of the list, once at a time, and for one that failed at the next step', async () => {
  serveInbox(false);
  let asked = 0;
  let answer = () => undefined as void;
  server.use(
    http.get(NOTIFICATIONS, async ({ request }) => {
      if (!new URL(request.url).searchParams.has('cursor')) {
        return HttpResponse.json(page('first', 1, 13, 'c'));
      }
      asked += 1;
      // Not at once: the list would not see that the page was on its way.
      await delay(20);
      if (asked === 1) return problemResponse('unavailable', 503);
      await new Promise<void>((resolve) => (answer = resolve));
      return HttpResponse.json(page('second', 14, 3));
    }),
  );
  renderPage();
  await screen.findByRole('button', { name: /Film 1(?!\d)/ });
  const stepTo = async (number: number) => {
    await pressKey(KEY.down);
    expect(button(new RegExp(`Film ${number}(?!\\d)`))).toHaveFocus();
    await act(() => delay(50));
  };
  for (const number of [1, 2, 3]) await stepTo(number);
  expect(asked).toBe(0);
  await stepTo(4);
  // It fails, and time alone does not ask again.
  await act(() => delay(100));
  expect(asked).toBe(1);
  await stepTo(5);
  expect(asked).toBe(2);
  await stepTo(6);
  expect(asked).toBe(2);
  await act(async () => answer());
  for (const number of [7, 8, 9, 10]) await stepTo(number);
  expect(await screen.findByRole('button', { name: /Film 14/ })).toBeInTheDocument();
  expect(asked).toBe(2);
});

it('leads nowhere from a decided request without a page to request from: OK marks it, then the line is spent', async () => {
  serveInbox(false);
  const open = vi.fn();
  let read_at: string | null = null;
  server.use(
    http.get(`${BASE_URL}/api/v2/requests/status`, () =>
      HttpResponse.json(requestsStatus({ allowed: false })),
    ),
    http.get(NOTIFICATIONS, () =>
      HttpResponse.json({
        items: [
          notification({
            type: 'request.approved',
            reason_flags: { title: 'Barred', media_type: 'movie', tmdb_id: 102 },
            read_at,
          }),
        ],
        page: { has_more: false },
        read_cutoff: 'c',
      }),
    ),
    http.post(`${NOTIFICATIONS}/n1/read`, () => {
      read_at = '2026-12-30T10:00:00.000Z';
      return new HttpResponse(null, { status: 204 });
    }),
  );
  renderPage(open);
  const line = await screen.findByRole('button', { name: /Barred/ });
  expect(line).toHaveAttribute('aria-disabled', 'false');
  await pressKey(KEY.down);
  await pressKey(KEY.enter);
  await waitFor(() => expect(line).toHaveAttribute('aria-disabled', 'true'));
  expect(line).toHaveFocus();
  expect(open).not.toHaveBeenCalled();
});

it('goes through its states in the shell, and to Home when the server keeps none any more', async () => {
  const ignore = () => undefined;
  serveSettings(server);
  serveHome(server);
  serveForYou(server);
  const list = (answer: () => Response | Promise<Response>) =>
    server.use(http.get(NOTIFICATIONS, answer));
  const one: Page = {
    items: [notification({ type: 'issue.reply', reason_flags: { title: 'Moss' } })],
    page: { has_more: false },
    read_cutoff: 'c',
  };
  server.use(
    http.get(`${NOTIFICATIONS}/capabilities`, yes),
    http.get(`${NOTIFICATIONS}/unread-count`, () => HttpResponse.json({ count: 100 })),
    http.get(`${BASE_URL}/api/v2/requests/status`, refuses(404)),
  );
  list(refuses(500));
  const { queryClient } = renderWithSilo(
    <ShellScreen
      memory={new ShellMemory()}
      onPlay={ignore}
      onOpenDetail={ignore}
      onExploreSection={ignore}
      onWatchTonight={ignore}
      onOpenRequest={ignore}
      onOpenCollection={ignore}
      onOpenPerson={ignore}
      onOpenBoxSet={ignore}
      onEnterRoom={() => undefined}
      onSwitchProfile={ignore}
      onSwitchServer={ignore}
      onOpenSettings={ignore}
      launchMode="every"
      onLaunchMode={ignore}
    />,
    { session: signedInSession() },
  );
  const readAgain = (key: string) =>
    act(() => queryClient.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes(key) }));

  await pickFromGroup('Discover', 'Notifications, 99+ unread');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus());
  let answer = ignore as () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  list(async () => {
    await held;
    return HttpResponse.json(one);
  });
  await pressKey(KEY.enter);
  expect(await screen.findByTestId('notifications-loading')).toBeInTheDocument();
  await restoreDelayPassed();
  expect(screen.getByTestId('notifications')).toContainElement(
    document.activeElement as HTMLElement,
  );
  await act(async () => answer());
  const line = await screen.findByRole('button', { name: /Moss/ });
  await pressKey(KEY.down);
  expect(line).toHaveFocus();

  list(refuses(500));
  await readAgain('list');
  expect(await screen.findByText("Couldn't refresh your notifications.")).toBeInTheDocument();
  expect(line).toHaveFocus();

  list(() => HttpResponse.json({ ...one, items: [] } satisfies Page));
  await readAgain('list');
  expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  await restoreDelayPassed();
  expect(screen.getByRole('tab', { name: 'All' })).toHaveFocus();

  server.use(http.get(`${NOTIFICATIONS}/capabilities`, says({ allowed: false })));
  await readAgain('notificationsOffered');
  await waitFor(() => expect(screen.queryByTestId('notifications')).toBeNull());
  await restoreDelayPassed();
  expect(screen.getByRole('button', { name: 'Home' })).toHaveFocus();
});

it("never shows a profile what another one's reads have left", async () => {
  server.use(
    http.get(NOTIFICATIONS, async ({ request }) => {
      if (request.headers.get('X-Profile-Id') !== 'p1') await delay('infinite');
      return HttpResponse.json({ items: [notification()], read_cutoff: 'c' } satisfies Page);
    }),
    http.get(`${NOTIFICATIONS}/unread-count`, async ({ request }) => {
      if (request.headers.get('X-Profile-Id') !== 'p1') await delay('infinite');
      return HttpResponse.json({ count: 3 });
    }),
  );
  const queryClient = new QueryClient();
  const readAs = (profileId: string) => {
    const session = new Session(memoryStorage());
    session.set({ ...signedInSession().get()!, profileId });
    return renderHook(
      () => ({ count: useUnreadCount(), items: useNotifications('all').data?.items.length ?? 0 }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
              {children}
            </SiloProvider>
          </QueryClientProvider>
        ),
      },
    ).result;
  };
  const first = readAs('p1');
  await waitFor(() => expect(first.current).toEqual({ count: 3, items: 1 }));
  expect(readAs('p2').current).toEqual({ count: 0, items: 0 });
});
