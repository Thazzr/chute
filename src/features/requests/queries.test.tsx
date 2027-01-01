import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { SiloProvider } from '../../app/SiloContext';
import type { components } from '../../api/generated/schema';
import { BASE_URL, problemResponse } from '../../test/apiFixtures';
import { testDevice } from '../../test/renderFlow';
import { mediaRequest, REQUESTS, requestsStatus } from '../../test/requestsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { useMyRequests, useRequestSearch, useRequestsOffered } from './queries';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  vi.useRealTimers();
  server.resetHandlers();
});
afterAll(() => server.close());

const says = (status: Parameters<typeof requestsStatus>[0]) => () =>
  HttpResponse.json(requestsStatus(status));
const yes = says({});
const downloading = mediaRequest({
  download: { phase: 'paused', downloads: 1, updated_at: '2026-12-01T10:00:00.000Z' },
});

/** A client of its own, and what gives it to a hook. */
function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const session = signedInSession();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
        {children}
      </SiloProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
}
const refuses = (status: number) => () => problemResponse('refused', status);

it.each<[string, reads: (() => Response)[], offered: boolean]>([
  ['the server says yes', [yes], true],
  ['a later read fails', [yes, refuses(500)], true],
  ['the server is out of reach later', [yes, () => HttpResponse.error()], true],
  ['the route is missing later', [yes, refuses(404)], false],
  ['the first read fails', [refuses(500)], false],
  ['requests are switched off', [says({ requests_enabled: false })], false],
])('whether requests are offered when %s', async (_, reads, offered) => {
  const answered = new Set<number>();
  let read = 0;
  server.use(
    http.get(`${REQUESTS}/status`, () => {
      answered.add(read);
      return reads[read]!();
    }),
  );
  const { queryClient, wrapper } = setup();
  const { result } = renderHook(() => useRequestsOffered(true), { wrapper });
  // Not before the first answer.
  expect(result.current).toBe(false);
  for (; read < reads.length; read += 1) {
    await act(async () => {
      await queryClient.refetchQueries();
      // React Query tells the hook a task later.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  expect(answered.size).toBe(reads.length);
  expect(result.current).toBe(offered);
});

it('asks a server without the route once, and offers no requests there', async () => {
  let asked = 0;
  server.use(
    http.get(`${REQUESTS}/status`, () => {
      asked += 1;
      return problemResponse('not_found', 404);
    }),
  );
  const { queryClient, wrapper } = setup();
  const { result } = renderHook(() => useRequestsOffered(true), { wrapper });
  await waitFor(() => expect(asked).toBe(1));
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  await act(() => queryClient.refetchQueries());
  expect(asked).toBe(1);
  expect(result.current).toBe(false);
});

it.each<[string, allowed: boolean, mine: () => Response, offered: boolean, whileOpen: boolean]>([
  ['that has made one', false, () => HttpResponse.json({ items: [downloading] }), true, true],
  ['that has made none', false, () => HttpResponse.json({ items: [] }), false, true],
  ['whose requests cannot be read', false, refuses(500), false, true],
  ['that is not barred', true, () => HttpResponse.json({ items: [] }), true, true],
])(
  'whether a barred profile has the page, and keeps it while it is open: one %s',
  async (_, allowed, mine, offered, whileOpen) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let asked = 0;
    server.use(
      http.get(`${REQUESTS}/status`, says({ allowed })),
      http.get(`${REQUESTS}/mine`, () => {
        asked += 1;
        return mine();
      }),
    );
    const { queryClient, wrapper } = setup();
    const { result, rerender } = renderHook(({ open }) => useRequestsOffered(open), {
      wrapper,
      initialProps: { open: false },
    });
    await waitFor(() =>
      expect(queryClient.getQueriesData({ queryKey: ['requests', 'status'] })[0]?.[1]).toBeTruthy(),
    );
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(result.current).toBe(offered);
    // Asked of a barred profile only, and not again and again.
    const once = asked;
    expect(once > 0).toBe(!allowed);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(asked).toBe(once);
    rerender({ open: true });
    expect(result.current).toBe(whileOpen);
  },
);

it("reads two pages of the account's requests at most, and again every half minute while they are shown and one is downloading", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const asked: string[] = [];
  let downloading = true;
  server.use(
    http.get(`${REQUESTS}/mine`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      const from = Number(query.get('cursor') ?? 0);
      asked.push(`${query.get('limit')} from ${from}`);
      const items = Array.from({ length: 50 }, (_, index) =>
        mediaRequest({ id: `r${from + index}` }),
      );
      if (downloading) {
        items[7]!.download = {
          phase: 'paused',
          downloads: 1,
          updated_at: '2026-12-01T10:00:00.000Z',
        };
      }
      return HttpResponse.json({ items, page: { has_more: true, next_cursor: String(from + 50) } });
    }),
  );
  const pages = ['50 from 0', '50 from 50'];
  const { wrapper } = setup();
  const { result, rerender } = renderHook(({ shown }) => useMyRequests({ shown }).data, {
    wrapper,
    initialProps: { shown: true },
  });
  await waitFor(() => expect(result.current).toHaveLength(100));
  expect(result.current!.map(({ id }) => id)).toEqual(
    Array.from({ length: 100 }, (_, index) => `r${index}`),
  );
  expect(asked).toEqual(pages);

  const halfMinute = () => act(() => vi.advanceTimersByTimeAsync(30_000));
  await halfMinute();
  await waitFor(() => expect(asked).toEqual([...pages, ...pages]));

  rerender({ shown: false });
  await halfMinute();
  expect(asked).toHaveLength(4);

  // Shown again, it is read once more, and with that nothing is downloading any longer.
  downloading = false;
  rerender({ shown: true });
  await halfMinute();
  await waitFor(() => expect(result.current!.some(({ download }) => download)).toBe(false));
  expect(asked).toHaveLength(6);
  await halfMinute();
  expect(asked).toHaveLength(6);
});

