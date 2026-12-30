// The library reads, pinned request by request: path, query, body, header, cache key, paging and
// the mapping of the answers. A failed read must throw a SiloApiError.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { components } from '../../api/generated/schema';
import { SiloApiError } from '../../api/problem';
import { Session } from '../../api/session';
import { SiloProvider } from '../../app/SiloContext';
import { BASE_URL, account } from '../../test/apiFixtures';
import { catalogItem, catalogPage, library } from '../../test/flowFixtures';
import { homeCapabilities, homeSection } from '../../test/homeFixtures';
import { collectionCard, collectionTab, facets } from '../../test/libraryFixtures';
import { stubPixelRatio } from '../../test/pixelRatio';
import { serveSettings } from '../../test/settingsFixtures';
import { memoryStorage, testDevice } from '../../test/renderFlow';
import { CARD_FOCUS_SCALE, GRID_CARD_SIZE } from '../../ui/media';
import { DEFAULT_BROWSE, WATCH_PROBE_GROUPS, type BrowseSelection } from './browse';
import {
  isMixed,
  librariesOfKind,
  orderedCollections,
  useBoxSetsAvailable,
  useItemCollectionsAvailable,
  useBrowsePages,
  useBrowseWindow,
  useCatalogFilters,
  useCollectionPages,
  useExtendedRules,
  useLetters,
  useLibraries,
  useLibraryCollections,
  useLibraryFeaturedSection,
  useLibrarySections,
  useSearchCapabilities,
  useSignOut,
  useWatchRules,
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
      <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
        {children}
      </SiloProvider>
    </QueryClientProvider>
  );
  return { wrapper, client, session };
}

interface Seen {
  url: URL;
  profile: string | null;
  body: unknown;
}

type Reply = Response | Record<string, unknown> | null;
type Answer = Reply | ((seen: Seen[]) => Reply);

const problem = (status: number, code = 'boom') =>
  HttpResponse.json(
    { type: 'about:blank', title: 'Problem', status, code },
    { status, headers: { 'Content-Type': 'application/problem+json' } },
  );

/** Answers one route with `answer` (or a problem when `fail` is a status) and records requests. */
function serve(
  method: 'get' | 'post',
  path: string,
  answer: Answer,
  options: { fail?: number } = {},
): Seen[] {
  const seen: Seen[] = [];
  server.use(
    http[method](`${BASE_URL}${path}`, async ({ request }) => {
      let body: unknown;
      if (method === 'post' && request.headers.get('content-type')?.includes('json')) {
        body = await request.json();
      }
      seen.push({
        url: new URL(request.url),
        profile: request.headers.get('X-Profile-Id'),
        body,
      });
      if (options.fail) return problem(options.fail);
      const value = typeof answer === 'function' ? answer(seen) : answer;
      return value instanceof Response ? value : HttpResponse.json(value);
    }),
  );
  return seen;
}

const paramsOf = (url: URL) => Object.fromEntries(url.searchParams.entries());
const tick = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

describe('library kinds', () => {
  const typed = (type: string) => library({ id: type, type });

  it('lists the libraries of a tab by the spellings Silo accepts, ignoring case and spaces', () => {
    const all = [
      'movie',
      'Movies',
      ' MOVIE ',
      'series',
      'tv',
      ' TV ',
      'Show',
      'tvshows',
      'mixed',
      ' Mixed ',
      'music',
      'books',
      '',
    ].map(typed);
    expect(librariesOfKind(all, 'movie').map((l) => l.id)).toEqual([
      'movie',
      'Movies',
      ' MOVIE ',
      'mixed',
      ' Mixed ',
    ]);
    expect(librariesOfKind(all, 'series').map((l) => l.id)).toEqual([
      'series',
      'tv',
      ' TV ',
      'Show',
      'tvshows',
      'mixed',
      ' Mixed ',
    ]);
  });

  it('knows a mixed library however it is spelled, and no other', () => {
    expect(isMixed(typed('mixed'))).toBe(true);
    expect(isMixed(typed('  MIXED '))).toBe(true);
    expect(isMixed(typed('movies'))).toBe(false);
    expect(isMixed(typed('series'))).toBe(false);
  });
});

