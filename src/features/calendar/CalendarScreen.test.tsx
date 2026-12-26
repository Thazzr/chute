import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { delay, HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { BASE_URL, problemResponse } from '../../test/apiFixtures';
import { library } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { CalendarMemory } from './calendarMemory';
import { CalendarScreen } from './CalendarScreen';

type Day = components['schemas']['CalendarDay'];
type Event = components['schemas']['CalendarEvent'];

const server = setupServer();
const zone = process.env.TZ;
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  window.localStorage.clear();
  // Sunday noon in UTC is Monday, 4 January, in Auckland.
  process.env.TZ = 'Pacific/Auckland';
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-03T12:30:00Z') });
});
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
afterAll(() => server.close());

const event = (id: string, more: Partial<Event> = {}): Event => ({
  content_id: id,
  title: `Title ${id}`,
  type: 'movie',
  air_date: '2027-01-04',
  local_air_date: '2027-01-04',
  badges: [],
  watched: false,
  ...more,
});
const day = (date: string, ...items: Event[]): Day => ({ date, items });

/** `status` refuses the week; `libraries` are the ids of the profile's libraries, one unless given. */
function serve({
  events = [],
  status,
  libraries = ['1'],
}: { events?: Day[]; status?: number; libraries?: string[] } = {}) {
  const reads: Record<string, string>[] = [];
  serveSettings(server);
  server.use(
    http.get(`${BASE_URL}/api/v2/user/libraries`, () =>
      HttpResponse.json({ items: libraries.map((id) => library({ id, name: `Library ${id}` })) }),
    ),
    http.get(`${BASE_URL}/api/v2/calendar`, ({ request }) => {
      reads.push(Object.fromEntries(new URL(request.url).searchParams));
      return status ? problemResponse('refused', status) : HttpResponse.json({ events });
    }),
  );
  return reads;
}

/** Without the shell's bar the focus starts on the first control, the preset. */
function open(queryClient?: QueryClient) {
  const onOpenDetail = vi.fn();
  const view = renderWithSilo(
    <CalendarScreen memory={new CalendarMemory()} onOpenDetail={onOpenDetail} />,
    { queryClient },
  );
  return { ...view, onOpenDetail };
}

const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

const press = async (...keys: number[]) => {
  for (const key of keys) await pressKey(key);
};

it('reads the shown week in the TV’s time zone with the preset’s filter, and goes to the weeks around it', async () => {
  const reads = serve();
  open();
  const read = (start: string, end: string, filter: string) => ({
    start,
    end,
    filter,
    timezone: 'Pacific/Auckland',
  });
  const thisWeek = read('2027-01-04', '2027-01-10', 'following');
  await waitFor(() => expect(reads).toEqual([thisWeek]));

  // Previous week, then Today at the end of the line, then the next week.
  await press(KEY.down, KEY.enter);
  await waitFor(() => expect(reads[1]).toEqual(read('2026-12-28', '2027-01-03', 'following')));
  expect(screen.getByTestId('calendar-range')).toHaveTextContent(/^Dec 28, 2026 – Jan 3, 2027$/);
  await press(KEY.right, KEY.right, KEY.enter);
  expect(screen.getByTestId('calendar-range')).toHaveTextContent(/^Jan 4 – 10, 2027$/);
  await press(KEY.left, KEY.enter);
  await waitFor(() =>
    expect(reads[reads.length - 1]).toEqual(read('2027-01-11', '2027-01-17', 'following')),
  );

  await press(KEY.up, KEY.right, KEY.enter);
  await waitFor(() =>
    expect(reads[reads.length - 1]).toEqual(read('2027-01-11', '2027-01-17', 'trending')),
  );
  await press(KEY.right, KEY.enter);
  await waitFor(() =>
    expect(reads[reads.length - 1]).toEqual(read('2027-01-11', '2027-01-17', 'everything')),
  );

  // The controls stand, and keep the focus, while a week is on its way.
  server.use(http.get(`${BASE_URL}/api/v2/calendar`, () => delay('infinite')));
  await press(KEY.down, KEY.enter);
  expect(screen.getByTestId('calendar-loading')).toBeInTheDocument();
  expect(screen.getByTestId('calendar-range')).toHaveTextContent(/^Jan 18 – 24, 2027$/);
  expect(screen.getByRole('button', { name: 'Next week' })).toHaveFocus();
});

