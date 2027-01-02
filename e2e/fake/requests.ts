import type { Page } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';
import { plainPicture } from './media.ts';
import type { NotificationOptions } from './notifications.ts';

type S = components['schemas'];
type Title = S['RequestMediaResult'];

export interface RequestOptions {
  /**
   * The server takes requests: the Requests page has a row of movies and one of series. What the viewer
   * asks for is there on the next read, and gone again once it is withdrawn. The titles' pictures are
   * TMDB's, so it needs the test's page (see `startFakeSilo`).
   */
  requests?: boolean;
  /**
   * The account has asked for titles before: its list has every group, and one title is downloading. With
   * `many` it is a long list of rows of different heights, on a server that removes no failed request.
   */
  requested?: boolean | 'many';
  /**
   * The profile is barred from requests: it sees three it has made before, and is refused all else. A test
   * may change it while the server runs; the account's requests stay those of the start.
   */
  barred?: boolean;
}

const FREE: S['RequestMediaState'] = {
  requestable: true,
  following: false,
  requested_by_viewer: false,
};
const refused = (reason: string) => ({ ...FREE, requestable: false, reason });
/** Someone else's request: its id is one the server does not show this account. */
const underWay = (state: string, status = state) => ({
  ...refused('already_requested'),
  request_id: `other-${state}`,
  state,
  status,
});

const title = (
  media_type: 'movie' | 'series',
  tmdb_id: number,
  name: string,
  year: number,
  more: Partial<Title> = {},
): Title => ({
  media_type,
  tmdb_id,
  title: name,
  year,
  poster_path: `/poster-${tmdb_id}.jpg`,
  backdrop_path: `/backdrop-${tmdb_id}.jpg`,
  availability: 'missing',
  in_watchlist: false,
  request: FREE,
  ...more,
});

const MOVIES = [
  title('movie', 101, 'Second Title', 2023, {
    availability: 'available',
    library_content_id: 'm2',
    request: refused('already_available'),
  }),
  title('movie', 102, 'The Seventh Allotment', 2026),
  title('movie', 103, 'Moss and Signal', 2025, { request: underWay('pending') }),
  title('movie', 104, 'Paper Lantern Hill', 2026, {
    request: underWay('processing', 'downloading'),
  }),
  title('movie', 105, 'Fields of Tin', 2024, { request: refused('quota_exceeded') }),
  title('movie', 106, 'Blue Kettle Road', 2026, { request: refused('blocked') }),
  title('movie', 107, 'Tidewater Clerk', 2025, { request: refused('a_newer_reason') }),
  title('movie', 108, 'Orchard on Stilts', 2026),
  title('movie', 109, 'A Ledger of Lamps', 2025),
];
const SERIES = [
  title('series', 201, 'Lowland Weather Club', 2019),
  title('series', 202, 'Nine Small Bridges', 2024, { request: underWay('approved') }),
  title('series', 203, 'Night Bus Society', 2025),
];

/** What the account has asked for before, the newest first; no row of the page has these titles. */
const EARLIER: [Title, Partial<S['MediaRequest']>][] = [
  [title('movie', 301, 'The Long Ferry', 2025), { state: 'failed', outcome: 'failed' }],
  [
    title('movie', 302, 'Harbour of Glass', 2024),
    {
      state: 'declined',
      outcome: 'declined',
      outcome_reason: 'There is a longer cut of it, and that one comes in spring.',
    },
  ],
  [title('movie', 303, 'Copper Valley', 2026), { state: 'processing', status: 'downloading' }],
  [
    title('series', 304, 'The Lamplighters', 2022),
    {
      state: 'partially_available',
      status: 'completed',
      seasons: [1, 2],
      season_progress: [
        { season_number: 1, episodes_aired: 8, episodes_available: 8 },
        { season_number: 2, episodes_aired: 10, episodes_available: 3 },
      ],
      requested_by_app: 'Kitchen Tablet',
    },
  ],
  [title('movie', 305, 'Winter Orchard', 2026), {}],
  [title('series', 306, 'Quiet Machines', 2023), { seasons: [1, 2, 3, 5] }],
  [
    title('movie', 307, 'Second Title', 2023, { library_content_id: 'm2' }),
    { state: 'available', status: 'completed', library_content_id: 'm2' },
  ],
  [
    title('movie', 308, 'Letters to Nobody', 2021, { poster_path: undefined }),
    { state: 'cancelled', outcome: 'cancelled' },
  ],
];