describe('useLibraries', () => {
  it('reads the user libraries and returns the items, under the server and profile key', async () => {
    const seen = serve('get', '/api/v2/user/libraries', {
      items: [library({ id: 'a' }), library({ id: 'b' })],
    });
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useLibraries(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url.search).toBe('');
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.data?.map((l) => l.id)).toEqual(['a', 'b']);
    expect(
      (client.getQueryData(['libraries', BASE_URL, 'p1']) as { id: string }[]).map((l) => l.id),
    ).toEqual(['a', 'b']);
  });

  it('returns the libraries the profile shows in its order, and caches the server’s list whole', async () => {
    serve('get', '/api/v2/user/libraries', {
      items: [library({ id: '1' }), library({ id: '2' }), library({ id: '3' })],
    });
    serveSettings(server, {
      values: { 'ui.disabled_library_ids': [1], 'ui.library_order': [3, 2] },
    });
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useLibraries(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((l) => l.id)).toEqual(['3', '2']);
    expect(
      (client.getQueryData(['libraries', BASE_URL, 'p1']) as { id: string }[]).map((l) => l.id),
    ).toEqual(['1', '2', '3']);
  });

  it('keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/user/libraries', { items: [] });
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useLibraries(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['libraries', BASE_URL, ''])).toEqual([]);
  });

  it('throws a SiloApiError on a failed read', async () => {
    serve('get', '/api/v2/user/libraries', null, { fail: 500 });
    const { wrapper } = harness();
    const { result } = renderHook(() => useLibraries(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
    expect((result.current.error as SiloApiError).code).toBe('boom');
  });
});