/** A title a search finds; the library has the ones with an id there. */
const found = (tmdb_id: number, library_content_id?: string) => ({
  media_type: 'movie',
  tmdb_id,
  title: `Title ${tmdb_id}`,
  availability: library_content_id ? 'available' : 'missing',
  library_content_id,
  in_watchlist: false,
  request: { requestable: true, following: false, requested_by_viewer: false },
});
const ids = (titles: { tmdb_id: number }[]) => titles.map(({ tmdb_id }) => tmdb_id);

it('searches for titles outside the library, passes over pages without one, and stops at a page that fails', async () => {
  const asked: string[] = [];
  const pages = [[found(1, 'm1')], [found(2, 'm2')], [found(3, 'm3'), found(4)], [found(5)]];
  let broken = true;
  server.use(
    http.get(`${REQUESTS}/search`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      asked.push(`${query.get('q')} ${query.get('media_type')} ${query.get('page')}`);
      const page = Number(query.get('page'));
      if (broken && page === 2) return problemResponse('unavailable', 503);
      return HttpResponse.json({
        page,
        total_pages: 4,
        total_results: 5,
        results: pages[page - 1]!,
      } satisfies components['schemas']['RequestMediaPage']);
    }),
  );
  const { wrapper } = setup();
  const { result, rerender } = renderHook(({ text }) => useRequestSearch(text, 'movie'), {
    wrapper,
    initialProps: { text: 'a' },
  });
  const rest = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  await rest();
  // One character is no search.
  expect(asked).toEqual([]);
  expect(result.current).toMatchObject({ titles: [], searching: false, nothing: false });

  rerender({ text: 'ab' });
  expect(result.current.searching).toBe(true);
  await waitFor(() => expect(result.current.failed).toBe(true));
  await rest();
  // The page that failed has its retries, and that is the end of it.
  expect(asked).toEqual(['ab movie 1', 'ab movie 2', 'ab movie 2', 'ab movie 2', 'ab movie 2']);

  broken = false;
  asked.length = 0;
  await act(() => result.current.refetch());
  await waitFor(() => expect(result.current.titles).toHaveLength(1));
  await rest();
  expect(ids(result.current.titles)).toEqual([4]);
  expect(result.current).toMatchObject({ searching: false, failed: false, hasNextPage: true });
  expect(asked).toEqual(['ab movie 1', 'ab movie 2', 'ab movie 3']);

  // `first` stays what it is while more pages come.
  await act(() => result.current.fetchNextPage());
  await waitFor(() => expect(ids(result.current.titles)).toEqual([4, 5]));
  expect(ids(result.current.first)).toEqual([4]);
});

it('has a title of two pages once, and ends a search after five pages in a row without a new one', async () => {
  const owned = found(1, 'm1');
  const pages = [
    [found(4)],
    [found(5), found(4)],
    [owned],
    [found(4)],
    [owned],
    [owned],
    [found(5)],
  ];
  let asked = 0;
  server.use(
    http.get(`${REQUESTS}/search`, ({ request }) => {
      asked += 1;
      const query = new URL(request.url).searchParams;
      const page = Number(query.get('page'));
      return HttpResponse.json({
        page,
        total_pages: 50,
        total_results: 1_000,
        results: (query.get('q') === 'ab' && pages[page - 1]) || [owned],
      } satisfies components['schemas']['RequestMediaPage']);
    }),
  );
  const { wrapper } = setup();
  const { result, rerender } = renderHook(({ text }) => useRequestSearch(text, 'all'), {
    wrapper,
    initialProps: { text: 'ab' },
  });
  await waitFor(() => expect(result.current.titles).toHaveLength(1));
  for (let page = 2; page <= 7; page += 1) {
    expect(result.current.hasNextPage).toBe(true);
    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.isFetching).toBe(false));
  }
  expect(ids(result.current.titles)).toEqual([4, 5]);
  expect(result.current.hasNextPage).toBe(false);

  asked = 0;
  rerender({ text: 'cd' });
  await waitFor(() => expect(result.current.nothing).toBe(true));
  expect(asked).toBe(5);
});