const MANY = Array.from({ length: 60 }, (_, index): (typeof EARLIER)[number] => [
  title('movie', 401 + index, `Volume ${index + 1}`, 2020),
  {
    ...(index === 0
      ? { state: 'failed', outcome: 'failed' }
      : { state: 'declined', outcome: 'declined' }),
    // None, or some three or nine lines of it; the last rows have none, so that many of them fit in the window.
    outcome_reason: 'There is a longer cut of it, and that one comes in spring. '.repeat(
      index < 40 ? [24, 0, 7][index % 3]! : 0,
    ),
  },
]);
const OF_BARRED = ['The Long Ferry', 'Winter Orchard', 'Second Title'];

/**
 * Three seasons that have aired, one with a date in the future and one that is not announced yet. Of "Night
 * Bus Society" the library has the first one and a part of the second.
 */
const SEASONS = [
  { episode_count: 8, air_date: '2019-03-04' },
  { episode_count: 8, air_date: '2020-09-14' },
  { episode_count: 10, air_date: '2022-02-07' },
  { episode_count: 6, air_date: '2099-01-12' },
  { episode_count: 0 },
].map((season, index) => ({
  ...season,
  season_number: index + 1,
  poster_path: `/season-${index + 1}.jpg`,
}));

/** Small, so that a search has more than one page. */
const SEARCH_PAGE = 3;

const CAST = ['Ada Quill', 'Bram Tolland', 'Cleo Marsh', 'Dorian Pike', 'Edda Lowe', 'Finn Aldous'];

const ownRequest = (
  { media_type, tmdb_id, title, year, poster_path }: Title,
  more: Partial<S['MediaRequest']>,
): S['MediaRequest'] => ({
  id: `own-${tmdb_id}`,
  provider: 'tmdb',
  media_type,
  tmdb_id,
  title,
  year,
  poster_path,
  requested_by_user_id: 'user-1',
  source: 'direct',
  is_anime: false,
  state: 'pending',
  status: 'pending',
  outcome: 'active',
  seasons: [],
  season_progress: [],
  targets: [],
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...more,
});

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

