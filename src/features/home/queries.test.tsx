// The Home reads and the section grid, pinned request by request: path, query, header, cache key,
// paging and the mapping of the answer. A failed read must throw a SiloApiError.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { SiloApiError } from '../../api/problem';
import { Session } from '../../api/session';
import { NoticeProvider } from '../../app/notice';
import { SiloProvider } from '../../app/SiloContext';
import { I18nProvider } from '../../i18n';
import { recommendationRow } from '../../test/forYouFixtures';
import { BASE_URL, account } from '../../test/apiFixtures';
import { catalogItem, catalogPage } from '../../test/flowFixtures';
import { homeCapabilities, homeLayout, homeSection } from '../../test/homeFixtures';
import { memoryStorage, testDevice } from '../../test/renderFlow';
import { useLibrarySections } from '../library/queries';
import { useHomeLayout } from './layout';
import {
  GRID_PAGE_SIZE,
  ROW_ITEM_LIMIT,
  itemLimitFor,
  dismissSurface,
  useDismissItem,
  useExplorePages,
  useFeaturedSection,
  useHomeCapabilities,
  useHomeSections,
  useSectionLimit,
  useUndoDismissal,
} from './queries';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

const ROW_IMAGES = {
  poster_width: '195',
  backdrop_width: '300',
  logo_width: '880',
  still_width: '331',
};
const GRID_IMAGES = { poster_width: '273' };

const CAPABILITIES_KEY = ['home', 'capabilities', BASE_URL];

function harness(profileId: string | null = 'p1') {
  const session = new Session(memoryStorage());
  if (profileId !== null) {
    session.set({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 3600_000,
      user: account,
      profileId,
    });
  }
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, refetchOnWindowFocus: false, retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider lang="en">
        <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
          <NoticeProvider>{children}</NoticeProvider>
        </SiloProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  return { wrapper, client, session };
}

interface Seen {
  url: URL;
  profile: string | null;
  body: unknown;
}

type Reply = Record<string, unknown> | null;

const failure = () =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Boom', status: 500, code: 'boom' },
    { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
  );

/** Answers one route with `answer` (or a 500) and records what came in. */
function serve(
  method: 'get' | 'put' | 'delete',
  path: string,
  answer: Reply | ((seen: Seen[]) => Reply),
  options: { fail?: boolean } = {},
): Seen[] {
  const seen: Seen[] = [];
  const handler = async ({ request }: { request: Request }) => {
    let body: unknown;
    if (method !== 'get') body = await request.text().then((text) => text && JSON.parse(text));
    seen.push({
      url: new URL(request.url),
      profile: request.headers.get('X-Profile-Id'),
      body,
    });
    if (options.fail) return failure();
    if (method !== 'get') return new HttpResponse(null, { status: 204 });
    return HttpResponse.json(typeof answer === 'function' ? answer(seen) : answer);
  };
  server.use(http[method](`${BASE_URL}${path}`, handler));
  return seen;
}

const paramsOf = (url: URL) => Object.fromEntries(url.searchParams.entries());
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('constants and itemLimitFor', () => {
  it('pins the row and grid sizes', () => {
    expect(ROW_ITEM_LIMIT).toBe(20);
    expect(GRID_PAGE_SIZE).toBe(40);
  });

  it('sends no limit when the server names none or a nonsensical one', () => {
    expect(itemLimitFor(undefined)).toBeUndefined();
    expect(itemLimitFor(0)).toBeUndefined();
    expect(itemLimitFor(-5)).toBeUndefined();
  });

  it('cuts the row maximum to what the server accepts', () => {
    expect(itemLimitFor(1)).toBe(1);
    expect(itemLimitFor(2)).toBe(2);
    expect(itemLimitFor(15)).toBe(15);
    expect(itemLimitFor(20)).toBe(20);
    expect(itemLimitFor(100)).toBe(20);
  });
});

describe('useSectionLimit', () => {
  it('reads the limit from the cache only, and none before the capabilities are cached', () => {
    const { wrapper, client } = harness();
    const { result } = renderHook(() => useSectionLimit(), { wrapper });
    expect(result.current()).toBeUndefined();
    client.setQueryData(
      CAPABILITIES_KEY,
      homeCapabilities({ section_item_limit_max: 7, row_item_limit_max: 100 }),
    );
    expect(result.current()).toBe(7);
  });
});