it('keeps the preset and the library for the next start, and lists all when the library is gone', async () => {
  const reads = serve({ libraries: ['1', '2', '3'] });
  const last = () => reads[reads.length - 1];
  const first = open();
  await press(KEY.right, KEY.enter, KEY.right, KEY.right);
  const choice = await screen.findByRole('button', { name: 'All Libraries' });
  expect(choice).toHaveFocus();
  await press(KEY.enter);
  expect(screen.getByRole('menuitemradio', { name: /All Libraries/ })).toHaveFocus();
  await press(KEY.down, KEY.down, KEY.enter);
  await waitFor(() => expect(last()).toMatchObject({ filter: 'trending', library_id: '2' }));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByRole('button', { name: 'Library 2' })).toHaveFocus();
  first.unmount();

  reads.length = 0;
  const second = open();
  expect(await screen.findByRole('button', { name: 'Library 2' })).toBeInTheDocument();
  await waitFor(() => expect(last()).toMatchObject({ filter: 'trending', library_id: '2' }));
  // No read of all libraries before it.
  expect(reads).toHaveLength(1);
  second.unmount();

  const without = serve({ libraries: ['1', '3'] });
  open();
  await waitFor(() => expect(without).toHaveLength(1));
  expect(without[0]).not.toHaveProperty('library_id');
  expect(await screen.findByRole('button', { name: 'All Libraries' })).toBeInTheDocument();
});

it('says for each preset that its week is empty, and of a day without entries that nothing is scheduled', async () => {
  serve();
  open();
  expect(
    await screen.findByText('Nothing upcoming from shows you follow this week.'),
  ).toBeInTheDocument();
  // One library: nothing to choose.
  expect(screen.queryByRole('button', { name: /Librar/ })).toBeNull();
  await press(KEY.right, KEY.enter);
  expect(await screen.findByText('Nothing trending this week.')).toBeInTheDocument();
  await press(KEY.right, KEY.enter);
  expect(await screen.findByText('Nothing scheduled this week.')).toBeInTheDocument();

  await press(KEY.down, KEY.down, KEY.right, KEY.enter);
  expect(screen.getByTestId('notice')).toHaveTextContent(
    'Nothing scheduled for Tuesday, January 5.',
  );
  expect(screen.getByRole('button', { name: 'Tue 5' })).toHaveFocus();
});

it('offers Retry after a failed read, and keeps the rows with a notice when a later one fails', async () => {
  serve({ status: 500 });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = open(queryClient);
  expect(await screen.findByText('Failed to load the calendar.')).toBeInTheDocument();
  await press(KEY.down, KEY.down);
  // Nobody knows yet what the day has.
  await press(KEY.enter);
  expect(screen.queryByTestId('notice')).toBeNull();
  await press(KEY.down);
  expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
  serve({ events: [day('2027-01-05', event('film'))] });
  await press(KEY.enter);
  const row = await screen.findByTestId('row-title');
  expect(screen.getByRole('button', { name: /^Mon 4/ })).toHaveFocus();

  later(1);
  serve({ status: 500 });
  await act(() => queryClient.refetchQueries({ queryKey: ['calendar'] }));
  expect(await screen.findByText("Couldn't refresh the calendar.")).toBeInTheDocument();
  expect(row).toBeInTheDocument();

  // A failure from before the page opened is no news.
  unmount();
  later(1);
  server.use(http.get(`${BASE_URL}/api/v2/calendar`, () => delay('infinite')));
  open(queryClient);
  expect(await screen.findByTestId('row-title')).toBeInTheDocument();
  expect(screen.queryByTestId('notice')).toBeNull();
});