/** The Requests page and the pages of its titles. */
export const requestsArea: Area = (options) => {
  const { requests, requested } = options;
  const earlier = requested === 'many' ? MANY : EARLIER;
  /** The account's own requests, the newest first. */
  let own = requested ? earlier.map(([found, more]) => ownRequest(found, more)) : [];
  if (options.barred) own = own.filter((request) => OF_BARRED.includes(request.title));
  const activeRequest = (found: Title) =>
    own.find(({ tmdb_id, outcome }) => tmdb_id === found.tmdb_id && outcome === 'active');
  const now = (found: Title): Title => {
    const request = activeRequest(found);
    if (!request) return found;
    const { id, state, status } = request;
    return {
      ...found,
      request: {
        ...refused('already_requested'),
        request_id: id,
        requested_by_viewer: true,
        state,
        status,
      },
    };
  };
  const find = (id: string) =>
    [...MOVIES, ...SERIES, ...earlier.map(([found]) => found)].find(({ tmdb_id }) =>
      id.endsWith(String(tmdb_id)),
    )!;
  /** A download's times are those of the read. */
  const asRead = (request: S['MediaRequest']): S['MediaRequest'] =>
    request.status === 'downloading'
      ? {
          ...request,
          updated_at: minutesFromNow(0),
          download: {
            phase: 'downloading',
            percent: 43,
            downloads: 1,
            estimated_completion_at: minutesFromNow(12),
            updated_at: minutesFromNow(0),
          },
        }
      : request;
  const detailOf = (found: Title): S['RequestMediaDetail'] => {
    const series = found.media_type === 'series';
    return {
      ...now(found),
      tagline: 'Somebody has to write it down.',
      overview:
        'A quiet place at the edge of the map has one rule, and everybody keeps it. Then a stranger arrives with a box of old papers and asks who made the rule. ' +
        'Nobody knows, and nobody will say so. Over one long winter the stranger reads the papers aloud, a page a night, and one house after the other leaves its door open to listen.',
      genres: ['Drama', 'Mystery'],
      content_rating: series ? 'TV-14' : 'PG-13',
      vote_average: 7.46,
      networks: series ? ['Lowland One'] : [],
      production_companies: ['Tin Roof Pictures'],
      creators: series ? ['Greta Holm', 'Ivo Lind'] : [],
      cast: CAST.map((name, order) => ({
        name,
        order,
        character: `The ${name.split(' ')[1]}`,
        profile_path: `/portrait-${order + 1}.jpg`,
      })),
      recommendations: (series ? SERIES : MOVIES)
        .filter(({ tmdb_id }) => tmdb_id !== found.tmdb_id)
        .map(now),
      seasons: series
        ? SEASONS.map((season, index) => ({
            ...season,
            availability:
              (found.tmdb_id === 203 && (['available', 'partial'] as const)[index]) || 'missing',
            requested: activeRequest(found)?.seasons.includes(season.season_number) ?? false,
          }))
        : [],
      ...(series
        ? { first_air_date: '2019-03-04', last_air_date: '2022-04-11' }
        : { runtime: 112, director: 'Hanna Berg' }),
    };
  };

  return {
    recordedBodies: /^\/api\/v2\/requests$/,
    answer({ method, path, route, params, body, send, sendNothing }) {
      if (!requests || !path.startsWith('/api/v2/requests')) return false;
      const [, detail, id] =
        /^\/api\/v2\/requests\/(?:detail\/(\w+\/\d+)|(own-\d+)(?:\/cancel)?)$/.exec(path) ?? [];
      if (route === 'GET /api/v2/requests/status')
        return send(200, {
          requests_enabled: true,
          allowed: !options.barred,
          remove_failed_supported: requested !== 'many',
        });
      if (options.barred && (detail || /^(GET .*(discover|search)|POST .*requests)$/.test(route)))
        return send(403, {
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'forbidden',
        });
      if (route === 'GET /api/v2/requests/discover') {
        const row = (key: string, name: string, titles: Title[]): S['DiscoverSection'] => ({
          key,
          title: name,
          results: titles.map(now),
          page: 1,
          total_pages: 1,
          total_results: titles.length,
        });
        // The order is that of `row_order` alone. It names a row of brands and one without titles too.
        const answer: S['DiscoverSectionCollection'] = {
          row_order: [
            {
              key: 'trending_movies',
              type: 'tmdb_chart',
              title: 'Trending Movies',
              title_key: 'home.section.discoverTrendingMovies',
            },
            { key: 'studios', type: 'studios', title: 'Studios' },
            { key: 'upcoming_movies', type: 'tmdb_chart', title: 'Upcoming Movies' },
            { key: 'picked', type: 'tmdb_list', title: 'Picked by hand' },
          ],
          items: [
            row('picked', 'Picked by hand', SERIES),
            row('upcoming_movies', 'Upcoming Movies', []),
            row('trending_movies', 'Trending Movies', MOVIES),
          ],
        };
        return send(200, answer);
      }
      if (route === 'GET /api/v2/requests/search') {
        const text = params.get('q')!.toLowerCase();
        const type = params.get('media_type');
        const page = Number(params.get('page'));
        const found = [...MOVIES, ...SERIES].filter(
          ({ title, media_type }) =>
            title.toLowerCase().includes(text) && (type === 'all' || type === media_type),
        );
        const answer: S['RequestMediaPage'] = {
          page,
          total_pages: Math.ceil(found.length / SEARCH_PAGE),
          total_results: found.length,
          results: found.slice((page - 1) * SEARCH_PAGE, page * SEARCH_PAGE).map(now),
        };
        return send(200, answer);
      }
      if (route === 'POST /api/v2/requests') {
        const { tmdb_id, seasons = [] } = JSON.parse(body) as S['MediaRequestCreate'];
        const request = ownRequest(find(String(tmdb_id)), { seasons });
        own = [request, ...own.filter(({ id }) => id !== request.id)];
        return send(201, request);
      }
      if (route === 'GET /api/v2/requests/mine') {
        return send(200, { items: own.map(asRead), page: { has_more: false } });
      }
      if (detail) return send(200, detailOf(find(detail)));
      const request = own.find((one) => one.id === id);
      if (!request) return false;
      if (method === 'POST') {
        Object.assign(request, { state: 'cancelled', outcome: 'cancelled' });
      } else if (method === 'DELETE') {
        own = own.filter((one) => one !== request);
        return sendNothing();
      }
      return send(200, request);
    },
  };
};

/**
 * Takes over TMDB's picture host for the page, so that no test reaches the real one: every picture is
 * one colour, chosen by the number in its path. A server that lists TMDB's titles without a page to do that
 * for fails here, before a request can go out.
 */
export async function routeTmdb(
  { requests, notifications }: RequestOptions & NotificationOptions,
  page: Page | undefined,
) {
  if (!requests && !notifications) return;
  if (!page) {
    throw new Error(
      "This fake Silo lists titles from TMDB: pass the test's page, startFakeSilo(options, page), so that their pictures are not requested from TMDB.",
    );
  }
  await page.route('https://image.tmdb.org/**', (route) => {
    const number = Number(/(\d+)\.jpg$/.exec(route.request().url())?.[1]);
    const picture = plainPicture(300, 450, `hsl(${(number * 67) % 360},40%,42%)`);
    return route.fulfill({ contentType: 'image/svg+xml', body: picture });
  });
}