describe('useHomeCapabilities', () => {
  it('reads the capabilities once per server, with the profile, under the server key', async () => {
    const seen = serve('get', '/api/v2/home/capabilities', homeCapabilities());
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useHomeCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.profile).toBe('p1');
    expect(client.getQueryData(CAPABILITIES_KEY)).toBe(result.current.data);
    expect(result.current.data?.row_item_limit_max).toBe(100);
    // Kept for the session: an answer never goes stale and is never dropped.
    const again = renderHook(() => useHomeCapabilities(), { wrapper });
    await tick();
    expect(again.result.current.data).toBe(result.current.data);
    expect(seen).toHaveLength(1);
  });

  it('throws a SiloApiError on a failed read and does not ask again', async () => {
    const seen = serve('get', '/api/v2/home/capabilities', null, { fail: true });
    const { wrapper } = harness();
    const { result } = renderHook(() => useHomeCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
    expect((result.current.error as SiloApiError).code).toBe('boom');
    await tick();
    expect(seen).toHaveLength(1);
  });

  it('survives a signed-out session', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    const { wrapper } = harness(null);
    const { result } = renderHook(() => useHomeCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe('useHomeSections', () => {
  it('reads the sections without an item limit while the capabilities are not cached', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    const seen = serve('get', '/api/v2/home/sections', { sections: [homeSection('a')] });
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useHomeSections(), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual(ROW_IMAGES);
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.profileId).toBe('p1');
    expect(result.current.query.data?.map((s) => s.id)).toEqual(['a']);
    expect(client.getQueryData(['home', 'sections', BASE_URL, 'p1'])).toBe(
      result.current.query.data,
    );
  });

  it('carries the cached section limit, not the one of a single row', async () => {
    const seen = serve('get', '/api/v2/home/sections', { sections: [] });
    const { wrapper, client } = harness('p1');
    client.setQueryData(
      CAPABILITIES_KEY,
      homeCapabilities({ section_item_limit_max: 12, row_item_limit_max: 8 }),
    );
    const { result } = renderHook(() => useHomeSections(), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ item_limit: '12', ...ROW_IMAGES });
  });

  it('keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    serve('get', '/api/v2/home/sections', { sections: [] });
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useHomeSections(), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.profileId).toBe('');
    expect(client.getQueryData(['home', 'sections', BASE_URL, ''])).toEqual([]);
  });

  it('throws a SiloApiError on a failed read', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    serve('get', '/api/v2/home/sections', null, { fail: true });
    const { wrapper } = harness();
    const { result } = renderHook(() => useHomeSections(), { wrapper });
    await waitFor(() => expect(result.current.query.isError).toBe(true));
    expect(result.current.query.error).toBeInstanceOf(SiloApiError);
  });
});