it('reads the week again whenever the page opens, so a title played meanwhile has its tick', async () => {
  const queryClient = new QueryClient();
  serve({ events: [day('2027-01-05', event('film'))] });
  const { unmount } = open(queryClient);
  await screen.findByRole('button', { name: /Title film/ });
  unmount();
  serve({ events: [day('2027-01-05', event('film', { watched: true }))] });
  open(queryClient);
  expect(await screen.findByRole('img', { name: 'Watched' })).toBeInTheDocument();
});

it('shows a row per day that has entries, each entry with what it is, its local time and whether it was watched', async () => {
  serve({
    events: [
      day('2027-01-04', event('special', { type: 'season_premiere', season_number: 0 })),
      day(
        '2027-01-05',
        event('film', { badges: ['digital'], watched: true }),
        event('episode', {
          type: 'episode',
          season_number: 1,
          episode_number: 2,
          episode_title: 'The Second',
          air_time: '09:00',
          air_at: '2027-01-05T07:15:00Z',
        }),
      ),
      day('2027-01-06'),
      day('2027-01-10', event('season', { type: 'season_premiere', season_number: 3 })),
    ],
  });
  open();
  const titles = await screen.findAllByTestId('row-title');
  expect(titles.map((title) => title.textContent)).toEqual([
    'Today · Monday, January 4',
    'Tuesday, January 5',
    'Sunday, January 10',
  ]);
  expect(screen.getAllByRole('button', { name: /has events/ })).toHaveLength(3);

  const card = (id: string) =>
    within(screen.getByRole('button', { name: new RegExp(`Title ${id}`) }));
  expect(card('film').getByTestId('card-sub')).toHaveTextContent(/^Movie$/);
  expect(card('film').getByText('Digital')).toBeInTheDocument();
  expect(card('film').getByRole('img', { name: 'Watched' })).toBeInTheDocument();
  expect(card('episode').getByTestId('card-sub')).toHaveTextContent(/^S1 · E2 – The Second$/);
  expect(card('episode').getByTestId('card-time')).toHaveTextContent(/^8:15 PM$/);
  expect(card('episode').queryByRole('img', { name: 'Watched' })).toBeNull();
  expect(card('special').getByTestId('card-sub')).toHaveTextContent(/^Specials$/);
  expect(card('season').getByTestId('card-sub')).toHaveTextContent(/^Season 3$/);
});

it('walks from the controls into the rows; a day leads to its row, a film to its page and an episode to its series', async () => {
  const dates = ['04', '05', '06', '07', '08', '09', '10'].map((d) => `2027-01-${d}`);
  serve({
    events: dates.map((date) =>
      day(date, event(`film${date}`), event(`e${date}`, { type: 'episode', series_id: 'show' })),
    ),
  });
  const { onOpenDetail } = open(new QueryClient());
  await screen.findAllByTestId('row-title');
  // Presets, the week's line, days, first row.
  await press(KEY.down, KEY.down);
  expect(screen.getByRole('button', { name: /^Mon 4/ })).toHaveFocus();
  await press(KEY.down, KEY.enter);
  expect(onOpenDetail).toHaveBeenLastCalledWith({ itemId: 'film2027-01-04' });
  await press(KEY.right, KEY.enter);
  expect(onOpenDetail).toHaveBeenLastCalledWith({ itemId: 'show' });

  // Another preset starts its rows at their first entry, also one that was read before.
  for (const preset of [KEY.right, KEY.left]) {
    await press(KEY.up, KEY.up, KEY.up, preset, KEY.enter);
    await screen.findAllByTestId('row-title');
    await press(KEY.down, KEY.down, KEY.down);
    expect(screen.getByRole('button', { name: /Title film2027-01-04/ })).toHaveFocus();
    await press(KEY.right);
    expect(screen.getByRole('button', { name: /Title e2027-01-04/ })).toHaveFocus();
  }

  // Sunday's row is so far down that its cards are not built yet.
  await press(KEY.up, ...dates.slice(1).map(() => KEY.right));
  expect(screen.getByRole('button', { name: /^Sun 10/ })).toHaveFocus();
  expect(screen.queryByRole('button', { name: /Title film2027-01-10/ })).toBeNull();
  await press(KEY.enter);
  expect(screen.getByRole('button', { name: /Title film2027-01-10/ })).toHaveFocus();
});