describe('useLibrarySections', () => {
  it('reads the sections of one library without a limit while the capabilities are not cached', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    const seen = serve('get', '/api/v2/library/lib-1/sections', {
      sections: [homeSection('a')],
    });
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useLibrarySections('lib-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual(ROW_IMAGES);
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.data?.map((s) => s.id)).toEqual(['a']);
    expect(client.getQueryData(['library', 'sections', BASE_URL, 'p1', 'lib-1'])).toBe(
      result.current.data,
    );
  });

  it('carries the cached section limit', async () => {
    const seen = serve('get', '/api/v2/library/lib-1/sections', { sections: [] });
    const { wrapper, client } = harness();
    client.setQueryData(
      ['home', 'capabilities', BASE_URL],
      homeCapabilities({ section_item_limit_max: 9 }),
    );
    const { result } = renderHook(() => useLibrarySections('lib-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ item_limit: '9', ...ROW_IMAGES });
  });

  it('keys a signed-out read with an empty profile and throws a SiloApiError on failure', async () => {
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    serve('get', '/api/v2/library/lib-1/sections', { sections: [] });
    const out = harness(null);
    const ok = renderHook(() => useLibrarySections('lib-1'), { wrapper: out.wrapper });
    await waitFor(() => expect(ok.result.current.isSuccess).toBe(true));
    expect(out.client.getQueryData(['library', 'sections', BASE_URL, '', 'lib-1'])).toEqual([]);

    server.resetHandlers();
    serve('get', '/api/v2/home/capabilities', homeCapabilities());
    serve('get', '/api/v2/library/lib-1/sections', null, { fail: 500 });
    const bad = renderHook(() => useLibrarySections('lib-1'), { wrapper: harness().wrapper });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
    expect(bad.result.current.error).toBeInstanceOf(SiloApiError);
  });
});

describe('image widths of the library section reads', () => {
  it('asks the featured read for the 1920 backdrop and nothing else, whatever the device pixel ratio', async () => {
    const seen = serve('get', '/api/v2/library/lib-1/sections/f1/items', homeSection('f1', 1));
    const { wrapper } = harness();
    const { result } = renderHook(() => useLibraryFeaturedSection('lib-1', 'f1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ backdrop_width: '1920' });
  });

  it.each([1, 2])('asks the sections for the small card backdrop at ratio %s', async (ratio) => {
    stubPixelRatio(ratio);
    const seen = serve('get', '/api/v2/library/lib-1/sections', { sections: [homeSection('a')] });
    const { wrapper } = harness();
    const { result } = renderHook(() => useLibrarySections('lib-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url).backdrop_width).toBe('300');
  });
});

describe('useBrowsePages', () => {
  const GENRE_GROUPS = [
    { match: 'any', rules: [{ field: 'genre', op: 'contains', value: 'Drama' }] },
  ];
  const browsePage = (ids: string[], next?: string): S['CatalogBrowseCollection'] => ({
    ...catalogPage(ids.map((id) => catalogItem({ content_id: id }))),
    page: next ? { has_more: true, next_cursor: next } : { has_more: false },
  });
  const browseKey = (client: QueryClient) =>
    client.getQueryCache().findAll({ queryKey: ['library', 'browse'] })[0]!.queryKey;

  it('reads the unfiltered first page: title order, all rules matching, 40 titles', async () => {
    const seen = serve('get', '/api/v2/catalog', browsePage(['a']));
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useBrowsePages('lib-1', 'movie', DEFAULT_BROWSE), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({
      library_id: 'lib-1',
      type: 'movie',
      sort: 'title',
      match: 'all',
      limit: '40',
      ...GRID_IMAGES,
    });
    expect(seen[0]!.profile).toBe('p1');
    expect(browseKey(client)).toEqual([
      'library',
      'browse',
      BASE_URL,
      'p1',
      'lib-1',
      'movie',
      'title',
      '',
      [],
    ]);
  });

  it('sends the sort, the rule groups, and every content rating, and never a title prefix', async () => {
    const seen = serve('get', '/api/v2/catalog', browsePage(['a']));
    const { wrapper, client } = harness('p1');
    const selection: BrowseSelection = {
      sort: 'added_at',
      descending: true,
      filters: { genre: ['Drama'], content_rating: ['PG', 'R'] },
    };
    const { result } = renderHook(() => useBrowsePages('lib-1', 'series', selection), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const url = seen[0]!.url;
    expect(url.searchParams.get('type')).toBe('series');
    expect(url.searchParams.get('sort')).toBe('-added_at');
    expect(url.searchParams.get('match')).toBe('all');
    expect(JSON.parse(url.searchParams.get('groups')!)).toEqual(GENRE_GROUPS);
    expect(url.searchParams.getAll('content_rating')).toEqual(['PG', 'R']);
    expect(url.searchParams.has('name_prefix')).toBe(false);
    expect(browseKey(client)).toEqual([
      'library',
      'browse',
      BASE_URL,
      'p1',
      'lib-1',
      'series',
      '-added_at',
      JSON.stringify(GENRE_GROUPS),
      ['PG', 'R'],
    ]);
  });

  it('follows the server cursor page by page', async () => {
    const seen = serve('get', '/api/v2/catalog', (all) =>
      all.length === 1 ? browsePage(['a'], 'c2') : browsePage(['b']),
    );
    const { wrapper } = harness();
    const { result } = renderHook(() => useBrowsePages('lib-1', 'movie', DEFAULT_BROWSE), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen[0]!.url.searchParams.has('cursor')).toBe(false);
    // Only the first page asks for the total.
    expect(seen[0]!.url.searchParams.has('skip_total')).toBe(false);
    expect(result.current.hasNextPage).toBe(true);
    await act(() => result.current.fetchNextPage());
    expect(seen[1]!.url.searchParams.get('cursor')).toBe('c2');
    expect(seen[1]!.url.searchParams.get('skip_total')).toBe('true');
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('has no next page without paging info, and keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/catalog', catalogPage([]));
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useBrowsePages('lib-1', 'movie', DEFAULT_BROWSE), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
    expect(browseKey(client)[3]).toBe('');
  });

  it('throws a SiloApiError on a failed read', async () => {
    serve('get', '/api/v2/catalog', null, { fail: 500 });
    const { wrapper } = harness();
    const { result } = renderHook(() => useBrowsePages('lib-1', 'movie', DEFAULT_BROWSE), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
  });
});

describe('search capabilities', () => {
  const caps = (overrides: Partial<S['CatalogSearchCapabilities']> = {}) =>
    ({
      allowed: true,
      revision: 'r1',
      state: 'available',
      ...overrides,
    }) satisfies S['CatalogSearchCapabilities'];

  it('reads the capabilities once, with the profile, under the server and profile key', async () => {
    const seen = serve('get', '/api/v2/catalog/search/capabilities', caps({ box_sets: true }));
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useSearchCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.data?.box_sets).toBe(true);
    expect(client.getQueryData(['library', 'search-capabilities', BASE_URL, 'p1'])).toBe(
      result.current.data,
    );
    // Read once per session: coming back does not ask again.
    renderHook(() => useSearchCapabilities(), { wrapper });
    await tick();
    expect(seen).toHaveLength(1);
  });

  it('keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/catalog/search/capabilities', caps());
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useSearchCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(['library', 'search-capabilities', BASE_URL, ''])).toBeDefined();
  });

  it('throws a SiloApiError on a failed read and does not ask again', async () => {
    const seen = serve('get', '/api/v2/catalog/search/capabilities', null, { fail: 500 });
    const { wrapper } = harness();
    const { result } = renderHook(() => useSearchCapabilities(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
    await tick();
    expect(seen).toHaveLength(1);
  });

  it('counts a capability as on only when the server says true', async () => {
    const useAvailable = () => [
      useExtendedRules(),
      useBoxSetsAvailable(),
      useItemCollectionsAvailable(),
    ];
    serve(
      'get',
      '/api/v2/catalog/search/capabilities',
      caps({ extended_query_rules: true, box_sets: true, item_collections: true }),
    );
    const on = renderHook(useAvailable, {
      wrapper: harness().wrapper,
    });
    await waitFor(() => expect(on.result.current).toEqual([true, true, true]));

    server.resetHandlers();
    serve('get', '/api/v2/catalog/search/capabilities', caps());
    const absent = renderHook(useAvailable, {
      wrapper: harness().wrapper,
    });
    await tick();
    expect(absent.result.current).toEqual([false, false, false]);

    server.resetHandlers();
    serve(
      'get',
      '/api/v2/catalog/search/capabilities',
      caps({ extended_query_rules: false, box_sets: false, item_collections: false }),
    );
    const off = renderHook(useAvailable, {
      wrapper: harness().wrapper,
    });
    await tick();
    expect(off.result.current).toEqual([false, false, false]);

    server.resetHandlers();
    serve('get', '/api/v2/catalog/search/capabilities', null, { fail: 500 });
    const failed = renderHook(useAvailable, {
      wrapper: harness().wrapper,
    });
    await tick();
    expect(failed.result.current).toEqual([false, false, false]);
  });
});

describe('useCatalogFilters', () => {
  it('reads the facets of a library and kind, under its key', async () => {
    const seen = serve('get', '/api/v2/catalog/filters', facets());
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useCatalogFilters('lib-1', 'series'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ library_id: 'lib-1', type: 'series' });
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.data?.genres).toEqual(['Action', 'Drama', 'Sci-Fi']);
    expect(client.getQueryData(['library', 'filters', BASE_URL, 'p1', 'lib-1', 'series'])).toBe(
      result.current.data,
    );
  });

  it('keys a signed-out read with an empty profile and throws a SiloApiError on failure', async () => {
    serve('get', '/api/v2/catalog/filters', facets());
    const out = harness(null);
    const ok = renderHook(() => useCatalogFilters('lib-1', 'movie'), { wrapper: out.wrapper });
    await waitFor(() => expect(ok.result.current.isSuccess).toBe(true));
    expect(
      out.client.getQueryData(['library', 'filters', BASE_URL, '', 'lib-1', 'movie']),
    ).toBeDefined();

    server.resetHandlers();
    serve('get', '/api/v2/catalog/filters', null, { fail: 500 });
    const bad = renderHook(() => useCatalogFilters('lib-1', 'movie'), {
      wrapper: harness().wrapper,
    });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
    expect(bad.result.current.error).toBeInstanceOf(SiloApiError);
  });
});

describe('useWatchRules', () => {
  it('asks for one title under "watched is false" and answers yes on a 2xx', async () => {
    const seen = serve('get', '/api/v2/catalog', catalogPage([]));
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useWatchRules('lib-1', 'movie'), { wrapper });
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(seen).toHaveLength(1);
    expect(paramsOf(seen[0]!.url)).toEqual({
      library_id: 'lib-1',
      type: 'movie',
      match: 'all',
      groups: JSON.stringify(WATCH_PROBE_GROUPS),
      limit: '1',
      skip_total: 'true',
    });
    expect(JSON.parse(seen[0]!.url.searchParams.get('groups')!)).toEqual([
      { match: 'any', rules: [{ field: 'watched', op: 'is', value: false }] },
    ]);
    expect(seen[0]!.profile).toBe('p1');
    expect(client.getQueryData(['library', 'watch-rules', BASE_URL, 'p1'])).toBe(true);
    // Kept for the session: a second reader does not probe again.
    renderHook(() => useWatchRules('lib-2', 'series'), { wrapper });
    await tick();
    expect(seen).toHaveLength(1);
  });

  it('answers no on a 422, and probes only once', async () => {
    const seen = serve('get', '/api/v2/catalog', null, { fail: 422 });
    const { wrapper, client } = harness();
    const { result } = renderHook(() => useWatchRules('lib-1', 'movie'), { wrapper });
    await waitFor(() => expect(seen).toHaveLength(1));
    await waitFor(() =>
      expect(client.getQueryState(['library', 'watch-rules', BASE_URL, 'p1'])?.status).toBe(
        'error',
      ),
    );
    await tick();
    expect(result.current).toBe(false);
    expect(seen).toHaveLength(1);
    expect(client.getQueryState(['library', 'watch-rules', BASE_URL, 'p1'])?.error).toBeInstanceOf(
      SiloApiError,
    );
  });

  it('keys a signed-out probe with an empty profile', async () => {
    serve('get', '/api/v2/catalog', catalogPage([]));
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useWatchRules('lib-1', 'movie'), { wrapper });
    await waitFor(() => expect(result.current).toBe(true));
    expect(client.getQueryData(['library', 'watch-rules', BASE_URL, ''])).toBe(true);
  });
});

describe('useBrowseWindow', () => {
  const windowPage = (ids: string[]): S['CatalogBrowseCollection'] =>
    catalogPage(ids.map((id) => catalogItem({ content_id: id })));

  it('reads each wanted page at its own position with seek and the window cursor', async () => {
    const seen = serve('get', '/api/v2/catalog', windowPage(['a']));
    const { wrapper } = harness('p1');
    const { result } = renderHook(
      () =>
        useBrowseWindow(
          'lib-1',
          'movie',
          { ...DEFAULT_BROWSE, filters: { genre: ['Drama'] } },
          [3, 5],
          'wc-1',
        ),
      { wrapper },
    );
    await waitFor(() => expect([...result.current.pages.keys()]).toEqual([3, 5]));
    const params = seen.map((call) => paramsOf(call.url));
    expect(params.map((p) => p.seek).sort()).toEqual(['120', '200']);
    for (const p of params) {
      expect(p).toMatchObject({
        library_id: 'lib-1',
        type: 'movie',
        sort: 'title',
        match: 'all',
        limit: '40',
        skip_total: 'true',
      });
      expect(p.cursor).toBe('wc-1');
      expect(JSON.parse(p.groups!)).toHaveLength(1);
    }
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.pages.get(3)!.map((item) => item.content_id)).toEqual(['a']);
  });

  it.each([1, 2])('asks for the grid poster width and nothing else at ratio %s', async (ratio) => {
    stubPixelRatio(ratio);
    const seen = serve('get', '/api/v2/catalog', windowPage(['a']));
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useBrowseWindow('lib-1', 'movie', DEFAULT_BROWSE, [2], 'wc-1'),
      { wrapper },
    );
    await waitFor(() => expect([...result.current.pages.keys()]).toEqual([2]));
    const params = paramsOf(seen[0]!.url);
    expect(params.poster_width).toBe(
      String(Math.ceil(GRID_CARD_SIZE.width * CARD_FOCUS_SCALE * ratio)),
    );
    for (const absent of ['backdrop_width', 'logo_width', 'still_width', 'photo_width']) {
      expect(params).not.toHaveProperty(absent);
    }
  });

  it('skips the total on every page, page 0 included: the count reads the sequential first page', async () => {
    const seen = serve('get', '/api/v2/catalog', windowPage(['a']));
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useBrowseWindow('lib-1', 'movie', DEFAULT_BROWSE, [0, 1], 'wc-1'),
      { wrapper },
    );
    await waitFor(() => expect([...result.current.pages.keys()]).toEqual([0, 1]));
    const bySeek = new Map(seen.map((call) => [call.url.searchParams.get('seek'), call.url]));
    expect(bySeek.get('0')!.searchParams.get('skip_total')).toBe('true');
    expect(bySeek.get('40')!.searchParams.get('skip_total')).toBe('true');
  });

  it('keeps showing a page under a new cursor until it is read again, but not for another list', async () => {
    let ids = ['a', 'b'];
    let wait: Promise<void> | undefined;
    let reads = 0;
    server.use(
      http.get(`${BASE_URL}/api/v2/catalog`, async ({ request }) => {
        reads += 1;
        await wait;
        const seek = new URL(request.url).searchParams.get('seek');
        return HttpResponse.json(windowPage(ids.map((id) => id + seek)));
      }),
    );
    const { wrapper } = harness('p1');
    const { result, rerender } = renderHook(
      ({ selection, cursor }) => useBrowseWindow('lib-1', 'movie', selection, [2, 5], cursor),
      { wrapper, initialProps: { selection: DEFAULT_BROWSE, cursor: 'wc-1' } },
    );
    const shown = () =>
      [...result.current.pages].map(([n, page]) => [n, page.map((i) => i.content_id)]);
    await waitFor(() =>
      expect(shown()).toEqual([
        [2, ['a80', 'b80']],
        [5, ['a200', 'b200']],
      ]),
    );
    const before = result.current.version;
    let release = () => undefined as void;
    wait = new Promise((resolve) => (release = resolve));
    ids = ['b'];
    rerender({ selection: DEFAULT_BROWSE, cursor: 'wc-2' });
    expect(shown()).toEqual([
      [2, ['a80', 'b80']],
      [5, ['a200', 'b200']],
    ]);
    release();
    await waitFor(() =>
      expect(shown()).toEqual([
        [2, ['b80']],
        [5, ['b200']],
      ]),
    );
    expect(result.current.version).not.toBe(before);
    // The newest of the pages kept stands in, not the first.
    wait = new Promise(() => undefined);
    rerender({ selection: DEFAULT_BROWSE, cursor: 'wc-3' });
    expect(shown()).toEqual([
      [2, ['b80']],
      [5, ['b200']],
    ]);
    rerender({ selection: { ...DEFAULT_BROWSE, sort: 'year' }, cursor: 'wc-3' });
    expect(shown()).toEqual([]);
    // Two pages, four times: none is still on its way when the next test sets up its server.
    await waitFor(() => expect(reads).toBe(8));
  });

  it('reads nothing until the window cursor is known, and a new cursor or selection reads again with it', async () => {
    const seen = serve('get', '/api/v2/catalog', windowPage(['a']));
    const { wrapper } = harness();
    const { rerender } = renderHook(
      ({ selection, cursor }: { selection: BrowseSelection; cursor: string | undefined }) =>
        useBrowseWindow('lib-1', 'movie', selection, [2], cursor),
      {
        wrapper,
        initialProps: { selection: DEFAULT_BROWSE, cursor: undefined as string | undefined },
      },
    );
    await tick();
    expect(seen).toHaveLength(0);
    rerender({ selection: DEFAULT_BROWSE, cursor: 'wc-1' });
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]!.url.searchParams.get('cursor')).toBe('wc-1');
    // The first read answered again: its new cursor replaces the old one.
    rerender({ selection: DEFAULT_BROWSE, cursor: 'wc-2' });
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]!.url.searchParams.get('cursor')).toBe('wc-2');
    // Another sort has a cursor of its own; the old one is not sent with it.
    rerender({ selection: { ...DEFAULT_BROWSE, sort: 'year' }, cursor: undefined });
    await tick();
    expect(seen).toHaveLength(2);
    rerender({ selection: { ...DEFAULT_BROWSE, sort: 'year' }, cursor: 'wc-3' });
    await waitFor(() => expect(seen).toHaveLength(3));
    expect(seen[2]!.url.searchParams.get('cursor')).toBe('wc-3');
    expect(seen[2]!.url.searchParams.get('sort')).toBe('year');
  });

  it('reads nothing when no page is wanted', async () => {
    const seen = serve('get', '/api/v2/catalog', windowPage(['a']));
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useBrowseWindow('lib-1', 'movie', DEFAULT_BROWSE, [], 'wc-1'),
      {
        wrapper,
      },
    );
    await tick();
    expect(result.current.pages.size).toBe(0);
    expect(seen).toHaveLength(0);
  });

  it('leaves a page that failed out of the result', async () => {
    serve('get', '/api/v2/catalog', null, { fail: 500 });
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useBrowseWindow('lib-1', 'movie', DEFAULT_BROWSE, [1], 'wc-1'),
      {
        wrapper,
      },
    );
    await tick();
    expect(result.current.pages.size).toBe(0);
  });
});