describe('image widths of the section reads', () => {
  it('asks the featured read for the 1920 backdrop and nothing else, whatever the device pixel ratio', async () => {
    const seen = serve('get', '/api/v2/home/sections/f1/items', homeSection('f1', 1));
    const { wrapper } = harness();
    const { result } = renderHook(() => useFeaturedSection('f1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ backdrop_width: '1920' });
  });
});

describe('dismissSurface', () => {
  const card = (over: Partial<S['CatalogItem']>) => dismissSurface(catalogItem(over));

  it.each([
    [
      'a started title',
      { item_source: 'in_progress', progress_updated_at: 'x' },
      'continue_watching',
    ],
    ['a card with a progress date alone', { progress_updated_at: 'x' }, 'continue_watching'],
    ['a next episode', { item_source: 'next_up', series_id: 's' }, 'next_up'],
    [
      'a next episode with a progress date',
      { item_source: 'next_up', series_id: 's', progress_updated_at: 'x' },
      'next_up',
    ],
    [
      'a next episode of an unknown series',
      { item_source: 'next_up', progress_updated_at: 'x' },
      null,
    ],
    ['a started title without a progress date', { item_source: 'in_progress' }, null],
    ['any other card', {}, null],
  ])('%s', (_name, over, surface) => {
    expect(card(over)).toBe(surface);
  });
});

describe('useDismissItem', () => {
  const resumed = catalogItem({
    content_id: 'ep-1',
    series_id: 'ser-1',
    progress_updated_at: '2026-01-02T03:04:05.000Z',
  });

  it('hides a Continue Watching card until it is played again', async () => {
    const seen = serve('put', '/api/v2/home/dismissals/continue_watching/ep-1', null);
    const { wrapper } = harness('p1');
    const { result } = renderHook(() => useDismissItem(), { wrapper });
    await act(() => result.current.mutateAsync({ surface: 'continue_watching', item: resumed }));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.body).toEqual({ progress_updated_at: '2026-01-02T03:04:05.000Z' });
    expect(seen[0]!.profile).toBe('p1');
  });

  it('drops the series from Next Up', async () => {
    const seen = serve('put', '/api/v2/home/dismissals/next_up/:id', null);
    const { wrapper } = harness();
    const { result } = renderHook(() => useDismissItem(), { wrapper });
    await act(() => result.current.mutateAsync({ surface: 'next_up', item: resumed }));
    expect(seen.map((s) => s.url.pathname)).toEqual(['/api/v2/home/dismissals/next_up/ep-1']);
    expect(seen.map((s) => s.body)).toEqual([{ series_id: 'ser-1' }]);
  });

  const other = catalogItem({ content_id: 'ep-2' });
  const upNext = { ...resumed, item_source: 'next_up' };
  /** Everything that can hold the card: Home's rows, a library's, and a row's full list. */
  function lists(client: QueryClient) {
    const rows = ['home', 'library'].map((of) => [of, 'sections', BASE_URL, 'p1']);
    for (const key of rows) {
      client.setQueryData(key, [
        homeSection('cw', 2, { items: [resumed, other] }),
        homeSection('nu', 1, { items: [upNext] }),
      ]);
    }
    const pages = ['home', 'section-pages', BASE_URL, 'p1', 'cw', '', ''];
    client.setQueryData(pages, {
      pages: [catalogPage([other]), catalogPage([resumed, upNext])],
      pageParams: [undefined, 'c2'],
    });
    return { keys: [...rows, pages], rows, pages };
  }

  it('takes the card out of every list before the server answers, but not the same title on the other surface', async () => {
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.put(`${BASE_URL}/api/v2/home/dismissals/continue_watching/ep-1`, async () => {
        await gate;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { wrapper, client } = harness('p1');
    const { rows, pages } = lists(client);
    // Home's layout lies under the key of its rows, and has no cards to take out.
    server.use(http.get(`${BASE_URL}/api/v2/home/layout`, () => homeLayout(['cw'])));
    const layout = renderHook(() => useHomeLayout(true), { wrapper });
    await waitFor(() => expect(layout.result.current.isSuccess).toBe(true));
    const { result } = renderHook(() => useDismissItem(), { wrapper });
    act(() => result.current.mutate({ surface: 'continue_watching', item: resumed }));
    await waitFor(() =>
      expect(client.getQueryData<S['Section'][]>(rows[0]!)![0]!.items).toEqual([other]),
    );
    expect(result.current.isPending).toBe(true);
    for (const key of rows) {
      const [cw, nu] = client.getQueryData<S['Section'][]>(key)!;
      expect(cw!.items).toEqual([other]);
      // The row has no more than it shows, so it gets no "Explore all" for the card that left.
      expect(cw!.total_count).toBe(1);
      expect(nu!.items).toEqual([upNext]);
      expect(nu!.total_count).toBe(1);
    }
    const list = client.getQueryData<{ pages: S['CatalogBrowseCollection'][] }>(pages)!;
    expect(list.pages.map((page) => page.items)).toEqual([[other], [upNext]]);
    await act(async () => release());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it.each([
    [
      'Home',
      '/api/v2/home/sections',
      () => ({ sections: [homeSection('cw', 2, { items: [resumed, other] })] }),
      () => {
        const { query } = useHomeSections();
        return { ...query, items: query.data?.[0]?.items };
      },
    ],
    [
      'a library',
      '/api/v2/library/lib-1/sections',
      () => ({ sections: [homeSection('cw', 2, { items: [resumed, other] })] }),
      () => {
        const query = useLibrarySections('lib-1');
        return { ...query, items: query.data?.[0]?.items };
      },
    ],
    [
      "a row's full list",
      '/api/v2/catalog',
      () => catalogPage([resumed, other]),
      () => {
        const query = useExplorePages({ id: 'cw', title: '' });
        return { ...query, items: query.data?.pages[0]?.items };
      },
    ],
  ])(
    'does not let an answer from before the removal bring the card back to %s',
    async (_name, path, body, useList) => {
      let release = () => undefined as void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let answer = () => undefined as void;
      const put = new Promise<void>((resolve) => (answer = resolve));
      let reads = 0;
      server.use(
        http.get(`${BASE_URL}/api/v2/home/capabilities`, () => failure()),
        http.get(`${BASE_URL}${path}`, async () => {
          reads += 1;
          if (reads === 2) await gate;
          return HttpResponse.json(body());
        }),
        http.put(`${BASE_URL}/api/v2/home/dismissals/continue_watching/ep-1`, async () => {
          await put;
          return new HttpResponse(null, { status: 204 });
        }),
      );
      const { wrapper } = harness('p1');
      const { result } = renderHook(() => ({ list: useList(), dismiss: useDismissItem() }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
      act(() => void result.current.list.refetch());
      await waitFor(() => expect(reads).toBe(2));
      act(() => result.current.dismiss.mutate({ surface: 'continue_watching', item: resumed }));
      await waitFor(() => expect(result.current.list.items).toEqual([other]));
      await act(async () => {
        release();
        await tick();
      });
      expect(result.current.dismiss.isPending).toBe(true);
      expect(result.current.list.items).toEqual([other]);
      await act(async () => answer());
      await waitFor(() => expect(result.current.dismiss.isSuccess).toBe(true));
    },
  );

  describe('drops the whole show', () => {
    const show = { type: 'episode', series_id: 'show' };
    const progress = { progress_updated_at: '2026-01-02T03:04:05.000Z' };
    const first = catalogItem({ content_id: 's1', ...show, ...progress });
    const second = catalogItem({ content_id: 's2', ...show, ...progress });
    const next = catalogItem({ content_id: 's3', ...show, item_source: 'next_up' });
    const whole = catalogItem({ content_id: 'show', type: 'series', ...progress });
    /** The same show where no dismissal reaches: among the new titles. */
    const added = catalogItem({ content_id: 's1', ...show });
    const stranger = catalogItem({ content_id: 't1', ...show, series_id: 'else', ...progress });
    const film = catalogItem({ content_id: 'm1', ...progress });

    it.each([
      ['an episode of Continue Watching', 'continue_watching', first],
      ['an episode of Next Up', 'next_up', next],
      ['a series', 'continue_watching', whole],
    ] as const)('of %s from both surfaces, in every list', async (_name, surface, item) => {
      serve('put', '/api/v2/home/dismissals/:surface/:id', null);
      const { wrapper, client } = harness('p1');
      const rows = ['home', 'library'].map((of) => [of, 'sections', BASE_URL, 'p1']);
      for (const key of rows) {
        client.setQueryData(key, [
          homeSection('cw', 5, { items: [first, stranger, second, film, whole] }),
          homeSection('nu', 1, { items: [next] }),
          homeSection('new', 1, { items: [added] }),
        ]);
      }
      const pages = ['home', 'section-pages', BASE_URL, 'p1', 'cw', '', ''];
      client.setQueryData(pages, {
        pages: [catalogPage([first, stranger]), catalogPage([second, next, added])],
        pageParams: [undefined, 'c2'],
      });
      const { result } = renderHook(() => useDismissItem(), { wrapper });
      await act(() => result.current.mutateAsync({ surface, item }));
      for (const key of rows) {
        const sections = client.getQueryData<S['Section'][]>(key)!;
        expect(sections.map((section) => section.items)).toEqual([[stranger, film], [], [added]]);
        expect(sections.map((section) => section.total_count)).toEqual([2, 0, 1]);
      }
      const list = client.getQueryData<{ pages: S['CatalogBrowseCollection'][] }>(pages)!;
      expect(list.pages.map((page) => page.items)).toEqual([[stranger], [added]]);
    });
  });

  it('puts the lists back as they were when the server refuses, says so and has them read again', async () => {
    serve('put', '/api/v2/home/dismissals/continue_watching/ep-1', null, { fail: true });
    const { wrapper, client } = harness('p1');
    const { keys } = lists(client);
    const before = keys.map((key) => client.getQueryData(key));
    const { result } = renderHook(() => useDismissItem(), { wrapper });
    await act(() =>
      result.current
        .mutateAsync({ surface: 'continue_watching', item: resumed })
        .catch(() => undefined),
    );
    expect(keys.map((key) => client.getQueryData(key))).toEqual(before);
    expect(screen.getByTestId('notice')).toHaveTextContent('It could not be removed. Try again.');
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('throws a SiloApiError when the server refuses', async () => {
    serve('put', '/api/v2/home/dismissals/next_up/ep-1', null, { fail: true });
    const { wrapper } = harness();
    const { result } = renderHook(() => useDismissItem(), { wrapper });
    await expect(
      act(() => result.current.mutateAsync({ surface: 'next_up', item: resumed })),
    ).rejects.toBeInstanceOf(SiloApiError);
  });
});

describe('useUndoDismissal', () => {
  const item = catalogItem({ content_id: 'ep-1', series_id: 'ser-1' });

  it.each(['continue_watching', 'next_up'] as const)(
    'takes the removal from %s back, without a body, and has the lists read again',
    async (surface) => {
      const seen = serve('delete', '/api/v2/home/dismissals/:surface/:id', null);
      const { wrapper, client } = harness('p1');
      const key = ['home', 'sections', BASE_URL, 'p1'];
      client.setQueryData(key, []);
      const { result } = renderHook(() => useUndoDismissal(), { wrapper });
      await act(() => result.current.mutateAsync({ surface, item }));
      expect(seen.map((s) => [s.url.pathname, s.body, s.profile])).toEqual([
        [`/api/v2/home/dismissals/${surface}/ep-1`, '', 'p1'],
      ]);
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(screen.queryByTestId('notice')).toBeNull();
    },
  );

  it('says so when the server refuses, and throws a SiloApiError', async () => {
    serve('delete', '/api/v2/home/dismissals/next_up/ep-1', null, { fail: true });
    const { wrapper } = harness();
    const { result } = renderHook(() => useUndoDismissal(), { wrapper });
    await expect(
      act(() => result.current.mutateAsync({ surface: 'next_up', item })),
    ).rejects.toBeInstanceOf(SiloApiError);
    expect(await screen.findByTestId('notice')).toHaveTextContent('Failed to undo removal');
  });
});

describe('useExplorePages', () => {
  const page = (items: S['CatalogItem'][], next?: string): S['CatalogBrowseCollection'] => ({
    ...catalogPage(items),
    ...(next ? { page: { has_more: true, next_cursor: next } } : { page: { has_more: false } }),
  });

  it('reads a Home section as the home scope, 40 at a time, and follows the cursor', async () => {
    const seen = serve('get', '/api/v2/catalog', (all) =>
      all.length === 1
        ? page([catalogItem({ content_id: 'a' })], 'c2')
        : page([catalogItem({ content_id: 'b' })]),
    );
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useExplorePages({ id: 's1', title: '' }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({
      source: 'section',
      scope: 'home',
      section_id: 's1',
      limit: '40',
      ...GRID_IMAGES,
    });
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.hasNextPage).toBe(true);
    expect(
      client.getQueryData(['home', 'section-pages', BASE_URL, 'p1', 's1', '', '']),
    ).toBeDefined();

    await act(() => result.current.fetchNextPage());
    expect(seen).toHaveLength(2);
    expect(seen[1]!.url.searchParams.get('cursor')).toBe('c2');
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
    expect(result.current.data?.pages.flatMap((p) => p.items.map((i) => i.content_id))).toEqual([
      'a',
      'b',
    ]);
  });

  it('reads a library row in the library scope, with its kind for a mixed library', async () => {
    const seen = serve('get', '/api/v2/catalog', page([]));
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(
      () => useExplorePages({ id: 's1', title: '', library: { id: 'lib-1', type: 'movie' } }),
      {
        wrapper,
      },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({
      source: 'section',
      scope: 'library',
      section_id: 's1',
      library_id: 'lib-1',
      type: 'movie',
      limit: '40',
      ...GRID_IMAGES,
    });
    expect(
      client.getQueryData(['home', 'section-pages', BASE_URL, 'p1', 's1', 'lib-1', 'movie']),
    ).toBeDefined();
  });

  it('sends no type for a library without one', async () => {
    const seen = serve('get', '/api/v2/catalog', page([]));
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(
      () => useExplorePages({ id: 's1', title: '', library: { id: 'lib-1' } }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen[0]!.url.searchParams.has('type')).toBe(false);
    expect(seen[0]!.url.searchParams.get('library_id')).toBe('lib-1');
    expect(
      client.getQueryData(['home', 'section-pages', BASE_URL, 'p1', 's1', 'lib-1', '']),
    ).toBeDefined();
  });

  it('has no next page without paging info, and keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/catalog', catalogPage([]));
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useExplorePages({ id: 's1', title: '' }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
    expect(
      client.getQueryData(['home', 'section-pages', BASE_URL, '', 's1', '', '']),
    ).toBeDefined();
  });

  it('keeps the full lists of two genres apart', async () => {
    const seen = serve('get', '/api/v2/recommendations/section/genre', recommendationRow('genre'));
    const { wrapper } = harness('p1');
    const { result, rerender } = renderHook(
      ({ key }) => useExplorePages({ kind: 'genre', key, title: '' }),
      { wrapper, initialProps: { key: 'Crime' } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    rerender({ key: 'Drama' });
    await waitFor(() =>
      expect(seen.map(({ url }) => url.searchParams.get('key'))).toEqual(['Crime', 'Drama']),
    );
  });

  it('throws a SiloApiError on a failed read', async () => {
    serve('get', '/api/v2/catalog', null, { fail: true });
    const { wrapper } = harness();
    const { result } = renderHook(() => useExplorePages({ id: 's1', title: '' }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
  });
});
