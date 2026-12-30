import type { Page } from '@playwright/test';
import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';
import { plainPicture } from './media.ts';

type S = components['schemas'];
type Title = S['RequestMediaResult'];

export interface RequestOptions {
  /**
   * The server takes requests: the Requests page has a row of movies and one of series. What the viewer
   * asks for is there on the next read, and gone again once it is withdrawn. The titles' pictures are
   * TMDB's, so it needs the test's page (see `startFakeSilo`).
   */
  requests?: boolean;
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
  title('movie', 107, 'Tidewater Clerk', 2025),
  title('movie', 108, 'Orchard on Stilts', 2026),
  title('movie', 109, 'A Ledger of Lamps', 2025),
];
const SERIES = [
  title('series', 201, 'Lowland Weather Club', 2019),
  title('series', 202, 'Nine Small Bridges', 2024, { request: underWay('approved') }),
  title('series', 203, 'Night Bus Society', 2025),
];

/** Three seasons that have aired, one with a date in the future and one that is not announced yet. */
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

const CAST = ['Ada Quill', 'Bram Tolland', 'Cleo Marsh', 'Dorian Pike', 'Edda Lowe', 'Finn Aldous'];

/** The Requests page and the pages of its titles. */
export const requestsArea: Area = ({ requests }) => {
  /** The seasons asked for by title; a movie has none. */
  const asked = new Map<number, number[]>();
  const now = (found: Title): Title =>
    asked.has(found.tmdb_id)
      ? {
          ...found,
          request: {
            ...refused('already_requested'),
            request_id: `own-${found.tmdb_id}`,
            requested_by_viewer: true,
            state: 'pending',
            status: 'pending',
          },
        }
      : found;
  const find = (id: string) =>
    [...MOVIES, ...SERIES].find(({ tmdb_id }) => id.endsWith(String(tmdb_id)))!;
  const requestFor = (found: Title, state = 'pending'): S['MediaRequest'] => ({
    id: `own-${found.tmdb_id}`,
    provider: 'tmdb',
    media_type: found.media_type,
    tmdb_id: found.tmdb_id,
    title: found.title,
    requested_by_user_id: 'user-1',
    source: 'direct',
    is_anime: false,
    state,
    status: 'pending',
    outcome: state === 'pending' ? 'active' : state,
    seasons: asked.get(found.tmdb_id) ?? [],
    season_progress: [],
    targets: [],
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
  });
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
        ? SEASONS.map((season) => ({
            ...season,
            availability: 'missing',
            requested: asked.get(found.tmdb_id)?.includes(season.season_number) ?? false,
          }))
        : [],
      ...(series
        ? { first_air_date: '2019-03-04', last_air_date: '2022-04-11' }
        : { runtime: 112, director: 'Hanna Berg' }),
    };
  };

  return {
    recordedBodies: /^\/api\/v2\/requests$/,
    answer({ method, path, route, body, send }) {
      if (!requests || !path.startsWith('/api/v2/requests')) return false;
      const [, detail, own] =
        /^\/api\/v2\/requests\/(?:detail\/(\w+\/\d+)|(own-\d+)(?:\/cancel)?)$/.exec(path) ?? [];
      if (route === 'GET /api/v2/requests/status')
        return send(200, { requests_enabled: true, allowed: true });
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
      if (route === 'POST /api/v2/requests') {
        const { tmdb_id, seasons = [] } = JSON.parse(body) as S['MediaRequestCreate'];
        asked.set(tmdb_id, seasons);
        return send(201, requestFor(find(String(tmdb_id))));
      }
      if (detail) return send(200, detailOf(find(detail)));
      if (!own) return false;
      const found = find(own);
      if (method === 'GET') return send(200, requestFor(found));
      asked.delete(found.tmdb_id);
      return send(200, requestFor(found, 'cancelled'));
    },
  };
};

/**
 * Takes over TMDB's picture host for the page, so that no test reaches the real one: every picture is
 * one colour, chosen by the number in its path. A server that lists TMDB's titles without a page to do that
 * for fails here, before a request can go out.
 */
export async function routeTmdb({ requests }: RequestOptions, page: Page | undefined) {
  if (!requests) return;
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