describe('useLetters', () => {
  it('posts the filter groups and returns the letters that have titles', async () => {
    const seen = serve('post', '/api/v2/catalog/letters', {
      letters: [
        { letter: '#', count: 0, position: 0 },
        { letter: 'A', count: 3, position: 0 },
        { letter: 'B', count: 0, position: 3 },
        { letter: 'C', count: 1, position: 3 },
      ],
      runs: [
        { letter: 'A', position: 0 },
        { letter: 'C', position: 3 },
      ],
      total: 4,
    });
    const { wrapper, client } = harness('p1');
    const selection: BrowseSelection = { ...DEFAULT_BROWSE, filters: { genre: ['Drama'] } };
    const { result } = renderHook(() => useLetters('lib-1', 'movie', selection), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const groups = [{ match: 'any', rules: [{ field: 'genre', op: 'contains', value: 'Drama' }] }];
    expect(seen[0]!.body).toEqual({
      library_id: 'lib-1',
      type: 'movie',
      match: 'all',
      groups,
      order: 'asc',
    });
    expect(seen[0]!.profile).toBe('p1');
    expect([...result.current.data!.lit]).toEqual(['A', 'C']);
    expect(result.current.data!.runs).toEqual([
      { letter: 'A', position: 0 },
      { letter: 'C', position: 3 },
    ]);
    expect(result.current.data!.total).toBe(4);
    expect(
      client.getQueryData([
        'library',
        'letters',
        BASE_URL,
        'p1',
        'lib-1',
        'movie',
        JSON.stringify(groups),
        'asc',
      ]),
    ).toBe(result.current.data);
  });

  it('counts the positions in the direction of the title sort', async () => {
    const seen = serve('post', '/api/v2/catalog/letters', { letters: [], runs: [], total: 0 });
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useLetters('lib-1', 'movie', { ...DEFAULT_BROWSE, descending: true }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect((seen[0]!.body as { order: string }).order).toBe('desc');
  });

  it('is not read for a sort that is not by title', async () => {
    const seen = serve('post', '/api/v2/catalog/letters', { letters: [], runs: [], total: 0 });
    const { wrapper } = harness();
    const { result } = renderHook(
      () => useLetters('lib-1', 'movie', { ...DEFAULT_BROWSE, sort: 'year' }),
      { wrapper },
    );
    await tick();
    expect(result.current.data).toBeUndefined();
    expect(seen).toHaveLength(0);
  });

  it('sends an empty group list for no filters and keys a signed-out read with an empty profile', async () => {
    const seen = serve('post', '/api/v2/catalog/letters', { letters: [], runs: [], total: 0 });
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useLetters('lib-1', 'series', DEFAULT_BROWSE), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen[0]!.body).toEqual({
      library_id: 'lib-1',
      type: 'series',
      match: 'all',
      groups: [],
      order: 'asc',
    });
    expect(
      client.getQueryData(['library', 'letters', BASE_URL, '', 'lib-1', 'series', '[]', 'asc']),
    ).toBeDefined();
  });

  it('throws a SiloApiError on a failed read and does not ask again', async () => {
    const seen = serve('post', '/api/v2/catalog/letters', null, { fail: 501 });
    const { wrapper } = harness();
    const { result } = renderHook(() => useLetters('lib-1', 'movie', DEFAULT_BROWSE), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
    expect((result.current.error as SiloApiError).status).toBe(501);
    await tick();
    expect(seen).toHaveLength(1);
  });
});

describe('orderedCollections', () => {
  const ids = (tab: S['LibraryCollectionTab']) => orderedCollections(tab).map((c) => c.id);

  it('lists the groups by their order, with the ungrouped ones at their own place', () => {
    const a = collectionCard('a');
    const b = collectionCard('b');
    const c = collectionCard('c');
    const d = collectionCard('d');
    expect(
      ids(
        collectionTab(
          'lib',
          [
            { name: 'Late', order: 5, cards: [c] },
            { name: 'Early', order: 1, cards: [a] },
          ],
          { order: 3, cards: [b, d] },
        ),
      ),
    ).toEqual(['a', 'b', 'd', 'c']);
    expect(
      ids(collectionTab('lib', [{ name: 'Only', order: 4, cards: [a] }], { order: 0, cards: [b] })),
    ).toEqual(['b', 'a']);
  });

  it('works without ungrouped cards and without any group', () => {
    expect(
      ids(collectionTab('lib', [{ name: 'G', order: 1, cards: [collectionCard('a')] }])),
    ).toEqual(['a']);
    expect(ids(collectionTab('lib', []))).toEqual([]);
  });

  it('lists a collection once, at its first place', () => {
    const a = collectionCard('a');
    const b = collectionCard('b');
    expect(
      ids(
        collectionTab(
          'lib',
          [
            { name: 'One', order: 1, cards: [a, b] },
            { name: 'Two', order: 2, cards: [b, a] },
          ],
          { order: 3, cards: [a] },
        ),
      ),
    ).toEqual(['a', 'b']);
  });
});

describe('useLibraryCollections', () => {
  it('reads the collections of a library as ordered cards and a description map', async () => {
    const seen = serve(
      'get',
      '/api/v2/library/lib-1/collections',
      collectionTab(
        'lib-1',
        [{ name: 'G', order: 2, cards: [collectionCard('b')] }],
        { order: 1, cards: [collectionCard('a')] },
        { a: 'About a', b: 'About b' },
      ),
    );
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useLibraryCollections('lib-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen[0]!.url.search).toBe('');
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.data?.cards.map((c) => c.id)).toEqual(['a', 'b']);
    expect(result.current.data?.descriptions).toBeInstanceOf(Map);
    // The map follows the server's `collections` list, not the card order.
    expect([...result.current.data!.descriptions]).toEqual([
      ['b', 'About b'],
      ['a', 'About a'],
    ]);
    expect(client.getQueryData(['library', 'collections', BASE_URL, 'p1', 'lib-1'])).toBe(
      result.current.data,
    );
  });

  it('keys a signed-out read with an empty profile and throws a SiloApiError on failure', async () => {
    serve('get', '/api/v2/library/lib-1/collections', collectionTab('lib-1', []));
    const out = harness(null);
    const ok = renderHook(() => useLibraryCollections('lib-1'), { wrapper: out.wrapper });
    await waitFor(() => expect(ok.result.current.isSuccess).toBe(true));
    expect(
      out.client.getQueryData(['library', 'collections', BASE_URL, '', 'lib-1']),
    ).toBeDefined();

    server.resetHandlers();
    serve('get', '/api/v2/library/lib-1/collections', null, { fail: 500 });
    const bad = renderHook(() => useLibraryCollections('lib-1'), { wrapper: harness().wrapper });
    await waitFor(() => expect(bad.result.current.isError).toBe(true));
    expect(bad.result.current.error).toBeInstanceOf(SiloApiError);
  });
});

describe('useCollectionPages', () => {
  const page = (ids: string[], next?: string): S['CatalogItemCollection'] => ({
    items: ids.map((id) => catalogItem({ content_id: id })),
    page: next ? { has_more: true, next_cursor: next } : { has_more: false },
  });

  it('reads the items of one collection 40 at a time and follows the cursor', async () => {
    const seen = serve('get', '/api/v2/library/lib-1/collections/col-1/items', (all) =>
      all.length === 1 ? page(['a'], 'c2') : page(['b']),
    );
    const { wrapper, client } = harness('p1');
    const { result } = renderHook(() => useCollectionPages('lib-1', 'col-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(paramsOf(seen[0]!.url)).toEqual({ limit: '40' });
    expect(seen[0]!.profile).toBe('p1');
    expect(result.current.hasNextPage).toBe(true);
    expect(
      client.getQueryData(['library', 'collection-items', BASE_URL, 'p1', 'lib-1', 'col-1']),
    ).toBeDefined();
    await act(() => result.current.fetchNextPage());
    expect(seen[1]!.url.searchParams.get('cursor')).toBe('c2');
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('has no next page without paging info, and keys a signed-out read with an empty profile', async () => {
    serve('get', '/api/v2/library/lib-1/collections/col-1/items', { items: [] });
    const { wrapper, client } = harness(null);
    const { result } = renderHook(() => useCollectionPages('lib-1', 'col-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.hasNextPage).toBe(false);
    expect(
      client.getQueryData(['library', 'collection-items', BASE_URL, '', 'lib-1', 'col-1']),
    ).toBeDefined();
  });

  it('throws a SiloApiError on a failed read', async () => {
    serve('get', '/api/v2/library/lib-1/collections/col-1/items', null, { fail: 500 });
    const { wrapper } = harness();
    const { result } = renderHook(() => useCollectionPages('lib-1', 'col-1'), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(SiloApiError);
  });
});

describe('useSignOut', () => {
  it('ends the session on the server and clears it locally', async () => {
    const seen = serve(
      'post',
      '/api/v2/auth/logout',
      () => new HttpResponse(null, { status: 204 }),
    );
    const { wrapper, session } = harness('p1');
    const signedOut = vi.fn();
    session.on('signedOut', signedOut);
    const { result } = renderHook(() => useSignOut(), { wrapper });
    await act(() => result.current.mutateAsync());
    expect(seen).toHaveLength(1);
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(session.get()).toBeNull();
    expect(result.current.isError).toBe(false);
  });

  it('clears the session whatever the answer was, and throws the problem as a SiloApiError', async () => {
    serve('post', '/api/v2/auth/logout', null, { fail: 500 });
    const { wrapper, session } = harness('p1');
    const { result } = renderHook(() => useSignOut(), { wrapper });
    await expect(act(() => result.current.mutateAsync())).rejects.toBeInstanceOf(SiloApiError);
    expect(session.get()).toBeNull();
  });
});
